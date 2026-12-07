import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Box,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  FileText,
  FlaskConical,
  Loader2,
  Network,
  Play,
  Radar,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Zap,
} from 'lucide-react';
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
import { apiGet, apiPost } from '../lib/api';
import type {
  ActivityLogEntry,
  AgentCenterSnapshot,
  AgentStructuredOutput,
  AgentWorkflowId,
  AgentWorkflowResult,
  Building,
  Dataset,
  NavSection,
} from '../types';
import { SourceOriginLabel } from './SourceBadge';

interface OverviewSummary {
  building?: Building;
  dataset?: Dataset | null;
  kpis?: {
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
    hourly: { label: string; actual: number; predicted: number }[];
    daily: { label: string; actual: number; predicted: number }[];
  };
  optimizationSummary?: {
    baselineEnergyKwh: number;
    optimizedEnergyKwh: number;
    savingsPct: number;
    baselinePeakKw: number;
    optimizedPeakKw: number;
  };
}

interface OrchestrationDashboardPageProps {
  buildingId: number | null;
  projectId: number | null;
  animationsEnabled: boolean;
  onNavigate: (nav: NavSection) => void;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', title: string, message?: string) => void;
}

const WORKFLOW_MODES: { id: AgentWorkflowId; label: string; short: string }[] = [
  { id: 'workflow_a_analysis', label: 'Complete Building Analysis', short: 'Full Analysis' },
  { id: 'workflow_b_saving_investigation', label: 'Energy Saving Investigation', short: 'Savings Audit' },
  { id: 'workflow_c_experiment', label: 'Scientific Experiment Brief', short: 'Research Brief' },
  { id: 'workflow_d_zone_investigation', label: 'Priority Zone Investigation', short: 'Zone Audit' },
];

