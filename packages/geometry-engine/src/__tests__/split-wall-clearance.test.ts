import { expect, it } from "vitest";
import { createBuilding, createFloor, createRoom, createWall, rectToPolygon, RoomType } from "@ai-floor-planner/core";
import { measureClearRoom, measureRegulatoryFloors } from "../regulatory-measurements";

const floor = createFloor({ buildingId: "unit", name: "Measured", level: 1 });
const room = createRoom({
  floorId: floor.id, name: "Bathroom", type: RoomType.Bathroom,
  x: 0, y: 0, width: 2100, height: 1750,
});
function wall(x: number, y: number, X: number, Y: number, thickness = 115) {
  return createWall({
    floorId: floor.id, roomIds: [room.id], thickness,
    startPoint: { x, y }, endPoint: { x: X, y: Y },
  });
}
const measure = (...walls: ReturnType<typeof wall>[]) =>
  measureClearRoom({ ...floor, walls, rooms: [room] }, room);

it("shares wall bounds only within a floor pass and preserves invalid clearances", () => {
  const adjacent = createRoom({ floorId: floor.id, type: RoomType.Bathroom,
    x: 2100, y: 0, width: 2100, height: 1750 });
  const original = { ...floor, rooms: [room, adjacent], boundary: rectToPolygon(0, 0, 4200, 1750),
    walls: [wall(2100, 0, 2100, 1750)] };
  const thicker = { ...original, id: "second", walls: [wall(2100, 0, 2100, 1750, 230)] };
  const angled = { ...original, id: "third", walls: [wall(2100, 0, 2101, 1750)] };
  const floors = [original, thicker, angled];
  const building = createBuilding({ projectId: "test", name: "Clearances",
    site: { plotWidth: 6000, plotDepth: 6000 } });
  const result = measureRegulatoryFloors({ ...building, floors });
  expect(result.map(m => m.rooms.map(r => r.clear)))
    .toEqual(floors.map(f => f.rooms.map(r => measureClearRoom(f, r))));
  expect(result.map(m => m.rooms.map(r => r.clear?.width ?? null)))
    .toEqual([[2042.5, 2042.5], [1985, 1985], [null, null]]);
});

it("measures contiguous wall faces across T junctions in either axis and any order", () => {
  const whole = measure(wall(0,0,0,1750), wall(0,1750,2100,1750), wall(2100,0,2100,1750,230));
  expect(whole).toMatchObject({ width: 1927.5, height: 1692.5 });
  expect(measure(
    wall(0,1750,0,250), wall(0,1750,550,1750), wall(2100,0,2100,1750,230),
    wall(0,0,0,250), wall(2100,1750,1200,1750), wall(550,1750,1200,1750),
  )).toEqual(whole);
});

it("does not bridge a gap, change of wall face or internal partition", () => {
  const start = wall(0,0,0,250);
  expect(measure(start,wall(0,251,0,1750))).toBeNull();
  expect(measure(start,wall(0,250,0,1750,150))).toBeNull();
  expect(measure(start,wall(1,250,1,1750))).toBeNull();
  expect(measure(wall(500,0,500,700),wall(500,700,500,1750))).toBeNull();
});
