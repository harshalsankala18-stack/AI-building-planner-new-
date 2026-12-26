export type SemanticQueryType =
  | 'windows_facing'
  | 'toggle_lights'
  | 'hvac_system'
  | 'plumbing_wet_zones'
  | 'wifi_coverage'
  | 'sunlight_solar'
  | 'clear';

export type CardinalDirection = 'north' | 'south' | 'east' | 'west';

export interface SemanticWindowTarget {
  readonly id: string;
  readonly wallId: string;
  readonly levelId: string;
  readonly unitId?: string;
  readonly worldX: number;
  readonly worldY: number;
  readonly worldZ: number;
  readonly widthM: number;
  readonly heightM: number;
  readonly angleY: number;
  readonly facing: CardinalDirection;
}

export interface SemanticLightFixture {
  readonly zoneId: string;
  readonly roomName: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly warmColor: string;
  readonly on: boolean;
}

export interface SemanticHvacUnit {
  readonly zoneId: string;
  readonly roomName: string;
  readonly acPos: [number, number, number];
  readonly targetPos: [number, number, number];
  readonly tonnageTr: number;
  readonly areaSqm: number;
}

export interface SemanticPlumbingRiser {
  readonly id: string;
  readonly zoneId: string;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly heightM: number;
}

export interface SemanticWifiGrid {
  readonly routerPos: [number, number, number];
  readonly routerRoomName: string;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly levelY: number;
  readonly cols: number;
  readonly rows: number;
  /** Row-major cols * rows signal strengths in dBm (-34 .. -95). */
  readonly dbmValues: readonly number[];
  readonly avgDbm: number;
  readonly deadZonePct: number;
}

export interface SemanticQueryEvaluation {
  readonly query: string;
  readonly queryType: SemanticQueryType;
  readonly levelId: string | null;
  readonly summary: string;
  readonly matchedWindows?: readonly SemanticWindowTarget[];
  readonly totalGlazingSqm?: number;
  readonly facing?: CardinalDirection | 'all' | 'corner';
  readonly roomLightsState?: Record<string, boolean>;
  readonly lightFixtures?: readonly SemanticLightFixture[];
  readonly hvacUnits?: readonly SemanticHvacUnit[];
  readonly totalHvacTr?: number;
  readonly wetZoneIds?: readonly string[];
  readonly plumbingRisers?: readonly SemanticPlumbingRiser[];
  readonly wifiGrid?: SemanticWifiGrid;
  readonly sunlitGainKwh?: number;
}

export interface ParsedSemanticQuery {
  readonly queryType: SemanticQueryType;
  readonly facing?: CardinalDirection | 'all' | 'corner';
  readonly roomFilter?: string;
  readonly lightAction?: 'toggle' | 'on' | 'off';
}

export function parseSemanticBuildingQuery(rawQuery: string): ParsedSemanticQuery {
  const q = String(rawQuery || '').trim().toLowerCase();
  if (!q || q === 'clear' || q === 'reset' || q === 'none' || q === 'exit') {
    return { queryType: 'clear' };
  }

  if (/\b(wi-?fi|wifi|router|signal|coverage|heatmap|dbm)\b/.test(q)) {
    return { queryType: 'wifi_coverage' };
  }
  if (/\b(hvac|ac\b|air\s*cond|cooling|airflow|tonnage|ton)\b/.test(q)) {
    return { queryType: 'hvac_system' };
  }
  if (/\b(plumb(?:ing)?|wet\s*zones?|water|risers?|drains?|pipes?|sanitary|shafts?)\b/.test(q)) {
    return { queryType: 'plumbing_wet_zones' };
  }
  if (/\b(sunlight|solar|sun\b|daylight|insolation|shadow)\b/.test(q)) {
    return { queryType: 'sunlight_solar' };
  }
  if (/\b(light|lights|lamp|lamps|led|illuminate|lighting)\b/.test(q)) {
    const lightAction: 'toggle' | 'on' | 'off' = /\boff\b/.test(q)
      ? 'off'
      : /\bon\b/.test(q)
        ? 'on'
        : 'toggle';
    let roomFilter: string | undefined;
    if (/\bkitchen\b/.test(q)) roomFilter = 'kitchen';
    else if (/\bliving\b/.test(q)) roomFilter = 'living';
    else if (/\bbed\s*room|bedroom|master\b/.test(q)) roomFilter = 'bedroom';
    else if (/\bdining\b/.test(q)) roomFilter = 'dining';
    else if (/\bbath|toilet|wc\b/.test(q)) roomFilter = 'bathroom';
    return { queryType: 'toggle_lights', roomFilter, lightAction };
  }
  if (/\b(window|windows|glazing|opening|openings|south|north|east|west|corner)\b/.test(q)) {
    let facing: CardinalDirection | 'all' | 'corner' = 'all';
    if (/\bsouth\b/.test(q)) facing = 'south';
    else if (/\bnorth\b/.test(q)) facing = 'north';
    else if (/\beast\b/.test(q)) facing = 'east';
    else if (/\bwest\b/.test(q)) facing = 'west';
    else if (/\bcorner\b/.test(q)) facing = 'corner';
    return { queryType: 'windows_facing', facing };
  }
  return { queryType: 'clear' };
}

