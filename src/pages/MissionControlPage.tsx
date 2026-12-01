import { useMemo } from 'react';
import { ArrowRight, Compass, HelpCircle } from 'lucide-react';
import {
  PageHeader,
  Panel,
  ProvenanceTag,
  StatusBadge,
  TruthStatusBadge,
  priorityToTone,
} from '@/components/UiPrimitives';
import { TacticalMap } from '@/geospatial/TacticalMap';
import {
  computeSectorRiskIndex,
  rankSectorsByInvestigationNeed,
  type MissionMetrics,
} from '@/intelligence/uncertaintyEngine';
import type {
  AIActivityEvent,
  DetectionRecord,
  DisasterSector,
  MissionSummary,
  MissionTimelineEntry,
  NextBestViewRecommendation,
  PageId,
} from '@/types/disaster';
import {
  formatCoords,
  formatModalityLabel,
  formatNumber,
  formatPct,
  formatPriorityLabel,
  formatUncertaintyDriver,
  formatUtcTime,
} from '@/utils/formatters';

interface MissionControlPageProps {
  mission: MissionSummary;
  metrics: MissionMetrics;
  sectors: DisasterSector[];
  detections: DetectionRecord[];
  nbvRecommendations: NextBestViewRecommendation[];
  aiActivity: AIActivityEvent[];
  timeline: MissionTimelineEntry[];
  selectedSectorId: string;
  onSelectSector: (sectorId: string) => void;
  onNavigate: (page: PageId) => void;
  onInspectSector: (sectorId: string, page: PageId) => void;
}

