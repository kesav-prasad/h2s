import { useMemo, useState } from 'react';
import { Compass, RotateCcw, Send } from 'lucide-react';
import {
  PageHeader,
  Panel,
  ProvenanceTag,
  StatusBadge,
  TruthStatusBadge,
} from '@/components/UiPrimitives';
import { TacticalMap } from '@/geospatial/TacticalMap';
import { computeRouteDistanceKm } from '@/geospatial/geoUtils';
import { scoreNbvEfficiency } from '@/intelligence/uncertaintyEngine';
import type {
  DisasterSector,
  MissionSummary,
  NextBestViewRecommendation,
  SensorModality,
} from '@/types/disaster';
import { formatCoords, formatModalityLabel, formatNumber, formatPct } from '@/utils/formatters';

interface NextBestViewPageProps {
  mission: MissionSummary;
  sectors: DisasterSector[];
  nbvRecommendations: NextBestViewRecommendation[];
  selectedSectorId: string;
  onSelectSector: (sectorId: string) => void;
  onUpdateNbvStatus: (id: string, status: NextBestViewRecommendation['status']) => void;
}

function recommendedUavForModality(modality: SensorModality): string {
  switch (modality) {
    case 'OBLIQUE_UAV':
      return 'UAV-OBLIQUE-04 (Quad-Gimbal)';
    case 'THERMAL_IR':
      return 'UAV-THERM-03 (LWIR Pod)';
    case 'LIDAR':
      return 'UAV-LIDAR-02 (Multi-Return)';
    case 'SAR_RADAR':
      return 'UAV-SAR-01 (X-Band Pod)';
    case 'EO_OPTICAL':
      return 'UAV-RECON-01 (High-GSD EO)';
  }
}

