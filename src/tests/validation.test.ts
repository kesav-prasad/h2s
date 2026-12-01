import { describe, expect, it } from 'vitest';
import { imageryAnalysisRequestSchema, simulationParamsSchema } from '@/utils/validation';
import {
  analyzeImageryBodySchema,
  planNbvBodySchema,
} from '../../backend/validators/requestValidators';

describe('validation schemas', () => {
  it('validates simulation parameters within operational bounds', () => {
    const valid = simulationParamsSchema.safeParse({
      availableUavs: 3,
      rescueTeams: 8,
      uavEnduranceMin: 42,
      uncertaintyThreshold: 0.5,
      weatherDegradationPct: 18,
    });
    expect(valid.success).toBe(true);

    const invalid = simulationParamsSchema.safeParse({
      availableUavs: 0,
      rescueTeams: 8,
      uavEnduranceMin: 42,
      uncertaintyThreshold: 0.95,
      weatherDegradationPct: 80,
    });
    expect(invalid.success).toBe(false);
  });

  it('validates frontend and backend Gemini imagery payloads', () => {
    const payload = {
      observationId: 'OBS-1041',
      sectorCode: 'SEC-A1',
      modality: 'SAR_RADAR',
      uncertaintyFocus: 'Cloud occlusion blocks optical verification of Sluice 4.',
      operatorNotes: 'Check levee crest',
    };
    expect(imageryAnalysisRequestSchema.safeParse(payload).success).toBe(true);
    expect(analyzeImageryBodySchema.safeParse(payload).success).toBe(true);

    expect(
      analyzeImageryBodySchema.safeParse({
        ...payload,
        uncertaintyFocus: 'x',
      }).success,
    ).toBe(false);
  });

  it('validates backend NBV planning payloads', () => {
    const valid = planNbvBodySchema.safeParse({
      sectorCode: 'SEC-A1',
      currentUncertainty: 0.78,
      dominantDriver: 'cloud_occlusion',
      affectedPeopleAtStake: 4850,
      availableModalities: ['OBLIQUE_UAV', 'SAR_RADAR'],
    });
    expect(valid.success).toBe(true);

    const invalid = planNbvBodySchema.safeParse({
      sectorCode: 'SEC-A1',
      currentUncertainty: 1.5,
      dominantDriver: 'cloud_occlusion',
      affectedPeopleAtStake: -5,
      availableModalities: [],
    });
    expect(invalid.success).toBe(false);
  });
});
