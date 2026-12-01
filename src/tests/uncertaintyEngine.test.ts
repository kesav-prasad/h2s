import { describe, expect, it } from 'vitest';
import {
  SAMPLE_DETECTIONS,
  SAMPLE_NBV_RECOMMENDATIONS,
  SAMPLE_OBSERVATIONS,
  SAMPLE_RESCUE_TARGETS,
  SAMPLE_SECTORS,
} from '@/intelligence/sampleDataset';
import {
  aggregateUncertaintyDrivers,
  computeMissionMetrics,
  computeSectorRiskIndex,
  rankSectorsByInvestigationNeed,
  runResourceSimulation,
  scoreNbvEfficiency,
} from '@/intelligence/uncertaintyEngine';

describe('uncertaintyEngine', () => {
  it('reconciles mission metrics directly from sector and detection totals', () => {
    const metrics = computeMissionMetrics(
      SAMPLE_OBSERVATIONS.length,
      SAMPLE_SECTORS,
      SAMPLE_DETECTIONS,
      SAMPLE_RESCUE_TARGETS,
      0.5,
    );

    const expectedAffected = SAMPLE_SECTORS.reduce(
      (sum, s) => sum + s.potentiallyAffectedPeople,
      0,
    );
    expect(metrics.totalObservations).toBe(SAMPLE_OBSERVATIONS.length);
    expect(metrics.potentiallyAffectedPeople).toBe(expectedAffected);
    expect(metrics.totalDetectionsCount).toBe(SAMPLE_DETECTIONS.length);
    expect(metrics.verifiedRescueTargetsCount + metrics.heldForReconTargetsCount).toBe(
      SAMPLE_RESCUE_TARGETS.length,
    );
  });

  it('ranks high-uncertainty, high-impact sectors ahead of verified sectors', () => {
    const ranked = rankSectorsByInvestigationNeed(SAMPLE_SECTORS);
    expect(ranked[0]?.code).toBe('SEC-A1');
    expect(ranked[ranked.length - 1]?.code).toBe('SEC-F6');
    expect(computeSectorRiskIndex(ranked[0]!)).toBeGreaterThan(
      computeSectorRiskIndex(ranked[ranked.length - 1]!),
    );
  });

  it('aggregates uncertainty drivers accurately', () => {
    const drivers = aggregateUncertaintyDrivers(SAMPLE_DETECTIONS);
    expect(drivers.length).toBeGreaterThan(0);
    const totalCount = drivers.reduce((sum, d) => sum + d.count, 0);
    expect(totalCount).toBe(SAMPLE_DETECTIONS.length);
  });

  it('computes positive efficiency scores for NBV recommendations', () => {
    for (const rec of SAMPLE_NBV_RECOMMENDATIONS) {
      expect(scoreNbvEfficiency(rec)).toBeGreaterThan(0);
    }
  });

  it('simulates resource allocation and triggers bottleneck warning under severe weather', () => {
    const normal = runResourceSimulation(
      {
        availableUavs: 4,
        rescueTeams: 10,
        uavEnduranceMin: 45,
        uncertaintyThreshold: 0.5,
        weatherDegradationPct: 10,
      },
      SAMPLE_SECTORS,
      SAMPLE_NBV_RECOMMENDATIONS,
    );

    const severeWeather = runResourceSimulation(
      {
        availableUavs: 1,
        rescueTeams: 4,
        uavEnduranceMin: 30,
        uncertaintyThreshold: 0.4,
        weatherDegradationPct: 45,
      },
      SAMPLE_SECTORS,
      SAMPLE_NBV_RECOMMENDATIONS,
    );

    expect(normal.uncertaintyReductionPct).toBeGreaterThan(0);
    expect(normal.meanUncertaintyAfter).toBeLessThan(normal.meanUncertaintyBefore);
    expect(severeWeather.estimatedClearanceHours).toBeGreaterThan(normal.estimatedClearanceHours);
    expect(severeWeather.bottleneckWarning).not.toBeNull();
  });
});
