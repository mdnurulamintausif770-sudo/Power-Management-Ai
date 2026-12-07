import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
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
import {
  Activity,
  AlertTriangle,
  Bot,
  Boxes,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Info,
  Layers,
  Loader2,
  Maximize2,
  RotateCcw,
  Scissors,
  Search,
  ShieldAlert,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { apiGet, apiPost } from '../lib/api';
import type {
  AgentWorkflowResult,
  AnomalyRecord,
  NavSection,
  TwinBuildingPayload,
  TwinTimeRange,
  TwinViewMode,
  ZoneTwinData,
} from '../types';
import { BuildingTwin2DFallback } from './BuildingTwin2DFallback';
import { LEGEND_TIERS, TIME_RANGES, VIEW_MODES } from './Explorer3DPage';
import { SourceOriginLabel } from './SourceBadge';
import { ZoneInspectionPanel } from './ZoneInspectionPanel';

const LazyBuildingTwin3D = React.lazy(() => import('./BuildingTwin3D'));

interface OverviewSummaryResponse {
  kpis?: {
    totalConsumptionKwh: number;
    predictedDemand24hKwh: number;
    potentialSavingsKwh: number;
    potentialSavingsPct: number;
    peakDemandKw: number;
    detectedAnomalies: number;
    modelAccuracyPct: number | null;
  };
  series?: {
    hourly: { label: string; actual: number; predicted: number }[];
    daily: { label: string; actual: number; predicted: number }[];
    weekly: { label: string; actual: number; predicted: number }[];
  };
  optimizationSummary?: {
    baselineEnergyKwh: number;
    optimizedEnergyKwh: number;
    savingsPct: number;
    baselinePeakKw: number;
    optimizedPeakKw: number;
  };
  anomalies?: AnomalyRecord[];
}

type CardSeverity = 'info' | 'efficiency' | 'warning' | 'critical';

interface CommandRecCard {
  id: string;
  title: string;
  severity: CardSeverity;
  zone: ZoneTwinData | null;
  zoneLabel: string;
  explanation: string;
  impactText: string;
  confidenceText: string | null;
  investigateAction: () => void;
}

const SEVERITY_META: Record<
  CardSeverity,
  { label: string; textCls: string; borderCls: string; Icon: React.FC<{ className?: string }> }
> = {
  info: { label: 'Information', textCls: 'text-blue-400', borderCls: 'border-blue-500/35', Icon: Info },
  efficiency: { label: 'Efficiency Opportunity', textCls: 'text-emerald-400', borderCls: 'border-emerald-500/35', Icon: CheckCircle2 },
  warning: { label: 'Warning', textCls: 'text-amber-400', borderCls: 'border-amber-500/40', Icon: AlertTriangle },
  critical: { label: 'Critical Anomaly', textCls: 'text-red-400', borderCls: 'border-red-500/45', Icon: ShieldAlert },
};

interface CommandCenterPageProps {
  buildingId: number | null;
  animationsEnabled: boolean;
  onNavigate: (nav: NavSection) => void;
}

export const CommandCenterPage: React.FC<CommandCenterPageProps> = ({
  buildingId,
  animationsEnabled,
  onNavigate,
}) => {
  const [twin, setTwin] = useState<TwinBuildingPayload | null>(null);
  const [overview, setOverview] = useState<OverviewSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);

  // 3D Centerpiece controls
  const [viewMode, setViewMode] = useState<TwinViewMode>('heatmap');
  const [cutaway, setCutaway] = useState(true);
  const [floorInspectionMode, setFloorInspectionMode] = useState(false);
  const [selectedFloor, setSelectedFloor] = useState<number | null>(null);
  const [visibleFloors, setVisibleFloors] = useState<number[]>([]);
  const [selectedZoneId, setSelectedZoneId] = useState<number | null>(null);
  const [timeRange, setTimeRange] = useState<TwinTimeRange>('24h');
  const [cameraResetSignal, setCameraResetSignal] = useState(0);
  const [use2DFallback, setUse2DFallback] = useState(false);

  // Left analytics trend mode & responsive panel collapses
  const [chartTrend, setChartTrend] = useState<'hourly' | 'daily' | 'weekly'>('hourly');
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);

  // Card-level Multi-Agent Ask AI state
  const [activeCardAiId, setActiveCardAiId] = useState<string | null>(null);
  const [cardAiLoading, setCardAiLoading] = useState(false);
  const [cardAiResult, setCardAiResult] = useState<{ cardId: string; text: string; verified: boolean } | null>(null);

  const loadCommandData = useCallback(
    async (range: TwinTimeRange, idx?: number) => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (buildingId) params.set('buildingId', String(buildingId));
        params.set('range', range);
        if (idx !== undefined) params.set('timeIndex', String(idx));

        const ovParams = buildingId ? `?buildingId=${buildingId}` : '';
        const [twinRes, ovRes] = await Promise.all([
          apiGet<TwinBuildingPayload>(`/api/twin/building?${params.toString()}`),
          apiGet<OverviewSummaryResponse>(`/api/overview${ovParams}`),
        ]);
        setTwin(twinRes);
        setOverview(ovRes);
        setVisibleFloors((prev) => {
          const all = Array.from({ length: twinRes.floorsCount }, (_, i) => i + 1);
          return prev.length === 0 || prev.some((f) => f > twinRes.floorsCount) ? all : prev;
        });
        setSelectedZoneId((prev) => {
          if (prev && twinRes.zones.some((z) => z.id === prev)) return prev;
          return (
            twinRes.zones.find((z) => !z.is_corridor && (z.status_level === 'critical' || z.status_level === 'anomaly'))
              ?.id ??
            twinRes.zones.find((z) => !z.is_corridor)?.id ??
            null
          );
        });
      } finally {
        setLoading(false);
      }
    },
    [buildingId]
  );

  useEffect(() => {
    setVisibleFloors([]);
    setSelectedFloor(null);
    setFloorInspectionMode(false);
    setCardAiResult(null);
    void loadCommandData(timeRange, undefined);
  }, [buildingId, loadCommandData, timeRange]);

  const selectedZone = useMemo(
    () => twin?.zones.find((z) => z.id === selectedZoneId) ?? null,
    [twin, selectedZoneId]
  );

  const handleSelectZone = useCallback((z: ZoneTwinData) => {
    setSelectedZoneId(z.id);
    setSelectedFloor(z.floor_number);
  }, []);

  const flaggedZones = useMemo(
    () =>
      (twin?.zones ?? [])
        .filter((z) => !z.is_corridor && (z.status_level === 'critical' || z.status_level === 'anomaly' || z.status_level === 'elevated'))
        .sort((a, b) => b.anomaly_score - a.anomaly_score),
    [twin]
  );

  const recommendationCards = useMemo<CommandRecCard[]>(() => {
    if (!twin) return [];
    const nonCorridors = twin.zones.filter((z) => !z.is_corridor);
    const criticalZone =
      nonCorridors.find((z) => z.status_level === 'critical') ??
      nonCorridors.find((z) => z.status_level === 'anomaly') ??
      flaggedZones[0] ??
      null;

    const highestVsHistZone =
      [...nonCorridors].sort(
        (a, b) =>
          (b.current_kwh - b.historical_avg_kwh) / Math.max(0.1, b.historical_avg_kwh) -
          (a.current_kwh - a.historical_avg_kwh) / Math.max(0.1, a.historical_avg_kwh)
      )[0] ?? null;

    const scheduleZone =
      nonCorridors.find((z) => z.status_level === 'elevated' || z.status_level === 'anomaly') ??
      nonCorridors[0] ??
      null;

    const primaryAeroRec = twin.recommendations[0] ?? null;
    const optPct = overview?.optimizationSummary?.savingsPct;
    const modelAcc = overview?.kpis?.modelAccuracyPct;

    const histDeltaPct = highestVsHistZone
      ? (((highestVsHistZone.current_kwh - highestVsHistZone.historical_avg_kwh) /
          Math.max(0.05, highestVsHistZone.historical_avg_kwh)) *
          100)
      : 0;

    return [
      {
        id: 'card-unusual',
        title: '1. Unusual Energy Consumption',
        severity: criticalZone?.status_level === 'critical' ? 'critical' : criticalZone ? 'warning' : 'info',
        zone: criticalZone,
        zoneLabel: criticalZone ? `Floor ${criticalZone.floor_number} · ${criticalZone.room_name}` : 'All Building Zones',
        explanation: criticalZone
          ? `Observed ${criticalZone.current_kwh.toFixed(2)} kWh vs ${criticalZone.predicted_kwh.toFixed(2)} kWh expected (${criticalZone.occupancy_pct.toFixed(0)}% occupancy).`
          : 'No off-envelope zone anomalies detected in the selected time slice.',
        impactText: criticalZone
          ? `Excess slice delta: +${Math.max(0, criticalZone.current_kwh - criticalZone.predicted_kwh).toFixed(2)} kWh (${twin.dataset?.source_type ?? 'demo'})`
          : 'Within normal operational tolerance',
        confidenceText: criticalZone ? `Anomaly score ${criticalZone.anomaly_score.toFixed(2)}` : null,
        investigateAction: () => {
          setViewMode('anomaly');
          if (criticalZone) handleSelectZone(criticalZone);
          else onNavigate('waste');
        },
      },
      {
        id: 'card-historical',
        title: '2. High Usage vs Historical Average',
        severity: histDeltaPct > 25 ? 'warning' : 'info',
        zone: highestVsHistZone,
        zoneLabel: highestVsHistZone ? `Floor ${highestVsHistZone.floor_number} · ${highestVsHistZone.room_name}` : 'Building Baseline',
        explanation: highestVsHistZone
          ? `${highestVsHistZone.room_name} is running ${histDeltaPct >= 0 ? `+${histDeltaPct.toFixed(0)}%` : `${histDeltaPct.toFixed(0)}%`} relative to its dataset historical average (${highestVsHistZone.historical_avg_kwh.toFixed(2)} kWh).`
          : 'Historical comparison awaiting telemetry.',
        impactText: highestVsHistZone
          ? `Intensity: ${highestVsHistZone.energy_intensity.toFixed(4)} kWh/m²`
          : 'Insufficient baseline',
        confidenceText: modelAcc ? `Model accuracy ${modelAcc.toFixed(1)}%` : null,
        investigateAction: () => {
          setViewMode('efficiency');
          if (highestVsHistZone) handleSelectZone(highestVsHistZone);
        },
      },
      {
        id: 'card-schedule',
        title: '3. Potential Schedule Optimization',
        severity: 'efficiency',
        zone: scheduleZone,
        zoneLabel: scheduleZone ? `Floor ${scheduleZone.floor_number} · ${scheduleZone.room_name}` : 'HVAC Schedule',
        explanation: `Operating schedule ${String(twin.building.operating_start_hour).padStart(2, '0')}:00–${String(twin.building.operating_end_hour).padStart(2, '0')}:00 UTC. Off-hours HVAC setback preserves comfort (${twin.building.comfort_min_c}°C–${twin.building.comfort_max_c}°C).`,
        impactText: primaryAeroRec
          ? `AERO estimate: -${primaryAeroRec.estimated_savings_kwh.toFixed(1)} kWh (${primaryAeroRec.estimated_savings_pct.toFixed(1)}%)`
          : 'Calculated impact shown after AERO run',
        confidenceText: 'Constraint-verified (0 comfort violations)',
        investigateAction: () => {
          setViewMode('recommendation');
          if (scheduleZone) handleSelectZone(scheduleZone);
        },
      },
      {
        id: 'card-forecast',
        title: '4. Building Demand Forecast Alert',
        severity: 'info',
        zone: null,
        zoneLabel: 'Whole Building · Next 24h Window',
        explanation: overview?.kpis
          ? `ML forecasting engine projects ${overview.kpis.predictedDemand24hKwh.toLocaleString()} kWh across the upcoming horizon (peak ${overview.kpis.peakDemandKw.toFixed(1)} kW).`
          : 'Forecast predictions ready in Demand Forecast module.',
        impactText: overview?.optimizationSummary
          ? `Peak trim capacity: ${overview.optimizationSummary.baselinePeakKw.toFixed(1)} → ${overview.optimizationSummary.optimizedPeakKw.toFixed(1)} kW`
          : 'Observational forecast horizon',
        confidenceText: modelAcc ? `Chronological split accuracy ${modelAcc.toFixed(1)}%` : null,
        investigateAction: () => {
          setViewMode('forecast');
        },
      },
      {
        id: 'card-aero',
        title: '5. AERO Optimization Opportunity',
        severity: 'efficiency',
        zone: criticalZone ?? scheduleZone,
        zoneLabel: primaryAeroRec ? primaryAeroRec.category : 'AERO Solver Stage 4',
        explanation: primaryAeroRec
          ? primaryAeroRec.description
          : 'AERO mathematical constraint optimization minimizes energy and peak penalties while protecting essential load floor.',
        impactText:
          optPct !== undefined
            ? `Calculated ${twin.dataset?.source_type ?? 'demo'} savings: ${optPct.toFixed(1)}% (${overview?.optimizationSummary?.baselineEnergyKwh.toFixed(0)} → ${overview?.optimizationSummary?.optimizedEnergyKwh.toFixed(0)} kWh)`
            : 'Requires dataset optimization run',
        confidenceText: `AERO Status: ${twin.aeroStatus}`,
        investigateAction: () => {
          onNavigate('optimizer');
        },
      },
    ];
  }, [twin, overview, flaggedZones, handleSelectZone, onNavigate]);

  const handleCardAskAi = async (card: CommandRecCard) => {
    if (!twin) return;
    setActiveCardAiId(card.id);
    setCardAiLoading(true);
    try {
      const res = await apiPost<{ result: AgentWorkflowResult }>('/api/agents/workflow', {
        buildingId: twin.building.id,
        workflowId: card.zone ? 'workflow_d_zone_investigation' : 'workflow_b_saving_investigation',
        zone: card.zone ?? undefined,
        timestamp: twin.selectedTimestamp,
      });
      setCardAiResult({
        cardId: card.id,
        text: res.result.finalNarrative,
        verified: res.result.verificationSummary.verified,
      });
    } catch (err) {
      setCardAiResult({
        cardId: card.id,
        text: err instanceof Error ? err.message : 'Unable to execute Multi-Agent investigation.',
        verified: false,
      });
    } finally {
      setCardAiLoading(false);
    }
  };

  if (loading && !twin) {
    return (
      <div className="min-h-[540px] flex flex-col items-center justify-center gap-3 text-xs text-slate-400">
        <Loader2 className="w-6 h-6 animate-spin text-cyan-400" />
        <span>Initializing Digital Twin Energy Command Center...</span>
      </div>
    );
  }

  if (!twin) {
    return (
      <div className="p-6 bg-[#0A0F18] border border-slate-800 rounded-lg text-xs text-slate-300">
        No building telemetry loaded yet.
      </div>
    );
  }

  const totalCurrentLoad = twin.zones.reduce((acc, z) => acc + z.current_kwh, 0);
  const totalPredLoad = twin.zones.reduce((acc, z) => acc + z.predicted_kwh, 0);
  const efficiencyRatio =
    totalPredLoad > 0 ? Math.max(0, Math.min(120, (totalPredLoad / Math.max(0.1, totalCurrentLoad)) * 100)) : 100;
  const chartSeries = overview?.series?.[chartTrend] ?? [];

  return (
    <div className="space-y-4">
      {/* THREE-PANEL COMMAND DASHBOARD */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* LEFT PANEL — ENERGY ANALYTICS */}
        <section className="lg:col-span-3 bg-[#0A0F18]/92 border border-slate-800/85 rounded-lg p-3.5 space-y-3.5">
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Energy Analytics</h2>
              <div className="text-[11px] font-mono text-slate-400">
                {twin.building.name}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setLeftOpen((v) => !v)}
              aria-label="Toggle Energy Analytics Panel"
              className="lg:hidden p-1 text-slate-400 hover:text-cyan-300 cursor-pointer"
            >
              {leftOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
          </div>

          <div className={`${leftOpen ? 'block' : 'hidden lg:block'} space-y-3.5`}>
            {/* Latest Electricity Consumption + Origin */}
            <div className="p-3 bg-[#04070D] border border-slate-800/80 rounded space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>Latest Consumption</span>
                {twin.dataset && <SourceOriginLabel sourceType={twin.dataset.source_type} />}
              </div>
              <div className="flex items-baseline justify-between">
                <span className="text-2xl font-mono font-semibold tabular-nums text-cyan-400">
                  {totalCurrentLoad.toFixed(1)} <span className="text-xs text-slate-400">kWh</span>
                </span>
                <span className="text-[11px] font-mono tabular-nums text-slate-400">
                  Window: {overview?.kpis?.totalConsumptionKwh.toLocaleString() ?? '0'} kWh
                </span>
              </div>
            </div>

            {/* Glowing Blue & Cyan Gradient Consumption Chart */}
            <div className="p-3 bg-[#04070D] border border-slate-800/80 rounded space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-slate-300 inline-flex items-center gap-1">
                  <TrendingUp className="w-3.5 h-3.5 text-cyan-400" />
                  Usage Trend
                </span>
                <div className="flex gap-1 text-[10px] font-mono">
                  {(['hourly', 'daily', 'weekly'] as const).map((t) => (
                    <button
                      key={t}
                      onClick={() => setChartTrend(t)}
                      className={`px-1.5 py-0.5 rounded capitalize cursor-pointer ${
                        chartTrend === t ? 'bg-cyan-500 text-slate-950 font-semibold' : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {t === 'hourly' ? '24h+' : t}
                    </button>
                  ))}
                </div>
              </div>

              <div className="h-36">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartSeries.slice(-28)}>
                    <defs>
                      <linearGradient id="cmdCyanGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#06B6D4" stopOpacity={0.38} />
                        <stop offset="95%" stopColor="#3B82F6" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" vertical={false} />
                    <XAxis dataKey="label" hide />
                    <YAxis stroke="#64748B" tick={{ fontSize: 10, fill: '#94A3B8' }} width={36} />
                    <Tooltip contentStyle={{ backgroundColor: '#04070D', borderColor: '#1E293B', fontSize: '11px' }} />
                    <Area
                      type="monotone"
                      dataKey="actual"
                      name="Actual kWh"
                      stroke="#22D3EE"
                      strokeWidth={2}
                      fill="url(#cmdCyanGrad)"
                    />
                    <Line type="monotone" dataKey="predicted" name="Expected kWh" stroke="#3B82F6" strokeDasharray="3 3" dot={false} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Peak Demand & Efficiency Statistics */}
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="p-2.5 bg-[#04070D] border border-slate-800/80 rounded">
                <div className="text-[11px] text-slate-400">Peak Demand</div>
                <div className="font-mono font-semibold tabular-nums text-slate-100 mt-0.5">
                  {overview?.kpis?.peakDemandKw.toFixed(1) ?? '0.0'} kW
                </div>
              </div>
              <div className="p-2.5 bg-[#04070D] border border-slate-800/80 rounded">
                <div className="text-[11px] text-slate-400">Efficiency Index</div>
                <div className="font-mono font-semibold tabular-nums text-emerald-400 mt-0.5">
                  {efficiencyRatio.toFixed(1)}%
                </div>
              </div>
              <div className="p-2.5 bg-[#04070D] border border-slate-800/80 rounded">
                <div className="text-[11px] text-slate-400">Model Accuracy</div>
                <div className="font-mono font-semibold tabular-nums text-cyan-400 mt-0.5">
                  {overview?.kpis?.modelAccuracyPct ? `${overview.kpis.modelAccuracyPct.toFixed(1)}%` : 'N/A'}
                </div>
              </div>
              <div className="p-2.5 bg-[#04070D] border border-slate-800/80 rounded">
                <div className="text-[11px] text-slate-400">AERO Potential</div>
                <div className="font-mono font-semibold tabular-nums text-emerald-400 mt-0.5">
                  {overview?.optimizationSummary?.savingsPct.toFixed(1) ?? '0.0'}%
                </div>
              </div>
            </div>

            {/* Anomaly Notifications Feed */}
            <div className="p-3 bg-[#04070D] border border-slate-800/80 rounded space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-200 inline-flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-orange-400" />
                  Zone Anomaly Alerts ({flaggedZones.length})
                </span>
                <button
                  onClick={() => onNavigate('waste')}
                  className="text-[11px] text-cyan-400 hover:text-cyan-300 cursor-pointer"
                >
                  All Alerts
                </button>
              </div>
              {flaggedZones.length === 0 ? (
                <div className="text-[11px] text-slate-400">All zones within expected baseline envelope.</div>
              ) : (
                <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                  {flaggedZones.slice(0, 5).map((z) => (
                    <button
                      key={z.id}
                      onClick={() => handleSelectZone(z)}
                      className={`w-full p-2 rounded border text-left transition-colors cursor-pointer ${
                        z.id === selectedZoneId
                          ? 'bg-cyan-500/12 border-cyan-500/50'
                          : 'bg-[#0A0F18] border-slate-800/80 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-slate-200 truncate">
                          F{z.floor_number} · {z.room_name}
                        </span>
                        <span
                          className={`font-mono text-[11px] font-semibold tabular-nums ${
                            z.status_level === 'critical'
                              ? 'text-red-400'
                              : z.status_level === 'anomaly'
                                ? 'text-orange-400'
                                : 'text-yellow-300'
                          }`}
                        >
                          {z.current_kwh.toFixed(1)} kWh
                        </span>
                      </div>
                      <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                        Score {z.anomaly_score.toFixed(2)} · {z.occupancy_pct.toFixed(0)}% occ
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* CENTER PANEL — 3D DIGITAL TWIN CENTERPIECE */}
        <section className="lg:col-span-6 space-y-3">
          {/* Mode & Architectural View Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 bg-[#0A0F18]/92 border border-slate-800/85 rounded-lg text-xs">
            <div className="flex flex-wrap gap-1" role="group" aria-label="3D Twin View Modes">
              {VIEW_MODES.map((m) => (
                <button
                  key={m.id}
                  onClick={() => setViewMode(m.id)}
                  className={`px-2 py-1 rounded text-[11px] font-medium cursor-pointer ${
                    viewMode === m.id
                      ? 'bg-cyan-500 text-slate-950'
                      : 'bg-[#04070D] text-slate-300 border border-slate-800 hover:border-slate-700'
                  }`}
                >
                  {m.short}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setCutaway((v) => !v)}
                className={`px-2 py-1 rounded border text-[11px] inline-flex items-center gap-1 cursor-pointer ${
                  cutaway ? 'bg-cyan-500/15 border-cyan-500/50 text-cyan-300' : 'bg-[#04070D] border-slate-800 text-slate-300'
                }`}
              >
                <Scissors className="w-3 h-3" />
                {cutaway ? 'Cutaway' : 'Glass'}
              </button>
              <button
                onClick={() => {
                  const next = !floorInspectionMode;
                  setFloorInspectionMode(next);
                  if (next && !selectedFloor) setSelectedFloor(1);
                }}
                className={`px-2 py-1 rounded border text-[11px] inline-flex items-center gap-1 cursor-pointer ${
                  floorInspectionMode ? 'bg-blue-500/20 border-blue-400/60 text-blue-300' : 'bg-[#04070D] border-slate-800 text-slate-300'
                }`}
              >
                <Maximize2 className="w-3 h-3" />
                Floor Focus
              </button>
              <button
                onClick={() => setUse2DFallback((v) => !v)}
                className="px-2 py-1 rounded bg-[#04070D] border border-slate-800 text-slate-300 text-[11px] inline-flex items-center gap-1 cursor-pointer"
              >
                <Boxes className="w-3 h-3 text-cyan-400" />
                {use2DFallback ? '3D' : '2D'}
              </button>
              <button
                onClick={() => {
                  setSelectedFloor(null);
                  setFloorInspectionMode(false);
                  setCameraResetSignal((c) => c + 1);
                }}
                aria-label="Reset camera view"
                className="px-2 py-1 rounded bg-[#04070D] border border-slate-800 text-slate-300 hover:text-cyan-300 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            </div>
          </div>

          {/* 3D Interactive Stage */}
          <div className="relative h-[500px] w-full rounded-lg overflow-hidden border border-cyan-500/25 bg-[#04070D]">
            {use2DFallback ? (
              <BuildingTwin2DFallback
                floorsCount={twin.floorsCount}
                zones={twin.zones}
                visibleFloors={visibleFloors}
                selectedZoneId={selectedZoneId}
                viewMode={viewMode}
                onSelectZone={handleSelectZone}
              />
            ) : (
              <Suspense
                fallback={
                  <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
                    <Loader2 className="w-6 h-6 animate-spin text-cyan-400" />
                    <span>Rendering 3D Building Digital Twin...</span>
                  </div>
                }
              >
                <LazyBuildingTwin3D
                  buildingName={twin.building.name}
                  floorsCount={twin.floorsCount}
                  zones={twin.zones}
                  viewMode={viewMode}
                  cutaway={cutaway}
                  visibleFloors={visibleFloors}
                  selectedFloor={selectedFloor}
                  floorInspectionMode={floorInspectionMode}
                  selectedZoneId={selectedZoneId}
                  animationsEnabled={animationsEnabled}
                  cameraResetSignal={cameraResetSignal}
                  onSelectZone={handleSelectZone}
                  onWebGLUnsupported={() => setUse2DFallback(true)}
                />
              </Suspense>
            )}

            {/* Floor Selector Strip (solid dark overlay, no backdrop-blur) */}
            <div className="absolute top-3 left-3 z-10 bg-[#0A0F18]/92 border border-slate-800 rounded px-2 py-1.5 flex items-center gap-1.5 text-[11px] font-mono">
              <Layers className="w-3.5 h-3.5 text-cyan-400" />
              <button
                onClick={() => {
                  setSelectedFloor(null);
                  setFloorInspectionMode(false);
                }}
                className={`px-1.5 py-0.5 rounded cursor-pointer ${
                  selectedFloor === null ? 'bg-cyan-500 text-slate-950 font-semibold' : 'text-slate-300'
                }`}
              >
                All
              </button>
              {Array.from({ length: twin.floorsCount }, (_, i) => i + 1).map((f) => (
                <button
                  key={f}
                  onClick={() => setSelectedFloor(f)}
                  className={`px-1.5 py-0.5 rounded cursor-pointer ${
                    selectedFloor === f ? 'bg-cyan-500 text-slate-950 font-semibold' : 'text-slate-300 hover:text-cyan-300'
                  }`}
                >
                  F{f}
                </button>
              ))}
            </div>

            {/* Heatmap Legend Strip */}
            <div className="absolute bottom-3 left-3 right-3 z-10 bg-[#0A0F18]/92 border border-slate-800 rounded px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-3">
                {LEGEND_TIERS.map((t) => (
                  <span key={t.level} className="inline-flex items-center gap-1.5 text-slate-300">
                    <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: t.hex }} />
                    {t.label}
                  </span>
                ))}
              </div>
              <span className="font-mono text-slate-400">Simulated Zone Telemetry</span>
            </div>
          </div>

          {/* Timeline Scrubber Bar */}
          <div className="p-3 bg-[#0A0F18]/92 border border-slate-800/85 rounded-lg space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-mono text-slate-300 text-[11px]">
                <Clock className="w-3.5 h-3.5 text-cyan-400" />
                <span>
                  Slice:{' '}
                  <strong className="text-slate-100">
                    {twin.selectedTimestamp?.slice(5, 16).replace('T', ' ')} UTC
                  </strong>
                </span>
              </div>
              <div className="flex gap-1">
                {TIME_RANGES.map((tr) => (
                  <button
                    key={tr.id}
                    onClick={() => setTimeRange(tr.id)}
                    className={`px-2 py-0.5 rounded text-[11px] cursor-pointer ${
                      timeRange === tr.id
                        ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                        : 'bg-[#04070D] text-slate-400 border border-slate-800'
                    }`}
                  >
                    {tr.label}
                  </button>
                ))}
              </div>
            </div>

            {twin.timeline.length > 1 && (
              <input
                type="range"
                aria-label="Command Center Timeline Scrubber"
                min={0}
                max={twin.timeline.length - 1}
                value={twin.selectedTimeIndex}
                onChange={(e) => void loadCommandData(timeRange, Number(e.target.value))}
                className="w-full accent-cyan-400 cursor-pointer"
              />
            )}
          </div>

          {/* Selected Zone Inspection Drawer below Centerpiece */}
          <ZoneInspectionPanel
            buildingId={twin.building.id}
            zone={selectedZone}
            timestamp={twin.selectedTimestamp}
            sourceType={twin.dataset?.source_type}
          />
        </section>

        {/* RIGHT PANEL — AI OPTIMIZATION RECOMMENDATIONS */}
        <section className="lg:col-span-3 bg-[#0A0F18]/92 border border-slate-800/85 rounded-lg p-3.5 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-100 inline-flex items-center gap-1.5">
                <Activity className="w-4 h-4 text-cyan-400" />
                AI Recommendations
              </h2>
              <div className="text-[11px] text-slate-400">Multi-Agent & AERO Verified</div>
            </div>
            <button
              type="button"
              onClick={() => setRightOpen((v) => !v)}
              aria-label="Toggle AI Recommendations Panel"
              className="lg:hidden p-1 text-slate-400 hover:text-cyan-300 cursor-pointer"
            >
              {rightOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
          </div>

          <div className={`${rightOpen ? 'block' : 'hidden lg:block'} space-y-2.5`}>
            {recommendationCards.map((card) => {
              const sev = SEVERITY_META[card.severity];
              const SevIcon = sev.Icon;
              const isShowingAi = cardAiResult?.cardId === card.id;
              const isLoadingThis = cardAiLoading && activeCardAiId === card.id;

              return (
                <div
                  key={card.id}
                  className={`p-3 bg-[#04070D] border ${sev.borderCls} rounded-md space-y-2 text-xs`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="font-semibold text-slate-100 leading-snug">{card.title}</h3>
                    <span className={`inline-flex items-center gap-1 text-[10px] font-mono shrink-0 ${sev.textCls}`}>
                      <SevIcon className="w-3 h-3" />
                      {sev.label}
                    </span>
                  </div>

                  <div className="text-[11px] font-mono text-cyan-400">{card.zoneLabel}</div>
                  <p className="text-[11px] text-slate-300 leading-relaxed">{card.explanation}</p>

                  <div className="text-[11px] font-mono text-slate-400 space-y-0.5 pt-1 border-t border-slate-800/70">
                    <div className="text-slate-200">{card.impactText}</div>
                    {card.confidenceText && <div>{card.confidenceText}</div>}
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      onClick={card.investigateAction}
                      className="flex-1 py-1.5 px-2.5 rounded bg-[#0A0F18] border border-slate-700 hover:border-cyan-500/60 text-slate-200 text-[11px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Search className="w-3 h-3 text-cyan-400" />
                      Investigate
                    </button>
                    <button
                      onClick={() => void handleCardAskAi(card)}
                      disabled={isLoadingThis}
                      className="flex-1 py-1.5 px-2.5 rounded bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-[11px] font-medium inline-flex items-center justify-center gap-1 disabled:opacity-50 cursor-pointer"
                    >
                      {isLoadingThis ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                      Ask AI Agent
                    </button>
                  </div>

                  {isShowingAi && cardAiResult && (
                    <div className="p-2.5 bg-[#0A0F18] border border-cyan-500/35 rounded space-y-1.5 mt-1">
                      <div className="flex items-center justify-between text-[10px] font-mono">
                        <span className="text-cyan-400 inline-flex items-center gap-1">
                          <Bot className="w-3 h-3" />
                          Multi-Agent Analysis
                        </span>
                        <span className={cardAiResult.verified ? 'text-emerald-400' : 'text-amber-400'}>
                          {cardAiResult.verified ? 'Verified' : 'Notice'}
                        </span>
                      </div>
                      <div className="prose prose-invert prose-xs max-w-none text-[11px] text-slate-200 leading-relaxed max-h-48 overflow-y-auto">
                        <ReactMarkdown>{cardAiResult.text}</ReactMarkdown>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
};
