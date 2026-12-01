# LIFELINE — Uncertainty-Aware Disaster Intelligence & Next-Best-View Aerial Reconnaissance

**LIFELINE** is a disaster intelligence and Search & Rescue (SAR) decision-support platform built around a core principle: **AI should never trigger blind rescue deployments from uncertain aerial imagery.** Instead of stopping at overconfident bounding boxes, LIFELINE quantifies *why* an observation is uncertain (cloud cover, tree canopy, smoke plume, structural shadow, thermal ambiguity, or multi-pass conflict), plans the **Next-Best-View (NBV)** aerial capture to resolve that blind spot, and gates rescue commitment on traceable multi-pass evidence.

---

## 1. Problem Being Solved

In the hours immediately following a major disaster (cyclonic storm surge, urban flooding, structural collapse), emergency teams depend on satellite SAR and UAV imagery. However, initial aerial passes routinely suffer from severe observability gaps:

- **Environmental occlusion**: Low cloud decks, dense vegetation canopy, and hydrocarbon smoke plumes obscure buildings, roads, and stranded residents.
- **Sensor & geometric ambiguity**: Nadir (top-down) optical frames hide collapsed interiors in structural shadow, while single-pass thermal IR detects heat pockets that may be solar-heated metal rather than trapped people.
- **Overconfident AI risk**: Conventional vision tools emit static damage labels without exposing *why* confidence is low or *what evidence is missing*—leading either to wasted SAR deployments on false positives or missed populations hidden under canopy/cloud.
- **Disconnected workflows**: Existing tools separate image inspection, historical pre-event maps, UAV flight tasking, and rescue dispatch into siloed views.

---

## 2. Proposed Solution

LIFELINE unifies disaster perception, epistemic uncertainty quantification, and active aerial reconnaissance into a **5-stage human-in-the-loop operational loop**:

1. **01 · Situation (`Mission Control`)** — Aggregates disaster severity, sector uncertainty, potentially affected population, and interactive geospatial sector polygons/NBV flight corridors.
2. **02 · Evidence (`Image Intelligence` & `Disaster Memory`)** — Analyzes uploaded JPEG/PNG/WebP aerial frames with **Gemini multimodal vision** (server-side proxy) and compares post-event findings against pre-event infrastructure baselines (**Disaster Memory**).
3. **03 · Confidence (`Uncertainty Intelligence`)** — Explains *what* was detected, *why* confidence is low, *what* blocks verification, *how many* people are potentially at risk, and *what additional evidence* is needed.
4. **04 · Investigation (`Next-Best-View Planning`)** — Deterministically ranks follow-up UAV captures (`Oblique UAV`, `Thermal IR`, `LiDAR`, `SAR Radar`, `EO Optical`) by expected information gain per flight minute weighted by population at stake and severity.
5. **05 · Response (`Rescue Intelligence`, `Resource Simulator`, `Assessment Reports`)** — Separates **Verified Targets** (backed by traceable `OBS-*` / `DET-*` evidence IDs) from **Pending Verification** targets held for reconnaissance, simulates fleet/weather bottlenecks, and exports auditable Markdown/JSON SITREPs.

---

## 3. Target Users

| Persona | Primary Operational Need | Key LIFELINE Views |
| --- | --- | --- |
| **Incident Commander** | High-level sector risk triage, resource bottlenecks, and auditable SITREPs | `Mission Control`, `Resource Simulator`, `Assessment Reports` |
| **Aerial / UAV Recon Coordinator** | Knowing *which* blind spot to fly next, with *which* sensor, altitude, and gimbal angle | `Next-Best-View Planning`, `Resource Simulator` |
| **Imagery & GIS Intelligence Analyst** | Inspecting live Gemini detections, zoom/pan bounding boxes, and pre- vs. post-event deltas | `Image Intelligence`, `Disaster Memory`, `Uncertainty Intelligence` |
| **Search & Rescue (SAR) Dispatcher** | Committing scarce medevac/boat/USAR units only to verified high-impact targets | `Rescue Intelligence` |

---

## 4. Problem Statement Alignment Matrix