export function NextBestViewPage({
  mission,
  sectors,
  nbvRecommendations,
  selectedSectorId,
  onSelectSector,
  onUpdateNbvStatus,
}: NextBestViewPageProps) {
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const compareIdSet = useMemo(() => new Set(compareIds), [compareIds]);

  const rankedByScore = useMemo(
    () =>
      nbvRecommendations
        .map((rec) => ({
          rec,
          effScore: scoreNbvEfficiency(rec),
          routeKm: computeRouteDistanceKm(rec.flightWaypoints),
        }))
        .sort((a, b) => b.effScore - a.effScore)
        .map((entry, idx) => ({ ...entry, computedRank: idx + 1 })),
    [nbvRecommendations],
  );

  const sortedRecommendations = useMemo(
    () =>
      [...rankedByScore].sort((a, b) => {
        if (a.rec.sectorId === selectedSectorId && b.rec.sectorId !== selectedSectorId) return -1;
        if (b.rec.sectorId === selectedSectorId && a.rec.sectorId !== selectedSectorId) return 1;
        return a.computedRank - b.computedRank;
      }),
    [rankedByScore, selectedSectorId],
  );

  const activeMapRecs = useMemo(
    () =>
      sortedRecommendations
        .filter((entry) => (compareIdSet.size > 0 ? compareIdSet.has(entry.rec.id) : true))
        .map((entry) => entry.rec),
    [sortedRecommendations, compareIdSet],
  );

  const comparedEntries = useMemo(
    () => sortedRecommendations.filter((entry) => compareIdSet.has(entry.rec.id)),
    [sortedRecommendations, compareIdSet],
  );

  function toggleCompare(id: string) {
    setCompareIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        stageTag="04 · INVESTIGATION — WHAT SHOULD WE INSPECT NEXT?"
        title="Next-Best-View Planning"
        description="Deterministic aerial capture recommendations ranked by epistemic uncertainty, population at stake, severity, expected information gain, and flight cost."
        context={
          <div className="flex items-center gap-2">
            <TruthStatusBadge kind="simulated" />
            <ProvenanceTag provenance="sample_demonstration" />
          </div>
        }
      />

      {/* Main Split: Flight Path Map + Actionable Ranked Investigation Targets */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <div className="space-y-4 xl:col-span-5">
          <Panel
            title="Recommended Reconnaissance Paths"
            subtitle="Waypoints grounded to sector telemetry; matches sensor modality, gimbal angle, and altitude to resolve each zone's dominant uncertainty barrier."
          >
            <TacticalMap
              center={mission.centerCoords}
              zoom={mission.defaultZoom}
              sectors={sectors}
              nbvRecommendations={activeMapRecs}
              selectedSectorId={selectedSectorId}
              onSelectSector={onSelectSector}
              heightClassName="h-[300px] sm:h-[380px] xl:h-[440px]"
            />
          </Panel>

          {compareIds.length > 0 ? (
            <Panel
              title={`Option Comparison (${compareIds.length} selected)`}
              action={
                <button
                  type="button"
                  onClick={() => setCompareIds([])}
                  className="font-mono text-[11px] text-slate-400 hover:text-slate-200"
                >
                  Clear
                </button>
              }
            >
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <caption className="sr-only">Next-Best-View option comparison</caption>
                  <thead>
                    <tr className="border-b border-[#1B2538] font-mono text-[10px] text-slate-400">
                      <th scope="col" className="py-1.5 pr-2 font-medium">Sortie</th>
                      <th scope="col" className="py-1.5 px-2 font-medium">Sensor</th>
                      <th scope="col" className="py-1.5 px-2 text-right font-medium">ΔH Gain</th>
                      <th scope="col" className="py-1.5 px-2 text-right font-medium">Dur / Batt</th>
                      <th scope="col" className="py-1.5 pl-2 text-right font-medium">Score</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#161F31]">
                    {comparedEntries.map(({ rec: r, effScore }) => (
                      <tr key={r.id}>
                        <td className="py-2 pr-2 font-mono text-cyan-300">{r.id}</td>
                        <td className="py-2 px-2">{formatModalityLabel(r.recommendedModality)}</td>
                        <td className="py-2 px-2 text-right font-mono text-emerald-300">
                          {formatPct(r.expectedInfoGain)}
                        </td>
                        <td className="py-2 px-2 text-right font-mono">
                          {r.estimatedFlightMin}m / {r.batteryCostPct}%
                        </td>
                        <td className="py-2 pl-2 text-right font-mono font-semibold text-cyan-300">
                          {effScore.toFixed(1)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          ) : null}
        </div>

        <section aria-label="Ranked reconnaissance recommendations" className="space-y-3 xl:col-span-7">
          {sortedRecommendations.map(({ rec, effScore, routeKm, computedRank }) => {
            const isSelected = rec.sectorId === selectedSectorId;
            const isCompared = compareIdSet.has(rec.id);

            return (
              <article
                key={rec.id}
                className={`rounded-md border p-4 transition-colors ${
                  isSelected
                    ? 'border-cyan-400/70 bg-[#121A2A]'
                    : 'border-[#1B2538] bg-[#0D131F]'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-cyan-300">
                        Priority #{computedRank} · {rec.id}
                      </span>
                      <StatusBadge label={rec.sectorCode} tone="neutral" />
                      <StatusBadge
                        label={
                          rec.status === 'in_flight'
                            ? 'Simulated Dispatch'
                            : rec.status === 'queued'
                              ? 'Queued Sortie'
                              : 'Recommended'
                        }
                        tone={
                          rec.status === 'in_flight'
                            ? 'emerald'
                            : rec.status === 'queued'
                              ? 'amber'
                              : 'neutral'
                        }
                      />
                    </div>
                    <h2 className="mt-1 text-sm font-semibold text-slate-100">{rec.targetName}</h2>
                  </div>

                  <div className="text-right font-mono text-xs">
                    <div className="text-[10px] text-slate-400">Ranking Score</div>
                    <div className="font-semibold text-cyan-300">{effScore.toFixed(1)}</div>
                  </div>
                </div>

                {/* Why Ranked Explanation */}
                <p className="mt-2 text-xs leading-relaxed text-slate-300">
                  <strong className="text-slate-200">Why ranked #{computedRank}:</strong>{' '}
                  {rec.rationale}
                </p>

                {/* Operational Flight Parameters Grid */}
                <dl className="mt-3 grid grid-cols-2 gap-3 rounded border border-[#1B2538] bg-[#090E18] p-3 text-xs sm:grid-cols-3 2xl:grid-cols-6">
                  <div>
                    <dt className="text-[10px] text-slate-400">Recommended UAV</dt>
                    <dd className="mt-0.5 font-mono text-[11px] text-slate-200">
                      {recommendedUavForModality(rec.recommendedModality)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] text-slate-400">Sensor Modality</dt>
                    <dd className="mt-0.5 font-mono text-[11px] text-cyan-300">
                      {formatModalityLabel(rec.recommendedModality)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] text-slate-400">Altitude / Angle</dt>
                    <dd className="mt-0.5 font-mono text-[11px] text-slate-200">
                      {rec.recommendedAltitudeM} m · {rec.recommendedAngleDeg}°
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] text-slate-400">Duration / Battery</dt>
                    <dd className="mt-0.5 font-mono text-[11px] text-slate-200">
                      {rec.estimatedFlightMin} min · {rec.batteryCostPct}%
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] text-slate-400">Expected Unc. Drop</dt>
                    <dd className="mt-0.5 font-mono text-[11px]">
                      <span className="text-amber-300">{formatPct(rec.currentUncertainty)}</span>
                      {' → '}
                      <span className="text-emerald-300">
                        {formatPct(rec.expectedUncertaintyAfter)}
                      </span>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] text-slate-400">Route / At Stake</dt>
                    <dd className="mt-0.5 font-mono text-[11px] text-slate-200">
                      {routeKm.toFixed(1)} km · {formatNumber(rec.affectedPeopleAtStake)}
                    </dd>
                  </div>
                </dl>

                {/* Operator Controls */}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[10px] text-slate-400">
                    Target {formatCoords(rec.targetCoords.lat, rec.targetCoords.lng)}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => toggleCompare(rec.id)}
                      aria-pressed={isCompared}
                      title={`Compare ${rec.id} in comparison table`}
                      className={`rounded border px-2.5 py-1 text-[11px] ${
                        isCompared
                          ? 'border-cyan-500/50 bg-cyan-950/35 text-cyan-200'
                          : 'border-[#283650] bg-[#121A2A] text-slate-300 hover:border-cyan-500/40'
                      }`}
                    >
                      {isCompared ? 'Compared' : 'Compare'}
                    </button>

                    <button
                      type="button"
                      onClick={() => onSelectSector(rec.sectorId)}
                      aria-pressed={isSelected}
                      className="rounded border border-[#283650] bg-[#121A2A] px-2.5 py-1 text-[11px] text-slate-300 hover:border-cyan-500/50"
                    >
                      <Compass className="mr-1 inline h-3 w-3" aria-hidden="true" />
                      Inspect Path
                    </button>

                    {rec.status === 'recommended' ? (
                      <button
                        type="button"
                        onClick={() => onUpdateNbvStatus(rec.id, 'queued')}
                        className="rounded border border-amber-500/50 bg-amber-950/40 px-2.5 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-900/50"
                      >
                        Queue Sortie
                      </button>
                    ) : rec.status === 'queued' ? (
                      <button
                        type="button"
                        onClick={() => onUpdateNbvStatus(rec.id, 'in_flight')}
                        title="Simulates UAV sortie dispatch in demonstration state (no physical hardware link)"
                        className="inline-flex items-center gap-1 rounded border border-cyan-500/60 bg-cyan-950/50 px-2.5 py-1 text-[11px] font-medium text-cyan-200 hover:bg-cyan-900/50"
                      >
                        <Send className="h-3 w-3" aria-hidden="true" />
                        Dispatch UAV
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onUpdateNbvStatus(rec.id, 'recommended')}
                        className="inline-flex items-center gap-1 rounded border border-[#283650] bg-[#121A2A] px-2.5 py-1 text-[11px] text-slate-300 hover:text-slate-100"
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden="true" />
                        Reset
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </section>
      </div>
    </div>
  );
}
