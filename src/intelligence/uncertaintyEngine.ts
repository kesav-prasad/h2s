import { computeRouteDistanceKm, estimateSortieMinutes } from '@/geospatial/geoUtils';
import type {
  DetectionRecord,
  DeterministicNbvTarget,
  DisasterSector,
  GeminiMultimodalAnalysisResult,
  GeminiObservationSeverity,
  GeminiStructuredObservation,
  LatLng,
  NextBestViewRecommendation,
  RescueTarget,
  SensorModality,
  SimulationParams,
  SimulationResult,
  UncertaintyAssessmentSummary,
  UncertaintyDriver,
} from '@/types/disaster';

export interface MissionMetrics {
  totalObservations: number;
  potentiallyAffectedPeople: number;
  uncertainDetectionsCount: number;
  totalDetectionsCount: number;
  criticalInvestigationZonesCount: number;
  meanUncertainty: number;
  verifiedRescueTargetsCount: number;
  heldForReconTargetsCount: number;
}

/**
 * Computes reconciled mission metrics directly from underlying records.
 * Ensures KPIs always match table and sector sums.
 */
export function computeMissionMetrics(
  observationCount: number,
  sectors: DisasterSector[],
  detections: DetectionRecord[],
  rescueTargets: RescueTarget[],
  uncertaintyThreshold = 0.5,
): MissionMetrics {
  let potentiallyAffectedPeople = 0;
  let criticalInvestigationZonesCount = 0;
  let totalUncertainty = 0;

  for (const s of sectors) {
    potentiallyAffectedPeople += s.potentiallyAffectedPeople;
    totalUncertainty += s.uncertaintyScore;
    if (s.investigationPriority === 'critical' || s.investigationPriority === 'high') {
      criticalInvestigationZonesCount += 1;
    }
  }

  let uncertainDetectionsCount = 0;
  for (const d of detections) {
    if (d.epistemicUncertainty >= uncertaintyThreshold || d.verificationState === 'uncertain') {
      uncertainDetectionsCount += 1;
    }
  }

  let verifiedRescueTargetsCount = 0;
  let heldForReconTargetsCount = 0;
  for (const t of rescueTargets) {
    if (t.requiresInvestigationFirst) {
      heldForReconTargetsCount += 1;
    } else {
      verifiedRescueTargetsCount += 1;
    }
  }

  const meanUncertainty = sectors.length > 0 ? totalUncertainty / sectors.length : 0;

  return {
    totalObservations: observationCount,
    potentiallyAffectedPeople,
    uncertainDetectionsCount,
    totalDetectionsCount: detections.length,
    criticalInvestigationZonesCount,
    meanUncertainty: Math.round(meanUncertainty * 100) / 100,
    verifiedRescueTargetsCount,
    heldForReconTargetsCount,
  };
}

/**
 * Ranks sectors by epistemic risk: uncertainty × severity × log10(affected + 10).
 */
export function computeSectorRiskIndex(sector: DisasterSector): number {
  const popWeight = Math.log10(Math.max(10, sector.potentiallyAffectedPeople) + 10);
  return Math.round(sector.uncertaintyScore * sector.hazardSeverity * popWeight * 10) / 10;
}

export function rankSectorsByInvestigationNeed(sectors: DisasterSector[]): DisasterSector[] {
  return sectors
    .map((sector) => ({ sector, risk: computeSectorRiskIndex(sector) }))
    .sort((a, b) => b.risk - a.risk)
    .map((entry) => entry.sector);
}

/**
 * Aggregates uncertainty breakdown by root driver across detections.
 */
export interface DriverBreakdownItem {
  driver: UncertaintyDriver;
  count: number;
  avgUncertainty: number;
  affectedPeople: number;
}

