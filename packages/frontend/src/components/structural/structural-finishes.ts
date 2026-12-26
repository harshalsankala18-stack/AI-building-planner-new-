import * as THREE from 'three';

export const finishes = {
  SLAB: { label: 'Slab', finish: 'Trowelled concrete', color: 0xbdbbb3 },
  COLUMN: { label: 'Column', finish: 'Form-cast concrete', color: 0xb1afa7 },
  BEAM: { label: 'Beam', finish: 'Form-cast concrete', color: 0xa9a69e },
  SHEAR_WALL: { label: 'Shear wall', finish: 'Form-cast concrete', color: 0xa3a199 },
  FOOTING: { label: 'Foundation', finish: 'Cast concrete', color: 0x928f87 },
  CFST: { label: 'Steel tube', finish: 'Exposed mill steel', color: 0x777c7f },
  REBAR: { label: 'Rebar', finish: 'Ribbed mill steel', color: 0x71777b },
} as const;

export function colorHex(color: number) {
  return '#' + color.toString(16).padStart(6, '0').toUpperCase();
}

// The source scan covers two metres. Project it at the same scale on a
// floor plate, a column face and a footing, including clipped slab edges.
export function setConcreteUVs(geometry: THREE.BufferGeometry, x: number, y: number, z: number) {
  const positions = geometry.getAttribute('position');
  const normals = geometry.getAttribute('normal');
  const uv = new THREE.Float32BufferAttribute(new Float32Array(positions.count * 2), 2);
  for (let i = 0; i < positions.count; i++) {
    const nx = Math.abs(normals.getX(i)), ny = Math.abs(normals.getY(i)), nz = Math.abs(normals.getZ(i));
    const px = positions.getX(i) + x, py = positions.getY(i) + y, pz = positions.getZ(i) + z;
    if (ny >= nx && ny >= nz) uv.setXY(i, px / 2, pz / 2);
    else uv.setXY(i, (nx > nz ? pz : px) / 2, py / 2);
  }
  geometry.setAttribute('uv', uv);
}

// A single tile describes one pair of opposing rolled ribs. Its repeat
// count follows the actual length and radius of each cylinder instance.
export function createRibbedSteel() {
  const pixels = new Uint8Array(64 * 64);
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const flank = Math.abs(x / 32 - 1);
      const phase = y / 64 + flank * 0.84;
      const roll = Math.pow((1 + Math.cos(2 * Math.PI * phase)) / 2, 6);
      const seam = Math.max(0, 1 - Math.min(flank, 1 - flank) * 20);
      pixels[y * 64 + x] = Math.round(255 * Math.max(roll, seam));
    }
  }
  const bump = new THREE.DataTexture(pixels, 64, 64, THREE.RedFormat);
  bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
  bump.magFilter = THREE.LinearFilter;
  bump.anisotropy = 4;
  bump.minFilter = THREE.LinearMipmapLinearFilter;
  bump.generateMipmaps = true;
  bump.needsUpdate = true;
  const material = new THREE.MeshStandardMaterial({
    color: finishes.REBAR.color, metalness: 0.32, roughness: 0.55,
    bumpMap: bump, bumpScale: 0.001,
  });
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
      #if defined(USE_INSTANCING) && defined(USE_BUMPMAP)
        vBumpMapUv.y *= length(instanceMatrix[1].xyz) / max(0.001, 1.4 * length(instanceMatrix[0].xyz));
      #endif`);
    // Rolled ridges catch more light than the mill scale between them.
    // Reuse the filtered height field so distant cages have no moiré.
    shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      #ifdef USE_BUMPMAP
        float ribHeight = texture2D(bumpMap, vBumpMapUv).r;
        diffuseColor.rgb *= 0.88 + 0.88 * ribHeight;
        roughnessFactor -= 0.18 * ribHeight;
      #endif`);
  };
  return { material, bump };
}
