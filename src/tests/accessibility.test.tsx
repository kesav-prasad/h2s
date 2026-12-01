import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import { clearClientAnalysisCache } from '@/gemini/geminiClient';
import { ImageIntelligencePage } from '@/pages/ImageIntelligencePage';
import { ResourceSimulatorPage } from '@/pages/ResourceSimulatorPage';
import { UncertaintyIntelligencePage } from '@/pages/UncertaintyIntelligencePage';
import { loadSampleDemonstrationDataset } from '@/services/missionService';

describe('LIFELINE Accessibility Audit Verification', () => {
  const dataset = loadSampleDemonstrationDataset();

  beforeEach(() => {
    clearClientAnalysisCache();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('Offline during unit test'))),
    );
  });

  afterEach(() => {
    clearClientAnalysisCache();
    vi.restoreAllMocks();
  });

  it('provides a skip-to-main-content link and manages mobile drawer focus trap and restoration', async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Mission Control' })).toBeInTheDocument();
    });

    const skipLink = screen.getByRole('link', { name: 'Skip to main content' });
    expect(skipLink).toHaveAttribute('href', '#main-content');
    const main = screen.getByRole('main');
    expect(main).toHaveAttribute('id', 'main-content');
    expect(main).toHaveAttribute('tabindex', '-1');

    const openMenuBtn = screen.getByRole('button', { name: 'Open navigation menu' });
    expect(openMenuBtn).toHaveAttribute('aria-expanded', 'false');
    expect(openMenuBtn).toHaveAttribute('aria-controls', 'mobile-nav-drawer');

    openMenuBtn.focus();
    fireEvent.click(openMenuBtn);

    const dialog = screen.getByRole('dialog', { name: 'Navigation menu' });
    expect(openMenuBtn).toHaveAttribute('aria-expanded', 'true');
    const closeBtn = within(dialog).getByRole('button', { name: 'Close navigation menu' });
    expect(document.activeElement).toBe(closeBtn);

    // Shift+Tab from first focusable element wraps to last focusable element inside drawer
    const verifyBtn = within(dialog).getByRole('button', { name: /Verify Connections/i });
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(verifyBtn);

    // Tab from last focusable element wraps back to first focusable element
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement).toBe(closeBtn);

    // Escape closes dialog and restores focus to trigger
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Navigation menu' })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(openMenuBtn);
  });

  it('exposes keyboard-accessible map markers, layer controls, and map region landmark', async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'Interactive tactical disaster map' })).toBeInTheDocument();
    });

    const mapControls = screen.getByRole('group', { name: 'Map legend and layer controls' });
    expect(within(mapControls).getByRole('button', { name: 'Toggle Zones overlay' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    const sectorMarker = screen.getByRole('button', { name: /Select sector SEC-B2/i });
    expect(sectorMarker).toHaveAttribute('aria-pressed', 'false');
    fireEvent.keyDown(sectorMarker, { key: ' ' });
    expect(screen.getByRole('heading', { name: 'SEC-B2 Evidence Brief' })).toBeInTheDocument();
  });

  it('labels ImageIntelligence form inputs, announces status, provides descriptive alt text, and supports keyboard zoom/pan', () => {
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

    expect(screen.getByLabelText('Target Sector')).toBeInTheDocument();
    expect(screen.getByLabelText('Capture Modality')).toBeInTheDocument();
    expect(screen.getByLabelText('Operator Notes')).toBeInTheDocument();
    expect(screen.getByLabelText('Filter archive by modality')).toBeInTheDocument();

    const liveStatus = screen.getByText('Ready for imagery').closest('[aria-live="polite"]');
    expect(liveStatus).toBeInTheDocument();

    const fileInput = screen.getByLabelText('Upload aerial disaster image');
    fireEvent.change(fileInput, {
      target: { files: [new File([new Uint8Array(256)], 'harbor-pass.png', { type: 'image/png' })] },
    });

    const previewImg = screen.getByAltText(
      /Uploaded Oblique UAV aerial disaster image for sector SEC-A1: harbor-pass\.png/i,
    );
    expect(previewImg).toBeInTheDocument();

    const viewport = screen.getByRole('region', { name: /Aerial image inspection viewport/i });
    fireEvent.keyDown(viewport, { key: '+' });
    expect(screen.getByText('150%')).toBeInTheDocument();
    fireEvent.keyDown(viewport, { key: 'ArrowRight' });
    fireEvent.keyDown(viewport, { key: '0' });
    expect(screen.getByText('100%')).toBeInTheDocument();
  });

  it('provides non-visual chart data summaries on UncertaintyIntelligencePage and ResourceSimulatorPage', () => {
    render(
      <>
        <UncertaintyIntelligencePage
          sectors={dataset.sectors}
          detections={dataset.detections}
          nbvRecommendations={dataset.nbvRecommendations}
          onInspectSector={vi.fn()}
        />
        <ResourceSimulatorPage
          sectors={dataset.sectors}
          nbvRecommendations={dataset.nbvRecommendations}
          simParams={{
            availableUavs: 3,
            rescueTeams: 8,
            uavEnduranceMin: 42,
            uncertaintyThreshold: 0.5,
            weatherDegradationPct: 18,
          }}
          onChangeSimParams={vi.fn()}
        />
      </>,
    );

    const barrierChart = screen.getByRole('img', {
      name: 'Uncertainty barrier distribution bar chart',
    });
    expect(barrierChart).toHaveAccessibleDescription(/Average epistemic uncertainty by barrier/i);

    const simChart = screen.getByRole('img', {
      name: 'Projected sector uncertainty reduction chart',
    });
    expect(simChart).toHaveAccessibleDescription(/Projected uncertainty by sector/i);
  });
});
