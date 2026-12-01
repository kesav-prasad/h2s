import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Compass, SlidersHorizontal } from 'lucide-react';
import {
  PageHeader,
  Panel,
  ProvenanceTag,
  StatusBadge,
  TruthStatusBadge,
} from '@/components/UiPrimitives';
import type {
  AerialObservation,
  DetectionRecord,
  PageId,
  RescueTarget,
  SimulationParams,
} from '@/types/disaster';
import { formatAccessLabel, formatCoords, formatNumber, formatPct } from '@/utils/formatters';

interface RescueIntelligencePageProps {
  rescueTargets: RescueTarget[];
  detections: DetectionRecord[];
  observations: AerialObservation[];
  simParams: SimulationParams;
  onInspectSector: (sectorId: string, page: PageId) => void;
  onNavigate: (page: PageId) => void;
}

export function RescueIntelligencePage({
  rescueTargets,
  detections,
  observations,
  simParams,
  onInspectSector,
  onNavigate,
}: RescueIntelligencePageProps) {
  const [filterMode, setFilterMode] = useState<'ALL' | 'VERIFIED' | 'HELD'>('ALL');

  const verifiedTargets = useMemo(
    () =>
      rescueTargets
        .filter((t) => !t.requiresInvestigationFirst)
        .sort((a, b) => b.severityScore - a.severityScore),
    [rescueTargets],
  );

  const heldTargets = useMemo(
    () =>
      rescueTargets
        .filter((t) => t.requiresInvestigationFirst)
        .sort((a, b) => b.peopleAtRisk - a.peopleAtRisk),
    [rescueTargets],
  );

  const assignedUnits = useMemo(
    () => verifiedTargets.filter((t) => Boolean(t.assignedUnit)),
    [verifiedTargets],
  );
  const reserveTeams = Math.max(0, simParams.rescueTeams - assignedUnits.length);

  const evidenceIdsBySector = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const obs of observations) {
      const list = map.get(obs.sectorId);
      if (list) list.push(obs.id);
      else map.set(obs.sectorId, [obs.id]);
    }
    for (const det of detections) {
      const list = map.get(det.sectorId);
      if (list) list.push(det.id);
      else map.set(det.sectorId, [det.id]);
    }
    return map;
  }, [detections, observations]);

  return (
    <div className="space-y-5">
      <PageHeader
        stageTag="05 · RESPONSE — WHERE SHOULD RESCUE RESOURCES GO?"
        title="Rescue Intelligence"
        description="Separates evidence-verified rescue priorities from unverified high-risk detections held for reconnaissance. AI estimates are never presented as confirmed casualties."
        context={
          <div className="flex items-center gap-2">
            <TruthStatusBadge kind="verified" />
            <ProvenanceTag provenance="sample_demonstration" />
          </div>
        }
        actions={
          <div
            role="group"
            aria-label="Filter rescue intelligence sections"
            className="flex flex-wrap items-center gap-1 rounded border border-[#1B2538] bg-[#0D131F] p-1 text-xs"
          >
            {(['ALL', 'VERIFIED', 'HELD'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setFilterMode(mode)}
                aria-pressed={filterMode === mode}
                className={`rounded px-2.5 py-1 font-mono text-[11px] ${
                  filterMode === mode
                    ? 'bg-[#172135] text-cyan-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {mode === 'ALL'
                  ? 'All Sections'
                  : mode === 'VERIFIED'
                    ? 'Verified Only'
                    : 'Pending Recon'}
              </button>
            ))}
          </div>
        }
      />

      {/* 1. VERIFIED TARGETS */}
      {filterMode !== 'HELD' ? (
        <Panel
          title="Verified Targets"
          subtitle="Evidence-verified rescue priorities backed by traceable observation and detection IDs, preventing premature SAR dispatch on unconfirmed anomalies."
          action={
            <span className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-400">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              {verifiedTargets.length} Verified
            </span>
          }
        >
          {verifiedTargets.length === 0 ? (
            <p className="text-xs text-slate-400">
              No verified rescue targets available at current confidence thresholds.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <caption className="sr-only">Verified rescue targets</caption>
                <thead>
                  <tr className="border-b border-[#1B2538] font-mono text-[11px] text-slate-400">
                    <th scope="col" className="py-2 pr-3 font-medium">Target & Traceable Evidence</th>
                    <th scope="col" className="py-2 px-3 font-medium">Proposed Unit</th>
                    <th scope="col" className="py-2 px-3 font-medium">Ingress</th>
                    <th scope="col" className="py-2 px-3 text-right font-medium">Est. at Risk</th>
                    <th scope="col" className="py-2 px-3 text-right font-medium">Conf.</th>
                    <th scope="col" className="py-2 pl-3 text-right font-medium">ETA</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#161F31]">
                  {verifiedTargets.map((target) => {
                    const evidenceIds = evidenceIdsBySector.get(target.sectorId) ?? [];
                    return (
                      <tr key={target.id} className="align-top hover:bg-[#121A2A]/60">
                        <td className="py-3 pr-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-semibold text-slate-100">{target.id}</span>
                            <StatusBadge label={target.sectorCode} tone="cyan" />
                            <span className="font-medium text-slate-100">{target.title}</span>
                          </div>
                          <p className="mt-1 text-slate-400">{target.rationale}</p>
                          <div className="mt-1.5 font-mono text-[10px] text-slate-400">
                            Evidence IDs: {evidenceIds.join(', ') || 'None'}
                          </div>
                        </td>
                        <td className="whitespace-nowrap py-3 px-3 font-mono text-emerald-300">
                          {target.assignedUnit ?? 'UNASSIGNED'}
                        </td>
                        <td className="py-3 px-3 text-slate-300">
                          {formatAccessLabel(target.accessStatus)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-slate-200">
                          {formatNumber(target.peopleAtRisk)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-emerald-400">
                          {formatPct(target.verificationConfidence)}
                        </td>
                        <td className="py-3 pl-3 text-right font-mono text-slate-200">
                          {target.etaMinutes !== null ? `${target.etaMinutes} min` : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      ) : null}

      {/* 2. PENDING VERIFICATION */}
      {filterMode !== 'VERIFIED' ? (
        <Panel
          title="Pending Verification"
          subtitle="High-risk detections held from immediate dispatch until Next-Best-View reconnaissance resolves uncertainty."
          action={
            <span className="inline-flex items-center gap-1 font-mono text-[11px] text-amber-300">
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              {heldTargets.length} Held for Evidence
            </span>
          }
        >
          {heldTargets.length === 0 ? (
            <p className="text-xs text-slate-400">
              No targets currently held for reconnaissance verification.
            </p>
          ) : (
            <ul className="space-y-3">
              {heldTargets.map((target) => {
                const evidenceIds = evidenceIdsBySector.get(target.sectorId) ?? [];
                return (
                  <li key={target.id}>
                    <article className="flex flex-col justify-between gap-3 rounded border border-amber-500/30 bg-[#090E18] p-3.5 sm:flex-row sm:items-center">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-amber-300">
                            {target.id}
                          </span>
                          <StatusBadge label={target.sectorCode} tone="amber" />
                          <StatusBadge
                            label={`${formatPct(target.verificationConfidence)} conf`}
                            tone="red"
                          />
                          <span className="font-mono text-[10px] text-slate-400">
                            {formatCoords(target.coords.lat, target.coords.lng)}
                          </span>
                        </div>
                        <h3 className="mt-1 text-sm font-medium text-slate-100">{target.title}</h3>
                        <p className="mt-0.5 text-xs text-slate-400">{target.rationale}</p>
                        <div className="mt-1 font-mono text-[10px] text-slate-400">
                          Supporting passes: {evidenceIds.join(', ') || 'None'}
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center justify-between gap-4 sm:justify-end">
                        <div className="text-right font-mono text-xs">
                          <div className="text-[10px] text-slate-400">Unverified Est.</div>
                          <div className="font-semibold text-slate-100">
                            {formatNumber(target.peopleAtRisk)}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onInspectSector(target.sectorId, 'next-best-view')}
                          className="inline-flex items-center gap-1.5 rounded border border-cyan-500/60 bg-cyan-950/50 px-3 py-1.5 text-xs font-medium text-cyan-200 hover:bg-cyan-900/50"
                        >
                          <Compass className="h-3.5 w-3.5" aria-hidden="true" />
                          Task Recon
                        </button>
                      </div>
                    </article>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      ) : null}

      {/* 3. RESOURCE ALLOCATION */}
      <Panel
        title="Resource Allocation & Constraints"
        subtitle="Current unit assignments, reserve capacity, and access constraints (Demonstration Simulation)."
        action={
          <button
            type="button"
            onClick={() => onNavigate('resource-simulator')}
            className="inline-flex items-center gap-1.5 rounded border border-[#283650] bg-[#121A2A] px-3 py-1 text-xs text-slate-200 hover:border-cyan-500/50"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
            Open Resource Simulator
          </button>
        }
      >
        <div className="grid grid-cols-1 gap-4 text-xs md:grid-cols-3">
          <div className="rounded border border-[#1B2538] bg-[#090E18] p-3.5">
            <h3 className="font-medium text-slate-300">Available SAR Fleet</h3>
            <div className="mt-1 font-mono text-lg font-semibold text-slate-100">
              {simParams.rescueTeams} teams · {simParams.availableUavs} UAVs
            </div>
            <p className="mt-1 text-slate-400">
              {assignedUnits.length} teams assigned to verified targets; {reserveTeams} held in
              reserve for pending recon outcomes.
            </p>
          </div>

          <div className="rounded border border-[#1B2538] bg-[#090E18] p-3.5">
            <h3 className="font-medium text-slate-300">Proposed Assignments</h3>
            <ul className="mt-1.5 space-y-1 font-mono text-[11px] text-slate-300">
              {assignedUnits.map((u) => (
                <li key={u.id}>
                  {u.assignedUnit} → {u.sectorCode} ({u.etaMinutes}m)
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded border border-[#1B2538] bg-[#090E18] p-3.5">
            <h3 className="font-medium text-slate-300">Operational Constraints</h3>
            <ul className="mt-1.5 list-disc space-y-1 pl-4 text-slate-300">
              <li>SEC-B2 road approach blocked; requires thermal verification first.</li>
              <li>SEC-A1 & SEC-D4 ingress status unverified due to cloud/canopy.</li>
              <li>Weather headwind drag modeled at {simParams.weatherDegradationPct}%.</li>
            </ul>
          </div>
        </div>
      </Panel>
    </div>
  );
}
