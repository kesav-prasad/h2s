import { getFirebaseIntegrationAsync } from '@/firebase/firebaseClient';
import { fetchGeminiBackendStatus } from '@/gemini/geminiClient';
import {
  SAMPLE_AI_ACTIVITY,
  SAMPLE_DETECTIONS,
  SAMPLE_MEMORY_RECORDS,
  SAMPLE_MISSION,
  SAMPLE_NBV_RECOMMENDATIONS,
  SAMPLE_OBSERVATIONS,
  SAMPLE_REPORTS,
  SAMPLE_RESCUE_TARGETS,
  SAMPLE_SECTORS,
  SAMPLE_TIMELINE,
} from '@/intelligence/sampleDataset';
import type { IntegrationStatus } from '@/types/disaster';

export function loadSampleDemonstrationDataset() {
  return {
    mission: SAMPLE_MISSION,
    sectors: SAMPLE_SECTORS,
    observations: SAMPLE_OBSERVATIONS,
    detections: SAMPLE_DETECTIONS,
    nbvRecommendations: SAMPLE_NBV_RECOMMENDATIONS,
    rescueTargets: SAMPLE_RESCUE_TARGETS,
    aiActivity: SAMPLE_AI_ACTIVITY,
    timeline: SAMPLE_TIMELINE,
    memoryRecords: SAMPLE_MEMORY_RECORDS,
    reports: SAMPLE_REPORTS,
  };
}

export async function checkIntegrationStatus(): Promise<IntegrationStatus> {
  const [firebase, gemini] = await Promise.all([
    getFirebaseIntegrationAsync(),
    fetchGeminiBackendStatus(),
  ]);

  const dataMode = gemini.configured || firebase.configured ? 'hybrid' : 'sample';

  let message = 'Sample Demonstration Mode active (no live Gemini key or Firebase project attached).';
  if (gemini.configured && firebase.configured) {
    message = `Live Gemini (${gemini.model ?? 'configured'}) & Firebase (${firebase.projectId}) connected.`;
  } else if (gemini.configured) {
    message = `Live Gemini backend (${gemini.model ?? 'configured'}) ready; Disaster Memory using sample dataset.`;
  } else if (firebase.configured) {
    message = `Firebase (${firebase.projectId}) connected; Gemini running in sample demonstration mode.`;
  } else if (gemini.reachable) {
    message = 'Backend API reachable; GEMINI_API_KEY unset — serving clearly labelled sample data.';
  }

  return {
    dataMode,
    geminiBackendReachable: gemini.reachable,
    geminiConfigured: gemini.configured,
    firebaseConfigured: firebase.configured,
    lastCheckedIso: new Date().toISOString(),
    message,
  };
}
