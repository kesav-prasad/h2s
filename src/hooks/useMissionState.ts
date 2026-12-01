import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  computeMissionMetrics,
  mapGeminiObservationsToDetectionRecords,
  type MissionMetrics,
} from '@/intelligence/uncertaintyEngine';
import {
  checkIntegrationStatus,
  loadSampleDemonstrationDataset,
} from '@/services/missionService';
import type {
  AerialObservation,
  DetectionRecord,
  DeterministicNbvTarget,
  GeminiMultimodalAnalysisResult,
  IntegrationStatus,
  NextBestViewRecommendation,
  PageId,
  SimulationParams,
} from '@/types/disaster';

const DEFAULT_SIM_PARAMS: SimulationParams = {
  availableUavs: 3,
  rescueTeams: 8,
  uavEnduranceMin: 42,
  uncertaintyThreshold: 0.5,
  weatherDegradationPct: 18,
};

export function useMissionState() {
  const dataset = useMemo(() => loadSampleDemonstrationDataset(), []);

  const [activePage, setActivePage] = useState<PageId>('mission-control');
  const [selectedSectorId, setSelectedSectorId] = useState<string>(dataset.sectors[0]?.id ?? 'sec-a1');
  const [observations, setObservations] = useState<AerialObservation[]>(dataset.observations);
  const [detections, setDetections] = useState<DetectionRecord[]>(dataset.detections);
  const [nbvList, setNbvList] = useState<NextBestViewRecommendation[]>(dataset.nbvRecommendations);
  const [latestGeminiAnalysis, setLatestGeminiAnalysis] =
    useState<GeminiMultimodalAnalysisResult | null>(null);
  const [simParams, setSimParams] = useState<SimulationParams>(DEFAULT_SIM_PARAMS);
  const [integrationStatus, setIntegrationStatus] = useState<IntegrationStatus>({
    dataMode: 'sample',
    geminiBackendReachable: false,
    geminiConfigured: false,
    firebaseConfigured: false,
    lastCheckedIso: null,
    message: 'Sample Demonstration Dataset loaded.',
  });

  const [isCheckingIntegrations, setIsCheckingIntegrations] = useState(false);

  const refreshIntegrations = useCallback(async () => {
    setIsCheckingIntegrations(true);
    try {
      const status = await checkIntegrationStatus();
      setIntegrationStatus(status);
    } finally {
      setIsCheckingIntegrations(false);
    }
  }, []);

  useEffect(() => {
    void refreshIntegrations();
  }, [refreshIntegrations]);

  const metrics: MissionMetrics = useMemo(
    () =>
      computeMissionMetrics(
        observations.length,
        dataset.sectors,
        detections,
        dataset.rescueTargets,
        simParams.uncertaintyThreshold,
      ),
    [observations.length, dataset.sectors, detections, dataset.rescueTargets, simParams.uncertaintyThreshold],
  );

  const updateNbvStatus = useCallback(
    (recommendationId: string, nextStatus: NextBestViewRecommendation['status']) => {
      setNbvList((prev) =>
        prev.map((item) => (item.id === recommendationId ? { ...item, status: nextStatus } : item)),
      );
    },
    [],
  );

  const ingestGeminiAnalysis = useCallback(
    (result: GeminiMultimodalAnalysisResult) => {
      setLatestGeminiAnalysis(result);
      const targetSector =
        dataset.sectors.find((s) => s.code === result.sectorCode) ?? dataset.sectors[0];
      if (!targetSector) return;

      const newObservation: AerialObservation = {
        id: result.analysisId,
        sectorId: targetSector.id,
        sectorCode: targetSector.code,
        capturedAtIso: result.generatedAtIso,
        platformId: `UPLOAD-${result.fileName.slice(0, 14).toUpperCase()}`,
        modality: result.modality,
        altitudeMeters: 120,
        gimbalAngleDeg: 35,
        cloudCoverPct: 0,
        resolutionCm: 5,
        summary: result.analysis.scene_summary,
        provenance: 'gemini_live',
      };

      const newDetections = mapGeminiObservationsToDetectionRecords(result, targetSector);
      setObservations((prev) => [newObservation, ...prev]);
      setDetections((prev) => [...newDetections, ...prev]);
    },
    [dataset.sectors],
  );

  const promoteNbvTarget = useCallback(
    (target: DeterministicNbvTarget) => {
      const targetSector = dataset.sectors.find((s) => s.id === target.sectorId);
      const stagingCoords = { lat: 16.465, lng: 80.755 };
      const newRec: NextBestViewRecommendation = {
        id: target.id,
        sectorId: target.sectorId,
        sectorCode: target.sectorCode,
        targetName: target.targetName,
        targetCoords: target.targetCoords,
        recommendedModality: target.recommendedModality,
        recommendedAngleDeg: target.recommendedAngleDeg,
        recommendedAltitudeM: target.recommendedAltitudeM,
        currentUncertainty: target.uncertaintyScore,
        expectedUncertaintyAfter: Math.max(
          0.15,
          Math.round((target.uncertaintyScore - target.expectedInfoGain) * 100) / 100,
        ),
        expectedInfoGain: target.expectedInfoGain,
        affectedPeopleAtStake: targetSector?.potentiallyAffectedPeople ?? 0,
        estimatedFlightMin: target.estimatedFlightMin,
        batteryCostPct: target.batteryCostPct,
        priorityRank: 1,
        status: 'queued',
        rationale: target.rationale,
        flightWaypoints: [stagingCoords, target.targetCoords],
        provenance: 'gemini_live',
      };

      setNbvList((prev) => {
        if (prev.some((r) => r.id === newRec.id)) return prev;
        return [newRec, ...prev].map((item, idx) => ({ ...item, priorityRank: idx + 1 }));
      });
    },
    [dataset.sectors],
  );

  const selectedSector = useMemo(
    () => dataset.sectors.find((s) => s.id === selectedSectorId) ?? dataset.sectors[0],
    [dataset.sectors, selectedSectorId],
  );

  const navigateToSectorInvestigation = useCallback((sectorId: string, page: PageId) => {
    setSelectedSectorId(sectorId);
    setActivePage(page);
  }, []);

  return {
    ...dataset,
    observations,
    detections,
    nbvRecommendations: nbvList,
    latestGeminiAnalysis,
    activePage,
    setActivePage,
    selectedSectorId,
    setSelectedSectorId,
    selectedSector,
    metrics,
    simParams,
    setSimParams,
    integrationStatus,
    isCheckingIntegrations,
    refreshIntegrations,
    updateNbvStatus,
    ingestGeminiAnalysis,
    promoteNbvTarget,
    navigateToSectorInvestigation,
  };
}