function zonePolygonBounds(poly: ReadonlyArray<[number, number]>) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let area2 = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, z1] = poly[i]!;
    const [x2, z2] = poly[(i + 1) % poly.length]!;
    minX = Math.min(minX, x1);
    maxX = Math.max(maxX, x1);
    minZ = Math.min(minZ, z1);
    maxZ = Math.max(maxZ, z1);
    area2 += x1 * z2 - x2 * z1;
  }
  return {
    minX,
    maxX,
    minZ,
    maxZ,
    cx: (minX + maxX) / 2,
    cz: (minZ + maxZ) / 2,
    areaSqm: Math.abs(area2) / 2,
  };
}

function pointToSegmentDist2D(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  if (len2 < 1e-6) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

function segmentsIntersect2D(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  dx: number,
  dz: number,
): boolean {
  const ccw = (p1x: number, p1z: number, p2x: number, p2z: number, p3x: number, p3z: number) =>
    (p3z - p1z) * (p2x - p1x) > (p2z - p1z) * (p3x - p1x);
  return (
    ccw(ax, az, cx, cz, dx, dz) !== ccw(bx, bz, cx, cz, dx, dz) &&
    ccw(ax, az, bx, bz, cx, cz) !== ccw(ax, az, bx, bz, dx, dz)
  );
}

function resolveLevelElevationM(nodes: Record<string, any>, targetLevelId: string | null): number {
  if (!targetLevelId) return 0;
  const sortedLevels = Object.values(nodes)
    .filter((n: any) => n && n.type === 'level')
    .sort((a: any, b: any) => (a.level ?? 0) - (b.level ?? 0));
  let y = 0;
  for (const lvl of sortedLevels) {
    y += Number(lvl.baseElevation ?? 0);
    if (lvl.id === targetLevelId) return y;
    y += Number(lvl.height ?? 3.0);
  }
  return 0;
}

/**
 * Evaluates a semantic DOM-style architectural query deterministically over Pascal scene nodes (<15ms, zero LLM).
 */
export function evaluateSemanticBuildingQuery(
  nodes: Record<string, any>,
  activeLevelId: string | null,
  rawQuery: string,
  options?: {
    readonly isolatedUnitId?: string | null;
    readonly prevLightsState?: Record<string, boolean>;
  },
): SemanticQueryEvaluation {
  const parsed = parseSemanticBuildingQuery(rawQuery);
  const levels = Object.values(nodes).filter((n: any) => n && n.type === 'level');
  const targetLevelId =
    (activeLevelId && nodes[activeLevelId] ? activeLevelId : null) ??
    levels.find((l: any) => !/basement|stilt|parking|roof|terrace/i.test(l.name || '') && (l.level ?? 0) >= 0)?.id ??
    levels[0]?.id ??
    null;

  const levelY = resolveLevelElevationM(nodes, targetLevelId);
  const isolatedUnitId = options?.isolatedUnitId ?? null;

  if (parsed.queryType === 'clear') {
    return {
      query: rawQuery,
      queryType: 'clear',
      levelId: targetLevelId,
      summary: 'Cleared building query overlays',
      roomLightsState: options?.prevLightsState ?? {},
    };
  }

  const zones = Object.values(nodes).filter((n: any) => {
    if (!n || n.type !== 'zone' || n.parentId !== targetLevelId) return false;
    if (!Array.isArray(n.polygon) || n.polygon.length < 3) return false;
    if (isolatedUnitId && n.metadata?.unitId !== isolatedUnitId) return false;
    return true;
  }) as any[];

  const walls = Object.values(nodes).filter(
    (n: any) => n && n.type === 'wall' && n.parentId === targetLevelId && Array.isArray(n.start) && Array.isArray(n.end),
  ) as any[];

  // Compute centroid of active level walls for fallback window outward direction
  let levelCx = 0;
  let levelCz = 0;
  if (walls.length > 0) {
    for (const w of walls) {
      levelCx += (w.start[0] + w.end[0]) / 2;
      levelCz += (w.start[1] + w.end[1]) / 2;
    }
    levelCx /= walls.length;
    levelCz /= walls.length;
  }

  if (parsed.queryType === 'windows_facing' || parsed.queryType === 'sunlight_solar') {
    const targetFacing = parsed.facing ?? (parsed.queryType === 'sunlight_solar' ? 'all' : 'south');
    const matched: SemanticWindowTarget[] = [];
    let totalGlazingSqm = 0;

    for (const n of Object.values(nodes) as any[]) {
      if (!n || n.type !== 'window') continue;
      const wall = nodes[n.wallId ?? n.parentId];
      if (!wall || wall.type !== 'wall' || wall.parentId !== targetLevelId) continue;
      const winUnitId = n.metadata?.unitId ?? wall.metadata?.unitIds?.[0];
      if (isolatedUnitId && winUnitId !== isolatedUnitId) {
        const wallUnits: string[] = Array.isArray(wall.metadata?.unitIds) ? wall.metadata.unitIds : [];
        if (!wallUnits.includes(isolatedUnitId)) continue;
      }

      const wx0 = Number(wall.start?.[0] ?? 0);
      const wz0 = Number(wall.start?.[1] ?? 0);
      const wx1 = Number(wall.end?.[0] ?? 0);
      const wz1 = Number(wall.end?.[1] ?? 0);
      const dx = wx1 - wx0;
      const dz = wz1 - wz0;
      const wLen = Math.max(0.1, Math.hypot(dx, dz));
      const ux = dx / wLen;
      const uz = dz / wLen;
      const s = Number(n.position?.[0] ?? wLen / 2);
      const yLocal = Number(n.position?.[1] ?? 1.4);
      const worldX = wx0 + ux * s;
      const worldZ = wz0 + uz * s;

      // Determine outward cardinal facing
      let facing: CardinalDirection = n.metadata?.cardinalFacing;
      if (!facing) {
        const n1x = -uz;
        const n1z = ux;
        const toMidX = (wx0 + wx1) / 2 - levelCx;
        const toMidZ = (wz0 + wz1) / 2 - levelCz;
        const dot = n1x * toMidX + n1z * toMidZ;
        const outX = dot >= 0 ? n1x : -n1x;
        const outZ = dot >= 0 ? n1z : -n1z;
        if (Math.abs(outZ) >= Math.abs(outX)) {
          facing = outZ >= 0 ? 'south' : 'north';
        } else {
          facing = outX >= 0 ? 'east' : 'west';
        }
      }

      const matchesCorner = n.metadata?.kind === 'corner_window';
      const isMatch =
        targetFacing === 'all' ||
        (targetFacing === 'corner' ? matchesCorner : facing === targetFacing) ||
        (parsed.queryType === 'sunlight_solar' && (facing === 'south' || facing === 'east' || facing === 'west'));

      if (!isMatch) continue;
      const widthM = Math.max(0.4, Number(n.width ?? 1.2));
      const heightM = Math.max(0.4, Number(n.height ?? 1.2));
      totalGlazingSqm += widthM * heightM;
      matched.push({
        id: n.id,
        wallId: wall.id,
        levelId: targetLevelId ?? '',
        unitId: winUnitId,
        worldX,
        worldY: levelY + yLocal,
        worldZ,
        widthM,
        heightM,
        angleY: -Math.atan2(dz, dx),
        facing,
      });
    }

    const totalRounded = Math.round(totalGlazingSqm * 10) / 10;
    if (parsed.queryType === 'sunlight_solar') {
      const sunlitGainKwh = Math.round(totalGlazingSqm * 3.4 * 10) / 10;
      return {
        query: rawQuery,
        queryType: 'sunlight_solar',
        levelId: targetLevelId,
        matchedWindows: matched,
        totalGlazingSqm: totalRounded,
        sunlitGainKwh,
        summary: `Solar Exposure: ${matched.length} sunlit openings · ${totalRounded} m² glazing (~${sunlitGainKwh} kWh/day peak)`,
      };
    }

    const labelFacing =
      targetFacing === 'all'
        ? 'exterior'
        : targetFacing === 'corner'
          ? 'corner'
          : `${targetFacing.charAt(0).toUpperCase()}${targetFacing.slice(1)}-facing`;
    return {
      query: rawQuery,
      queryType: 'windows_facing',
      levelId: targetLevelId,
      facing: targetFacing,
      matchedWindows: matched,
      totalGlazingSqm: totalRounded,
      summary: `Found ${matched.length} ${labelFacing} windows · Total Glazing: ${totalRounded} m²`,
    };
  }

  if (parsed.queryType === 'toggle_lights') {
    const nextLights: Record<string, boolean> = { ...(options?.prevLightsState ?? {}) };
    const matchedZones = zones.filter((z) => {
      if (!parsed.roomFilter) return true;
      const hay = `${z.name || ''} ${z.metadata?.type || ''}`.toLowerCase();
      if (parsed.roomFilter === 'bathroom') return /bath|toilet|wc/.test(hay);
      return hay.includes(parsed.roomFilter);
    });

    const fixtures: SemanticLightFixture[] = [];
    for (const z of matchedZones) {
      const cur = Boolean(nextLights[z.id]);
      const nextOn =
        parsed.lightAction === 'on' ? true : parsed.lightAction === 'off' ? false : !cur;
      nextLights[z.id] = nextOn;
    }

    let litRoomsCount = 0;
    for (const z of zones) {
      const on = Boolean(nextLights[z.id]);
      if (on) litRoomsCount++;
      const b = zonePolygonBounds(z.polygon);
      fixtures.push({
        zoneId: z.id,
        roomName: String(z.name || 'Room'),
        x: b.cx,
        y: levelY + 2.86,
        z: b.cz,
        warmColor: '#FFE1A0',
        on,
      });
    }

    const targetLabel = parsed.roomFilter
      ? `${parsed.roomFilter.charAt(0).toUpperCase()}${parsed.roomFilter.slice(1)} Lights`
      : 'Room Lights';
    return {
      query: rawQuery,
      queryType: 'toggle_lights',
      levelId: targetLevelId,
      roomLightsState: nextLights,
      lightFixtures: fixtures,
      summary: `${targetLabel} updated · ${litRoomsCount} lit room zone(s) active`,
    };
  }

  if (parsed.queryType === 'hvac_system') {
    const hvacUnits: SemanticHvacUnit[] = [];
    let totalTr = 0;
    for (const z of zones) {
      const hay = `${z.name || ''} ${z.metadata?.type || ''}`.toLowerCase();
      if (/bath|toilet|wc|balcony|utility|shaft|duct|corridor|stair|lift|ots/.test(hay)) continue;
      const b = zonePolygonBounds(z.polygon);
      if (b.areaSqm < 4) continue;
      const tonnageTr = b.areaSqm >= 24 ? 2.0 : b.areaSqm >= 14 ? 1.5 : 1.0;
      totalTr += tonnageTr;
      const acX = b.minX + 0.35;
      const acZ = b.minZ + (b.maxZ - b.minZ) * 0.5;
      hvacUnits.push({
        zoneId: z.id,
        roomName: String(z.name || 'Room'),
        acPos: [acX, levelY + 2.35, acZ],
        targetPos: [b.cx + (b.maxX - b.cx) * 0.45, levelY + 0.9, b.cz],
        tonnageTr,
        areaSqm: Math.round(b.areaSqm * 10) / 10,
      });
    }
    return {
      query: rawQuery,
      queryType: 'hvac_system',
      levelId: targetLevelId,
      hvacUnits,
      totalHvacTr: Math.round(totalTr * 10) / 10,
      summary: `HVAC Split Cooling: ${hvacUnits.length} indoor IDUs active · Total Cooling Load: ${Math.round(totalTr * 10) / 10} TR`,
    };
  }

  if (parsed.queryType === 'plumbing_wet_zones') {
    const wetZoneIds: string[] = [];
    const plumbingRisers: SemanticPlumbingRiser[] = [];
    for (const z of zones) {
      const hay = `${z.name || ''} ${z.metadata?.type || ''}`.toLowerCase();
      const isWet = /bath|toilet|wc|kitchen|utility|shaft|duct|plumb/.test(hay);
      if (!isWet) continue;
      wetZoneIds.push(z.id);
      const b = zonePolygonBounds(z.polygon);
      plumbingRisers.push({
        id: `riser_${z.id}`,
        zoneId: z.id,
        label: String(z.name || 'Wet Zone'),
        x: b.minX + Math.max(0.25, (b.maxX - b.minX) * 0.2),
        y: levelY,
        z: b.minZ + Math.max(0.25, (b.maxZ - b.minZ) * 0.2),
        heightM: 2.8,
      });
    }
    return {
      query: rawQuery,
      queryType: 'plumbing_wet_zones',
      levelId: targetLevelId,
      wetZoneIds,
      plumbingRisers,
      summary: `Plumbing Wet Cores: ${wetZoneIds.length} wet zone(s) & ${plumbingRisers.length} vertical supply/soil risers`,
    };
  }

  // Wi-Fi Coverage Multi-Wall Attenuation Heatmap
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const z of zones) {
    const b = zonePolygonBounds(z.polygon);
    minX = Math.min(minX, b.minX);
    maxX = Math.max(maxX, b.maxX);
    minZ = Math.min(minZ, b.minZ);
    maxZ = Math.max(maxZ, b.maxZ);
  }
  if (!Number.isFinite(minX)) {
    minX = 0; maxX = 24; minZ = 0; maxZ = 18;
  }

  const livingZone =
    zones.find((z) => /living|drawing|hall/i.test(`${z.name || ''} ${z.metadata?.type || ''}`)) ?? zones[0];
  const livingBounds = livingZone ? zonePolygonBounds(livingZone.polygon) : { cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2 };
  const routerPos: [number, number, number] = [livingBounds.cx, levelY + 1.15, livingBounds.cz];
  const routerRoomName = String(livingZone?.name || 'Living Room');

  const cols = 48;
  const rows = 48;
  const spanX = Math.max(2, maxX - minX);
  const spanZ = Math.max(2, maxZ - minZ);
  const dbmValues: number[] = [];
  let sumDbm = 0;
  let deadCount = 0;

  for (let r = 0; r < rows; r++) {
    const pz = minZ + ((r + 0.5) / rows) * spanZ;
    for (let c = 0; c < cols; c++) {
      const px = minX + ((c + 0.5) / cols) * spanX;
      const dist = Math.hypot(px - routerPos[0], pz - routerPos[2]);
      let wallLoss = 0;
      for (const w of walls) {
        // Only crossed walls can attenuate a sample. Skip the distance calculation for all others.
        if (segmentsIntersect2D(routerPos[0], routerPos[2], px, pz, w.start[0], w.start[1], w.end[0], w.end[1])) {
          if (pointToSegmentDist2D(px, pz, w.start[0], w.start[1], w.end[0], w.end[1]) < 0.14) continue;
          const isExternalOrRcc = w.wallType === 'external' || Number(w.thickness ?? 0.2) >= 0.2;
          wallLoss += isExternalOrRcc ? 14 : 8;
        }
      }
      const rawDbm = -34 - 20 * Math.log10(Math.max(1.0, dist)) - wallLoss;
      const dbm = Math.max(-95, Math.min(-34, Math.round(rawDbm)));
      dbmValues.push(dbm);
      sumDbm += dbm;
      if (dbm < -76) deadCount++;
    }
  }

  const avgDbm = Math.round(sumDbm / Math.max(1, dbmValues.length));
  const deadZonePct = Math.round((deadCount * 100) / Math.max(1, dbmValues.length));

  return {
    query: rawQuery,
    queryType: 'wifi_coverage',
    levelId: targetLevelId,
    wifiGrid: {
      routerPos,
      routerRoomName,
      minX,
      maxX,
      minZ,
      maxZ,
      levelY,
      cols,
      rows,
      dbmValues,
      avgDbm,
      deadZonePct,
    },
    summary: `Wi-Fi 6 Heatmap (Router in ${routerRoomName}): Avg ${avgDbm} dBm · Dead Zones (-76 dBm): ${deadZonePct}%`,
  };
}
