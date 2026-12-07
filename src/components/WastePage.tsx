import React, { useEffect, useState } from 'react';
import {
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Scatter,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Check, ShieldAlert } from 'lucide-react';
import { apiGet, apiPost } from '../lib/api';
import type { AnomalyRecord, Building, Dataset } from '../types';
import { SourceOriginLabel } from './SourceBadge';

interface AnomaliesResponse {
  building: Building;
  dataset: Dataset | null;
  anomalies: AnomalyRecord[];
  timeline: {
    timestamp: string;
    energy_kwh: number;
    predicted_kwh: number | null;
    anomaly_score: number | null;
    is_anomaly: number;
    is_special_event: number;
    occupancy_pct: number | null;
  }[];
}

export const WastePage: React.FC<{ buildingId: number | null }> = ({ buildingId }) => {
  const [data, setData] = useState<AnomaliesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'waste' | 'justified_event' | 'sensor_spike'>('all');

  const load = () => {
    setLoading(true);
    apiGet<AnomaliesResponse>(`/api/anomalies${buildingId ? `?buildingId=${buildingId}` : ''}`)
      .then(setData)
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [buildingId]);

  const handleAck = async (id: number) => {
    await apiPost(`/api/anomalies/${id}/acknowledge`);
    load();
  };

  if (loading) {
    return <div className="h-72 bg-[#0C121D] border border-slate-800/80 rounded-lg animate-pulse" />;
  }

  if (!data || !data.dataset) {
    return (
      <div className="p-6 bg-[#0C121D] border border-slate-800/80 rounded-lg text-sm text-slate-400">
        No dataset available for waste & anomaly inspection.
      </div>
    );
  }

  const timelineSeries = data.timeline.map((t) => ({
    label: t.timestamp.slice(5, 16).replace('T', ' '),
    actual: t.energy_kwh,
    expected: t.predicted_kwh ?? t.energy_kwh,
    flagged: t.is_anomaly === 1 ? t.energy_kwh : null,
  }));

  const filteredAnomalies = data.anomalies.filter((a) => filter === 'all' || a.classification === filter);
  const wasteCount = data.anomalies.filter((a) => a.classification === 'waste').length;
  const justifiedCount = data.anomalies.filter((a) => a.classification === 'justified_event').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <h1 className="text-xl font-semibold text-slate-100">Waste Detection (AERO Stage 3)</h1>
          <p className="text-xs text-slate-400 mt-1">
            Isolation Forest anomaly scoring combined with contextual residual checks (Residual = Actual − Predicted). High load during justified special events is separated from true energy waste.
          </p>
        </div>
        <SourceOriginLabel sourceType={data.dataset.source_type} cadence={data.dataset.cadence} />
      </div>

      {/* Summary Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-4 bg-[#0C121D] border border-slate-800/80 rounded-lg">
          <div className="text-xs text-slate-400">Total Flagged Events</div>
          <div className="text-2xl font-mono font-semibold tabular-nums text-slate-100 mt-1.5">
            {data.anomalies.length}
          </div>
        </div>
        <div className="p-4 bg-[#0C121D] border border-slate-800/80 rounded-lg">
          <div className="text-xs text-slate-400">Actionable Energy Waste</div>
          <div className="text-2xl font-mono font-semibold tabular-nums text-rose-400 mt-1.5">
            {wasteCount}
          </div>
        </div>
        <div className="p-4 bg-[#0C121D] border border-slate-800/80 rounded-lg">
          <div className="text-xs text-slate-400">Justified High-Load Events</div>
          <div className="text-2xl font-mono font-semibold tabular-nums text-cyan-400 mt-1.5">
            {justifiedCount}
          </div>
        </div>
      </div>

      {/* Timeline Chart */}
      <div className="p-5 bg-[#0C121D] border border-slate-800/80 rounded-lg space-y-4">
        <div>
          <h2 className="text-base font-semibold text-slate-100">Anomaly & Residual Detection Timeline</h2>
          <p className="text-xs text-slate-400">Recent 168-hour window highlighting points flagged by Isolation Forest</p>
        </div>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={timelineSeries}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" vertical={false} />
              <XAxis dataKey="label" stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} minTickGap={22} />
              <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} unit=" kWh" width={52} />
              <Tooltip contentStyle={{ backgroundColor: '#0B111C', borderColor: '#1E293B', fontSize: '12px' }} />
              <Line type="monotone" dataKey="actual" name="Actual (kWh)" stroke="#06B6D4" strokeWidth={1.75} dot={false} />
              <Line type="monotone" dataKey="expected" name="Expected (kWh)" stroke="#64748B" strokeDasharray="4 4" dot={false} />
              <Scatter dataKey="flagged" name="Flagged Anomaly" fill="#F43F5E" />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Anomaly Table */}
      <div className="p-5 bg-[#0C121D] border border-slate-800/80 rounded-lg space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-slate-100 inline-flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-400" />
            Contextual Anomaly Log
          </h2>
          <div className="inline-flex items-center gap-1 p-1 bg-[#070B12] border border-slate-800 rounded-md">
            {(
              [
                ['all', 'All'],
                ['waste', 'Waste'],
                ['justified_event', 'Justified Event'],
                ['sensor_spike', 'Sensor Dip'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setFilter(key)}
                className={`px-2.5 py-1 text-xs rounded transition-colors cursor-pointer ${
                  filter === key ? 'bg-slate-800 text-cyan-300' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {filteredAnomalies.length === 0 ? (
          <p className="text-xs text-slate-400 py-4">No anomalies match this classification filter.</p>
        ) : (
          <div className="divide-y divide-slate-800/70">
            {filteredAnomalies.map((a) => (
              <div key={a.id} className="py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono tabular-nums text-slate-200">
                      {a.timestamp.slice(0, 16).replace('T', ' ')} UTC
                    </span>
                    <span className="text-slate-600" aria-hidden="true">·</span>
                    <span
                      className={`font-mono font-medium capitalize ${
                        a.classification === 'justified_event'
                          ? 'text-cyan-400'
                          : a.classification === 'waste'
                          ? 'text-rose-400'
                          : 'text-amber-400'
                      }`}
                    >
                      {a.classification.replace('_', ' ')} ({a.severity})
                    </span>
                    <span className="text-slate-600" aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums text-slate-400">
                      iForest score {a.isolation_score.toFixed(3)}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300">{a.context_note}</p>
                  <div className="text-[11px] font-mono tabular-nums text-slate-400">
                    Actual: {a.actual_kwh} kWh · Expected: {a.expected_kwh} kWh · Residual:{' '}
                    <span className={a.residual_kwh > 0 ? 'text-rose-400' : 'text-cyan-400'}>
                      {a.residual_kwh > 0 ? `+${a.residual_kwh}` : a.residual_kwh} kWh
                    </span>
                  </div>
                </div>

                <div className="shrink-0">
                  {a.acknowledged ? (
                    <span className="text-xs font-mono text-emerald-400 inline-flex items-center gap-1">
                      <Check className="w-3.5 h-3.5" />
                      Reviewed
                    </span>
                  ) : (
                    <button
                      onClick={() => void handleAck(a.id)}
                      className="px-3 py-1.5 text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 rounded transition-colors cursor-pointer"
                    >
                      Mark Reviewed
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
