import type { ColumnSectionType } from '@ai-floor-planner/core';

export interface ColumnSectionProperties {
  readonly sectionType: ColumnSectionType;
  readonly shapeProfile: 'RECT' | 'SQUARE' | 'CIRCLE' | 'L_SHAPE' | 'SRC_I' | 'CFST';
  readonly effectiveWidthMm: number;
  readonly effectiveDepthMm: number;
  readonly agMm2: number;
  readonly ixxMm4: number;
  readonly iyyMm4: number;
  readonly jMm4: number;
  readonly steelCoreAreaMm2: number;
  readonly axialEnhancementFactor: number;
  readonly flexureCapacityFactor: number;
  readonly ecEffectiveMpa: number;
  readonly wallFlush: boolean;
  readonly label: string;
}

export interface PmCurvePoint {
  readonly pKn: number;
  readonly mKnM: number;
  readonly strainState: string;
}

export interface BiaxialPmEvaluation {
  readonly dcRatio: number;
  readonly puzKn: number;
  readonly pbKn: number;
  readonly mux1KnM: number;
  readonly muy1KnM: number;
  readonly breslerAlphaN: number;
  readonly axialEnhancementFactor: number;
  readonly steelCoreAreaMm2: number;
  readonly pmCurve: readonly PmCurvePoint[];
  readonly demandPoint: { readonly pKn: number; readonly mKnM: number };
}

export const COLUMN_SECTION_CATALOG: ReadonlyArray<{
  readonly id: ColumnSectionType;
  readonly name: string;
  readonly shortName: string;
  readonly tagline: string;
}> = [
  {
    id: 'rectangular_rcc',
    name: 'Rectangular RCC Column',
    shortName: 'Rectangular RCC',
    tagline: 'Standard principal-axis RCC column with seismic closed ties',
  },
  {
    id: 'square_rcc',
    name: 'Square RCC Column',
    shortName: 'Square RCC',
    tagline: 'Symmetric biaxial stiffness column for corner & flat grids',
  },
  {
    id: 'circular_spiral_rcc',
    name: 'Circular Spiral RCC Column',
    shortName: 'Circular Spiral',
    tagline: 'IS 456 Cl. 39.4 helical pitch (+5% capacity), grand stilt piers',
  },
  {
    id: 'l_t_flush_rcc',
    name: 'Wall-Flush L / T Column',
    shortName: 'L / T Flush',
    tagline: '230mm wall-flush asymmetric leg — 0 protrusions into rooms',
  },
  {
    id: 'composite_src',
    name: 'Composite SRC Column',
    shortName: 'SRC Composite',
    tagline: 'Encased structural steel ISHB section in concrete jacket',
  },
  {
    id: 'composite_cfst',
    name: 'Composite CFST Column',
    shortName: 'CFST Tube',
    tagline: 'Concrete-filled high-strength steel tube for 15–40F towers',
  },
];

function rectTorsionJ(w: number, d: number): number {
  const shortS = Math.min(w, d);
  const longS = Math.max(w, d);
  const ratio = shortS / Math.max(1, longS);
  return longS * shortS ** 3 * (1 / 3 - 0.21 * ratio * (1 - ratio ** 4 / 12));
}

