import {
  canonicalGeometryHash,
  designSignature,
  type Building,
  type MultiSheetApartmentConfig,
} from '@ai-floor-planner/core';
import type { Choice, ChoiceBatch } from './PlanChoices';

interface Receipt {
  id: string;
  inputHash: string;
  projectId: string;
  expectedBaseRevision: 0;
  attempts: number;
  slot?: number;
  reason?: string;
  candidate?: {
    id: string;
    hash: string;
    seed: number;
    building: Building;
    warnings: string[];
    regulatory: string;
  };
  geometryHash?: string;
  revision?: number;
}

export function startNewProjectComparison(
  config: MultiSheetApartmentConfig,
  wizardBrief: unknown,
  update: (value: ChoiceBatch) => void,
) {
  const base = '/api/projects/generation-batches';
  let batch: Receipt | undefined,
    closed = false,
    pending = false,
    saving = false;
  const choices: Choice[] = [];
  let reasons: string[] = [];
  const post = async (action: string, extra: object = {}): Promise<Receipt> => {
    const url = batch ? base + '/' + batch.id + '/' + action : base;
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedBaseRevision: 0,
        inputHash: batch?.inputHash,
        projectId: batch?.projectId,
        ...extra,
      }),
      signal: AbortSignal.timeout(180000),
    });
    const value = await response.json();
    if (!response.ok) throw Error(value.error?.message ?? 'Comparison unavailable. Return to the brief.');
    return value;
  };
  const publish = () => {
    if (!closed)
      update({
        pending,
        saving,
        items: [...choices],
        reasons: [...reasons],
        more: (pins) => void search(pins),
      });
  };
  const warn = (error: unknown) =>
    reasons.push(error instanceof Error ? error.message : 'Preview unavailable.');
  const apply = async (candidate: NonNullable<Receipt['candidate']>) => {
    if (pending || closed || saving || !batch) return;
    saving = true;
    publish();
    try {
      if (canonicalGeometryHash(candidate.building) !== candidate.hash)
        throw Error('Preview changed. Reopen comparison.');
      const stored = await post('apply', { candidateId: candidate.id, hash: candidate.hash });
      if (
        stored.geometryHash !== candidate.hash ||
        stored.projectId !== batch.projectId ||
        stored.revision !== 1
      )
        throw Error('Unable to confirm the stored revision. Reopen this project before making edits.');
      if (closed) return;
      closed = true;
      window.location.assign('/studio?project=' + encodeURIComponent(stored.projectId) + '&tab=2d-plan');
    } catch (err) {
      saving = false;
      warn(err);
      publish();
    }
  };
  async function search(pins?: string[]) {
    if (closed || pending || saving) return;
    pending = true;
    reasons = [];
    publish();
    try {
      if (!batch) {
        batch = await post('', { config, wizardBrief });
        if (closed) {
          void post('cancel').catch(() => {});
          return;
        }
      } else if (pins) {
        await post('replace', { keep: pins });
      }
      const replacing = new Set(choices.filter((c) => pins && !pins.includes(c.hash)).map((c) => c.hash));
      for (let i = 0; i < 6 && !closed && (choices.length < 4 || replacing.size); i++) {
        const next = await post('next');
        if (closed) return;
        const c = next.candidate;
        if (!c) reasons.push(next.reason ?? 'Attempt did not qualify.');
        else {
          if (c.building.projectId !== batch.projectId || canonicalGeometryHash(c.building) !== c.hash)
            throw Error('The preview does not match this request.');
          const sig = designSignature(c.building);
          const label =
            config.crescentVersion === 1
              ? [
                  '',
                  'Central arrival',
                  'Paired lobbies',
                  'End stairs and central lifts',
                  'Distributed stairs and lifts',
                ][sig.coreGroups]
              : undefined;
          const slot = next.slot ?? choices.length;
          const previous = choices[slot];
          if (
            !Number.isInteger(slot) ||
            slot < 0 ||
            slot > choices.length ||
            slot >= 4 ||
            (previous && !replacing.has(previous.hash))
          )
            throw Error('Unexpected preview slot. Return to the brief.');
          if (previous) replacing.delete(previous.hash);
          choices[slot] = {
            ...c,
            label: label ?? 'Seed ' + c.seed + ' · ' + sig.coreGroups + ' core groups',
            apply: () => void apply(c),
          };
        }
        publish();
        if (next.attempts >= 18) break;
      }
      if (replacing.size)
        reasons.push(
          'No distinct replacement was verified for some slots. Their original plans are still selectable.',
        );
    } catch (err) {
      warn(err);
    } finally {
      pending = false;
      publish();
    }
  }
  void search();
  return () => {
    if (closed) return;
    closed = true;
    if (batch && !saving) void post('cancel').catch(() => {});
  };
}
