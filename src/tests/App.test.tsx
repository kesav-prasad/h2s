import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';

describe('LIFELINE App navigation and core views', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('Backend offline during unit test'))),
    );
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
});
