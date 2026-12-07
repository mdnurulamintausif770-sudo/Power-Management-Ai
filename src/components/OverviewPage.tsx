import React, { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Scatter,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, Building2, CheckCircle2, Cpu, ShieldAlert, TrendingDown } from 'lucide-react';
import { apiGet } from '../lib/api';
import type { AnomalyRecord, Building, Dataset, LearningEvent, NavSection, Recommendation } from '../types';
import { SourceOriginLabel } from './SourceBadge';

interface OverviewResponse {
  empty?: boolean;
  building: Building;
  buildings: Building[];
  dataset: Dataset | null;
  kpis: {
    totalConsumptionKwh: number;
    predictedDemand24hKwh: number;
    potentialSavingsKwh: number;
    potentialSavingsPct: number;
    peakDemandKw: number;
    detectedAnomalies: number;
    modelAccuracyPct: number | null;
    valMae: number | null;
    activeModelVersion: string | null;
  } | null;
  series?: {
    hourly: { label: string; timestamp: string; actual: number; predicted: number; anomaly: number | null }[];
    daily: { label: string; actual: number; predicted: number }[];
    weekly: { label: string; actual: number; predicted: number }[];
    monthly: { label: string; actual: number; predicted: number }[];
  };
  optimizationSchedule?: {
    hour: number;
    baseline_kwh: number;
    optimized_kwh: number;
    essential_floor_kw: number;
  }[];
  optimizationSummary?: {
    baselineEnergyKwh: number;
    optimizedEnergyKwh: number;
    savingsPct: number;
    baselinePeakKw: number;
    optimizedPeakKw: number;
  };
  usageByBuildingType?: {
    building_type: string;
    name: string;
    avg_kwh: number;
    peak_kwh: number;
    source_type: string;
  }[];
  anomalies?: AnomalyRecord[];
  recommendations?: Recommendation[];
  learningEvents?: LearningEvent[];
}

interface OverviewPageProps {
  buildingId: number | null;
  onNavigate: (section: NavSection) => void;
}

type HorizonGranularity = 'hourly' | 'daily' | 'weekly' | 'monthly';

