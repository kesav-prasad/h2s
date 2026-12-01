import {
  memo,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  ChevronRight,
  Compass,
  Eye,
  EyeOff,
  Loader2,
  Maximize2,
  RotateCcw,
  Sparkles,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { PageHeader, Panel, ProvenanceTag, StatusBadge } from '@/components/UiPrimitives';
import {
  CLIENT_ALLOWED_IMAGE_TYPES,
  analyzeUploadedDisasterImage,
  validateClientImageFile,
} from '@/gemini/geminiClient';
import {
  assessGeminiAnalysisUncertainty,
  rankInvestigationTargetsDeterministically,
} from '@/intelligence/uncertaintyEngine';
import type {
  AerialObservation,
  AnalysisStage,
  DetectionRecord,
  DeterministicNbvTarget,
  DisasterSector,
  GeminiMultimodalAnalysisResult,
  GeminiStructuredObservation,
  LifecyclePerformanceReport,
  PageId,
  SensorModality,
} from '@/types/disaster';
import {
  formatModalityLabel,
  formatNumber,
  formatPct,
  formatUncertaintyDriver,
  formatUtcDateTime,
} from '@/utils/formatters';

interface ImageIntelligencePageProps {
  observations: AerialObservation[];
  detections: DetectionRecord[];
  sectors: DisasterSector[];
  selectedSectorId: string;
  latestGeminiAnalysis: GeminiMultimodalAnalysisResult | null;
  onAnalysisComplete: (result: GeminiMultimodalAnalysisResult) => void;
  onPromoteNbvTarget: (target: DeterministicNbvTarget) => void;
  onNavigate: (page: PageId) => void;
}

type ResultTabId = 'detections' | 'damage' | 'uncertainty' | 'actions';

const STAGE_LABELS: Record<AnalysisStage, string> = {
  idle: 'Ready for imagery',
  preparing: '1/5 Preparing image',
  uploading: '2/5 Uploading image',
  analyzing: '3/5 Analysing with Gemini',
  validating: '4/5 Validating observations',
  building_report: '5/5 Building intelligence report',
  complete: 'Analysis complete',
  error: 'Analysis failed',
  cancelled: 'Analysis cancelled',
};

const RESULT_TABS: { id: ResultTabId; label: string }[] = [
  { id: 'detections', label: 'Detections' },
  { id: 'damage', label: 'Damage Assessment' },
  { id: 'uncertainty', label: 'Uncertainty Analysis' },
  { id: 'actions', label: 'Recommended Actions' },
];

function severityColor(severity: GeminiStructuredObservation['severity']): string {
  switch (severity) {
    case 'critical':
      return '#EF4444';
    case 'high':
      return '#F59E0B';
    case 'moderate':
      return '#22D3EE';
    case 'low':
      return '#10B981';
  }
}

function severityTone(
  severity: GeminiStructuredObservation['severity'],
): 'red' | 'amber' | 'cyan' | 'emerald' {
  switch (severity) {
    case 'critical':
      return 'red';
    case 'high':
      return 'amber';
    case 'moderate':
      return 'cyan';
    case 'low':
      return 'emerald';
  }
}

export function ImageIntelligencePage({
  observations,
  detections,
  sectors,
  selectedSectorId,
  latestGeminiAnalysis,
  onAnalysisComplete,
  onPromoteNbvTarget,
  onNavigate,
}: ImageIntelligencePageProps) {
  const initialSectorCode =
    sectors.find((s) => s.id === selectedSectorId)?.code ?? sectors[0]?.code ?? 'SEC-A1';

  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [imageDimensions, setImageDimensions] = useState<{ width: number; height: number } | null>(
    null,
  );
  const [selectionMs, setSelectionMs] = useState<number>(0);

  const [uploadSectorCode, setUploadSectorCode] = useState<string>(initialSectorCode);
  const [uploadModality, setUploadModality] = useState<SensorModality>('OBLIQUE_UAV');
  const [operatorNotes, setOperatorNotes] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  const [analysisStage, setAnalysisStage] = useState<AnalysisStage>(
    latestGeminiAnalysis ? 'complete' : 'idle',
  );
  const [uploadError, setUploadError] = useState<{ code: string; message: string } | null>(null);
  const [activeAnalysis, setActiveAnalysis] = useState<GeminiMultimodalAnalysisResult | null>(
    latestGeminiAnalysis,
  );
  const [perfReport, setPerfReport] = useState<LifecyclePerformanceReport | null>(null);

  // Viewer Zoom, Pan & Interactive Detection Selection
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [showOverlays, setShowOverlays] = useState(true);
  const [selectedObsIdx, setSelectedObsIdx] = useState<number | null>(null);
  const panOriginRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const livePanRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const transformWrapperRef = useRef<HTMLDivElement | null>(null);

  // Right Panel Intelligence Tabs & Expansion
  const [activeTab, setActiveTab] = useState<ResultTabId>('detections');
  const [expandedObsIndices, setExpandedObsIndices] = useState<Record<number, boolean>>({});
  const [promotedIds, setPromotedIds] = useState<Record<string, boolean>>({});

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const intelligenceHeadingId = useId();
  const tabButtonRefs = useRef<Record<ResultTabId, HTMLButtonElement | null>>({
    detections: null,
    damage: null,
    uncertainty: null,
    actions: null,
  });

  const isRunning =
    analysisStage === 'preparing' ||
    analysisStage === 'uploading' ||
    analysisStage === 'analyzing' ||
    analysisStage === 'validating' ||
    analysisStage === 'building_report';

  useEffect(() => {
    if (!uploadFile) {
      setPreviewUrl(null);
      setImageDimensions(null);
      return;
    }
    const objectUrl = URL.createObjectURL(uploadFile);
    setPreviewUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [uploadFile]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const targetSector = useMemo(
    () => sectors.find((s) => s.code === uploadSectorCode) ?? sectors[0],
    [sectors, uploadSectorCode],
  );

  const analysisSector = useMemo(
    () =>
      activeAnalysis
        ? (sectors.find((s) => s.code === activeAnalysis.sectorCode) ?? targetSector)
        : targetSector,
    [activeAnalysis, sectors, targetSector],
  );

  const uncertaintySummary = useMemo(
    () => (activeAnalysis ? assessGeminiAnalysisUncertainty(activeAnalysis) : null),
    [activeAnalysis],
  );

  const rankedNbvTargets = useMemo(() => {
    if (!activeAnalysis || !analysisSector) return [];
    return rankInvestigationTargetsDeterministically(activeAnalysis, analysisSector);
  }, [activeAnalysis, analysisSector]);

  const damageObservations = useMemo(() => {
    if (!activeAnalysis) return [];
    return activeAnalysis.analysis.observations.filter((obs) =>
      /build|struct|roof|bridge|road|flood|water|infra|pier|substation|vehicle|collapse/.test(
        `${obs.object_class} ${obs.description}`.toLowerCase(),
      ),
    );
  }, [activeAnalysis]);

  function resetViewerTransform() {
    livePanRef.current = { x: 0, y: 0 };
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }

  function handleSelectedFile(file: File | undefined) {
    if (!file) return;
    const selectStart = performance.now();
    setUploadError(null);
    setSelectedObsIdx(null);
    setExpandedObsIndices({});
    resetViewerTransform();

    const validationErr = validateClientImageFile(file);
    if (validationErr) {
      setUploadFile(null);
      setAnalysisStage('error');
      setUploadError({ code: validationErr.code, message: validationErr.message });
      return;
    }

    setUploadFile(file);
    setAnalysisStage('idle');
    setSelectionMs(Math.round((performance.now() - selectStart) * 100) / 100);
  }

  function handleFileInputChange(e: ChangeEvent<HTMLInputElement>) {
    const selected = e.target.files?.[0];
    e.target.value = '';
    handleSelectedFile(selected);
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
    handleSelectedFile(e.dataTransfer.files?.[0]);
  }

  function handleCancelAnalysis() {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setAnalysisStage('cancelled');
  }

  async function handleAnalyzeImage() {
    if (!uploadFile) {
      setAnalysisStage('error');
      setUploadError({
        code: 'VALIDATION_ERROR',
        message: 'Select a JPEG, PNG, or WebP aerial disaster image before running analysis.',
      });
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setUploadError(null);
    setSelectedObsIdx(null);
    setAnalysisStage('preparing');

    const response = await analyzeUploadedDisasterImage({
      file: uploadFile,
      sectorCode: uploadSectorCode,
      modality: uploadModality,
      operatorNotes: operatorNotes.trim() || undefined,
      imageSelectionMs: selectionMs,
      signal: controller.signal,
      onStageChange: (stage) => {
        if (abortControllerRef.current === controller && !controller.signal.aborted) {
          setAnalysisStage(stage);
        }
      },
    });

    const isCurrentRequest = abortControllerRef.current === controller;
    if (isCurrentRequest) {
      abortControllerRef.current = null;
    } else if (controller.signal.aborted) {
      return;
    }

    if (!response.ok) {
      setAnalysisStage(response.code === 'REQUEST_CANCELLED' ? 'cancelled' : 'error');
      if (response.code !== 'REQUEST_CANCELLED') {
        setUploadError({ code: response.code, message: response.message });
      }
      return;
    }

    const renderStart = performance.now();
    setActiveAnalysis(response.result);
    onAnalysisComplete(response.result);
    setAnalysisStage('complete');
    setActiveTab('detections');

    const finalizeReport = () => {
      const renderMs = Math.round((performance.now() - renderStart) * 100) / 100;
      setPerfReport({
        ...response.performanceReport,
        frontendRenderMs: renderMs,
      });
    };

    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(finalizeReport);
    } else {
      finalizeReport();
    }
  }

  function handleSelectDetection(idx: number) {
    setSelectedObsIdx((prev) => (prev === idx ? null : idx));
    setExpandedObsIndices((prev) => ({ ...prev, [idx]: true }));
    setActiveTab('detections');
  }

  function handlePointerDown(e: PointerEvent<HTMLDivElement>) {
    if (zoom <= 1) return;
    setIsPanning(true);
    livePanRef.current = pan;
    panOriginRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
  }

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    if (!isPanning || !panOriginRef.current) return;
    const dx = e.clientX - panOriginRef.current.x;
    const dy = e.clientY - panOriginRef.current.y;
    const nextPan = { x: panOriginRef.current.panX + dx, y: panOriginRef.current.panY + dy };
    livePanRef.current = nextPan;
    if (transformWrapperRef.current) {
      transformWrapperRef.current.style.transform = `translate(${nextPan.x}px, ${nextPan.y}px) scale(${zoom})`;
    }
  }

  function handlePointerUp() {
    if (!isPanning) return;
    setIsPanning(false);
    panOriginRef.current = null;
    const nextPan = livePanRef.current;
    if (nextPan.x !== pan.x || nextPan.y !== pan.y) {
      setPan(nextPan);
    }
  }

  function handleViewerKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (!previewUrl) return;
    const panStep = 24;
    if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      setZoom((z) => Math.min(4, Math.round((z + 0.5) * 10) / 10));
    } else if (e.key === '-') {
      e.preventDefault();
      setZoom((z) => Math.max(1, Math.round((z - 0.5) * 10) / 10));
    } else if (e.key === '0') {
      e.preventDefault();
      resetViewerTransform();
    } else if (zoom > 1) {
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setPan((p) => ({ ...p, y: p.y + panStep }));
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setPan((p) => ({ ...p, y: p.y - panStep }));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setPan((p) => ({ ...p, x: p.x + panStep }));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setPan((p) => ({ ...p, x: p.x - panStep }));
      }
    }
  }

  function focusAndSelectTab(tabId: ResultTabId) {
    setActiveTab(tabId);
    tabButtonRefs.current[tabId]?.focus();
  }

  function handleTabKeyDown(e: KeyboardEvent<HTMLButtonElement>, currentIdx: number) {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      const next = RESULT_TABS[(currentIdx + 1) % RESULT_TABS.length];
      if (next) focusAndSelectTab(next.id);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      const prev = RESULT_TABS[(currentIdx - 1 + RESULT_TABS.length) % RESULT_TABS.length];
      if (prev) focusAndSelectTab(prev.id);
    } else if (e.key === 'Home') {
      e.preventDefault();
      const first = RESULT_TABS[0];
      if (first) focusAndSelectTab(first.id);
    } else if (e.key === 'End') {
      e.preventDefault();
      const last = RESULT_TABS[RESULT_TABS.length - 1];
      if (last) focusAndSelectTab(last.id);
    }
  }

  const statusTone: 'neutral' | 'cyan' | 'amber' | 'red' | 'emerald' =
    analysisStage === 'error'
      ? 'red'
      : analysisStage === 'cancelled'
        ? 'amber'
        : analysisStage === 'complete'
          ? 'emerald'
          : isRunning
            ? 'cyan'
            : 'neutral';

  return (
    <div className="space-y-5">
      <PageHeader
        stageTag="02 · EVIDENCE — WHAT HAVE WE DETECTED?"
        title="Image Intelligence"
        description="Analyze aerial disaster imagery with Gemini Vision to extract grounded detections, surface visibility blind spots, and rank Next-Best-View follow-up passes."
        context={
          <span className="font-mono text-xs text-slate-400">
            Sector {uploadSectorCode} · {formatModalityLabel(uploadModality)}
          </span>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <span aria-live="polite" aria-atomic="true">
              <StatusBadge label={STAGE_LABELS[analysisStage]} tone={statusTone} />
            </span>
            {activeAnalysis?.cacheHit ? <StatusBadge label="Cached Result" tone="cyan" /> : null}
          </div>
        }
      />

      {/* 3-PANEL PROFESSIONAL IMAGERY WORKSPACE */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* LEFT PANEL — INGESTION */}
        <div className="xl:col-span-3">
          <Panel title="Ingestion" subtitle="Upload aerial frame; coordinates stay grounded to sector">
            <div className="space-y-3.5 text-xs">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                className={`rounded border border-dashed px-3 py-4 text-center transition-colors ${
                  isDragging
                    ? 'border-cyan-400 bg-cyan-950/20'
                    : 'border-[#283650] bg-[#090E18] hover:border-cyan-500/50'
                }`}
              >
                <Upload className="mx-auto h-4 w-4 text-cyan-400" aria-hidden="true" />
                <p className="mt-1.5 font-medium text-slate-200">Drop aerial image or browse</p>
                <p id="upload-format-hint" className="mt-0.5 text-[11px] text-slate-400">
                  JPEG, PNG, WebP · ≤10 MB
                </p>
                <input
                  ref={fileInputRef}
                  id="disaster-image-upload"
                  type="file"
                  tabIndex={-1}
                  accept={CLIENT_ALLOWED_IMAGE_TYPES.join(',')}
                  onChange={handleFileInputChange}
                  aria-label="Upload aerial disaster image"
                  className="sr-only"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  aria-describedby="upload-format-hint"
                  className="mt-2.5 rounded border border-[#283650] bg-[#121A2A] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-400/60"
                >
                  Select Image File
                </button>
              </div>

              {uploadFile ? (
                <div className="space-y-1 rounded border border-[#1B2538] bg-[#090E18] px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium text-slate-200">{uploadFile.name}</span>
                    <span className="font-mono text-[11px] text-slate-400">
                      {(uploadFile.size / 1024).toFixed(0)} KB
                    </span>
                  </div>
                  <div className="flex items-center justify-between font-mono text-[10px] text-slate-400">
                    <span>
                      {imageDimensions
                        ? `${imageDimensions.width} × ${imageDimensions.height} px`
                        : uploadFile.type}
                    </span>
                    {perfReport?.wasRecompressed ? (
                      <span className="text-cyan-300">
                        Sent {(perfReport.processedBytes / 1024).toFixed(0)} KB
                      </span>
                    ) : null}
                  </div>
                </div>
              ) : null}

              <label htmlFor="upload-sector-select" className="block">
                <span className="block font-medium text-slate-300">Target Sector</span>
                <select
                  id="upload-sector-select"
                  value={uploadSectorCode}
                  onChange={(e) => setUploadSectorCode(e.target.value)}
                  className="mt-1 w-full rounded border border-[#283650] bg-[#090E18] px-2.5 py-1.5 text-xs text-slate-200 focus-visible:outline-2 focus-visible:outline-cyan-400"
                >
                  {sectors.map((s) => (
                    <option key={s.id} value={s.code}>
                      {s.code} — {s.name}
                    </option>
                  ))}
                </select>
              </label>

              <label htmlFor="upload-modality-select" className="block">
                <span className="block font-medium text-slate-300">Capture Modality</span>
                <select
                  id="upload-modality-select"
                  value={uploadModality}
                  onChange={(e) => setUploadModality(e.target.value as SensorModality)}
                  className="mt-1 w-full rounded border border-[#283650] bg-[#090E18] px-2.5 py-1.5 text-xs text-slate-200 focus-visible:outline-2 focus-visible:outline-cyan-400"
                >
                  <option value="OBLIQUE_UAV">Oblique UAV</option>
                  <option value="EO_OPTICAL">EO Optical</option>
                  <option value="THERMAL_IR">Thermal IR</option>
                  <option value="SAR_RADAR">SAR Radar</option>
                  <option value="LIDAR">LiDAR</option>
                </select>
              </label>

              <label htmlFor="operator-notes-input" className="block">
                <span className="block font-medium text-slate-300">Operator Notes</span>
                <input
                  id="operator-notes-input"
                  type="text"
                  value={operatorNotes}
                  onChange={(e) => setOperatorNotes(e.target.value)}
                  placeholder="Optional focus cue..."
                  className="mt-1 w-full rounded border border-[#283650] bg-[#090E18] px-2.5 py-1.5 text-xs text-slate-200 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-cyan-400"
                />
              </label>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={isRunning || !uploadFile}
                  onClick={() => void handleAnalyzeImage()}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded border border-cyan-500/60 bg-cyan-950/50 px-3 py-2 text-xs font-semibold text-cyan-100 hover:bg-cyan-900/50 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {isRunning ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      {STAGE_LABELS[analysisStage]}
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      Run Multimodal Gemini Analysis
                    </>
                  )}
                </button>

                {isRunning ? (
                  <button
                    type="button"
                    onClick={handleCancelAnalysis}
                    aria-label="Cancel analysis"
                    className="inline-flex items-center gap-1 rounded border border-[#283650] bg-[#121A2A] px-2.5 py-2 text-xs text-slate-300 hover:border-red-500/50 hover:text-red-300"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    Cancel
                  </button>
                ) : null}

                {!isRunning && uploadError && uploadFile ? (
                  <button
                    type="button"
                    onClick={() => void handleAnalyzeImage()}
                    className="inline-flex items-center gap-1 rounded border border-amber-500/50 bg-amber-950/40 px-2.5 py-2 text-xs font-medium text-amber-200 hover:bg-amber-900/50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    Retry
                  </button>
                ) : null}
              </div>

              {uploadError ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded border border-red-500/45 bg-red-950/25 p-2.5 text-[11px] text-red-200"
                >
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" aria-hidden="true" />
                  <div className="min-w-0">
                    <div className="font-mono font-semibold text-red-300">{uploadError.code}</div>
                    <p className="mt-0.5 leading-snug">{uploadError.message}</p>
                  </div>
                </div>
              ) : null}
            </div>
          </Panel>
        </div>

        {/* CENTRE — IMAGE VIEWER (auto-fit aspect-preserving container + clickable boxes) */}
        <div className="xl:col-span-5">
          <Panel
            title="Image Viewer"
            subtitle={
              activeAnalysis
                ? `${activeAnalysis.analysisId} · Click a bounding box to highlight detection`
                : 'Auto-fit evidence frame with zoom, pan & overlays'
            }
            action={
              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(1, Math.round((z - 0.5) * 10) / 10))}
                  disabled={!previewUrl || zoom <= 1}
                  aria-label="Zoom out"
                  className="rounded border border-[#283650] bg-[#121A2A] p-1 text-slate-300 hover:border-cyan-500/50 disabled:opacity-40"
                >
                  <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <span
                  aria-live="polite"
                  aria-label={`Zoom level ${Math.round(zoom * 100)}%`}
                  className="min-w-[40px] text-center font-mono text-[11px] text-slate-300"
                >
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(4, Math.round((z + 0.5) * 10) / 10))}
                  disabled={!previewUrl || zoom >= 4}
                  aria-label="Zoom in"
                  className="rounded border border-[#283650] bg-[#121A2A] p-1 text-slate-300 hover:border-cyan-500/50 disabled:opacity-40"
                >
                  <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={resetViewerTransform}
                  disabled={!previewUrl || (zoom === 1 && pan.x === 0 && pan.y === 0)}
                  aria-label="Reset zoom and pan"
                  className="rounded border border-[#283650] bg-[#121A2A] p-1 text-slate-300 hover:border-cyan-500/50 disabled:opacity-40"
                >
                  <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                {activeAnalysis ? (
                  <button
                    type="button"
                    onClick={() => setShowOverlays((v) => !v)}
                    aria-pressed={showOverlays}
                    className="inline-flex items-center gap-1 rounded border border-[#283650] bg-[#121A2A] px-2 py-1 text-[11px] text-slate-300 hover:border-cyan-500/50"
                  >
                    {showOverlays ? (
                      <>
                        <Eye className="h-3 w-3 text-cyan-400" aria-hidden="true" />
                        Boxes
                      </>
                    ) : (
                      <>
                        <EyeOff className="h-3 w-3 text-slate-400" aria-hidden="true" />
                        Hidden
                      </>
                    )}
                  </button>
                ) : null}
              </div>
            }
          >
            {previewUrl ? (
              <div className="space-y-2">
                <div
                  tabIndex={0}
                  role="region"
                  aria-label="Aerial image inspection viewport. Use plus and minus keys to zoom, zero to reset, and arrow keys to pan when zoomed."
                  onKeyDown={handleViewerKeyDown}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerLeave={handlePointerUp}
                  className={`relative flex min-h-[240px] max-h-[520px] items-center justify-center overflow-hidden rounded border border-[#1B2538] bg-[#070B12] focus-visible:outline-2 focus-visible:outline-cyan-400 sm:min-h-[340px] ${
                    zoom > 1 ? (isPanning ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-default'
                  }`}
                >
                  <div
                    ref={transformWrapperRef}
                    className={`relative flex w-full items-center justify-center select-none ${
                      isPanning ? '' : 'transition-transform duration-75'
                    }`}
                    style={{
                      transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                      transformOrigin: 'center center',
                    }}
                  >
                    <div className="relative inline-block">
                      <img
                        src={previewUrl}
                        alt={
                          uploadFile
                            ? `Uploaded ${formatModalityLabel(uploadModality)} aerial disaster image for sector ${uploadSectorCode}: ${uploadFile.name}`
                            : 'Uploaded aerial disaster frame'
                        }
                        draggable={false}
                        onLoad={(e) => {
                          const target = e.currentTarget;
                          if (target.naturalWidth && target.naturalHeight) {
                            setImageDimensions({
                              width: target.naturalWidth,
                              height: target.naturalHeight,
                            });
                          }
                        }}
                        className="block max-h-[500px] w-full object-contain"
                      />
                      {activeAnalysis && showOverlays ? (
                        <svg
                          viewBox="0 0 1000 1000"
                          preserveAspectRatio="none"
                          role="group"
                          className="absolute inset-0 h-full w-full"
                          aria-label="Gemini normalized bounding box overlay"
                        >
                          {activeAnalysis.analysis.observations.map((obs, idx) => {
                            const stroke = severityColor(obs.severity);
                            const isSelected = selectedObsIdx === idx;
                            return (
                              <g
                                key={`${obs.object_class}-${idx}`}
                                role="button"
                                tabIndex={0}
                                aria-pressed={isSelected}
                                aria-label={`Detection #${idx + 1}: ${obs.object_class}, ${obs.severity} severity, ${formatPct(obs.confidence)} confidence`}
                                className="cursor-pointer focus-visible:outline-2 focus-visible:outline-cyan-400"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleSelectDetection(idx);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    handleSelectDetection(idx);
                                  }
                                }}
                              >
                                <rect
                                  x={obs.bounding_box.x}
                                  y={obs.bounding_box.y}
                                  width={obs.bounding_box.width}
                                  height={obs.bounding_box.height}
                                  fill={stroke}
                                  fillOpacity={isSelected ? 0.25 : 0.08}
                                  stroke={stroke}
                                  strokeWidth={isSelected ? 7 : 4}
                                  strokeDasharray={obs.requires_verification ? '12 8' : undefined}
                                />
                                <rect
                                  x={obs.bounding_box.x}
                                  y={Math.max(0, obs.bounding_box.y - 34)}
                                  width={Math.min(
                                    480,
                                    Math.max(180, obs.object_class.length * 16 + 100),
                                  )}
                                  height={30}
                                  fill="#070B12"
                                  fillOpacity="0.9"
                                />
                                <text
                                  x={obs.bounding_box.x + 8}
                                  y={Math.max(22, obs.bounding_box.y - 12)}
                                  fill={stroke}
                                  fontSize="20"
                                  fontFamily="monospace"
                                  fontWeight="600"
                                >
                                  #{idx + 1} {obs.object_class} · {formatPct(obs.confidence)}
                                </text>
                              </g>
                            );
                          })}
                        </svg>
                      ) : null}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-slate-400">
                  <span>
                    {imageDimensions
                      ? `${imageDimensions.width} × ${imageDimensions.height} px`
                      : 'Decoding dimensions...'}
                  </span>
                  <span>
                    {zoom > 1
                      ? 'Drag or use arrow keys to pan'
                      : 'Click bounding box or zoom to inspect'}
                  </span>
                </div>
              </div>
            ) : (
              <div className="flex h-[280px] flex-col items-center justify-center rounded border border-[#1B2538] bg-[#090E18] p-6 text-center sm:h-[380px]">
                <Camera className="h-7 w-7 text-slate-400" aria-hidden="true" />
                <p className="mt-2.5 text-sm font-medium text-slate-300">No aerial frame loaded</p>
                <p className="mt-1 max-w-xs text-xs text-slate-400">
                  Upload a JPEG, PNG, or WebP aerial image on the left to inspect bounding boxes and
                  uncertainty findings.
                </p>
              </div>
            )}
          </Panel>
        </div>

        {/* RIGHT PANEL — INTELLIGENCE (4 Organized Sections) */}
        <div className="xl:col-span-4">
          <section
            aria-labelledby={intelligenceHeadingId}
            className="flex h-full flex-col rounded-md border border-[#1B2538] bg-[#0D131F]"
          >
            <header className="border-b border-[#1B2538] px-4 pt-3">
              <div className="flex items-center justify-between gap-2 pb-2">
                <h2 id={intelligenceHeadingId} className="text-sm font-medium text-slate-100">
                  Intelligence
                </h2>
                {activeAnalysis ? <ProvenanceTag provenance="gemini_live" /> : null}
              </div>

              <div
                role="tablist"
                aria-label="Analysis result views"
                className="flex flex-nowrap gap-1 overflow-x-auto py-0.5"
              >
                {RESULT_TABS.map((tab, idx) => {
                  const isSelected = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      ref={(el) => {
                        tabButtonRefs.current[tab.id] = el;
                      }}
                      id={`tab-${tab.id}`}
                      role="tab"
                      type="button"
                      aria-selected={isSelected}
                      aria-controls={`panel-${tab.id}`}
                      tabIndex={isSelected ? 0 : -1}
                      onClick={() => setActiveTab(tab.id)}
                      onKeyDown={(e) => handleTabKeyDown(e, idx)}
                      className={`shrink-0 whitespace-nowrap border-b-2 px-2 py-2 text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-cyan-400 ${
                        isSelected
                          ? 'border-b-cyan-400 text-slate-50'
                          : 'border-b-transparent text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </header>

            <div className="flex-1 overflow-y-auto p-4 text-xs">
              {!activeAnalysis || !uncertaintySummary ? (
                <div className="flex h-full min-h-[280px] flex-col justify-center rounded border border-[#1B2538] bg-[#090E18] p-4 text-slate-400">
                  <p className="font-medium text-slate-200">Awaiting multimodal analysis</p>
                  <p className="mt-1.5 leading-relaxed">
                    Once Gemini analyses an uploaded aerial frame, structured detections, structural
                    damage summaries, epistemic uncertainty causes, and ranked Next-Best-View actions
                    appear here.
                  </p>
                </div>
              ) : (
                <>
                  {/* 1. DETECTIONS */}
                  {activeTab === 'detections' ? (
                    <div
                      id="panel-detections"
                      role="tabpanel"
                      aria-labelledby="tab-detections"
                      tabIndex={0}
                      className="space-y-2.5"
                    >
                      {activeAnalysis.analysis.observations.length === 0 ? (
                        <p className="text-slate-400">
                          No discrete object bounding boxes returned for this frame.
                        </p>
                      ) : (
                        activeAnalysis.analysis.observations.map((obs, idx) => {
                          const isSelected = selectedObsIdx === idx;
                          const isExpanded = Boolean(expandedObsIndices[idx]) || isSelected;
                          return (
                            <button
                              key={`${obs.object_class}-${idx}`}
                              type="button"
                              onClick={() => handleSelectDetection(idx)}
                              aria-expanded={isExpanded}
                              aria-pressed={isSelected}
                              className={`w-full cursor-pointer rounded border p-3 text-left transition-colors ${
                                isSelected
                                  ? 'border-cyan-400/70 bg-[#121A2A]'
                                  : 'border-[#1B2538] bg-[#090E18] hover:border-[#283650]'
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono text-cyan-300">#{idx + 1}</span>
                                  <span className="font-medium text-slate-100">
                                    {obs.object_class}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <StatusBadge
                                    label={obs.severity}
                                    tone={severityTone(obs.severity)}
                                  />
                                  <span className="font-mono text-slate-200">
                                    {formatPct(obs.confidence)}
                                  </span>
                                </div>
                              </div>

                              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-slate-400">
                                <span>
                                  Box [{obs.bounding_box.x}, {obs.bounding_box.y},{' '}
                                  {obs.bounding_box.width}×{obs.bounding_box.height}]
                                </span>
                                <span
                                  className={
                                    obs.requires_verification ? 'text-amber-300' : 'text-emerald-300'
                                  }
                                >
                                  {obs.requires_verification
                                    ? 'Requires verification'
                                    : 'Verified clarity'}
                                </span>
                              </div>

                              {isExpanded ? (
                                <p className="mt-2 border-t border-[#1B2538] pt-2 text-slate-300">
                                  {obs.description}
                                </p>
                              ) : null}
                            </button>
                          );
                        })
                      )}
                    </div>
                  ) : null}

                  {/* 2. DAMAGE ASSESSMENT */}
                  {activeTab === 'damage' ? (
                    <div
                      id="panel-damage"
                      role="tabpanel"
                      aria-labelledby="tab-damage"
                      tabIndex={0}
                      className="space-y-3"
                    >
                      <div className="rounded border border-[#1B2538] bg-[#090E18] p-3">
                        <div className="font-mono text-[11px] text-cyan-300">
                          {activeAnalysis.analysis.disaster_type}
                        </div>
                        <p className="mt-1 leading-relaxed text-slate-200">
                          {activeAnalysis.analysis.scene_summary}
                        </p>
                      </div>

                      <div>
                        <h3 className="font-medium text-slate-200">
                          Structural & Infrastructure Findings ({damageObservations.length})
                        </h3>
                        {damageObservations.length === 0 ? (
                          <p className="mt-1 text-slate-400">
                            No structural or infrastructure classes flagged.
                          </p>
                        ) : (
                          <ul className="mt-2 space-y-2">
                            {damageObservations.map((obs, i) => (
                              <li
                                key={i}
                                className="rounded border border-[#1B2538] bg-[#090E18] p-2.5"
                              >
                                <div className="flex items-center justify-between">
                                  <span className="font-medium text-slate-100">
                                    {obs.object_class}
                                  </span>
                                  <StatusBadge
                                    label={obs.severity}
                                    tone={severityTone(obs.severity)}
                                  />
                                </div>
                                <p className="mt-1 text-slate-400">{obs.description}</p>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      {activeAnalysis.analysis.critical_zones.length > 0 ? (
                        <div>
                          <h3 className="font-medium text-slate-200">Critical Zones</h3>
                          <ul className="mt-1.5 space-y-1">
                            {activeAnalysis.analysis.critical_zones.map((z, i) => (
                              <li
                                key={i}
                                className="rounded border border-[#1B2538] bg-[#090E18] px-2.5 py-1.5 text-slate-300"
                              >
                                {z}
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {/* 3. UNCERTAINTY ANALYSIS */}
                  {activeTab === 'uncertainty' ? (
                    <div
                      id="panel-uncertainty"
                      role="tabpanel"
                      aria-labelledby="tab-uncertainty"
                      tabIndex={0}
                      className="space-y-3"
                    >
                      <div className="grid grid-cols-2 gap-2">
                        <div className="rounded border border-[#1B2538] bg-[#090E18] p-2.5">
                          <div className="text-slate-400">Overall Uncertainty</div>
                          <div className="mt-0.5 font-mono text-base font-semibold text-amber-300">
                            {formatPct(uncertaintySummary.overallUncertaintyScore)}
                          </div>
                        </div>
                        <div className="rounded border border-[#1B2538] bg-[#090E18] p-2.5">
                          <div className="text-slate-400">Primary Barrier</div>
                          <div className="mt-0.5 font-medium text-slate-100">
                            {formatUncertaintyDriver(uncertaintySummary.dominantDriver)}
                          </div>
                        </div>
                      </div>

                      <div className="space-y-2">
                        {activeAnalysis.analysis.observations
                          .filter((o) => o.uncertainty_reasons.length > 0 || o.requires_verification)
                          .map((obs, i) => (
                            <div
                              key={i}
                              className="rounded border border-[#1B2538] bg-[#090E18] p-2.5"
                            >
                              <div className="flex items-center justify-between">
                                <span className="font-medium text-slate-100">
                                  {obs.object_class}
                                </span>
                                <span className="font-mono text-amber-300">
                                  {formatPct(obs.confidence)} conf
                                </span>
                              </div>
                              <p className="mt-1 text-slate-400">
                                {obs.uncertainty_reasons.join(' · ') ||
                                  'Requires secondary aerial verification'}
                              </p>
                            </div>
                          ))}
                      </div>

                      {activeAnalysis.analysis.limitations.length > 0 ? (
                        <div>
                          <h3 className="font-medium text-slate-200">Sensor & Visibility Limits</h3>
                          <ul className="mt-1.5 space-y-1">
                            {activeAnalysis.analysis.limitations.map((lim, i) => (
                              <li
                                key={i}
                                className="rounded border border-[#1B2538] bg-[#090E18] px-2.5 py-1.5 text-slate-300"
                              >
                                {lim}
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {/* 4. RECOMMENDED ACTIONS */}
                  {activeTab === 'actions' ? (
                    <div
                      id="panel-actions"
                      role="tabpanel"
                      aria-labelledby="tab-actions"
                      tabIndex={0}
                      className="space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400">Deterministic NBV Ranking</span>
                        <button
                          type="button"
                          onClick={() => onNavigate('next-best-view')}
                          className="font-mono text-[11px] text-cyan-300 hover:underline"
                        >
                          Open Planner →
                        </button>
                      </div>

                      {rankedNbvTargets.length === 0 ? (
                        <p className="text-slate-400">
                          All detections meet verification confidence thresholds.
                        </p>
                      ) : (
                        <ul className="space-y-2.5">
                          {rankedNbvTargets.map((target) => {
                            const isPromoted = Boolean(promotedIds[target.id]);
                            return (
                              <li
                                key={target.id}
                                className="rounded border border-[#1B2538] bg-[#090E18] p-3"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div>
                                    <span className="font-mono text-cyan-300">#{target.rank}</span>{' '}
                                    <span className="font-medium text-slate-100">
                                      {target.targetName}
                                    </span>
                                  </div>
                                  <span className="font-mono text-[11px] text-cyan-300">
                                    Score {target.priorityScore.toFixed(1)}
                                  </span>
                                </div>
                                <p className="mt-1 text-slate-400">{target.rationale}</p>
                                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-slate-300">
                                  <span>
                                    {formatModalityLabel(target.recommendedModality)} ·{' '}
                                    {target.recommendedAngleDeg}° · {target.estimatedFlightMin}m
                                  </span>
                                  {isPromoted ? (
                                    <span className="inline-flex items-center gap-1 text-emerald-400">
                                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                      Queued
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        onPromoteNbvTarget(target);
                                        setPromotedIds((prev) => ({
                                          ...prev,
                                          [target.id]: true,
                                        }));
                                      }}
                                      className="inline-flex items-center gap-1 rounded border border-cyan-500/50 bg-cyan-950/40 px-2 py-0.5 text-cyan-200 hover:bg-cyan-900/50"
                                    >
                                      <Compass className="h-3 w-3" aria-hidden="true" />
                                      Queue NBV
                                    </button>
                                  )}
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  ) : null}
                </>
              )}
            </div>
          </section>
        </div>
      </div>

      {/* Progressive Disclosure: Performance Timing Report */}
      {perfReport ? (
        <details
          open={import.meta.env.DEV}
          className="rounded-md border border-[#1B2538] bg-[#0D131F] px-4 py-3 text-xs"
        >
          <summary className="cursor-pointer rounded font-mono text-[11px] text-slate-300 hover:text-cyan-300 focus-visible:outline-2 focus-visible:outline-cyan-400">
            Performance Report · End-to-End {perfReport.totalEndToEndMs.toFixed(1)} ms
            {perfReport.cacheHit ? ` (${perfReport.cacheLayer} cache hit)` : ''} · Payload{' '}
            {(perfReport.originalBytes / 1024).toFixed(0)} KB →{' '}
            {(perfReport.processedBytes / 1024).toFixed(0)} KB
          </summary>
          <div className="mt-3 grid grid-cols-2 gap-2 font-mono text-[11px] sm:grid-cols-4 lg:grid-cols-7">
            <div className="rounded border border-[#1B2538] bg-[#090E18] p-2">
              <div className="text-[10px] text-slate-400">Selection</div>
              <div>{perfReport.imageSelectionMs} ms</div>
            </div>
            <div className="rounded border border-[#1B2538] bg-[#090E18] p-2">
              <div className="text-[10px] text-slate-400">Preprocess</div>
              <div>{perfReport.preprocessingMs} ms</div>
            </div>
            <div className="rounded border border-[#1B2538] bg-[#090E18] p-2">
              <div className="text-[10px] text-slate-400">Upload & Net</div>
              <div>{perfReport.uploadAndNetworkMs} ms</div>
            </div>
            <div className="rounded border border-[#1B2538] bg-[#090E18] p-2">
              <div className="text-[10px] text-slate-400">Validation</div>
              <div>{perfReport.validationMs} ms</div>
            </div>
            <div className="rounded border border-[#1B2538] bg-[#090E18] p-2">
              <div className="text-[10px] text-slate-400">Gemini API</div>
              <div className="text-cyan-300">{perfReport.geminiApiMs} ms</div>
            </div>
            <div className="rounded border border-[#1B2538] bg-[#090E18] p-2">
              <div className="text-[10px] text-slate-400">JSON Parse</div>
              <div>{perfReport.jsonParseValidationMs} ms</div>
            </div>
            <div className="rounded border border-[#1B2538] bg-[#090E18] p-2">
              <div className="text-[10px] text-slate-400">UI Render</div>
              <div>{perfReport.frontendRenderMs} ms</div>
            </div>
          </div>
        </details>
      ) : null}

      {/* Progressive Disclosure: Stored Mission Observation Passes */}
      <StoredObservationArchive observations={observations} detections={detections} />
    </div>
  );
}

const StoredObservationArchive = memo(function StoredObservationArchive({
  observations,
  detections,
}: {
  observations: AerialObservation[];
  detections: DetectionRecord[];
}) {
  const [modalityFilter, setModalityFilter] = useState<'ALL' | SensorModality>('ALL');
  const [selectedSampleObsId, setSelectedSampleObsId] = useState<string>(
    observations[0]?.id ?? 'OBS-1041',
  );

  const filteredObservations = useMemo(
    () =>
      observations.filter((obs) =>
        modalityFilter === 'ALL' ? true : obs.modality === modalityFilter,
      ),
    [observations, modalityFilter],
  );

  const detectionsByObsId = useMemo(() => {
    const map = new Map<string, DetectionRecord[]>();
    for (const det of detections) {
      const list = map.get(det.observationId);
      if (list) list.push(det);
      else map.set(det.observationId, [det]);
    }
    return map;
  }, [detections]);

  const activeSampleObs =
    filteredObservations.find((o) => o.id === selectedSampleObsId) ??
    filteredObservations[0] ??
    null;

  const activeSampleDetections = activeSampleObs
    ? (detectionsByObsId.get(activeSampleObs.id) ?? [])
    : [];

  return (
    <details className="group rounded-md border border-[#1B2538] bg-[#0D131F]">
      <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 rounded px-4 py-3 text-xs font-medium text-slate-300 hover:bg-[#121A2A]/50 focus-visible:outline-2 focus-visible:outline-cyan-400">
        <span>Stored Observation Passes ({filteredObservations.length})</span>
        <span className="font-mono text-[11px] text-slate-400">
          <ChevronRight
            className="mr-1 inline h-3.5 w-3.5 transition-transform group-open:rotate-90"
            aria-hidden="true"
          />
          Expand archive
        </span>
      </summary>
      <div className="border-t border-[#1B2538] p-4">
        <div className="mb-3 flex flex-wrap items-center justify-end gap-2">
          <label htmlFor="archive-modality-filter" className="sr-only">
            Filter archive by modality
          </label>
          <select
            id="archive-modality-filter"
            value={modalityFilter}
            onChange={(e) => setModalityFilter(e.target.value as 'ALL' | SensorModality)}
            className="rounded border border-[#283650] bg-[#090E18] px-2.5 py-1 text-xs text-slate-200 focus-visible:outline-2 focus-visible:outline-cyan-400"
          >
            <option value="ALL">All Modalities</option>
            <option value="EO_OPTICAL">EO Optical</option>
            <option value="THERMAL_IR">Thermal IR</option>
            <option value="SAR_RADAR">SAR Radar</option>
            <option value="OBLIQUE_UAV">Oblique UAV</option>
            <option value="LIDAR">LiDAR</option>
          </select>
        </div>
        <div aria-live="polite" className="sr-only">
          Showing {filteredObservations.length} stored observation passes.
        </div>

        {filteredObservations.length === 0 ? (
          <p className="text-xs text-slate-400">
            No stored observation passes match the selected modality filter.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <ul className="space-y-2 lg:col-span-5">
              {filteredObservations.map((obs) => {
                const isActive = obs.id === activeSampleObs?.id;
                return (
                  <li key={obs.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedSampleObsId(obs.id)}
                      aria-pressed={isActive}
                      className={`w-full rounded border p-2.5 text-left text-xs ${
                        isActive
                          ? 'border-cyan-400/60 bg-[#121A2A]'
                          : 'border-[#1B2538] bg-[#090E18] hover:border-[#283650]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-slate-100">
                          {obs.id} · {obs.sectorCode}
                        </span>
                        <ProvenanceTag provenance={obs.provenance} />
                      </div>
                      <p className="mt-1 text-slate-300">{obs.summary}</p>
                      <div className="mt-1 font-mono text-[10px] text-slate-400">
                        {formatUtcDateTime(obs.capturedAtIso)} · {formatModalityLabel(obs.modality)}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>

            <div className="space-y-2 lg:col-span-7">
              {activeSampleObs ? (
                activeSampleDetections.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    No discrete bounding-box detections stored for {activeSampleObs.id}.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {activeSampleDetections.map((det) => (
                      <li
                        key={det.id}
                        className="rounded border border-[#1B2538] bg-[#090E18] p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium text-slate-100">
                            {det.id} · {det.label}
                          </span>
                          <StatusBadge
                            label={det.verificationState}
                            tone={
                              det.verificationState === 'confirmed' ||
                              det.verificationState === 'cleared'
                                ? 'emerald'
                                : 'amber'
                            }
                          />
                        </div>
                        <p className="mt-1 text-slate-400">{det.rationale}</p>
                        <div className="mt-2 flex flex-wrap gap-4 font-mono text-[11px] text-slate-300">
                          <span>Conf: {formatPct(det.confidence)}</span>
                          <span>Unc: {formatPct(det.epistemicUncertainty)}</span>
                          <span>Driver: {formatUncertaintyDriver(det.uncertaintyDriver)}</span>
                          <span>Affected est.: {formatNumber(det.potentiallyAffected)}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )
              ) : null}
            </div>
          </div>
        )}
      </div>
    </details>
  );
});
