export type WorkflowStage =
  | 'observe'
  | 'detect'
  | 'assess_uncertainty'
  | 'investigate'
  | 'reassess'
  | 'prioritise_rescue';

export type SensorModality =
  | 'EO_OPTICAL'
  | 'THERMAL_IR'
  | 'SAR_RADAR'
  | 'OBLIQUE_UAV'
  | 'LIDAR';

export type UncertaintyDriver =
  | 'cloud_occlusion'
  | 'canopy_cover'
  | 'thermal_ambiguity'
  | 'structural_shadow'
  | 'smoke_plume'
  | 'multi_pass_conflict'
  | 'temporal_decay';

export type InvestigationPriority = 'critical' | 'high' | 'elevated' | 'verified';

export type VerificationState = 'uncertain' | 'investigating' | 'confirmed' | 'cleared';

export type AccessStatus = 'blocked' | 'restricted' | 'passable' | 'unknown';

export type DataProvenance = 'sample_demonstration' | 'gemini_live' | 'firebase_live';

export type PageId =
  | 'mission-control'
  | 'image-intelligence'
  | 'disaster-memory'
  | 'uncertainty-intelligence'
  | 'next-best-view'
  | 'rescue-intelligence'
  | 'resource-simulator'
  | 'assessment-reports';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface MissionSummary {
  missionId: string;
  codename: string;
  eventType: string;
  region: string;
  severityIndex: number; // 0 - 10
  categoryLabel: string;
  status: 'ACTIVE_RESPONSE' | 'MONITORING' | 'STAND_DOWN';
  activeStage: WorkflowStage;
  startedAtIso: string;
  lastSyncIso: string;
  centerCoords: LatLng;
  defaultZoom: number;
  provenance: DataProvenance;
}

export interface DisasterSector {
  id: string;
  code: string;
  name: string;
  centroid: LatLng;
  polygonCoords: LatLng[];
  estimatedPopulation: number;
  potentiallyAffectedPeople: number;
  uncertaintyScore: number; // 0 - 1
  hazardSeverity: number; // 0 - 10
  investigationPriority: InvestigationPriority;
  verificationStatus: 'unverified' | 'partial' | 'verified';
  dominantDriver: UncertaintyDriver;
  passCount: number;
  lastObservedIso: string;
  accessRouteStatus: AccessStatus;
  notes: string;
}

export interface AerialObservation {
  id: string;
  sectorId: string;
  sectorCode: string;
  capturedAtIso: string;
  platformId: string;
  modality: SensorModality;
  altitudeMeters: number;
  gimbalAngleDeg: number;
  cloudCoverPct: number;
  resolutionCm: number;
  summary: string;
  provenance: DataProvenance;
}

