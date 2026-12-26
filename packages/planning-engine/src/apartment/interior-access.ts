import {
  DoorType,
  readIntent,
  type Door,
  type Floor,
  type MultiSheetApartmentConfig,
} from '@ai-floor-planner/core';

// Rehost only on an unoccupied shared partition. Never drill through the
// envelope, columns, shafts or a different home. The complete solver and
// validation pipeline runs downstream, including furnishing and daylight.
export function planInteriorAccess(f: Floor, c: MultiSheetApartmentConfig): Floor {
  if (c.areaMode !== 'auto_built_up') return f;
  const option = c.interiorAccess;
  const required = readIntent(c.aiPrompt ?? '')
    .filter((x) => x.hard)
    .map((x) => x.key);
  const close = required.includes('enclosed');
  const open = required.includes('open');
  if (!option && !close && !open) return f;
  const rooms = new Map(f.rooms.map((r) => [r.id, r]));
  const busy = new Set([...f.doors, ...f.windows].map((d) => d.wallId));
  // Probe real partitions before scheduling a move. Prefer the second
  // bedroom where possible and never move a master or an ensuite door.
  function freeHost(a: string, b: string, width: number) {
    return f.walls.find(
      (w) =>
        !busy.has(w.id) &&
        !w.loadBearing &&
        w.roomIds.length === 2 &&
        w.roomIds.includes(a) &&
        w.roomIds.includes(b) &&
        Math.hypot(w.startPoint.x - w.endPoint.x, w.startPoint.y - w.endPoint.y) >= width + 400,
    );
  }
  const splitDoors = new Set<string>();
  let directKitchen = false;
  for (const unit of f.apartmentUnits ?? []) {
    const own = f.rooms.filter((r) => r.unitId === unit.id);
    const living = own.find((r) => r.type === 'living');
    if (!living) continue;
    const hasLink = (d: Door, id: string, type: string) =>
      d.connectsRooms.includes(id) &&
      d.connectsRooms.some((k) => rooms.get(k)?.unitId === unit.id && rooms.get(k)?.type === type);
    for (const bed of own
      .filter((r) => r.type === 'bedroom' && /__bed_[2-9]$/.test(r.id))
      .sort((a, b) => a.id.localeCompare(b.id))) {
      const link = f.doors.find((d) => hasLink(d, bed.id, 'corridor'));
      if (link && freeHost(bed.id, living.id, link.width)) {
        splitDoors.add(link.id);
        break;
      }
    }
    const kitchen = own.find((r) => r.type === 'kitchen');
    const door = kitchen && f.doors.find((d) => hasLink(d, kitchen.id, 'dining'));
    if (kitchen && door && freeHost(kitchen.id, living.id, Math.min(door.width, 1800))) directKitchen = true;
  }
  // Retain established split layouts on mixed plates. The third-bedroom
  // fallback applies only if the original access decision had no host.
  const preferred = f.doors.filter(
    (d) => splitDoors.has(d.id) && d.connectsRooms.some((id) => id.endsWith('__bed_2')),
  );
  if (preferred.length) {
    splitDoors.clear();
    for (const d of preferred) splitDoors.add(d.id);
  }
  // On plates without a secondary bedroom frontage, a kitchen off the
  // internal hall makes a different service route. It must still be one
  // door away from living and keep its original utility connection.
  const hallAccess = option?.split && !splitDoors.size;
  const screened =
    option?.livingKitchen &&
    !directKitchen &&
    !readIntent(c.aiPrompt ?? '').some((r) => r.key === 'open' || r.key === 'enclosed') &&
    !/open.{0,12}kitchen|kitchen.{0,12}open|island kitchen/i.test(c.aiPrompt ?? '');
  const doors = f.doors.map((d): Door => {
    const [a, b] = d.connectsRooms.map((id) => rooms.get(id));
    if (!a?.unitId || a.unitId !== b?.unitId || !b) return d;
    const pair = [a, b];
    const bedroom = pair.find((r) => r.type === 'bedroom');
    const kitchen = pair.find((r) => r.type === 'kitchen');
    const living = f.rooms.find((r) => r.type === 'living' && r.unitId === a.unitId);
    const isKitchen = kitchen && pair.some((r) => r.type === 'living' || r.type === 'dining');
    const hall =
      kitchen && living && hallAccess && pair.includes(living)
        ? f.rooms.find(
            (r) =>
              r.type === 'corridor' &&
              r.unitId === kitchen.unitId &&
              f.doors.some(
                (door) => door.connectsRooms.includes(r.id) && door.connectsRooms.includes(living.id),
              ) &&
              freeHost(kitchen.id, r.id, d.width)?.wallUse === 'INTERNAL_PARTITION',
          )
        : undefined;
    const target =
      option?.split && splitDoors.has(d.id)
        ? bedroom
        : hall || (option?.livingKitchen && pair.some((r) => r.type === 'dining'))
          ? kitchen
          : undefined;
    let next = d;
    const destination = hall ?? living;
    if (target && destination) {
      const width = kitchen ? Math.min(1800, d.width) : d.width;
      const host = freeHost(target.id, destination.id, width);
      if (host) {
        busy.add(host.id);
        next = {
          ...d,
          wallId: host.id,
          width,
          widthMm: width,
          positionReference: 'CENTER',
          openingGeometryVersion: 1,
          position: {
            x: (host.startPoint.x + host.endPoint.x) / 2,
            y: (host.startPoint.y + host.endPoint.y) / 2,
          },
          connectsRooms: d.connectsRooms.map((id) => (id === target.id ? id : destination.id)) as [
            string,
            string,
          ],
        };
      }
    }
    if (
      isKitchen &&
      (close || (screened && next.width >= 1500)) &&
      next.type === DoorType.OpenPassage &&
      next.width >= 900
    )
      return {
        ...next,
        type: DoorType.Single,
        category: 'kitchen_hinged',
        width: 900,
        widthMm: 900,
        leafCount: 1,
        styleId: 'FLUSH_TIMBER',
      };
    if (isKitchen && open && next.type === DoorType.Single)
      return { ...next, type: DoorType.OpenPassage, category: 'open_kitchen_archway', leafCount: 0, styleId: undefined };
    return next;
  });
  if (doors.every((d, i) => d === f.doors[i])) return f;
  const hosts = new Set([...doors, ...f.windows].map((d) => d.wallId));
  // Templates can name a kitchen before its final enclosure is chosen.
  // Keep flat numbers and custom room names intact in every downstream sheet.
  const hinged = new Set(doors.filter((d) => d.category === 'kitchen_hinged').flatMap((d) => d.connectsRooms));
  return {
    ...f,
    rooms: hinged.size
      ? f.rooms.map((r) =>
          r.type === 'kitchen' && hinged.has(r.id) && /\bOpen Kitchen$/i.test(r.name)
            ? { ...r, name: r.name.replace(/\bOpen Kitchen$/i, 'Enclosed Kitchen') }
            : r,
        )
      : f.rooms,
    doors,
    walls: f.walls.map((w) => ({ ...w, hasOpening: hosts.has(w.id) })),
  };
}
