import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ResourceSimulatorPage } from '@/pages/ResourceSimulatorPage';
import { loadSampleDemonstrationDataset } from '@/services/missionService';

describe('ResourceSimulatorPage validation, accessibility, and bottleneck alerts', () => {
  const dataset = loadSampleDemonstrationDataset();
  const baseParams = {
    availableUavs: 3,
    rescueTeams: 8,
    uavEnduranceMin: 42,
    uncertaintyThreshold: 0.5,
    weatherDegradationPct: 18,
  };

  it('exposes labeled range sliders with aria-valuetext and updates valid simulation parameters', () => {
    const onChangeSimParams = vi.fn();
    render(
      <ResourceSimulatorPage
        sectors={dataset.sectors}
        nbvRecommendations={dataset.nbvRecommendations}
        simParams={baseParams}
        onChangeSimParams={onChangeSimParams}
      />,
    );

    const uavSlider = screen.getByLabelText('Available Recon UAVs');
    const teamsSlider = screen.getByLabelText('SAR & Extraction Teams');
    const enduranceSlider = screen.getByLabelText('UAV Battery Endurance');
    const thresholdSlider = screen.getByLabelText('Uncertainty Trigger Threshold');
    const weatherSlider = screen.getByLabelText('Weather / Headwind Drag');

    expect(uavSlider).toHaveAttribute('aria-valuetext', '3 aircraft');
    expect(teamsSlider).toHaveAttribute('aria-valuetext', '8 teams');
    expect(enduranceSlider).toHaveAttribute('aria-valuetext', '42 minutes');
    expect(thresholdSlider).toHaveAttribute('aria-valuetext', '50%');
    expect(weatherSlider).toHaveAttribute('aria-valuetext', '18%');

    fireEvent.change(uavSlider, { target: { value: '5' } });
    expect(onChangeSimParams).toHaveBeenCalledWith({
      ...baseParams,
      availableUavs: 5,
    });
  });

  it('rejects out-of-bounds invalid user inputs with role="alert" and resets cleanly', () => {
    const onChangeSimParams = vi.fn();
    render(
      <ResourceSimulatorPage
        sectors={dataset.sectors}
        nbvRecommendations={dataset.nbvRecommendations}
        simParams={baseParams}
        onChangeSimParams={onChangeSimParams}
      />,
    );

    // Verify native HTML range constraints and test Zod runtime fallback on out-of-bounds input
    const uavSlider = screen.getByLabelText('Available Recon UAVs');
    expect(uavSlider).toHaveAttribute('min', '1');
    expect(uavSlider).toHaveAttribute('max', '12');
    uavSlider.removeAttribute('min');
    fireEvent.change(uavSlider, { target: { value: '0' } });
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(onChangeSimParams).not.toHaveBeenCalled();

    const weatherSlider = screen.getByLabelText('Weather / Headwind Drag');
    expect(weatherSlider).toHaveAttribute('max', '55');
    weatherSlider.removeAttribute('max');
    fireEvent.change(weatherSlider, { target: { value: '90' } });
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(onChangeSimParams).not.toHaveBeenCalled();

    // Reset Baseline clears validation error and restores defaults
    fireEvent.click(screen.getByRole('button', { name: /Reset Baseline/i }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(onChangeSimParams).toHaveBeenCalledWith(baseParams);
  });

  it('displays operational bottleneck warning under severe weather degradation', () => {
    render(
      <ResourceSimulatorPage
        sectors={dataset.sectors}
        nbvRecommendations={dataset.nbvRecommendations}
        simParams={{ ...baseParams, weatherDegradationPct: 45 }}
        onChangeSimParams={vi.fn()}
      />,
    );

    expect(screen.getByRole('status')).toHaveTextContent(/Severe headwind degradation/i);
  });
});
