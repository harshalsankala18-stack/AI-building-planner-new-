// Adapter for the reviewed PlotEditorModal viewBox, with an explicit camera snapshot.
// Coordinates are millimetres. null grid means native 1 mm precision. Keep the viewBox
// fixed for the entire active gesture. Use this function for ghost and commit alike.
export function plotPoint(
  svg: SVGSVGElement,
  event: { clientX: number; clientY: number },
  camera: { minX: number; maxY: number; pad: number },
  {
    gridMm = null,
    ortho = false,
    previous = null,
    radiusPx = 8,
  }: {
    gridMm?: number | null;
    ortho?: boolean;
    previous?: { x: number; y: number } | null;
    radiusPx?: number;
  } = {},
) {
  const { minX, maxY, pad } = camera;
  const { clientX, clientY } = event;
  if (
    ![clientX, clientY, minX, maxY, pad, radiusPx].every(Number.isFinite) ||
    radiusPx < 0 ||
    (gridMm !== null && (!Number.isSafeInteger(gridMm) || gridMm < 1))
  )
    throw Error('Invalid plot input');
  const ctm = svg.getScreenCTM();
  if (!ctm) throw Error('Plot preview unavailable');
  const p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
  if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) throw Error('Invalid viewport');
  const step = gridMm ?? 1;
  const quantize = (n: number) => Math.round(n / step) * step || 0;
  const rawX = p.x + minX - pad,
    rawY = maxY - p.y + pad;
  let x = quantize(rawX),
    y = quantize(rawY),
    axis = null;
  if (ortho && previous) {
    if (![previous.x, previous.y].every(Number.isFinite)) throw Error('Invalid previous point');
    const dx = Math.abs(rawX - previous.x) * Math.hypot(ctm.a, ctm.b);
    const dy = Math.abs(rawY - previous.y) * Math.hypot(ctm.c, ctm.d);
    if (Math.min(dx, dy) <= radiusPx) {
      if (dx < dy) {
        x = previous.x;
        axis = 'vertical';
      } else {
        y = previous.y;
        axis = 'horizontal';
      }
    }
  }
  return { point: { x, y }, axis };
}
export function polygonAreaM2(points: readonly { x: number; y: number }[]) {
  if (points.length < 3 || points.some((p) => ![p.x, p.y].every(Number.isFinite)))
    throw Error('Invalid ring');
  const { x: x0, y: y0 } = points[0]!;
  return (
    Math.abs(
      points.reduce((a, p, i) => {
        const q = points[(i + 1) % points.length]!;
        return a + (p.x - x0) * (q.y - y0) - (q.x - x0) * (p.y - y0);
      }, 0),
    ) / 2e6
  );
}
// Area diagnostic only. The host must check self-intersections, holes and the inset independently.