export function aggregateUncertaintyDrivers(
  detections: DetectionRecord[],
): DriverBreakdownItem[] {
  const grouped = new Map<
    UncertaintyDriver,
    { count: number; totalUnc: number; affectedPeople: number }
  >();

  for (const det of detections) {
    const existing = grouped.get(det.uncertaintyDriver) ?? {
      count: 0,
      totalUnc: 0,
      affectedPeople: 0,
    };
    existing.count += 1;
    existing.totalUnc += det.epistemicUncertainty;
    existing.affectedPeople += det.potentiallyAffected;
    grouped.set(det.uncertaintyDriver, existing);
  }

  return Array.from(grouped.entries())
    .map(([driver, data]) => ({
      driver,
      count: data.count,
      avgUncertainty: Math.round((data.totalUnc / data.count) * 100) / 100,
      affectedPeople: data.affectedPeople,
    }))
    .sort((a, b) => b.avgUncertainty * b.count - a.avgUncertainty * a.count);
}

/**
 * Ranks Next-Best-View captures by information gain per flight minute weighted by population at stake.
 */
export function scoreNbvEfficiency(rec: NextBestViewRecommendation): number {
  const popFactor = Math.log10(Math.max(10, rec.affectedPeopleAtStake) + 10);
  const gainPerMin = rec.expectedInfoGain / Math.max(1, rec.estimatedFlightMin);
  return Math.round(gainPerMin * popFactor * 1000) / 10;
}

export function inferUncertaintyDriverFromReasons(reasons: string[]): UncertaintyDriver {
  const joined = reasons.join(' ').toLowerCase();
  if (/cloud|stratus|overcast|fog/.test(joined)) return 'cloud_occlusion';
  if (/canopy|foliage|tree|vegetation/.test(joined)) return 'canopy_cover';
  if (/smoke|plume|haze|ash/.test(joined)) return 'smoke_plume';
  if (/thermal|heat|emissivity|ir/.test(joined)) return 'thermal_ambiguity';
  if (/shadow|dark|low light|contrast|glare/.test(joined)) return 'structural_shadow';
  if (/conflict|contradict|inconsistent|mismatch|diverg/.test(joined)) {
    return 'multi_pass_conflict';
  }
  return 'temporal_decay';
}

function observationTextBlob(obs: GeminiStructuredObservation): string {
  return `${obs.object_class} ${obs.description} ${obs.uncertainty_reasons.join(' ')}`.toLowerCase();
}

export function computeObservationEpistemicUncertainty(obs: GeminiStructuredObservation): number {
  const base = 1 - Math.max(0, Math.min(1, obs.confidence));
  const reasonBonus = Math.min(0.18, obs.uncertainty_reasons.length * 0.06);
  const verificationBonus = obs.requires_verification ? 0.06 : 0;
  return Math.round(Math.min(0.98, base + reasonBonus + verificationBonus) * 100) / 100;
}

/**
 * Bridges real Gemini multimodal observations into LIFELINE's Uncertainty Engine.
 * Identifies low-confidence detections, occluded regions, ambiguous objects,
 * conflicting observations, and areas requiring additional imagery.
 */
