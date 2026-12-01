import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { RescueIntelligencePage } from '@/pages/RescueIntelligencePage';
import { loadSampleDemonstrationDataset } from '@/services/missionService';

describe('RescueIntelligencePage prioritisation and verification gating', () => {
  const dataset = loadSampleDemonstrationDataset();
  const simParams = {
    availableUavs: 3,
    rescueTeams: 8,
    uavEnduranceMin: 42,
    uncertaintyThreshold: 0.5,
    weatherDegradationPct: 18,
  };

  it('separates verified targets from held targets and sorts each by severity and people at risk', () => {
    render(
      <RescueIntelligencePage
        rescueTargets={dataset.rescueTargets}
        detections={dataset.detections}
        observations={dataset.observations}
        simParams={simParams}
        onInspectSector={vi.fn()}
        onNavigate={vi.fn()}
      />,
    );

    // Verified Targets table sorted by severityScore descending (RSC-01 9.2 -> RSC-02 8.1 -> RSC-06 4.8)
    const table = screen.getByRole('table');
    const verifiedRows = within(table).getAllByRole('row').slice(1);
    expect(verifiedRows).toHaveLength(3);
    expect(verifiedRows[0]).toHaveTextContent('RSC-01');
    expect(verifiedRows[1]).toHaveTextContent('RSC-02');
    expect(verifiedRows[2]).toHaveTextContent('RSC-06');

    // Traceable evidence IDs present
    expect(verifiedRows[0]).toHaveTextContent('OBS-1045');
    expect(verifiedRows[0]).toHaveTextContent('DET-05');

    // Held targets show people at risk and remain held from dispatch
    expect(screen.getByText('3 Held for Evidence')).toBeInTheDocument();
    expect(screen.getByText('Harbor Sluice 4 Downstream Housing Block')).toBeInTheDocument();
    expect(screen.getByText(/3 teams assigned to verified targets; 5 held in reserve/i)).toBeInTheDocument();
  });

  it('filters between All Sections, Verified Only, and Pending Recon with aria-pressed states', () => {
    render(
      <RescueIntelligencePage
        rescueTargets={dataset.rescueTargets}
        detections={dataset.detections}
        observations={dataset.observations}
        simParams={simParams}
        onInspectSector={vi.fn()}
        onNavigate={vi.fn()}
      />,
    );

    const group = screen.getByRole('group', { name: 'Filter rescue intelligence sections' });
    const allBtn = within(group).getByRole('button', { name: 'All Sections' });
    const verifiedBtn = within(group).getByRole('button', { name: 'Verified Only' });
    const heldBtn = within(group).getByRole('button', { name: 'Pending Recon' });

    expect(allBtn).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(verifiedBtn);
    expect(verifiedBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { name: 'Verified Targets' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Pending Verification' })).not.toBeInTheDocument();

    fireEvent.click(heldBtn);
    expect(heldBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('heading', { name: 'Verified Targets' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Pending Verification' })).toBeInTheDocument();
  });

  it('navigates to Next-Best-View on Task Recon and Resource Simulator on button click, and handles empty states', () => {
    const onInspectSector = vi.fn();
    const onNavigate = vi.fn();

    const { rerender } = render(
      <RescueIntelligencePage
        rescueTargets={dataset.rescueTargets}
        detections={dataset.detections}
        observations={dataset.observations}
        simParams={simParams}
        onInspectSector={onInspectSector}
        onNavigate={onNavigate}
      />,
    );

    const reconButtons = screen.getAllByRole('button', { name: /Task Recon/i });
    fireEvent.click(reconButtons[0]!);
    expect(onInspectSector).toHaveBeenCalledWith('sec-a1', 'next-best-view');

    fireEvent.click(screen.getByRole('button', { name: /Open Resource Simulator/i }));
    expect(onNavigate).toHaveBeenCalledWith('resource-simulator');

    rerender(
      <RescueIntelligencePage
        rescueTargets={[]}
        detections={[]}
        observations={[]}
        simParams={simParams}
        onInspectSector={onInspectSector}
        onNavigate={onNavigate}
      />,
    );

    expect(
      screen.getByText(/No verified rescue targets available at current confidence thresholds/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/No targets currently held for reconnaissance verification/i),
    ).toBeInTheDocument();
  });
});
