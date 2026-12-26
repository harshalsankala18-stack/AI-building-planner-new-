import { describe, expect, it, vi } from 'vitest';
import { BoxGeometry, CircleGeometry, Group, Mesh, MeshBasicMaterial, PlaneGeometry, Scene } from 'three';
import { observeOpenEndMarkers } from './open-wall-end-markers';

function marker() {
  const pin = new Mesh(new CircleGeometry(), new MeshBasicMaterial({
    transparent: true, depthTest: false, depthWrite: false,
  }));
  pin.renderOrder = 1007;
  return pin;
}

describe('Pascal open-wall-end display', () => {
  it('handles initial and nested insertions without another whole-scene visit', () => {
    const scene = new Scene();
    const initial = marker();
    scene.add(initial);
    const sweep = vi.spyOn(scene, 'traverse');
    const stop = observeOpenEndMarkers(scene);
    expect(initial.visible).toBe(false);
    const group = new Group();
    const late = marker();
    group.add(late);
    scene.add(group);
    expect(late.visible).toBe(false);
    const inserted = marker();
    group.add(inserted);
    expect(inserted.visible).toBe(false);
    scene.remove(group);
    expect(late.visible).toBe(true);
    expect(inserted.visible).toBe(true);
    const detached = marker();
    group.add(detached);
    expect(detached.visible).toBe(true);
    expect(sweep).toHaveBeenCalledOnce();
    stop();
    expect(initial.visible).toBe(true);
    const after = marker();
    scene.add(after);
    expect(after.visible).toBe(true);
  });

  it('preserves slab, wall and pre-hidden objects with overlapping editor render orders', () => {
    const scene = new Scene();
    const slab = new Mesh(new PlaneGeometry(), marker().material);
    slab.renderOrder = 1006;
    const wall = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
    wall.renderOrder = 1005;
    const hidden = marker();
    hidden.visible = false;
    scene.add(slab, wall, hidden);
    const stop = observeOpenEndMarkers(scene);
    expect(slab.visible).toBe(true);
    expect(wall.visible).toBe(true);
    stop();
    expect(hidden.visible).toBe(false);
  });
});