export function assessGeminiAnalysisUncertainty(
  result: GeminiMultimodalAnalysisResult,
): UncertaintyAssessmentSummary {
  const observations = result.analysis.observations;
  const lowConfidenceDetections: GeminiStructuredObservation[] = [];
  const occludedRegions: GeminiStructuredObservation[] = [];
  const ambiguousObjects: GeminiStructuredObservation[] = [];
  const conflictingObservations: GeminiStructuredObservation[] = [];

  const areaSet = new Set<string>();
  for (const inv of result.analysis.recommended_investigations) {
    const trimmed = inv.trim();
    if (trimmed) areaSet.add(trimmed);
  }
  for (const zone of result.analysis.critical_zones) {
    const trimmed = zone.trim();
    if (trimmed) areaSet.add(trimmed);
  }

  const allReasons: string[] = [];
  let totalObsUncertainty = 0;

  for (const obs of observations) {
    const blob = observationTextBlob(obs);
    const isLowConfidence = obs.confidence < 0.65;

    if (isLowConfidence) {
      lowConfidenceDetections.push(obs);
    }
    if (/occlud|obscur|cloud|canopy|foliage|smoke|shadow|blocked|hidden|cover/.test(blob)) {
      occludedRegions.push(obs);
    }
    if (
      obs.requires_verification ||
      /ambig|unclear|blur|indistinct|unverified|possible|suspected|low resolution|oblique/.test(blob)
    ) {
      ambiguousObjects.push(obs);
    }
    if (/conflict|contradict|inconsistent|mismatch|diverg|competing/.test(blob)) {
      conflictingObservations.push(obs);
    }
    if (isLowConfidence || obs.requires_verification) {
      areaSet.add(`${obs.object_class}: ${obs.description}`);
    }

    for (const reason of obs.uncertainty_reasons) {
      allReasons.push(reason);
    }
    totalObsUncertainty += computeObservationEpistemicUncertainty(obs);
  }

  for (const lim of result.analysis.limitations) {
    allReasons.push(lim);
  }

  const dominantDriver = inferUncertaintyDriverFromReasons(allReasons);
  const avgObsUncertainty = observations.length > 0 ? totalObsUncertainty / observations.length : 0.5;
  const limitationPenalty = Math.min(0.15, result.analysis.limitations.length * 0.03);
  const overallUncertaintyScore =
    Math.round(Math.min(0.98, avgObsUncertainty + limitationPenalty) * 100) / 100;

  return {
    lowConfidenceDetections,
    occludedRegions,
    ambiguousObjects,
    conflictingObservations,
    areasRequiringAdditionalImagery: Array.from(areaSet),
    overallUncertaintyScore,
    dominantDriver,
  };
}

function mapGeminiCategory(objectClass: string): DetectionRecord['category'] {
  const lower = objectClass.toLowerCase();
  if (/person|people|pedestrian|crowd|survivor|trapped|resident/.test(lower)) {
    return 'trapped_persons';
  }
  if (/bridge|viaduct|overpass|pier/.test(lower)) return 'bridge_damage';
  if (/flood|water|inundat|submerg|river|levee/.test(lower)) return 'flood_inundation';
  if (/road|highway|street|artery|vehicle|car|truck|bus/.test(lower)) return 'road_obstruction';
  if (/fire|thermal|heat|smoke|substation|transformer/.test(lower)) return 'thermal_hotspot';
  return 'structural_collapse';
}

/**
 * Converts validated Gemini observations (0..1000 bounding boxes) into LIFELINE DetectionRecords
 * anchored strictly to known sector telemetry coordinates (never invented GPS).
 */
export function mapGeminiObservationsToDetectionRecords(
  result: GeminiMultimodalAnalysisResult,
  sector: DisasterSector,
): DetectionRecord[] {
  return result.analysis.observations.map((obs, idx) => {
    const uncertainty = computeObservationEpistemicUncertainty(obs);
    const driver = inferUncertaintyDriverFromReasons(
      obs.uncertainty_reasons.length > 0 ? obs.uncertainty_reasons : result.analysis.limitations,
    );

    return {
      id: `${result.analysisId}-D${String(idx + 1).padStart(2, '0')}`,
      observationId: result.analysisId,
      sectorId: sector.id,
      sectorCode: sector.code,
      label: `${obs.object_class} (${obs.severity})`,
      category: mapGeminiCategory(obs.object_class),
      confidence: Math.round(obs.confidence * 100) / 100,
      epistemicUncertainty: uncertainty,
      uncertaintyDriver: driver,
      potentiallyAffected: /person|people|building|residential|shelter|clinic|bus/.test(
        observationTextBlob(obs),
      )
        ? Math.max(10, Math.round(sector.potentiallyAffectedPeople * 0.08))
        : 0,
      boundingBox: {
        x: Math.round((obs.bounding_box.x / 10) * 10) / 10,
        y: Math.round((obs.bounding_box.y / 10) * 10) / 10,
        w: Math.round((obs.bounding_box.width / 10) * 10) / 10,
        h: Math.round((obs.bounding_box.height / 10) * 10) / 10,
      },
      coords: sector.centroid,
      verificationState: obs.requires_verification || obs.confidence < 0.7 ? 'uncertain' : 'investigating',
      rationale:
        obs.uncertainty_reasons.length > 0
          ? `${obs.description} Uncertainty: ${obs.uncertainty_reasons.join('; ')}`
          : obs.description,
      provenance: 'gemini_live',
    };
  });
}

