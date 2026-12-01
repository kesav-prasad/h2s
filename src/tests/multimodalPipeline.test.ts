import { describe, expect, it } from 'vitest';
import { SAMPLE_SECTORS } from '@/intelligence/sampleDataset';
import {
  assessGeminiAnalysisUncertainty,
  mapGeminiObservationsToDetectionRecords,
  rankInvestigationTargetsDeterministically,
} from '@/intelligence/uncertaintyEngine';
import { validateClientImageFile } from '@/gemini/geminiClient';
import type { GeminiMultimodalAnalysisResult } from '@/types/disaster';

const SAMPLE_LIVE_RESULT: GeminiMultimodalAnalysisResult = {
  analysisId: 'GEM-TEST01',
  sectorCode: 'SEC-A1',
  modality: 'OBLIQUE_UAV',
  fileName: 'harbor_pass.jpg',
  mimeType: 'image/jpeg',
  fileSizeBytes: 245000,
  model: 'gemini-3.8-flash',
  generatedAtIso: '2026-12-01T04:00:00Z',
  provenance: 'gemini_live',
  analysis: {
    scene_summary: 'Partially cloud-occluded levee road with ambiguous rooftop thermal/shadow cue.',
    disaster_type: 'Flood & Structural Damage',
    observations: [
      {
        object_class: 'potentially_visible_person',
        description: 'Possible person waving on flooded roof under cloud shadow.',
        confidence: 0.44,
        severity: 'critical',
        bounding_box: { x: 400, y: 220, width: 80, height: 120 },
        uncertainty_reasons: ['Cloud occlusion', 'Deep structural shadow'],
        requires_verification: true,
      },
      {
        object_class: 'flooded_road',
        description: 'Submerged arterial road segment with conflicting water edge cues.',
        confidence: 0.61,
        severity: 'high',
        bounding_box: { x: 100, y: 500, width: 700, height: 210 },
        uncertainty_reasons: ['Conflicting reflection versus mud slick'],
        requires_verification: true,
      },
      {
        object_class: 'intact_vehicle',
        description: 'Parked utility truck on dry embankment.',
        confidence: 0.91,
        severity: 'low',
        bounding_box: { x: 750, y: 120, width: 110, height: 90 },
        uncertainty_reasons: [],
        requires_verification: false,
      },
    ],
    critical_zones: ['Eastern levee sluice gate'],
    recommended_investigations: ['Sub-cloud 40° oblique UAV pass over shadowed rooftop'],
    limitations: ['Low cloud deck obscures northeastern corner'],
  },
};

describe('Multimodal Gemini -> Uncertainty Engine -> Deterministic NBV pipeline', () => {
  it('identifies low-confidence, occluded, ambiguous, and conflicting observations', () => {
    const summary = assessGeminiAnalysisUncertainty(SAMPLE_LIVE_RESULT);

    expect(summary.lowConfidenceDetections).toHaveLength(2);
    expect(summary.occludedRegions).toHaveLength(1);
    expect(summary.ambiguousObjects).toHaveLength(2);
    expect(summary.conflictingObservations).toHaveLength(1);
    expect(summary.areasRequiringAdditionalImagery.length).toBeGreaterThanOrEqual(2);
    expect(summary.dominantDriver).toBe('cloud_occlusion');
    expect(summary.overallUncertaintyScore).toBeGreaterThan(0.35);
  });

  it('maps Gemini normalized 0-1000 boxes to 0-100 percentages grounded at sector centroid', () => {
    const sector = SAMPLE_SECTORS[0]!;
    const mapped = mapGeminiObservationsToDetectionRecords(SAMPLE_LIVE_RESULT, sector);

    expect(mapped).toHaveLength(3);
    expect(mapped[0]?.boundingBox).toEqual({ x: 40, y: 22, w: 8, h: 12 });
    expect(mapped[0]?.coords).toEqual(sector.centroid);
    expect(mapped[0]?.provenance).toBe('gemini_live');
  });

  it('ranks investigation targets deterministically prioritizing human presence, uncertainty, and severity', () => {
    const sector = SAMPLE_SECTORS[0]!;
    const ranked = rankInvestigationTargetsDeterministically(SAMPLE_LIVE_RESULT, sector);

    expect(ranked.length).toBe(2);
    // Potential person (critical, 0.44 conf) MUST rank ahead of flooded road (high, 0.61 conf)
    expect(ranked[0]?.objectClass).toBe('potentially_visible_person');
    expect(ranked[0]?.rank).toBe(1);
    expect(ranked[0]?.priorityScore).toBeGreaterThan(ranked[1]!.priorityScore);
    // Coordinates strictly grounded to known sector centroid
    expect(ranked[0]?.targetCoords).toEqual(sector.centroid);
  });

  it('validates client upload files for type and max size', () => {
    const badType = new File(['abc'], 'notes.txt', { type: 'text/plain' });
    expect(validateClientImageFile(badType)?.code).toBe('INVALID_IMAGE_TYPE');

    const emptyPng = new File([], 'empty.png', { type: 'image/png' });
    expect(validateClientImageFile(emptyPng)?.code).toBe('VALIDATION_ERROR');

    const validJpg = new File([new Uint8Array(128)], 'aerial.jpg', { type: 'image/jpeg' });
    expect(validateClientImageFile(validJpg)).toBeNull();
  });
});