export function computeColumnSectionProperties(
  sectionType: ColumnSectionType,
  widthMm: number,
  depthMm: number,
  fckMpa: number,
): ColumnSectionProperties {
  const w = Math.max(230, Math.round(widthMm));
  const d = Math.max(230, Math.round(depthMm));
  const ecRcc = 5000 * Math.sqrt(Math.max(15, fckMpa));

  switch (sectionType) {
    case 'square_rcc': {
      const side = Math.round(Math.max(w, Math.sqrt(w * d)));
      const i = side ** 4 / 12;
      return {
        sectionType,
        shapeProfile: 'SQUARE',
        effectiveWidthMm: side,
        effectiveDepthMm: side,
        agMm2: side * side,
        ixxMm4: i,
        iyyMm4: i,
        jMm4: rectTorsionJ(side, side),
        steelCoreAreaMm2: 0,
        axialEnhancementFactor: 1.0,
        flexureCapacityFactor: 1.0,
        ecEffectiveMpa: ecRcc,
        wallFlush: false,
        label: `Square RCC ${side}×${side} mm`,
      };
    }
    case 'circular_spiral_rcc': {
      const dia = Math.round(Math.max(300, Math.max(w, d * 0.92)));
      const ag = (Math.PI * dia * dia) / 4;
      const i = (Math.PI * dia ** 4) / 64;
      return {
        sectionType,
        shapeProfile: 'CIRCLE',
        effectiveWidthMm: dia,
        effectiveDepthMm: dia,
        agMm2: ag,
        ixxMm4: i,
        iyyMm4: i,
        jMm4: (Math.PI * dia ** 4) / 32,
        steelCoreAreaMm2: 0,
        axialEnhancementFactor: 1.05, // IS 456 Cl. 39.4 helical spiral confinement factor
        flexureCapacityFactor: 1.04,
        ecEffectiveMpa: ecRcc,
        wallFlush: false,
        label: `Ø${dia} mm Helical Spiral RCC`,
      };
    }
    case 'l_t_flush_rcc': {
      const legThick = Math.min(w, 250);
      const flangeLen = Math.max(450, Math.round(d * 1.12));
      const stemLen = Math.max(450, Math.round(d * 0.95));
      const a1 = flangeLen * legThick;
      const a2 = Math.max(0, stemLen - legThick) * legThick;
      const ag = a1 + a2;
      // Compute Steiner centroidal Ixx / Iyy for asymmetric L-leg embedded in 230mm walls
      const xc = (a1 * (flangeLen / 2) + a2 * (legThick / 2)) / ag;
      const yc = (a1 * (legThick / 2) + a2 * (legThick + (stemLen - legThick) / 2)) / ag;
      const ixx =
        (flangeLen * legThick ** 3) / 12 +
        a1 * (legThick / 2 - yc) ** 2 +
        (legThick * Math.max(1, stemLen - legThick) ** 3) / 12 +
        a2 * (legThick + (stemLen - legThick) / 2 - yc) ** 2;
      const iyy =
        (legThick * flangeLen ** 3) / 12 +
        a1 * (flangeLen / 2 - xc) ** 2 +
        (Math.max(1, stemLen - legThick) * legThick ** 3) / 12 +
        a2 * (legThick / 2 - xc) ** 2;
      const j = (flangeLen * legThick ** 3) / 3 + (Math.max(0, stemLen - legThick) * legThick ** 3) / 3;
      return {
        sectionType,
        shapeProfile: 'L_SHAPE',
        effectiveWidthMm: legThick,
        effectiveDepthMm: flangeLen,
        agMm2: ag,
        ixxMm4: ixx,
        iyyMm4: iyy,
        jMm4: j,
        steelCoreAreaMm2: 0,
        axialEnhancementFactor: 0.98,
        flexureCapacityFactor: 1.02,
        ecEffectiveMpa: ecRcc,
        wallFlush: true,
        label: `Wall-Flush L-Leg ${flangeLen}×${stemLen}×${legThick} mm`,
      };
    }
    case 'composite_src': {
      const ag = w * d;
      const steelCoreAreaMm2 = Math.round(ag * 0.048); // Encased ISHB steel I-section ~4.8% Ag
      const es = 200_000;
      const nRatio = es / Math.max(10_000, ecRcc);
      const ecEff = ecRcc * (1 + (steelCoreAreaMm2 / ag) * (nRatio - 1) * 0.65);
      const ixx = ((w * d ** 3) / 12) * 1.28;
      const iyy = ((d * w ** 3) / 12) * 1.24;
      return {
        sectionType,
        shapeProfile: 'SRC_I',
        effectiveWidthMm: w,
        effectiveDepthMm: d,
        agMm2: ag,
        ixxMm4: ixx,
        iyyMm4: iyy,
        jMm4: rectTorsionJ(w, d) * 1.32,
        steelCoreAreaMm2,
        axialEnhancementFactor: 1.18,
        flexureCapacityFactor: 1.34,
        ecEffectiveMpa: ecEff,
        wallFlush: false,
        label: `SRC Composite ${w}×${d} mm (ISHB Core)`,
      };
    }
    case 'composite_cfst': {
      const side = Math.round(Math.max(w, (w + d) * 0.52));
      const tubeT = Math.max(10, Math.round(side * 0.032));
      const inner = Math.max(120, side - 2 * tubeT);
      const steelCoreAreaMm2 = Math.round((Math.PI * (side ** 2 - inner ** 2)) / 4);
      const ag = (Math.PI * side * side) / 4;
      const es = 200_000;
      const nRatio = es / Math.max(10_000, ecRcc);
      const ecEff = ecRcc * (1 + (steelCoreAreaMm2 / ag) * (nRatio - 1) * 0.85);
      const i = ((Math.PI * side ** 4) / 64) * 1.42;
      return {
        sectionType,
        shapeProfile: 'CFST',
        effectiveWidthMm: side,
        effectiveDepthMm: side,
        agMm2: ag,
        ixxMm4: i,
        iyyMm4: i,
        jMm4: i * 2,
        steelCoreAreaMm2,
        axialEnhancementFactor: 1.28, // Triaxial confinement + steel outer tube
        flexureCapacityFactor: 1.48,
        ecEffectiveMpa: ecEff,
        wallFlush: false,
        label: `CFST Tube Ø${side}×${tubeT} mm`,
      };
    }
    case 'rectangular_rcc':
    default:
      return {
        sectionType: 'rectangular_rcc',
        shapeProfile: 'RECT',
        effectiveWidthMm: w,
        effectiveDepthMm: d,
        agMm2: w * d,
        ixxMm4: (w * d ** 3) / 12,
        iyyMm4: (d * w ** 3) / 12,
        jMm4: rectTorsionJ(w, d),
        steelCoreAreaMm2: 0,
        axialEnhancementFactor: 1.0,
        flexureCapacityFactor: 1.0,
        ecEffectiveMpa: ecRcc,
        wallFlush: false,
        label: `Rectangular RCC ${w}×${d} mm`,
      };
  }
}

