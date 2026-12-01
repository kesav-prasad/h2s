import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { MetricReadout, PageHeader, Panel, ProvenanceTag } from '@/components/UiPrimitives';
import { runResourceSimulation } from '@/intelligence/uncertaintyEngine';
import type {
  DisasterSector,
  NextBestViewRecommendation,
  SimulationParams,
} from '@/types/disaster';
import { formatPct } from '@/utils/formatters';
import { simulationParamsSchema } from '@/utils/validation';

interface ResourceSimulatorPageProps {
  sectors: DisasterSector[];
  nbvRecommendations: NextBestViewRecommendation[];
  simParams: SimulationParams;
  onChangeSimParams: (params: SimulationParams) => void;
}

const DEFAULT_PARAMS: SimulationParams = {
  availableUavs: 3,
  rescueTeams: 8,
  uavEnduranceMin: 42,
  uncertaintyThreshold: 0.5,
  weatherDegradationPct: 18,
};

export function ResourceSimulatorPage({
  sectors,
  nbvRecommendations,
  simParams,
  onChangeSimParams,
}: ResourceSimulatorPageProps) {
  const [validationError, setValidationError] = useState<string | null>(null);

  function updateField<K extends keyof SimulationParams>(key: K, rawValue: number) {
    const next = { ...simParams, [key]: rawValue };
    const parsed = simulationParamsSchema.safeParse(next);
    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? 'Invalid simulation parameter.');
      return;
    }
    setValidationError(null);
    onChangeSimParams(parsed.data);
  }

  const simulation = useMemo(
    () => runResourceSimulation(simParams, sectors, nbvRecommendations),
    [simParams, sectors, nbvRecommendations],
  );

  const chartData = useMemo(
    () =>
      simulation.sectorProjections.map((p) => ({
        sector: p.sectorCode,
        initialPct: Math.round(p.initialUncertainty * 100),
        projectedPct: Math.round(p.projectedUncertainty * 100),
      })),
    [simulation],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        stageTag="05 · RESPONSE — RESOURCE SIMULATION"
        title="Resource Simulator"
        description="Deterministic operational queuing model estimating UAV sortie waves, clearance timelines, and rescue bottlenecks."
        context={<ProvenanceTag provenance="sample_demonstration" />}
        actions={
          <button
            type="button"
            onClick={() => {
              setValidationError(null);
              onChangeSimParams(DEFAULT_PARAMS);
            }}
            className="inline-flex items-center gap-1.5 rounded border border-[#283650] bg-[#121A2A] px-3 py-1.5 text-xs text-slate-300 hover:border-cyan-500/50 hover:text-cyan-200"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Reset Baseline
          </button>
        }
      />

      {simulation.bottleneckWarning ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-md border border-amber-500/45 bg-amber-950/25 px-4 py-3 text-xs text-amber-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
          <div>
            <span className="font-semibold">Operational Bottleneck Detected: </span>
            {simulation.bottleneckWarning}
          </div>
        </div>
      ) : null}

      {validationError ? (
        <div
          role="alert"
          className="rounded border border-red-500/50 bg-red-950/30 px-4 py-2 text-xs text-red-300"
        >
          {validationError}
        </div>
      ) : null}

      {/* Simulation KPIs */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricReadout
          label="Recon Clearance Time"
          value={simulation.estimatedClearanceHours.toFixed(1)}
          unit="hrs"
          subline={`${simulation.sortiesNeeded} sorties across ${simulation.missionWaves} battery waves`}
          tone="cyan"
        />
        <MetricReadout
          label="Uncertainty Reduction"
          value={`-${simulation.uncertaintyReductionPct}%`}
          subline={`${formatPct(simulation.meanUncertaintyBefore)} → ${formatPct(simulation.meanUncertaintyAfter)} mean`}
          tone="emerald"
        />
        <MetricReadout
          label="Verified Rescue Capacity"
          value={`${simulation.verifiedRescueCapacityPct}%`}
          subline={`${simParams.rescueTeams} ground/water rescue units allocated`}
          tone={simulation.verifiedRescueCapacityPct < 60 ? 'amber' : 'emerald'}
        />
        <MetricReadout
          label="Total Flight Budget"
          value={simulation.totalFlightMinutesRequired}
          unit="min"
          subline={`Adjusted for ${simParams.weatherDegradationPct}% wind drag`}
          tone="neutral"
        />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Controls */}
        <div className="xl:col-span-4">
          <Panel
            title="Fleet & Weather Parameters"
            subtitle="All inputs validated with Zod runtime bounds."
          >
            <div className="space-y-4 text-xs">
              <div>
                <div className="flex justify-between font-mono">
                  <label htmlFor="sim-uavs" className="text-slate-300">
                    Available Recon UAVs
                  </label>
                  <span className="text-cyan-300">{simParams.availableUavs} aircraft</span>
                </div>
                <input
                  id="sim-uavs"
                  type="range"
                  min={1}
                  max={12}
                  step={1}
                  value={simParams.availableUavs}
                  onChange={(e) => updateField('availableUavs', Number(e.target.value))}
                  className="mt-1.5 w-full accent-cyan-400"
                />
              </div>

              <div>
                <div className="flex justify-between font-mono">
                  <label htmlFor="sim-teams" className="text-slate-300">
                    SAR & Extraction Teams
                  </label>
                  <span className="text-cyan-300">{simParams.rescueTeams} teams</span>
                </div>
                <input
                  id="sim-teams"
                  type="range"
                  min={2}
                  max={24}
                  step={1}
                  value={simParams.rescueTeams}
                  onChange={(e) => updateField('rescueTeams', Number(e.target.value))}
                  className="mt-1.5 w-full accent-cyan-400"
                />
              </div>

              <div>
                <div className="flex justify-between font-mono">
                  <label htmlFor="sim-endurance" className="text-slate-300">
                    UAV Battery Endurance
                  </label>
                  <span className="text-cyan-300">{simParams.uavEnduranceMin} min</span>
                </div>
                <input
                  id="sim-endurance"
                  type="range"
                  min={20}
                  max={90}
                  step={2}
                  value={simParams.uavEnduranceMin}
                  onChange={(e) => updateField('uavEnduranceMin', Number(e.target.value))}
                  className="mt-1.5 w-full accent-cyan-400"
                />
              </div>

              <div>
                <div className="flex justify-between font-mono">
                  <label htmlFor="sim-threshold" className="text-slate-300">
                    Uncertainty Trigger Threshold
                  </label>
                  <span className="text-amber-300">{formatPct(simParams.uncertaintyThreshold)}</span>
                </div>
                <input
                  id="sim-threshold"
                  type="range"
                  min={20}
                  max={75}
                  step={5}
                  value={Math.round(simParams.uncertaintyThreshold * 100)}
                  onChange={(e) => updateField('uncertaintyThreshold', Number(e.target.value) / 100)}
                  className="mt-1.5 w-full accent-amber-400"
                />
              </div>

              <div>
                <div className="flex justify-between font-mono">
                  <label htmlFor="sim-weather" className="text-slate-300">
                    Weather / Headwind Drag
                  </label>
                  <span className="text-red-300">{simParams.weatherDegradationPct}%</span>
                </div>
                <input
                  id="sim-weather"
                  type="range"
                  min={0}
                  max={55}
                  step={5}
                  value={simParams.weatherDegradationPct}
                  onChange={(e) => updateField('weatherDegradationPct', Number(e.target.value))}
                  className="mt-1.5 w-full accent-red-400"
                />
              </div>
            </div>
          </Panel>
        </div>

        {/* Before vs Projected Chart */}
        <div className="xl:col-span-8">
          <Panel
            title="Projected Sector Uncertainty Reduction"
            subtitle="Comparison of initial epistemic uncertainty vs. post-NBV projected residual uncertainty."
          >
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 10, right: 16, bottom: 8, left: 0 }}>
                  <CartesianGrid stroke="#172238" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="sector" tick={{ fill: '#CBD5E1', fontSize: 11 }} stroke="#24324D" />
                  <YAxis
                    domain={[0, 100]}
                    unit="%"
                    tick={{ fill: '#94A3B8', fontSize: 11 }}
                    stroke="#24324D"
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0B1120',
                      borderColor: '#293856',
                      fontSize: '12px',
                      color: '#E2E8F0',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar dataKey="initialPct" name="Current Uncertainty (%)" fill="#F59E0B" radius={[2, 2, 0, 0]} />
                  <Bar dataKey="projectedPct" name="Post-NBV Projected (%)" fill="#22D3EE" radius={[2, 2, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
