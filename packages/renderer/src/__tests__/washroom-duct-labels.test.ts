import { createBuilding, createRoom, RoomType } from '@ai-floor-planner/core';
import { describe, expect, it } from 'vitest';
import { renderFloor } from '../svg-renderer';

describe('washroom duct labels', () => {
  it.each([[600, 900], [900, 600]])('fits a compact %i × %i duct at overview scale and excludes OTS', (width, height) => {
    const building = createBuilding({ projectId: 'duct-label', name: 'Test',
      site: { plotWidth: 22000, plotDepth: 20000 }, floors: [{ buildingId: '', level: 1 }] });
    const floor = building.floors[0]!;
    const room = createRoom({ floorId: floor.id, type: RoomType.ServiceShaft, name: 'PS 1',
      x: 1000, y: 1000, width, height });
    const transform = { scale: 0.02, offsetX: 60, offsetY: 60 };
    const svg = renderFloor({ ...floor, rooms: [room] }, building, transform);
    expect(svg).toContain('>DUCT</text>');
    expect(svg.includes('<text transform="rotate(-90')).toBe(height > width);
    const ots = renderFloor({ ...floor, rooms: [{ ...room, architecturalRole: 'OPEN_TO_SKY_VOID' }] }, building, transform);
    expect(ots).not.toContain('>DUCT</text>');
    expect(ots).toContain('data-ots-cross="true"');
  });
});
