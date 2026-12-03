import type { Building, Floor } from '@ai-floor-planner/core';
import {
  renderFloor,
  fitToView,
  worldToScreen,
} from '@ai-floor-planner/renderer';

export async function floorplanPreview(
  building: Building,
  floor: Floor,
  unitId?: string,
) {
  const rooms = floor.rooms.filter(
    (r) =>
      (!unitId || r.unitId === unitId) &&
      r.architecturalRole !== 'OPEN_TO_SKY_VOID' &&
      !r.tags.includes('recess:perimeter'),
  );
  const points = rooms.flatMap((r) => r.boundary.points);
  if (!points.length) throw new Error('No geometry on the selected floor.');
  const width = unitId ? 1400 : 1600,
    height = 1200;
  const x = Math.min(...points.map((p) => p.x)),
    y = Math.min(...points.map((p) => p.y));
  const bounds = {
    x,
    y,
    width: Math.max(...points.map((p) => p.x)) - x,
    height: Math.max(...points.map((p) => p.y)) - y,
  };
  const transform = fitToView(bounds, width, height, 64);
  const svg = renderFloor(
    { ...floor, rooms, apartmentUnits: [] },
    building,
    transform,
    width,
    height,
    {
      layers: {
        plot: false,
        grid: false,
        site_zones: false,
        floor: false,
        beams: false,
        annotations: false,
      },
      showRoomLabels: false,
      showRoomAreas: false,
      showDimensions: false,
      showNorthArrow: false,
      showGrid: false,
    },
  );
  const xml = new DOMParser().parseFromString(svg, 'image/svg+xml');
  if (xml.querySelector('parsererror'))
    throw new Error('The selected floor could not be drawn.');
  xml
    .querySelectorAll(
      'text,title,.flat-entry-badge,.fire-escape-badge,.layer-structural-grid,[marker-end],.road-access-overlay',
    )
    .forEach((n) => n.remove());
  const url = URL.createObjectURL(
    new Blob([new XMLSerializer().serializeToString(xml)], {
      type: 'image/svg+xml',
    }),
  );
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Plan preview requires a 2D canvas.');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, width, height);
    {
      // Union individual room paths so common lobbies and neighbouring flats stay masked,
      // including concave units whose bounding rectangles overlap.
      const mask = new Path2D();
      for (const room of rooms) {
        const ring = room.boundary.points.map((p) =>
          worldToScreen(p, transform),
        );
        if (!ring.length) continue;
        const area = ring.reduce((a, p, i) => {
          const q = ring[(i + 1) % ring.length]!;
          return a + p.x * q.y - q.x * p.y;
        }, 0);
        if (area < 0) ring.reverse();
        mask.moveTo(ring[0]!.x, ring[0]!.y);
        ring.slice(1).forEach((p) => mask.lineTo(p.x, p.y));
        mask.closePath();
      }
      ctx.clip(mask);
    }
    ctx.drawImage(image, 0, 0);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}
