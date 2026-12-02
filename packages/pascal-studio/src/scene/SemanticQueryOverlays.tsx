import React, { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { getLevelElevations, useScene } from '@pascal-app/core';
import { useViewer } from '@pascal-app/viewer';
import { useStudioStageStore } from './studio-stage-store';

function wifiDbmToRgba(dbm: number): [number, number, number, number] {
  // Clamp -88 (coral/dead zone) .. -40 (emerald strong signal)
  const t = Math.max(0, Math.min(1, (dbm - -88) / (-40 - -88)));
  if (t >= 0.65) {
    // Lime to Emerald
    const k = (t - 0.65) / 0.35;
    return [
      Math.round(110 - k * 94),
      Math.round(215 - k * 30),
      Math.round(65 + k * 65),
      195,
    ];
  }
  if (t >= 0.35) {
    // Amber to Lime
    const k = (t - 0.35) / 0.3;
    return [
      Math.round(245 - k * 135),
      Math.round(170 + k * 45),
      Math.round(35 + k * 30),
      188,
    ];
  }
  // Coral red to Amber
  const k = t / 0.35;
  return [
    Math.round(225 + k * 20),
    Math.round(58 + k * 112),
    Math.round(58 - k * 23),
    182,
  ];
}

export const SemanticQueryOverlays: React.FC = () => {
  const nodes = useScene((s) => s.nodes) as Record<string, any>;
  const selectedLevelId = useViewer((v) => v.selection?.levelId);
  const semanticQueryResult = useStudioStageStore((s) => s.semanticQueryResult);
  const roomLightsState = useStudioStageStore((s) => s.roomLightsState);
  const lightingPreset = useStudioStageStore((s) => s.lightingPreset);

  const pascalLevelElevs = useMemo(() => getLevelElevations(nodes), [nodes]);
  const levelBaseY = useMemo(() => {
    const targetLvl =
      semanticQueryResult?.levelId ||
      selectedLevelId ||
      (Object.values(nodes).find((n: any) => n?.type === 'level') as any)?.id;
    return targetLvl ? (pascalLevelElevs.get(targetLvl)?.baseY ?? 0) : 0;
  }, [semanticQueryResult?.levelId, selectedLevelId, nodes, pascalLevelElevs]);

  // Precompute active light fixtures either from query result OR lit rooms in store
  const activeLightFixtures = useMemo(() => {
    const out: Array<{
      zoneId: string;
      roomName: string;
      x: number;
      y: number;
      z: number;
      warmColor: string;
      on: boolean;
    }> = [];

    if (semanticQueryResult?.queryType === 'toggle_lights' && Array.isArray(semanticQueryResult.lightFixtures)) {
      for (const f of semanticQueryResult.lightFixtures) {
        const isOn = f.zoneId in roomLightsState ? Boolean(roomLightsState[f.zoneId]) : f.on;
        out.push({ ...f, on: isOn });
      }
      return out;
    }

    const activeLvl =
      selectedLevelId ||
      (Object.values(nodes).find((n: any) => n?.type === 'level') as any)?.id;
    for (const node of Object.values(nodes)) {
      if (!node || (node as any).type !== 'zone') continue;
      const z = node as any;
      if (activeLvl && z.parentId !== activeLvl) continue;
      const poly: Array<[number, number]> = Array.isArray(z.polygon) ? z.polygon : [];
      if (poly.length < 3) continue;
      const litByUser = Boolean(roomLightsState[z.id]);
      const litByEvening = lightingPreset === 'evening';
      if (!litByUser && !litByEvening) continue;
      let sx = 0;
      let sz = 0;
      for (const [px, pz] of poly) {
        sx += px;
        sz += pz;
      }
      const base = pascalLevelElevs.get(z.parentId)?.baseY ?? 0;
      out.push({
        zoneId: z.id,
        roomName: String(z.name || 'Room'),
        x: sx / poly.length,
        y: base + 2.86,
        z: sz / poly.length,
        warmColor: '#FFE5B4',
        on: true,
      });
    }
    return out;
  }, [semanticQueryResult, roomLightsState, lightingPreset, nodes, selectedLevelId, pascalLevelElevs]);

  // Build wet-zone floor polygon geometries when plumbing query is active
  const wetZoneGeometries = useMemo(() => {
    if (semanticQueryResult?.queryType !== 'plumbing_wet_zones') return [];
    const ids = new Set(semanticQueryResult.wetZoneIds ?? []);
    const geos: Array<{ id: string; geometry: THREE.BufferGeometry; y: number }> = [];
    for (const id of ids) {
      const z = nodes[id] as any;
      if (!z || !Array.isArray(z.polygon) || z.polygon.length < 3) continue;
      const shape = new THREE.Shape();
      z.polygon.forEach(([px, pz]: [number, number], idx: number) => {
        if (idx === 0) shape.moveTo(px, -pz);
        else shape.lineTo(px, -pz);
      });
      shape.closePath();
      const g = new THREE.ShapeGeometry(shape);
      g.rotateX(-Math.PI / 2);
      const baseY = pascalLevelElevs.get(z.parentId)?.baseY ?? levelBaseY;
      geos.push({ id, geometry: g, y: baseY + 0.022 });
    }
    return geos;
  }, [semanticQueryResult, nodes, pascalLevelElevs, levelBaseY]);

  useEffect(() => {
    return () => {
      wetZoneGeometries.forEach((item) => item.geometry.dispose());
    };
  }, [wetZoneGeometries]);

  // Build sunlight floor pool geometries when sunlight_solar query is active
  const sunlightZoneGeometries = useMemo(() => {
    if (semanticQueryResult?.queryType !== 'sunlight_solar') return [];
    const activeLvl =
      semanticQueryResult.levelId ||
      selectedLevelId ||
      (Object.values(nodes).find((n: any) => n?.type === 'level') as any)?.id;
    const geos: Array<{ id: string; geometry: THREE.BufferGeometry; y: number }> = [];
    for (const n of Object.values(nodes)) {
      if (!n || (n as any).type !== 'zone') continue;
      const z = n as any;
      if (activeLvl && z.parentId !== activeLvl) continue;
      if (!Array.isArray(z.polygon) || z.polygon.length < 3) continue;
      const t = String(z.metadata?.type || z.name || '').toLowerCase();
      if (t.includes('toilet') || t.includes('bath') || t.includes('corridor')) continue;
      const shape = new THREE.Shape();
      z.polygon.forEach(([px, pz]: [number, number], idx: number) => {
        if (idx === 0) shape.moveTo(px, -pz);
        else shape.lineTo(px, -pz);
      });
      shape.closePath();
      const g = new THREE.ShapeGeometry(shape);
      g.rotateX(-Math.PI / 2);
      const baseY = pascalLevelElevs.get(z.parentId)?.baseY ?? levelBaseY;
      geos.push({ id: z.id, geometry: g, y: baseY + 0.024 });
    }
    return geos;
  }, [semanticQueryResult, nodes, selectedLevelId, pascalLevelElevs, levelBaseY]);

  useEffect(() => {
    return () => {
      sunlightZoneGeometries.forEach((item) => item.geometry.dispose());
    };
  }, [sunlightZoneGeometries]);

  // Build CanvasTexture for multi-wall Wi-Fi dBm heatmap (100% WebGPU + WebGL2 safe)
  const wifiTexture = useMemo(() => {
    const grid = semanticQueryResult?.queryType === 'wifi_coverage' ? semanticQueryResult.wifiGrid : undefined;
    if (!grid || grid.cols < 2 || grid.rows < 2 || grid.dbmValues.length === 0) return null;
    const canvas = document.createElement('canvas');
    canvas.width = grid.cols;
    canvas.height = grid.rows;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const img = ctx.createImageData(grid.cols, grid.rows);
    for (let r = 0; r < grid.rows; r++) {
      for (let c = 0; c < grid.cols; c++) {
        const dbm = grid.dbmValues[r * grid.cols + c] ?? -80;
        const [cr, cg, cb, ca] = wifiDbmToRgba(dbm);
        const idx = (r * grid.cols + c) * 4;
        img.data[idx] = cr;
        img.data[idx + 1] = cg;
        img.data[idx + 2] = cb;
        img.data[idx + 3] = ca;
      }
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  }, [semanticQueryResult]);

  useEffect(() => {
    return () => {
      wifiTexture?.dispose();
    };
  }, [wifiTexture]);

  // Expose live semantic query debug telemetry for automated E2E checks
  useEffect(() => {
    const qType = semanticQueryResult?.queryType ?? 'clear';
    const matchedWindowCount = semanticQueryResult?.matchedWindows?.length ?? 0;
    const hvacCount = semanticQueryResult?.hvacUnits?.length ?? 0;
    const riserCount = semanticQueryResult?.plumbingRisers?.length ?? 0;
    const wifiAvgDbm = semanticQueryResult?.wifiGrid?.avgDbm ?? null;
    const litCount = activeLightFixtures.filter((l) => l.on).length;
    const overlayCount =
      matchedWindowCount +
      hvacCount +
      riserCount +
      wetZoneGeometries.length +
      sunlightZoneGeometries.length +
      (wifiTexture ? 1 : 0) +
      litCount;

    (window as any).__STAGE_W2_SEMANTIC_DEBUG__ = {
      queryType: qType,
      summary: semanticQueryResult?.summary ?? '',
      overlayCount,
      matchedWindowCount,
      hvacCount,
      riserCount,
      wifiAvgDbm,
      litCount,
    };
  }, [
    semanticQueryResult,
    activeLightFixtures,
    wetZoneGeometries.length,
    sunlightZoneGeometries.length,
    wifiTexture,
  ]);

  const qType = semanticQueryResult?.queryType;

  return (
    <group name="StageW2SemanticQueryOverlays" raycast={() => null}>
      {/* Windows by Facing or Sunlight Highlights */}
      {(qType === 'windows_facing' || qType === 'sunlight_solar') &&
        (semanticQueryResult?.matchedWindows ?? []).map((win) => {
          const isSolar = qType === 'sunlight_solar';
          const color = isSolar ? '#F59E0B' : '#06B6D4';
          return (
            <group
              key={`sem-win-${win.id}`}
              position={[win.worldX, win.worldY, win.worldZ]}
              rotation={[0, win.angleY, 0]}
            >
              {/* Luminous sill bar */}
              <mesh position={[0, -win.heightM * 0.48, 0]}>
                <boxGeometry args={[Math.max(0.6, win.widthM + 0.14), 0.1, 0.28]} />
                <meshStandardMaterial
                  color={color}
                  emissive={color}
                  emissiveIntensity={1.1}
                  roughness={0.25}
                />
              </mesh>
              {/* Luminous outer highlight frame */}
              <mesh>
                <boxGeometry args={[Math.max(0.6, win.widthM + 0.16), Math.max(0.6, win.heightM + 0.12), 0.22]} />
                <meshBasicMaterial color={color} transparent opacity={isSolar ? 0.34 : 0.42} />
              </mesh>
              {isSolar && (
                <mesh position={[0, -win.heightM * 0.42, 0.9]} rotation={[-Math.PI / 2, 0, 0]}>
                  <planeGeometry args={[Math.max(0.6, win.widthM), 1.8]} />
                  <meshBasicMaterial
                    color="#FDE68A"
                    transparent
                    opacity={0.35}
                    side={THREE.DoubleSide}
                    depthWrite={false}
                  />
                </mesh>
              )}
            </group>
          );
        })}

      {/* Lit Room LED Fixtures (WebGPU+WebGL2 safe — zero dynamic pointLights to avoid shader recompile stalls) */}
      {activeLightFixtures
        .filter((f) => f.on)
        .map((fix) => (
          <group key={`sem-light-${fix.zoneId}`} position={[fix.x, fix.y, fix.z]}>
            <mesh rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.2, 0.2, 0.04, 16]} />
              <meshStandardMaterial
                color="#FFF8E7"
                emissive={fix.warmColor}
                emissiveIntensity={1.6}
                roughness={0.2}
              />
            </mesh>
            <mesh position={[0, -1.25, 0]}>
              <coneGeometry args={[1.15, 2.4, 18, 1, true]} />
              <meshBasicMaterial
                color="#FFE7B3"
                transparent
                opacity={qType === 'toggle_lights' ? 0.22 : 0.12}
                side={THREE.DoubleSide}
                depthWrite={false}
              />
            </mesh>
          </group>
        ))}

      {/* HVAC System Indoor Split Units & Cool Airflow Cones */}
      {qType === 'hvac_system' &&
        (semanticQueryResult?.hvacUnits ?? []).map((ac) => {
          const dx = ac.targetPos[0] - ac.acPos[0];
          const dz = ac.targetPos[2] - ac.acPos[2];
          const yaw = Math.atan2(dx, dz);
          const dist = Math.max(1.2, Math.min(3.4, Math.hypot(dx, dz)));
          return (
            <group key={`sem-hvac-${ac.zoneId}`}>
              <group position={ac.acPos} rotation={[0, yaw, 0]}>
                <mesh>
                  <boxGeometry args={[0.92, 0.28, 0.22]} />
                  <meshStandardMaterial color="#F8FAFC" roughness={0.28} metalness={0.12} />
                </mesh>
                <mesh position={[0, -0.06, 0.115]}>
                  <boxGeometry args={[0.78, 0.04, 0.02]} />
                  <meshStandardMaterial color="#38BDF8" emissive="#0284C7" emissiveIntensity={1.1} />
                </mesh>
                {/* Cool Airflow Cone */}
                <mesh position={[0, -0.58, dist * 0.48]} rotation={[-Math.PI / 2 - 0.38, 0, 0]}>
                  <coneGeometry args={[0.68, dist * 0.9, 18, 1, true]} />
                  <meshBasicMaterial
                    color="#38BDF8"
                    transparent
                    opacity={0.24}
                    side={THREE.DoubleSide}
                    depthWrite={false}
                  />
                </mesh>
              </group>
            </group>
          );
        })}

      {/* Plumbing Wet Zones & Vertical Risers */}
      {qType === 'plumbing_wet_zones' && (
        <>
          {wetZoneGeometries.map((wz) => (
            <mesh key={`sem-wet-${wz.id}`} geometry={wz.geometry} position={[0, wz.y, 0]}>
              <meshBasicMaterial
                color="#0EA5E9"
                transparent
                opacity={0.38}
                polygonOffset
                polygonOffsetFactor={-2}
                polygonOffsetUnits={-2}
                depthWrite={false}
              />
            </mesh>
          ))}
          {(semanticQueryResult?.plumbingRisers ?? []).map((riser) => (
            <group key={`sem-riser-${riser.id}`} position={[riser.x, riser.y + riser.heightM / 2, riser.z]}>
              <mesh>
                <cylinderGeometry args={[0.075, 0.075, riser.heightM, 14]} />
                <meshStandardMaterial
                  color="#0284C7"
                  emissive="#0369A1"
                  emissiveIntensity={0.65}
                  metalness={0.6}
                  roughness={0.25}
                />
              </mesh>
              <mesh position={[0.15, 0, 0]}>
                <cylinderGeometry args={[0.055, 0.055, riser.heightM, 12]} />
                <meshStandardMaterial
                  color="#D97706"
                  emissive="#92400E"
                  emissiveIntensity={0.45}
                  metalness={0.75}
                  roughness={0.28}
                />
              </mesh>
            </group>
          ))}
        </>
      )}

      {/* Multi-Wall Attenuated Wi-Fi Coverage Heatmap */}
      {qType === 'wifi_coverage' && semanticQueryResult?.wifiGrid && wifiTexture && (
        <group>
          <mesh
            position={[
              (semanticQueryResult.wifiGrid.minX + semanticQueryResult.wifiGrid.maxX) / 2,
              semanticQueryResult.wifiGrid.levelY + 0.034,
              (semanticQueryResult.wifiGrid.minZ + semanticQueryResult.wifiGrid.maxZ) / 2,
            ]}
            rotation={[-Math.PI / 2, 0, 0]}
          >
            <planeGeometry
              args={[
                Math.max(1, semanticQueryResult.wifiGrid.maxX - semanticQueryResult.wifiGrid.minX),
                Math.max(1, semanticQueryResult.wifiGrid.maxZ - semanticQueryResult.wifiGrid.minZ),
              ]}
            />
            <meshBasicMaterial
              map={wifiTexture}
              transparent
              opacity={0.76}
              polygonOffset
              polygonOffsetFactor={-2}
              polygonOffsetUnits={-2}
              depthWrite={false}
            />
          </mesh>

          {/* 3D Wi-Fi Router Beacon Node */}
          <group position={semanticQueryResult.wifiGrid.routerPos}>
            <mesh>
              <boxGeometry args={[0.26, 0.06, 0.16]} />
              <meshStandardMaterial color="#0F172A" metalness={0.4} roughness={0.35} />
            </mesh>
            <mesh position={[-0.08, 0.11, -0.04]}>
              <cylinderGeometry args={[0.012, 0.014, 0.2, 8]} />
              <meshStandardMaterial color="#38BDF8" emissive="#0EA5E9" emissiveIntensity={1.2} />
            </mesh>
            <mesh position={[0.08, 0.11, -0.04]}>
              <cylinderGeometry args={[0.012, 0.014, 0.2, 8]} />
              <meshStandardMaterial color="#38BDF8" emissive="#0EA5E9" emissiveIntensity={1.2} />
            </mesh>
            <mesh position={[0, -0.9, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <ringGeometry args={[0.35, 0.45, 28]} />
              <meshBasicMaterial color="#10B981" transparent opacity={0.85} side={THREE.DoubleSide} />
            </mesh>
          </group>
        </group>
      )}

      {/* Sunlight / Solar Gain Pools */}
      {qType === 'sunlight_solar' &&
        sunlightZoneGeometries.map((sz) => (
          <mesh key={`sem-sun-${sz.id}`} geometry={sz.geometry} position={[0, sz.y, 0]}>
            <meshBasicMaterial
              color="#FBBF24"
              transparent
              opacity={0.22}
              polygonOffset
              polygonOffsetFactor={-2}
              polygonOffsetUnits={-2}
              depthWrite={false}
            />
          </mesh>
        ))}
    </group>
  );
};
