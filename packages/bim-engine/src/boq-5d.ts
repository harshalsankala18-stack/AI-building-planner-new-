import {
  DEFAULT_INSTALLED_RATE_EFFECTIVE_DATE,
  DEFAULT_INSTALLED_RATE_LOCALITY,
  DEFAULT_LABOUR_RATES_INR,
  type StructuralEvaluationResult,
} from '@ai-floor-planner/structural-engine';
import { listResultToCSV, type ListResult } from '@ifc-lite/lists';
import type {
  BimCurrencyCode,
  BimElementMeta,
  Boq5dDisciplineSubtotal,
  Boq5dLineItem,
  Boq5dRateInput,
  Boq5dSummary,
  BwicConfiningStirrupEntry,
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
 * Generates unified 6-discipline 5D Quantity & Cost BOQ (Architecture, Structure + BWIC Stirrups,
 * Plumbing, Electrical, HVAC, Fire) with separated Material Supply vs Labour Installation costs,
 * explicit schedule provenance, and strict missing-rate completeness flagging.
 */
export function build5dBoqSummary(
  elements: readonly BimElementMeta[],
  structural: StructuralEvaluationResult,
  mep: MepSystem3DModel,
  currency: BimCurrencyCode = 'INR',
  options?: {
    readonly revisionId?: string;
    readonly architectureGeometryHash?: string;
    readonly bwicConfiningStirrups?: readonly BwicConfiningStirrupEntry[];
    readonly boqRateInput?: Boq5dRateInput;
    readonly preliminaryOnlyReason?: string;
  },
): Boq5dSummary {
  const items: Boq5dLineItem[] = [];
  const rateInput = options?.boqRateInput;
  const locality = rateInput?.locality?.trim() || DEFAULT_INSTALLED_RATE_LOCALITY;
  const effectiveDate = rateInput?.effectiveDate?.trim() || DEFAULT_INSTALLED_RATE_EFFECTIVE_DATE;
  const rateSource = rateInput?.source?.trim() || 'CPWD DSR 2023 / Maharashtra PWD SSR (Non-Overlapping Material Supply + Labour Installation)';
  const missingRateFields: string[] = [];
  let usedCustomRate = false;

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

  const pushItem = (
    itemCode: string,
    discipline: Boq5dLineItem['discipline'],
    ifcClass: string,
    description: string,
    storyScope: string,
    quantity: number,
    unit: string,
    defaultMaterialInr: number,
    defaultLabourInr: number,
  ) => {
    const override = rateInput?.itemRatesInr?.[itemCode];
    let resolvedMatInr = defaultMaterialInr;
    let resolvedLabInr = defaultLabourInr;

    if (override) {
      if (override.materialRateInr === null || (override.materialRateInr !== undefined && (!Number.isFinite(override.materialRateInr) || override.materialRateInr <= 0))) {
        if (rateInput?.strictRates) {
          resolvedMatInr = 0;
          missingRateFields.push(`${itemCode}.materialRateInr (${unit})`);
        }
      } else if (typeof override.materialRateInr === 'number') {
        resolvedMatInr = override.materialRateInr;
        usedCustomRate = true;
      }

      if (override.labourRateInr === null || (override.labourRateInr !== undefined && (!Number.isFinite(override.labourRateInr) || override.labourRateInr <= 0))) {
        if (rateInput?.strictRates) {
          resolvedLabInr = 0;
          missingRateFields.push(`${itemCode}.labourRateInr (${unit})`);
        }
      } else if (typeof override.labourRateInr === 'number') {
        resolvedLabInr = override.labourRateInr;
        usedCustomRate = true;
      }
    }

    const materialRate = rateInCurrency(resolvedMatInr, currency);
    const labourRate = rateInCurrency(resolvedLabInr, currency);
    const unitRate = r2(materialRate + labourRate);
    const materialCost = r2(quantity * materialRate);
    const labourCost = r2(quantity * labourRate);
    const totalCost = r2(materialCost + labourCost);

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
      materialRate,
      labourRate,
      materialCost,
      labourCost,
      rateBasis: 'Material Supply + Installation Labour (No Overlap)',
      currency,
    });
  };

  // 1. Architecture (Material Supply vs Site Installation/Plaster/Fixing Labour)
  pushItem('ARC-01', 'Architecture', 'IfcWall', 'AAC / Clay Brick Masonry Partitions + 12mm Cement Plaster', 'All Stories', masonryWallM2, 'm2', 1120, 530);
  pushItem('ARC-02', 'Architecture', 'IfcSlab', 'Vitrified Tile / Anti-Skid Flooring & Waterproof Screed', 'All Stories', flooringAreaM2, 'm2', 1290, 560);
  pushItem('ARC-03', 'Architecture', 'IfcDoor', 'Flush & Main Teak Timber Doorsets with Hardware', 'All Stories', doorCount, 'Nos', 19800, 4700);
  pushItem('ARC-04', 'Architecture', 'IfcWindow', 'UPVC Double-Glazed Sliding / Casement Windows', 'All Stories', windowM2, 'm2', 5600, 1200);

  // 2. Structure (Synced directly from structural-engine outputs + Phase C labour basis + BWIC confining stirrups)
  const concSupplyInr = structural.fckMpa >= 35 ? 7050 : structural.fckMpa >= 30 ? 6350 : 5750;
  const rebarSupplyInr = 68000;
  const shutterMaterialInr = 420;
  const shutterAreaM2 = r2(structural.concreteM3 * 6.4);
  pushItem(
    'STR-01',
    'Structure',
    'IfcBeam/IfcColumn/IfcSlab',
    `Design-Mix Reinforced Concrete (${structural.concreteGrade}, Density ${structural.concreteDensityKnM3} kN/m3)`,
    'Sub & Superstructure',
    structural.concreteM3,
    'm3',
    concSupplyInr,
    DEFAULT_LABOUR_RATES_INR.concretePlacementLabourPerM3,
  );
  pushItem(
    'STR-02',
    'Structure',
    'IfcReinforcingBar',
    `Fe500D TMT Reinforcement Steel BBS (${structural.bbs.totalSteelKg.toLocaleString()} kg)`,
    'All Structural',
    structural.steelMt,
    'MT',
    rebarSupplyInr,
    DEFAULT_LABOUR_RATES_INR.rebarFixingLabourPerMt,
  );
  pushItem(
    'STR-03',
    'Structure',
    'IfcWall/IfcFooting',
    'Steel Plate & Plywood Formwork / Shuttering',
    'All Structural',
    shutterAreaM2,
    'm2',
    shutterMaterialInr,
    DEFAULT_LABOUR_RATES_INR.shutteringLabourPerM2,
  );

  const bwicStirrups = options?.bwicConfiningStirrups ?? [];
  const extraBwicKg = r2(bwicStirrups.reduce((s, e) => s + e.totalWeightKg, 0));
  if (extraBwicKg > 0) {
    pushItem(
      'STR-04',
      'Structure',
      'IfcReinforcingBar',
      `BWIC Beam Opening Confining Stirrups (IS 456 Cl. 40.4, fy <= 415 MPa, ${bwicStirrups.length} Sleeve Zones)`,
      'Sleeved Beams',
      r2(extraBwicKg / 1000),
      'MT',
      69000,
      DEFAULT_LABOUR_RATES_INR.rebarFixingLabourPerMt,
    );
  }

  // 3. Plumbing
  const cwsLenM = r2(mep.segments.filter(s => s.discipline === 'PLUMBING' && s.kind.startsWith('CWS')).reduce((a, s) => a + Math.hypot(s.endMm[0] - s.startMm[0], s.endMm[1] - s.startMm[1], s.endMm[2] - s.startMm[2]) / 1000, 0));
  const swrLenM = r2(mep.segments.filter(s => s.discipline === 'PLUMBING' && !s.kind.startsWith('CWS')).reduce((a, s) => a + Math.hypot(s.endMm[0] - s.startMm[0], s.endMm[1] - s.startMm[1], s.endMm[2] - s.startMm[2]) / 1000, 0));
  const storageLiters = mep.schedules.plumbing.ugwtCapacityLiters + mep.schedules.plumbing.ohtCapacityLiters;
  pushItem('PLM-01', 'Plumbing', 'IfcPipeSegment', 'CPVC PN20 / GI Cold & Hot Water Supply Risers & Branches', 'All Stories', Math.max(25, cwsLenM), 'm', 460, 220);
  pushItem('PLM-02', 'Plumbing', 'IfcPipeSegment', 'uPVC SWR Class-B 75/110mm Gravity Soil, Waste & Storm Piping', 'All Stories', Math.max(30, swrLenM), 'm', 640, 280);
  pushItem('PLM-03', 'Plumbing', 'IfcTank/IfcPump', `UGWT + Terrace OHT Storage (${storageLiters.toLocaleString()} L) & Hydro Booster Pump (${mep.schedules.plumbing.boosterPumpHp} HP)`, 'Base & Terrace', Math.max(1, Math.round(storageLiters / 1000)), 'kL Eq.', 14200, 4300);

  // 4. Electrical (HV + Segregated ELV)
  const elecLenM = r2(mep.segments.filter(s => s.discipline === 'ELECTRICAL').reduce((a, s) => a + Math.hypot(s.endMm[0] - s.startMm[0], s.endMm[1] - s.startMm[1], s.endMm[2] - s.startMm[2]) / 1000, 0));
  const dbNodes = Math.max(1, mep.equipment.filter(e => e.kind === 'FLAT_DB').length);
  pushItem('ELC-01', 'Electrical', 'IfcCableCarrierSegment', `${mep.schedules.electrical.risingMainBusbarRatingA}A Rising Main, HV Cable Trays & Segregated ELV Conduits`, 'All Stories', Math.max(40, elecLenM), 'm', 1020, 430);
  pushItem('ELC-02', 'Electrical', 'IfcElectricDistributionBoard', `Unit MCB/RCCB Distribution Boards & LT Main Switchgear (${mep.schedules.electrical.diversifiedMaxDemandKw} kW MD)`, 'All Stories', dbNodes, 'Boards', 22500, 5500);
  pushItem('ELC-03', 'Electrical', 'IfcElectricDistributionBoard', `Dry-Type Substation ${mep.schedules.electrical.recommendedTransformerKva} kVA + AMF DG Set ${mep.schedules.electrical.recommendedDgSetKva} kVA`, 'Utility Zone', 1, 'Set', 785000, 165000);

  // 5. HVAC
  const hvacLenM = r2(mep.segments.filter(s => s.discipline === 'HVAC').reduce((a, s) => a + Math.hypot(s.endMm[0] - s.startMm[0], s.endMm[1] - s.startMm[1], s.endMm[2] - s.startMm[2]) / 1000, 0));
  pushItem('HVC-01', 'HVAC', 'IfcUnitaryEquipment', `Inverter VRF / Split Cooling Plant (${mep.schedules.hvac.totalCoolingLoadTr} TR Total Cooling)`, 'Conditioned Zones', mep.schedules.hvac.totalCoolingLoadTr, 'TR', 37500, 8500);
  pushItem('HVC-02', 'HVAC', 'IfcDuctSegment', 'Insulated Copper Refrigerant Lines, Fresh Air & Toilet Exhaust Ducts', 'All Stories', Math.max(30, hvacLenM), 'm', 1420, 530);

  // 6. Fire Fighting
  const fireLenM = r2(mep.segments.filter(s => s.discipline === 'FIRE').reduce((a, s) => a + Math.hypot(s.endMm[0] - s.startMm[0], s.endMm[1] - s.startMm[1], s.endMm[2] - s.startMm[2]) / 1000, 0));
  pushItem('FIR-01', 'Fire', 'IfcPipeSegment', `150mm MS Class-C Wet Riser & Sprinkler Mains (${mep.schedules.fire.codeRegime})`, 'Core & Ceilings', Math.max(25, fireLenM), 'm', 1750, 650);
  pushItem('FIR-02', 'Fire', 'IfcFireSuppressionTerminal', `Fire Hydrant Cabinets (${mep.schedules.fire.hydrantValveCount}), Sprinkler Heads (${mep.schedules.fire.sprinklerHeadCount}) & ${mep.schedules.fire.firePumpFlowLpm} LPM Skid`, 'Building-wide', Math.max(1, mep.schedules.fire.hydrantValveCount), 'Zones', 132000, 33000);

  // Compute exact 34-digit decimal sum (zero floating-point drift) matching IfcCostItem graph
  const sumScaledCents = items.reduce((acc, it) => acc + BigInt(Math.round(it.quantity * 100)) * BigInt(Math.round(it.unitRate * 100)), 0n);
  const wholePart = sumScaledCents / 10000n;
  const fracPart = (sumScaledCents % 10000n).toString().padStart(4, '0').replace(/0+$/, '');
  const exactTotalCostDecimal34 = fracPart.length > 0 ? `${wholePart}.${fracPart}` : `${wholePart}`;
  const totalProjectCost = Number(wholePart) + Number(`0.${fracPart || '0'}`);
  const totalMaterialCost = r2(items.reduce((a, i) => a + (i.materialCost ?? 0), 0));
  const totalLabourCost = r2(items.reduce((a, i) => a + (i.labourCost ?? 0), 0));
  const materialSharePct = totalProjectCost > 0 ? r2((totalMaterialCost / totalProjectCost) * 100) : 0;
  const labourSharePct = totalProjectCost > 0 ? r2(100 - materialSharePct) : 0;

  const disciplines: Boq5dLineItem['discipline'][] = ['Architecture', 'Structure', 'Plumbing', 'Electrical', 'HVAC', 'Fire'];
  const subtotals: Boq5dDisciplineSubtotal[] = disciplines.map(disc => {
    const subItems = items.filter(i => i.discipline === disc);
    const total = r2(subItems.reduce((a, i) => a + i.totalCost, 0));
    const matSub = r2(subItems.reduce((a, i) => a + (i.materialCost ?? 0), 0));
    const labSub = r2(subItems.reduce((a, i) => a + (i.labourCost ?? 0), 0));
    return {
      discipline: disc,
      itemCount: subItems.length,
      totalCost: total,
      materialCost: matSub,
      labourCost: labSub,
      sharePct: totalProjectCost > 0 ? r2((total / totalProjectCost) * 100) : 0,
    };
  });

  const rateCompletenessStatus: Boq5dSummary['rateCompletenessStatus'] =
    missingRateFields.length > 0
      ? 'INCOMPLETE_MISSING_RATES'
      : usedCustomRate
        ? 'CUSTOM_COMPLETE'
        : 'REFERENCE_SCHEDULE';

  const preliminaryOnlyReason =
    options?.preliminaryOnlyReason ??
    (structural.overallStatus === 'FAIL'
      ? `Preliminary estimate only: structural evaluation is ${structural.overallStatus} (resolve engineering checks before tender/savings comparison).`
      : rateCompletenessStatus === 'INCOMPLETE_MISSING_RATES'
        ? `Preliminary estimate only: incomplete rates (${missingRateFields.join(', ')}).`
        : undefined);

  const listResult: ListResult = {
    columns: [
      { id: 'itemCode', source: 'attribute', propertyName: 'Tag', label: 'Item Code' },
      { id: 'discipline', source: 'attribute', propertyName: 'Discipline', label: 'Discipline' },
      { id: 'ifcClass', source: 'attribute', propertyName: 'Class', label: 'IFC Class' },
      { id: 'description', source: 'attribute', propertyName: 'Description', label: 'Description' },
      { id: 'storyScope', source: 'spatial', propertyName: 'Storey', label: 'Story Scope' },
      { id: 'quantity', source: 'quantity', propertyName: 'Quantity', label: 'Quantity' },
      { id: 'unit', source: 'attribute', propertyName: 'Unit', label: 'Unit' },
      { id: 'materialRate', source: 'quantity', propertyName: 'MaterialRate', label: `Material Rate (${currency})` },
      { id: 'labourRate', source: 'quantity', propertyName: 'LabourRate', label: `Labour Rate (${currency})` },
      { id: 'unitRate', source: 'quantity', propertyName: 'UnitRate', label: `Unit Rate (${currency})` },
      { id: 'materialCost', source: 'quantity', propertyName: 'MaterialCost', label: `Material Cost (${currency})` },
      { id: 'labourCost', source: 'quantity', propertyName: 'LabourCost', label: `Labour Cost (${currency})` },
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
        it.materialRate ?? it.unitRate,
        it.labourRate ?? 0,
        it.unitRate,
        it.materialCost ?? it.totalCost,
        it.labourCost ?? 0,
        it.totalCost,
      ],
    })),
    totalCount: items.length,
    executionTime: 1,
  };

  const baseCsv = listResultToCSV(listResult);
  const provFooter =
    options?.revisionId || options?.architectureGeometryHash
      ? `\n# RevisionId=${options.revisionId ?? ''}, ArchitectureGeometryHash=${options.architectureGeometryHash ?? ''}, Currency=${currency}, CodeRegime=${mep.schedules.fire.codeRegime}, Locality=${locality}, EffectiveDate=${effectiveDate}, RateCompleteness=${rateCompletenessStatus}, ConcreteGrade=${structural.concreteGrade}\n`
      : '';

  return {
    revisionId: options?.revisionId,
    architectureGeometryHash: options?.architectureGeometryHash,
    currency,
    totalProjectCost,
    totalMaterialCost,
    totalLabourCost,
    materialSharePct,
    labourSharePct,
    structuralConcreteGrade: structural.concreteGrade,
    rateLocality: locality,
    rateEffectiveDate: effectiveDate,
    rateSource,
    assumptions: 'Material supply and site installation labour priced separately per IS 1200 / CPWD DSR measurement conventions with zero composite overlap.',
    rateCompletenessStatus,
    ...(missingRateFields.length > 0 ? { missingRateFields } : {}),
    ...(preliminaryOnlyReason ? { preliminaryOnlyReason } : {}),
    builtUpAreaSqM: flooringAreaM2,
    costPerSqM: flooringAreaM2 > 0 ? r2(totalProjectCost / flooringAreaM2) : 0,
    exactTotalCostDecimal34,
    subtotals,
    items,
    csvContent: baseCsv + provFooter,
  };
}
