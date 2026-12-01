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

export interface SimulationChartItem {
  sector: string;
  initialPct: number;
  projectedPct: number;
}

export default function SimulationProjectionChart({ data }: { data: SimulationChartItem[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} margin={{ top: 10, right: 16, bottom: 8, left: 0 }}>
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
        <Bar
          dataKey="initialPct"
          name="Current Uncertainty (%)"
          fill="#F59E0B"
          radius={[2, 2, 0, 0]}
          isAnimationActive={false}
        />
        <Bar
          dataKey="projectedPct"
          name="Post-NBV Projected (%)"
          fill="#22D3EE"
          radius={[2, 2, 0, 0]}
          isAnimationActive={false}
        />
      </BarChart>
    </ResponsiveContainer>
  );
}
