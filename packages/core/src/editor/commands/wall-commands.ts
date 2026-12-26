/**
 * Typed, Reversible Wall Commands for Editor Layer.
 */

import type { Building, Door, Point, Wall, WallType, Window } from '../../types';
import { generateId } from '../../models/id';
import type { IEditorCommand, EditorState, CommandExecutionResult } from '../types';

export interface WallGeometryPatch {
  readonly startPoint?: Point;
  readonly endPoint?: Point;
  readonly thickness?: number;
  readonly heightMm?: number;
  readonly type?: WallType;
}

interface PreviousWallSnapshot {
  readonly wall: Pick<Wall, 'startPoint' | 'endPoint' | 'thickness' | 'heightMm' | 'type' | 'wallUse' | 'loadBearing'>;
  readonly doorPositions: ReadonlyArray<{ readonly id: string; readonly position: Point }>;
  readonly windowPositions: ReadonlyArray<{ readonly id: string; readonly position: Point }>;
}

function projectPointAlongWall(point: Point, start: Point, end: Point): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-6) return 0.5;
  const t = ((point.x - start.x) * dx + (point.y - start.y) * dy) / lenSq;
  return Math.max(0, Math.min(1, t));
}

/**
 * Reversibly updates a wall's endpoints, thickness, height, or type.
 * Also keeps hosted doors and windows attached to the moved wall segment.
 */
export class UpdateWallGeometryCommand implements IEditorCommand {
  readonly id: string;
  readonly description: string;
  readonly affectedEntityId: string;
  readonly wallId: string;
  readonly patch: WallGeometryPatch;
  private previous?: PreviousWallSnapshot;

  constructor(wallId: string, patch: WallGeometryPatch, description?: string) {
    this.id = generateId();
    this.wallId = wallId;
    this.affectedEntityId = wallId;
    this.patch = patch;
    this.description = description ?? `Update Wall ${wallId}`;
  }

  execute(building: Building, _state: EditorState): CommandExecutionResult {
    const found = this.findWall(building, this.wallId);
    const { floorIdx, wall } = found;

    const nextStart = this.patch.startPoint
      ? { x: Number(this.patch.startPoint.x), y: Number(this.patch.startPoint.y) }
      : { ...wall.startPoint };
    const nextEnd = this.patch.endPoint
      ? { x: Number(this.patch.endPoint.x), y: Number(this.patch.endPoint.y) }
      : { ...wall.endPoint };

    if (
      !Number.isFinite(nextStart.x) ||
      !Number.isFinite(nextStart.y) ||
      !Number.isFinite(nextEnd.x) ||
      !Number.isFinite(nextEnd.y)
    ) {
      throw new Error(`Invalid wall coordinates for ${this.wallId}`);
    }

    const wallLength = Math.hypot(nextEnd.x - nextStart.x, nextEnd.y - nextStart.y);
    if (wallLength < 100) {
      throw new Error(`Wall ${this.wallId} length (${Math.round(wallLength)}mm) must be at least 100mm.`);
    }

    const floor = building.floors[floorIdx]!;
    if (!this.previous) {
      this.previous = {
        wall: {
          startPoint: { ...wall.startPoint },
          endPoint: { ...wall.endPoint },
          thickness: wall.thickness,
          heightMm: wall.heightMm,
          type: wall.type,
          wallUse: wall.wallUse,
          loadBearing: wall.loadBearing,
        },
        doorPositions: (floor.doors ?? [])
          .filter((d) => d.wallId === this.wallId)
          .map((d) => ({ id: d.id, position: { ...d.position } })),
        windowPositions: (floor.windows ?? [])
          .filter((w) => w.wallId === this.wallId)
          .map((w) => ({ id: w.id, position: { ...w.position } })),
      };
    }

    const nextThickness = this.patch.thickness ?? wall.thickness;
    const nextHeightMm = this.patch.heightMm ?? wall.heightMm;
    const nextType = this.patch.type ?? wall.type;

    const mapOpeningPos = (prevPos: Point): Point => {
      const t = projectPointAlongWall(prevPos, wall.startPoint, wall.endPoint);
      return {
        x: Math.round(nextStart.x + (nextEnd.x - nextStart.x) * t),
        y: Math.round(nextStart.y + (nextEnd.y - nextStart.y) * t),
      };
    };

    const endpointsChanged =
      nextStart.x !== wall.startPoint.x ||
      nextStart.y !== wall.startPoint.y ||
      nextEnd.x !== wall.endPoint.x ||
      nextEnd.y !== wall.endPoint.y;

    const updatedBuilding: Building = {
      ...building,
      floors: building.floors.map((f, fi) =>
        fi === floorIdx
          ? {
              ...f,
              walls: f.walls.map((w) =>
                w.id === this.wallId
                  ? {
                      ...w,
                      startPoint: nextStart,
                      endPoint: nextEnd,
                      thickness: nextThickness,
                      ...(nextHeightMm !== undefined ? { heightMm: nextHeightMm } : {}),
                      type: nextType,
                    }
                  : w,
              ),
              doors: endpointsChanged
                ? (f.doors ?? []).map((d: Door) =>
                    d.wallId === this.wallId ? { ...d, position: mapOpeningPos(d.position) } : d,
                  )
                : f.doors,
              windows: endpointsChanged
                ? (f.windows ?? []).map((w: Window) =>
                    w.wallId === this.wallId ? { ...w, position: mapOpeningPos(w.position) } : w,
                  )
                : f.windows,
            }
          : f,
      ),
      version: building.version + 1,
      updatedAt: new Date().toISOString(),
    };

    return { building: updatedBuilding };
  }

  undo(building: Building, _state: EditorState): CommandExecutionResult {
    if (!this.previous) return { building };
    const { floorIdx } = this.findWall(building, this.wallId);
    const doorMap = new Map(this.previous.doorPositions.map((d) => [d.id, d.position]));
    const winMap = new Map(this.previous.windowPositions.map((w) => [w.id, w.position]));

    const restoredBuilding: Building = {
      ...building,
      floors: building.floors.map((f, fi) =>
        fi === floorIdx
          ? {
              ...f,
              walls: f.walls.map((w) =>
                w.id === this.wallId
                  ? {
                      ...w,
                      startPoint: { ...this.previous!.wall.startPoint },
                      endPoint: { ...this.previous!.wall.endPoint },
                      thickness: this.previous!.wall.thickness,
                      heightMm: this.previous!.wall.heightMm,
                      type: this.previous!.wall.type,
                      wallUse: this.previous!.wall.wallUse,
                      loadBearing: this.previous!.wall.loadBearing,
                    }
                  : w,
              ),
              doors: (f.doors ?? []).map((d) =>
                doorMap.has(d.id) ? { ...d, position: { ...doorMap.get(d.id)! } } : d,
              ),
              windows: (f.windows ?? []).map((w) =>
                winMap.has(w.id) ? { ...w, position: { ...winMap.get(w.id)! } } : w,
              ),
            }
          : f,
      ),
      version: building.version + 1,
      updatedAt: new Date().toISOString(),
    };

    return { building: restoredBuilding };
  }

  private findWall(building: Building, wallId: string): { floorIdx: number; wall: Wall } {
    for (let fi = 0; fi < building.floors.length; fi++) {
      const w = building.floors[fi]!.walls.find((candidate) => candidate.id === wallId);
      if (w) return { floorIdx: fi, wall: w };
    }
    throw new Error(`Wall not found: ${wallId}`);
  }
}
