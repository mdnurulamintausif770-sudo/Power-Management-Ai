import React, { useEffect, useState } from 'react';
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
import { Bot, CheckCircle2, Loader2, MessageSquare, Search, Send, ShieldAlert, X } from 'lucide-react';
import { apiPost } from '../lib/api';
import type { AgentWorkflowResult, DataSourceType, ZoneStatusLevel, ZoneTwinData } from '../types';

interface ZoneInspectionPanelProps {
  buildingId: number;
  zone: ZoneTwinData | null;
  timestamp: string | null;
  sourceType: DataSourceType | undefined;
  onClose?: () => void;
}

const STATUS_LABELS: Record<ZoneStatusLevel, { label: string; cls: string }> = {
  efficient: { label: 'Efficient', cls: 'text-[#35D8FF]' },
  normal: { label: 'Normal', cls: 'text-[#35D6A0]' },
  elevated: { label: 'Elevated', cls: 'text-[#F6BE57]' },
  anomaly: { label: 'Significant Anomaly', cls: 'text-orange-400' },
  critical: { label: 'Critical Unusual Load', cls: 'text-[#FF6A75]' },
};

export const ZoneInspectionPanel: React.FC<ZoneInspectionPanelProps> = ({
  buildingId,
  zone,
  timestamp,
  sourceType,
  onClose,
}) => {
  const [aiLoading, setAiLoading] = useState(false);
  const [aiExplanation, setAiExplanation] = useState<string | null>(null);
  const [workflowAudit, setWorkflowAudit] = useState<AgentWorkflowResult['verificationSummary'] | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [askDrawerOpen, setAskDrawerOpen] = useState(false);
  const [customQuestion, setCustomQuestion] = useState('');

  useEffect(() => {
    setAiExplanation(null);
    setWorkflowAudit(null);
    setAiError(null);
    setCustomQuestion('');
  }, [zone?.id]);

  if (!zone) {
    return (
      <div className="p-4 bg-[#101C2E]/95 border border-[#1D2F4A] rounded-xl text-xs text-[#9AAEC9] space-y-2">
        <div className="text-sm font-semibold text-[#F2F6FC]">Zone Inspection Panel</div>
        <p className="leading-relaxed">
          Click any room, lab, office, or corridor in the 3D Digital Twin to inspect live/simulated energy consumption, energy intensity (kWh/m²), occupancy context, anomaly score, and Multi-Agent AERO investigation.
        </p>
      </div>
    );
  }

  const statusMeta = STATUS_LABELS[zone.status_level];

  const runZoneInvestigation = async (questionOverride?: string) => {
    setAiLoading(true);
    setAiError(null);
    try {
      const res = await apiPost<{
        explanation: string;
        workflow?: AgentWorkflowResult;
      }>('/api/twin/explain-zone', {
        buildingId,
        zone,
        timestamp,
        sourceType,
        question: questionOverride?.trim() || undefined,
      });
      setAiExplanation(res.explanation);
      setWorkflowAudit(res.workflow?.verificationSummary ?? null);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to reach EnergyMind Multi-Agent Intelligence.');
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <div className="p-4 bg-[#101C2E]/95 border border-[#1D2F4A] rounded-xl space-y-3.5 text-xs">
      <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-[#1D2F4A]">
        <div>
          <div className="text-[11px] font-mono text-[#35D8FF]">
            Floor {zone.floor_number} · {zone.room_code} · {zone.room_type}
          </div>
          <h3 className="text-base font-semibold text-[#F2F6FC] mt-0.5">{zone.room_name}</h3>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close room inspection panel"
            className="p-1 text-[#9AAEC9] hover:text-[#F2F6FC] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Explicit Data Origin & Status */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
        <span className={`font-semibold ${statusMeta.cls}`}>{statusMeta.label}</span>
        <span className="px-2 py-0.5 rounded bg-[#0B1628] border border-[#1D2F4A] text-[#9AAEC9]">
          {zone.data_source_label}
        </span>
      </div>

      {/* Key Zone Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        <div className="p-2.5 bg-[#0B1628] border border-[#1D2F4A] rounded-lg">
          <div className="text-[11px] text-[#9AAEC9]">Current Load</div>
          <div className="text-sm font-mono font-semibold tabular-nums text-[#F2F6FC] mt-0.5">
            {zone.current_kwh.toFixed(2)} kWh
          </div>
        </div>
        <div className="p-2.5 bg-[#0B1628] border border-[#1D2F4A] rounded-lg">
          <div className="text-[11px] text-[#9AAEC9]">Predicted</div>
          <div className="text-sm font-mono font-semibold tabular-nums text-[#35D8FF] mt-0.5">
            {zone.predicted_kwh.toFixed(2)} kWh
          </div>
        </div>
        <div className="p-2.5 bg-[#0B1628] border border-[#1D2F4A] rounded-lg">
          <div className="text-[11px] text-[#9AAEC9]">Hist. Mean</div>
          <div className="text-sm font-mono tabular-nums text-[#D7E4F5] mt-0.5">
            {zone.historical_avg_kwh.toFixed(2)} kWh
          </div>
        </div>
        <div className="p-2.5 bg-[#0B1628] border border-[#1D2F4A] rounded-lg">
          <div className="text-[11px] text-[#9AAEC9]">Intensity</div>
          <div className="text-sm font-mono tabular-nums text-[#D7E4F5] mt-0.5">
            {zone.energy_intensity.toFixed(4)} kWh/m²
          </div>
        </div>
        <div className="p-2.5 bg-[#0B1628] border border-[#1D2F4A] rounded-lg">
          <div className="text-[11px] text-[#9AAEC9]">Occ / Area</div>
          <div className="text-sm font-mono tabular-nums text-[#D7E4F5] mt-0.5">
            {zone.occupancy_pct.toFixed(0)}% · {zone.area_sqm} m²
          </div>
        </div>
        <div className="p-2.5 bg-[#0B1628] border border-[#1D2F4A] rounded-lg">
          <div className="text-[11px] text-[#9AAEC9]">Anomaly Score</div>
          <div className={`text-sm font-mono font-semibold tabular-nums mt-0.5 ${statusMeta.cls}`}>
            {zone.anomaly_score.toFixed(3)}
          </div>
        </div>
      </div>

      {/* Zone Sparkline Chart */}
      <div className="space-y-1.5">
        <div className="text-[11px] text-[#9AAEC9]">Recent Zone Profile (Actual vs Predicted)</div>
        <div className="h-28 w-full bg-[#0B1628] border border-[#1D2F4A] rounded-lg p-1.5">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={zone.history_series}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1D2F4A" vertical={false} />
              <XAxis dataKey="timestamp" hide />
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
                dataKey="actual_kwh"
                name="Actual kWh"
                stroke="#35D8FF"
                fill="#35D8FF"
                fillOpacity={0.24}
              />
              <Line
                type="monotone"
                dataKey="predicted_kwh"
                name="Predicted kWh"
                stroke="#438CFF"
                strokeDasharray="3 3"
                dot={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* AERO Recommendation */}
      <div className="p-3 bg-[#0B1628] border border-[#1D2F4A] rounded-lg space-y-1">
        <div className="text-[11px] font-mono text-[#35D6A0]">AERO Engine Recommendation</div>
        <p className="text-xs text-[#D7E4F5] leading-relaxed">{zone.aero_recommendation}</p>
      </div>

      {/* Dual 3D-to-AI Connection Actions */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => void runZoneInvestigation()}
          disabled={aiLoading}
          className="py-2 px-3 text-xs font-semibold bg-[#35D8FF] text-slate-950 rounded-lg hover:bg-[#5ee1ff] disabled:opacity-50 inline-flex items-center justify-center gap-1.5 cursor-pointer"
        >
          {aiLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
          Investigate This Zone
        </button>

        <button
          type="button"
          onClick={() => setAskDrawerOpen((v) => !v)}
          disabled={aiLoading}
          className="py-2 px-3 text-xs font-semibold bg-[#132238] border border-[#243B5C] hover:border-[#A56CFF]/60 text-[#F2F6FC] rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <MessageSquare className="w-3.5 h-3.5 text-[#A56CFF]" />
          Ask AI Agents
        </button>
      </div>

      {askDrawerOpen && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!customQuestion.trim()) return;
            void runZoneInvestigation(customQuestion);
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={customQuestion}
            onChange={(e) => setCustomQuestion(e.target.value)}
            placeholder={`Ask about ${zone.room_name} load, occupancy, or HVAC setback...`}
            className="flex-1 px-3 py-1.5 rounded-lg bg-[#0B1628] border border-[#1D2F4A] text-xs text-[#F2F6FC] placeholder:text-[#6F84A4] focus:outline-none focus:border-[#A56CFF]"
          />
          <button
            type="submit"
            disabled={aiLoading || !customQuestion.trim()}
            className="px-3 py-1.5 rounded-lg bg-[#A56CFF] hover:bg-[#b587ff] text-slate-950 font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
          >
            <Send className="w-3 h-3" />
            Ask
          </button>
        </form>
      )}

      {aiError && (
        <div className="p-2.5 bg-[#F6BE57]/10 border border-[#F6BE57]/35 rounded-lg text-[11px] text-[#F6BE57]">
          {aiError}
        </div>
      )}

      {aiExplanation && (
        <div className="p-3 bg-[#0B1628] border border-[#35D8FF]/35 rounded-xl space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
            <span className="text-[#35D8FF] inline-flex items-center gap-1.5">
              <Bot className="w-3.5 h-3.5" />
              EnergyMind Multi-Agent Investigation
            </span>
            {workflowAudit && (
              <span
                className={`inline-flex items-center gap-1 ${
                  workflowAudit.verified ? 'text-[#35D6A0]' : 'text-[#F6BE57]'
                }`}
              >
                {workflowAudit.verified ? <CheckCircle2 className="w-3 h-3" /> : <ShieldAlert className="w-3 h-3" />}
                {workflowAudit.decisionState ?? (workflowAudit.verified ? 'Approved' : 'Review Required')}
              </span>
            )}
          </div>
          <div className="prose prose-invert prose-xs max-w-none text-xs text-[#D7E4F5] leading-relaxed max-h-60 overflow-y-auto">
            <ReactMarkdown>{aiExplanation}</ReactMarkdown>
          </div>
        </div>
      )}
    </div>
  );
};
