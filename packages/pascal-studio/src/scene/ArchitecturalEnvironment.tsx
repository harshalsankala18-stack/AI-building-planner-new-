import React, { useMemo, useEffect, useRef } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { getLevelElevations, useScene } from '@pascal-app/core';
import { SceneGroundReplacement, useViewer } from '@pascal-app/viewer';

let cachedGrassMaps: {
  colorMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} | null = null;

function tileableValueNoise(x: number, y: number, period: number, seedOffset: number): number {
  const hash = (ix: number, iy: number) => {
    const wx = ((ix % period) + period) % period;
    const wy = ((iy % period) + period) % period;
    const h = Math.sin(wx * 127.1 + wy * 311.7 + seedOffset * 74.7) * 43758.5453;
    return h - Math.floor(h);
  };
  const gx = x * period;
  const gy = y * period;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const fx = gx - x0;
  const fy = gy - y0;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const n00 = hash(x0, y0);
  const n10 = hash(x0 + 1, y0);
  const n01 = hash(x0, y0 + 1);
  const n11 = hash(x0 + 1, y0 + 1);
  return (n00 * (1 - u) + n10 * u) * (1 - v) + (n01 * (1 - u) + n11 * u) * v;
}

/**
 * Procedurally generates a cached PBR Grass texture (512x512 seamless tiled)
 * using smooth multi-scale organic value noise (zero horizontal stripes).
 */
function createProceduralGrassTexture(): {
  colorMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  if (cachedGrassMaps) return cachedGrassMaps;

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const imgData = ctx.createImageData(size, size);
  const data = imgData.data;

  for (let py = 0; py < size; py++) {
    const v = py / size;
    for (let px = 0; px < size; px++) {
      const u = px / size;
      // Seamless 3-octave organic meadow value noise (zero linear mowing bands)
      const nLow = tileableValueNoise(u, v, 4, 1);
      const nMid = tileableValueNoise(u, v, 10, 2);
      const nFine = tileableValueNoise(u, v, 24, 3);
      const blend = nLow * 0.52 + nMid * 0.33 + nFine * 0.15;
      const idx = (py * size + px) * 4;
      // Rich natural meadow green palette (#2E6B30 -> #4D8F44 -> #61A151)
      data[idx] = Math.round(44 + blend * 44);
      data[idx + 1] = Math.round(104 + blend * 56);
      data[idx + 2] = Math.round(44 + blend * 36);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(imgData, 0, 0);

  const colorMap = new THREE.CanvasTexture(canvas);
  colorMap.wrapS = THREE.RepeatWrapping;
  colorMap.wrapT = THREE.RepeatWrapping;
  colorMap.repeat.set(28, 28);
  colorMap.colorSpace = THREE.SRGBColorSpace;

  const roughSize = 128;
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = roughSize;
  roughCanvas.height = roughSize;
  const rCtx = roughCanvas.getContext('2d')!;
  const rImg = rCtx.createImageData(roughSize, roughSize);
  for (let py = 0; py < roughSize; py++) {
    for (let px = 0; px < roughSize; px++) {
      const val = Math.round(212 + tileableValueNoise(px / roughSize, py / roughSize, 12, 7) * 32);
      const idx = (py * roughSize + px) * 4;
      rImg.data[idx] = val;
      rImg.data[idx + 1] = val;
      rImg.data[idx + 2] = val;
      rImg.data[idx + 3] = 255;
    }
  }
  rCtx.putImageData(rImg, 0, 0);

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(28, 28);

  cachedGrassMaps = { colorMap, roughnessMap };
  return cachedGrassMaps;
}

/**
 * Procedurally generates a clean architectural stone/concrete paver texture (512x512).
 */
function createProceduralPavingTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Light architectural stone paver
  ctx.fillStyle = '#dedad4';
  ctx.fillRect(0, 0, size, size);

  // Subtle concrete speckle
  const imgData = ctx.getImageData(0, 0, size, size);
  for (let i = 0; i < imgData.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 16;
    imgData.data[i] = Math.max(0, Math.min(255, imgData.data[i]! + n));
    imgData.data[i + 1] = Math.max(0, Math.min(255, imgData.data[i + 1]! + n));
    imgData.data[i + 2] = Math.max(0, Math.min(255, imgData.data[i + 2]! + n));
  }
  ctx.putImageData(imgData, 0, 0);

  // Subtle clean paver grid joints (128px tiles = 4x4 pavers per texture)
  ctx.strokeStyle = '#bab5ac';
  ctx.lineWidth = 3;
  for (let i = 0; i <= size; i += 128) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, size);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(size, i);
    ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(8, 8);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Procedural Sky Dome texture with azure zenith, soft horizon haze, and subtle warm sun glow.
 */
function createSkyDomeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, '#1976d2'); // Azure zenith
  grad.addColorStop(0.45, '#64b5f6'); // Clean blue sky
  grad.addColorStop(0.75, '#bbdefb'); // Soft haze
  grad.addColorStop(0.88, '#e3f2fd'); // Warm horizon
  grad.addColorStop(1.0, '#78909c'); // Below horizon transition
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Room Floor Plates Subcomponent:
 * Renders distinct PBR room flooring materials at y = +0.005m (+5mm above slab)
 * matching architectural room specifications:
 * - Living/Dining/Bedrooms: #D8C3A5 (warm oak finish)
 * - Kitchen/Baths/Utility: #E2E6EA (ceramic tile finish)
 * - Corridors/Porch/Foyer: #E8E2D8 (travertine finish)
 * - Balconies: #C8CCD0 (slate finish)
 */
