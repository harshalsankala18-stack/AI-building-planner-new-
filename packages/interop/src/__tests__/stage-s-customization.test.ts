import { describe, it, expect } from 'vitest';
import { canonicalToPascal } from '../pascal/canonical-to-pascal';
import { pascalToCanonicalPatch } from '../pascal/pascal-to-canonical';
import {
  isHostMessage,
  isStudioMessage,
  type HostToStudioMessage,
  type StudioToHostMessage,
} from '../pascal/bridge-protocol';
import {
  WallType,
  DoorType,
  WindowType,
  RoomType,
  Direction,
  SwingDirection,
  PlotShape,
} from '@ai-floor-planner/core';
import type { Building } from '@ai-floor-planner/core';

function createStageSBuilding(): Building {
  return {
    id: 'bldg-stage-s',
    projectId: 'proj-stage-s',
    name: 'Stage S Custom Residence',
    version: 1,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    site: {
      id: 'site-1',
      plotWidth: 12000,
      plotDepth: 15000,
      plotArea: 180000000,
      plotShape: PlotShape.Rectangular,
      orientation: 0,
      roadFacing: Direction.North,
      accessPoints: [],
      setbacks: { front: 2000, rear: 1500, left: 1500, right: 1500 },
      plotBoundary: {
        points: [
          { x: 0, y: 0 },
          { x: 12000, y: 0 },
          { x: 12000, y: 15000 },
          { x: 0, y: 15000 },
        ],
      },
    },
    metadata: {
      projectId: 'proj-stage-s',
      interiorTheme: 'italian_marble_luxury',
    },
    floors: [
      {
        id: 'floor-0',
        buildingId: 'bldg-stage-s',
        level: 0,
        name: '1st Floor',
        floorHeight: 3200,
        boundary: {
          points: [
            { x: 1500, y: 2000 },
            { x: 10500, y: 2000 },
            { x: 10500, y: 13500 },
            { x: 1500, y: 13500 },
          ],
        },
        rooms: [
          {
            id: 'room-living',
            floorId: 'floor-0',
            name: 'Living Room',
            type: RoomType.Living,
            x: 1500,
            y: 2000,
            width: 5000,
            height: 6000,
            area: 30000000,
            rotation: 0,
            priority: 1,
            tags: [],
            adjacencyRequirements: [],
            daylightRequirement: 1 as any,
            privacyRequirement: 1 as any,
            ventilationRequired: true,
            isFixed: false,
            floorMaterial: 'italian_marble',
            wallMaterial: 'fluted_oak',
            boundary: {
              points: [
                { x: 1500, y: 2000 },
                { x: 6500, y: 2000 },
                { x: 6500, y: 8000 },
                { x: 1500, y: 8000 },
              ],
            },
          },
        ],
        walls: [
          {
            id: 'wall-north',
            floorId: 'floor-0',
            startPoint: { x: 1500, y: 2000 },
            endPoint: { x: 6500, y: 2000 },
            thickness: 230,
            type: WallType.External,
            roomIds: ['room-living'],
            hasOpening: true,
            loadBearing: true,
          },
        ],
        doors: [
          {
            id: 'door-entry',
            floorId: 'floor-0',
            wallId: 'wall-north',
            position: { x: 2800, y: 2000 },
            width: 1050,
            height: 2200,
            type: DoorType.Double,
            swingDirection: SwingDirection.Inward,
            connectsRooms: ['__outside__', 'room-living'],
            style: 'french_double_glass',
            doorFinish: 'walnut',
            doorHardware: 'brushed_brass',
          },
        ],
        windows: [
          {
            id: 'win-front',
            floorId: 'floor-0',
            wallId: 'wall-north',
            position: { x: 4800, y: 2000 },
            width: 1800,
            height: 1500,
            sillHeight: 600,
            type: WindowType.Sliding,
            roomId: 'room-living',
            style: 'sliding_3_track',
            windowFrameFinish: 'champagne_bronze',
            windowGlassTint: 'solar_grey',
            windowMullions: true,
          },
        ],
        stairs: [],
        columns: [],
        furniture: [
          {
            id: 'furn-sofa-1',
            type: 'sofa',
            roomId: 'room-living',
            floorId: 'floor-0',
            category: 'furniture',
            kind: 'sofa_3seater',
            label: 'Sofa 3-Seater',
            mountType: 'floor',
            xMm: 2200,
            yMm: 4500,
            widthMm: 2100,
            depthMm: 900,
            heightMm: 820,
            rotationDeg: 90,
            layer: 'A-FURN',
            furnitureFinish: 'cognac_leather',
          },
        ],
      },
    ],
  };
}

