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
});