export interface BoundingBoxPct {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DetectionRecord {
  id: string;
  observationId: string;
  sectorId: string;
  sectorCode: string;
  label: string;
  category:
    | 'structural_collapse'
    | 'trapped_persons'
    | 'flood_inundation'
    | 'bridge_damage'
    | 'thermal_hotspot'
    | 'road_obstruction';
  confidence: number; // 0 - 1
  epistemicUncertainty: number; // 0 - 1
  uncertaintyDriver: UncertaintyDriver;
  potentiallyAffected: number;
  boundingBox: BoundingBoxPct;
  coords: LatLng;
  verificationState: VerificationState;
  rationale: string;
  provenance: DataProvenance;
}

export interface NextBestViewRecommendation {
  id: string;
  sectorId: string;
  sectorCode: string;
  targetName: string;
  targetCoords: LatLng;
  recommendedModality: SensorModality;
  recommendedAngleDeg: number;
  recommendedAltitudeM: number;
  currentUncertainty: number; // 0 - 1
  expectedUncertaintyAfter: number; // 0 - 1
  expectedInfoGain: number; // 0 - 1
  affectedPeopleAtStake: number;
  estimatedFlightMin: number;
  batteryCostPct: number;
  priorityRank: number;
  status: 'recommended' | 'queued' | 'in_flight' | 'completed';
  rationale: string;
  flightWaypoints: LatLng[];
  provenance: DataProvenance;
}

export interface RescueTarget {
  id: string;
  sectorId: string;
  sectorCode: string;
  title: string;
  coords: LatLng;
  peopleAtRisk: number;
  severityScore: number; // 0 - 10
  verificationConfidence: number; // 0 - 1
  requiresInvestigationFirst: boolean;
  accessStatus: AccessStatus;
  assignedUnit: string | null;
  etaMinutes: number | null;
  medicalNeed: 'critical_trauma' | 'evacuation_boat' | 'vertical_extraction' | 'supply_drop';
  rationale: string;
  provenance: DataProvenance;
}

export interface AIActivityEvent {
  id: string;
  timestampIso: string;
  stage: WorkflowStage;
  agentRole: string;
  title: string;
  detail: string;
  sectorCode: string;
  confidenceDelta: number | null;
  provenance: DataProvenance;
}

export interface MissionTimelineEntry {
  id: string;
  timestampIso: string;
  stage: WorkflowStage;
  title: string;
  summary: string;
  observationCount: number;
  uncertaintyAvg: number;
  status: 'completed' | 'active' | 'pending';
}

export interface DisasterMemoryRecord {
  id: string;
  sectorId: string;
  sectorCode: string;
  assetName: string;
  infrastructureType: 'hospital' | 'bridge' | 'substation' | 'shelter' | 'residential_block' | 'road_artery';
  baselineDate: string;
  postEventDate: string;
  baselineState: string;
  currentObservedState: string;
  deltaConfidence: number;
  changeSummary: string;
  sourceObservationIds: string[];
  provenance: DataProvenance;
}

export interface SimulationParams {
  availableUavs: number;
  rescueTeams: number;
  uavEnduranceMin: number;
  uncertaintyThreshold: number; // 0.1 - 0.8
  weatherDegradationPct: number; // 0 - 60
}

export interface SimulationSectorProjection {
  sectorCode: string;
  sectorName: string;
  initialUncertainty: number;
  projectedUncertainty: number;
  sortieEtaMin: number;
  rescueCoveragePct: number;
}

export interface SimulationResult {
  totalFlightMinutesRequired: number;
  sortiesNeeded: number;
  missionWaves: number;
  estimatedClearanceHours: number;
  meanUncertaintyBefore: number;
  meanUncertaintyAfter: number;
  uncertaintyReductionPct: number;
  verifiedRescueCapacityPct: number;
  bottleneckWarning: string | null;
  sectorProjections: SimulationSectorProjection[];
}

export interface AssessmentReport {
  id: string;
  generatedAtIso: string;
  title: string;
  classification: 'OPERATIONAL_BRIEF' | 'UNCERTAINTY_AUDIT' | 'RESCUE_PRIORITY_BRIEF';
  authorAgent: string;
  provenance: DataProvenance;
  executiveSummary: string;
  keyFindings: string[];
  recommendedNextCaptures: string[];
  sectorIdsCovered: string[];
}

export interface IntegrationStatus {
  dataMode: 'sample' | 'hybrid';
  geminiBackendReachable: boolean;
  geminiConfigured: boolean;
  firebaseConfigured: boolean;
  lastCheckedIso: string | null;
  message: string;
}

export interface NormalizedBoundingBox {
  x: number; // 0 - 1000
  y: number; // 0 - 1000
  width: number; // 0 - 1000
  height: number; // 0 - 1000
}

export type GeminiObservationSeverity = 'low' | 'moderate' | 'high' | 'critical';

export interface GeminiStructuredObservation {
  object_class: string;
  description: string;
  confidence: number; // 0 - 1
  severity: GeminiObservationSeverity;
  bounding_box: NormalizedBoundingBox;
  uncertainty_reasons: string[];
  requires_verification: boolean;
}

export interface GeminiMultimodalPayload {
  scene_summary: string;
  disaster_type: string;
  observations: GeminiStructuredObservation[];
  critical_zones: string[];
  recommended_investigations: string[];
  limitations: string[];
}

export interface BackendAnalysisTimings {
  validationMs: number;
  cacheLookupMs: number;
  geminiApiMs: number;
  jsonParseValidationMs: number;
  totalBackendMs: number;
  cacheHit: boolean;
}

export interface LifecyclePerformanceReport {
  imageSelectionMs: number;
  preprocessingMs: number;
  uploadAndNetworkMs: number;
  validationMs: number;
  geminiApiMs: number;
  jsonParseValidationMs: number;
  frontendRenderMs: number;
  totalEndToEndMs: number;
  cacheHit: boolean;
  cacheLayer: 'none' | 'client' | 'server';
  originalBytes: number;
  processedBytes: number;
  originalDimensions: { width: number; height: number } | null;
  processedDimensions: { width: number; height: number } | null;
  wasRecompressed: boolean;
}

export type AnalysisStage =
  | 'idle'
  | 'preparing'
  | 'uploading'
  | 'analyzing'
  | 'validating'
  | 'building_report'
  | 'complete'
  | 'error'
  | 'cancelled';

export interface GeminiMultimodalAnalysisResult {
  analysisId: string;
  sectorCode: string;
  modality: SensorModality;
  fileName: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  fileSizeBytes: number;
  model: string;
  generatedAtIso: string;
  provenance: 'gemini_live';
  cacheHit?: boolean;
  timings?: BackendAnalysisTimings;
  analysis: GeminiMultimodalPayload;
}

export interface UncertaintyAssessmentSummary {
  lowConfidenceDetections: GeminiStructuredObservation[];
  occludedRegions: GeminiStructuredObservation[];
  ambiguousObjects: GeminiStructuredObservation[];
  conflictingObservations: GeminiStructuredObservation[];
  areasRequiringAdditionalImagery: string[];
  overallUncertaintyScore: number; // 0 - 1
  dominantDriver: UncertaintyDriver;
}

export interface DeterministicNbvTarget {
  rank: number;
  id: string;
  sectorId: string;
  sectorCode: string;
  targetName: string;
  objectClass: string;
  targetCoords: LatLng; // Grounded in known sector telemetry, never invented by Gemini
  recommendedModality: SensorModality;
  recommendedAngleDeg: number;
  recommendedAltitudeM: number;
  uncertaintyScore: number; // 0 - 1
  humanPresenceFactor: number; // 0 - 1
  severityScore: number; // 0 - 10
  expectedInfoGain: number; // 0 - 1
  estimatedFlightMin: number;
  batteryCostPct: number;
  priorityScore: number;
  rationale: string;
  provenance: DataProvenance;
}
