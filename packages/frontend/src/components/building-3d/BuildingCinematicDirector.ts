import * as THREE from 'three';
import type { BuiltExteriorBuilding } from './ExteriorBuildingBuilder';

export type FilmMode =
  | 'car_arrival'
  | 'family_arrival'
  | 'normal_architectural';
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const clamp = (n: number) => Math.max(0, Math.min(1, n));
const smooth = (n: number) => THREE.MathUtils.smoothstep(n, 0, 1);

export function createArrivalFilm(
  scene: THREE.Scene,
  built: BuiltExteriorBuilding,
  mode: Exclude<FilmMode, 'normal_architectural'>,
) {
  const root = new THREE.Group();
  root.name = mode;
  scene.add(root);
  const materials = new Map<string, THREE.MeshStandardMaterial>();
  function mesh(
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    color: string,
    x: number,
    y: number,
    z: number,
    metalness = 0,
    glow = false,
  ) {
    const key = [color, metalness, glow].join('/');
    let mat = materials.get(key);
    if (!mat) {
      mat = new THREE.MeshStandardMaterial({
        color,
        roughness: metalness ? 0.28 : 0.65,
        metalness,
        emissive: glow ? color : 0,
        emissiveIntensity: glow ? 2 : 0,
      });
      materials.set(key, mat);
    }
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    parent.add(m);
    m.castShadow = true;
    return m;
  }
  const box = (w: number, h: number, d: number) =>
    new THREE.BoxGeometry(w, h, d);
  const boom = built.group.getObjectByName('entrance-boom');
  const gate =
    boom?.getWorldPosition(v(0, 0, 0)).z ?? built.bounds.depthM / 2 + 12;
  const porch = built.bounds.depthM / 2 + 1.5;
  const parking = built.group.getObjectByName('unified-site-amenities-parking')
    ?.userData.arrivalBay;
  mesh(root, box(8, 0.09, 30), '#484b50', 0, -0.04, gate + 15);
  for (let i = 0; i < 6; i++) {
    mesh(root, box(0.12, 0.02, 1.8), '#e3d7ac', 0, 0.018, gate + 2 + i * 5);
    mesh(root, box(0.9, 0.18, 3.4), '#698147', -4, 0.09, gate + 2 + i * 5);
    const x = 4.3,
      z = gate + 3 + i * 5;
    mesh(root, box(0.1, 3.4, 0.1), '#535961', x, 1.7, z);
    mesh(root, box(0.58, 0.12, 0.25), '#fff0b3', x - 0.22, 3.38, z, 0, true);
  }
  const car = new THREE.Group();
  root.add(car);
  function bodyShell(
    outline: readonly [number, number][],
    width: number,
    color: string,
    metal: number,
  ) {
    const shape = new THREE.Shape(
      outline.map(([z, y]) => new THREE.Vector2(-z, y)),
    );
    const g = new THREE.ExtrudeGeometry(shape, {
      depth: width,
      bevelEnabled: true,
      bevelSegments: 3,
      bevelThickness: 0.045,
      bevelSize: 0.045,
    });
    g.translate(0, 0, -width / 2);
    g.rotateY(Math.PI / 2);
    return mesh(car, g, color, 0, 0, 0, metal);
  }
  bodyShell(
    [
      [-2.1, 0.36],
      [-2.12, 0.6],
      [-1.88, 0.79],
      [-1.04, 0.83],
      [0.82, 0.83],
      [1.8, 0.7],
      [2.12, 0.59],
      [2.1, 0.36],
    ],
    1.78,
    '#39516c',
    0.82,
  );
  bodyShell(
    [
      [-1.35, 0.81],
      [-0.85, 1.26],
      [-0.48, 1.34],
      [0.42, 1.32],
      [1.14, 0.81],
    ],
    1.47,
    '#263849',
    0.55,
  );
  mesh(car, box(1.48, 0.055, 0.91), '#3f546a', 0, 1.36, -0.04, 0.77);
  for (const x of [-0.765, 0.765]) {
    mesh(car, box(0.04, 0.49, 0.064), '#293945', x, 1.07, -0.03, 0.6);
    mesh(car, box(0.21, 0.12, 0.24), '#39516c', x * 1.18, 0.94, 0.74, 0.7);
    mesh(car, box(0.04, 0.045, 0.19), '#c2bdae', x * 1.21, 0.73, -0.24, 0.9);
  }
  const wheels: THREE.Group[] = [];
  for (const x of [-0.9, 0.9])
    for (const z of [-1.38, 1.38]) {
      const pivot = new THREE.Group();
      pivot.position.set(x, 0.33, z);
      car.add(pivot);
      wheels.push(pivot);
      mesh(
        pivot,
        new THREE.CylinderGeometry(0.32, 0.32, 0.2, 16),
        '#242527',
        0,
        0,
        0,
      ).rotation.z = Math.PI / 2;
      mesh(pivot, box(0.215, 0.46, 0.065), '#9a9fa1', 0, 0, 0, 0.7);
    }
  for (const x of [-0.67, 0.67]) {
    mesh(car, box(0.37, 0.095, 0.05), '#fff2ca', x, 0.61, 2.1, 0, true);
    mesh(car, box(0.4, 0.09, 0.04), '#c22f21', x, 0.63, -2.11, 0, true);
  }
  const family = mode === 'family_arrival';
  const people = new THREE.Group();
  root.add(people);
  const legs: THREE.Group[] = [];
  if (family)
    for (let i = 0; i < 3; i++) {
      const p = new THREE.Group();
      p.position.set((i - 1) * 0.67, 0, (i % 2) * 0.25);
      p.scale.setScalar(i === 1 ? 0.65 : 1);
      people.add(p);
      mesh(p, new THREE.SphereGeometry(0.16, 12, 10), '#b87f62', 0, 1.58, 0);
      mesh(
        p,
        new THREE.CapsuleGeometry(0.19, 0.4, 4, 10),
        ['#b69b77', '#deae60', '#778b90'][i]!,
        0,
        1.05,
        0,
      );
      for (const side of [-1, 1]) {
        const hip = new THREE.Group();
        hip.position.set(side * 0.11, 0.81, 0);
        p.add(hip);
        legs.push(hip);
        mesh(
          hip,
          new THREE.CapsuleGeometry(0.08, 0.58, 4, 8),
          '#344250',
          0,
          -0.35,
          0,
        );
        mesh(
          p,
          new THREE.CapsuleGeometry(0.062, 0.42, 4, 8),
          '#bd896c',
          side * 0.245,
          1.05,
          0,
        );
      }
    }
  const end =
    family || !parking
      ? v(1, 0, porch + 2)
      : v(parking.x, parking.elevation + 0.14, parking.z);
  const path = new THREE.CatmullRomCurve3([
    v(1.65, 0, gate + 27),
    v(1.6, 0, gate + 5),
    v(0.8, 0, gate - 1),
    v(1.2, 0, porch + 3),
    end,
  ]);
  const clip = new THREE.Plane(v(0, -1, 0), 0);
  const originalInterior = built.tagGroups.interior.visible;
  const height = built.bounds.heightM;
  const suite = built.group.userData.filmLivingRoom;
  const furnished = new THREE.Group();
  furnished.visible = false;
  root.add(furnished);
  if (family && suite) {
    furnished.position.set(suite.x, suite.y, suite.z);
    const w = Math.min(2.35, suite.width * 0.6),
      d = Math.min(0.9, suite.depth * 0.24);
    mesh(furnished, box(w + 0.48, 0.035, d * 2.5), '#ba977a', 0, 0.021, 0);
    mesh(furnished, box(w, 0.46, d), '#ede0c9', 0, 0.27, -d * 0.55);
    mesh(furnished, box(w, 0.44, 0.17), '#d7c1a2', 0, 0.64, -d);
    for (const x of [-w / 2, w / 2])
      mesh(furnished, box(0.15, 0.38, d), '#e2cbb0', x, 0.5, -d * 0.55);
    mesh(furnished, box(w * 0.55, 0.1, d * 0.57), '#996e48', 0, 0.4, d * 0.68);
    for (const x of [-w * 0.19, w * 0.19])
      mesh(furnished, box(0.07, 0.35, 0.07), '#6d523f', x, 0.18, d * 0.68);
    mesh(
      furnished,
      new THREE.CylinderGeometry(0.18, 0.23, 0.28, 16),
      '#ffca80',
      w * 0.64,
      1.15,
      -d * 0.62,
      0,
      true,
    );
    mesh(
      furnished,
      box(0.035, 1.05, 0.035),
      '#b18b54',
      w * 0.64,
      0.53,
      -d * 0.62,
      0.6,
    );
    const lamp = new THREE.PointLight('#ffb969', 12, 6, 2);
    lamp.position.set(w * 0.64, 1.2, -d * 0.62);
    furnished.add(lamp);
  }
  let cut = false;
  function update(progress: number) {
    const t = progress * (family ? 12 : 11);
    const travel = smooth(t / (family ? 4 : 7));
    const pos = path.getPointAt(travel),
      dir = path.getTangentAt(travel);
    car.position.copy(pos);
    car.rotation.y = Math.atan2(dir.x, dir.z);
    wheels.forEach((w) => (w.rotation.x = (travel * path.getLength()) / 0.32));
    if (boom)
      boom.rotation.z =
        (smooth((t - (family ? 1 : 2.7)) / 1.1) * 85 * Math.PI) / 180;
    const walk = clamp((t - 4) / 3.5);
    people.visible = family && t >= 4;
    people.position.set(2.1 - walk, 0, porch + 2 - walk * 3);
    legs.forEach(
      (leg, i) =>
        (leg.rotation.x =
          Math.sin(walk * Math.PI * 8 + (i % 2) * Math.PI) * 0.48),
    );
    const reveal = family && t >= 7.5;
    furnished.visible = reveal;
    if (reveal && !cut) {
      clip.constant = suite ? suite.y + 1.15 : Math.min(height - 0.5, 8.5);
      built.applyClippingPlanes([clip], false);
      built.tagGroups.interior.visible = true;
    } else if (!reveal && cut) {
      built.applyClippingPlanes([], false);
      built.tagGroups.interior.visible = originalInterior;
    }
    cut = reveal;
    if (family && t >= 4 && t < 7.5)
      return {
        pos: people.position.clone().add(v(4, 2, 4)),
        look: people.position.clone().add(v(0, 1, 0)),
      };
    if (t < (family ? 7.5 : 7))
      return {
        pos: pos.clone().add(v(4, 1.5, 4)),
        look: pos.clone().add(v(0, 0.9, 0)),
      };
    const rise = smooth((t - (family ? 7.5 : 7)) / (family ? 4.5 : 4));
    if (family && suite) {
      const target = v(suite.x, suite.y + 0.65, suite.z);
      return {
        pos: v(4, 2, porch + 6).lerp(target.clone().add(v(4, 5, 4)), rise),
        look: v(1, 1.3, porch).lerp(target, rise),
      };
    }
    return {
      pos: v(
        4 + rise * (family ? 3 : height),
        2 + rise * (family ? 12 : height * 1.25),
        porch + 6 + rise * (family ? 2 : height),
      ),
      look: v(0, 1 + rise * (family ? 6 : height * 0.55), porch * (1 - rise)),
    };
  }
  const state = () => ({
    mode,
    car: car.position.toArray(),
    barrierDegrees: ((boom?.rotation.z ?? 0) * 180) / Math.PI,
    walkers: people.visible ? people.children.length : 0,
    reveal: cut,
  });
  return {
    duration: family ? 12 : 11,
    state,
    update,
    dispose() {
      if (boom) boom.rotation.z = 0;
      if (cut) {
        built.applyClippingPlanes([], false);
        built.tagGroups.interior.visible = originalInterior;
      }
      scene.remove(root);
      root.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
      materials.forEach((m) => m.dispose());
    },
  };
}
