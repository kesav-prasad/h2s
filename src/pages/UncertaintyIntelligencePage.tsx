import { Suspense, lazy, useId, useMemo, useState } from 'react';
import { Compass } from 'lucide-react';
import {
  PageHeader,
  Panel,
  ProvenanceTag,
  StatusBadge,
  TruthStatusBadge,
  priorityToTone,
} from '@/components/UiPrimitives';
import {
  aggregateUncertaintyDrivers,
  computeSectorRiskIndex,
  rankSectorsByInvestigationNeed,
} from '@/intelligence/uncertaintyEngine';
import type {
  DetectionRecord,
  DisasterSector,
  NextBestViewRecommendation,
  PageId,
  UncertaintyDriver,
} from '@/types/disaster';
import {
  formatModalityLabel,
  formatNumber,
  formatPct,
  formatPriorityLabel,
  formatUncertaintyDriver,
} from '@/utils/formatters';

interface UncertaintyIntelligencePageProps {
  sectors: DisasterSector[];
  detections: DetectionRecord[];
  nbvRecommendations: NextBestViewRecommendation[];
  onInspectSector: (sectorId: string, page: PageId) => void;
}

type UncertaintyCategory =
  | 'ALL'
  | 'environmental_occlusion'
  | 'sensor_limitations'
  | 'epistemic_uncertainty'
  | 'conflicting_observations';

function classifyDriverCategory(
  driver: UncertaintyDriver,
): Exclude<UncertaintyCategory, 'ALL'> {
  switch (driver) {
    case 'cloud_occlusion':
    case 'canopy_cover':
    case 'smoke_plume':
      return 'environmental_occlusion';
    case 'thermal_ambiguity':
    case 'structural_shadow':
      return 'sensor_limitations';
    case 'multi_pass_conflict':
      return 'conflicting_observations';
    case 'temporal_decay':
      return 'epistemic_uncertainty';
  }
}

function categoryLabel(category: Exclude<UncertaintyCategory, 'ALL'>): string {
  switch (category) {
    case 'environmental_occlusion':
      return 'Environmental Occlusion';
    case 'sensor_limitations':
      return 'Sensor Limitations';
    case 'conflicting_observations':
      return 'Conflicting Observations';
    case 'epistemic_uncertainty':
      return 'Epistemic Uncertainty';
  }
}

const UncertaintyDriverChart = lazy(
  () => import('@/components/charts/UncertaintyDriverChart'),
);