export function computeBiaxialPMCurveAndRatio(input: {
  readonly sectionType: ColumnSectionType;
  readonly puKn: number;
  readonly muxKnM: number;
  readonly muyKnM: number;
  readonly widthMm: number;
  readonly depthMm: number;
  readonly ascMm2: number;
  readonly fckMpa: number;
  readonly fyMpa: number;
  readonly coverMm: number;
  readonly designCode: string;
}): BiaxialPmEvaluation {
  const props = computeColumnSectionProperties(
    input.sectionType,
    input.widthMm,
    input.depthMm,
    input.fckMpa,
  );
  const b = props.effectiveWidthMm;
  const d = props.effectiveDepthMm;
  const isAci = input.designCode === 'ACI_318';
  const isEc2 = input.designCode === 'EUROCODE_2';
  const concreteAxialFactor = isAci ? 0.553 : isEc2 ? 0.567 : 0.45;
  const steelAxialFactor = isAci ? 0.585 : isEc2 ? 0.87 : 0.75;
  const steelShearMpa = 320; // Structural ISHB / CFST Fy = 350 MPa * 0.91

  const agConcrete = Math.max(1, props.agMm2 - input.ascMm2 - props.steelCoreAreaMm2);
  const puzKn =
    ((concreteAxialFactor * input.fckMpa * agConcrete +
      steelAxialFactor * input.fyMpa * input.ascMm2 +
      0.85 * steelShearMpa * props.steelCoreAreaMm2) *
      props.axialEnhancementFactor) /
    1000;
  const p0Kn = 0.89 * puzKn;

  const leverX = Math.max(80, d - input.coverMm * 2);
  const leverY = Math.max(80, b - input.coverMm * 2);
  const muxPureKnM =
    (((0.87 * input.fyMpa * input.ascMm2 * 0.48 * leverX +
      0.85 * steelShearMpa * props.steelCoreAreaMm2 * 0.36 * d) *
      props.flexureCapacityFactor) /
      1_000_000);
  const muyPureKnM =
    (((0.87 * input.fyMpa * input.ascMm2 * 0.48 * leverY +
      0.85 * steelShearMpa * props.steelCoreAreaMm2 * 0.36 * b) *
      props.flexureCapacityFactor) /
      1_000_000);

  const pbKn = 0.36 * p0Kn;
  const mMaxXKnM =
    muxPureKnM + (0.145 * input.fckMpa * (props.agMm2 / Math.max(200, d)) * d * d * props.flexureCapacityFactor) / 1_000_000;
  const mMaxYKnM =
    muyPureKnM + (0.145 * input.fckMpa * (props.agMm2 / Math.max(200, b)) * b * b * props.flexureCapacityFactor) / 1_000_000;

  const momentCapacityAtP = (p: number, mPure: number, mBal: number) => {
    const pClamped = Math.max(-0.2 * puzKn, Math.min(p0Kn, p));
    if (pClamped >= pbKn) {
      const t = (p0Kn - pClamped) / Math.max(1, p0Kn - pbKn);
      return Math.max(8, mBal * Math.pow(t, 0.85));
    }
    if (pClamped >= 0) {
      const t = pClamped / Math.max(1, pbKn);
      return Math.max(8, mPure + (mBal - mPure) * Math.sin((t * Math.PI) / 2));
    }
    const tensionT = Math.max(0, 1 + pClamped / Math.max(1, 0.25 * puzKn));
    return Math.max(4, mPure * tensionT);
  };

  // IS 456 Cl. 39.6 Bresler's biaxial exponent alpha_n interpolated between 1.0 (Pu/Puz <= 0.2) and 2.0 (Pu/Puz >= 0.8)
  const ratio = Math.max(0.2, Math.min(0.8, Math.abs(input.puKn) / Math.max(1, puzKn)));
  const alphaN = 1.0 + ((ratio - 0.2) / 0.6);

  const minEccXKnM = Math.abs(input.puKn) * Math.max(0.02, 0.05 * (d / 1000));
  const minEccYKnM = Math.abs(input.puKn) * Math.max(0.02, 0.05 * (b / 1000));
  const effMux = Math.max(Math.abs(input.muxKnM), minEccXKnM);
  const effMuy = Math.max(Math.abs(input.muyKnM), minEccYKnM);

  const mux1KnM = momentCapacityAtP(input.puKn, muxPureKnM, mMaxXKnM);
  const muy1KnM = momentCapacityAtP(input.puKn, muyPureKnM, mMaxYKnM);
  const axialDc = Math.abs(input.puKn) / Math.max(1, p0Kn);
  // Radial D/C: scale (Pu, Mux, Muy) by 1/lambda until the point reaches the
  // IS 456 Cl. 39.6 interaction surface. This stays continuous near p0, where
  // the moment capacity tends to zero and a fixed-P Bresler sum diverges.
  const outside = (k: number) => {
    const p = input.puKn * k;
    if (Math.abs(p) >= p0Kn) return true;
    const r = Math.max(0.2, Math.min(0.8, Math.abs(p) / Math.max(1, puzKn)));
    const a = 1.0 + (r - 0.2) / 0.6;
    const cx = momentCapacityAtP(p, muxPureKnM, mMaxXKnM);
    const cy = momentCapacityAtP(p, muyPureKnM, mMaxYKnM);
    return Math.pow((effMux * k) / Math.max(1, cx), a) + Math.pow((effMuy * k) / Math.max(1, cy), a) >= 1;
  };
  let lo = 0, hi = 1;
  while (!outside(hi) && hi < 1e4) { lo = hi; hi *= 2; }
  for (let i = 0; i < 48; i++) { const mid = (lo + hi) / 2; if (outside(mid)) hi = mid; else lo = mid; }
  const dcRatio = Math.max(axialDc, 1 / Math.max(1e-6, hi));

  const majorPure = Math.max(muxPureKnM, muyPureKnM);
  const majorBal = Math.max(mMaxXKnM, mMaxYKnM);
  const curveSteps = [
    { frac: 1.0, label: 'Pure Axial (IS 456 Cl. 39.3)' },
    { frac: 0.92, label: 'Compression Dominated' },
    { frac: 0.80, label: 'Upper Transition' },
    { frac: 0.65, label: 'Compression + Bending' },
    { frac: 0.50, label: 'Near Balanced' },
    { frac: 0.36, label: 'Balanced Failure Point' },
    { frac: 0.24, label: 'Tension-Controlled' },
    { frac: 0.14, label: 'High Moment + Low Axial' },
    { frac: 0.06, label: 'Near Pure Flexure' },
    { frac: 0.0, label: 'Pure Bending (Pu = 0)' },
    { frac: -0.08, label: 'Mild Net Tension' },
  ];
  const pmCurve: PmCurvePoint[] = curveSteps.map((s) => {
    const p = s.frac * p0Kn;
    const m = s.frac === 1.0 ? 0 : momentCapacityAtP(p, majorPure, majorBal);
    return {
      pKn: Math.round(p * 10) / 10,
      mKnM: Math.round(m * 10) / 10,
      strainState: s.label,
    };
  });

  const demandM = Math.hypot(effMux, effMuy);
  return {
    dcRatio: Math.round(dcRatio * 1000) / 1000,
    puzKn: Math.round(puzKn * 10) / 10,
    pbKn: Math.round(pbKn * 10) / 10,
    mux1KnM: Math.round(mux1KnM * 10) / 10,
    muy1KnM: Math.round(muy1KnM * 10) / 10,
    breslerAlphaN: Math.round(alphaN * 100) / 100,
    axialEnhancementFactor: props.axialEnhancementFactor,
    steelCoreAreaMm2: props.steelCoreAreaMm2,
    pmCurve,
    demandPoint: {
      pKn: Math.round(Math.abs(input.puKn) * 10) / 10,
      mKnM: Math.round(demandM * 10) / 10,
    },
  };
}
