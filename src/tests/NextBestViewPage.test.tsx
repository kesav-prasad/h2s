import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { NextBestViewPage } from '@/pages/NextBestViewPage';
import { loadSampleDemonstrationDataset } from '@/services/missionService';

describe('NextBestViewPage ranking, comparison, and sortie lifecycle', () => {
  const dataset = loadSampleDemonstrationDataset();

  it('prioritizes selected sector at top of list and reflects Inspect Path aria-pressed state', () => {
    const onSelectSector = vi.fn();
    render(
      <NextBestViewPage
        mission={dataset.mission}
        sectors={dataset.sectors}
        nbvRecommendations={dataset.nbvRecommendations}
        selectedSectorId="sec-d4"
        onSelectSector={onSelectSector}
        onUpdateNbvStatus={vi.fn()}
      />,
    );

    const cards = screen.getAllByRole('article');
    expect(cards[0]).toHaveTextContent('NBV-03');
    expect(cards[0]).toHaveTextContent('Mangrove Basin Canopy Penetration Scan');

    const inspectButtons = screen.getAllByRole('button', { name: /Inspect Path/i });
    expect(inspectButtons[0]).toHaveAttribute('aria-pressed', 'true');
    expect(inspectButtons[1]).toHaveAttribute('aria-pressed', 'false');
    expect(cards[1]).toHaveTextContent('NBV-02');

    fireEvent.click(inspectButtons[1]!);
    expect(onSelectSector).toHaveBeenCalledWith('sec-b2');
  });

  it('supports comparing multiple NBV options in comparison table and clearing selection', () => {
    render(
      <NextBestViewPage
        mission={dataset.mission}
        sectors={dataset.sectors}
        nbvRecommendations={dataset.nbvRecommendations}
        selectedSectorId="sec-a1"
        onSelectSector={vi.fn()}
        onUpdateNbvStatus={vi.fn()}
      />,
    );

    const compareButtons = screen.getAllByRole('button', { name: 'Compare' });
    fireEvent.click(compareButtons[0]!);
    fireEvent.click(compareButtons[1]!);

    expect(screen.getByText('Option Comparison (2 selected)')).toBeInTheDocument();
    const comparisonTable = screen.getByRole('table');
    expect(within(comparisonTable).getByText('NBV-01')).toBeInTheDocument();
    expect(within(comparisonTable).getByText('NBV-02')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('invokes status updates across recommended -> queued -> in_flight -> recommended', () => {
    const onUpdateNbvStatus = vi.fn();
    render(
      <NextBestViewPage
        mission={dataset.mission}
        sectors={dataset.sectors}
        nbvRecommendations={[
          { ...dataset.nbvRecommendations[0]!, status: 'recommended' },
          { ...dataset.nbvRecommendations[1]!, status: 'queued' },
          { ...dataset.nbvRecommendations[2]!, status: 'in_flight' },
        ]}
        selectedSectorId="sec-a1"
        onSelectSector={vi.fn()}
        onUpdateNbvStatus={onUpdateNbvStatus}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Queue Sortie' }));
    expect(onUpdateNbvStatus).toHaveBeenCalledWith('NBV-01', 'queued');

    fireEvent.click(screen.getByRole('button', { name: 'Dispatch UAV' }));
    expect(onUpdateNbvStatus).toHaveBeenCalledWith('NBV-02', 'in_flight');

    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(onUpdateNbvStatus).toHaveBeenCalledWith('NBV-03', 'recommended');
  });
});
