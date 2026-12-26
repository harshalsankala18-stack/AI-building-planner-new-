import type { Building, Floor, MultiSheetApartmentConfig } from '../index';
import { nextStrategies, selectPlans, type Dwelling, type Strategy } from '../interior-search';

const words = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
];
const countValue = (text: string) => (/^\d+$/.test(text) ? Number(text) : words.indexOf(text.toLowerCase()));
const countPattern = '(\\d+|' + words.join('|') + ')';
const perFloor = new RegExp(
  '\\b' +
    countPattern +
    '\\s+(?:flats?|apartments?|homes?|units?)\\s+(?:per|on each)\\s+(?:typical )?floor\\b',
  'i',
);
const mixPattern = new RegExp('\\b' + countPattern + '\\s*(?:×|x|of)?\\s+([1-5])\\s*bhk\\b', 'ig');
// Normalize explicit prohibitions before finding requirements. Keep source
// spans intact in the review panel and treat soft clauses independently.
function requirementText(text: string) {
  return text
    .replace(
      /\b(?:no|without|avoid|do not use|don't use|not)\s+(?:an? )?(open(?:[- ]plan)?|enclosed|closed)[ -](kitchens?)\b/gi,
      (_, kind, name) => (/^open/i.test(kind) ? 'enclosed ' : 'open ') + name,
    )
    .replace(
      /\b(kitchens?) (?:must |should )?not be (open|enclosed|closed)\b/gi,
      (_, name, kind) => (/^open/i.test(kind) ? 'enclosed ' : 'open ') + name,
    );
}
const clauses = [
  ['count', perFloor, 'Homes per floor'],
  ['mix', new RegExp(mixPattern.source, 'i'), 'Apartment mix'],
  [
    'enclosed',
    /\b(?:enclosed|closed)[ -]kitchens?\b|\bkitchens? (?:must be |should be |are )?(?:enclosed|closed)\b/i,
    'Enclosed kitchen',
  ],
  [
    'open',
    /\bopen(?:[- ]plan)? kitchens?\b|\bkitchens? (?:must be |should be |are )?open\b/i,
    'Open kitchen',
  ],
  [
    'utility',
    /connect(?:ed)? directly to (?:a |the )?utility|direct kitchen[- ](?:to[- ])?utility/i,
    'Direct kitchen to utility door',
  ],
  [
    'privacy',
    /no bedroom.{0,36}(?:gallery|common corridor)|bedrooms? must not open.{0,25}gallery/i,
    'No bedroom entry from common gallery',
  ],
  [
    'fixed',
    /(?:keep|lock|fix) (?:the )?(?:lift|core)(?: fixed)?\b/i,
    'Locked lift needs an existing reference',
  ],
  ['arc', /\bkeep (?:the )?(?:curved\s*\/\s*)?arc\b/i, 'Keep Curved / Arc'],
  ['short', /short(?:er)? (?:internal )?passages?/i, 'Short passages'],
  ['sun', /morning (?:sun|light)/i, 'Morning light needs solar verification'],
] as const;
export function readIntent(prompt: string) {
  const rows = [];
  for (const m of prompt.matchAll(/(?:\d\.\d|[^.!?\n;,])+/g)) {
    const phrase = m[0].trim();
    if (!phrase) continue;
    const text = requirementText(phrase);
    const hits = clauses.filter(([, re]) => re.test(text));
    for (const [key, , label] of hits)
      rows.push({
        key,
        label,
        phrase,
        offset: m.index,
        hard: !/\b(prefer|ideally|if possible)\b/i.test(phrase),
      });
    if (!hits.length)
      rows.push({ key: 'unknown', label: 'Review manually', phrase, offset: m.index, hard: false });
  }
  return rows;
}
export function intentProblem(c: MultiSheetApartmentConfig, b?: Building) {
  const intent = readIntent(c.aiPrompt ?? '');
  for (const item of intent) {
    if (!item.hard) continue;
    if (
      item.key === 'count' &&
      [...item.phrase.matchAll(new RegExp(perFloor.source, 'ig'))].some(
        (m) => countValue(m[1]!) !== c.flatsPerFloor,
      )
    )
      return 'The requested flats per floor differ from the programme. Reconcile the brief before generating.';
    if (item.key === 'mix' && !c.units?.length)
      return 'Specify the requested apartment mix in the programme.';
    if (item.key === 'mix' && Array.isArray(c.units))
      for (const match of item.phrase.matchAll(mixPattern)) {
        const bhk = match[2] + 'BHK';
        if (countValue(match[1]!) !== c.units.filter((u) => u.bhkType === bhk).length)
          return 'The requested ' + bhk + ' count differs from the programme. Edit the mix or the brief.';
      }
  }
  const required = intent.filter((x) => x.hard).map((x) => x.key);
  if (required.includes('open') && required.includes('enclosed'))
    return 'Choose either open or enclosed kitchens in the brief.';
  if (required.includes('arc') && c.buildingShape !== 'curved_arc')
    return 'The requested Arc conflicts with the selected shape.';
  if (required.includes('fixed'))
    return 'A lift lock needs an existing placement. Remove the lock or edit the saved project.';
  if (required.includes('sun') || required.includes('short'))
    return 'A mandatory daylight or passage target needs a measurable threshold. Edit the brief.';
  if (!b) return;
  if (required.length && !b.floors.some((f) => f.apartmentUnits?.length))
    return 'No apartment geometry available for this brief.';
  for (const f of b.floors) {
    const homes = f.apartmentUnits ?? [];
    if (!homes.length) continue;
    if (required.includes('count') && homes.length !== c.flatsPerFloor)
      return f.name + ' · requested apartment count missing';
    if (
      required.includes('mix') &&
      c.units
        ?.map((u) => u.bhkType)
        .sort()
        .join() !==
        homes
          .map((u) => u.unitType)
          .sort()
          .join()
    )
      return f.name + ' · requested apartment mix missing';
    for (const u of homes) {
      const rooms = f.rooms.filter((r) => r.unitId === u.id);
      const links = (id: string) =>
        f.doors.flatMap((d) =>
          d.connectsRooms.includes(id)
            ? [{ door: d, other: f.rooms.find((r) => r.id === d.connectsRooms.find((v) => v !== id)) }]
            : [],
        );
      const kitchen = rooms.find((r) => r.type === 'kitchen');
      const entries = kitchen ? links(kitchen.id) : [];
      const inside = entries.filter(
        (x) => x.other?.unitId === u.id && ['living', 'dining', 'corridor', 'foyer'].includes(x.other.type),
      );
      const where = f.name + ' · ' + u.id + ' · ';
      if (
        required.includes('utility') &&
        !entries.some((x) => x.other?.type === 'utility' && x.other.unitId === u.id)
      )
        return where + 'missing direct utility door';
      if (
        required.includes('enclosed') &&
        (!inside.length || inside.some((x) => x.door.type === 'open_passage'))
      )
        return where + 'kitchen enclosure unverified';
      if (required.includes('open') && !inside.some((x) => x.door.type === 'open_passage'))
        return where + 'open kitchen missing';
      if (
        required.includes('privacy') &&
        rooms.some((r) => r.type === 'bedroom' && links(r.id).some((x) => x.other?.unitId !== u.id))
      )
        return where + 'bedroom opens outside the flat';
    }
  }
}

export function dwellingGraph(f: Floor): Dwelling[] {
  const byId = new Map(f.rooms.map((r) => [r.id, r]));
  return (f.apartmentUnits ?? []).map((u) => {
    const edges: string[] = [],
      entries: string[] = [],
      zones: string[] = [];
    for (const d of f.doors) {
      const [a, b] = d.connectsRooms.map((id) => byId.get(id));
      if (!a || !b || !(d.width > 0)) continue;
      if (a.unitId === u.id && b.unitId === u.id) {
        edges.push([a.type, b.type].sort().join('-'));
        if (a.type === 'kitchen' || b.type === 'kitchen')
          zones.push([a.type, b.type].sort().join('-') + (d.type === 'open_passage' ? '/open' : '/closed'));
      } else if (a.unitId === u.id || b.unitId === u.id) entries.push(a.unitId === u.id ? a.type : b.type);
    }
    return {
      role: 'typical',
      bhk: String(u.unitType),
      entry: entries.sort().join('|') || 'missing',
      adjacency: edges.sort().join('|') || 'missing',
      zoning: zones.sort().join('|') || 'missing',
    };
  });
}
export function residentialGraph(b: Building) {
  const roles = new Map<string, Dwelling[]>();
  for (const f of b.floors) {
    if (!f.apartmentUnits?.length) continue;
    const units = dwellingGraph(f);
    const key = units
      .map((u) => JSON.stringify(u))
      .sort()
      .join(';');
    if (!roles.has(key))
      roles.set(
        key,
        units.map((u) => ({ ...u, role: 'level-' + roles.size })),
      );
  }
  return [...roles.values()].flat();
}
export function qualifyLayouts(units: Dwelling[], history: Dwelling[][], family: string, quality: number) {
  if (!units.length || units.some((u) => u.entry === 'missing' || u.adjacency === 'missing')) return false;
  const roleSize = units.filter((u) => u.role === units[0]!.role).length;
  const id = 'comparison';
  try {
    return (
      selectPlans({
        brief: { id, family, program: units, must: ['validated'] },
        history: history.map((units) => ({ units })),
        count: 1,
        minChanged: Math.min(2, roleSize),
        minQuality: 0.85,
        pool: [
          {
            id: 'candidate',
            family,
            briefId: id,
            units,
            quality: quality / 100,
            validated: true,
            checks: { validated: true },
            metrics: {},
          },
        ],
      }).selected.length === 1
    );
  } catch {
    return false;
  }
}
export function layoutStrategies(c: MultiSheetApartmentConfig) {
  const proposals: Strategy[] = [];
  const auto = c.areaMode === 'auto_built_up';
  const groups = auto
    ? (['standard', 'split', 'living-kitchen', 'combined'] as const)
    : (['standard'] as const);
  const base = c.generationSeed ?? 1;
  const mixed = c.units?.some((u) => u.bhkType === '3BHK') && c.units.some((u) => u.bhkType === '2BHK');
  const frontKitchen =
    auto &&
    mixed &&
    c.buildingShape === 'rectangular' &&
    !readIntent(c.aiPrompt ?? '').some((x) => x.key === 'enclosed' && x.hard);
  const slicing = ['central living', 'corner living', 'front balcony', 'linear tandem', 'mirrored wet core'];
  for (let i = 0; i < 5; i++)
    for (const option of groups) {
      const seed = base + i;
      const arc = c.crescentVersion === 1;
      const topology = slicing[(seed - 1) % slicing.length]!;
      // Preserve the four established arrival layouts while testing the
      // four access patterns. A different core alone never earns a slot.
      const primary = ['standard', 'combined', 'split', 'living-kitchen'][i];
      const fit =
        arc && auto && option === primary
          ? 1 - i / 50
          : frontKitchen && topology === 'front balcony'
            ? 1
            : 0.85 - i / 10;
      proposals.push({
        seed,
        eligible: true,
        fit,
        entry: 'existing',
        unitOrder: c.units?.map((u) => u.bhkType).join('/') || 'default',
        livingDining: option === 'living-kitchen' || option === 'combined' ? 'living-kitchen' : 'original',
        wetStack: 'fixed',
        bedroomAccess: option === 'split' || option === 'combined' ? 'split' : 'original',
        bayAllocation: arc ? 'fan' : topology,
        core: arc ? 'arrival-' + ((seed - 1) % 4) : 'existing',
      });
    }
  return nextStrategies({ proposals, limit: 18 });
}

export function accessDecision(p: Strategy) {
  return { split: p.bedroomAccess === 'split', livingKitchen: p.livingDining === 'living-kitchen' };
}