function severityToNumeric(severity: GeminiObservationSeverity): number {
  switch (severity) {
    case 'critical':
      return 10;
    case 'high':
      return 8;
    case 'moderate':
      return 5.5;
    case 'low':
      return 3;
  }
}

function estimateHumanPresenceFactor(obs: GeminiStructuredObservation): number {
  const text = observationTextBlob(obs);
  if (/person|people|pedestrian|survivor|trapped|rooftop|evacuee|crowd/.test(text)) return 1.0;
  if (/residential|house|apartment|clinic|school|shelter|bus|boat/.test(text)) return 0.75;
  if (/vehicle|car|truck|building|structure|warehouse/.test(text)) return 0.55;
  return 0.3;
}

function selectFollowUpSensor(driver: UncertaintyDriver): {
  modality: SensorModality;
  angleDeg: number;
  altitudeM: number;
  expectedInfoGain: number;
} {
  switch (driver) {
    case 'cloud_occlusion':
      return { modality: 'OBLIQUE_UAV', angleDeg: 40, altitudeM: 95, expectedInfoGain: 0.58 };
    case 'canopy_cover':
      return { modality: 'LIDAR', angleDeg: 25, altitudeM: 120, expectedInfoGain: 0.46 };
    case 'smoke_plume':
      return { modality: 'SAR_RADAR', angleDeg: 35, altitudeM: 220, expectedInfoGain: 0.42 };
    case 'thermal_ambiguity':
      return { modality: 'THERMAL_IR', angleDeg: 45, altitudeM: 80, expectedInfoGain: 0.54 };
    case 'structural_shadow':
      return { modality: 'OBLIQUE_UAV', angleDeg: 45, altitudeM: 85, expectedInfoGain: 0.56 };
    case 'multi_pass_conflict':
      return { modality: 'OBLIQUE_UAV', angleDeg: 35, altitudeM: 90, expectedInfoGain: 0.52 };
    case 'temporal_decay':
      return { modality: 'EO_OPTICAL', angleDeg: 30, altitudeM: 140, expectedInfoGain: 0.36 };
  }
}

/**
 * Deterministically ranks Next-Best-View investigation targets from Gemini observations
 * using uncertainty, potential human presence, disaster severity, expected info gain, and
 * route/flight cost. Coordinates are strictly grounded to known sector centroids.
 */