| Core Requirement | Implemented Feature & Source |
| --- | --- |
| **Multimodal aerial damage & hazard detection** | Live JPEG/PNG/WebP upload, client-side resize/recompression (`src/utils/imagePreprocessing.ts`), server-side Gemini Vision structured JSON analysis (`backend/services/geminiService.ts`), interactive zoom/pan + clickable 0–1000 bounding-box overlay (`src/pages/ImageIntelligencePage.tsx`). |
| **Explicit epistemic uncertainty quantification** | Observation-level uncertainty scoring, 7 driver classifications (`cloud_occlusion`, `canopy_cover`, `thermal_ambiguity`, `structural_shadow`, `smoke_plume`, `multi_pass_conflict`, `temporal_decay`), and 4-question diagnostic audit (`src/intelligence/uncertaintyEngine.ts`, `src/pages/UncertaintyIntelligencePage.tsx`). |
| **Active Next-Best-View (NBV) recon planning** | Deterministic cost-benefit ranking (`rankInvestigationTargetsDeterministically`, `scoreNbvEfficiency`), barrier-specific sensor/angle/altitude selection, flight corridor map overlays, option comparison table, and sortie lifecycle tracking (`src/pages/NextBestViewPage.tsx`). |
| **Pre-event vs. post-event baseline tracking** | Infrastructure change ledger comparing pre-disaster baselines against post-event observations to spot missing/occluded structures, with optional Firebase Firestore integration and local sample fallback (`src/pages/DisasterMemoryPage.tsx`, `src/firebase/firebaseClient.ts`). |
| **Verification-gated rescue prioritisation** | Strict split between `Verified Targets` (with traceable observation/detection IDs) and `Pending Verification` targets held from dispatch until NBV confirmation (`src/pages/RescueIntelligencePage.tsx`). |
| **Fleet & weather resource planning** | Deterministic queuing simulation over UAV count, SAR teams, battery endurance, uncertainty threshold, and wind drag with bottleneck diagnostics (`runResourceSimulation` in `src/intelligence/uncertaintyEngine.ts`, `src/pages/ResourceSimulatorPage.tsx`). |
| **Anti-hallucination & provenance transparency** | Strict JSON schema validation (`zod`), grounded sector centroid coordinates (never invented GPS), explicit `Sample Data` / `Gemini Live` / `Firebase Live` provenance badges (`src/components/UiPrimitives.tsx`), and never presenting AI estimates as confirmed casualties. |
| **Auditable mission reporting** | Filterable Operational Briefs, Uncertainty Audits, and Rescue Priority Briefs with Markdown (`.md`) and JSON (`.json`) SITREP export (`src/pages/AssessmentReportsPage.tsx`). |

---

## 5. Core Workflows

### A. Live Multimodal Image → Uncertainty → NBV → Mission State Loop
```text
[Aerial Frame Upload]
   │  Client-side resize/compress + SHA-256 cache check (src/gemini/geminiClient.ts)
   ▼
[POST /api/gemini/analyze-image]
   │  Magic-byte validation + rate limiting + deduplication + retries/fallback
   │  Gemini Vision structured JSON (observations, bounding boxes, uncertainty_reasons)
   ▼
[Image Intelligence Workspace]
   │  Interactive zoom/pan bounding-box viewer + 4-tab intelligence breakdown
   │  ├─ assessGeminiAnalysisUncertainty() -> Uncertainty Summary
   │  ├─ mapGeminiObservationsToDetectionRecords() -> Grounded to Sector Centroid
   │  └─ rankInvestigationTargetsDeterministically() -> Ranked NBV Sortie Queue
   ▼
[One-Click "Queue NBV"] ──► [Next-Best-View Planning] ──► [Updated Mission Metrics]
```

### B. Verification-Gated Rescue Workflow
1. High-impact but occluded detections (e.g., `SEC-A1` Sluice 4 under 64% cloud cover, `SEC-B2` Cannery thermal cluster) remain in **Pending Verification** with `Task Recon` links directly to `Next-Best-View Planning`.
2. Verified multi-pass observations (e.g., `SEC-C3` Kaveri Bridge confirmed intact via 45° oblique UAV pass) populate **Verified Targets** with traceable `OBS-*` / `DET-*` evidence IDs and unit ETAs.

---

## 6. Technical Architecture

```text
┌───────────────────────────────────────────────────────────────────────────┐
│ Frontend Command Centre (React 19, TypeScript, Vite, Tailwind, Leaflet)   │
│  • 8 Operational Pages across 5-Stage Loop (src/pages/*)                  │
│  • Deterministic Uncertainty, Risk & NBV Engine (uncertaintyEngine.ts)    │
│  • Client Image Preprocessing & SHA-256 Cache (imagePreprocessing.ts)     │
│  • Offline-Safe Tactical Grid + Optional Map Tiles (TacticalMap.tsx)      │
│  • Optional Firebase Firestore SDK (firebaseClient.ts)                    │
└───────────────────────────────┬───────────────────────────────────────────┘
                                │ Multipart POST / JSON (VITE_API_BASE_URL)
                                ▼
┌───────────────────────────────────────────────────────────────────────────┐
│ Backend API Proxy (Express 5, TypeScript, Multer, Zod, @google/genai)     │
│  • Security: CORS origin allowlist, CSP/headers, IP rate limiter,         │
│    magic-byte & extension checks, filename & prompt sanitization          │
│  • Reliability: SHA-256 response cache, ref-counted flight deduplication, │
│    transient 429/503 retries, configured model fallback, timeout & abort  │
│  • Key Isolation: GEMINI_API_KEY stays strictly server-side + redacted    │
└───────────────────────────────┬───────────────────────────────────────────┘
                                │ Base64 inline image bytes + strict JSON schema
                                ▼
                    [ Google Gemini Multimodal API ]
```

