import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { computeMissionMetrics } from '@/intelligence/uncertaintyEngine';
import { AssessmentReportsPage } from '@/pages/AssessmentReportsPage';
import { DisasterMemoryPage } from '@/pages/DisasterMemoryPage';
import { loadSampleDemonstrationDataset } from '@/services/missionService';

describe('DisasterMemoryPage & AssessmentReportsPage interactions', () => {
  const dataset = loadSampleDemonstrationDataset();

  it('filters Disaster Memory records by search text and infrastructure type with accessible table headers', () => {
    render(
      <DisasterMemoryPage
        memoryRecords={dataset.memoryRecords}
        integrationStatus={{
          dataMode: 'sample',
          geminiBackendReachable: false,
          geminiConfigured: false,
          firebaseConfigured: false,
          lastCheckedIso: null,
          message: 'Sample mode',
        }}
      />,
    );

    const table = screen.getByRole('table');
    expect(table.querySelector('caption')).toHaveTextContent(/infrastructure change ledger/i);
    const headers = table.querySelectorAll('th[scope="col"]');
    expect(headers.length).toBe(5);

    const searchInput = screen.getByLabelText('Filter disaster memory records');
    fireEvent.change(searchInput, { target: { value: 'Kaveri' } });
    expect(screen.getByText(/Kaveri Bridge North Span/i)).toBeInTheDocument();
    expect(screen.queryByText(/Harbor Sluice Gate 4/i)).not.toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: 'nonexistent-asset-xyz' } });
    expect(
      screen.getByText(/No baseline records match your filter criteria/i),
    ).toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Filter by infrastructure type'), {
      target: { value: 'bridge' },
    });
    expect(screen.getByText(/Kaveri Bridge North Span/i)).toBeInTheDocument();
  });

  it('filters Assessment Reports, tracks aria-current, handles empty filters, and triggers MD/JSON exports', () => {
    const metrics = computeMissionMetrics(
      dataset.observations.length,
      dataset.sectors,
      dataset.detections,
      dataset.rescueTargets,
      0.5,
    );

    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    const { rerender } = render(
      <AssessmentReportsPage
        mission={dataset.mission}
        metrics={metrics}
        reports={dataset.reports}
        nbvRecommendations={dataset.nbvRecommendations}
      />,
    );

    const firstReportBtn = screen.getByRole('button', {
      name: new RegExp(dataset.reports[0]!.id),
    });
    expect(firstReportBtn).toHaveAttribute('aria-current', 'true');

    // Switch report
    if (dataset.reports[1]) {
      const secondReportBtn = screen.getByRole('button', {
        name: new RegExp(dataset.reports[1].id),
      });
      fireEvent.click(secondReportBtn);
      expect(secondReportBtn).toHaveAttribute('aria-current', 'true');
      expect(firstReportBtn).not.toHaveAttribute('aria-current');
    }

    // Export MD & JSON
    fireEvent.click(screen.getByRole('button', { name: /Export MD/i }));
    fireEvent.click(screen.getByRole('button', { name: /Export JSON/i }));
    expect(clickSpy).toHaveBeenCalledTimes(2);
    clickSpy.mockRestore();

    // Empty filter state when no report matches selected classification
    rerender(
      <AssessmentReportsPage
        mission={dataset.mission}
        metrics={metrics}
        reports={dataset.reports.filter((r) => r.classification === 'OPERATIONAL_BRIEF')}
        nbvRecommendations={dataset.nbvRecommendations}
      />,
    );
    fireEvent.change(screen.getByLabelText('Filter reports by classification'), {
      target: { value: 'UNCERTAINTY_AUDIT' },
    });
    expect(
      screen.getByText(/No archived reports match the selected classification/i),
    ).toBeInTheDocument();
  });
});
