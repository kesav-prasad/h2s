import { useId, type ReactNode } from 'react';
import { WORKFLOW_STAGES } from '@/utils/formatters';
import type { DataProvenance, InvestigationPriority, PageId, WorkflowStage } from '@/types/disaster';

interface PageHeaderProps {
  title: string;
  description: string;
  stageTag?: string;
  context?: ReactNode;
  actions?: ReactNode;
}

export function PageHeader({ title, description, stageTag, context, actions }: PageHeaderProps) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#1B2538] pb-4">
      <div className="min-w-0 space-y-1">
        {stageTag ? (
          <div className="font-mono text-[11px] font-medium tracking-wide text-cyan-400">
            {stageTag}
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-semibold tracking-tight text-slate-50">{title}</h1>
          {context}
        </div>
        <p className="text-sm text-slate-400">{description}</p>
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

interface PanelProps {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function Panel({ title, subtitle, action, children, className = '' }: PanelProps) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className={`flex flex-col rounded-md border border-[#1B2538] bg-[#0D131F] ${className}`}
    >
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1B2538] px-4 py-3">
        <div className="min-w-0">
          <h2 id={headingId} className="text-sm font-medium text-slate-100">
            {title}
          </h2>
          {subtitle ? <p className="mt-0.5 text-xs text-slate-400">{subtitle}</p> : null}
        </div>
        {action ? <div className="max-w-full">{action}</div> : null}
      </header>
      <div className="flex-1 p-4">{children}</div>
    </section>
  );
}

interface MetricReadoutProps {
  label: string;
  value: string | number;
  unit?: string;
  subline: string;
  tone?: 'neutral' | 'cyan' | 'amber' | 'red' | 'emerald';
}

export function MetricReadout({
  label,
  value,
  unit,
  subline,
  tone = 'neutral',
}: MetricReadoutProps) {
  const valueColor: Record<NonNullable<MetricReadoutProps['tone']>, string> = {
    neutral: 'text-slate-100',
    cyan: 'text-cyan-300',
    amber: 'text-amber-300',
    red: 'text-red-400',
    emerald: 'text-emerald-300',
  };

  return (
    <div className="rounded-md border border-[#1B2538] bg-[#0D131F] px-4 py-3">
      <div className="text-xs font-medium text-slate-400">{label}</div>
      <div className="mt-1 flex items-baseline gap-1.5">
        <span className={`font-mono text-xl font-semibold tracking-tight ${valueColor[tone]}`}>
          {value}
        </span>
        {unit ? <span className="font-mono text-xs text-slate-400">{unit}</span> : null}
      </div>
      <div className="mt-0.5 text-xs text-slate-400">{subline}</div>
    </div>
  );
}

interface StatusBadgeProps {
  label: string;
  tone?: 'neutral' | 'cyan' | 'amber' | 'red' | 'emerald';
}

export function StatusBadge({ label, tone = 'neutral' }: StatusBadgeProps) {
  const toneClasses: Record<NonNullable<StatusBadgeProps['tone']>, string> = {
    neutral: 'border-[#25324A] bg-[#121A2A] text-slate-300',
    cyan: 'border-cyan-500/35 bg-cyan-950/35 text-cyan-300',
    amber: 'border-amber-500/35 bg-amber-950/35 text-amber-300',
    red: 'border-red-500/40 bg-red-950/40 text-red-300',
    emerald: 'border-emerald-500/35 bg-emerald-950/35 text-emerald-300',
  };

  return (
    <span
      className={`inline-flex items-center rounded border px-2 py-0.5 font-mono text-[11px] font-medium ${toneClasses[tone]}`}
    >
      {label}
    </span>
  );
}

export function priorityToTone(
  priority: InvestigationPriority,
): 'red' | 'amber' | 'cyan' | 'emerald' {
  switch (priority) {
    case 'critical':
      return 'red';
    case 'high':
      return 'amber';
    case 'elevated':
      return 'cyan';
    case 'verified':
      return 'emerald';
  }
}

export function ProvenanceTag({ provenance }: { provenance: DataProvenance }) {
  if (provenance === 'gemini_live') {
    return <StatusBadge label="Gemini Live" tone="cyan" />;
  }
  if (provenance === 'firebase_live') {
    return <StatusBadge label="Firebase Live" tone="emerald" />;
  }
  return <StatusBadge label="Sample Data" tone="neutral" />;
}

