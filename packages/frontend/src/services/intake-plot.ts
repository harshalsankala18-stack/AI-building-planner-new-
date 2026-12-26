import { computeParcelBuildableRegions } from '@ai-floor-planner/geometry-engine';
import { validateAndNormalizeParcel, type CanonicalParcelInput, setbackEnvelope } from '@ai-floor-planner/core';
import type { ProjectSetupWizardData } from '../components/argon/ProjectSetupWizard';

type SiteInput = Pick<
  ProjectSetupWizardData,
  | 'plotWidthM'
  | 'plotDepthM'
  | 'frontSetbackM'
  | 'rearSetbackM'
  | 'sideSetbackM'
  | 'leftSetbackM'
  | 'rightSetbackM'
  | 'customAreaConfig'
  | 'areaMode'
>;

export const lengthMm = (value: number, unit: 'm' | 'ft') =>
  Math.round(value * (unit === 'ft' ? 304.8 : 1000));

export function resolveIntakePlot(site: SiteInput & {parcel?: CanonicalParcelInput}) {
  const plotWidthMm = lengthMm(site.plotWidthM, 'm');
  const plotDepthMm = lengthMm(site.plotDepthM, 'm');
  const overrides =
    site.areaMode === 'custom_rera'
      ? site.customAreaConfig?.setbacksMm
      : undefined;
  const setbacksMm = {
    front: overrides?.front ?? lengthMm(site.frontSetbackM, 'm'),
    rear: overrides?.rear ?? lengthMm(site.rearSetbackM, 'm'),
    left:
      overrides?.left ?? lengthMm(site.leftSetbackM ?? site.sideSetbackM, 'm'),
    right:
      overrides?.right ??
      lengthMm(site.rightSetbackM ?? site.sideSetbackM, 'm'),
  };
  const envelope = setbackEnvelope(plotWidthMm, plotDepthMm, setbacksMm);
  const parcel = site.parcel ? validateAndNormalizeParcel(site.parcel).parcel : undefined;
  const inset = parcel ? computeParcelBuildableRegions(parcel) : undefined;
  const grossM2 = site.parcel ? parcel?.outerAreaM2 ?? 0 : plotWidthMm * plotDepthMm / 1e6;
  const netM2 = parcel?.netParcelAreaM2 ?? grossM2;
  const buildableM2 = site.parcel ? inset?.totalBuildableAreaM2 ?? 0 :
    Math.max(0,envelope.w)*Math.max(0,envelope.h)/1e6;
  return { plotWidthMm, plotDepthMm, setbacksMm, envelope, parcel, inset, grossM2, netM2, buildableM2 };
}
