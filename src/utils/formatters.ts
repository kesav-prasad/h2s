import type {
  AccessStatus,
  InvestigationPriority,
  SensorModality,
  UncertaintyDriver,
  WorkflowStage,
} from '@/types/disaster';

export const WORKFLOW_STAGES: {
  id: WorkflowStage;
  label: string;
  shortLabel: string;
  description: string;
}[] = [
  {
    id: 'observe',
    label: 'Observe',
    shortLabel: '01 Observe',
    description: 'Ingest satellite, SAR, and initial high-altitude UAV passes.',
  },
  {
    id: 'detect',
    label: 'Detect',
    shortLabel: '02 Detect',
    description: 'Identify structural damage, thermal signatures, and flood extents.',
  },
  {
    id: 'assess_uncertainty',
    label: 'Assess Uncertainty',
    shortLabel: '03 Uncertainty',
    description: 'Quantify epistemic blind spots from occlusion, cloud, or sensor conflict.',
  },
  {
    id: 'investigate',
    label: 'Investigate',
    shortLabel: '04 Investigate',
    description: 'Task Next-Best-View oblique UAV or SAR re-captures on ambiguous zones.',
  },
  {
    id: 'reassess',
    label: 'Reassess',
    shortLabel: '05 Reassess',
    description: 'Fuse new evidence against Disaster Memory to update confidence.',
  },
  {
    id: 'prioritise_rescue',
    label: 'Prioritise Rescue',
    shortLabel: '06 Rescue',
    description: 'Commit SAR and medical teams to verified high-impact targets.',
  },
];

const NUMBER_FORMATTER = new Intl.NumberFormat('en-US');

export function formatNumber(value: number): string {
  return NUMBER_FORMATTER.format(Math.round(value));
}

export function formatPct(ratio: number, decimals = 0): string {
  return `${(ratio * 100).toFixed(decimals)}%`;
}

export function formatCoords(lat: number, lng: number): string {
  const latDir = lat >= 0 ? 'N' : 'S';
  const lngDir = lng >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(4)}° ${latDir}, ${Math.abs(lng).toFixed(4)}° ${lngDir}`;
}

export function formatUtcTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return `${date.toISOString().slice(11, 16)} UTC`;
}

export function formatUtcDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return `${date.toISOString().slice(0, 10)} ${date.toISOString().slice(11, 16)}Z`;
}

export function formatModalityLabel(modality: SensorModality): string {
  const map: Record<SensorModality, string> = {
    EO_OPTICAL: 'EO Optical',
    THERMAL_IR: 'Thermal IR',
    SAR_RADAR: 'SAR Radar',
    OBLIQUE_UAV: 'Oblique UAV',
    LIDAR: 'LiDAR',
  };
  return map[modality];
}

export function formatUncertaintyDriver(driver: UncertaintyDriver): string {
  const map: Record<UncertaintyDriver, string> = {
    cloud_occlusion: 'Cloud Occlusion',
    canopy_cover: 'Canopy Cover',
    thermal_ambiguity: 'Thermal Ambiguity',
    structural_shadow: 'Structural Shadow',
    smoke_plume: 'Smoke Plume',
    multi_pass_conflict: 'Multi-Pass Conflict',
    temporal_decay: 'Temporal Decay',
  };
  return map[driver];
}

export function formatPriorityLabel(priority: InvestigationPriority): string {
  const map: Record<InvestigationPriority, string> = {
    critical: 'CRITICAL',
    high: 'HIGH',
    elevated: 'ELEVATED',
    verified: 'VERIFIED',
  };
  return map[priority];
}

export function formatAccessLabel(status: AccessStatus): string {
  const map: Record<AccessStatus, string> = {
    blocked: 'Blocked',
    restricted: 'Restricted',
    passable: 'Passable',
    unknown: 'Unverified Route',
  };
  return map[status];
}
