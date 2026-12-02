import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { getLevelElevations, useScene } from '@pascal-app/core';
import { useViewer } from '@pascal-app/viewer';
import { studioStageStore, useStudioStageStore } from './studio-stage-store';

export const WALKTHROUGH_EYE_HEIGHT_M = 1.65;
export const WALKTHROUGH_CEILING_HEIGHT_M = 3.0;

interface WallSegment2D {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  halfThick: number;
}

interface RoomZoneInfo {
  zoneId: string;
  roomId: string;
  name: string;
  polygon: Array<[number, number]>;
  cx: number;
  cz: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  levelId: string;
  baseY: number;
}

function pointInPolygon2D(px: number, pz: number, poly: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i]![0];
    const zi = poly[i]![1];
    const xj = poly[j]![0];
    const zj = poly[j]![1];
    const intersect = zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function distPointToSegmentSq(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): { distSq: number; closestX: number; closestZ: number } {
  const vx = bx - ax;
  const vz = bz - az;
  const lenSq = vx * vx + vz * vz;
  if (lenSq < 1e-8) {
    const dx = px - ax;
    const dz = pz - az;
    return { distSq: dx * dx + dz * dz, closestX: ax, closestZ: az };
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / lenSq));
  const cx = ax + t * vx;
  const cz = az + t * vz;
  const dx = px - cx;
  const dz = pz - cz;
  return { distSq: dx * dx + dz * dz, closestX: cx, closestZ: cz };
}

function rayDistToWalls2D(
  ox: number,
  oz: number,
  dx: number,
  dz: number,
  walls: WallSegment2D[],
): number {
  let minT = 20;
  for (const w of walls) {
    const sx = w.bx - w.ax;
    const sz = w.bz - w.az;
    const denom = dx * sz - dz * sx;
    if (Math.abs(denom) < 1e-6) continue;
    const qpx = w.ax - ox;
    const qpz = w.az - oz;
    const t = (qpx * sz - qpz * sx) / denom;
    const u = (qpx * dz - qpz * dx) / denom;
    if (t > 0.05 && u >= 0 && u <= 1 && t < minT) {
      minT = t;
    }
  }
  return minT;
}

function findBestOpenYaw(ox: number, oz: number, walls: WallSegment2D[], preferredYaw?: number): number {
  if (preferredYaw !== undefined) {
    const pDist = rayDistToWalls2D(ox, oz, -Math.sin(preferredYaw), -Math.cos(preferredYaw), walls);
    if (pDist >= 2.0) return preferredYaw;
  }
  let bestYaw = preferredYaw ?? -Math.PI / 4;
  let bestDist = -1;
  for (let i = 0; i < 8; i++) {
    const yaw = (i * Math.PI) / 4;
    const d = rayDistToWalls2D(ox, oz, -Math.sin(yaw), -Math.cos(yaw), walls);
    if (d > bestDist) {
      bestDist = d;
      bestYaw = yaw;
    }
  }
  return bestYaw;
}

function emitTelemetry(payload: Record<string, unknown>): void {
  window.dispatchEvent(new CustomEvent('stage-s-bridge-emit', { detail: payload }));
}

