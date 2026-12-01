import type { StructuralEvaluationResult } from '@ai-floor-planner/structural-engine';
import { listResultToCSV, type ListResult } from '@ifc-lite/lists';
import type {
  BimCurrencyCode,
  BimElementMeta,
  Boq5dDisciplineSubtotal,
  Boq5dLineItem,
  Boq5dSummary,
  MepSystem3DModel,
} from './types.js';

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

const INR_TO_USD = 0.012;

function rateInCurrency(inrRate: number, currency: BimCurrencyCode): number {
  return currency === 'USD' ? r2(inrRate * INR_TO_USD) : Math.round(inrRate);
}

/**
 * Generates unified 6-discipline 5D Quantity & Cost BOQ (Architecture, Structure, Plumbing,
 * Electrical, HVAC, Fire) and formats the schedule CSV via `@ifc-lite/lists`.
 */
export function build5dBoqSummary(
  elements: readonly BimElementMeta[],
  structural: StructuralEvaluationResult,
  mep: MepSystem3DModel,
  currency: BimCurrencyCode = 'INR',
): Boq5dSummary {
  const items: Boq5dLineItem[] = [];

  const archWalls = elements.filter(e => e.ifcClass === 'IfcWall' && e.discipline === 'ARCH');
  const archDoors = elements.filter(e => e.ifcClass === 'IfcDoor');
  const archWindows = elements.filter(e => e.ifcClass === 'IfcWindow');

  const masonryWallM2 = r2(
    Math.max(
      45,
      archWalls.reduce((acc, w) => acc + Math.max(1.5, w.lengthM * 3.0), 0),
    ),
  );
  const flooringAreaM2 = r2(
    Math.max(
      60,
      structural.slabs.reduce((acc, s) => acc + (s.areaM2 || ((s.xMaxMm - s.xMinMm) * (s.yMaxMm - s.yMinMm)) / 1_000_000), 0) ||
        structural.concreteM3 * 4.5,
    ),
  );
  const doorCount = Math.max(4, archDoors.length);
  const windowM2 = r2(Math.max(12, archWindows.length * 2.25));

  // 1. Architecture
  const pushItem = (
    itemCode: string,
    discipline: Boq5dLineItem['discipline'],
    ifcClass: string,
    description: string,
    storyScope: string,
    quantity: number,
    unit: string,
    inrUnitRate: number,
  ) => {
    const unitRate = rateInCurrency(inrUnitRate, currency);
    const totalCost = r2(quantity * unitRate);
    items.push({
      itemCode,
      discipline,
      ifcClass,
      description,
      storyScope,
      quantity: r2(quantity),
      unit,
      unitRate,
      totalCost,
      currency,
    });
  };

  pushItem('ARC-01', 'Architecture', 'IfcWall', 'AAC / Clay Brick Masonry Partitions + 12mm Cement Plaster', 'All Stories', masonryWallM2, 'm2', 1650);
  pushItem('ARC-02', 'Architecture', 'IfcSlab', 'Vitrified Tile / Anti-Skid Flooring & Waterproof Screed', 'All Stories', flooringAreaM2, 'm2', 1850);
  pushItem('ARC-03', 'Architecture', 'IfcDoor', 'Flush & Main Teak Timber Doorsets with Hardware', 'All Stories', doorCount, 'Nos', 24500);
  pushItem('ARC-04', 'Architecture', 'IfcWindow', 'UPVC Double-Glazed Sliding / Casement Windows', 'All Stories', windowM2, 'm2', 6800);

  // 2. Structure (Synced directly from Stage P / structural-engine outputs)
  const concGradeRate = structural.fckMpa >= 35 ? 8200 : structural.fckMpa >= 30 ? 7400 : 6800;
  const shutterAreaM2 = r2(structural.concreteM3 * 6.4);
  pushItem('STR-01', 'Structure', 'IfcBeam/IfcColumn/IfcSlab', `Design-Mix Reinforced Concrete (${structural.concreteGrade}, Density ${structural.concreteDensityKnM3} kN/m3)`, 'Sub & Superstructure', structural.concreteM3, 'm3', concGradeRate);
  pushItem('STR-02', 'Structure', 'IfcReinforcingBar', `Fe500D TMT Reinforcement Steel BBS (${structural.bbs.totalSteelKg.toLocaleString()} kg)`, 'All Structural', structural.steelMt, 'MT', 76500);
  pushItem('STR-03', 'Structure', 'IfcWall/IfcFooting', 'Steel Plate & Plywood Formwork / Shuttering', 'All Structural', shutterAreaM2, 'm2', 620);

  // 3. Plumbing
  const cwsLenM = r2(mep.segments.filter(s => s.discipline === 'PLUMBING' && s.kind.startsWith('CWS')).reduce((a, s) => a + Math.hypot(s.endMm[0] - s.startMm[0], s.endMm[1] - s.startMm[1], s.endMm[2] - s.startMm[2]) / 1000, 0));
  const swrLenM = r2(mep.segments.filter(s => s.discipline === 'PLUMBING' && !s.kind.startsWith('CWS')).reduce((a, s) => a + Math.hypot(s.endMm[0] - s.startMm[0], s.endMm[1] - s.startMm[1], s.endMm[2] - s.startMm[2]) / 1000, 0));
  const storageLiters = mep.schedules.plumbing.ugwtCapacityLiters + mep.schedules.plumbing.ohtCapacityLiters;
  pushItem('PLM-01', 'Plumbing', 'IfcPipeSegment', 'CPVC PN20 / GI Cold & Hot Water Supply Risers & Branches', 'All Stories', Math.max(25, cwsLenM), 'm', 680);
  pushItem('PLM-02', 'Plumbing', 'IfcPipeSegment', 'uPVC SWR Class-B 75/110mm Soil, Waste & Storm Piping', 'All Stories', Math.max(30, swrLenM), 'm', 920);
  pushItem('PLM-03', 'Plumbing', 'IfcTank/IfcPump', `UGWT + Terrace OHT Storage (${storageLiters.toLocaleString()} L) & Hydro Booster Pump (${mep.schedules.plumbing.boosterPumpHp} HP)`, 'Basement & Terrace', Math.max(1, Math.round(storageLiters / 1000)), 'kL Eq.', 18500);

  // 4. Electrical
  const elecLenM = r2(mep.segments.filter(s => s.discipline === 'ELECTRICAL').reduce((a, s) => a + Math.hypot(s.endMm[0] - s.startMm[0], s.endMm[1] - s.startMm[1], s.endMm[2] - s.startMm[2]) / 1000, 0));
  const dbNodes = Math.max(1, mep.equipment.filter(e => e.kind === 'FLAT_DB').length);
  pushItem('ELC-01', 'Electrical', 'IfcCableCarrierSegment', `${mep.schedules.electrical.risingMainBusbarRatingA}A Rising Main & FRLS Copper Conduits`, 'All Stories', Math.max(40, elecLenM), 'm', 1450);
  pushItem('ELC-02', 'Electrical', 'IfcElectricDistributionBoard', `Unit MCB/RCCB Distribution Boards & LT Main Switchgear (${mep.schedules.electrical.diversifiedMaxDemandKw} kW MD)`, 'All Stories', dbNodes, 'Boards', 28000);
  pushItem('ELC-03', 'Electrical', 'IfcElectricDistributionBoard', `Dry-Type Substation ${mep.schedules.electrical.recommendedTransformerKva} kVA + AMF DG Set ${mep.schedules.electrical.recommendedDgSetKva} kVA`, 'Stilt / Utility Yard', 1, 'Set', 950000);

  // 5. HVAC
  const hvacLenM = r2(mep.segments.filter(s => s.discipline === 'HVAC').reduce((a, s) => a + Math.hypot(s.endMm[0] - s.startMm[0], s.endMm[1] - s.startMm[1], s.endMm[2] - s.startMm[2]) / 1000, 0));
  pushItem('HVC-01', 'HVAC', 'IfcUnitaryEquipment', `Inverter VRF / Split Cooling Plant (${mep.schedules.hvac.totalCoolingLoadTr} TR Total Cooling)`, 'Conditioned Zones', mep.schedules.hvac.totalCoolingLoadTr, 'TR', 46000);
  pushItem('HVC-02', 'HVAC', 'IfcDuctSegment', 'Insulated Copper Refrigerant Lines, Fresh Air & Toilet Exhaust Ducts', 'All Stories', Math.max(30, hvacLenM), 'm', 1950);

  // 6. Fire Fighting
  const fireLenM = r2(mep.segments.filter(s => s.discipline === 'FIRE').reduce((a, s) => a + Math.hypot(s.endMm[0] - s.startMm[0], s.endMm[1] - s.startMm[1], s.endMm[2] - s.startMm[2]) / 1000, 0));
  pushItem('FIR-01', 'Fire', 'IfcPipeSegment', '150mm MS Class-C Wet Riser & 32-65mm Fire Sprinkler Mains', 'Core & Ceilings', Math.max(25, fireLenM), 'm', 2400);
  pushItem('FIR-02', 'Fire', 'IfcFireSuppressionTerminal', `Fire Hydrant Cabinets (${mep.schedules.fire.hydrantValveCount}), Sprinkler Heads (${mep.schedules.fire.sprinklerHeadCount}) & ${mep.schedules.fire.firePumpFlowLpm} LPM Skid`, 'Building-wide', Math.max(1, mep.schedules.fire.hydrantValveCount), 'Zones', 165000);

  const totalProjectCost = r2(items.reduce((acc, it) => acc + it.totalCost, 0));
  const disciplines: Boq5dLineItem['discipline'][] = ['Architecture', 'Structure', 'Plumbing', 'Electrical', 'HVAC', 'Fire'];
  const subtotals: Boq5dDisciplineSubtotal[] = disciplines.map(disc => {
    const subItems = items.filter(i => i.discipline === disc);
    const total = r2(subItems.reduce((a, i) => a + i.totalCost, 0));
    return {
      discipline: disc,
      itemCount: subItems.length,
      totalCost: total,
      sharePct: totalProjectCost > 0 ? r2((total / totalProjectCost) * 100) : 0,
    };
  });

  // Generate clean RFC-4180 CSV via `@ifc-lite/lists` `listResultToCSV`
  const listResult: ListResult = {
    columns: [
      { id: 'itemCode', source: 'attribute', propertyName: 'Tag', label: 'Item Code' },
      { id: 'discipline', source: 'attribute', propertyName: 'Discipline', label: 'Discipline' },
      { id: 'ifcClass', source: 'attribute', propertyName: 'Class', label: 'IFC Class' },
      { id: 'description', source: 'attribute', propertyName: 'Description', label: 'Description' },
      { id: 'storyScope', source: 'spatial', propertyName: 'Storey', label: 'Story Scope' },
      { id: 'quantity', source: 'quantity', propertyName: 'Quantity', label: 'Quantity' },
      { id: 'unit', source: 'attribute', propertyName: 'Unit', label: 'Unit' },
      { id: 'unitRate', source: 'quantity', propertyName: 'UnitRate', label: `Unit Rate (${currency})` },
      { id: 'totalCost', source: 'quantity', propertyName: 'TotalCost', label: `Total Cost (${currency})` },
    ],
    rows: items.map((it, idx) => ({
      entityId: idx + 1,
      modelId: 'federated-bim',
      values: [
        it.itemCode,
        it.discipline,
        it.ifcClass,
        it.description,
        it.storyScope,
        it.quantity,
        it.unit,
        it.unitRate,
        it.totalCost,
      ],
    })),
    totalCount: items.length,
    executionTime: 1,
  };

  const csvContent = listResultToCSV(listResult);

  return {
    currency,
    totalProjectCost,
    builtUpAreaSqM: flooringAreaM2,
    costPerSqM: flooringAreaM2 > 0 ? r2(totalProjectCost / flooringAreaM2) : 0,
    subtotals,
    items,
    csvContent,
  };
}