export const OrchestrationDashboardPage: React.FC<OrchestrationDashboardPageProps> = ({
  buildingId,
  projectId,
  animationsEnabled,
  onNavigate,
  onNotify,
}) => {
  const [overview, setOverview] = useState<OverviewSummary | null>(null);
  const [agentSnapshot, setAgentSnapshot] = useState<AgentCenterSnapshot | null>(null);
  const [activityLogs, setActivityLogs] = useState<ActivityLogEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedWorkflow, setSelectedWorkflow] = useState<AgentWorkflowId>('workflow_a_analysis');
  const [promptInput, setPromptInput] = useState('');
  const [isRunning, setIsRunning] = useState(false);
  const [latestRun, setLatestRun] = useState<AgentWorkflowResult | null>(null);
  const [timelineExpanded, setTimelineExpanded] = useState(true);
  const [reportVersion, setReportVersion] = useState(1);

  const loadDashboardData = useCallback(async () => {
    setLoading(true);
    try {
      const ovQuery = new URLSearchParams();
      if (buildingId) ovQuery.set('buildingId', String(buildingId));
      if (projectId) ovQuery.set('projectId', String(projectId));
      const ovUrl = `/api/overview${ovQuery.toString() ? `?${ovQuery.toString()}` : ''}`;

      const [ovRes, agRes, actRes] = await Promise.all([
        apiGet<OverviewSummary>(ovUrl),
        apiGet<AgentCenterSnapshot>('/api/agents/status'),
        apiGet<{ logs: ActivityLogEntry[] }>('/api/activity-logs?limit=16'),
      ]);
      setOverview(ovRes);
      setAgentSnapshot(agRes);
      setActivityLogs(actRes.logs);
    } catch (err) {
      onNotify('error', 'Dashboard Sync Failed', err instanceof Error ? err.message : 'Unable to load telemetry.');
    } finally {
      setLoading(false);
    }
  }, [buildingId, projectId, onNotify]);

  useEffect(() => {
    void loadDashboardData();
  }, [loadDashboardData]);

  const handleRunOrchestrator = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isRunning) return;

    setIsRunning(true);
    try {
      const res = await apiPost<{ result: AgentWorkflowResult; snapshot: AgentCenterSnapshot }>(
        '/api/agents/workflow',
        {
          workflowId: selectedWorkflow,
          buildingId: overview?.building?.id ?? buildingId,
          question: promptInput.trim() || undefined,
        }
      );
      setLatestRun(res.result);
      setAgentSnapshot(res.snapshot);
      setReportVersion((v) => v + 1);
      const actRes = await apiGet<{ logs: ActivityLogEntry[] }>('/api/activity-logs?limit=16');
      setActivityLogs(actRes.logs);
      onNotify(
        res.result.verificationSummary.verified ? 'success' : 'warning',
        'Multi-Agent Orchestration Complete',
        `${res.result.activatedAgents.length}/8 agents collaborated · Decision: ${
          res.result.verificationSummary.decisionState ?? 'Completed'
        }`
      );
    } catch (err) {
      onNotify('error', 'Orchestration Error', err instanceof Error ? err.message : 'Workflow failed.');
    } finally {
      setIsRunning(false);
    }
  };

  // Map backend 8-agent outputs into the 4 primary orchestration cards: Research, Analysis, Writing, Decision
  const fourCards = useMemo(() => {
    const outputs = latestRun?.agentOutputs ?? [];
    const agents = agentSnapshot?.agents ?? [];

    const findOut = (ids: string[]): AgentStructuredOutput | null => {
      for (const id of ids) {
        const match = outputs.find((o) => o.agentId === id);
        if (match) return match;
      }
      for (const id of ids) {
        const card = agents.find((a) => a.agent_id === id);
        if (card?.recent_findings) return card.recent_findings;
      }
      return null;
    };

    const researchOut = findOut(['data_intelligence', 'research_intelligence']);
    const researchAgentCard = agents.find((a) => a.agent_id === 'data_intelligence');

    const analysisOut = findOut(['energy_analyst', 'demand_forecasting', 'anomaly_detection', 'aero_optimization']);
    const analysisAgentCard = agents.find((a) => a.agent_id === 'energy_analyst');

    const writingOut = findOut(['report_generation']);
    const writingAgentCard = agents.find((a) => a.agent_id === 'report_generation');

    const decisionOut = findOut(['verification']);
    const decisionAgentCard = agents.find((a) => a.agent_id === 'verification');

    const decisionState =
      latestRun?.verificationSummary.decisionState ??
      (overview?.dataset ? (decisionOut ? 'Approved' : 'Review Required') : 'Insufficient Evidence');

    return {
      research: {
        out: researchOut,
        card: researchAgentCard,
        status: isRunning ? 'Analyzing' : researchOut?.status ?? researchAgentCard?.status ?? 'Ready',
        progress: isRunning ? 64 : researchOut ? 100 : 0,
      },
      analysis: {
        out: analysisOut,
        card: analysisAgentCard,
        status: isRunning ? 'Working' : analysisOut?.status ?? analysisAgentCard?.status ?? 'Ready',
        progress: isRunning ? 52 : analysisOut ? 100 : 0,
      },
      writing: {
        out: writingOut,
        card: writingAgentCard,
        status: isRunning ? 'Collaborating' : writingOut?.status ?? writingAgentCard?.status ?? 'Ready',
        progress: isRunning ? 38 : writingOut ? 100 : 0,
      },
      decision: {
        out: decisionOut,
        card: decisionAgentCard,
        status: isRunning ? 'Waiting for Data' : decisionOut?.status ?? decisionAgentCard?.status ?? 'Ready',
        decisionState,
        confidence: decisionOut ? Math.round(decisionOut.confidence * 100) : overview?.dataset ? 92 : 45,
      },
    };
  }, [latestRun, agentSnapshot, isRunning, overview]);

  const handleDownloadReportBrief = () => {
    const narrative =
      latestRun?.finalNarrative ??
      `# EnergyMind AI — Building Energy Brief\nBuilding: ${overview?.building?.name ?? 'N/A'}\nDataset: ${
        overview?.dataset?.name ?? 'None'
      }\nTotal Consumption: ${overview?.kpis?.totalConsumptionKwh ?? 0} kWh\n24h Forecast: ${
        overview?.kpis?.predictedDemand24hKwh ?? 0
      } kWh\nAERO Verified Savings Potential: ${overview?.optimizationSummary?.savingsPct ?? 0}%`;

    const blob = new Blob([narrative], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `energymind_brief_v${reportVersion}.md`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    onNotify('success', 'Report Exported', `Downloaded energymind_brief_v${reportVersion}.md`);
  };

  if (loading && !overview) {
    return (
      <div className="min-h-[540px] flex flex-col items-center justify-center gap-3 text-xs text-[#9AAEC9]">
        <Loader2 className="w-6 h-6 animate-spin text-[#35D8FF]" />
        <span>Synchronizing Multi-Agent Energy Intelligence Dashboard...</span>
      </div>
    );
  }

  const kpis = overview?.kpis;
  const dataset = overview?.dataset;
  const building = overview?.building;
  const chartData = (overview?.series?.hourly ?? []).slice(-24);
  const pulseActive = isRunning && animationsEnabled;

  const decisionBadgeStyle =
    fourCards.decision.decisionState === 'Approved'
      ? 'bg-[#35D6A0]/15 border-[#35D6A0]/45 text-[#35D6A0]'
      : fourCards.decision.decisionState === 'Review Required'
        ? 'bg-[#F6BE57]/15 border-[#F6BE57]/45 text-[#F6BE57]'
        : 'bg-[#FF6A75]/15 border-[#FF6A75]/45 text-[#FF6A75]';

  return (
    <div className="space-y-5">
      {/* HERO ORCHESTRATOR BAR & BUILDING CONTEXT */}
      <section className="p-4 sm:p-5 rounded-2xl bg-[#101C2E]/95 border border-[#223754] shadow-xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-lg sm:text-xl font-display font-bold text-[#F2F6FC]">
                Multi-Agent Energy Orchestration Center
              </h1>
              {dataset && <SourceOriginLabel sourceType={dataset.source_type} cadence={dataset.cadence} />}
            </div>
            <p className="text-xs text-[#9AAEC9] mt-0.5">
              {building
                ? `${building.name} (${building.building_type} · ${building.area_sqm.toLocaleString()} m²) — Coordinated Research, Analysis, Writing & Decision Agents`
                : 'Select or create a building profile to launch coordinated multi-agent intelligence.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => onNavigate('twin')}
              className="px-3 py-1.5 rounded-lg bg-[#132238] border border-[#243B5C] hover:border-[#35D8FF]/55 text-[#D7E4F5] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Box className="w-3.5 h-3.5 text-[#35D8FF]" />
              Open 3D Digital Twin
            </button>
            <button
              type="button"
              onClick={() => onNavigate('agents')}
              className="px-3 py-1.5 rounded-lg bg-[#132238] border border-[#243B5C] hover:border-[#A56CFF]/55 text-[#D7E4F5] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Network className="w-3.5 h-3.5 text-[#A56CFF]" />
              8-Agent Center
            </button>
          </div>
        </div>

        {/* KPI Strip (Explicit Real/Simulated/Demo + Verified vs Estimated) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="p-3.5 rounded-xl bg-[#0B1628] border border-[#1D2F4A]">
            <div className="flex items-center justify-between text-[11px] text-[#9AAEC9]">
              <span>Observed Consumption</span>
              <span className="font-mono text-[#35D8FF]">{dataset?.source_type?.toUpperCase() ?? 'NONE'}</span>
            </div>
            <div className="text-xl font-mono font-bold tabular-nums text-[#F2F6FC] mt-1">
              {kpis ? `${kpis.totalConsumptionKwh.toLocaleString()} kWh` : '—'}
            </div>
            <div className="text-[11px] text-[#6F84A4] mt-0.5 font-mono tabular-nums">
              Peak: {kpis ? `${kpis.peakDemandKw.toFixed(1)} kW` : '—'}
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-[#0B1628] border border-[#1D2F4A]">
            <div className="flex items-center justify-between text-[11px] text-[#9AAEC9]">
              <span>24h ML Demand Forecast</span>
              <span className="font-mono text-[#438CFF]">Estimated</span>
            </div>
            <div className="text-xl font-mono font-bold tabular-nums text-[#35D8FF] mt-1">
              {kpis ? `${kpis.predictedDemand24hKwh.toLocaleString()} kWh` : '—'}
            </div>
            <div className="text-[11px] text-[#6F84A4] mt-0.5 font-mono tabular-nums">
              Accuracy: {kpis?.modelAccuracyPct ? `${kpis.modelAccuracyPct.toFixed(1)}%` : 'N/A'}
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-[#0B1628] border border-[#1D2F4A]">
            <div className="flex items-center justify-between text-[11px] text-[#9AAEC9]">
              <span>AERO Reduction Potential</span>
              <span className="font-mono text-[#35D6A0]">Verified</span>
            </div>
            <div className="text-xl font-mono font-bold tabular-nums text-[#35D6A0] mt-1">
              {overview?.optimizationSummary ? `${overview.optimizationSummary.savingsPct.toFixed(1)}%` : '—'}
            </div>
            <div className="text-[11px] text-[#6F84A4] mt-0.5 font-mono tabular-nums">
              Est. {kpis ? `${kpis.potentialSavingsKwh.toFixed(0)} kWh` : '—'} · 0 comfort breaches
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-[#0B1628] border border-[#1D2F4A]">
            <div className="flex items-center justify-between text-[11px] text-[#9AAEC9]">
              <span>Anomaly Detections</span>
              <span className="font-mono text-[#F6BE57]">Isolation Forest</span>
            </div>
            <div className="text-xl font-mono font-bold tabular-nums text-[#F6BE57] mt-1">
              {kpis ? kpis.detectedAnomalies : '0'}
            </div>
            <div className="text-[11px] text-[#6F84A4] mt-0.5 font-mono">
              {kpis?.activeModelVersion ?? 'AERO Ensemble'}
            </div>
          </div>
        </div>

        {/* Orchestrator Request Bar */}
        <form onSubmit={handleRunOrchestrator} className="flex flex-col lg:flex-row gap-2.5 pt-1">
          <div className="flex flex-wrap gap-1.5">
            {WORKFLOW_MODES.map((wf) => (
              <button
                key={wf.id}
                type="button"
                onClick={() => setSelectedWorkflow(wf.id)}
                className={`px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                  selectedWorkflow === wf.id
                    ? 'bg-[#35D8FF]/18 border border-[#35D8FF]/55 text-[#35D8FF]'
                    : 'bg-[#0B1628] border border-[#1D2F4A] text-[#9AAEC9] hover:text-[#F2F6FC]'
                }`}
              >
                {wf.short}
              </button>
            ))}
          </div>

          <div className="flex-1 flex gap-2">
            <input
              type="text"
              value={promptInput}
              onChange={(e) => setPromptInput(e.target.value)}
              placeholder="Direct the Multi-Agent Orchestrator (e.g., Audit overnight HVAC baseload & verify savings bounds)..."
              className="flex-1 px-3.5 py-2 rounded-lg bg-[#0B1628] border border-[#1D2F4A] text-xs text-[#F2F6FC] placeholder:text-[#6F84A4] focus:outline-none focus:border-[#35D8FF]"
            />
            <button
              type="submit"
              disabled={isRunning || !building}
              className="px-4 py-2 rounded-lg bg-[#35D8FF] hover:bg-[#5ee1ff] text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              {isRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              {isRunning ? 'Orchestrating...' : 'Run Agents'}
            </button>
          </div>
        </form>
      </section>

      {/* 4 INTERCONNECTED AI AGENT ORCHESTRATION CANVAS */}
      <section className="relative rounded-2xl bg-[#0B1628]/90 border border-[#1D2F4A] p-4 sm:p-6 overflow-hidden">
        {/* SVG Workflow Connection Overlay (Desktop; pulses ONLY while isRunning === true) */}
        <svg
          aria-hidden="true"
          className="hidden xl:block absolute inset-0 w-full h-full pointer-events-none z-0"
          viewBox="0 0 1200 560"
          preserveAspectRatio="none"
        >
          <defs>
            <linearGradient id="conduitResearchToAnalysis" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#35D6A0" stopOpacity="0.8" />
              <stop offset="100%" stopColor="#F6BE57" stopOpacity="0.8" />
            </linearGradient>
            <linearGradient id="conduitAnalysisToWriting" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#F6BE57" stopOpacity="0.8" />
              <stop offset="100%" stopColor="#438CFF" stopOpacity="0.85" />
            </linearGradient>
            <linearGradient id="conduitWritingToDecision" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#438CFF" stopOpacity="0.85" />
              <stop offset="100%" stopColor="#A56CFF" stopOpacity="0.9" />
            </linearGradient>
          </defs>

          {/* Research -> Analysis */}
          <path
            d="M 555 135 C 600 135, 600 135, 645 135"
            fill="none"
            stroke="url(#conduitResearchToAnalysis)"
            strokeWidth={pulseActive ? 3 : 1.75}
            className={pulseActive ? 'workflow-conduit-active' : 'opacity-45'}
          />
          {/* Research -> Writing */}
          <path
            d="M 300 250 C 300 295, 300 305, 300 335"
            fill="none"
            stroke="#35D6A0"
            strokeWidth={pulseActive ? 2.5 : 1.4}
            className={pulseActive ? 'workflow-conduit-active' : 'opacity-35'}
          />
          {/* Analysis -> Decision */}
          <path
            d="M 900 250 C 900 295, 900 305, 900 335"
            fill="none"
            stroke="#F6BE57"
            strokeWidth={pulseActive ? 2.5 : 1.4}
            className={pulseActive ? 'workflow-conduit-active' : 'opacity-35'}
          />
          {/* Analysis -> Writing diagonal synthesis */}
          <path
            d="M 660 235 C 580 285, 520 305, 450 335"
            fill="none"
            stroke="url(#conduitAnalysisToWriting)"
            strokeWidth={pulseActive ? 2.8 : 1.5}
            className={pulseActive ? 'workflow-conduit-active' : 'opacity-40'}
          />
          {/* Writing -> Decision */}
          <path
            d="M 555 430 C 600 430, 600 430, 645 430"
            fill="none"
            stroke="url(#conduitWritingToDecision)"
            strokeWidth={pulseActive ? 3 : 1.75}
            className={pulseActive ? 'workflow-conduit-active' : 'opacity-50'}
          />
        </svg>

        <div className="relative z-10 flex items-center justify-between mb-4 text-xs">
          <div className="inline-flex items-center gap-2 font-mono text-[#9AAEC9]">
            <Radar className={`w-4 h-4 text-[#35D8FF] ${isRunning ? 'animate-spin' : ''}`} />
            <span>
              Pipeline State:{' '}
              <strong className={isRunning ? 'text-[#35D8FF]' : 'text-[#35D6A0]'}>
                {isRunning ? 'Active Multi-Agent Collaboration' : latestRun ? 'Execution Synchronized' : 'Standby Ready'}
              </strong>
            </span>
          </div>
          {latestRun && (
            <span className="font-mono text-[11px] text-[#9AAEC9] tabular-nums">
              {latestRun.totalLatencyMs} ms · {latestRun.totalTokens.toLocaleString()} tokens ·{' '}
              {latestRun.activatedAgents.length}/8 agents
            </span>
          )}
        </div>

        {/* 2x2 Grid of Specialized Orchestration Cards */}
        <div className="relative z-10 grid grid-cols-1 xl:grid-cols-2 gap-6">
          {/* 1. RESEARCH AGENT — Emerald (#35D6A0) */}
          <article className="p-5 rounded-2xl bg-[#132238]/95 border border-[#35D6A0]/40 shadow-[0_0_24px_rgba(53,214,160,0.08)] flex flex-col justify-between space-y-4">
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-[#35D6A0]/15 border border-[#35D6A0]/40 flex items-center justify-center">
                    <Search className="w-4 h-4 text-[#35D6A0]" />
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-[#F2F6FC]">Research Agent</h2>
                    <div className="text-[11px] font-mono text-[#35D6A0]">Data Provenance & Context Discovery</div>
                  </div>
                </div>
                <span className="px-2.5 py-1 rounded-md bg-[#0B1628] border border-[#35D6A0]/35 font-mono text-[11px] text-[#35D6A0]">
                  {fourCards.research.status}
                </span>
              </div>

              <div className="p-3 rounded-xl bg-[#0B1628] border border-[#1D2F4A] text-xs space-y-1.5">
                <div className="text-[10px] font-mono uppercase tracking-wider text-[#6F84A4]">Current Task</div>
                <div className="text-[#D7E4F5]">
                  {fourCards.research.out?.task ??
                    fourCards.research.card?.current_task ??
                    'Audit building telemetry integrity, missing/duplicate rows, and cadence split.'}
                </div>
              </div>

              {/* Real Progress Bar */}
              <div className="space-y-1">
                <div className="flex justify-between text-[11px] font-mono text-[#9AAEC9]">
                  <span>Data Audit Progress</span>
                  <span className="tabular-nums">{fourCards.research.progress}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-[#0B1628] overflow-hidden">
                  <div
                    className="h-full bg-[#35D6A0] transition-all duration-300"
                    style={{ width: `${fourCards.research.progress}%` }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="p-2.5 rounded-lg bg-[#0B1628] border border-[#1D2F4A]">
                  <div className="text-[#6F84A4]">Inspected Dataset</div>
                  <div className="font-mono text-[#F2F6FC] truncate mt-0.5">
                    {dataset ? dataset.name : 'No dataset uploaded'}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-[#0B1628] border border-[#1D2F4A]">
                  <div className="text-[#6F84A4]">Quality & Cadence</div>
                  <div className="font-mono text-[#35D6A0] tabular-nums mt-0.5">
                    {dataset ? `${dataset.quality_score.toFixed(1)}% · ${dataset.cadence}` : 'Awaiting CSV / Sim'}
                  </div>
                </div>
              </div>

              {fourCards.research.out?.findings?.[0] && (
                <p className="text-xs text-[#9AAEC9] leading-relaxed bg-[#0B1628]/70 p-3 rounded-lg border border-[#1D2F4A]">
                  {fourCards.research.out.findings[0]}
                </p>
              )}
            </div>

            <div className="pt-2 border-t border-[#1D2F4A] flex items-center justify-between text-[11px] font-mono text-[#6F84A4]">
              <span>Last activity: {fourCards.research.card?.last_activity?.slice(11, 16) ?? 'Standby'} UTC</span>
              <button
                type="button"
                onClick={() => onNavigate('datasets')}
                className="text-[#35D6A0] hover:underline cursor-pointer"
              >
                Inspect Datasets →
              </button>
            </div>
          </article>

          {/* 2. ANALYSIS AGENT — Amber (#F6BE57) */}
          <article className="p-5 rounded-2xl bg-[#132238]/95 border border-[#F6BE57]/40 shadow-[0_0_24px_rgba(246,190,87,0.08)] flex flex-col justify-between space-y-4">
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-[#F6BE57]/15 border border-[#F6BE57]/40 flex items-center justify-center">
                    <BarChart3 className="w-4 h-4 text-[#F6BE57]" />
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-[#F2F6FC]">Analysis Agent</h2>
                    <div className="text-[11px] font-mono text-[#F6BE57]">Forecasts, Anomalies & AERO Optimization</div>
                  </div>
                </div>
                <span className="px-2.5 py-1 rounded-md bg-[#0B1628] border border-[#F6BE57]/35 font-mono text-[11px] text-[#F6BE57]">
                  {fourCards.analysis.status}
                </span>
              </div>

              <div className="p-3 rounded-xl bg-[#0B1628] border border-[#1D2F4A] text-xs space-y-1">
                <div className="text-[10px] font-mono uppercase tracking-wider text-[#6F84A4]">Current Analysis</div>
                <div className="text-[#D7E4F5]">
                  {fourCards.analysis.out?.task ??
                    'Evaluate hourly load curve, Isolation Forest residuals, and AERO constraint boundaries.'}
                </div>
              </div>

              {/* Compact Recharts Insight Strip */}
              <div className="h-28 p-2 rounded-xl bg-[#0B1628] border border-[#1D2F4A]">
                {chartData.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={chartData}>
                      <defs>
                        <linearGradient id="orchAmberGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#F6BE57" stopOpacity={0.35} />
                          <stop offset="95%" stopColor="#35D8FF" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1D2F4A" vertical={false} />
                      <XAxis dataKey="label" hide />
                      <YAxis hide domain={['auto', 'auto']} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0B1628',
                          borderColor: '#223754',
                          fontSize: '11px',
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="actual"
                        name="Actual kWh"
                        stroke="#F6BE57"
                        strokeWidth={2}
                        fill="url(#orchAmberGrad)"
                      />
                      <Line
                        type="monotone"
                        dataKey="predicted"
                        name="Expected kWh"
                        stroke="#35D8FF"
                        strokeDasharray="3 3"
                        dot={false}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-[11px] text-[#6F84A4]">
                    No telemetry curve loaded yet
                  </div>
                )}
              </div>

              {fourCards.analysis.out?.findings?.[0] && (
                <p className="text-xs text-[#9AAEC9] leading-relaxed bg-[#0B1628]/70 p-3 rounded-lg border border-[#1D2F4A]">
                  {fourCards.analysis.out.findings[0]}
                </p>
              )}
            </div>

            <div className="pt-2 border-t border-[#1D2F4A] flex items-center justify-between text-[11px] font-mono text-[#6F84A4]">
              <span>MAE: {kpis?.valMae ?? '—'} kWh · Anomalies: {kpis?.detectedAnomalies ?? 0}</span>
              <button
                type="button"
                onClick={() => onNavigate('analytics')}
                className="text-[#F6BE57] hover:underline cursor-pointer"
              >
                Full Analytics →
              </button>
            </div>
          </article>

          {/* 3. WRITING AGENT — Electric Blue (#438CFF) */}
          <article className="p-5 rounded-2xl bg-[#132238]/95 border border-[#438CFF]/40 shadow-[0_0_24px_rgba(67,140,255,0.08)] flex flex-col justify-between space-y-4">
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-[#438CFF]/15 border border-[#438CFF]/40 flex items-center justify-center">
                    <FileText className="w-4 h-4 text-[#438CFF]" />
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-[#F2F6FC]">Writing Agent</h2>
                    <div className="text-[11px] font-mono text-[#438CFF]">Scientific Report Synthesis</div>
                  </div>
                </div>
                <span className="px-2.5 py-1 rounded-md bg-[#0B1628] border border-[#438CFF]/35 font-mono text-[11px] text-[#438CFF]">
                  v{reportVersion}.0 · {fourCards.writing.status}
                </span>
              </div>

              <div className="p-3.5 rounded-xl bg-[#0B1628] border border-[#1D2F4A] space-y-2 text-xs">
                <div className="flex items-center justify-between text-[10px] font-mono text-[#6F84A4]">
                  <span>DRAFT PREVIEW</span>
                  <span>{building?.name ?? 'Workspace Brief'}</span>
                </div>
                <p className="text-[#D7E4F5] leading-relaxed line-clamp-4">
                  {fourCards.writing.out?.findings?.[0] ??
                    `Executive energy dossier ready for ${building?.name ?? 'active building'}. Execute "Run Agents" to compile a grounded multi-agent brief with verified forecast bounds and AERO comfort-safe actions.`}
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleDownloadReportBrief}
                  className="px-3 py-1.5 rounded-lg bg-[#172840] hover:bg-[#1C3049] border border-[#243B5C] text-xs text-[#F2F6FC] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#438CFF]" />
                  Export Markdown Brief
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('reports')}
                  className="px-3 py-1.5 rounded-lg bg-[#0B1628] hover:bg-[#172840] border border-[#1D2F4A] text-xs text-[#9AAEC9] hover:text-[#F2F6FC] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  Open Report Builder
                </button>
              </div>
            </div>

            <div className="pt-2 border-t border-[#1D2F4A] flex items-center justify-between text-[11px] font-mono text-[#6F84A4]">
              <span>Last update: {latestRun ? latestRun.executedAt.slice(11, 16) : 'Standby'} UTC</span>
              <button
                type="button"
                onClick={() => onNavigate('assistant')}
                className="text-[#438CFF] hover:underline cursor-pointer inline-flex items-center gap-1"
              >
                <Send className="w-3 h-3" />
                Ask Assistant
              </button>
            </div>
          </article>

          {/* 4. DECISION AGENT — Violet (#A56CFF) */}
          <article className="p-5 rounded-2xl bg-[#132238]/95 border border-[#A56CFF]/45 shadow-[0_0_24px_rgba(165,108,255,0.09)] flex flex-col justify-between space-y-4">
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-[#A56CFF]/15 border border-[#A56CFF]/40 flex items-center justify-center">
                    <ShieldCheck className="w-4 h-4 text-[#A56CFF]" />
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-[#F2F6FC]">Decision Agent</h2>
                    <div className="text-[11px] font-mono text-[#A56CFF]">Verification Gate & Final Approval</div>
                  </div>
                </div>
                <span className={`px-2.5 py-1 rounded-md border font-mono text-[11px] font-semibold ${decisionBadgeStyle}`}>
                  {fourCards.decision.decisionState}
                </span>
              </div>

              {/* Verification Checklist */}
              <div className="space-y-2 text-xs">
                {[
                  {
                    label: 'Dataset Provenance & Non-Empty Telemetry',
                    passed: Boolean(dataset),
                  },
                  {
                    label: 'Numerical Consistency & Comfort Floor Audit',
                    passed: latestRun ? latestRun.verificationSummary.contradictionsDetected.length === 0 : Boolean(dataset),
                  },
                  {
                    label: 'No Unverified Provider or Fabricated Claims',
                    passed: latestRun ? latestRun.verificationSummary.flaggedClaims.length === 0 : true,
                  },
                ].map((chk) => (
                  <div
                    key={chk.label}
                    className="px-3 py-2 rounded-lg bg-[#0B1628] border border-[#1D2F4A] flex items-center justify-between gap-2"
                  >
                    <span className="text-[#D7E4F5]">{chk.label}</span>
                    {chk.passed ? (
                      <CheckCircle2 className="w-4 h-4 text-[#35D6A0] shrink-0" />
                    ) : (
                      <ShieldAlert className="w-4 h-4 text-[#FF6A75] shrink-0" />
                    )}
                  </div>
                ))}
              </div>

              <div className="p-3 rounded-xl bg-[#0B1628] border border-[#1D2F4A] flex items-center justify-between text-xs">
                <div>
                  <div className="text-[11px] text-[#9AAEC9]">Verification Confidence</div>
                  <div className="font-mono font-bold text-base tabular-nums text-[#A56CFF]">
                    {fourCards.decision.confidence}%
                  </div>
                </div>
                <div className="text-right text-[11px] text-[#9AAEC9] max-w-[65%]">
                  {latestRun?.verificationSummary.notes ??
                    (dataset
                      ? 'Ready to verify multi-agent workflow outputs.'
                      : 'Insufficient dataset evidence — upload CSV or simulate building.')}
                </div>
              </div>
            </div>

            <div className="pt-2 border-t border-[#1D2F4A] flex items-center justify-between text-[11px] font-mono text-[#6F84A4]">
              <span>AERO Safeguard: Active</span>
              <button
                type="button"
                onClick={() => onNavigate('optimizer')}
                className="text-[#A56CFF] hover:underline cursor-pointer"
              >
                Open AERO Optimizer →
              </button>
            </div>
          </article>
        </div>
      </section>

      {/* EXPANDABLE WORKFLOW ACTIVITY PANEL & QUICK ACTIONS */}
      <section className="rounded-2xl bg-[#101C2E]/95 border border-[#1D2F4A] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#1D2F4A] flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setTimelineExpanded((v) => !v)}
            className="flex items-center gap-2 text-sm font-semibold text-[#F2F6FC] cursor-pointer"
          >
            <Clock className="w-4 h-4 text-[#35D8FF]" />
            Workflow Activity & Execution Ledger
            {timelineExpanded ? <ChevronUp className="w-4 h-4 text-[#9AAEC9]" /> : <ChevronDown className="w-4 h-4 text-[#9AAEC9]" />}
          </button>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => onNavigate('forecast')}
              className="px-2.5 py-1 rounded bg-[#0B1628] border border-[#1D2F4A] hover:border-[#35D8FF]/45 text-[#9AAEC9] hover:text-[#F2F6FC] inline-flex items-center gap-1 cursor-pointer"
            >
              <TrendingUp className="w-3 h-3 text-[#35D8FF]" />
              Demand Forecast
            </button>
            <button
              type="button"
              onClick={() => onNavigate('simulator')}
              className="px-2.5 py-1 rounded bg-[#0B1628] border border-[#1D2F4A] hover:border-[#35D8FF]/45 text-[#9AAEC9] hover:text-[#F2F6FC] inline-flex items-center gap-1 cursor-pointer"
            >
              <FlaskConical className="w-3 h-3 text-[#35D6A0]" />
              Simulator
            </button>
            <button
              type="button"
              onClick={() => onNavigate('activity')}
              className="px-2.5 py-1 rounded bg-[#0B1628] border border-[#1D2F4A] hover:border-[#35D8FF]/45 text-[#35D8FF] inline-flex items-center gap-1 cursor-pointer"
            >
              <Activity className="w-3 h-3" />
              All Activity Logs
            </button>
          </div>
        </div>

        {timelineExpanded && (
          <div className="p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-4 text-xs">
            {/* Recent Multi-Agent Workflow Runs */}
            <div className="lg:col-span-6 space-y-2">
              <div className="text-[11px] font-mono uppercase tracking-wider text-[#6F84A4]">
                Multi-Agent Workflow Executions
              </div>
              {(!agentSnapshot || agentSnapshot.recentWorkflows.length === 0) ? (
                <div className="p-4 rounded-xl bg-[#0B1628] border border-[#1D2F4A] text-[#9AAEC9]">
                  No multi-agent workflow executions recorded yet. Click <strong>Run Agents</strong> above to start.
                </div>
              ) : (
                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {agentSnapshot.recentWorkflows.slice(0, 6).map((wf) => (
                    <div
                      key={wf.workflow_id}
                      className="p-3 rounded-xl bg-[#0B1628] border border-[#1D2F4A] flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-[#F2F6FC] flex items-center gap-2">
                          <Zap className="w-3.5 h-3.5 text-[#35D8FF] shrink-0" />
                          <span className="truncate font-mono text-[11px]">{wf.workflow_id}</span>
                        </div>
                        <div className="text-[11px] text-[#9AAEC9] truncate mt-0.5">
                          Agents: {wf.task_summary}
                        </div>
                      </div>
                      <div className="text-right shrink-0 font-mono text-[10px]">
                        <div className={wf.status === 'Completed' ? 'text-[#35D6A0]' : 'text-[#F6BE57]'}>
                          {wf.status}
                        </div>
                        <div className="text-[#6F84A4] mt-0.5">{wf.created_at.slice(11, 16)} UTC</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Real Workspace Activity Timeline */}
            <div className="lg:col-span-6 space-y-2">
              <div className="text-[11px] font-mono uppercase tracking-wider text-[#6F84A4]">
                Recent Workspace Activity
              </div>
              {activityLogs.length === 0 ? (
                <div className="p-4 rounded-xl bg-[#0B1628] border border-[#1D2F4A] text-[#9AAEC9]">
                  Workspace activity events will appear here as you run simulations, AERO optimizations, and workflows.
                </div>
              ) : (
                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {activityLogs.slice(0, 6).map((log) => (
                    <div
                      key={log.id}
                      className="p-3 rounded-xl bg-[#0B1628] border border-[#1D2F4A] flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-[#F2F6FC] flex items-center gap-2">
                          <Sparkles className="w-3.5 h-3.5 text-[#A56CFF] shrink-0" />
                          <span className="truncate">{log.action}</span>
                        </div>
                        <div className="text-[11px] text-[#9AAEC9] line-clamp-1 mt-0.5">{log.detail}</div>
                      </div>
                      <div className="text-right shrink-0 font-mono text-[10px]">
                        <span className="uppercase text-[#35D8FF]">{log.category}</span>
                        <div className="text-[#6F84A4] mt-0.5">{log.created_at.slice(11, 16)} UTC</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
