import React, { useCallback, useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  Activity,
  Bot,
  CheckCircle2,
  Cpu,
  Eye,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { apiGet, apiPost, apiPut } from '../lib/api';
import type {
  AgentCenterSnapshot,
  AgentId,
  AgentRoutingChannel,
  AgentStatusState,
  AgentSummaryCard,
  AgentWorkflowId,
  AgentWorkflowResult,
} from '../types';

const STATUS_BADGE_CLASS: Record<AgentStatusState, string> = {
  Idle: 'text-[#647A9B]',
  Ready: 'text-[#35D8FF]',
  Working: 'text-[#438CFF]',
  Analyzing: 'text-[#35D8FF]',
  Collaborating: 'text-[#A56CFF]',
  'Waiting for Data': 'text-[#F6BE57]',
  Completed: 'text-[#35D6A0]',
  Failed: 'text-[#FF6A75]',
};

const AGENT_ACCENT: Record<AgentId, string> = {
  energy_analyst: 'border-l-[#35D8FF]',
  demand_forecasting: 'border-l-[#438CFF]',
  anomaly_detection: 'border-l-[#F6BE57]',
  aero_optimization: 'border-l-[#35D6A0]',
  research_intelligence: 'border-l-[#A56CFF]',
  data_intelligence: 'border-l-[#35D8FF]',
  report_generation: 'border-l-[#438CFF]',
  verification: 'border-l-[#35D6A0]',
};

const WORKFLOW_OPTIONS: { id: AgentWorkflowId; title: string; desc: string }[] = [
  {
    id: 'workflow_a_analysis',
    title: 'Workflow A — Complete Building Energy Analysis',
    desc: 'Data Intelligence → Energy Analyst + Forecasting + Anomaly Detection → AERO Optimization → Verification.',
  },
  {
    id: 'workflow_b_saving_investigation',
    title: 'Workflow B — Energy Saving Investigation',
    desc: 'Anomaly Detection + Energy Analyst + Forecasting → AERO Optimization → Verification.',
  },
  {
    id: 'workflow_c_experiment',
    title: 'Workflow C — Scientific Experiment & Report',
    desc: 'Research Intelligence + Data + Forecasting + Anomaly + AERO → Verification → Report Generation.',
  },
  {
    id: 'workflow_d_zone_investigation',
    title: 'Workflow D — 3D Building Zone Investigation',
    desc: 'Inspects highest-priority zone using Energy Analyst + Anomaly + Forecasting + AERO + Verification.',
  },
];

interface AgentCenterPageProps {
  buildingId: number | null;
}

export const AgentCenterPage: React.FC<AgentCenterPageProps> = ({ buildingId }) => {
  const [snapshot, setSnapshot] = useState<AgentCenterSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedWorkflow, setSelectedWorkflow] = useState<AgentWorkflowId>('workflow_a_analysis');
  const [runningWorkflow, setRunningWorkflow] = useState(false);
  const [lastWorkflowResult, setLastWorkflowResult] = useState<AgentWorkflowResult | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inspectedAgent, setInspectedAgent] = useState<AgentSummaryCard | null>(null);

  const loadSnapshot = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiGet<AgentCenterSnapshot>('/api/agents/status');
      setSnapshot(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load AI Agent Center.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  const handleRunWorkflow = async () => {
    setRunningWorkflow(true);
    setError(null);
    try {
      const res = await apiPost<{ result: AgentWorkflowResult; snapshot: AgentCenterSnapshot }>(
        '/api/agents/workflow',
        {
          workflowId: selectedWorkflow,
          buildingId,
        }
      );
      setLastWorkflowResult(res.result);
      setSnapshot(res.snapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Workflow execution failed.');
    } finally {
      setRunningWorkflow(false);
    }
  };

  const handleHealthCheck = async () => {
    setCheckingHealth(true);
    try {
      const res = await apiPost<{ policy: AgentCenterSnapshot['policy'] }>('/api/agents/health-check');
      setSnapshot((prev) => (prev ? { ...prev, policy: res.policy } : prev));
    } finally {
      setCheckingHealth(false);
    }
  };

  const handleUpdateGlobalPolicy = async (patch: {
    routing_mode?: 'auto' | 'manual';
    primary_channel?: 'channel_a' | 'channel_b';
    allow_failover?: number;
  }) => {
    if (!snapshot) return;
    const nextPolicy = {
      routing_mode: patch.routing_mode ?? snapshot.policy.routing_mode,
      primary_channel: patch.primary_channel ?? snapshot.policy.primary_channel,
      allow_failover: patch.allow_failover ?? snapshot.policy.allow_failover,
    };
    const res = await apiPut<AgentCenterSnapshot>('/api/agents/config', { policy: nextPolicy });
    setSnapshot(res);
  };

  const handleUpdateAgentChannel = async (agentId: AgentId, assigned_channel: AgentRoutingChannel) => {
    const res = await apiPut<AgentCenterSnapshot>('/api/agents/config', {
      agentId,
      routing_mode: assigned_channel === 'auto' ? 'auto' : 'manual',
      assigned_channel,
    });
    setSnapshot(res);
    if (inspectedAgent?.agent_id === agentId) {
      const updated = res.agents.find((a) => a.agent_id === agentId);
      if (updated) setInspectedAgent(updated);
    }
  };

  if (loading && !snapshot) {
    return (
      <div className="min-h-[420px] flex flex-col items-center justify-center gap-3 text-xs text-[#9BB0CE]">
        <Loader2 className="w-6 h-6 animate-spin text-[#35D8FF]" />
        <span>Loading EnergyMind AI — Multi-Agent Intelligence...</span>
      </div>
    );
  }

  if (!snapshot) {
    return (
      <div className="p-6 bg-[#101C2E] border border-[#FF6A75]/35 rounded-xl text-xs text-[#FF6A75]">
        {error ?? 'Agent registry unavailable.'}
      </div>
    );
  }

  const totalTokens = snapshot.agents.reduce((a, ag) => a + ag.total_tokens, 0);
  const totalCompleted = snapshot.agents.reduce((a, ag) => a + ag.completed_runs, 0);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#1C3049]">
        <div>
          <h1 className="text-xl font-semibold text-[#F2F6FF]">
            EnergyMind AI — Multi-Agent Intelligence Center
          </h1>
          <p className="text-xs text-[#9BB0CE] mt-1">
            Centralized task-based AI Orchestrator coordinating 8 specialized agents, AERO constraint optimization, and Verification auditing.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
          <span className="text-[#9BB0CE]">
            Completed Tasks: <strong className="text-[#35D8FF] tabular-nums">{totalCompleted}</strong>
          </span>
          <span className="text-[#1C3049]" aria-hidden="true">·</span>
          <span className="text-[#9BB0CE]">
            Tracked Tokens: <strong className="text-[#F2F6FF] tabular-nums">{totalTokens.toLocaleString()}</strong>
          </span>
          <button
            onClick={() => void loadSnapshot()}
            className="px-3 py-1.5 rounded-lg bg-[#101C2E] border border-[#1C3049] text-[#F2F6FF] hover:border-[#35D8FF]/50 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5 text-[#35D8FF]" />
            Refresh
          </button>
        </div>
      </div>

      {/* Multi-Agent Workflow Orchestrator + Intelligence Router Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 p-5 bg-[#101C2E] border border-[#1C3049] rounded-xl space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#F2F6FF] inline-flex items-center gap-2">
              <Cpu className="w-4 h-4 text-[#35D8FF]" />
              Coordinated Multi-Agent Workflows
            </h2>
            <span className="font-mono text-[11px] text-[#9BB0CE]">Selective Task Routing</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {WORKFLOW_OPTIONS.map((wf) => (
              <button
                key={wf.id}
                onClick={() => setSelectedWorkflow(wf.id)}
                className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                  selectedWorkflow === wf.id
                    ? 'bg-[#35D8FF]/12 border-[#35D8FF]/55 text-[#F2F6FF]'
                    : 'bg-[#0B1628] border-[#1C3049] text-[#9BB0CE] hover:border-[#2a4569]'
                }`}
              >
                <div className="font-medium text-[#35D8FF]">{wf.title}</div>
                <div className="text-[11px] text-[#9BB0CE] mt-1 leading-snug">{wf.desc}</div>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="text-[11px] text-[#647A9B]">
              Only required agents for the selected workflow are dispatched; unrelated agents stay Idle.
            </p>
            <button
              onClick={() => void handleRunWorkflow()}
              disabled={runningWorkflow}
              className="px-4 py-2 rounded-lg bg-[#35D8FF] text-[#07111F] font-semibold hover:bg-[#5ce0ff] disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
            >
              {runningWorkflow ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              {runningWorkflow ? 'Orchestrating Agents...' : 'Execute Workflow'}
            </button>
          </div>
        </div>

        {/* Brand-neutral Intelligence Router */}
        <div className="lg:col-span-5 p-5 bg-[#101C2E] border border-[#1C3049] rounded-xl space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#F2F6FF] inline-flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-[#438CFF]" />
              Intelligence Router & Health
            </h2>
            <button
              onClick={() => void handleHealthCheck()}
              disabled={checkingHealth}
              className="px-2.5 py-1 rounded-lg bg-[#0B1628] border border-[#1C3049] text-[#35D8FF] hover:border-[#35D8FF]/50 inline-flex items-center gap-1 cursor-pointer"
            >
              {checkingHealth ? <Loader2 className="w-3 h-3 animate-spin" /> : <ShieldCheck className="w-3 h-3" />}
              Test Channels
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="p-2.5 bg-[#0B1628] border border-[#1C3049] rounded-lg space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-medium text-[#F2F6FF]">Channel A (Primary)</span>
                <span
                  className={`font-mono text-[10px] ${
                    snapshot.policy.channel_a_healthy === true
                      ? 'text-[#35D6A0]'
                      : snapshot.policy.channel_a_configured
                        ? 'text-[#35D8FF]'
                        : 'text-[#F6BE57]'
                  }`}
                >
                  {snapshot.policy.channel_a_healthy === true
                    ? 'Verified'
                    : snapshot.policy.channel_a_configured
                      ? 'Key Present'
                      : 'Unconfigured'}
                </span>
              </div>
              <div className="text-[10px] text-[#9BB0CE] truncate">{snapshot.policy.channel_a_note}</div>
            </div>

            <div className="p-2.5 bg-[#0B1628] border border-[#1C3049] rounded-lg space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-medium text-[#F2F6FF]">Channel B (Secondary)</span>
                <span
                  className={`font-mono text-[10px] ${
                    snapshot.policy.channel_b_healthy === true
                      ? 'text-[#35D6A0]'
                      : snapshot.policy.channel_b_configured
                        ? 'text-[#35D8FF]'
                        : 'text-[#647A9B]'
                  }`}
                >
                  {snapshot.policy.channel_b_healthy === true
                    ? 'Verified'
                    : snapshot.policy.channel_b_configured
                      ? 'Key Present'
                      : 'Unconfigured'}
                </span>
              </div>
              <div className="text-[10px] text-[#9BB0CE] truncate">{snapshot.policy.channel_b_note}</div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] text-[#9BB0CE]">Routing Mode</label>
              <select
                value={snapshot.policy.routing_mode}
                onChange={(e) =>
                  void handleUpdateGlobalPolicy({ routing_mode: e.target.value as 'auto' | 'manual' })
                }
                className="w-full px-2.5 py-1.5 bg-[#0B1628] border border-[#1C3049] rounded-lg text-[#F2F6FF]"
              >
                <option value="auto">Automatic Task Routing</option>
                <option value="manual">Manual Policy Override</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-[#9BB0CE]">Primary Channel</label>
              <select
                value={snapshot.policy.primary_channel}
                onChange={(e) =>
                  void handleUpdateGlobalPolicy({ primary_channel: e.target.value as 'channel_a' | 'channel_b' })
                }
                className="w-full px-2.5 py-1.5 bg-[#0B1628] border border-[#1C3049] rounded-lg text-[#F2F6FF]"
              >
                <option value="channel_a">Channel A (Default)</option>
                <option value="channel_b" disabled={!snapshot.policy.channel_b_configured}>
                  Channel B {!snapshot.policy.channel_b_configured ? '(Unavailable)' : ''}
                </option>
              </select>
            </div>
          </div>

          <label className="flex items-center gap-2 text-[11px] text-[#9BB0CE] cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(snapshot.policy.allow_failover)}
              onChange={(e) => void handleUpdateGlobalPolicy({ allow_failover: e.target.checked ? 1 : 0 })}
              className="accent-[#35D8FF]"
            />
            Permit automatic failover only when secondary channel is configured & verified
          </label>
        </div>
      </div>

      {error && (
        <div className="p-3 bg-[#FF6A75]/10 border border-[#FF6A75]/35 rounded-lg text-xs text-[#FF6A75]">
          {error}
        </div>
      )}

      {/* Latest Executed Workflow Output & Verification Audit */}
      {lastWorkflowResult && (
        <div className="p-5 bg-[#101C2E] border border-[#35D8FF]/40 rounded-xl space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1C3049] pb-3">
            <div>
              <h3 className="text-base font-semibold text-[#F2F6FF]">{lastWorkflowResult.workflowTitle}</h3>
              <div className="text-[11px] font-mono text-[#9BB0CE] mt-0.5">
                Building: {lastWorkflowResult.buildingName} · Origin: {lastWorkflowResult.dataSourceType.toUpperCase()} ·
                Activated: {lastWorkflowResult.activatedAgents.length}/8 agents · Latency: {lastWorkflowResult.totalLatencyMs} ms ·
                Tokens: {lastWorkflowResult.totalTokens}
              </div>
            </div>
            <span
              className={`font-mono text-xs font-semibold inline-flex items-center gap-1.5 ${
                lastWorkflowResult.verificationSummary.verified ? 'text-[#35D6A0]' : 'text-[#F6BE57]'
              }`}
            >
              <CheckCircle2 className="w-4 h-4" />
              {lastWorkflowResult.verificationSummary.decisionState ?? (lastWorkflowResult.verificationSummary.verified ? 'Approved' : 'Review Required')}
            </span>
          </div>

          <div className="prose prose-invert prose-sm max-w-none text-xs text-[#F2F6FF] bg-[#0B1628] border border-[#1C3049] rounded-lg p-4">
            <ReactMarkdown>{lastWorkflowResult.finalNarrative}</ReactMarkdown>
          </div>
        </div>
      )}

      {/* 8 SPECIALIZED AGENT CARDS */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {snapshot.agents.map((ag) => (
          <div
            key={ag.agent_id}
            className={`p-4 bg-[#101C2E] border border-[#1C3049] border-l-2 ${AGENT_ACCENT[ag.agent_id] ?? 'border-l-[#35D8FF]'} rounded-xl flex flex-col justify-between space-y-3 text-xs hover:border-[#2a4569] transition-colors`}
          >
            <div className="space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <button
                  onClick={() => setInspectedAgent(ag)}
                  className="inline-flex items-center gap-2 text-left hover:text-[#35D8FF] cursor-pointer"
                >
                  <Bot className="w-4 h-4 text-[#35D8FF] shrink-0" />
                  <h3 className="font-semibold text-[#F2F6FF]">{ag.name}</h3>
                </button>
                <span className={`font-mono text-[11px] font-semibold shrink-0 ${STATUS_BADGE_CLASS[ag.status]}`}>
                  {ag.status}
                </span>
              </div>

              <div className="text-[11px] font-mono text-[#35D8FF]/90">{ag.role}</div>
              <p className="text-[11px] text-[#9BB0CE] leading-relaxed">{ag.description}</p>

              <div className="p-2.5 bg-[#0B1628] border border-[#1C3049] rounded-lg space-y-1">
                <div className="text-[10px] font-mono text-[#647A9B]">Current / Latest Task</div>
                <div className="text-[11px] text-[#F2F6FF] line-clamp-2">{ag.current_task}</div>
              </div>

              {ag.recent_findings && ag.recent_findings.findings.length > 0 && (
                <div className="p-2.5 bg-[#0B1628] border border-[#1C3049] rounded-lg space-y-1">
                  <div className="flex items-center justify-between text-[10px] font-mono text-[#9BB0CE]">
                    <span>Latest Finding</span>
                    <span className="text-[#35D6A0]">
                      Conf {Math.round(ag.recent_findings.confidence * 100)}%
                    </span>
                  </div>
                  <p className="text-[11px] text-[#9BB0CE] line-clamp-3">
                    {ag.recent_findings.findings[0]}
                  </p>
                </div>
              )}
            </div>

            <div className="pt-2.5 border-t border-[#1C3049] space-y-2.5">
              <div className="grid grid-cols-3 gap-1 text-[10px] font-mono tabular-nums text-[#9BB0CE]">
                <div>
                  Runs: <strong className="text-[#F2F6FF]">{ag.completed_runs}</strong>
                </div>
                <div>
                  Avg: <strong className="text-[#F2F6FF]">{ag.avg_latency_ms}ms</strong>
                </div>
                <div>
                  Tok: <strong className="text-[#F2F6FF]">{ag.total_tokens}</strong>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-[#9BB0CE] inline-flex items-center gap-1">
                  <Activity className="w-3 h-3 text-[#35D8FF]" />
                  Route:
                </span>
                <select
                  aria-label={`Routing channel for ${ag.name}`}
                  value={ag.assigned_channel}
                  onChange={(e) =>
                    void handleUpdateAgentChannel(ag.agent_id, e.target.value as AgentRoutingChannel)
                  }
                  className="px-2 py-1 bg-[#0B1628] border border-[#1C3049] rounded text-[11px] text-[#F2F6FF]"
                >
                  <option value="auto">Auto Policy</option>
                  <option value="channel_a">Channel A</option>
                  <option value="channel_b" disabled={!snapshot.policy.channel_b_configured}>
                    Channel B
                  </option>
                </select>
              </div>

              <button
                onClick={() => setInspectedAgent(ag)}
                className="w-full py-1.5 rounded-lg bg-[#132238] border border-[#1C3049] hover:border-[#35D8FF]/50 text-[#F2F6FF] text-[11px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5 text-[#35D8FF]" />
                Inspect Agent Output
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Recent Multi-Agent Workflow Runs */}
      {snapshot.recentWorkflows.length > 0 && (
        <div className="p-5 bg-[#101C2E] border border-[#1C3049] rounded-xl space-y-3 text-xs">
          <h2 className="text-sm font-semibold text-[#F2F6FF]">Recent Workspace Agent Executions</h2>
          <div className="divide-y divide-[#1C3049]">
            {snapshot.recentWorkflows.slice(0, 6).map((run, idx) => (
              <div key={`${run.workflow_id}-${idx}`} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono text-[#35D8FF]">{run.workflow_id}</span>
                  <span className="mx-2 text-[#647A9B]">·</span>
                  <span className="text-[#F2F6FF]">{run.task_summary}</span>
                </div>
                <div className="font-mono text-[11px] text-[#9BB0CE] tabular-nums">
                  {run.tokens_total} tok · {run.created_at.slice(0, 16).replace('T', ' ')} UTC
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Agent Detail Modal */}
      {inspectedAgent && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-xl bg-[#101C2E] border border-[#1C3049] p-6 space-y-4 text-xs shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-[#1C3049] pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <Bot className="w-5 h-5 text-[#35D8FF]" />
                  <h2 className="text-base font-semibold text-[#F2F6FF]">{inspectedAgent.name}</h2>
                  <span className={`font-mono text-[11px] font-semibold ${STATUS_BADGE_CLASS[inspectedAgent.status]}`}>
                    {inspectedAgent.status}
                  </span>
                </div>
                <div className="text-[11px] font-mono text-[#35D8FF] mt-1">{inspectedAgent.role}</div>
              </div>
              <button
                onClick={() => setInspectedAgent(null)}
                aria-label="Close agent detail"
                className="text-[#9BB0CE] hover:text-[#F2F6FF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-[#9BB0CE] leading-relaxed">{inspectedAgent.description}</p>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono">
              <div className="p-2.5 rounded-lg bg-[#0B1628] border border-[#1C3049]">
                <div className="text-[10px] text-[#647A9B]">Completed Runs</div>
                <div className="text-sm font-semibold text-[#F2F6FF] mt-0.5">{inspectedAgent.completed_runs}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-[#0B1628] border border-[#1C3049]">
                <div className="text-[10px] text-[#647A9B]">Avg Latency</div>
                <div className="text-sm font-semibold text-[#35D8FF] mt-0.5">{inspectedAgent.avg_latency_ms} ms</div>
              </div>
              <div className="p-2.5 rounded-lg bg-[#0B1628] border border-[#1C3049]">
                <div className="text-[10px] text-[#647A9B]">Tracked Tokens</div>
                <div className="text-sm font-semibold text-[#F2F6FF] mt-0.5">{inspectedAgent.total_tokens}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-[#0B1628] border border-[#1C3049]">
                <div className="text-[10px] text-[#647A9B]">Channel Policy</div>
                <div className="text-sm font-semibold text-[#35D6A0] mt-0.5 uppercase">{inspectedAgent.assigned_channel}</div>
              </div>
            </div>

            {inspectedAgent.recent_findings ? (
              <div className="space-y-3 p-4 rounded-xl bg-[#0B1628] border border-[#1C3049]">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#F2F6FF]">Latest Structured Output</span>
                  <span className="font-mono text-[#35D6A0]">
                    Confidence {Math.round(inspectedAgent.recent_findings.confidence * 100)}%
                  </span>
                </div>

                <div>
                  <div className="text-[10px] font-mono text-[#647A9B] uppercase mb-1">Findings</div>
                  <ul className="list-disc pl-4 space-y-1 text-[#9BB0CE]">
                    {inspectedAgent.recent_findings.findings.map((f, idx) => (
                      <li key={idx}>{f}</li>
                    ))}
                  </ul>
                </div>

                {Object.keys(inspectedAgent.recent_findings.calculatedValues ?? {}).length > 0 && (
                  <div>
                    <div className="text-[10px] font-mono text-[#647A9B] uppercase mb-1">Calculated Values</div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono">
                      {Object.entries(inspectedAgent.recent_findings.calculatedValues).map(([k, v]) => (
                        <div key={k} className="p-2 rounded bg-[#101C2E] border border-[#1C3049]">
                          <div className="text-[10px] text-[#647A9B] truncate">{k}</div>
                          <div className="text-[11px] text-[#F2F6FF]">{String(v)}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {inspectedAgent.recent_findings.evidenceReferences?.length > 0 && (
                  <div>
                    <div className="text-[10px] font-mono text-[#647A9B] uppercase mb-1">Evidence References</div>
                    <div className="flex flex-wrap gap-1.5">
                      {inspectedAgent.recent_findings.evidenceReferences.map((ev, idx) => (
                        <span
                          key={idx}
                          className="px-2 py-0.5 rounded bg-[#101C2E] border border-[#1C3049] font-mono text-[10px] text-[#35D8FF]"
                        >
                          {ev}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {inspectedAgent.recent_findings.limitations?.length > 0 && (
                  <div>
                    <div className="text-[10px] font-mono text-[#647A9B] uppercase mb-1">Limitations & Uncertainty</div>
                    <ul className="list-disc pl-4 space-y-0.5 text-[#F6BE57]">
                      {inspectedAgent.recent_findings.limitations.map((lim, idx) => (
                        <li key={idx}>{lim}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="pt-2 border-t border-[#1C3049] text-[#35D6A0]">
                  Next Action: {inspectedAgent.recent_findings.suggestedNextAction}
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-xl bg-[#0B1628] border border-[#1C3049] text-[#9BB0CE]">
                This agent is Ready/Idle and has not yet executed in the current workspace. Trigger a workflow above or on the Dashboard to record structured outputs.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
