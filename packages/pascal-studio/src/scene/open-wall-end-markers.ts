import type { Mesh, Object3D } from 'three';

// Pascal's open-wall-end markers share render orders with opening and slab
// highlights. Match the overlay geometry and material as well as its order.
function isOpenEndMarker(object: Object3D): boolean {
  const mesh = object as Mesh;
  if (!mesh.isMesh || Array.isArray(mesh.material)) return false;
  if (mesh.material.depthTest || mesh.material.depthWrite || !mesh.material.transparent) return false;
  const shape = mesh.geometry.type;
  return (mesh.renderOrder === 1005 && shape === 'BoxGeometry') ||
    (mesh.renderOrder === 1006 && (shape === 'RingGeometry' || shape === 'CircleGeometry')) ||
    (mesh.renderOrder === 1007 && shape === 'CircleGeometry');
}

/** Hide editor-only pins on insertion instead of walking the entire model every frame. */
export function observeOpenEndMarkers(scene: Object3D): () => void {
  const hidden = new WeakSet<Object3D>();
  function added({ child }: { child: Object3D }) {
    child.traverse(attach);
  }
  function removed({ child }: { child: Object3D }) {
    child.traverse(detach);
  }
  function attach(object: Object3D) {
    if (object.visible && isOpenEndMarker(object)) {
      hidden.add(object);
      object.visible = false;
    }
    // The Three.js child events do not bubble. Only the newly added subtree
    // needs to be visited, including groups assembled off-scene.
    object.addEventListener('childadded', added);
    object.addEventListener('childremoved', removed);
  }
  function detach(object: Object3D) {
    object.removeEventListener('childadded', added);
    object.removeEventListener('childremoved', removed);
    if (hidden.delete(object)) object.visible = true;
  }
  scene.traverse(attach);
  return () => scene.traverse(detach);
}