export function MissionControlPage({
  mission,
  metrics,
  sectors,
  detections,
  nbvRecommendations,
  aiActivity,
  timeline,
  selectedSectorId,
  onSelectSector,
  onNavigate,
  onInspectSector,
}: MissionControlPageProps) {
  const rankedSectors = useMemo(() => rankSectorsByInvestigationNeed(sectors), [sectors]);
  const selectedSector = useMemo(
    () => sectors.find((s) => s.id === selectedSectorId) ?? rankedSectors[0],
    [sectors, selectedSectorId, rankedSectors],
  );

  const nbvBySectorId = useMemo(() => {
    const map = new Map<string, NextBestViewRecommendation>();
    for (const r of nbvRecommendations) {
      if (!map.has(r.sectorId)) map.set(r.sectorId, r);
    }
    return map;
  }, [nbvRecommendations]);

  const topDetectionBySectorId = useMemo(() => {
    const map = new Map<string, DetectionRecord>();
    for (const d of detections) {
      if (!map.has(d.sectorId)) map.set(d.sectorId, d);
    }
    return map;
  }, [detections]);

  const immediatePriorities = useMemo(
    () =>
      rankedSectors.slice(0, 4).map((zone) => ({
        zone,
        risk: computeSectorRiskIndex(zone),
        zoneRec: nbvBySectorId.get(zone.id),
        topDet: topDetectionBySectorId.get(zone.id),
      })),
    [rankedSectors, nbvBySectorId, topDetectionBySectorId],
  );

  const selectedSectorDetections = useMemo(
    () => detections.filter((d) => d.sectorId === selectedSector?.id),
    [detections, selectedSector],
  );
  const selectedSectorNbv = selectedSector ? nbvBySectorId.get(selectedSector.id) : undefined;

  return (
    <div className="space-y-5">
      {/* A. Situation Header */}
      <PageHeader
        stageTag="01 · SITUATION — WHAT IS HAPPENING?"
        title="Mission Control"
        description={`${mission.eventType} · ${mission.region} — Ranks sectors by epistemic uncertainty and hazard severity to guide targeted aerial reconnaissance before rescue dispatch.`}
        context={
          <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
            <StatusBadge
              label={`${mission.status.replace('_', ' ')} · SEV ${mission.severityIndex.toFixed(1)}/10`}
              tone="red"
            />
            <span className="text-slate-400">
              Sync {formatUtcTime(mission.lastSyncIso)}
            </span>
            <ProvenanceTag provenance={mission.provenance} />
          </div>
        }
        actions={
          <>
            <button
              type="button"
              onClick={() => onNavigate('uncertainty-intelligence')}
              className="inline-flex items-center gap-1.5 rounded border border-[#283650] bg-[#121A2A] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-500/50 hover:text-cyan-200"
            >
              Inspect Uncertainty
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('next-best-view')}
              className="inline-flex items-center gap-1.5 rounded border border-cyan-500/60 bg-cyan-950/50 px-3 py-1.5 text-xs font-medium text-cyan-100 hover:bg-cyan-900/50"
            >
              <Compass className="h-3.5 w-3.5" aria-hidden="true" />
              Plan Next-Best-View
            </button>
          </>
        }
      />

      {/* B. Critical Situation Summary — single calm unified strip (no excessive KPI card clutter) */}
      <section
        aria-label="Critical situation summary"
        className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-[#1B2538] bg-[#1B2538] sm:grid-cols-5"
      >
        <div className="bg-[#0D131F] px-4 py-3">
          <div className="text-[11px] text-slate-400">Disaster Severity</div>
          <div className="mt-1 font-mono text-lg font-semibold text-red-400">
            {mission.severityIndex.toFixed(1)} <span className="text-xs text-slate-400">/ 10</span>
          </div>
        </div>
        <div className="bg-[#0D131F] px-4 py-3">
          <div className="text-[11px] text-slate-400">Critical Investigation Zones</div>
          <div className="mt-1 font-mono text-lg font-semibold text-amber-300">
            {metrics.criticalInvestigationZonesCount}{' '}
            <span className="text-xs font-normal text-slate-400">of {sectors.length}</span>
          </div>
        </div>
        <div className="bg-[#0D131F] px-4 py-3">
          <div className="text-[11px] text-slate-400">Potentially Affected</div>
          <div className="mt-1 font-mono text-lg font-semibold text-slate-100">
            {formatNumber(metrics.potentiallyAffectedPeople)}
          </div>
        </div>
        <div className="bg-[#0D131F] px-4 py-3">
          <div className="text-[11px] text-slate-400">Uncertain Detections</div>
          <div className="mt-1 font-mono text-lg font-semibold text-amber-300">
            {metrics.uncertainDetectionsCount} / {metrics.totalDetectionsCount}
          </div>
        </div>
        <div className="col-span-2 bg-[#0D131F] px-4 py-3 sm:col-span-1">
          <div className="text-[11px] text-slate-400">Verified Rescue Targets</div>
          <div className="mt-1 flex flex-wrap items-baseline justify-between gap-2">
            <span className="font-mono text-lg font-semibold text-emerald-300">
              {metrics.verifiedRescueTargetsCount}
            </span>
            <span className="font-mono text-[11px] text-slate-400">
              <span>Total Observations</span>: {metrics.totalObservations}
            </span>
          </div>
        </div>
      </section>

      {/* C. Geographical Intelligence (Primary Visual) + D. Immediate Priorities */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <div className="xl:col-span-7">
          <Panel
            title="Geographical Intelligence"
            subtitle="Interactive sector boundaries, uncertainty overlays, detection pins, and NBV corridors."
            action={
              selectedSector ? (
                <span className="font-mono text-[11px] text-slate-400">
                  Focus: <strong className="text-cyan-300">{selectedSector.code}</strong>
                </span>
              ) : null
            }
          >
            <TacticalMap
              center={mission.centerCoords}
              zoom={mission.defaultZoom}
              sectors={sectors}
              detections={detections}
              nbvRecommendations={nbvRecommendations}
              selectedSectorId={selectedSectorId}
              onSelectSector={onSelectSector}
              heightClassName="h-[300px] sm:h-[380px] xl:h-[460px]"
            />
          </Panel>
        </div>

        {/* D. Immediate Priorities + Expandable Evidence Drawer */}
        <div className="space-y-4 xl:col-span-5">
          <Panel
            title="Critical Investigation Zones"
            subtitle="Ranked by uncertainty × severity × population at stake; select a zone to inspect evidence or task reconnaissance."
          >
            <ul className="space-y-2">
              {immediatePriorities.map(({ zone, risk, zoneRec, topDet }, idx) => {
                const isSelected = zone.id === selectedSector?.id;

                return (
                  <li key={zone.id}>
                    <button
                      type="button"
                      onClick={() => onSelectSector(zone.id)}
                      aria-pressed={isSelected}
                      className={`w-full rounded border p-3 text-left transition-colors ${
                        isSelected
                          ? 'border-cyan-400/70 bg-[#121A2A]'
                          : 'border-[#1B2538] bg-[#090E18] hover:border-[#283650]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-cyan-300">
                            #{idx + 1} {zone.code}
                          </span>
                          <span className="text-xs font-medium text-slate-100">{zone.name}</span>
                        </div>
                        <StatusBadge
                          label={formatPriorityLabel(zone.investigationPriority)}
                          tone={priorityToTone(zone.investigationPriority)}
                        />
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                        <span>
                          Threat: {topDet?.label ?? formatUncertaintyDriver(zone.dominantDriver)}
                        </span>
                        <span className="font-mono text-[11px] text-amber-300">
                          {formatPct(zone.uncertaintyScore)} unc · Risk {risk.toFixed(1)}
                        </span>
                      </div>

                      <div className="mt-1 font-mono text-[11px] text-slate-400">
                        Action:{' '}
                        <span className="text-cyan-200">
                          {zoneRec
                            ? `${zoneRec.id} (${formatModalityLabel(zoneRec.recommendedModality)} · ${zoneRec.estimatedFlightMin}m)`
                            : 'Sector monitored'}
                        </span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>

            {/* Selected Zone Evidence & Investigation Details */}
            {selectedSector ? (
              <div className="mt-4 rounded border border-[#1B2538] bg-[#090E18] p-3.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h3 className="font-mono font-semibold text-slate-100">
                      {selectedSector.code} Evidence Brief
                    </h3>
                    <TruthStatusBadge
                      kind={
                        selectedSector.verificationStatus === 'verified' ? 'verified' : 'uncertain'
                      }
                    />
                  </div>
                  <span className="font-mono text-[10px] text-slate-400">
                    {formatCoords(selectedSector.centroid.lat, selectedSector.centroid.lng)}
                  </span>
                </div>

                <p className="mt-1.5 text-slate-300">{selectedSector.notes}</p>

                <div className="mt-2.5 flex flex-wrap gap-3 font-mono text-[11px] text-slate-400">
                  <span>Affected est.: {formatNumber(selectedSector.potentiallyAffectedPeople)}</span>
                  <span>Barrier: {formatUncertaintyDriver(selectedSector.dominantDriver)}</span>
                  <span>Detections: {selectedSectorDetections.length}</span>
                </div>

                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onInspectSector(selectedSector.id, 'uncertainty-intelligence')}
                    className="inline-flex items-center gap-1 rounded border border-[#283650] bg-[#121A2A] px-2.5 py-1 text-[11px] text-slate-200 hover:border-cyan-500/50"
                  >
                    <HelpCircle className="h-3 w-3 text-amber-300" aria-hidden="true" />
                    Why Uncertain?
                  </button>
                  <button
                    type="button"
                    onClick={() => onInspectSector(selectedSector.id, 'next-best-view')}
                    className="inline-flex items-center gap-1 rounded border border-cyan-500/50 bg-cyan-950/40 px-2.5 py-1 text-[11px] text-cyan-200 hover:bg-cyan-900/50"
                  >
                    <Compass className="h-3 w-3" aria-hidden="true" />
                    {selectedSectorNbv
                      ? `Open ${selectedSectorNbv.id} Plan`
                      : 'Plan Investigation'}
                  </button>
                </div>
              </div>
            ) : null}
          </Panel>
        </div>
      </div>

      {/* Recent Mission Activity + Progressive Disclosure Workflow Timeline */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Panel
          title="Recent AI Activity Log"
          subtitle="Latest uncertainty triggers and verification updates."
        >
          <ul className="divide-y divide-[#161F31]">
            {aiActivity.slice(0, 4).map((event) => (
              <li key={event.id} className="py-2.5 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-slate-400">
                      {formatUtcTime(event.timestampIso)}
                    </span>
                    <span className="font-mono text-cyan-300">{event.sectorCode}</span>
                    <span className="text-slate-400">· {event.agentRole}</span>
                  </div>
                  {event.confidenceDelta !== null ? (
                    <span
                      className={`font-mono ${
                        event.confidenceDelta >= 0 ? 'text-emerald-400' : 'text-amber-300'
                      }`}
                    >
                      {event.confidenceDelta >= 0 ? '+' : ''}
                      {(event.confidenceDelta * 100).toFixed(0)}% conf
                    </span>
                  ) : null}
                </div>
                <p className="mt-1 text-xs font-medium text-slate-100">{event.title}</p>
                <p className="mt-0.5 text-xs text-slate-400">{event.detail}</p>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel
          title="Mission Workflow Timeline"
          subtitle="Chronological operational progression from initial observation to rescue dispatch."
        >
          <ol className="space-y-3">
            {timeline.map((item) => (
              <li key={item.id} className="flex gap-3 border-l border-[#1B2538] pl-3.5">
                <div className="mt-1.5 shrink-0">
                  <span
                    className={`block h-2 w-2 rounded-full ${
                      item.status === 'completed'
                        ? 'bg-emerald-400'
                        : item.status === 'active'
                          ? 'bg-cyan-400'
                          : 'bg-slate-600'
                    }`}
                    aria-hidden="true"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-100">{item.title}</span>
                    <span className="font-mono text-[11px] text-slate-400">
                      {formatUtcTime(item.timestampIso)}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-400">{item.summary}</p>
                </div>
              </li>
            ))}
          </ol>
        </Panel>
      </div>
    </div>
  );
}
