import { useMemo, useState } from 'react';
import { Download, FileText } from 'lucide-react';
import { PageHeader, Panel, ProvenanceTag, StatusBadge } from '@/components/UiPrimitives';
import type { MissionMetrics } from '@/intelligence/uncertaintyEngine';
import type {
  AssessmentReport,
  MissionSummary,
  NextBestViewRecommendation,
} from '@/types/disaster';
import { formatNumber, formatPct, formatUtcDateTime } from '@/utils/formatters';

interface AssessmentReportsPageProps {
  mission: MissionSummary;
  metrics: MissionMetrics;
  reports: AssessmentReport[];
  nbvRecommendations: NextBestViewRecommendation[];
}

export function AssessmentReportsPage({
  mission,
  metrics,
  reports,
  nbvRecommendations,
}: AssessmentReportsPageProps) {
  const [classificationFilter, setClassificationFilter] = useState<string>('ALL');
  const [selectedReportId, setSelectedReportId] = useState<string>(reports[0]?.id ?? '');

  const filteredReports = useMemo(
    () =>
      reports.filter(
        (r) => classificationFilter === 'ALL' || r.classification === classificationFilter,
      ),
    [reports, classificationFilter],
  );

  const activeReport =
    filteredReports.find((r) => r.id === selectedReportId) ?? filteredReports[0] ?? null;

  function buildMarkdownSitrep(report: AssessmentReport): string {
    return [
      `# ${report.title}`,
      ``,
      `- **Mission:** ${mission.codename} (${mission.missionId})`,
      `- **Generated:** ${formatUtcDateTime(report.generatedAtIso)}`,
      `- **Provenance:** ${report.provenance === 'sample_demonstration' ? 'Sample Demonstration Dataset' : report.provenance}`,
      `- **Potentially Affected Population:** ${formatNumber(metrics.potentiallyAffectedPeople)}`,
      `- **Uncertain Detections:** ${metrics.uncertainDetectionsCount} / ${metrics.totalDetectionsCount} (Mean Uncertainty: ${formatPct(metrics.meanUncertainty)})`,
      ``,
      `## Executive Summary`,
      report.executiveSummary,
      ``,
      `## Key Findings`,
      ...report.keyFindings.map((f) => `- ${f}`),
      ``,
      `## Recommended Next Aerial Captures`,
      ...report.recommendedNextCaptures.map((c) => `- ${c}`),
      ``,
      `## Current NBV Tasking Snapshot`,
      ...nbvRecommendations.map(
        (n) =>
          `- **${n.id}** (${n.sectorCode}): ${n.targetName} [${n.status.toUpperCase()}] — ${formatPct(n.currentUncertainty)} -> ${formatPct(n.expectedUncertaintyAfter)}`,
      ),
    ].join('\n');
  }

  function triggerDownload(filename: string, content: string, mimeType: string) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        stageTag="05 · RESPONSE — SITUATIONAL INTELLIGENCE REPORTS"
        title="Assessment Reports"
        description="Exportable, provenance-tagged situational intelligence briefs (SITREPs) documenting verified evidence, epistemic uncertainty audits, and Next-Best-View tasking."
        context={<ProvenanceTag provenance="sample_demonstration" />}
        actions={
          <div className="w-full sm:w-auto">
            <label htmlFor="report-classification-filter" className="sr-only">
              Filter reports by classification
            </label>
            <select
              id="report-classification-filter"
              value={classificationFilter}
              onChange={(e) => setClassificationFilter(e.target.value)}
              className="w-full rounded border border-[#283650] bg-[#0D131F] px-2.5 py-1.5 text-xs text-slate-200 focus-visible:outline-2 focus-visible:outline-cyan-400 sm:w-auto"
            >
              <option value="ALL">All Report Types</option>
              <option value="OPERATIONAL_BRIEF">Operational Briefs</option>
              <option value="UNCERTAINTY_AUDIT">Uncertainty Audits</option>
              <option value="RESCUE_PRIORITY_BRIEF">Rescue Priority Briefs</option>
            </select>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="xl:col-span-4">
          <Panel
            title="Generated Briefs"
            subtitle={`${filteredReports.length} archived reports`}
          >
            {filteredReports.length === 0 ? (
              <p className="text-xs text-slate-400">
                No archived reports match the selected classification.
              </p>
            ) : (
              <ul className="space-y-2">
                {filteredReports.map((rep) => {
                  const isActive = rep.id === activeReport?.id;
                  return (
                    <li key={rep.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedReportId(rep.id)}
                        aria-current={isActive ? 'true' : undefined}
                        className={`w-full rounded border p-3 text-left transition-colors ${
                          isActive
                            ? 'border-cyan-400/70 bg-[#11192C]'
                            : 'border-[#1C273E] bg-[#080D1A] hover:border-[#293856]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[10px] text-cyan-300">{rep.id}</span>
                          <StatusBadge label={rep.classification.replace('_', ' ')} tone="neutral" />
                        </div>
                        <div className="mt-1 text-xs font-medium text-slate-100">{rep.title}</div>
                        <div className="mt-1 font-mono text-[10px] text-slate-400">
                          {formatUtcDateTime(rep.generatedAtIso)}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
        </div>

        <div className="xl:col-span-8">
          {activeReport ? (
            <Panel
              title={activeReport.title}
              subtitle={`${activeReport.authorAgent} · ${formatUtcDateTime(activeReport.generatedAtIso)}`}
              action={
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      triggerDownload(
                        `${activeReport.id}.md`,
                        buildMarkdownSitrep(activeReport),
                        'text/markdown',
                      )
                    }
                    className="inline-flex items-center gap-1 rounded border border-[#293856] bg-[#11192C] px-2.5 py-1 text-[11px] text-slate-200 hover:border-cyan-500/60"
                  >
                    <Download className="h-3 w-3" aria-hidden="true" />
                    Export MD
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      triggerDownload(
                        `${activeReport.id}.json`,
                        JSON.stringify({ mission, metrics, report: activeReport }, null, 2),
                        'application/json',
                      )
                    }
                    className="inline-flex items-center gap-1 rounded border border-cyan-500/50 bg-cyan-950/40 px-2.5 py-1 text-[11px] text-cyan-200 hover:bg-cyan-900/50"
                  >
                    <FileText className="h-3 w-3" aria-hidden="true" />
                    Export JSON
                  </button>
                </div>
              }
            >
              <div className="space-y-4 text-xs">
                <div className="rounded border border-[#1C273E] bg-[#080D1A] p-3.5">
                  <h3 className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
                    Executive Summary
                  </h3>
                  <p className="mt-1.5 leading-relaxed text-slate-200">
                    {activeReport.executiveSummary}
                  </p>
                </div>

                <div>
                  <h3 className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
                    Key Verified & Epistemic Findings
                  </h3>
                  <ul className="mt-2 space-y-1.5">
                    {activeReport.keyFindings.map((finding, i) => (
                      <li
                        key={i}
                        className="rounded border border-[#1C273E] bg-[#080D1A] px-3 py-2 text-slate-300"
                      >
                        {finding}
                      </li>
                    ))}
                  </ul>
                </div>

                <div>
                  <h3 className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
                    Recommended Next Aerial Captures
                  </h3>
                  <ul className="mt-2 space-y-1.5">
                    {activeReport.recommendedNextCaptures.map((rec, i) => (
                      <li
                        key={i}
                        className="rounded border border-cyan-500/25 bg-cyan-950/15 px-3 py-2 font-mono text-[11px] text-cyan-200"
                      >
                        {rec}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </Panel>
          ) : null}
        </div>
      </div>
    </div>
  );
}