describe('Stage S Interior Customization & Protocol Round-Trip', () => {
  it('validates Stage S HostToStudio and StudioToHost bridge messages', () => {
    const hostMsgs: HostToStudioMessage[] = [
      { type: 'SET_LIGHTING_PRESET', preset: 'golden' },
      { type: 'SET_INTERIOR_THEME', themeId: 'japandi_oak' },
      {
        type: 'APPLY_CUSTOMIZATION',
        nodeId: 'zone_room-living',
        nodeType: 'room',
        patch: { floorMaterial: 'herringbone_oak' },
      },
      {
        type: 'BULK_CUSTOMIZE',
        scope: 'all_doors',
        patch: { doorFinish: 'teak', doorHardware: 'brushed_brass' },
      },
      { type: 'TOGGLE_HIERARCHY_DRAWER', open: true },
      { type: 'CAPTURE_STUDIO_RENDER', requestId: 'render-1', width: 1920, height: 1080 },
      { type: 'UNDO_3D' },
    ];
    for (const msg of hostMsgs) {
      expect(isHostMessage(msg)).toBe(true);
    }

    const studioMsgs: StudioToHostMessage[] = [
      {
        type: 'HOVER_NODE',
        nodeId: 'door_door-entry',
        nodeType: 'door',
        label: 'Door door-entry',
        screenX: 420,
        screenY: 310,
      },
      {
        type: 'STUDIO_RENDER_READY',
        requestId: 'render-1',
        dataUrl: 'data:image/png;base64,AAA=',
        width: 1920,
        height: 1080,
        byteSize: 220000,
        lightingPreset: 'golden',
      },
      { type: 'LIGHTING_PRESET_CHANGED', preset: 'evening' },
    ];
    for (const msg of studioMsgs) {
      expect(isStudioMessage(msg)).toBe(true);
    }
  });

  it('round-trips interiorTheme, room finishes, door style/finish/hardware, window style/frame/tint/mullions, and furniture finish', () => {
    const building = createStageSBuilding();
    const { scene } = canonicalToPascal(building, { synthesizeWalls: false });

    const bldgNode = Object.values(scene.nodes).find((n: any) => n.type === 'building') as any;
    expect(bldgNode.metadata?.interiorTheme).toBe('italian_marble_luxury');

    const zoneNode = scene.nodes['zone_room-living'] as any;
    expect(zoneNode.metadata?.floorMaterial).toBe('italian_marble');
    expect(zoneNode.metadata?.wallMaterial).toBe('fluted_oak');

    const doorNode = scene.nodes['door_door-entry'] as any;
    expect(doorNode.metadata?.doorStyle).toBe('french_double_glass');
    expect(doorNode.metadata?.doorFinish).toBe('walnut');
    expect(doorNode.metadata?.doorHardware).toBe('brushed_brass');

    const winNode = scene.nodes['window_win-front'] as any;
    expect(winNode.metadata?.windowStyle).toBe('sliding_3_track');
    expect(winNode.metadata?.windowFrameFinish).toBe('champagne_bronze');
    expect(winNode.metadata?.windowGlassTint).toBe('solar_grey');
    expect(winNode.metadata?.windowMullions).toBe(true);

    const itemNode = scene.nodes['item_furn-sofa-1'] as any;
    expect(itemNode.metadata?.furnitureFinish).toBe('cognac_leather');

    // Mutate in 3D scene and verify pascalToCanonicalPatch persists every field back
    bldgNode.metadata.interiorTheme = 'japandi_oak';
    zoneNode.metadata.floorMaterial = 'herringbone_oak';
    zoneNode.metadata.wallMaterial = 'sage_accent';
    doorNode.metadata.doorStyle = 'paneled_classic';
    doorNode.metadata.doorFinish = 'teak';
    doorNode.metadata.doorHardware = 'matte_black';
    winNode.metadata.windowStyle = 'french_mullion';
    winNode.metadata.windowFrameFinish = 'anodized_black';
    winNode.metadata.windowGlassTint = 'blue_green';
    winNode.metadata.windowMullions = false;
    itemNode.metadata.furnitureFinish = 'sage_velvet';

    const patched = pascalToCanonicalPatch(scene, building);
    expect(patched.metadata.interiorTheme).toBe('japandi_oak');

    const patchedRoom = patched.floors[0]!.rooms[0]!;
    expect(patchedRoom.floorMaterial).toBe('herringbone_oak');
    expect(patchedRoom.wallMaterial).toBe('sage_accent');

    const patchedDoor = patched.floors[0]!.doors[0]!;
    expect(patchedDoor.style).toBe('paneled_classic');
    expect(patchedDoor.doorFinish).toBe('teak');
    expect(patchedDoor.doorHardware).toBe('matte_black');

    const patchedWin = patched.floors[0]!.windows[0]!;
    expect(patchedWin.style).toBe('french_mullion');
    expect(patchedWin.windowFrameFinish).toBe('anodized_black');
    expect(patchedWin.windowGlassTint).toBe('blue_green');
    expect(patchedWin.windowMullions).toBe(false);

    const patchedFurn = patched.floors[0]!.furniture![0]!;
    expect(patchedFurn.furnitureFinish).toBe('sage_velvet');
  });
});
