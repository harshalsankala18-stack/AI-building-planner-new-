import { computeModelStats, openModel } from '@ifc-lite/sdk/headless';

/** Sum decimal strings with arbitrary integer/fractional precision cleanly without IEEE-754 drift. */
function addDecimalStrings(values: readonly string[]): string {
  const normalized = values
    .map(v => v.trim())
    .filter(v => /^-?\d+(?:\.\d+)?$/.test(v));
  if (normalized.length === 0) return '0';
  const maxFrac = normalized.reduce((m, v) => {
    const dot = v.indexOf('.');
    return dot >= 0 ? Math.max(m, v.length - dot - 1) : m;
  }, 0);
  let sum = 0n;
  for (const v of normalized) {
    const neg = v.startsWith('-');
    const unsigned = neg ? v.slice(1) : v;
    const [intPart = '0', fracPart = ''] = unsigned.split('.');
    const scaled = BigInt(`${intPart}${fracPart.padEnd(maxFrac, '0')}`);
    sum += neg ? -scaled : scaled;
  }
  if (maxFrac === 0) return sum.toString();
  const sign = sum < 0n ? '-' : '';
  const absStr = (sum < 0n ? -sum : sum).toString().padStart(maxFrac + 1, '0');
  const head = absStr.slice(0, absStr.length - maxFrac);
  const tail = absStr.slice(absStr.length - maxFrac).replace(/0+$/, '');
  return tail.length > 0 ? `${sign}${head}.${tail}` : `${sign}${head}`;
}

export async function verifyIfcWithIfcLite(
  ifcStepContent: string,
  fallbackStoreyCount: number,
  fallbackClassCounts: Record<string, number>,
): Promise<{
  verified: boolean;
  completeness: 'complete' | 'partial' | 'failed';
  schema: string;
  entityCount: number;
  storeyCount: number;
  classCounts: Record<string, number>;
  georeference?: {
    hasGeoreference: boolean;
    crsName?: string;
    eastings?: number;
    northings?: number;
    orthogonalHeight?: number;
  };
  exactCostDecimal34?: string;
  exactCostCurrency?: string;
  diagnostics: string[];
}> {
  let session: Awaited<ReturnType<typeof openModel>> | null = null;
  try {
    const bytes = new TextEncoder().encode(ifcStepContent);
    session = await openModel(bytes, { modelId: 'federated-verify', modelName: 'Federated BIM' });
    const stats = computeModelStats(session.bim, session.store, session.report.scannedRecords);
    const diag: string[] = [];
    if (session.report.malformedRecordDetected) diag.push('Malformed STEP record detected');
    if ((session.report.oversizedIdCount ?? 0) > 0) diag.push(`Oversized ID count: ${session.report.oversizedIdCount}`);

    let georeference:
      | {
          hasGeoreference: boolean;
          crsName?: string;
          eastings?: number;
          northings?: number;
          orthogonalHeight?: number;
        }
      | undefined;
    try {
      const geo = session.bim.georef.get();
      georeference = {
        hasGeoreference: Boolean(geo.hasGeoreference),
        crsName: geo.ProjectedCRS?.Name,
        eastings: geo.MapConversion?.Eastings,
        northings: geo.MapConversion?.Northings,
        orthogonalHeight: geo.MapConversion?.OrthogonalHeight,
      };
    } catch {
      // Optional georef inspection fallback
    }

    let exactCostDecimal34: string | undefined;
    let exactCostCurrency: string | undefined;
    try {
      const costData = session.bim.cost.data();
      if (costData.HasCostData && costData.CostItems.length > 0) {
        const amounts: string[] = [];
        for (const item of costData.CostItems) {
          const ev = session.bim.cost.evaluateItem(item.ref, { Precision: 34 });
          if (ev.Amount) amounts.push(ev.Amount);
          if (!exactCostCurrency && ev.Currency) exactCostCurrency = ev.Currency;
        }
        if (amounts.length > 0) {
          exactCostDecimal34 = addDecimalStrings(amounts);
        }
        if (!exactCostCurrency && costData.Currency) {
          exactCostCurrency = costData.Currency;
        }
      }
    } catch {
      // Optional cost graph inspection fallback
    }

    return {
      verified: true,
      completeness: session.report.completeness === 'complete' ? 'complete' : 'partial',
      schema: stats.schema || 'IFC4',
      entityCount: stats.entityCount || session.report.scannedRecords,
      storeyCount: Math.max(fallbackStoreyCount, stats.storeyCount || 0),
      classCounts: Object.keys(stats.elements || {}).length > 0 ? stats.elements : fallbackClassCounts,
      georeference,
      exactCostDecimal34,
      exactCostCurrency,
      diagnostics: diag,
    };
  } catch (err) {
    return {
      verified: false,
      completeness: 'failed',
      schema: 'IFC4',
      entityCount: 0,
      storeyCount: fallbackStoreyCount,
      classCounts: fallbackClassCounts,
      diagnostics: [err instanceof Error ? err.message : String(err)],
    };
  } finally {
    session?.close();
  }
}