export function TruthStatusBadge({
  kind,
}: {
  kind: 'verified' | 'uncertain' | 'simulated';
}) {
  if (kind === 'verified') {
    return <StatusBadge label="Verified Evidence" tone="emerald" />;
  }
  if (kind === 'uncertain') {
    return <StatusBadge label="Uncertain" tone="amber" />;
  }
  return <StatusBadge label="Simulated" tone="cyan" />;
}

export const OPERATIONAL_LOOP_STAGES: {
  id: 'situation' | 'evidence' | 'confidence' | 'investigation' | 'response';
  step: string;
  label: string;
  question: string;
  targetPage: PageId;
  pages: PageId[];
}[] = [
  {
    id: 'situation',
    step: '01',
    label: 'Situation',
    question: 'What is happening?',
    targetPage: 'mission-control',
    pages: ['mission-control'],
  },
  {
    id: 'evidence',
    step: '02',
    label: 'Evidence',
    question: 'What have we detected?',
    targetPage: 'image-intelligence',
    pages: ['image-intelligence', 'disaster-memory'],
  },
  {
    id: 'confidence',
    step: '03',
    label: 'Confidence',
    question: 'How certain are we?',
    targetPage: 'uncertainty-intelligence',
    pages: ['uncertainty-intelligence'],
  },
  {
    id: 'investigation',
    step: '04',
    label: 'Investigation',
    question: 'What should we inspect next?',
    targetPage: 'next-best-view',
    pages: ['next-best-view'],
  },
  {
    id: 'response',
    step: '05',
    label: 'Response',
    question: 'Where should rescue go?',
    targetPage: 'rescue-intelligence',
    pages: ['rescue-intelligence', 'resource-simulator', 'assessment-reports'],
  },
];

export function FiveStageLoopBar({
  activePage,
  onSelectPage,
}: {
  activePage: PageId;
  onSelectPage: (page: PageId) => void;
}) {
  return (
    <nav aria-label="Five-stage operational workflow" className="max-w-full overflow-x-auto">
      <ol className="flex min-w-max items-center gap-1 px-0.5 py-1">
        {OPERATIONAL_LOOP_STAGES.map((stage, idx) => {
          const isActive = stage.pages.includes(activePage);
          return (
            <li key={stage.id} className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onSelectPage(stage.targetPage)}
                title={stage.question}
                aria-current={isActive ? 'step' : undefined}
                className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-cyan-400 ${
                  isActive
                    ? 'border border-cyan-500/50 bg-cyan-950/40 font-medium text-cyan-200'
                    : 'text-slate-400 hover:bg-[#121A2A] hover:text-slate-200'
                }`}
              >
                <span
                  className={`font-mono text-[10px] ${
                    isActive ? 'text-cyan-300' : 'text-slate-400'
                  }`}
                >
                  {stage.step}
                </span>
                <span>{stage.label}</span>
              </button>
              {idx < OPERATIONAL_LOOP_STAGES.length - 1 ? (
                <span className="text-[11px] text-slate-700" aria-hidden="true">
                  →
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

interface WorkflowPipelineBarProps {
  activeStage: WorkflowStage;
}

export function WorkflowPipelineBar({ activeStage }: WorkflowPipelineBarProps) {
  const activeIdx = WORKFLOW_STAGES.findIndex((s) => s.id === activeStage);

  return (
    <nav aria-label="Core Intelligence Workflow" className="overflow-x-auto">
      <ol className="flex min-w-max items-center gap-1.5">
        {WORKFLOW_STAGES.map((stage, idx) => {
          const isActive = stage.id === activeStage;
          const isComplete = idx < activeIdx;
          return (
            <li key={stage.id} className="flex items-center gap-1.5">
              <span
                className={`inline-flex items-center gap-1.5 rounded px-2 py-1 font-mono text-[11px] ${
                  isActive
                    ? 'border border-cyan-500/50 bg-cyan-950/40 text-cyan-200'
                    : isComplete
                      ? 'text-slate-300'
                      : 'text-slate-400'
                }`}
                title={stage.description}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    isActive
                      ? 'bg-cyan-400'
                      : isComplete
                        ? 'bg-emerald-400/80'
                        : 'bg-slate-700'
                  }`}
                  aria-hidden="true"
                />
                <span>{stage.label}</span>
              </span>
              {idx < WORKFLOW_STAGES.length - 1 ? (
                <span className="text-[11px] text-slate-700" aria-hidden="true">
                  /
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
