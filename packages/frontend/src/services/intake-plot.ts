import { setbackEnvelope } from '@ai-floor-planner/core';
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

export function resolveIntakePlot(site: SiteInput) {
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
  return { plotWidthMm, plotDepthMm, setbacksMm, envelope };
}
