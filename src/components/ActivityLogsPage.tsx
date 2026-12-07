import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Box,
  Cpu,
  Database,
  FlaskConical,
  FolderKanban,
  Loader2,
  Network,
  RefreshCw,
  ScrollText,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { apiGet } from '../lib/api';
import type { ActivityLogEntry } from '../types';

interface ActivityLogsPageProps {
  projectId: number | null;
}

const CATEGORIES: { id: 'all' | ActivityLogEntry['category']; label: string }[] = [
  { id: 'all', label: 'All Activity' },
  { id: 'agent', label: 'AI Agents' },
  { id: 'aero', label: 'AERO Engine' },
  { id: 'twin', label: '3D Twin' },
  { id: 'dataset', label: 'Datasets' },
  { id: 'experiment', label: 'Research Lab' },
  { id: 'project', label: 'Projects' },
  { id: 'auth', label: 'Auth & Security' },
];

const CATEGORY_META: Record<
  ActivityLogEntry['category'],
  { color: string; Icon: React.FC<{ className?: string }> }
> = {
  auth: { color: 'text-[#A56CFF]', Icon: ShieldCheck },
  project: { color: 'text-[#35D8FF]', Icon: FolderKanban },
  agent: { color: 'text-[#438CFF]', Icon: Network },
  aero: { color: 'text-[#35D6A0]', Icon: Cpu },
  dataset: { color: 'text-[#F6BE57]', Icon: Database },
  twin: { color: 'text-[#35D8FF]', Icon: Box },
  experiment: { color: 'text-[#A56CFF]', Icon: FlaskConical },
};

const STATUS_BADGE: Record<ActivityLogEntry['status'], string> = {
  completed: 'bg-[#35D6A0]/15 text-[#35D6A0] border-[#35D6A0]/35',
  info: 'bg-[#438CFF]/15 text-[#438CFF] border-[#438CFF]/35',
  warning: 'bg-[#F6BE57]/15 text-[#F6BE57] border-[#F6BE57]/35',
  failed: 'bg-[#FF6A75]/15 text-[#FF6A75] border-[#FF6A75]/35',
};

export const ActivityLogsPage: React.FC<ActivityLogsPageProps> = ({ projectId }) => {
  const [logs, setLogs] = useState<ActivityLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState<'all' | ActivityLogEntry['category']>('all');
  const [scopeToProject, setScopeToProject] = useState(false);
  const [search, setSearch] = useState('');

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ limit: '120', category });
      if (scopeToProject && projectId) params.set('projectId', String(projectId));
      const res = await apiGet<{ logs: ActivityLogEntry[] }>(`/api/activity-logs?${params.toString()}`);
      setLogs(res.logs);
    } finally {
      setLoading(false);
    }
  }, [category, scopeToProject, projectId]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter(
      (entry) =>
        entry.action.toLowerCase().includes(q) ||
        entry.detail.toLowerCase().includes(q) ||
        entry.category.toLowerCase().includes(q)
    );
  }, [logs, search]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#1C3049]">
        <div>
          <h1 className="text-xl font-semibold text-[#F2F6FF] inline-flex items-center gap-2">
            <ScrollText className="w-5 h-5 text-[#35D8FF]" />
            Workspace Activity & Audit Logs
          </h1>
          <p className="text-xs text-[#9BB0CE] mt-1">
            Chronological trace of authentication events, project mutations, dataset imports, AERO cycles, and Multi-Agent executions.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          {projectId && (
            <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#101C2E] border border-[#1C3049] text-[#9BB0CE] cursor-pointer">
              <input
                type="checkbox"
                checked={scopeToProject}
                onChange={(e) => setScopeToProject(e.target.checked)}
                className="accent-[#35D8FF]"
              />
              Active project only
            </label>
          )}
          <button
            onClick={() => void loadLogs()}
            className="px-3 py-1.5 rounded-lg bg-[#101C2E] border border-[#1C3049] hover:border-[#35D8FF]/50 text-[#F2F6FF] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#35D8FF] ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Category & Search Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              onClick={() => setCategory(c.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer border transition-colors ${
                category === c.id
                  ? 'bg-[#35D8FF]/18 border-[#35D8FF]/45 text-[#35D8FF]'
                  : 'bg-[#101C2E] border-[#1C3049] text-[#9BB0CE] hover:text-[#F2F6FF]'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-3.5 h-3.5 text-[#647A9B] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search audit entries..."
            className="w-full pl-9 pr-3 py-2 bg-[#101C2E] border border-[#1C3049] rounded-lg text-xs text-[#F2F6FF] placeholder:text-[#647A9B] focus:outline-none focus:border-[#35D8FF]"
          />
        </div>
      </div>

      {/* Audit Timeline */}
      <div className="rounded-xl bg-[#101C2E] border border-[#1C3049] overflow-hidden">
        {loading && logs.length === 0 ? (
          <div className="py-16 flex flex-col items-center justify-center gap-3 text-xs text-[#9BB0CE]">
            <Loader2 className="w-5 h-5 animate-spin text-[#35D8FF]" />
            Loading workspace audit trail...
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-14 text-center text-xs text-[#9BB0CE]">
            No activity log entries match the active filters.
          </div>
        ) : (
          <div className="divide-y divide-[#1C3049]/80">
            {filtered.map((entry) => {
              const meta = CATEGORY_META[entry.category] ?? { color: 'text-[#35D8FF]', Icon: Activity };
              const CatIcon = meta.Icon;
              return (
                <div
                  key={entry.id}
                  className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#132238]/60 transition-colors"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="p-2 rounded-lg bg-[#0B1628] border border-[#1C3049] shrink-0 mt-0.5">
                      <CatIcon className={`w-4 h-4 ${meta.color}`} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-[#F2F6FF]">{entry.action}</span>
                        <span className="text-[10px] font-mono uppercase text-[#647A9B]">{entry.category}</span>
                      </div>
                      <p className="text-xs text-[#9BB0CE] mt-0.5 leading-relaxed">{entry.detail}</p>
                    </div>
                  </div>

                  <div className="flex sm:flex-col items-center sm:items-end justify-between gap-1.5 shrink-0">
                    <span
                      className={`px-2 py-0.5 rounded border text-[10px] font-mono uppercase ${
                        STATUS_BADGE[entry.status] ?? STATUS_BADGE.info
                      }`}
                    >
                      {entry.status}
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-[#647A9B]">
                      {entry.created_at.slice(0, 19).replace('T', ' ')} UTC
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