export const RoomFloorPlates: React.FC = () => {
  const nodes = useScene((s) => s.nodes);
  const selectedLevelId = useViewer((v) => v.selection?.levelId);
  const levelMode = useViewer((v) => v.levelMode);

  const floorPlates = useMemo(() => {
    const plates: Array<{
      id: string;
      levelElevation: number;
      shape: THREE.Shape;
      color: string;
      roughness: number;
      name: string;
      levelId: string;
    }> = [];

    const pascalLevelElevs = getLevelElevations(nodes);

    for (const node of Object.values(nodes)) {
      if ((node as any).type !== 'zone') continue;
      const zone = node as any;
      if (!Array.isArray(zone.polygon) || zone.polygon.length < 3) continue;

      const levelElevation = pascalLevelElevs.get(zone.parentId)?.baseY ?? 0;

      const shape = new THREE.Shape();
      zone.polygon.forEach((pt: [number, number], idx: number) => {
        if (idx === 0) shape.moveTo(pt[0], -pt[1]);
        else shape.lineTo(pt[0], -pt[1]);
      });
      shape.closePath();

      const type = ((zone.metadata?.type || zone.name || '') as string).toLowerCase();
      let color = '#DDD8CE';
      let roughness = 0.55;

      if (
        type.includes('bed') ||
        type.includes('living') ||
        type.includes('dining') ||
        type.includes('hall') ||
        type.includes('drawing') ||
        type.includes('lounge') ||
        type.includes('study') ||
        type.includes('puja') ||
        type.includes('mandir')
      ) {
        color = '#C8A97E'; // Warm oak wood finish
        roughness = 0.65;
      } else if (
        type.includes('bath') ||
        type.includes('toilet') ||
        type.includes('wc') ||
        type.includes('kitchen') ||
        type.includes('utility') ||
        type.includes('wash') ||
        type.includes('store')
      ) {
        color = '#D2DCE3'; // Light-grey ceramic tile finish
        roughness = 0.35;
      } else if (
        type.includes('foyer') ||
        type.includes('entry') ||
        type.includes('porch') ||
        type.includes('corridor') ||
        type.includes('lobby') ||
        type.includes('passage')
      ) {
        color = '#DDD5C7'; // Travertine stone finish
        roughness = 0.55;
      } else if (
        type.includes('balcony') ||
        type.includes('terrace') ||
        type.includes('deck') ||
        type.includes('verandah')
      ) {
        color = '#C8CCD0'; // Slate grey finish
        roughness = 0.70;
      }

      plates.push({
        id: zone.id,
        levelElevation,
        shape,
        color,
        roughness,
        name: zone.name || zone.id,
        levelId: zone.parentId,
      });
    }

    return plates;
  }, [nodes]);

  // Solo mode: only render floor plates for the isolated floor
  const visiblePlates = useMemo(() => {
    if (levelMode === 'solo' && selectedLevelId) {
      return floorPlates.filter((p) => p.levelId === selectedLevelId);
    }
    return floorPlates;
  }, [floorPlates, levelMode, selectedLevelId]);

  return (
    <group name="RoomFloorPlates" raycast={() => null}>
      {visiblePlates.map((plate) => (
        <mesh
          key={plate.id}
          name={`zone-floor-${plate.id}`}
          position={[0, plate.levelElevation + 0.005, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          receiveShadow
          raycast={() => null}
          userData={{ isZoneFloor: true, zoneId: plate.id, roomName: plate.name }}
        >
          <shapeGeometry args={[plate.shape]} />
          <meshStandardMaterial
            color={plate.color}
            roughness={plate.roughness}
            metalness={0.03}
          />
        </mesh>
      ))}
    </group>
  );
};

/**
 * Architectural Cutaway Caps (#2F353D) + Multi-Story Slab Fascia Bands (#5A616A).
 * Renders crisp dark-slate cut top caps on 1.65m cutaway walls and horizontal
 * shadow-line perimeter slab bands between stacked levels for multi-story realism.
 */
const ArchitecturalCapsAndFascia: React.FC = () => {
  const nodes = useScene((s) => s.nodes);
  const selectedLevelId = useViewer((v) => v.selection?.levelId);
  const levelMode = useViewer((v) => v.levelMode);

  const { cutCaps, slabBands } = useMemo(() => {
    const sortedLevels = Object.values(nodes)
      .filter((n: any) => n && n.type === 'level')
      .sort((a: any, b: any) => (a.level ?? 0) - (b.level ?? 0));
    const pascalLevelElevs = getLevelElevations(nodes);
    const levelElevMap = new Map<string, number>();
    sortedLevels.forEach((lvl: any, idx: number) => {
      const base = pascalLevelElevs.get(lvl.id)?.baseY ?? 0;
      const explodedOffset = levelMode === 'exploded' ? idx * 2.2 : 0;
      levelElevMap.set(lvl.id, base + explodedOffset);
    });

    const caps: Array<{
      id: string;
      cx: number;
      y: number;
      cz: number;
      len: number;
      thick: number;
      angle: number;
    }> = [];

    const bands: Array<{
      id: string;
      cx: number;
      y: number;
      cz: number;
      len: number;
      height: number;
      angle: number;
    }> = [];

    for (const node of Object.values(nodes)) {
      if (!node || typeof node !== 'object') continue;
      if ((node as any).type === 'wall') {
        const w = node as any;
        if (w.metadata?.isBalconyRailing || w.metadata?.wallUse === 'PARAPET') continue;
        if (levelMode === 'solo' && selectedLevelId && w.parentId !== selectedLevelId) continue;
        const h = Number(w.height ?? 3.0);
        if (h < 1.35 || h > 2.05) continue;
        if (!Array.isArray(w.start) || !Array.isArray(w.end)) continue;
        const dx = w.end[0] - w.start[0];
        const dz = w.end[1] - w.start[1];
        const len = Math.hypot(dx, dz);
        if (len < 0.08) continue;
        const elev = levelElevMap.get(w.parentId) ?? 0;
        caps.push({
          id: w.id,
          cx: (w.start[0] + w.end[0]) / 2,
          y: elev + h + 0.008,
          cz: (w.start[1] + w.end[1]) / 2,
          len,
          thick: Number(w.thickness ?? 0.2) + 0.015,
          angle: -Math.atan2(dz, dx),
        });
      } else if ((node as any).type === 'slab' && levelMode !== 'solo' && sortedLevels.length > 1) {
        const s = node as any;
        const poly = Array.isArray(s.polygon) ? s.polygon : Array.isArray(s.points) ? s.points : null;
        if (!poly || poly.length < 3) continue;
        const elev = levelElevMap.get(s.parentId) ?? 0;
        const slabThick = Math.max(0.22, Number(s.thickness ?? 0.22));
        for (let i = 0; i < poly.length; i++) {
          const a = poly[i];
          const b = poly[(i + 1) % poly.length];
          if (!a || !b) continue;
          const dx = b[0] - a[0];
          const dz = b[1] - a[1];
          const len = Math.hypot(dx, dz);
          if (len < 0.2) continue;
          bands.push({
            id: `${s.id}_${i}`,
            cx: (a[0] + b[0]) / 2,
            y: elev - slabThick / 2 + 0.02,
            cz: (a[1] + b[1]) / 2,
            len: len + 0.06,
            height: slabThick,
            angle: -Math.atan2(dz, dx),
          });
        }
      }
    }

    return { cutCaps: caps, slabBands: bands };
  }, [nodes, levelMode, selectedLevelId]);

  if (cutCaps.length === 0 && slabBands.length === 0) return null;

  return (
    <group name="ArchitecturalCapsAndFascia" raycast={() => null}>
      {cutCaps.map((c) => (
        <mesh
          key={`cap-${c.id}`}
          position={[c.cx, c.y, c.cz]}
          rotation={[0, c.angle, 0]}
          raycast={() => null}
        >
          <boxGeometry args={[c.len, 0.022, c.thick]} />
          <meshStandardMaterial color="#2E343C" roughness={0.72} metalness={0.08} />
        </mesh>
      ))}
      {slabBands.map((b) => (
        <mesh
          key={`band-${b.id}`}
          position={[b.cx, b.y, b.cz]}
          rotation={[0, b.angle, 0]}
          receiveShadow
          raycast={() => null}
        >
          <boxGeometry args={[b.len, b.height, 0.08]} />
          <meshStandardMaterial color="#5A616A" roughness={0.62} metalness={0.14} />
        </mesh>
      ))}
    </group>
  );
};

export const ArchitecturalEnvironment: React.FC = () => {
  const { scene, camera, gl, controls } = useThree();
  const nodes = useScene((s) => s.nodes);

  // Expose Three.js scene & camera globally for headless audit & test inspection
  useEffect(() => {
    (window as any).__THREE_SCENE__ = scene;
    (window as any).__THREE_CAMERA__ = camera;
    (window as any).__THREE_GL__ = gl;
    (window as any).__THREE_CONTROLS__ = controls;
  }, [scene, camera, gl, controls]);

  // Compute building footprint bounding box in meters
  const bounds = useMemo(() => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (const node of Object.values(nodes)) {
      if ((node as any).type === 'slab') {
        const poly = (node as any).polygon ?? (node as any).points;
        if (Array.isArray(poly)) {
          for (const pt of poly) {
            if (Array.isArray(pt) && pt.length >= 2) {
              minX = Math.min(minX, pt[0]);
              maxX = Math.max(maxX, pt[0]);
              minZ = Math.min(minZ, pt[1]);
              maxZ = Math.max(maxZ, pt[1]);
            }
          }
        }
      } else if ((node as any).type === 'wall' && Array.isArray((node as any).start) && Array.isArray((node as any).end)) {
        const s = (node as any).start;
        const e = (node as any).end;
        minX = Math.min(minX, s[0], e[0]);
        maxX = Math.max(maxX, s[0], e[0]);
        minZ = Math.min(minZ, s[1], e[1]);
        maxZ = Math.max(maxZ, s[1], e[1]);
      }
    }

    // Default residential building plot if scene has not loaded yet
    if (!Number.isFinite(minX) || !Number.isFinite(maxX)) {
      minX = 0;
      maxX = 25;
      minZ = 0;
      maxZ = 30;
    }

    const centerX = (minX + maxX) / 2;
    const centerZ = (minZ + maxZ) / 2;
    const bldgWidth = maxX - minX;
    const bldgDepth = maxZ - minZ;

    // Pad adds neat 2.5m paved apron around building
    const apron = 2.5;
    const padWidth = bldgWidth + apron * 2;
    const padDepth = bldgDepth + apron * 2;
    const padRadius = Math.max(padWidth, padDepth) / 2;

    return {
      centerX,
      centerZ,
      bldgWidth,
      bldgDepth,
      padWidth,
      padDepth,
      padRadius,
      minX: centerX - padWidth / 2,
      maxX: centerX + padWidth / 2,
      minZ: centerZ - padDepth / 2,
      maxZ: centerZ + padDepth / 2,
    };
  }, [nodes]);

  // Procedural textures
  const { colorMap: grassColor, roughnessMap: grassRough } = useMemo(() => createProceduralGrassTexture(), []);
  const pavingTexture = useMemo(() => createProceduralPavingTexture(), []);
  const skyTexture = useMemo(() => createSkyDomeTexture(), []);

  // Configure Scene Atmosphere, Camera Far, DPR Clamp, Shadows & Fog
  useEffect(() => {
    gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    gl.shadowMap.enabled = true;
    gl.shadowMap.type = THREE.PCFSoftShadowMap;
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    gl.toneMappingExposure = 1.0;
    const settleExposure = window.setTimeout(() => {
      gl.toneMapping = THREE.ACESFilmicToneMapping;
      gl.toneMappingExposure = 1.0;
    }, 800);

    if (camera instanceof THREE.PerspectiveCamera) {
      if (camera.far < 850) {
        camera.far = 900;
        camera.updateProjectionMatrix();
      }
    }

    // Distance fog matched cleanly outside plot bounds so grass fades smoothly into sky
    const fog = new THREE.Fog('#c8e4fa', 140, 380);
    scene.fog = fog;

    return () => {
      window.clearTimeout(settleExposure);
      scene.fog = null;
    };
  }, [gl, scene, camera]);

  // Performance + Visual Polish Sweep:
  // 1) Disable shadow casting on small interior furniture clutter / ceiling downlights
  // 2) Suppress unintended debug sphere / ground helper artifacts inside Pascal viewer
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const box = new THREE.Box3();
      const size = new THREE.Vector3();
      scene.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const nameLower = (obj.name || '').toLowerCase();
        // Suppress leftover Pascal default ground or debug sphere helpers
        if (
          nameLower.includes('horizon') ||
          (nameLower.includes('ground') && !nameLower.includes('architectural'))
        ) {
          obj.visible = false;
          return;
        }
        if (
          obj.geometry instanceof THREE.SphereGeometry &&
          !nameLower.includes('sky') &&
          obj.geometry.parameters?.radius !== undefined &&
          obj.geometry.parameters.radius < 0.16 &&
          obj.material &&
          !Array.isArray(obj.material) &&
          (obj.material as THREE.MeshStandardMaterial).color
        ) {
          const hex = (obj.material as THREE.MeshStandardMaterial).color.getHexString();
          if (hex === 'ef4444' || hex === '3b82f6' || hex === '2563eb' || hex === 'ff0000') {
            obj.visible = false;
            return;
          }
        }
        // Disable expensive shadow casting on small interior clutter / recessed lights
        if (obj.castShadow && obj.geometry && obj.name !== 'ArchitecturalEnvironment') {
          box.setFromObject(obj);
          if (!box.isEmpty()) {
            box.getSize(size);
            if (Math.max(size.x, size.y, size.z) < 1.25) {
              obj.castShadow = false;
            }
          }
        }
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [scene, nodes]);

  // Undulating Terrain Geometry (420m x 420m, 64x64 lean mesh, flat at y = -0.15m under plot,
  // perimeter hills rise STRICTLY above -0.15m so zero negative dips intersect Pascal y=0 plane)
  const terrainGeometry = useMemo(() => {
    const geo = new THREE.PlaneGeometry(420, 420, 64, 64);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position!;
    const { centerX, centerZ, padRadius } = bounds;

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);

      const dx = x - centerX;
      const dz = z - centerZ;
      const dist = Math.sqrt(dx * dx + dz * dz);

      let y = -0.15;

      // Flat perimeter apron up to padRadius + 10m; distant rolling hills strictly >= 0 elevation offset
      const flatZone = padRadius + 10;
      if (dist > flatZone) {
        const factor = Math.min(1.0, (dist - flatZone) / 55);
        const wave =
          (Math.sin(x * 0.022) * Math.cos(z * 0.022) + 1) * 1.4 +
          (Math.sin(x * 0.045 + 1.5) + 1) * 0.55 +
          (Math.cos(z * 0.038 - 0.8) + 1) * 0.65;
        y += wave * factor;
      }

      pos.setY(i, y);
    }

    geo.computeVertexNormals();
    return geo;
  }, [bounds]);

  // Instanced Trees & Foliage strictly OUTSIDE the building pad (capped at 52 for 60 FPS)
  const treeInstances = useMemo(() => {
    const matrices: THREE.Matrix4[] = [];
    const { centerX, centerZ, padRadius, minZ } = bounds;

    let seed = 12345;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };

    for (let i = 0; i < 52; i++) {
      const angle = rnd() * Math.PI * 2;
      const dist = padRadius + 8 + rnd() * 95;
      const x = centerX + Math.cos(angle) * dist;
      const z = centerZ + Math.sin(angle) * dist;

      // Ensure trees never block front driveway corridor
      if (Math.abs(x - centerX) < 6 && z < minZ) {
        continue;
      }

      const scale = 0.8 + rnd() * 0.55;
      const rotY = rnd() * Math.PI * 2;

      const dx = x - centerX;
      const dz = z - centerZ;
      const d = Math.sqrt(dx * dx + dz * dz);
      let y = -0.15;
      const flatZone = padRadius + 10;
      if (d > flatZone) {
        const factor = Math.min(1.0, (d - flatZone) / 55);
        const wave =
          (Math.sin(x * 0.022) * Math.cos(z * 0.022) + 1) * 1.4 +
          (Math.sin(x * 0.045 + 1.5) + 1) * 0.55 +
          (Math.cos(z * 0.038 - 0.8) + 1) * 0.65;
        y += wave * factor;
      }

      const mat = new THREE.Matrix4();
      mat.compose(
        new THREE.Vector3(x, y, z),
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY),
        new THREE.Vector3(scale, scale, scale),
      );
      matrices.push(mat);
    }
    return matrices;
  }, [bounds]);

  // Ref to apply instanced matrices
  const trunkMeshRef = useRef<THREE.InstancedMesh>(null);
  const foliageMeshRef = useRef<THREE.InstancedMesh>(null);

  useEffect(() => {
    if (trunkMeshRef.current && foliageMeshRef.current) {
      treeInstances.forEach((mat, idx) => {
        trunkMeshRef.current!.setMatrixAt(idx, mat);
        foliageMeshRef.current!.setMatrixAt(idx, mat);
      });
      trunkMeshRef.current.instanceMatrix.needsUpdate = true;
      foliageMeshRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [treeInstances]);

  // Geometries for instanced trees
  const trunkGeo = useMemo(() => {
    const geo = new THREE.CylinderGeometry(0.22, 0.38, 3.2, 7);
    geo.translate(0, 1.6, 0);
    return geo;
  }, []);

  const foliageGeo = useMemo(() => {
    // Multi-layered lush canopy
    const geo = new THREE.DodecahedronGeometry(2.4, 1);
    geo.translate(0, 4.2, 0);
    return geo;
  }, []);

  return (
    <group name="ArchitecturalEnvironment" raycast={() => null}>
      {/* Suppress Pascal's default horizon fill plane & expand orbit range cleanly */}
      <SceneGroundReplacement />

      {/* 1. Atmospheric Sky & Warm Daylight Lighting (Balanced Exposure, Zero White Washout) */}
      <hemisphereLight
        color="#D8E8FA"
        groundColor="#5C6F52"
        intensity={0.55}
        position={[0, 50, 0]}
      />
      <directionalLight
        color="#FFF6E8"
        intensity={1.35}
        position={[bounds.centerX + 45, 75, bounds.centerZ + 55]}
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-camera-near={1}
        shadow-camera-far={250}
        shadow-camera-left={-80}
        shadow-camera-right={80}
        shadow-camera-top={80}
        shadow-camera-bottom={-80}
        shadow-bias={-0.00015}
      />

      {/* 2. Sky Gradient Dome */}
      <mesh name="ArchitecturalSkyDome" position={[bounds.centerX, 0, bounds.centerZ]} raycast={() => null}>
        <sphereGeometry args={[320, 24, 16]} />
        <meshBasicMaterial
          map={skyTexture}
          side={THREE.BackSide}
          depthWrite={false}
        />
      </mesh>

      {/* 3. Lush 3D Game-Grade Grass Terrain */}
      <mesh
        name="ArchitecturalGrassTerrain"
        geometry={terrainGeometry}
        receiveShadow
        raycast={() => null}
      >
        <meshStandardMaterial
          map={grassColor}
          roughnessMap={grassRough}
          roughness={0.92}
          metalness={0.02}
        />
      </mesh>

      {/* 4. Clean Architectural Site Pad (Under Building + 2.5m Apron at y = -0.04m) */}
      <group position={[bounds.centerX, -0.04, bounds.centerZ]} raycast={() => null}>
        {/* Main Paved Apron / Foundation Pad */}
        <mesh receiveShadow rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[bounds.padWidth, bounds.padDepth]} />
          <meshStandardMaterial
            map={pavingTexture}
            roughness={0.78}
            metalness={0.05}
          />
        </mesh>

        {/* Paved Front Driveway Strip */}
        <mesh
          position={[0, 0, -bounds.padDepth / 2 - 7.5]}
          receiveShadow
          rotation={[-Math.PI / 2, 0, 0]}
        >
          <planeGeometry args={[6.5, 15]} />
          <meshStandardMaterial
            map={pavingTexture}
            roughness={0.82}
            metalness={0.05}
          />
        </mesh>

        {/* Subtle Chamfered Granite Curb Border around Pad (height 0.03m, top at y = -0.01m, strictly below ground slab 0.00m) */}
        {/* North Curb */}
        <mesh position={[0, 0.015, bounds.padDepth / 2]} castShadow receiveShadow>
          <boxGeometry args={[bounds.padWidth + 0.4, 0.03, 0.2]} />
          <meshStandardMaterial color="#888580" roughness={0.65} />
        </mesh>
        {/* East Curb */}
        <mesh position={[bounds.padWidth / 2, 0.015, 0]} castShadow receiveShadow>
          <boxGeometry args={[0.2, 0.03, bounds.padDepth + 0.4]} />
          <meshStandardMaterial color="#888580" roughness={0.65} />
        </mesh>
        {/* West Curb */}
        <mesh position={[-bounds.padWidth / 2, 0.015, 0]} castShadow receiveShadow>
          <boxGeometry args={[0.2, 0.03, bounds.padDepth + 0.4]} />
          <meshStandardMaterial color="#888580" roughness={0.65} />
        </mesh>
        {/* South Curb (Left Segment) */}
        <mesh position={[-(bounds.padWidth / 2 + 3.5) / 2, 0.015, -bounds.padDepth / 2]} castShadow receiveShadow>
          <boxGeometry args={[(bounds.padWidth - 7) / 2, 0.03, 0.2]} />
          <meshStandardMaterial color="#888580" roughness={0.65} />
        </mesh>
        {/* South Curb (Right Segment) */}
        <mesh position={[(bounds.padWidth / 2 + 3.5) / 2, 0.015, -bounds.padDepth / 2]} castShadow receiveShadow>
          <boxGeometry args={[(bounds.padWidth - 7) / 2, 0.03, 0.2]} />
          <meshStandardMaterial color="#888580" roughness={0.65} />
        </mesh>
      </group>

      {/* 5. Distinct Architect-Grade Room Floor Plates + Cutaway Caps & Slab Fascia Bands */}
      <RoomFloorPlates />
      <ArchitecturalCapsAndFascia />

      {/* 6. Instanced 3D Trees & Foliage (Silky Smooth 60 FPS) */}
      {treeInstances.length > 0 && (
        <>
          <instancedMesh
            ref={trunkMeshRef}
            args={[trunkGeo, undefined, treeInstances.length]}
            castShadow
            receiveShadow
            raycast={() => null}
          >
            <meshStandardMaterial color="#4a3525" roughness={0.88} />
          </instancedMesh>
          <instancedMesh
            ref={foliageMeshRef}
            args={[foliageGeo, undefined, treeInstances.length]}
            castShadow
            receiveShadow
            raycast={() => null}
          >
            <meshStandardMaterial color="#2e7d32" roughness={0.82} />
          </instancedMesh>
        </>
      )}
    </group>
  );
};