### Key Implemented API Endpoints (`backend/api/routes.ts`)
- `GET /api/health` — Backend liveness and Gemini configuration summary.
- `GET /api/gemini/status` — Live readiness (`gemini_live_ready` vs. `sample_demonstration_only`), active model, and configured fallback models.
- `POST /api/gemini/analyze-image` — Multipart upload (`image` JPEG/PNG/WebP `<=10 MB`, `sectorCode`, `modality`, `operatorNotes`); returns schema-validated structured observations and lifecycle timings (`Server-Timing` header).
- `POST /api/gemini/analyze-imagery` — Textual reconnaissance uncertainty assessment for an existing observation.
- `POST /api/gemini/plan-nbv` — Concise Gemini Next-Best-View mission brief for a sector's dominant uncertainty driver.

---

## 7. Real-World Impact

- **Prevents wasted rescue sorties**: Separating verified targets from ambiguous thermal/shadow anomalies stops teams from spending 60–90+ minutes on false alarms when a 10–15 minute UAV check can verify first.
- **Eliminates blind spots under real weather constraints**: Matches specific follow-up sensors (`Oblique UAV` for cloud underflight, `LiDAR` for canopy, `SAR` for smoke, `Thermal IR` for shadow) rather than repeating the same failed capture.
- **Operates reliably in degraded field conditions**: Includes client-side image compression before upload, offline-safe Leaflet tactical grid rendering (no hard dependency on external map tiles), and transparent fallback to local demonstration state when cloud services are unreachable.

---

## 8. Innovation & Differentiation

1. **Uncertainty as a First-Class Actionable Output**: Instead of hiding low-confidence predictions or showing a bare percentage, LIFELINE classifies the physical cause of uncertainty and links it directly to the exact sensor, altitude, and gimbal angle required to resolve it.
2. **Closed-Loop Perception-to-Tasking**: Live Gemini multimodal detections flow deterministically into the Uncertainty Engine and NBV Priority Queue (`Queue NBV` -> `Next-Best-View Planning` -> `Mission Control` metrics) while keeping coordinates anchored to verified sector geometry.
3. **Truthfulness & Provenance Guardrails by Construction**: Every panel distinguishes `Gemini Live`, `Firebase Live`, `Simulated`, and `Sample Data`, rejects schema-invalid or fabricated model outputs, and never presents unverified AI detections as confirmed casualties.
4. **Resilient Multimodal Engineering**: End-to-end client + server SHA-256 caching, caller-isolated concurrent request deduplication, bounded 429/503 backoff retries, model-aware `thinkingConfig`, and strict API key redaction.

---

## 9. Running & Verifying Locally

### Prerequisites
- Node.js 20+ and npm

### Environment Setup
Copy `.env.example` to `.env` and configure variables as needed:
```bash
cp .env.example .env
```
- **Backend (`backend/`)**:
  - `GEMINI_API_KEY` — Server-side Gemini API key (never prefixed with `VITE_`). If unset, the UI runs cleanly in clearly labelled Sample Demonstration Mode and returns `503 GEMINI_NOT_CONFIGURED` on live inference requests.
  - `GEMINI_MODEL` — Primary model (default `gemini-3.8-flash`).
  - `GEMINI_FALLBACK_MODELS` — Optional comma-separated supported fallback Gemini models (used only when configured).
  - `GEMINI_TIMEOUT_MS` — Optional backend request timeout (default `40000` ms).
  - `PORT` (default `8787`), `CORS_ORIGIN` (default `http://localhost:5173,http://127.0.0.1:5173`).
- **Frontend (`src/`)**:
  - `VITE_API_BASE_URL` (default `/api` or `http://localhost:8787/api`).
  - `VITE_FIREBASE_*` — Optional Firebase project credentials for live Firestore `Disaster Memory`.

### Scripts
```bash
npm install
npm run dev:api      # Start Express + Gemini backend proxy on :8787
npm run dev          # Start Vite frontend on :5173
npm run test:run     # Run Vitest unit & integration suite
npm run typecheck    # Typecheck both frontend and backend
npm run build        # Build production frontend bundle
npm run build:backend # Compile backend TypeScript to dist-backend/
```
