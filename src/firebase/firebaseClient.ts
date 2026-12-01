import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import { getFirestore, type Firestore } from 'firebase/firestore';

export interface FirebaseIntegrationState {
  configured: boolean;
  projectId: string | null;
  app: FirebaseApp | null;
  db: Firestore | null;
  statusMessage: string;
}

function readFirebaseEnvConfig() {
  const apiKey = import.meta.env.VITE_FIREBASE_API_KEY?.trim() ?? '';
  const authDomain = import.meta.env.VITE_FIREBASE_AUTH_DOMAIN?.trim() ?? '';
  const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID?.trim() ?? '';
  const storageBucket = import.meta.env.VITE_FIREBASE_STORAGE_BUCKET?.trim() ?? '';
  const messagingSenderId = import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim() ?? '';
  const appId = import.meta.env.VITE_FIREBASE_APP_ID?.trim() ?? '';

  return {
    apiKey,
    authDomain,
    projectId,
    storageBucket,
    messagingSenderId,
    appId,
  };
}

let cachedState: FirebaseIntegrationState | null = null;

/**
 * Initializes Firebase Web SDK only when public environment configuration is present.
 * Falls back cleanly to Sample Demonstration Mode without throwing when unconfigured.
 */
export function getFirebaseIntegration(): FirebaseIntegrationState {
  if (cachedState) return cachedState;

  const cfg = readFirebaseEnvConfig();
  if (!cfg.apiKey || !cfg.projectId || !cfg.appId) {
    cachedState = {
      configured: false,
      projectId: null,
      app: null,
      db: null,
      statusMessage:
        'Firebase env vars not set — Disaster Memory & mission state running on local Sample Demonstration Dataset.',
    };
    return cachedState;
  }

  try {
    const existing = getApps()[0];
    const app = existing ?? initializeApp(cfg);
    const db = getFirestore(app);
    cachedState = {
      configured: true,
      projectId: cfg.projectId,
      app,
      db,
      statusMessage: `Connected to Firebase project ${cfg.projectId}.`,
    };
    return cachedState;
  } catch (err) {
    cachedState = {
      configured: false,
      projectId: cfg.projectId || null,
      app: null,
      db: null,
      statusMessage:
        err instanceof Error
          ? `Firebase initialization deferred: ${err.message}`
          : 'Firebase initialization failed.',
    };
    return cachedState;
  }
}
