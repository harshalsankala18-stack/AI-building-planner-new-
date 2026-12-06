import { computeModelStats, openModel } from '@ifc-lite/sdk/headless';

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
    return {
      verified: true,
      completeness: session.report.completeness === 'complete' ? 'complete' : 'partial',
      schema: stats.schema || 'IFC4',
      entityCount: stats.entityCount || session.report.scannedRecords,
      storeyCount: Math.max(fallbackStoreyCount, stats.storeyCount || 0),
      classCounts: Object.keys(stats.elements || {}).length > 0 ? stats.elements : fallbackClassCounts,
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