export const OverviewPage: React.FC<OverviewPageProps> = ({ buildingId, onNavigate }) => {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [granularity, setGranularity] = useState<HorizonGranularity>('hourly');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    const query = buildingId ? `?buildingId=${buildingId}` : '';
    apiGet<OverviewResponse>(`/api/overview${query}`)
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load overview');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [buildingId]);

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-28 bg-[#0C121D] border border-slate-800/80 rounded-lg" />
          ))}
        </div>
        <div className="h-80 bg-[#0C121D] border border-slate-800/80 rounded-lg" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6 bg-[#0C121D] border border-rose-500/40 rounded-lg text-rose-300 text-sm">
        Unable to load dashboard overview: {error}
      </div>
    );
  }

  if (!data || data.empty || !data.dataset || !data.kpis) {
    return (
      <div className="p-8 bg-[#0C121D] border border-slate-800/80 rounded-lg text-center space-y-4">
        <Building2 className="w-8 h-8 text-cyan-400 mx-auto" />
        <h2 className="text-lg font-semibold text-slate-100">No Energy Dataset Loaded for This Building</h2>
        <p className="text-sm text-slate-400 max-w-md mx-auto">
          Upload a real building CSV dataset or run the virtual Building Simulator to initialize AERO demand forecasting, anomaly detection, and optimization.
        </p>
        <div className="flex items-center justify-center gap-3 pt-2">
          <button
            onClick={() => onNavigate('datasets')}
            className="px-4 py-2 text-xs font-medium bg-cyan-500 text-slate-950 rounded-md hover:bg-cyan-400 transition-colors cursor-pointer"
          >
            Upload Real CSV
          </button>
          <button
            onClick={() => onNavigate('simulator')}
            className="px-4 py-2 text-xs font-medium bg-slate-800 text-slate-200 rounded-md hover:bg-slate-700 transition-colors cursor-pointer"
          >
            Run Building Simulator
          </button>
        </div>
      </div>
    );
  }

  const { building, dataset, kpis, series, optimizationSchedule, optimizationSummary, usageByBuildingType, anomalies = [], recommendations = [], learningEvents = [] } = data;
  const activeSeries = series?.[granularity] ?? [];
  const latestEvent = learningEvents[0];

  return (
    <div className="space-y-6">
      {/* Header Context Row */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-xl font-semibold text-slate-100 tracking-tight">{building.name}</h1>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span className="text-xs font-mono text-slate-400 capitalize">{building.building_type}</span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <SourceOriginLabel
              sourceType={dataset.source_type}
              cadence={dataset.cadence}
              qualityScore={dataset.quality_score}
            />
          </div>
          <p className="text-xs text-slate-400 mt-1">
            {dataset.name} ({dataset.row_count} observations · Operating schedule {String(building.operating_start_hour).padStart(2, '0')}:00–{String(building.operating_end_hour).padStart(2, '0')}:00 UTC)
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            onClick={() => onNavigate('assistant')}
            className="px-3.5 py-2 text-xs font-medium bg-cyan-500 text-slate-950 rounded-md hover:bg-cyan-400 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            Explain with AI Intelligence
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
        <div className="p-4 bg-[#0C121D] border border-slate-800/80 rounded-lg">
          <div className="text-xs text-slate-400">Total Energy Consumption</div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-2xl font-mono font-semibold tabular-nums text-slate-100">
              {kpis.totalConsumptionKwh.toLocaleString()}
            </span>
            <span className="text-xs font-mono text-slate-400">kWh</span>
          </div>
          <div className="mt-1.5 text-[11px] font-mono text-slate-500">Observed window total</div>
        </div>

        <div className="p-4 bg-[#0C121D] border border-slate-800/80 rounded-lg">
          <div className="text-xs text-slate-400">Predicted Next Demand</div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-2xl font-mono font-semibold tabular-nums text-cyan-400">
              {kpis.predictedDemand24hKwh.toLocaleString()}
            </span>
            <span className="text-xs font-mono text-slate-400">kWh</span>
          </div>
          <div className="mt-1.5 text-[11px] font-mono text-slate-500">
            {dataset.cadence === 'monthly' ? 'Next 6-month sum' : 'Next 24h AERO forecast'}
          </div>
        </div>

        <div className="p-4 bg-[#0C121D] border border-slate-800/80 rounded-lg">
          <div className="text-xs text-slate-400">Potential Savings</div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-2xl font-mono font-semibold tabular-nums text-emerald-400">
              {optimizationSummary ? `${optimizationSummary.savingsPct.toFixed(1)}%` : `${kpis.potentialSavingsPct}%`}
            </span>
            <span className="text-xs font-mono text-slate-400">
              ({kpis.potentialSavingsKwh} kWh/mo)
            </span>
          </div>
          <div className="mt-1.5 text-[11px] font-mono text-emerald-500/80">Constraint-aware AERO</div>
        </div>

        <div className="p-4 bg-[#0C121D] border border-slate-800/80 rounded-lg">
          <div className="text-xs text-slate-400">Peak Demand</div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-2xl font-mono font-semibold tabular-nums text-slate-100">
              {kpis.peakDemandKw.toFixed(1)}
            </span>
            <span className="text-xs font-mono text-slate-400">kW</span>
          </div>
          <div className="mt-1.5 text-[11px] font-mono text-slate-500">
            Essential floor {building.essential_load_floor_kw} kW
          </div>
        </div>

        <div className="p-4 bg-[#0C121D] border border-slate-800/80 rounded-lg">
          <div className="text-xs text-slate-400">Detected Anomalies</div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-2xl font-mono font-semibold tabular-nums text-amber-400">
              {kpis.detectedAnomalies}
            </span>
            <span className="text-xs font-mono text-slate-400">events</span>
          </div>
          <div className="mt-1.5 text-[11px] font-mono text-slate-500">Isolation Forest + Context</div>
        </div>

        <div className="p-4 bg-[#0C121D] border border-slate-800/80 rounded-lg">
          <div className="text-xs text-slate-400">Model Accuracy</div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-2xl font-mono font-semibold tabular-nums text-blue-400">
              {kpis.modelAccuracyPct !== null ? `${kpis.modelAccuracyPct.toFixed(1)}%` : '--'}
            </span>
          </div>
          <div className="mt-1.5 text-[11px] font-mono text-slate-500">
            {kpis.activeModelVersion ?? 'v1.0'} · MAE {kpis.valMae ?? '--'}
          </div>
        </div>
      </div>

      {/* Main Consumption & Actual vs Predicted Chart */}
      <div className="p-5 bg-[#0C121D] border border-slate-800/80 rounded-lg space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Actual vs Predicted Consumption & Anomaly Markers
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Chronological comparison across {granularity} aggregation ({dataset.source_type} source)
            </p>
          </div>
          <div className="inline-flex items-center gap-1 p-1 bg-[#070B12] border border-slate-800 rounded-md self-start">
            {(['hourly', 'daily', 'weekly', 'monthly'] as HorizonGranularity[]).map((g) => (
              <button
                key={g}
                onClick={() => setGranularity(g)}
                className={`px-3 py-1 text-xs font-medium rounded capitalize transition-colors cursor-pointer ${
                  granularity === g
                    ? 'bg-slate-800 text-cyan-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {g}
              </button>
            ))}
          </div>
        </div>

        <div className="h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={activeSeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="actualGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#06B6D4" stopOpacity={0.25} />
                  <stop offset="95%" stopColor="#06B6D4" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" vertical={false} />
              <XAxis
                dataKey="label"
                stroke="#64748B"
                tick={{ fontSize: 11, fill: '#94A3B8' }}
                minTickGap={24}
              />
              <YAxis
                stroke="#64748B"
                tick={{ fontSize: 11, fill: '#94A3B8' }}
                width={52}
                unit=" kWh"
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#0B111C',
                  borderColor: '#1E293B',
                  borderRadius: '6px',
                  fontSize: '12px',
                  color: '#E2E8F0',
                }}
              />
              <Area
                type="monotone"
                dataKey="actual"
                name="Actual (kWh)"
                stroke="#06B6D4"
                strokeWidth={2}
                fill="url(#actualGrad)"
              />
              <Line
                type="monotone"
                dataKey="predicted"
                name="Predicted (kWh)"
                stroke="#3B82F6"
                strokeWidth={1.75}
                strokeDasharray="4 4"
                dot={false}
              />
              {granularity === 'hourly' && (
                <Scatter
                  dataKey="anomaly"
                  name="Flagged Anomaly"
                  fill="#F43F5E"
                />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Second Row: Optimization Performance + Energy Usage by Building Type */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="p-5 bg-[#0C121D] border border-slate-800/80 rounded-lg space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-100">AERO Optimization Performance</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                24-hour baseline vs constraint-aware optimized load profile
              </p>
            </div>
            <button
              onClick={() => onNavigate('optimizer')}
              className="text-xs text-cyan-400 hover:text-cyan-300 font-medium whitespace-nowrap cursor-pointer"
            >
              Open Optimizer
            </button>
          </div>

          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={optimizationSchedule ?? []} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" vertical={false} />
                <XAxis dataKey="hour" stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} tickFormatter={(v) => `${v}h`} />
                <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={46} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0B111C',
                    borderColor: '#1E293B',
                    borderRadius: '6px',
                    fontSize: '12px',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="baseline_kwh"
                  name="Baseline (kWh)"
                  stroke="#64748B"
                  fill="#334155"
                  fillOpacity={0.25}
                />
                <Area
                  type="monotone"
                  dataKey="optimized_kwh"
                  name="AERO Optimized (kWh)"
                  stroke="#10B981"
                  fill="#10B981"
                  fillOpacity={0.2}
                />
                <Line
                  type="stepAfter"
                  dataKey="essential_floor_kw"
                  name="Essential Floor (kW)"
                  stroke="#F59E0B"
                  strokeDasharray="3 3"
                  dot={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="p-5 bg-[#0C121D] border border-slate-800/80 rounded-lg space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-100">Energy Usage by Building Type</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Cross-building mean & peak demand comparison across active profiles
              </p>
            </div>
            <button
              onClick={() => onNavigate('research')}
              className="text-xs text-cyan-400 hover:text-cyan-300 font-medium whitespace-nowrap cursor-pointer"
            >
              Research Lab
            </button>
          </div>

          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={usageByBuildingType ?? []} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" vertical={false} />
                <XAxis dataKey="building_type" stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} />
                <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={46} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0B111C',
                    borderColor: '#1E293B',
                    borderRadius: '6px',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="avg_kwh" name="Mean Demand (kWh)" fill="#06B6D4" radius={[4, 4, 0, 0]} />
                <Bar dataKey="peak_kwh" name="Peak Demand (kWh)" fill="#3B82F6" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Bottom Row: Building Profile + Recent Recommendations + AERO Learning Status + Anomaly Timeline */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Current Building Profile & AERO Learning Status */}
        <div className="p-5 bg-[#0C121D] border border-slate-800/80 rounded-lg space-y-5">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Building Profile & Constraints</h2>
            <dl className="mt-3 space-y-2 text-xs">
              <div className="flex justify-between py-1.5 border-b border-slate-800/70">
                <dt className="text-slate-400">Type / Area</dt>
                <dd className="font-mono tabular-nums text-slate-200 capitalize">
                  {building.building_type} · {building.area_sqm.toLocaleString()} m²
                </dd>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-800/70">
                <dt className="text-slate-400">Operating Hours</dt>
                <dd className="font-mono tabular-nums text-slate-200">
                  {String(building.operating_start_hour).padStart(2, '0')}:00 – {String(building.operating_end_hour).padStart(2, '0')}:00 UTC
                </dd>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-800/70">
                <dt className="text-slate-400">Comfort Thermal Band</dt>
                <dd className="font-mono tabular-nums text-slate-200">
                  {building.comfort_min_c}°C – {building.comfort_max_c}°C
                </dd>
              </div>
              <div className="flex justify-between py-1.5">
                <dt className="text-slate-400">Essential Service Floor</dt>
                <dd className="font-mono tabular-nums text-amber-400">{building.essential_load_floor_kw} kW</dd>
              </div>
            </dl>
          </div>

          <div className="pt-4 border-t border-slate-800/80">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-100 inline-flex items-center gap-1.5">
                <Cpu className="w-4 h-4 text-cyan-400" />
                AERO & CDG Learning Status
              </h3>
              <span className="text-xs font-mono text-emerald-400">{kpis.activeModelVersion}</span>
            </div>
            {latestEvent ? (
              <div className="mt-2.5 text-xs space-y-1.5 text-slate-300">
                <div className="flex justify-between">
                  <span className="text-slate-400">Latest Event</span>
                  <span className="font-mono text-cyan-300">{latestEvent.event_type}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Drift Statistic / Threshold</span>
                  <span className="font-mono tabular-nums">
                    {latestEvent.drift_statistic.toFixed(2)} / {latestEvent.threshold.toFixed(2)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Adaptive η(t)</span>
                  <span className="font-mono tabular-nums text-emerald-400">
                    {latestEvent.learning_rate_eta.toFixed(5)}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 pt-1 leading-relaxed">{latestEvent.action_taken}</p>
              </div>
            ) : (
              <p className="text-xs text-slate-400 mt-2">No adaptation events logged yet.</p>
            )}
          </div>
        </div>

        {/* Recent Recommendations */}
        <div className="p-5 bg-[#0C121D] border border-slate-800/80 rounded-lg space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-100 inline-flex items-center gap-2">
              <TrendingDown className="w-4 h-4 text-emerald-400" />
              Recent AERO Recommendations
            </h2>
            <button
              onClick={() => onNavigate('optimizer')}
              className="text-xs text-cyan-400 hover:text-cyan-300 cursor-pointer"
            >
              View all
            </button>
          </div>
          <div className="divide-y divide-slate-800/70">
            {recommendations.slice(0, 3).map((rec) => (
              <div key={rec.id} className="py-3 first:pt-0 last:pb-0 space-y-1">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-sm font-medium text-slate-200">{rec.title}</span>
                  <span className="text-xs font-mono tabular-nums text-emerald-400 shrink-0">
                    -{rec.estimated_savings_pct}%
                  </span>
                </div>
                <p className="text-xs text-slate-400 line-clamp-2">{rec.description}</p>
                <div className="text-[11px] font-mono text-slate-500 flex items-center gap-2">
                  <span>{rec.estimated_savings_kwh} kWh/mo</span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-slate-400">
                    <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                    {rec.service_impact}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Anomaly Timeline */}
        <div className="p-5 bg-[#0C121D] border border-slate-800/80 rounded-lg space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-100 inline-flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-400" />
              Anomaly Timeline
            </h2>
            <button
              onClick={() => onNavigate('waste')}
              className="text-xs text-cyan-400 hover:text-cyan-300 cursor-pointer"
            >
              Inspect
            </button>
          </div>
          {anomalies.length === 0 ? (
            <p className="text-xs text-slate-400">No anomalies flagged in the current observation window.</p>
          ) : (
            <div className="divide-y divide-slate-800/70">
              {anomalies.slice(0, 4).map((a) => (
                <div key={a.id} className="py-3 first:pt-0 last:pb-0 space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono tabular-nums text-slate-300">
                      {a.timestamp.slice(0, 16).replace('T', ' ')}
                    </span>
                    <span
                      className={`font-mono font-medium capitalize ${
                        a.classification === 'justified_event'
                          ? 'text-cyan-400'
                          : a.severity === 'high'
                          ? 'text-rose-400'
                          : 'text-amber-400'
                      }`}
                    >
                      {a.classification.replace('_', ' ')} · {a.severity}
                    </span>
                  </div>
                  <div className="text-xs font-mono tabular-nums text-slate-400">
                    Actual {a.actual_kwh} kWh vs Expected {a.expected_kwh} kWh (Residual{' '}
                    <span className={a.residual_kwh > 0 ? 'text-rose-400' : 'text-cyan-400'}>
                      {a.residual_kwh > 0 ? `+${a.residual_kwh}` : a.residual_kwh}
                    </span>
                    )
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
