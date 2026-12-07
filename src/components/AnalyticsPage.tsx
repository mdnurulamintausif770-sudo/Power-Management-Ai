import React, { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import { apiGet } from '../lib/api';
import type { Building, Dataset } from '../types';
import { SourceOriginLabel } from './SourceBadge';

interface AnalyticsResponse {
  building: Building;
  dataset: Dataset | null;
  hourlyProfile: { hour: string; avgKwh: number; avgOccupancy: number; avgTemp: number }[];
  heatmap: { day: string; hours: { hour: number; avgKwh: number }[] }[];
  scatter: { timestamp: string; energy_kwh: number; temperature_c: number | null; occupancy_pct: number | null }[];
  totalRows: number;
}

export const AnalyticsPage: React.FC<{ buildingId: number | null }> = ({ buildingId }) => {
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    apiGet<AnalyticsResponse>(`/api/analytics${buildingId ? `?buildingId=${buildingId}` : ''}`)
      .then(setData)
      .finally(() => setLoading(false));
  }, [buildingId]);

  if (loading) {
    return <div className="h-72 bg-[#0C121D] border border-slate-800/80 rounded-lg animate-pulse" />;
  }

  if (!data || !data.dataset) {
    return (
      <div className="p-6 bg-[#0C121D] border border-slate-800/80 rounded-lg text-sm text-slate-400">
        No dataset loaded for energy analytics. Upload a CSV or generate a simulation first.
      </div>
    );
  }

  const allVals = data.heatmap.flatMap((d) => d.hours.map((h) => h.avgKwh));
  const maxVal = Math.max(1, ...allVals);
  const minVal = Math.min(...allVals);

  const tempScatter = data.scatter.filter((s) => s.temperature_c !== null);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <h1 className="text-xl font-semibold text-slate-100">Energy Analytics</h1>
          <p className="text-xs text-slate-400 mt-1">
            Diurnal consumption profiles, occupancy coupling, and thermal load correlation across {data.totalRows} observations.
          </p>
        </div>
        <SourceOriginLabel sourceType={data.dataset.source_type} cadence={data.dataset.cadence} qualityScore={data.dataset.quality_score} />
      </div>

      {/* 24h Profile + Temperature Scatter */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="p-5 bg-[#0C121D] border border-slate-800/80 rounded-lg space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Diurnal Load vs Occupancy Curve</h2>
            <p className="text-xs text-slate-400">Mean hourly electricity demand (kWh) overlaid with occupancy (%)</p>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={data.hourlyProfile}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" vertical={false} />
                <XAxis dataKey="hour" stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} minTickGap={16} />
                <YAxis yAxisId="left" stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={48} />
                <YAxis yAxisId="right" orientation="right" stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} domain={[0, 100]} unit="%" width={42} />
                <Tooltip contentStyle={{ backgroundColor: '#0B111C', borderColor: '#1E293B', fontSize: '12px' }} />
                <Bar yAxisId="left" dataKey="avgKwh" name="Mean Load (kWh)" fill="#06B6D4" radius={[3, 3, 0, 0]} />
                <Line yAxisId="right" type="monotone" dataKey="avgOccupancy" name="Occupancy (%)" stroke="#10B981" strokeWidth={2} dot={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="p-5 bg-[#0C121D] border border-slate-800/80 rounded-lg space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Ambient Temperature Sensitivity</h2>
            <p className="text-xs text-slate-400">Electricity demand (kWh) vs ambient temperature (°C) — HVAC sensitivity signature</p>
          </div>
          <div className="h-64">
            {tempScatter.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                Temperature column was not provided in this dataset.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <ScatterChart>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                  <XAxis type="number" dataKey="temperature_c" name="Temperature" unit="°C" stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} />
                  <YAxis type="number" dataKey="energy_kwh" name="Energy" unit=" kWh" stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={52} />
                  <ZAxis range={[30, 30]} />
                  <Tooltip cursor={{ strokeDasharray: '3 3' }} contentStyle={{ backgroundColor: '#0B111C', borderColor: '#1E293B', fontSize: '12px' }} />
                  <Scatter name="Observation" data={tempScatter} fill="#3B82F6" fillOpacity={0.7} />
                </ScatterChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>

      {/* 7x24 Temporal Load Heatmap */}
      <div className="p-5 bg-[#0C121D] border border-slate-800/80 rounded-lg space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Day-of-Week × Hour Load Intensity Matrix</h2>
            <p className="text-xs text-slate-400">Mean consumption (kWh) per UTC hour across weekdays and weekends</p>
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-400">
            Range: {minVal.toFixed(1)} – {maxVal.toFixed(1)} kWh
          </div>
        </div>

        <div className="overflow-x-auto">
          <div className="min-w-[680px] space-y-1">
            <div className="grid grid-cols-[56px_repeat(24,minmax(0,1fr))] gap-1 text-[10px] font-mono text-slate-500 pb-1">
              <div />
              {Array.from({ length: 24 }).map((_, h) => (
                <div key={h} className="text-center">{String(h).padStart(2, '0')}</div>
              ))}
            </div>
            {data.heatmap.map((row) => (
              <div key={row.day} className="grid grid-cols-[56px_repeat(24,minmax(0,1fr))] gap-1 items-center">
                <div className="text-xs font-mono text-slate-400">{row.day}</div>
                {row.hours.map((cell) => {
                  const ratio = (cell.avgKwh - minVal) / Math.max(0.1, maxVal - minVal);
                  const alpha = 0.12 + ratio * 0.85;
                  return (
                    <div
                      key={cell.hour}
                      title={`${row.day} ${String(cell.hour).padStart(2, '0')}:00 · ${cell.avgKwh} kWh`}
                      className="h-7 rounded-sm border border-slate-900/60 flex items-center justify-center text-[10px] font-mono tabular-nums text-slate-100/90"
                      style={{ backgroundColor: `rgba(6, 182, 212, ${alpha.toFixed(2)})` }}
                    >
                      {cell.avgKwh >= 100 ? Math.round(cell.avgKwh) : cell.avgKwh.toFixed(0)}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Hourly Average Bar Comparison */}
      <div className="p-5 bg-[#0C121D] border border-slate-800/80 rounded-lg space-y-3">
        <h2 className="text-base font-semibold text-slate-100">Mean Ambient Temperature by Hour</h2>
        <div className="h-44">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data.hourlyProfile}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" vertical={false} />
              <XAxis dataKey="hour" stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} minTickGap={16} />
              <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} unit="°C" width={46} />
              <Tooltip contentStyle={{ backgroundColor: '#0B111C', borderColor: '#1E293B', fontSize: '12px' }} />
              <Bar dataKey="avgTemp" name="Mean Temp (°C)" fill="#F59E0B" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
};
