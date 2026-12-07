import React, { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity, Check, Sliders, X } from 'lucide-react';
import { apiGet, apiPost } from '../lib/api';
import type { Building, Dataset, LearningEvent, Recommendation, UserSettings } from '../types';
import { SourceOriginLabel } from './SourceBadge';

interface OptimizerResponse {
  building: Building;
  dataset: Dataset | null;
  settings: UserSettings;
  optimization: {
    baselineEnergyKwh: number;
    optimizedEnergyKwh: number;
    savingsPct: number;
    baselinePeakKw: number;
    optimizedPeakKw: number;
    comfortViolations: number;
    serviceViolations: number;
    objectiveValue: number;
    hourlySchedule: {
      hour: number;
      baseline_kwh: number;
      optimized_kwh: number;
      essential_floor_kw: number;
      recommended_action: string;
    }[];
  } | null;
  recommendations: Recommendation[];
  learningEvents: LearningEvent[];
}

export const OptimizerPage: React.FC<{ buildingId: number | null }> = ({ buildingId }) => {
  const [data, setData] = useState<OptimizerResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [evaluatingCdg, setEvaluatingCdg] = useState(false);
  const [lambdas, setLambdas] = useState({
    lambda_energy: 1.0,
    lambda_peak: 0.45,
    lambda_comfort: 4.0,
    lambda_service: 10.0,
  });

  const load = () => {
    setLoading(true);
    apiGet<OptimizerResponse>(`/api/optimizer${buildingId ? `?buildingId=${buildingId}` : ''}`)
      .then((res) => {
        setData(res);
        if (res.settings) {
          setLambdas({
            lambda_energy: res.settings.lambda_energy,
            lambda_peak: res.settings.lambda_peak,
            lambda_comfort: res.settings.lambda_comfort,
            lambda_service: res.settings.lambda_service,
          });
        }
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [buildingId]);

  const handleRunOptimizer = async () => {
    if (!data?.building || !data.dataset) return;
    setRunning(true);
    try {
      await apiPost('/api/optimizer/run', {
        buildingId: data.building.id,
        datasetId: data.dataset.id,
        ...lambdas,
      });
      load();
    } finally {
      setRunning(false);
    }
  };

  const handleEvaluateCdg = async () => {
    if (!data?.building || !data.dataset) return;
    setEvaluatingCdg(true);
    try {
      await apiPost('/api/learning/evaluate-cdg', {
        buildingId: data.building.id,
        datasetId: data.dataset.id,
      });
      load();
    } finally {
      setEvaluatingCdg(false);
    }
  };

  const handleRecStatus = async (id: number, status: 'accepted' | 'dismissed') => {
    await apiPost(`/api/optimizer/recommendations/${id}/status`, { status });
    load();
  };

  if (loading) {
    return <div className="h-72 bg-[#0C121D] border border-slate-800/80 rounded-lg animate-pulse" />;
  }

  if (!data || !data.dataset || !data.optimization) {
    return (
      <div className="p-6 bg-[#0C121D] border border-slate-800/80 rounded-lg text-sm text-slate-400">
        No dataset available for AERO optimization.
      </div>
    );
  }

  const { optimization, recommendations, learningEvents } = data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <h1 className="text-xl font-semibold text-slate-100">AERO Optimizer & Context-Drift Gate</h1>
          <p className="text-xs text-slate-400 mt-1">
            Minimizes J = λE·Energy + λP·PeakPenalty + λC·ComfortPenalty + λV·ServicePenalty while enforcing hard comfort and essential service bounds.
          </p>
        </div>
        <SourceOriginLabel sourceType={data.dataset.source_type} cadence={data.dataset.cadence} />
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 bg-[#0C121D] border border-slate-800/80 rounded-lg">
          <div className="text-xs text-slate-400">Daily Energy Savings</div>
          <div className="text-2xl font-mono font-semibold tabular-nums text-emerald-400 mt-1.5">
            {optimization.savingsPct.toFixed(2)}%
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-1">
            {optimization.baselineEnergyKwh} → {optimization.optimizedEnergyKwh} kWh/day
          </div>
        </div>

        <div className="p-4 bg-[#0C121D] border border-slate-800/80 rounded-lg">
          <div className="text-xs text-slate-400">Peak Shaving</div>
          <div className="text-2xl font-mono font-semibold tabular-nums text-cyan-400 mt-1.5">
            {(optimization.baselinePeakKw - optimization.optimizedPeakKw).toFixed(2)} kW
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-1">
            {optimization.baselinePeakKw} → {optimization.optimizedPeakKw} kW
          </div>
        </div>

        <div className="p-4 bg-[#0C121D] border border-slate-800/80 rounded-lg">
          <div className="text-xs text-slate-400">Comfort & Service Violations</div>
          <div className="text-2xl font-mono font-semibold tabular-nums text-emerald-400 mt-1.5">
            {optimization.comfortViolations} / {optimization.serviceViolations}
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-1">Hard constraints strictly satisfied</div>
        </div>

        <div className="p-4 bg-[#0C121D] border border-slate-800/80 rounded-lg">
          <div className="text-xs text-slate-400">Objective Score J</div>
          <div className="text-2xl font-mono font-semibold tabular-nums text-slate-100 mt-1.5">
            {optimization.objectiveValue.toFixed(1)}
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-1">Advisory recommendations only</div>
        </div>
      </div>

      {/* Controls + Schedule Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 p-5 bg-[#0C121D] border border-slate-800/80 rounded-lg space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <Sliders className="w-4 h-4 text-cyan-400" />
            Objective Weights (λ)
          </div>

          <div className="space-y-3 text-xs">
            {(
              [
                ['lambda_energy', 'λE (Energy Consumption Weight)', 0.1, 5, 0.1],
                ['lambda_peak', 'λP (Peak Demand Penalty)', 0, 5, 0.05],
                ['lambda_comfort', 'λC (Comfort Violation Penalty)', 1, 15, 0.5],
                ['lambda_service', 'λV (Essential Service Penalty)', 1, 25, 1],
              ] as const
            ).map(([key, label, min, max, step]) => (
              <div key={key} className="space-y-1">
                <div className="flex justify-between">
                  <label className="text-slate-300">{label}</label>
                  <span className="font-mono tabular-nums text-cyan-400">{lambdas[key]}</span>
                </div>
                <input
                  type="range"
                  min={min}
                  max={max}
                  step={step}
                  value={lambdas[key]}
                  onChange={(e) => setLambdas({ ...lambdas, [key]: Number(e.target.value) })}
                  className="w-full accent-cyan-400"
                />
              </div>
            ))}
          </div>

          <button
            onClick={() => void handleRunOptimizer()}
            disabled={running}
            className="w-full px-4 py-2 text-xs font-medium bg-cyan-500 text-slate-950 rounded-md hover:bg-cyan-400 disabled:opacity-50 cursor-pointer"
          >
            {running ? 'Solving Constraints...' : 'Run AERO Optimization'}
          </button>
        </div>

        <div className="lg:col-span-8 p-5 bg-[#0C121D] border border-slate-800/80 rounded-lg space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">24-Hour Recommended Load Schedule</h2>
            <p className="text-xs text-slate-400">Optimized schedule stays strictly above the essential load floor</p>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={optimization.hourlySchedule}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" vertical={false} />
                <XAxis dataKey="hour" stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} tickFormatter={(h) => `${h}h`} />
                <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} unit=" kWh" width={54} />
                <Tooltip contentStyle={{ backgroundColor: '#0B111C', borderColor: '#1E293B', fontSize: '12px' }} />
                <Area type="monotone" dataKey="baseline_kwh" name="Baseline (kWh)" stroke="#64748B" fill="#334155" fillOpacity={0.25} />
                <Area type="monotone" dataKey="optimized_kwh" name="AERO Optimized (kWh)" stroke="#10B981" fill="#10B981" fillOpacity={0.22} />
                <Line type="stepAfter" dataKey="essential_floor_kw" name="Essential Floor (kW)" stroke="#F59E0B" strokeDasharray="4 4" dot={false} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Recommendations */}
      <div className="p-5 bg-[#0C121D] border border-slate-800/80 rounded-lg space-y-4">
        <h2 className="text-base font-semibold text-slate-100">Generated Optimization Recommendations</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {recommendations.map((rec) => (
            <div key={rec.id} className="p-4 bg-[#070B12] border border-slate-800/80 rounded-md flex flex-col justify-between space-y-3">
              <div className="space-y-1.5">
                <div className="text-[11px] font-mono text-cyan-400">{rec.category}</div>
                <h3 className="text-sm font-semibold text-slate-100">{rec.title}</h3>
                <p className="text-xs text-slate-400 leading-relaxed">{rec.description}</p>
              </div>
              <div className="space-y-2 pt-2 border-t border-slate-800/70 text-xs">
                <div className="flex justify-between font-mono tabular-nums">
                  <span className="text-slate-400">Est. Savings</span>
                  <span className="text-emerald-400">{rec.estimated_savings_kwh} kWh/mo ({rec.estimated_savings_pct}%)</span>
                </div>
                <div className="flex justify-between font-mono tabular-nums">
                  <span className="text-slate-400">Peak Trim</span>
                  <span className="text-slate-200">{rec.peak_reduction_kw} kW</span>
                </div>
                <div className="text-[11px] text-slate-400">Comfort: {rec.comfort_impact}</div>
                <div className="flex items-center gap-2 pt-1">
                  {rec.status === 'pending' ? (
                    <>
                      <button
                        onClick={() => void handleRecStatus(rec.id, 'accepted')}
                        className="flex-1 py-1.5 text-xs bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 rounded hover:bg-emerald-500/30 inline-flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Accept
                      </button>
                      <button
                        onClick={() => void handleRecStatus(rec.id, 'dismissed')}
                        className="py-1.5 px-3 text-xs bg-slate-800 text-slate-400 rounded hover:text-slate-200 inline-flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        Dismiss
                      </button>
                    </>
                  ) : (
                    <span className={`text-xs font-mono capitalize ${rec.status === 'accepted' ? 'text-emerald-400' : 'text-slate-500'}`}>
                      Status: {rec.status}
                    </span>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Stage 5: Context-Drift Gate (CDG) Adaptive Controller */}
      <div className="p-5 bg-[#0C121D] border border-slate-800/80 rounded-lg space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-100 inline-flex items-center gap-2">
              <Activity className="w-4 h-4 text-cyan-400" />
              Context-Drift Gate (CDG) & Confidence-Aware Adaptation Log
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Update rule: <code className="text-cyan-300">θ(t+1) = θ(t) − η(t)·∇L(t)</code> · Distinguishes persistent distribution drift from transient anomalies.
            </p>
          </div>
          <button
            onClick={() => void handleEvaluateCdg()}
            disabled={evaluatingCdg}
            className="px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-md transition-colors cursor-pointer"
          >
            {evaluatingCdg ? 'Evaluating CDG...' : 'Evaluate Drift Gate Now'}
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="text-slate-400 border-b border-slate-800">
              <tr>
                <th className="py-2 pr-3 font-medium">Event</th>
                <th className="py-2 pr-3 font-medium text-right">Drift D / τ</th>
                <th className="py-2 pr-3 font-medium text-right">Confidence</th>
                <th className="py-2 pr-3 font-medium text-right">η(t)</th>
                <th className="py-2 pr-3 font-medium text-right">||Δθ||</th>
                <th className="py-2 font-medium">Reason & Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {learningEvents.map((ev) => (
                <tr key={ev.id}>
                  <td className="py-2.5 pr-3 font-mono whitespace-nowrap">
                    <span
                      className={
                        ev.event_type === 'cdg_drift_detected'
                          ? 'text-amber-400'
                          : ev.event_type === 'anomaly_rejected'
                          ? 'text-cyan-400'
                          : 'text-emerald-400'
                      }
                    >
                      {ev.event_type}
                    </span>
                  </td>
                  <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-200">
                    {ev.drift_statistic.toFixed(2)} / {ev.threshold.toFixed(2)}
                  </td>
                  <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-200">
                    {ev.confidence_score.toFixed(2)}
                  </td>
                  <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-cyan-400">
                    {ev.learning_rate_eta.toFixed(5)}
                  </td>
                  <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-300">
                    {ev.parameter_delta_norm.toFixed(4)}
                  </td>
                  <td className="py-2.5 text-slate-300">
                    <div>{ev.trigger_reason}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{ev.action_taken}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
