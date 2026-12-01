import type { FirebaseApp } from 'firebase/app';
import type { Firestore } from 'firebase/firestore';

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
let inFlightInit: Promise<FirebaseIntegrationState> | null = null;

function buildUnconfiguredState(): FirebaseIntegrationState {
  return {
    configured: false,
    projectId: null,
    app: null,
    db: null,
    statusMessage:
      'Firebase env vars not set — Disaster Memory & mission state running on local Sample Demonstration Dataset.',
  };
}

/**
 * Synchronous accessor returning cached Firebase state (or unconfigured state before async init).
 * Avoids statically bundling firebase/app and firebase/firestore into the initial bundle.
 */
export function getFirebaseIntegration(): FirebaseIntegrationState {
  if (cachedState) return cachedState;

  const cfg = readFirebaseEnvConfig();
  if (!cfg.apiKey || !cfg.projectId || !cfg.appId) {
    cachedState = buildUnconfiguredState();
    return cachedState;
  }

  return {
    configured: false,
    projectId: cfg.projectId,
    app: null,
    db: null,
    statusMessage: `Firebase initialization deferred for project ${cfg.projectId}.`,
  };
}

/**
 * Lazily imports and initializes Firebase Web SDK only when public environment configuration is present.
 * Falls back cleanly to Sample Demonstration Mode without throwing when unconfigured.
 */
export async function getFirebaseIntegrationAsync(): Promise<FirebaseIntegrationState> {
  if (cachedState) return cachedState;
  if (inFlightInit) return inFlightInit;

  const cfg = readFirebaseEnvConfig();
  if (!cfg.apiKey || !cfg.projectId || !cfg.appId) {
    cachedState = buildUnconfiguredState();
    return cachedState;
  }

  inFlightInit = (async () => {
    try {
      const [{ initializeApp, getApps }, { getFirestore }] = await Promise.all([
        import('firebase/app'),
        import('firebase/firestore'),
      ]);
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
    } finally {
      inFlightInit = null;
    }
  })();

  return inFlightInit;
}
