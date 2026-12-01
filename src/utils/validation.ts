import { z } from 'zod';

export const simulationParamsSchema = z.object({
  availableUavs: z.number().int().min(1).max(24),
  rescueTeams: z.number().int().min(1).max(40),
  uavEnduranceMin: z.number().int().min(15).max(180),
  uncertaintyThreshold: z.number().min(0.1).max(0.8),
  weatherDegradationPct: z.number().min(0).max(60),
});

export const imageryAnalysisRequestSchema = z.object({
  observationId: z.string().min(2).max(64),
  sectorCode: z.string().min(2).max(24),
  modality: z.enum(['EO_OPTICAL', 'THERMAL_IR', 'SAR_RADAR', 'OBLIQUE_UAV', 'LIDAR']),
  operatorNotes: z.string().max(600).optional(),
  uncertaintyFocus: z.string().min(3).max(240),
});

export const nbvTaskingActionSchema = z.object({
  recommendationId: z.string().min(2).max(64),
  action: z.enum(['queue', 'dispatch', 'reset']),
});

export const reportExportFilterSchema = z.object({
  classification: z.enum(['ALL', 'OPERATIONAL_BRIEF', 'UNCERTAINTY_AUDIT', 'RESCUE_PRIORITY_BRIEF']),
  includeSampleProvenanceNote: z.boolean(),
});

export type ValidatedSimulationParams = z.infer<typeof simulationParamsSchema>;
export type ValidatedImageryAnalysisRequest = z.infer<typeof imageryAnalysisRequestSchema>;