export function UncertaintyIntelligencePage({
  sectors,
  detections,
  nbvRecommendations,
  onInspectSector,
}: UncertaintyIntelligencePageProps) {
  const [categoryFilter, setCategoryFilter] = useState<UncertaintyCategory>('ALL');
  const [chartOpen, setChartOpen] = useState(false);
  const chartDescId = useId();

  const sectorById = useMemo(() => {
    const map = new Map<string, DisasterSector>();
    for (const s of sectors) map.set(s.id, s);
    return map;
  }, [sectors]);

  const nbvBySectorId = useMemo(() => {
    const map = new Map<string, NextBestViewRecommendation>();
    for (const r of nbvRecommendations) {
      if (!map.has(r.sectorId)) map.set(r.sectorId, r);
    }
    return map;
  }, [nbvRecommendations]);

  const uncertainDetections = useMemo(
    () =>
      detections
        .filter((d) => d.epistemicUncertainty >= 0.35 || d.verificationState === 'uncertain')
        .sort((a, b) => b.epistemicUncertainty - a.epistemicUncertainty),
    [detections],
  );

  const filteredDetections = useMemo(
    () =>
      uncertainDetections.filter((d) =>
        categoryFilter === 'ALL' ? true : classifyDriverCategory(d.uncertaintyDriver) === categoryFilter,
      ),
    [uncertainDetections, categoryFilter],
  );

  const rankedSectorsWithRisk = useMemo(
    () =>
      rankSectorsByInvestigationNeed(sectors).map((sector) => ({
        sector,
        riskIndex: computeSectorRiskIndex(sector),
      })),
    [sectors],
  );

  const driverBreakdown = useMemo(
    () =>
      aggregateUncertaintyDrivers(detections).map((item) => ({
        ...item,
        label: formatUncertaintyDriver(item.driver),
        avgUncertaintyPct: Math.round(item.avgUncertainty * 100),
      })),
    [detections],
  );

  const counts = useMemo(() => {
    const base = {
      environmental_occlusion: 0,
      sensor_limitations: 0,
      epistemic_uncertainty: 0,
      conflicting_observations: 0,
    };
    for (const det of uncertainDetections) {
      base[classifyDriverCategory(det.uncertaintyDriver)] += 1;
    }
    return base;
  }, [uncertainDetections]);

  return (
    <div className="space-y-5">
      <PageHeader
        stageTag="03 · CONFIDENCE — HOW CERTAIN ARE WE?"
        title="Uncertainty Intelligence"
        description="Explains what was detected, why confidence is low, what blocks verification, and what additional evidence is required."
        context={
          <div className="flex items-center gap-2">
            <TruthStatusBadge kind="uncertain" />
            <span className="font-mono text-xs text-slate-400">
              {uncertainDetections.length} detections requiring verification
            </span>
          </div>
        }
      />

      {/* Category Filter Strip */}
      <div
        role="group"
        aria-label="Filter by uncertainty category"
        className="flex flex-wrap items-center gap-2"
      >
        {(
          [
            { id: 'ALL', label: `All Uncertain (${uncertainDetections.length})` },
            {
              id: 'environmental_occlusion',
              label: `Environmental Occlusion (${counts.environmental_occlusion})`,
            },
            {
              id: 'sensor_limitations',
              label: `Sensor Limitations (${counts.sensor_limitations})`,
            },
            {
              id: 'conflicting_observations',
              label: `Conflicting Observations (${counts.conflicting_observations})`,
            },
            {
              id: 'epistemic_uncertainty',
              label: `Epistemic Decay (${counts.epistemic_uncertainty})`,
            },
          ] as { id: UncertaintyCategory; label: string }[]
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setCategoryFilter(item.id)}
            aria-pressed={categoryFilter === item.id}
            className={`rounded border px-3 py-1.5 text-xs transition-colors ${
              categoryFilter === item.id
                ? 'border-cyan-500/60 bg-cyan-950/40 font-medium text-cyan-200'
                : 'border-[#1B2538] bg-[#0D131F] text-slate-400 hover:border-[#283650] hover:text-slate-200'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Per-Detection Epistemic Explanation Ledger */}
      <Panel
        title="Uncertain Detection Audit"
        subtitle="Structured diagnostic breakdown preventing premature rescue commitment on unverified observations."
      >
        <div aria-live="polite" className="sr-only">
          Showing {filteredDetections.length} uncertain detections.
        </div>
        {filteredDetections.length === 0 ? (
          <p className="text-xs text-slate-400">
            No uncertain detections fall under the selected uncertainty category.
          </p>
        ) : (
          <div className="space-y-3">
            {filteredDetections.map((det) => {
              const sector = sectorById.get(det.sectorId);
              const linkedNbv = nbvBySectorId.get(det.sectorId);
              const category = classifyDriverCategory(det.uncertaintyDriver);

              return (
                <article
                  key={det.id}
                  className="rounded border border-[#1B2538] bg-[#090E18] p-4 text-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold text-amber-300">{det.id}</span>
                        <span className="font-mono text-cyan-300">{det.sectorCode}</span>
                        <h3 className="text-sm font-medium text-slate-100">{det.label}</h3>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                        <StatusBadge label={categoryLabel(category)} tone="amber" />
                        <span>Driver: {formatUncertaintyDriver(det.uncertaintyDriver)}</span>
                        <ProvenanceTag provenance={det.provenance} />
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onInspectSector(det.sectorId, 'next-best-view')}
                      className="inline-flex items-center gap-1.5 rounded border border-cyan-500/50 bg-cyan-950/40 px-3 py-1.5 font-mono text-[11px] text-cyan-200 hover:bg-cyan-900/50"
                    >
                      <Compass className="h-3.5 w-3.5" aria-hidden="true" />
                      Investigate {det.sectorCode} →
                    </button>
                  </div>

                  {/* 5 Explicit Questions per Detection */}
                  <dl className="mt-3 grid grid-cols-1 gap-3 border-t border-[#1B2538] pt-3 md:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <dt className="text-[11px] text-slate-400">Why Confidence Is Low</dt>
                      <dd className="mt-0.5 font-mono text-slate-200">
                        {formatPct(det.confidence)} confidence ·{' '}
                        <span className="text-amber-300">
                          {formatPct(det.epistemicUncertainty)} uncertainty
                        </span>
                      </dd>
                    </div>

                    <div>
                      <dt className="text-[11px] text-slate-400">Preventing Verification</dt>
                      <dd className="mt-0.5 text-slate-300">{det.rationale}</dd>
                    </div>

                    <div>
                      <dt className="text-[11px] text-slate-400">Potentially Affected (Unverified)</dt>
                      <dd className="mt-0.5 font-mono text-slate-200">
                        {formatNumber(det.potentiallyAffected)} near detection
                        {sector ? (
                          <span className="block text-[10px] text-slate-400">
                            Sector est.: {formatNumber(sector.potentiallyAffectedPeople)}
                          </span>
                        ) : null}
                      </dd>
                    </div>

                    <div>
                      <dt className="text-[11px] text-slate-400">Additional Evidence Needed</dt>
                      <dd className="mt-0.5 text-cyan-200">
                        {linkedNbv
                          ? `${linkedNbv.id}: ${formatModalityLabel(linkedNbv.recommendedModality)} at ${linkedNbv.recommendedAngleDeg}° (${linkedNbv.recommendedAltitudeM} m)`
                          : 'Follow-up oblique multi-angle pass'}
                      </dd>
                    </div>
                  </dl>
                </article>
              );
            })}
          </div>
        )}
      </Panel>

      {/* Sector Epistemic Risk Queue */}
      <Panel
        title="Sector Epistemic Risk Ranking"
        subtitle="Prioritised by uncertainty × hazard severity × potentially affected population to guide aerial re-tasking before rescue commitment."
      >
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <caption className="sr-only">Sector epistemic risk ranking</caption>
            <thead>
              <tr className="border-b border-[#1B2538] font-mono text-[11px] text-slate-400">
                <th scope="col" className="py-2 pr-3 font-medium">Sector</th>
                <th scope="col" className="py-2 px-3 font-medium">Priority</th>
                <th scope="col" className="py-2 px-3 font-medium">Primary Barrier</th>
                <th scope="col" className="py-2 px-3 text-right font-medium">Uncertainty</th>
                <th scope="col" className="py-2 px-3 text-right font-medium">Affected Est.</th>
                <th scope="col" className="py-2 px-3 text-right font-medium">Risk Index</th>
                <th scope="col" className="py-2 pl-3 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#161F31]">
              {rankedSectorsWithRisk.map(({ sector, riskIndex }) => (
                <tr key={sector.id} className="hover:bg-[#121A2A]/70">
                  <td className="py-2.5 pr-3">
                    <div className="font-mono font-semibold text-slate-100">{sector.code}</div>
                    <div className="text-[11px] text-slate-400">{sector.name}</div>
                  </td>
                  <td className="py-2.5 px-3">
                    <StatusBadge
                      label={formatPriorityLabel(sector.investigationPriority)}
                      tone={priorityToTone(sector.investigationPriority)}
                    />
                  </td>
                  <td className="py-2.5 px-3 text-slate-300">
                    {formatUncertaintyDriver(sector.dominantDriver)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-amber-300">
                    {formatPct(sector.uncertaintyScore)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-slate-200">
                    {formatNumber(sector.potentiallyAffectedPeople)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-red-400">
                    {riskIndex.toFixed(1)}
                  </td>
                  <td className="py-2.5 pl-3 text-right">
                    <button
                      type="button"
                      onClick={() => onInspectSector(sector.id, 'next-best-view')}
                      className="inline-flex items-center gap-1 rounded border border-cyan-500/50 bg-cyan-950/40 px-2.5 py-1 font-mono text-[11px] text-cyan-200 hover:bg-cyan-900/50"
                    >
                      <Compass className="h-3 w-3" aria-hidden="true" />
                      Plan NBV
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      {/* Progressive Disclosure: Driver Distribution Chart */}
      <details
        open={chartOpen}
        onToggle={(e) => setChartOpen(e.currentTarget.open)}
        className="rounded-md border border-[#1B2538] bg-[#0D131F]"
      >
        <summary className="cursor-pointer rounded px-4 py-3 text-xs font-medium text-slate-300 hover:bg-[#121A2A]/50 focus-visible:outline-2 focus-visible:outline-cyan-400">
          Uncertainty Barrier Distribution Chart
        </summary>
        <div className="border-t border-[#1B2538] p-4">
          <p id={chartDescId} className="sr-only">
            Average epistemic uncertainty by barrier:{' '}
            {driverBreakdown
              .map((d) => `${d.label}: ${d.avgUncertaintyPct}% across ${d.count} detections`)
              .join('; ')}
            .
          </p>
          <div
            className="h-56 w-full"
            role="img"
            aria-label="Uncertainty barrier distribution bar chart"
            aria-describedby={chartDescId}
          >
            {chartOpen ? (
              <Suspense
                fallback={
                  <div className="flex h-full items-center justify-center font-mono text-xs text-slate-400">
                    Loading barrier chart...
                  </div>
                }
              >
                <UncertaintyDriverChart data={driverBreakdown} />
              </Suspense>
            ) : null}
          </div>
        </div>
      </details>
    </div>
  );
}
