import React, { useEffect, useState } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { apiGet, apiPost } from '../lib/api';
import type { Building, Dataset, ForecastPoint, ModelVersion } from '../types';
import { SourceOriginLabel } from './SourceBadge';

interface ForecastResponse {
  building: Building;
  dataset: Dataset | null;
  forecasts: ForecastPoint[];
  models: ModelVersion[];
  recentComparison: { timestamp: string; actual: number; predicted: number | null }[];
}

export const ForecastPage: React.FC<{ buildingId: number | null }> = ({ buildingId }) => {
  const [data, setData] = useState<ForecastResponse | null>(null);
  const [horizon, setHorizon] = useState<1 | 6 | 24>(24);
  const [loading, setLoading] = useState(true);
  const [retraining, setRetraining] = useState(false);

  const load = () => {
    setLoading(true);
    apiGet<ForecastResponse>(`/api/forecasts${buildingId ? `?buildingId=${buildingId}` : ''}`)
      .then(setData)
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [buildingId]);

  const handleRetrain = async () => {
    if (!data?.building || !data.dataset) return;
    setRetraining(true);
    try {
      await apiPost('/api/forecasts/retrain', {
        buildingId: data.building.id,
        datasetId: data.dataset.id,
      });
      load();
    } finally {
      setRetraining(false);
    }
  };

  if (loading) {
    return <div className="h-72 bg-[#0C121D] border border-slate-800/80 rounded-lg animate-pulse" />;
  }

  if (!data || !data.dataset) {
    return (
      <div className="p-6 bg-[#0C121D] border border-slate-800/80 rounded-lg text-sm text-slate-400">
        No dataset available for demand forecasting.
      </div>
    );
  }

  const isMonthly = data.dataset.cadence === 'monthly';
  const activeModel = data.models.find((m) => m.is_active === 1) ?? data.models[0];

  const visibleForecasts = isMonthly
    ? data.forecasts
    : data.forecasts.filter((f) => f.horizon_hours <= horizon);

  const chartData = visibleForecasts.map((f) => ({
    label: f.target_timestamp.slice(5, 16).replace('T', ' '),
    predicted: f.predicted_kwh,
    band: [f.lower_bound_kwh, f.upper_bound_kwh],
    lower: f.lower_bound_kwh,
    upper: f.upper_bound_kwh,
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <h1 className="text-xl font-semibold text-slate-100">Demand Forecast (AERO Stage 2)</h1>
          <p className="text-xs text-slate-400 mt-1">
            Chronological train/validation/test split with Ridge + Gradient-Boosted Stumps and conformal prediction intervals.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <SourceOriginLabel sourceType={data.dataset.source_type} cadence={data.dataset.cadence} />
          <button
            onClick={handleRetrain}
            disabled={retraining}
            className="px-3.5 py-2 text-xs font-medium bg-cyan-500 text-slate-950 rounded-md hover:bg-cyan-400 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${retraining ? 'animate-spin' : ''}`} />
            {retraining ? 'Retraining...' : 'Retrain Model'}
          </button>
        </div>
      </div>

      {isMonthly && (
        <div className="p-4 bg-amber-500/10 border border-amber-500/30 rounded-lg text-xs text-amber-300 flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            This dataset has a <strong>monthly</strong> cadence. Per scientific validity rules, hourly (1h/6h/24h) predictions are disabled and forecasting is restricted to monthly horizons.
          </span>
        </div>
      )}

      {/* Horizon & Active Model Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 bg-[#0C121D] border border-slate-800/80 rounded-lg">
          <div className="text-xs text-slate-400">Validation MAE</div>
          <div className="text-2xl font-mono font-semibold tabular-nums text-cyan-400 mt-1.5">
            {activeModel ? activeModel.val_mae.toFixed(3) : '--'} <span className="text-xs text-slate-400">kWh</span>
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-1">
            Train {activeModel?.train_mae ?? '--'} · Test {activeModel?.test_mae ?? '--'}
          </div>
        </div>

        <div className="p-4 bg-[#0C121D] border border-slate-800/80 rounded-lg">
          <div className="text-xs text-slate-400">Validation RMSE</div>
          <div className="text-2xl font-mono font-semibold tabular-nums text-slate-100 mt-1.5">
            {activeModel ? activeModel.val_rmse.toFixed(3) : '--'} <span className="text-xs text-slate-400">kWh</span>
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-1">Out-of-sample chronological holdout</div>
        </div>

        <div className="p-4 bg-[#0C121D] border border-slate-800/80 rounded-lg">
          <div className="text-xs text-slate-400">Prediction Accuracy</div>
          <div className="text-2xl font-mono font-semibold tabular-nums text-emerald-400 mt-1.5">
            {activeModel ? `${activeModel.accuracy_pct.toFixed(2)}%` : '--'}
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-1">1 - (Val MAE / Mean Load)</div>
        </div>

        <div className="p-4 bg-[#0C121D] border border-slate-800/80 rounded-lg">
          <div className="text-xs text-slate-400">Active Version</div>
          <div className="text-2xl font-mono font-semibold tabular-nums text-blue-400 mt-1.5">
            {activeModel?.version_tag ?? 'v1.0'}
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-1">
            {activeModel?.training_rows ?? 0} total rows
          </div>
        </div>
      </div>

      {/* Multi-Horizon Forecast Chart */}
      <div className="p-5 bg-[#0C121D] border border-slate-800/80 rounded-lg space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              {isMonthly ? 'Monthly Horizon Forecast' : `Next-${horizon}h Demand Forecast & Uncertainty Interval`}
            </h2>
            <p className="text-xs text-slate-400">Shaded envelope indicates empirical conformal [p10, p90] uncertainty bounds</p>
          </div>
          {!isMonthly && (
            <div className="inline-flex items-center gap-1 p-1 bg-[#070B12] border border-slate-800 rounded-md">
              {([1, 6, 24] as const).map((h) => (
                <button
                  key={h}
                  onClick={() => setHorizon(h)}
                  className={`px-3 py-1 text-xs font-mono rounded transition-colors cursor-pointer ${
                    horizon === h ? 'bg-slate-800 text-cyan-300' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Next {h}h
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartData} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" vertical={false} />
              <XAxis dataKey="label" stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} minTickGap={16} />
              <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} unit=" kWh" width={54} />
              <Tooltip contentStyle={{ backgroundColor: '#0B111C', borderColor: '#1E293B', fontSize: '12px' }} />
              <Area type="monotone" dataKey="upper" name="Upper Bound (p90)" stroke="none" fill="#06B6D4" fillOpacity={0.14} />
              <Area type="monotone" dataKey="lower" name="Lower Bound (p10)" stroke="none" fill="#0C121D" fillOpacity={1} />
              <Line type="monotone" dataKey="predicted" name="Predicted (kWh)" stroke="#06B6D4" strokeWidth={2.2} dot={{ r: horizon <= 6 ? 4 : 2 }} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Model Versions Registry */}
      <div className="p-5 bg-[#0C121D] border border-slate-800/80 rounded-lg space-y-3">
        <h2 className="text-base font-semibold text-slate-100">Model Version History</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="text-slate-400 border-b border-slate-800">
              <tr>
                <th className="py-2.5 pr-4 font-medium">Version</th>
                <th className="py-2.5 pr-4 font-medium">Algorithm</th>
                <th className="py-2.5 pr-4 font-medium text-right">Train MAE</th>
                <th className="py-2.5 pr-4 font-medium text-right">Val MAE</th>
                <th className="py-2.5 pr-4 font-medium text-right">Test MAE</th>
                <th className="py-2.5 pr-4 font-medium text-right">Val RMSE</th>
                <th className="py-2.5 pr-4 font-medium text-right">Accuracy</th>
                <th className="py-2.5 font-medium text-right">State</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
              {data.models.map((m) => (
                <tr key={m.id} className="hover:bg-slate-800/30">
                  <td className="py-2.5 pr-4 text-slate-200">{m.version_tag}</td>
                  <td className="py-2.5 pr-4 font-sans text-slate-300">{m.algorithm}</td>
                  <td className="py-2.5 pr-4 text-right text-slate-300">{m.train_mae.toFixed(3)}</td>
                  <td className="py-2.5 pr-4 text-right text-cyan-400">{m.val_mae.toFixed(3)}</td>
                  <td className="py-2.5 pr-4 text-right text-slate-300">{m.test_mae.toFixed(3)}</td>
                  <td className="py-2.5 pr-4 text-right text-slate-300">{m.val_rmse.toFixed(3)}</td>
                  <td className="py-2.5 pr-4 text-right text-emerald-400">{m.accuracy_pct.toFixed(2)}%</td>
                  <td className="py-2.5 text-right">{m.is_active ? 'Active' : 'Archived'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
