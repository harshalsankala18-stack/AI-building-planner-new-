import { describe, expect, it } from 'vitest';
import { createRoom, RoomType } from '@ai-floor-planner/core';
import { generateApartmentWalls } from '../apartment-walls';

describe('transformed opening hosts', () => {
  it.each([Math.PI / 3, -Math.PI / 3])('keeps angled walls on the exact room perimeter at %s', angle => {
    const at = (x: number, y: number) => ({ x: 123.37 + x * Math.cos(angle) - y * Math.sin(angle), y: 847.19 + x * Math.sin(angle) + y * Math.cos(angle) });
    const boundary = { points: [at(0, 0), at(4000, 0), at(4000, 3000), at(0, 3000)] };
    const room = { ...createRoom({ floorId: 'f', type: RoomType.Living, x: 0, y: 0, width: 4000, height: 3000 }), boundary };
    const walls = generateApartmentWalls([room], 'f', boundary);
    expect(walls).toHaveLength(4);
    for (const wall of walls) for (const p of [wall.startPoint, wall.endPoint]) {
      expect(Math.min(...boundary.points.map(q => Math.hypot(q.x - p.x, q.y - p.y)))).toBeLessThan(1e-7);
    }
  });
});