export const WalkthroughController: React.FC = () => {
  const { camera, controls, gl } = useThree();
  const nodes = useScene((s) => s.nodes) as Record<string, any>;
  const selectedLevelId = useViewer((v) => v.selection?.levelId);
  const walkthroughProActive = useStudioStageStore((s) => s.walkthroughProActive);
  const walkthroughSpawn = useStudioStageStore((s) => s.walkthroughSpawn);
  const pendingWalkthroughJump = useStudioStageStore((s) => s.pendingWalkthroughJump);

  const [teleportRingPos, setTeleportRingPos] = useState<[number, number, number] | null>(null);
  const savedOrbitRef = useRef<{
    pos: THREE.Vector3;
    target: THREE.Vector3;
    fov: number;
  } | null>(null);

  const poseRef = useRef({
    x: 0,
    y: WALKTHROUGH_EYE_HEIGHT_M,
    z: 0,
    yawRad: 0,
    pitchRad: -0.04,
    baseY: 0,
    activeLevelId: '',
  });
  const keysRef = useRef<Set<string>>(new Set());
  const dragRef = useRef<{ active: boolean; lastX: number; lastY: number; movedPx: number }>({
    active: false,
    lastX: 0,
    lastY: 0,
    movedPx: 0,
  });
  const lastTelemetrySigRef = useRef('');

  const pascalLevelElevs = useMemo(() => getLevelElevations(nodes), [nodes]);

  const activeLevelId = useMemo(() => {
    const hasLoadedZones = (lvlId?: string | null) =>
      Boolean(lvlId && Object.values(nodes).some((n: any) => n?.type === 'zone' && n.parentId === lvlId));
    if (hasLoadedZones(walkthroughSpawn?.levelId)) return walkthroughSpawn!.levelId!;
    if (hasLoadedZones(selectedLevelId)) return selectedLevelId!;
    const firstZone = Object.values(nodes).find((n: any) => n?.type === 'zone' && n.parentId) as any;
    if (firstZone?.parentId) return String(firstZone.parentId);
    if (selectedLevelId && nodes[selectedLevelId]) return selectedLevelId;
    const g = Object.values(nodes).find((n: any) => n?.type === 'level' && n.level === 0) as any;
    if (g) return g.id;
    const first = Object.values(nodes).find((n: any) => n?.type === 'level') as any;
    return first?.id ?? '';
  }, [nodes, selectedLevelId, walkthroughSpawn?.levelId]);

  const baseY = useMemo(
    () => (activeLevelId ? (pascalLevelElevs.get(activeLevelId)?.baseY ?? 0) : 0),
    [activeLevelId, pascalLevelElevs],
  );

  // Room polygons on the active floor
  const rooms = useMemo<RoomZoneInfo[]>(() => {
    const list: RoomZoneInfo[] = [];
    for (const raw of Object.values(nodes)) {
      if (!raw || (raw as any).type !== 'zone') continue;
      const z = raw as any;
      if (activeLevelId && z.parentId !== activeLevelId) continue;
      if (!Array.isArray(z.polygon) || z.polygon.length < 3) continue;
      const spaceUse = String(z.metadata?.spaceUse ?? '').toUpperCase();
      const archRole = String(z.metadata?.architecturalRole ?? '').toUpperCase();
      if (
        spaceUse === 'VOID' ||
        archRole === 'BUILDING_RECESS' ||
        z.metadata?.openToSky === true ||
        /void|recess|cutout|\bots\b|lightwell/i.test(String(z.name || ''))
      ) {
        continue;
      }
      let sx = 0;
      let sz = 0;
      let polyArea2 = 0;
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (let i = 0; i < z.polygon.length; i++) {
        const [px, pz] = z.polygon[i]!;
        const [nx, nz] = z.polygon[(i + 1) % z.polygon.length]!;
        polyArea2 += px * nz - nx * pz;
        sx += px;
        sz += pz;
        minX = Math.min(minX, px);
        maxX = Math.max(maxX, px);
        minZ = Math.min(minZ, pz);
        maxZ = Math.max(maxZ, pz);
      }
      if (!Number.isFinite(polyArea2) || Math.abs(polyArea2) * 0.5 < 0.05) continue;
      list.push({
        zoneId: z.id,
        roomId: String(z.metadata?.canonicalRoomId ?? z.id),
        name: String(z.name || 'Room'),
        polygon: z.polygon,
        cx: sx / z.polygon.length,
        cz: sz / z.polygon.length,
        minX,
        maxX,
        minZ,
        maxZ,
        levelId: z.parentId,
        baseY: pascalLevelElevs.get(z.parentId)?.baseY ?? baseY,
      });
    }
    return list;
  }, [nodes, activeLevelId, pascalLevelElevs, baseY]);

  // 2D solid wall collision segments (cut cleanly by doorways >= 0.72m wide)
  const wallColliders = useMemo<WallSegment2D[]>(() => {
    const out: WallSegment2D[] = [];
    const doorsByWall = new Map<string, Array<{ center: number; halfSpan: number }>>();
    for (const raw of Object.values(nodes)) {
      if (!raw || (raw as any).type !== 'door') continue;
      const d = raw as any;
      if (!d.parentId || !Array.isArray(d.position)) continue;
      const along = Number(d.position[0] ?? 0);
      const span = Math.max(0.76, Number(d.width ?? 0.9) + 0.14);
      const arr = doorsByWall.get(d.parentId) ?? [];
      arr.push({ center: along, halfSpan: span / 2 });
      doorsByWall.set(d.parentId, arr);
    }

    for (const raw of Object.values(nodes)) {
      if (!raw || (raw as any).type !== 'wall') continue;
      const w = raw as any;
      if (activeLevelId && w.parentId !== activeLevelId) continue;
      if (!Array.isArray(w.start) || !Array.isArray(w.end)) continue;
      const ax = Number(w.start[0]);
      const az = Number(w.start[1]);
      const bx = Number(w.end[0]);
      const bz = Number(w.end[1]);
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.2) continue;
      const ux = (bx - ax) / len;
      const uz = (bz - az) / len;
      const halfThick = Math.max(0.08, Number(w.thickness ?? 0.2) * 0.5);
      const openings = (doorsByWall.get(w.id) ?? []).sort((a, b) => a.center - b.center);
      if (openings.length === 0) {
        out.push({ ax, az, bx, bz, halfThick });
        continue;
      }
      let cursor = 0;
      for (const op of openings) {
        const startGap = Math.max(0, op.center - op.halfSpan);
        const endGap = Math.min(len, op.center + op.halfSpan);
        if (startGap - cursor > 0.15) {
          out.push({
            ax: ax + ux * cursor,
            az: az + uz * cursor,
            bx: ax + ux * startGap,
            bz: az + uz * startGap,
            halfThick,
          });
        }
        cursor = Math.max(cursor, endGap);
      }
      if (len - cursor > 0.15) {
        out.push({
          ax: ax + ux * cursor,
          az: az + uz * cursor,
          bx,
          bz,
          halfThick,
        });
      }
    }
    return out;
  }, [nodes, activeLevelId]);

  // Merged upper walls (1.35m..3.0m), ceilings, downlights & coves (4 total draw calls, <10ms!)
  const ceilingEnclosures = useMemo(() => {
    if (!walkthroughProActive) return null;
    const ceilGeos: THREE.BufferGeometry[] = [];
    const dlGeos: THREE.BufferGeometry[] = [];
    const coveGeos: THREE.BufferGeometry[] = [];
    const pendantStemGeos: THREE.BufferGeometry[] = [];
    const upperWallGeos: THREE.BufferGeometry[] = [];

    for (const r of rooms) {
      const sh = new THREE.Shape();
      r.polygon.forEach(([px, pz], idx) => {
        if (idx === 0) sh.moveTo(px, -pz);
        else sh.lineTo(px, -pz);
      });
      sh.closePath();
      const cg = new THREE.ShapeGeometry(sh);
      cg.rotateX(-Math.PI / 2);
      cg.translate(0, r.baseY + WALKTHROUGH_CEILING_HEIGHT_M - 0.02, 0);
      ceilGeos.push(cg);

      const dl = new THREE.CylinderGeometry(0.16, 0.16, 0.03, 12);
      dl.translate(r.cx, r.baseY + WALKTHROUGH_CEILING_HEIGHT_M - 0.04, r.cz);
      dlGeos.push(dl);

      // Architectural stepped perimeter recessed LED cove tray + Living/Dining hanging chandelier globes
      const rw = Math.max(1.0, r.maxX - r.minX - 0.45);
      const rd = Math.max(1.0, r.maxZ - r.minZ - 0.45);
      const cove = new THREE.RingGeometry(Math.min(rw, rd) * 0.42, Math.min(rw, rd) * 0.46, 4);
      cove.rotateX(-Math.PI / 2);
      cove.translate(r.cx, r.baseY + WALKTHROUGH_CEILING_HEIGHT_M - 0.055, r.cz);
      coveGeos.push(cove);

      if (/living|dining/i.test(r.name)) {
        const stem = new THREE.CylinderGeometry(0.012, 0.012, 0.52, 8);
        stem.translate(r.cx, r.baseY + WALKTHROUGH_CEILING_HEIGHT_M - 0.28, r.cz);
        pendantStemGeos.push(stem);
        const bar = new THREE.BoxGeometry(0.76, 0.022, 0.022);
        bar.translate(r.cx, r.baseY + WALKTHROUGH_CEILING_HEIGHT_M - 0.53, r.cz);
        pendantStemGeos.push(bar);
        for (const gx of [-0.28, 0, 0.28]) {
          const globe = new THREE.SphereGeometry(0.085, 14, 10);
          globe.translate(r.cx + gx, r.baseY + WALKTHROUGH_CEILING_HEIGHT_M - 0.58, r.cz);
          dlGeos.push(globe);
        }
      }
    }

    // Build upper-wall spans above cutaway height cleanly leaving doorway gaps open
    for (const seg of wallColliders) {
      const dx = seg.bx - seg.ax;
      const dz = seg.bz - seg.az;
      const len = Math.hypot(dx, dz);
      if (len < 0.08) continue;
      const startY = baseY + 1.32;
      const h = WALKTHROUGH_CEILING_HEIGHT_M - 1.32;
      const g = new THREE.BoxGeometry(len, h, seg.halfThick * 2);
      g.rotateY(-Math.atan2(dz, dx));
      g.translate((seg.ax + seg.bx) / 2, startY + h / 2, (seg.az + seg.bz) / 2);
      upperWallGeos.push(g);
    }

    // Add transom headers above doorways (from 2.15m to 3.0m)
    for (const raw of Object.values(nodes)) {
      if (!raw || (raw as any).type !== 'door') continue;
      const d = raw as any;
      const wall = d.parentId ? (nodes[d.parentId] as any) : null;
      if (!wall || (activeLevelId && wall.parentId !== activeLevelId)) continue;
      if (!Array.isArray(wall.start) || !Array.isArray(wall.end)) continue;
      const dx = wall.end[0] - wall.start[0];
      const dz = wall.end[1] - wall.start[1];
      const len = Math.hypot(dx, dz) || 1;
      const along = Array.isArray(d.position) ? Number(d.position[0] ?? len / 2) : len / 2;
      const dw = Math.max(0.7, Number(d.width ?? 0.95) + 0.16);
      const transomH = Math.max(0.4, WALKTHROUGH_CEILING_HEIGHT_M - 2.12);
      const thick = Math.max(0.14, Number(wall.thickness ?? 0.2));
      const g = new THREE.BoxGeometry(dw, transomH, thick);
      g.rotateY(-Math.atan2(dz, dx));
      g.translate(
        wall.start[0] + (dx / len) * along,
        baseY + 2.12 + transomH / 2,
        wall.start[1] + (dz / len) * along,
      );
      upperWallGeos.push(g);
    }

    const mergeSafe = (arr: THREE.BufferGeometry[]) => {
      if (arr.length === 0) return null;
      const normalized = arr.map((g) => (g.index ? g.toNonIndexed() : g));
      const merged = normalized.length === 1 ? normalized[0]! : mergeGeometries(normalized, false);
      arr.forEach((g) => { if (g !== merged) g.dispose(); });
      normalized.forEach((g) => { if (g !== merged) g.dispose(); });
      return merged;
    };

    return {
      ceilingGeo: mergeSafe(ceilGeos),
      downlightGeo: mergeSafe(dlGeos),
      coveGeo: mergeSafe(coveGeos),
      pendantStemGeo: mergeSafe(pendantStemGeos),
      upperWallGeo: mergeSafe(upperWallGeos),
    };
  }, [walkthroughProActive, rooms, wallColliders, nodes, activeLevelId, baseY]);

  useEffect(() => {
    return () => {
      ceilingEnclosures?.ceilingGeo?.dispose();
      ceilingEnclosures?.downlightGeo?.dispose();
      ceilingEnclosures?.coveGeo?.dispose();
      ceilingEnclosures?.pendantStemGeo?.dispose();
      ceilingEnclosures?.upperWallGeo?.dispose();
    };
  }, [ceilingEnclosures]);

  const resolveRoomAt = (x: number, z: number): RoomZoneInfo | undefined => {
    for (const r of rooms) {
      if (pointInPolygon2D(x, z, r.polygon)) return r;
    }
    let best: RoomZoneInfo | undefined;
    let bestDist = Infinity;
    for (const r of rooms) {
      const d = Math.hypot(x - r.cx, z - r.cz);
      if (d < bestDist) {
        bestDist = d;
        best = r;
      }
    }
    return best;
  };

  // Enter / exit Pro Walkthrough (no native pointer lock)
  useEffect(() => {
    const orbitCtrl = controls as any;
    if (walkthroughProActive) {
      if (!savedOrbitRef.current) {
        const curPos = camera.position.clone();
        const curTgt = new THREE.Vector3();
        try {
          orbitCtrl?.getPosition?.(curPos);
          orbitCtrl?.getTarget?.(curTgt);
        } catch {
          if (orbitCtrl?.target) curTgt.copy(orbitCtrl.target);
        }
        savedOrbitRef.current = {
          pos: curPos,
          target: curTgt,
          fov: camera instanceof THREE.PerspectiveCamera ? camera.fov : 50,
        };
      }
      if (orbitCtrl && 'enabled' in orbitCtrl) {
        orbitCtrl.enabled = false;
      }
      if (camera instanceof THREE.PerspectiveCamera) {
        camera.fov = 62;
        camera.updateProjectionMatrix();
      }
      const fallbackRoom = rooms.find((r) => /living/i.test(r.name)) ?? rooms.find((r) => /dining|hall/i.test(r.name)) ?? rooms[0];
      const spawnX = walkthroughSpawn?.x ?? fallbackRoom?.cx ?? camera.position.x;
      const spawnZ = walkthroughSpawn?.z ?? fallbackRoom?.cz ?? camera.position.z;
      const spawnBaseY = baseY;
      const spawnEyeY = spawnBaseY + WALKTHROUGH_EYE_HEIGHT_M;
      const yaw = findBestOpenYaw(spawnX, spawnZ, wallColliders, walkthroughSpawn?.yawRad);
      const pitch = -0.1;
      poseRef.current = {
        x: spawnX,
        y: spawnEyeY,
        z: spawnZ,
        yawRad: yaw,
        pitchRad: pitch,
        baseY: spawnBaseY,
        activeLevelId,
      };
      camera.position.set(spawnX, spawnEyeY, spawnZ);
      camera.rotation.order = 'YXZ';
      camera.rotation.y = yaw;
      camera.rotation.x = pitch;
      camera.rotation.z = 0;

      const curRoom = resolveRoomAt(spawnX, spawnZ);
      const telemetry = {
        type: 'WALKTHROUGH_TELEMETRY',
        active: true,
        x: spawnX,
        y: spawnEyeY,
        z: spawnZ,
        yawRad: yaw,
        pitchRad: pitch,
        eyeHeightM: WALKTHROUGH_EYE_HEIGHT_M,
        ceilingHeightM: WALKTHROUGH_CEILING_HEIGHT_M,
        currentRoomId: curRoom?.roomId ?? walkthroughSpawn?.roomId,
        currentRoomName: curRoom?.name ?? walkthroughSpawn?.roomName ?? 'Living Room',
        levelId: activeLevelId,
      };
      (window as any).__STAGE_W2_WALKTHROUGH__ = telemetry;
      lastTelemetrySigRef.current = `${spawnX.toFixed(2)}:${spawnZ.toFixed(2)}:${yaw.toFixed(2)}:${pitch.toFixed(2)}:${telemetry.currentRoomId ?? ''}`;
      emitTelemetry(telemetry);
    } else if (savedOrbitRef.current) {
      const saved = savedOrbitRef.current;
      savedOrbitRef.current = null;
      lastTelemetrySigRef.current = '';
      if (camera instanceof THREE.PerspectiveCamera) {
        camera.fov = saved.fov;
        camera.updateProjectionMatrix();
      }
      if (orbitCtrl) {
        if ('enabled' in orbitCtrl) orbitCtrl.enabled = true;
        if (typeof orbitCtrl.setLookAt === 'function') {
          orbitCtrl.setLookAt(
            saved.pos.x,
            saved.pos.y,
            saved.pos.z,
            saved.target.x,
            saved.target.y,
            saved.target.z,
            false,
          );
          orbitCtrl.update?.(0.016);
        } else {
          camera.position.copy(saved.pos);
          if (orbitCtrl.target) orbitCtrl.target.copy(saved.target);
          orbitCtrl.update?.();
        }
      } else {
        camera.position.copy(saved.pos);
      }
      setTeleportRingPos(null);
      (window as any).__STAGE_W2_WALKTHROUGH__ = { active: false };
      emitTelemetry({
        type: 'WALKTHROUGH_TELEMETRY',
        active: false,
        x: camera.position.x,
        y: camera.position.y,
        z: camera.position.z,
        yawRad: 0,
        pitchRad: 0,
        eyeHeightM: WALKTHROUGH_EYE_HEIGHT_M,
        ceilingHeightM: WALKTHROUGH_CEILING_HEIGHT_M,
        levelId: activeLevelId,
      });
    }
  }, [walkthroughProActive]);

  // Consume Quick Room Jump requests cleanly
  useEffect(() => {
    if (!walkthroughProActive || !pendingWalkthroughJump) return;
    const match =
      rooms.find((r) => r.zoneId === pendingWalkthroughJump.zoneId || r.roomId === pendingWalkthroughJump.roomId) ??
      rooms.find((r) => r.name.toLowerCase().includes(pendingWalkthroughJump.roomId.toLowerCase()));
    if (match) {
      const targetY = match.baseY + WALKTHROUGH_EYE_HEIGHT_M;
      const openYaw = findBestOpenYaw(match.cx, match.cz, wallColliders);
      poseRef.current.x = match.cx;
      poseRef.current.y = targetY;
      poseRef.current.z = match.cz;
      poseRef.current.baseY = match.baseY;
      poseRef.current.yawRad = openYaw;
      poseRef.current.pitchRad = -0.1;
      camera.position.set(match.cx, targetY, match.cz);
      camera.rotation.order = 'YXZ';
      camera.rotation.y = openYaw;
      camera.rotation.x = poseRef.current.pitchRad;
      camera.rotation.z = 0;
      setTeleportRingPos([match.cx, match.baseY + 0.04, match.cz]);
      const jumpTelemetry = {
        type: 'WALKTHROUGH_TELEMETRY',
        active: true,
        x: match.cx,
        y: targetY,
        z: match.cz,
        yawRad: poseRef.current.yawRad,
        pitchRad: poseRef.current.pitchRad,
        eyeHeightM: WALKTHROUGH_EYE_HEIGHT_M,
        ceilingHeightM: WALKTHROUGH_CEILING_HEIGHT_M,
        currentRoomId: match.roomId,
        currentRoomName: match.name,
        levelId: activeLevelId,
      };
      (window as any).__STAGE_W2_WALKTHROUGH__ = jumpTelemetry;
      lastTelemetrySigRef.current = `${match.cx.toFixed(2)}:${match.cz.toFixed(2)}:${poseRef.current.yawRad.toFixed(2)}:${poseRef.current.pitchRad.toFixed(2)}:${match.roomId}`;
      emitTelemetry(jumpTelemetry);
    }
    studioStageStore.clearWalkthroughJump();
  }, [walkthroughProActive, pendingWalkthroughJump, rooms, activeLevelId, camera]);

  // Keyboard & mouse drag look + 1-click floor teleport listeners (zero pointer-lock!)
  useEffect(() => {
    if (!walkthroughProActive) return;
    const dom = gl.domElement;

    const onKeyDown = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift'].includes(k)) {
        keysRef.current.add(k);
      }
      if (k === 'escape') {
        studioStageStore.setWalkthroughProActive(false);
        emitTelemetry({ type: 'WALKTHROUGH_EXIT_REQUESTED' });
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.key.toLowerCase());
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      dragRef.current = { active: true, lastX: e.clientX, lastY: e.clientY, movedPx: 0 };
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!dragRef.current.active) return;
      const dx = e.clientX - dragRef.current.lastX;
      const dy = e.clientY - dragRef.current.lastY;
      dragRef.current.lastX = e.clientX;
      dragRef.current.lastY = e.clientY;
      dragRef.current.movedPx += Math.hypot(dx, dy);
      poseRef.current.yawRad -= dx * 0.0042;
      poseRef.current.pitchRad = Math.max(-0.85, Math.min(0.85, poseRef.current.pitchRad - dy * 0.0036));
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!dragRef.current.active) return;
      const totalMove = dragRef.current.movedPx;
      dragRef.current.active = false;
      // Clean 1-click floor teleport when user clicks without dragging
      if (totalMove <= 5 && e.button === 0) {
        const rect = dom.getBoundingClientRect();
        const ndcX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
        const ndcY = -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
        const raycaster = new THREE.Raycaster();
        raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
        const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -poseRef.current.baseY);
        const hit = new THREE.Vector3();
        if (raycaster.ray.intersectPlane(floorPlane, hit)) {
          const targetRoom = rooms.find((r) => pointInPolygon2D(hit.x, hit.z, r.polygon));
          if (targetRoom) {
            poseRef.current.x = hit.x;
            poseRef.current.z = hit.z;
            poseRef.current.y = targetRoom.baseY + WALKTHROUGH_EYE_HEIGHT_M;
            setTeleportRingPos([hit.x, targetRoom.baseY + 0.04, hit.z]);
            emitTelemetry({
              type: 'WALKTHROUGH_TELEMETRY',
              active: true,
              x: poseRef.current.x,
              y: poseRef.current.y,
              z: poseRef.current.z,
              yawRad: poseRef.current.yawRad,
              pitchRad: poseRef.current.pitchRad,
              eyeHeightM: WALKTHROUGH_EYE_HEIGHT_M,
              ceilingHeightM: WALKTHROUGH_CEILING_HEIGHT_M,
              currentRoomId: targetRoom.roomId,
              currentRoomName: targetRoom.name,
              levelId: activeLevelId,
            });
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    dom.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      keysRef.current.clear();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      dom.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [walkthroughProActive, gl, camera, rooms, activeLevelId]);

  useFrame((_, rawDelta) => {
    if (!walkthroughProActive) return;
    const dt = Math.min(0.05, Math.max(0.001, rawDelta));
    const keys = keysRef.current;

    if (keys.has('arrowleft')) poseRef.current.yawRad += 1.65 * dt;
    if (keys.has('arrowright')) poseRef.current.yawRad -= 1.65 * dt;

    let fwd = 0;
    let strafe = 0;
    if (keys.has('w') || keys.has('arrowup')) fwd += 1;
    if (keys.has('s') || keys.has('arrowdown')) fwd -= 1;
    if (keys.has('d')) strafe += 1;
    if (keys.has('a')) strafe -= 1;

    if (fwd !== 0 || strafe !== 0) {
      const speed = keys.has('shift') ? 5.4 : 3.4;
      const yaw = poseRef.current.yawRad;
      const fx = -Math.sin(yaw);
      const fz = -Math.cos(yaw);
      const rx = Math.cos(yaw);
      const rz = -Math.sin(yaw);
      const mag = Math.hypot(fwd, strafe) || 1;
      let nextX = poseRef.current.x + ((fx * fwd + rx * strafe) / mag) * speed * dt;
      let nextZ = poseRef.current.z + ((fz * fwd + rz * strafe) / mag) * speed * dt;

      // 2D sliding collision against solid wall segments
      const bodyRadius = 0.24;
      for (const seg of wallColliders) {
        const hit = distPointToSegmentSq(nextX, nextZ, seg.ax, seg.az, seg.bx, seg.bz);
        const minR = seg.halfThick + bodyRadius;
        if (hit.distSq < minR * minR && hit.distSq > 1e-8) {
          const d = Math.sqrt(hit.distSq);
          const push = minR - d;
          nextX += ((nextX - hit.closestX) / d) * push;
          nextZ += ((nextZ - hit.closestZ) / d) * push;
        }
      }
      poseRef.current.x = nextX;
      poseRef.current.z = nextZ;
    }

    poseRef.current.y = poseRef.current.baseY + WALKTHROUGH_EYE_HEIGHT_M;
    camera.position.set(poseRef.current.x, poseRef.current.y, poseRef.current.z);
    camera.rotation.order = 'YXZ';
    camera.rotation.y = poseRef.current.yawRad;
    camera.rotation.x = poseRef.current.pitchRad;
    camera.rotation.z = 0;

    const curRoom = resolveRoomAt(poseRef.current.x, poseRef.current.z);
    const sig = `${poseRef.current.x.toFixed(2)}:${poseRef.current.z.toFixed(2)}:${poseRef.current.yawRad.toFixed(2)}:${poseRef.current.pitchRad.toFixed(2)}:${curRoom?.roomId ?? ''}`;
    if (sig !== lastTelemetrySigRef.current) {
      lastTelemetrySigRef.current = sig;
      const telemetry = {
        type: 'WALKTHROUGH_TELEMETRY',
        active: true,
        x: poseRef.current.x,
        y: poseRef.current.y,
        z: poseRef.current.z,
        yawRad: poseRef.current.yawRad,
        pitchRad: poseRef.current.pitchRad,
        eyeHeightM: WALKTHROUGH_EYE_HEIGHT_M,
        ceilingHeightM: WALKTHROUGH_CEILING_HEIGHT_M,
        currentRoomId: curRoom?.roomId,
        currentRoomName: curRoom?.name ?? 'Living Room',
        levelId: activeLevelId,
      };
      (window as any).__STAGE_W2_WALKTHROUGH__ = telemetry;
      emitTelemetry(telemetry);
    }
  });

  if (!walkthroughProActive) {
    return null;
  }

  return (
    <group name="StageW2WalkthroughEnclosures" raycast={() => null}>
      {ceilingEnclosures?.upperWallGeo && (
        <mesh geometry={ceilingEnclosures.upperWallGeo}>
          <meshStandardMaterial color="#EFEAE0" roughness={0.86} metalness={0.02} />
        </mesh>
      )}
      {ceilingEnclosures?.ceilingGeo && (
        <mesh geometry={ceilingEnclosures.ceilingGeo}>
          <meshStandardMaterial color="#F7F6F3" roughness={0.86} metalness={0.02} side={THREE.DoubleSide} />
        </mesh>
      )}
      {ceilingEnclosures?.downlightGeo && (
        <mesh geometry={ceilingEnclosures.downlightGeo}>
          <meshStandardMaterial color="#FFF7E6" emissive="#FFE4B5" emissiveIntensity={1.6} roughness={0.2} />
        </mesh>
      )}
      {ceilingEnclosures?.pendantStemGeo && (
        <mesh geometry={ceilingEnclosures.pendantStemGeo}>
          <meshStandardMaterial color="#CCA65A" roughness={0.24} metalness={0.88} />
        </mesh>
      )}
      {ceilingEnclosures?.coveGeo && (
        <mesh geometry={ceilingEnclosures.coveGeo}>
          <meshStandardMaterial color="#FFF0D4" emissive="#FFD599" emissiveIntensity={1.25} transparent opacity={0.82} side={THREE.DoubleSide} />
        </mesh>
      )}

      {/* 1-Click Floor Teleport Target Ring */}
      {teleportRingPos && (
        <group position={teleportRingPos}>
          <mesh rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[0.24, 0.34, 28]} />
            <meshBasicMaterial color="#06B6D4" transparent opacity={0.88} side={THREE.DoubleSide} />
          </mesh>
          <mesh rotation={[-Math.PI / 2, 0, 0]}>
            <circleGeometry args={[0.1, 20]} />
            <meshBasicMaterial color="#22D3EE" transparent opacity={0.7} side={THREE.DoubleSide} />
          </mesh>
        </group>
      )}
    </group>
  );
};