export function rankInvestigationTargetsDeterministically(
  result: GeminiMultimodalAnalysisResult,
  sector: DisasterSector,
  stagingBaseCoords: LatLng = { lat: 16.565, lng: 80.675 },
): DeterministicNbvTarget[] {
  const distanceKm = computeRouteDistanceKm([stagingBaseCoords, sector.centroid]);
  const estimatedFlightMin = Math.max(8, Math.round(estimateSortieMinutes(distanceKm, 54, 6, 15)));
  const batteryCostPct = Math.min(85, Math.max(15, Math.round((estimatedFlightMin / 45) * 100)));

  const targets = result.analysis.observations
    .filter((obs) => obs.requires_verification || obs.confidence < 0.85 || obs.severity === 'critical' || obs.severity === 'high')
    .map((obs, idx) => {
      const uncertaintyScore = computeObservationEpistemicUncertainty(obs);
      const humanPresenceFactor = estimateHumanPresenceFactor(obs);
      const severityScore = severityToNumeric(obs.severity);
      const driver = inferUncertaintyDriverFromReasons(
        obs.uncertainty_reasons.length > 0 ? obs.uncertainty_reasons : result.analysis.limitations,
      );
      const sensorPlan = selectFollowUpSensor(driver);

      const rawGain = Math.min(0.75, Math.max(0.18, uncertaintyScore * sensorPlan.expectedInfoGain * 1.25));
      const expectedInfoGain = Math.round(rawGain * 100) / 100;

      // Deterministic weighted ranking formula balancing epistemic impact against sortie flight cost
      const priorityScore =
        Math.round(
          ((uncertaintyScore * (0.5 + humanPresenceFactor) * severityScore * expectedInfoGain * 100) /
            Math.max(8, estimatedFlightMin)) *
            10,
        ) / 10;

      return {
        rank: idx + 1,
        id: `NBV-${result.analysisId}-${idx + 1}`,
        sectorId: sector.id,
        sectorCode: sector.code,
        targetName: `Verify ${obs.object_class} (${sector.code})`,
        objectClass: obs.object_class,
        targetCoords: sector.centroid,
        recommendedModality: sensorPlan.modality,
        recommendedAngleDeg: sensorPlan.angleDeg,
        recommendedAltitudeM: sensorPlan.altitudeM,
        uncertaintyScore,
        humanPresenceFactor,
        severityScore,
        expectedInfoGain,
        estimatedFlightMin,
        batteryCostPct,
        priorityScore,
        rationale: `${obs.description} Recommended ${sensorPlan.modality} at ${sensorPlan.angleDeg}° / ${sensorPlan.altitudeM}m to resolve ${driver.replace('_', ' ')}.`,
        provenance: 'gemini_live' as const,
      };
    })
    .sort((a, b) => b.priorityScore - a.priorityScore)
    .map((item, idx) => ({ ...item, rank: idx + 1 }));

  return targets;
}

/**
 * Deterministic resource simulation model.
 * Computes UAV sortie waves, clearance duration, uncertainty reduction, and bottleneck diagnostics.
 */
