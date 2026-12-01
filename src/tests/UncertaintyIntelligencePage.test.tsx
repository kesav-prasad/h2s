import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { UncertaintyIntelligencePage } from '@/pages/UncertaintyIntelligencePage';
import { loadSampleDemonstrationDataset } from '@/services/missionService';

describe('UncertaintyIntelligencePage classification and triage', () => {
  const dataset = loadSampleDemonstrationDataset();

  it('filters uncertain detections across all uncertainty driver categories with aria-pressed states', () => {
    render(
      <UncertaintyIntelligencePage
        sectors={dataset.sectors}
        detections={dataset.detections}
        nbvRecommendations={dataset.nbvRecommendations}
        onInspectSector={vi.fn()}
      />,
    );

    const filterGroup = screen.getByRole('group', { name: 'Filter by uncertainty category' });
    const allBtn = within(filterGroup).getByRole('button', { name: /All Uncertain/i });
    const envBtn = within(filterGroup).getByRole('button', { name: /Environmental Occlusion/i });
    const sensorBtn = within(filterGroup).getByRole('button', { name: /Sensor Limitations/i });
    const conflictBtn = within(filterGroup).getByRole('button', {
      name: /Conflicting Observations/i,
    });
    const epistemicBtn = within(filterGroup).getByRole('button', { name: /Epistemic Decay/i });

    expect(allBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Suspected Levee Breach (Sluice 4)')).toBeInTheDocument();
    expect(screen.getByText('Thermal Cluster Near Rail Spur')).toBeInTheDocument();

    // Environmental occlusion shows cloud, canopy, and smoke items
    fireEvent.click(envBtn);
    expect(envBtn).toHaveAttribute('aria-pressed', 'true');
    expect(allBtn).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('Suspected Levee Breach (Sluice 4)')).toBeInTheDocument();
    expect(screen.getByText('Canopy-Occluded Dwelling Cluster')).toBeInTheDocument();
    expect(screen.queryByText('Thermal Cluster Near Rail Spur')).not.toBeInTheDocument();

    // Sensor limitations shows thermal ambiguity and structural shadow
    fireEvent.click(sensorBtn);
    expect(sensorBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Thermal Cluster Near Rail Spur')).toBeInTheDocument();
    expect(screen.getByText('Warehouse Bay 4 Roof Collapse')).toBeInTheDocument();
    expect(screen.queryByText('Suspected Levee Breach (Sluice 4)')).not.toBeInTheDocument();

    // Empty categories display clear empty-state text
    fireEvent.click(conflictBtn);
    expect(
      screen.getByText(/No uncertain detections fall under the selected uncertainty category/i),
    ).toBeInTheDocument();

    fireEvent.click(epistemicBtn);
    expect(
      screen.getByText(/No uncertain detections fall under the selected uncertainty category/i),
    ).toBeInTheDocument();
  });

  it('orders sector epistemic risk table highest-risk first and triggers NBV investigation', () => {
    const onInspectSector = vi.fn();
    render(
      <UncertaintyIntelligencePage
        sectors={dataset.sectors}
        detections={dataset.detections}
        nbvRecommendations={dataset.nbvRecommendations}
        onInspectSector={onInspectSector}
      />,
    );

    const table = screen.getByRole('table');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows[0]).toHaveTextContent('SEC-A1');
    expect(rows[rows.length - 1]).toHaveTextContent('SEC-F6');

    const planButtons = screen.getAllByRole('button', { name: /Plan NBV/i });
    fireEvent.click(planButtons[0]!);
    expect(onInspectSector).toHaveBeenCalledWith('sec-a1', 'next-best-view');
  });
});
