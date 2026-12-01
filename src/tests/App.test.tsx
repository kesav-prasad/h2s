import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { clearClientAnalysisCache } from '@/gemini/geminiClient';

describe('LIFELINE App navigation and core views', () => {
  beforeEach(() => {
    clearClientAnalysisCache();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('Backend offline during unit test'))),
    );
  });

  afterEach(() => {
    clearClientAnalysisCache();
    vi.restoreAllMocks();
  });

  it('renders Mission Control with required metrics and navigates cleanly across all 8 pages', async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Mission Control' })).toBeInTheDocument();
    });

    // Mission Control assertions
    expect(screen.getByText('Disaster Severity')).toBeInTheDocument();
    expect(screen.getByText('Total Observations')).toBeInTheDocument();
    expect(screen.getByText('Potentially Affected')).toBeInTheDocument();
    expect(screen.getByText('Uncertain Detections')).toBeInTheDocument();
    expect(screen.getAllByText('Critical Investigation Zones').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Recent AI Activity Log')).toBeInTheDocument();
    expect(screen.getByText('Mission Workflow Timeline')).toBeInTheDocument();

    // Five-stage operational workflow loop
    expect(
      screen.getByRole('navigation', { name: 'Five-stage operational workflow' }),
    ).toBeInTheDocument();

    // Navigate through the remaining 7 pages
    const pageTargets: { buttonName: RegExp; heading: string }[] = [
      { buttonName: /Image Intelligence/i, heading: 'Image Intelligence' },
      { buttonName: /Disaster Memory/i, heading: 'Disaster Memory' },
      { buttonName: /Uncertainty Intelligence/i, heading: 'Uncertainty Intelligence' },
      { buttonName: /Next-Best-View Planning/i, heading: 'Next-Best-View Planning' },
      { buttonName: /Rescue Intelligence/i, heading: 'Rescue Intelligence' },
      { buttonName: /Resource Simulator/i, heading: 'Resource Simulator' },
      { buttonName: /Assessment Reports/i, heading: 'Assessment Reports' },
    ];

    const primaryNav = screen.getByRole('navigation', { name: 'Primary operational stages' });
    for (const target of pageTargets) {
      fireEvent.click(within(primaryNav).getByRole('button', { name: target.buttonName }));
      expect(screen.getByRole('heading', { name: target.heading })).toBeInTheDocument();
    }
  });

  it('allows queuing a Next-Best-View sortie interactively', async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Mission Control' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Next-Best-View Planning/i }));
    const queueButtons = screen.getAllByRole('button', { name: 'Queue Sortie' });
    expect(queueButtons.length).toBeGreaterThan(0);

    fireEvent.click(queueButtons[0]!);
    expect(screen.getAllByRole('button', { name: 'Dispatch UAV' }).length).toBeGreaterThan(0);
  });

  it('supports Mission Control sector selection, mobile nav drawer Escape handling, and End-to-End Gemini ingestion into NBV & metrics', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/gemini/status')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              configured: true,
              model: 'gemini-3.8-flash',
              mode: 'gemini_live_ready',
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            analysisId: 'GEM-E2E01',
            sectorCode: 'SEC-A1',
            modality: 'OBLIQUE_UAV',
            fileName: 'sluice.png',
            mimeType: 'image/png',
            fileSizeBytes: 256,
            model: 'gemini-3.8-flash',
            generatedAtIso: '2026-12-01T06:00:00Z',
            provenance: 'gemini_live',
            cacheHit: false,
            timings: {
              validationMs: 1,
              cacheLookupMs: 0.2,
              geminiApiMs: 180,
              jsonParseValidationMs: 1,
              totalBackendMs: 183,
              cacheHit: false,
            },
            analysis: {
              scene_summary: 'Confirmed levee seepage near Sluice 4.',
              disaster_type: 'Levee Breach',
              observations: [
                {
                  object_class: 'potentially_visible_person',
                  description: 'Person stranded near levee crest.',
                  confidence: 0.52,
                  severity: 'critical',
                  bounding_box: { x: 250, y: 200, width: 90, height: 140 },
                  uncertainty_reasons: ['Cloud haze'],
                  requires_verification: true,
                },
              ],
              critical_zones: ['Sluice 4 east crest'],
              recommended_investigations: ['Low oblique pass'],
              limitations: ['Cloud haze'],
            },
          }),
        };
      }),
    );

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('Gemini Vision Ready + Demo Scenario')).toBeInTheDocument();
    });

    // Mobile drawer opens and closes cleanly on Escape
    fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }));
    expect(screen.getByRole('dialog', { name: 'Navigation menu' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Navigation menu' })).not.toBeInTheDocument();

    // Sector selection updates Evidence Brief and aria-pressed
    const secB2Button = screen.getByRole('button', { name: /#2 SEC-B2/i });
    fireEvent.click(secB2Button);
    expect(secB2Button).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('SEC-B2 Evidence Brief')).toBeInTheDocument();

    // Navigate to Image Intelligence and run a live analysis
    const primaryNav = screen.getByRole('navigation', { name: 'Primary operational stages' });
    fireEvent.click(within(primaryNav).getByRole('button', { name: /Image Intelligence/i }));

    const fileInput = screen.getByLabelText('Upload aerial disaster image');
    fireEvent.change(fileInput, {
      target: { files: [new File([new Uint8Array(256)], 'sluice.png', { type: 'image/png' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: /Run Multimodal Gemini Analysis/i }));

    await waitFor(() => {
      expect(screen.getByText('potentially_visible_person')).toBeInTheDocument();
    });

    // Promote NBV target from Recommended Actions tab
    fireEvent.click(screen.getByRole('tab', { name: 'Recommended Actions' }));
    fireEvent.click(screen.getByRole('button', { name: /Queue NBV/i }));
    fireEvent.click(screen.getByRole('button', { name: /Open Planner/i }));

    expect(screen.getByRole('heading', { name: 'Next-Best-View Planning' })).toBeInTheDocument();
    expect(screen.getByText(/Verify potentially_visible_person/i)).toBeInTheDocument();

    // Verify Mission Control metrics reflect ingested observation & detection
    fireEvent.click(within(primaryNav).getByRole('button', { name: /Mission Control/i }));
    expect(screen.getByText('7 / 10')).toBeInTheDocument();
  });

  it('catches rendering crashes in ErrorBoundary and recovers on Reload View State', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let shouldThrow = true;

    function FlakyView() {
      if (shouldThrow) {
        throw new Error('Simulated telemetry render failure');
      }
      return <div>Recovered Telemetry View</div>;
    }

    render(
      <ErrorBoundary>
        <FlakyView />
      </ErrorBoundary>,
    );

    expect(screen.getByRole('alert')).toHaveTextContent(/LIFELINE Command View Interrupted/i);
    expect(screen.getByText('Simulated telemetry render failure')).toBeInTheDocument();

    shouldThrow = false;
    fireEvent.click(screen.getByRole('button', { name: /Reload View State/i }));
    expect(screen.getByText('Recovered Telemetry View')).toBeInTheDocument();
    consoleSpy.mockRestore();
  });
});
