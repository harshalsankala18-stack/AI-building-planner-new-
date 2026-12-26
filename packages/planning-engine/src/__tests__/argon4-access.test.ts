import { describe, expect, it } from 'vitest';
import { DoorType, type Floor, type MultiSheetApartmentConfig } from '@ai-floor-planner/core';
import { planInteriorAccess } from '../apartment/interior-access';

const config = (aiPrompt = '') =>
  ({
    areaMode: 'auto_built_up',
    interiorAccess: { split: true, livingKitchen: true },
    aiPrompt,
  }) as MultiSheetApartmentConfig;

function fixture(length: number, kitchen = false): Floor {
  const id = kitchen ? 'u__kitchen' : 'u__bed_3';
  return {
    apartmentUnits: [{ id: 'u' }],
    rooms: [
      { id: 'u__bed_1', type: 'bedroom', unitId: 'u' },
      { id: 'l', type: 'living', unitId: 'u' },
      { id: 'h', type: 'corridor', unitId: 'u' },
      { id, name: kitchen ? 'Flat 101 Open Kitchen' : 'Bedroom', type: kitchen ? 'kitchen' : 'bedroom', unitId: 'u' },
    ],
    doors: [
      { id: 'entry', connectsRooms: ['l', 'h'], wallId: 'entryWall' },
      { id: 'master', connectsRooms: ['u__bed_1', 'h'], wallId: 'masterWall', width: 900 },
      {
        id: 'd',
        connectsRooms: [id, kitchen ? 'l' : 'h'],
        wallId: 'old',
        width: kitchen ? 1500 : 900,
        type: kitchen ? DoorType.OpenPassage : DoorType.Single,
      },
    ],
    walls: [
      {
        id: 'new',
        roomIds: [id, kitchen ? 'h' : 'l'],
        wallUse: 'INTERNAL_PARTITION',
        startPoint: { x: 0, y: 0 },
        endPoint: { x: length, y: 0 },
      },
    ],
    windows: [],
  } as unknown as Floor;
}

describe('interior access alternatives', () => {
  it('uses a real secondary frontage and preserves ownership, master and room geometry', () => {
    const f = fixture(1300);
    const out = planInteriorAccess(f, config());
    expect(out.rooms).toBe(f.rooms);
    expect(out.doors[1]).toBe(f.doors[1]);
    expect(out.doors[2]).toMatchObject({
      connectsRooms: ['u__bed_3', 'l'],
      wallId: 'new',
      position: { x: 650, y: 0 },
    });
    expect(f.doors[2]!.wallId).toBe('old');
  });
  it('leaves exact plans alone', () => {
    const f = fixture(2100);
    expect(planInteriorAccess(f, { ...config(), areaMode: 'specified_unit_areas' })).toBe(f);
  });
  it('rejects short, occupied, structural and cross-unit hosts', () => {
    const f = fixture(1299);
    expect(planInteriorAccess(f, config())).toBe(f);
    for (const change of [
      { windows: [{ wallId: 'new' }] },
      { walls: [{ ...fixture(2000).walls[0], loadBearing: true }] },
      { rooms: f.rooms.map((r) => (r.id === 'l' ? { ...r, unitId: 'other' } : r)) },
    ]) {
      const blocked = { ...fixture(2000), ...change } as Floor;
      expect(planInteriorAccess(blocked, config())).toBe(blocked);
    }
  });
  it('respects kitchen intent while changing an internal hall approach', () => {
    const f = fixture(2000, true);
    const out = planInteriorAccess(f, config());
    expect(out.rooms[3]?.name).toBe('Flat 101 Enclosed Kitchen');
    expect(f.rooms[3]?.name).toBe('Flat 101 Open Kitchen');
    expect(out.doors[2]).toMatchObject({ wallId: 'new', type: DoorType.Single, width: 900, category: 'kitchen_hinged' });
    expect(planInteriorAccess(f, config('Must have an open kitchen')).doors[2]).toMatchObject({
      type: DoorType.OpenPassage,
      width: 1500,
    });
  });
});
