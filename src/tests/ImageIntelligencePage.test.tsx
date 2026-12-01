import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearClientAnalysisCache } from '@/gemini/geminiClient';
import { ImageIntelligencePage } from '@/pages/ImageIntelligencePage';
import { loadSampleDemonstrationDataset } from '@/services/missionService';

describe('ImageIntelligencePage multimodal upload, tabs, cancellation & retry', () => {
  const dataset = loadSampleDemonstrationDataset();

  afterEach(() => {
    clearClientAnalysisCache();
    vi.restoreAllMocks();
  });

  it('shows validation error when an invalid image file is selected', () => {
    render(
      <ImageIntelligencePage
        observations={dataset.observations}
        detections={dataset.detections}
        sectors={dataset.sectors}
        selectedSectorId="sec-a1"
        latestGeminiAnalysis={null}
        onAnalysisComplete={vi.fn()}
        onPromoteNbvTarget={vi.fn()}
        onNavigate={vi.fn()}
      />,
    );

    const input = screen.getByLabelText('Upload aerial disaster image');
    const badFile = new File(['not an image'], 'report.pdf', { type: 'application/pdf' });
    fireEvent.change(input, { target: { files: [badFile] } });

    expect(screen.getByRole('alert')).toHaveTextContent(/Unsupported file type/i);
  });

  it('displays honest error state and Retry button, then renders 4-tab intelligence results and zoom controls on retry', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        json: async () => ({
          error: 'GEMINI_NOT_CONFIGURED',
          message: 'GEMINI_API_KEY is not configured on the backend server.',
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          analysisId: 'GEM-RETRY01',
          sectorCode: 'SEC-A1',
          modality: 'OBLIQUE_UAV',
          fileName: 'harbor.png',
          mimeType: 'image/png',
          fileSizeBytes: 1024,
          model: 'gemini-3.8-flash',
          generatedAtIso: '2026-12-01T04:10:00Z',
          provenance: 'gemini_live',
          cacheHit: false,
          timings: {
            validationMs: 1.5,
            cacheLookupMs: 0.4,
            geminiApiMs: 650,
            jsonParseValidationMs: 1.2,
            totalBackendMs: 654,
            cacheHit: false,
          },
          analysis: {
            scene_summary: 'Flooded junction with shadowed rooftop structure.',
            disaster_type: 'Urban Flash Flood',
            observations: [
              {
                object_class: 'damaged_roof',
                description: 'Collapsed roof bay partially covered by shadow.',
                confidence: 0.55,
                severity: 'high',
                bounding_box: { x: 150, y: 200, width: 300, height: 220 },
                uncertainty_reasons: ['Structural shadow limits interior visibility'],
                requires_verification: true,
              },
            ],
            critical_zones: ['Shadowed warehouse corner'],
            recommended_investigations: ['Oblique pass from east azimuth'],
            limitations: ['Heavy shadow'],
          },
        }),
      });

    vi.stubGlobal('fetch', fetchMock);

    const onAnalysisComplete = vi.fn();
    render(
      <ImageIntelligencePage
        observations={dataset.observations}
        detections={dataset.detections}
        sectors={dataset.sectors}
        selectedSectorId="sec-a1"
        latestGeminiAnalysis={null}
        onAnalysisComplete={onAnalysisComplete}
        onPromoteNbvTarget={vi.fn()}
        onNavigate={vi.fn()}
      />,
    );

    const input = screen.getByLabelText('Upload aerial disaster image');
    const validPng = new File([new Uint8Array(256)], 'harbor.png', { type: 'image/png' });
    fireEvent.change(input, { target: { files: [validPng] } });

    const runBtn = screen.getByRole('button', { name: /Run Multimodal Gemini Analysis/i });
    fireEvent.click(runBtn);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/GEMINI_NOT_CONFIGURED/i);
    });

    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));

    await waitFor(() => {
      expect(onAnalysisComplete).toHaveBeenCalledTimes(1);
    });

    // Zoom control & bounding box overlay present
    expect(screen.getByLabelText('Gemini normalized bounding box overlay')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByText('150%')).toBeInTheDocument();

    // Verify 4 result tabs
    expect(screen.getByRole('tab', { name: 'Detections' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('damaged_roof')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Damage Assessment' }));
    expect(screen.getByText(/Flooded junction with shadowed rooftop structure\./i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Uncertainty Analysis' }));
    expect(screen.getByText(/Structural shadow limits interior visibility/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Recommended Actions' }));
    expect(screen.getByRole('button', { name: /Queue NBV/i })).toBeInTheDocument();
  });

  it('supports cancelling an in-flight analysis request cleanly', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) => {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      }),
    );

    render(
      <ImageIntelligencePage
        observations={dataset.observations}
        detections={dataset.detections}
        sectors={dataset.sectors}
        selectedSectorId="sec-a1"
        latestGeminiAnalysis={null}
        onAnalysisComplete={vi.fn()}
        onPromoteNbvTarget={vi.fn()}
        onNavigate={vi.fn()}
      />,
    );

    const input = screen.getByLabelText('Upload aerial disaster image');
    fireEvent.change(input, {
      target: { files: [new File([new Uint8Array(128)], 'flight.jpg', { type: 'image/jpeg' })] },
    });

    fireEvent.click(screen.getByRole('button', { name: /Run Multimodal Gemini Analysis/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Cancel analysis' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Cancel analysis' }));

    await waitFor(() => {
      expect(screen.getByText('Analysis cancelled')).toBeInTheDocument();
    });
  });

  it('rejects 0-byte and >10 MB files and supports drag-and-drop upload plus same-file reselection', () => {
    render(
      <ImageIntelligencePage
        observations={dataset.observations}
        detections={dataset.detections}
        sectors={dataset.sectors}
        selectedSectorId="sec-a1"
        latestGeminiAnalysis={null}
        onAnalysisComplete={vi.fn()}
        onPromoteNbvTarget={vi.fn()}
        onNavigate={vi.fn()}
      />,
    );

    const input = screen.getByLabelText('Upload aerial disaster image') as HTMLInputElement;

    const emptyFile = new File([], 'empty.png', { type: 'image/png' });
    fireEvent.change(input, { target: { files: [emptyFile] } });
    expect(screen.getByRole('alert')).toHaveTextContent(/empty \(0 bytes\)/i);

    const oversized = new File([new Uint8Array(64)], 'massive.jpg', { type: 'image/jpeg' });
    Object.defineProperty(oversized, 'size', { value: 11 * 1024 * 1024 });
    fireEvent.change(input, { target: { files: [oversized] } });
    expect(screen.getByRole('alert')).toHaveTextContent(/exceeds the 10 MB/i);

    // Drag-and-drop valid WebP onto dropzone
    const dropText = screen.getByText('Drop aerial image or browse');
    const dropzone = dropText.closest('div')!;
    const droppedFile = new File([new Uint8Array(512)], 'drop_scene.webp', { type: 'image/webp' });
    fireEvent.dragOver(dropzone);
    fireEvent.drop(dropzone, { dataTransfer: { files: [droppedFile] } });

    expect(screen.getByText('drop_scene.webp')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(input.value).toBe('');
  });

  it('supports keyboard tablist roving focus, SVG bounding-box Enter activation, overlay toggle, zoom reset, and archive empty state', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          analysisId: 'GEM-KEY01',
          sectorCode: 'SEC-B2',
          modality: 'OBLIQUE_UAV',
          fileName: 'scene.png',
          mimeType: 'image/png',
          fileSizeBytes: 512,
          model: 'gemini-3.8-flash',
          generatedAtIso: '2026-12-01T04:10:00Z',
          provenance: 'gemini_live',
          cacheHit: false,
          timings: {
            validationMs: 1,
            cacheLookupMs: 0.2,
            geminiApiMs: 210,
            jsonParseValidationMs: 1,
            totalBackendMs: 213,
            cacheHit: false,
          },
          analysis: {
            scene_summary: 'Warehouse roof collapse in SEC-B2.',
            disaster_type: 'Structural Collapse',
            observations: [
              {
                object_class: 'collapsed_truss',
                description: 'East bay roof truss compromised.',
                confidence: 0.58,
                severity: 'critical',
                bounding_box: { x: 100, y: 120, width: 220, height: 180 },
                uncertainty_reasons: ['Structural shadow'],
                requires_verification: true,
              },
            ],
            critical_zones: ['East bay'],
            recommended_investigations: ['Low oblique pass'],
            limitations: ['Shadow'],
          },
        }),
      })),
    );

    const onPromoteNbvTarget = vi.fn();
    render(
      <ImageIntelligencePage
        observations={dataset.observations}
        detections={dataset.detections}
        sectors={dataset.sectors}
        selectedSectorId="sec-b2"
        latestGeminiAnalysis={null}
        onAnalysisComplete={vi.fn()}
        onPromoteNbvTarget={onPromoteNbvTarget}
        onNavigate={vi.fn()}
      />,
    );

    const input = screen.getByLabelText('Upload aerial disaster image');
    fireEvent.change(input, {
      target: { files: [new File([new Uint8Array(256)], 'scene.png', { type: 'image/png' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: /Run Multimodal Gemini Analysis/i }));

    await waitFor(() => {
      expect(screen.getByLabelText('Gemini normalized bounding box overlay')).toBeInTheDocument();
    });

    // Keyboard activation of SVG bounding box selects and expands detection card
    const bboxButton = screen.getByRole('button', { name: /Detection #1: collapsed_truss/i });
    fireEvent.keyDown(bboxButton, { key: 'Enter' });
    expect(bboxButton).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('East bay roof truss compromised.')).toBeInTheDocument();

    // Zoom in, zoom out, and reset zoom
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByText('150%')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByText('200%')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(screen.getByText('150%')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reset zoom and pan' }));
    expect(screen.getByText('100%')).toBeInTheDocument();

    // Toggle bounding boxes off and back on
    const overlayToggle = screen.getByRole('button', { name: /Boxes/i });
    expect(overlayToggle).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(overlayToggle);
    expect(screen.queryByLabelText('Gemini normalized bounding box overlay')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Hidden/i }));
    expect(screen.getByLabelText('Gemini normalized bounding box overlay')).toBeInTheDocument();

    // Keyboard roving focus across tablist (ArrowRight, End, Home, ArrowLeft)
    const detectionsTab = screen.getByRole('tab', { name: 'Detections' });
    detectionsTab.focus();
    fireEvent.keyDown(detectionsTab, { key: 'ArrowRight' });
    const damageTab = screen.getByRole('tab', { name: 'Damage Assessment' });
    expect(damageTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(damageTab);

    fireEvent.keyDown(damageTab, { key: 'End' });
    const actionsTab = screen.getByRole('tab', { name: 'Recommended Actions' });
    expect(actionsTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(actionsTab);

    // Promote NBV target from Recommended Actions tab
    fireEvent.click(screen.getByRole('button', { name: /Queue NBV/i }));
    expect(onPromoteNbvTarget).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Queued')).toBeInTheDocument();

    fireEvent.keyDown(actionsTab, { key: 'Home' });
    expect(detectionsTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(detectionsTab);

    // Archive modality filter shows clean empty state for LIDAR
    fireEvent.change(screen.getByLabelText('Filter archive by modality'), {
      target: { value: 'LIDAR' },
    });
    expect(
      screen.getByText(/No stored observation passes match the selected modality filter/i),
    ).toBeInTheDocument();
  });
});