export function runResourceSimulation(
  params: SimulationParams,
  sectors: DisasterSector[],
  recommendations: NextBestViewRecommendation[],
): SimulationResult {
  const weatherFactor = 1 + params.weatherDegradationPct / 100;
  const effectiveEndurance = Math.max(12, params.uavEnduranceMin / weatherFactor);
  const turnaroundMin = 14; // battery swap + data offload

  const targetSectorRankMap = new Map<string, number>();
  for (const sector of sectors) {
    if (sector.uncertaintyScore >= params.uncertaintyThreshold) {
      targetSectorRankMap.set(sector.id, targetSectorRankMap.size);
    }
  }

  const recBySectorId = new Map<string, NextBestViewRecommendation>();
  let relevantRecCount = 0;
  let relevantRecFlightMinutes = 0;
  for (const rec of recommendations) {
    if (!recBySectorId.has(rec.sectorId)) {
      recBySectorId.set(rec.sectorId, rec);
    }
    if (targetSectorRankMap.has(rec.sectorId)) {
      relevantRecCount += 1;
      relevantRecFlightMinutes += rec.estimatedFlightMin * weatherFactor;
    }
  }

  const targetSectorCount = targetSectorRankMap.size;
  // Each target sector without an explicit NBV still requires baseline 14 min sweep if above threshold
  const baseFlightMinutes =
    relevantRecCount > 0
      ? relevantRecFlightMinutes +
        Math.max(0, targetSectorCount - relevantRecCount) * 14 * weatherFactor
      : targetSectorCount * 14 * weatherFactor;

  const sortiesNeeded = Math.max(
    targetSectorCount,
    Math.ceil(baseFlightMinutes / effectiveEndurance),
  );
  const missionWaves = Math.max(1, Math.ceil(sortiesNeeded / params.availableUavs));
  const avgSortieCycleMin =
    sortiesNeeded > 0 ? baseFlightMinutes / sortiesNeeded + turnaroundMin : 0;
  const estimatedClearanceHours =
    Math.round(((missionWaves * avgSortieCycleMin) / 60) * 10) / 10;

  let totalUncertaintyBefore = 0;
  let totalUncertaintyAfter = 0;
  let totalRescueCoverage = 0;
  const rescueCapacityRatio = Math.min(1, params.rescueTeams / Math.max(1, sectors.length * 2));

  const sectorProjections = sectors.map((sector) => {
    totalUncertaintyBefore += sector.uncertaintyScore;
    const rec = recBySectorId.get(sector.id);
    const rankIndex = targetSectorRankMap.get(sector.id);
    const needsRecon = rankIndex !== undefined;
    const projectedUncertainty = needsRecon
      ? rec
        ? rec.expectedUncertaintyAfter
        : Math.max(0.18, Math.round(sector.uncertaintyScore * 0.42 * 100) / 100)
      : sector.uncertaintyScore;

    const baseFlight = rec ? rec.estimatedFlightMin * weatherFactor : 14 * weatherFactor;
    const waveIndex = Math.floor((rankIndex ?? 0) / params.availableUavs);
    const sortieEtaMin = needsRecon
      ? Math.round(baseFlight + waveIndex * (effectiveEndurance + turnaroundMin))
      : 0;

    const verificationBoost = 1 - projectedUncertainty * 0.65;
    const rescueCoveragePct = Math.round(rescueCapacityRatio * verificationBoost * 100);

    const roundedProjected = Math.round(projectedUncertainty * 100) / 100;
    totalUncertaintyAfter += roundedProjected;
    totalRescueCoverage += rescueCoveragePct;

    return {
      sectorCode: sector.code,
      sectorName: sector.name,
      initialUncertainty: Math.round(sector.uncertaintyScore * 100) / 100,
      projectedUncertainty: roundedProjected,
      sortieEtaMin,
      rescueCoveragePct,
    };
  });

  const meanUncertaintyBefore = sectors.length > 0 ? totalUncertaintyBefore / sectors.length : 0;
  const meanUncertaintyAfter =
    sectorProjections.length > 0 ? totalUncertaintyAfter / sectorProjections.length : 0;

  const uncertaintyReductionPct =
    meanUncertaintyBefore > 0
      ? Math.round(((meanUncertaintyBefore - meanUncertaintyAfter) / meanUncertaintyBefore) * 100)
      : 0;

  const verifiedRescueCapacityPct =
    sectorProjections.length > 0
      ? Math.round(totalRescueCoverage / sectorProjections.length)
      : 0;

  let bottleneckWarning: string | null = null;
  if (params.weatherDegradationPct >= 40) {
    bottleneckWarning =
      'Severe headwind degradation (>40%) cuts effective UAV endurance below single-pass harbor loiter margin.';
  } else if (params.availableUavs < targetSectorCount && missionWaves >= 3) {
    bottleneckWarning = `UAV fleet (${params.availableUavs}) requires ${missionWaves} sequential battery waves to clear ${targetSectorCount} uncertain sectors.`;
  } else if (params.rescueTeams < 6) {
    bottleneckWarning =
      'Ground rescue capacity (<6 teams) lags behind aerial verification rate; dispatch queue will back up.';
  }

  return {
    totalFlightMinutesRequired: Math.round(baseFlightMinutes),
    sortiesNeeded,
    missionWaves,
    estimatedClearanceHours,
    meanUncertaintyBefore: Math.round(meanUncertaintyBefore * 100) / 100,
    meanUncertaintyAfter: Math.round(meanUncertaintyAfter * 100) / 100,
    uncertaintyReductionPct,
    verifiedRescueCapacityPct,
    bottleneckWarning,
    sectorProjections,
  };
}
