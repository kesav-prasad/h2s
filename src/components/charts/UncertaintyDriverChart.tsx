import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export interface DriverChartItem {
  driver: string;
  label: string;
  avgUncertaintyPct: number;
}

export default function UncertaintyDriverChart({ data }: { data: DriverChartItem[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} layout="vertical" margin={{ top: 8, right: 16, bottom: 8, left: 8 }}>
        <CartesianGrid stroke="#172238" strokeDasharray="3 3" horizontal={false} />
        <XAxis
          type="number"
          domain={[0, 100]}
          unit="%"
          tick={{ fill: '#94A3B8', fontSize: 11 }}
          stroke="#24324D"
        />
        <YAxis
          type="category"
          dataKey="label"
          width={115}
          tick={{ fill: '#CBD5E1', fontSize: 11 }}
          stroke="#24324D"
        />
        <Tooltip
          contentStyle={{
            backgroundColor: '#0D131F',
            borderColor: '#283650',
            fontSize: '12px',
            color: '#E2E8F0',
          }}
        />
        <Bar
          dataKey="avgUncertaintyPct"
          name="Avg Uncertainty (%)"
          radius={[0, 3, 3, 0]}
          isAnimationActive={false}
        >
          {data.map((entry) => (
            <Cell
              key={entry.driver}
              fill={entry.avgUncertaintyPct >= 70 ? '#F59E0B' : '#22D3EE'}
            />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}
