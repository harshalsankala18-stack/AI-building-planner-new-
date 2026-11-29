import { useEffect, useState } from 'react';
import { ArgonCard } from '../argon/ui';
import { authService } from '../../services/auth-service';

type Station = { stationM: number; momentKnM: number; shearKn: number; displacementMm: number };

function ResponsePlot({ points, ordinate, title, units }: {
  points: readonly Station[];
  ordinate: Exclude<keyof Station, 'stationM'>;
  title: string;
  units: string;
}) {
  const peak = points.reduce((a, b) => Math.abs(a[ordinate]) >= Math.abs(b[ordinate]) ? a : b);
  const scale = Math.max(1e-9, Math.abs(peak[ordinate]));
  const length = Math.max(1e-6, points.at(-1)?.stationM ?? 1);
  const plot = points
    .map(point => `${36 + (280 * point.stationM) / length},${64 - (42 * point[ordinate]) / scale}`)
    .join(' ');
  return (
    <figure className="min-w-0 rounded-lg border border-[#E2DDD5] bg-[#FAF9F5] p-3">
      <figcaption className="text-sm font-semibold text-[#181D23]">{title} ({units})</figcaption>
      <svg aria-label={title + ' diagram'} className="w-full" viewBox="0 0 340 126" role="img">
        <line x1="36" y1="12" x2="36" y2="107" stroke="#64748b" />
        <line x1="36" y1="64" x2="316" y2="64" stroke="#64748b" strokeDasharray="4 3" />
        <polyline points={plot} fill="none" stroke="#92400e" strokeWidth="2.5">
          <title>{title + ' peak ' + peak[ordinate].toFixed(3) + ' ' + units}</title>
        </polyline>
        <text x="36" y="121" fill="#475569" fontSize="10">0 m</text>
        <text x="316" y="121" fill="#475569" textAnchor="end" fontSize="10">{length.toFixed(2)} m</text>
      </svg>
      <p className="text-xs text-[#64748B]">
        Peak {peak[ordinate].toFixed(3)} {units} at {peak.stationM.toFixed(2)} m
      </p>
    </figure>
  );
}

export function MemberDiagramPanel({
  endpoint,
  loadCaseId,
  members,
  selectedMemberId,
  onSelectMember,
}: {
  endpoint: string;
  loadCaseId: string;
  members: readonly { id: string }[];
  selectedMemberId?: string;
  onSelectMember?: (memberId: string) => void;
}) {
  const [internalMember, setInternalMember] = useState(members[0]?.id ?? '');
  const [points, setPoints] = useState<Station[]>([]);
  const [error, setError] = useState('');

  const activeMember =
    selectedMemberId && members.some(m => m.id === selectedMemberId)
      ? selectedMemberId
      : members.some(m => m.id === internalMember)
        ? internalMember
        : (members[0]?.id ?? '');

  useEffect(() => {
    if (selectedMemberId && members.some(m => m.id === selectedMemberId)) {
      setInternalMember(selectedMemberId);
    }
  }, [selectedMemberId, members]);

  useEffect(() => {
    if (!activeMember) return;
    const controller = new AbortController();
    setPoints([]);
    setError('');
    const load = async () => {
      try {
        const token = authService.getSession()?.token;
        if (!token) throw new Error('Sign in to view the analysis.');
        const query = new URLSearchParams({ case: loadCaseId, member: activeMember });
        const response = await fetch(endpoint + 'member-diagram?' + query, {
          headers: { Authorization: 'Bearer ' + token },
          signal: controller.signal,
        });
        if (!response.ok) throw new Error('The member response is unavailable for the current revision.');
        const result: { points: Station[] } = await response.json();
        if (!controller.signal.aborted) setPoints(result.points);
      } catch (issue) {
        if (!controller.signal.aborted) {
          setError(issue instanceof Error ? issue.message : 'The member response could not be loaded.');
        }
      }
    };
    void load();
    return () => controller.abort();
  }, [endpoint, loadCaseId, activeMember]);

  return (
    <ArgonCard className="space-y-4 border-[#E2DDD5] bg-white text-[#181D23]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[#181D23]">Member Force &amp; Deflection Diagrams</h2>
          <p className="text-xs text-[#64748B]">
            Elastic nodal response · local x–z plane · Member <span className="font-mono font-semibold text-[#181D23]">{activeMember || '—'}</span>
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm font-medium text-[#181D23]">
          Member
          <select
            value={activeMember}
            onChange={event => {
              const next = event.currentTarget.value;
              setInternalMember(next);
              onSelectMember?.(next);
            }}
            className="rounded-lg border border-[#E2DDD5] bg-[#FAF9F5] px-2.5 py-1.5 text-sm text-[#181D23]"
          >
            {members.map(item => (
              <option key={item.id} value={item.id}>
                {item.id}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {!error && points.length === 0 && (
        <p role="status" className="text-sm text-[#64748B]">Loading member response…</p>
      )}
      {points.length > 0 && (
        <div data-testid="structural-member-diagrams" className="grid gap-3 xl:grid-cols-3">
          <ResponsePlot points={points} ordinate="momentKnM" title="Bending moment" units="kN·m" />
          <ResponsePlot points={points} ordinate="shearKn" title="Shear force" units="kN" />
          <ResponsePlot points={points} ordinate="displacementMm" title="Deflected shape" units="mm" />
        </div>
      )}
    </ArgonCard>
  );
}
