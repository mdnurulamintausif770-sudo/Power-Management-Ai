import React, { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, Microscope, Play } from 'lucide-react';
import { apiGet, apiPost, getAuthFetchHeaders } from '../lib/api';
import type { Building, ExperimentWithResult } from '../types';

const METHOD_OPTIONS = [
  { id: 'fixed_baseline', label: 'A. Fixed Schedule Baseline', group: 'Baseline' },
  { id: 'prediction_opt', label: 'B. Prediction-Based Optimization', group: 'Baseline' },
  { id: 'full_aero', label: 'C. Full AERO Adaptive Optimization', group: 'Proposed' },
  { id: 'ablation_no_cdg', label: 'Ablation: Without Context-Drift Gate', group: 'Ablation' },
  { id: 'ablation_no_adaptive', label: 'Ablation: Without Adaptive Learning', group: 'Ablation' },
  { id: 'ablation_no_anomaly', label: 'Ablation: Without Anomaly Detection', group: 'Ablation' },
  { id: 'ablation_no_confidence', label: 'Ablation: Without Confidence Adaptation', group: 'Ablation' },
] as const;

interface ExperimentRow extends ExperimentWithResult {
  building_name?: string;
  source_type?: string;
  dataset_name?: string;
}

export const ResearchLabPage: React.FC<{ building: Building | null }> = ({ building }) => {
  const [experiments, setExperiments] = useState<ExperimentRow[]>([]);
  const [selectedMethods, setSelectedMethods] = useState<string[]>([
    'fixed_baseline',
    'prediction_opt',
    'full_aero',
    'ablation_no_cdg',
    'ablation_no_adaptive',
  ]);
  const [expName, setExpName] = useState('AERO Comparative & Ablation Suite');
  const [running, setRunning] = useState(false);

  const load = () => {
    const q = building ? `?buildingId=${building.id}` : '';
    apiGet<{ experiments: ExperimentRow[] }>(`/api/experiments${q}`).then((res) =>
      setExperiments(res.experiments)
    );
  };

  useEffect(() => {
    load();
  }, [building?.id]);

  const toggleMethod = (id: string) => {
    setSelectedMethods((prev) =>
      prev.includes(id) ? prev.filter((m) => m !== id) : [...prev, id]
    );
  };

  const handleRunSuite = async () => {
    if (!building || selectedMethods.length === 0) return;
    setRunning(true);
    try {
      await apiPost('/api/experiments/run', {
        buildingId: building.id,
        name: expName,
        methods: selectedMethods,
      });
      load();
    } finally {
      setRunning(false);
    }
  };

  // Latest result per method for comparative chart
  const latestByMethod = new Map<string, ExperimentRow>();
  for (const ex of experiments) {
    if (!latestByMethod.has(ex.method)) latestByMethod.set(ex.method, ex);
  }
  const chartData = Array.from(latestByMethod.values()).map((e) => ({
    method: e.method.replace('ablation_', 'no_'),
    savings: e.savings_pct,
    mae: e.mae,
    f1: Number((e.anomaly_f1 * 100).toFixed(1)),
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <h1 className="text-xl font-semibold text-slate-100">Research Lab & Ablation Workspace</h1>
          <p className="text-xs text-slate-400 mt-1">
            Compare Fixed Schedule Baseline, Prediction-Based Optimization, Full AERO, and component ablations over identical time windows and constraints.
          </p>
        </div>
        <button
          type="button"
          onClick={async () => {
            const url = `/api/reports/export-csv${building ? `?buildingId=${building.id}` : ''}`;
            const resp = await fetch(url, { credentials: 'include', headers: getAuthFetchHeaders() });
            if (!resp.ok) return;
            const blob = await resp.blob();
            const objUrl = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = objUrl;
            a.download = 'energymind_experiment_report.csv';
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(objUrl);
          }}
          className="px-3.5 py-2 text-xs font-medium bg-[#101C2E] border border-[#1C3049] hover:border-[#35D8FF]/50 text-[#F2F6FF] rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 text-[#35D8FF]" />
          Export Results CSV
        </button>
      </div>

      {/* Experiment Configurator */}
      <div className="p-5 bg-[#0C121D] border border-slate-800/80 rounded-lg space-y-4">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="flex-1 space-y-1.5">
            <label className="text-xs text-slate-300">Experiment Batch Title</label>
            <input
              type="text"
              value={expName}
              onChange={(e) => setExpName(e.target.value)}
              className="w-full px-3 py-2 bg-[#070B12] border border-slate-800 rounded text-xs text-slate-100"
            />
          </div>
          <button
            onClick={() => void handleRunSuite()}
            disabled={running || selectedMethods.length === 0 || !building}
            className="px-4 py-2 text-xs font-medium bg-cyan-500 text-slate-950 rounded-md hover:bg-cyan-400 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            {running ? 'Running Experiments...' : `Run ${selectedMethods.length} Selected Configurations`}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          {METHOD_OPTIONS.map((opt) => {
            const active = selectedMethods.includes(opt.id);
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => toggleMethod(opt.id)}
                className={`text-left p-3 rounded border transition-colors cursor-pointer ${
                  active
                    ? 'bg-cyan-500/10 border-cyan-500/40 text-slate-100'
                    : 'bg-[#070B12] border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                <div className="text-[10px] font-mono text-cyan-400">{opt.group}</div>
                <div className="font-medium mt-0.5">{opt.label}</div>
              </button>
            );
          })}
        </div>

        <div className="text-[11px] font-mono text-slate-400">
          Savings Formula: Saving % = ((Baseline Energy − Optimized Energy) / Baseline Energy) × 100
        </div>
      </div>

      {/* Comparative Chart */}
      {chartData.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="p-5 bg-[#0C121D] border border-slate-800/80 rounded-lg space-y-3">
            <h2 className="text-base font-semibold text-slate-100">Energy Savings % by Method</h2>
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" vertical={false} />
                  <XAxis dataKey="method" stroke="#64748B" tick={{ fontSize: 10, fill: '#94A3B8' }} />
                  <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} unit="%" width={44} />
                  <Tooltip contentStyle={{ backgroundColor: '#0B111C', borderColor: '#1E293B', fontSize: '12px' }} />
                  <Bar dataKey="savings" name="Savings (%)" fill="#10B981" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="p-5 bg-[#0C121D] border border-slate-800/80 rounded-lg space-y-3">
            <h2 className="text-base font-semibold text-slate-100">Validation MAE (Lower is Better)</h2>
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" vertical={false} />
                  <XAxis dataKey="method" stroke="#64748B" tick={{ fontSize: 10, fill: '#94A3B8' }} />
                  <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={44} />
                  <Tooltip contentStyle={{ backgroundColor: '#0B111C', borderColor: '#1E293B', fontSize: '12px' }} />
                  <Bar dataKey="mae" name="MAE (kWh)" fill="#06B6D4" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* Full Scientific Metrics Table */}
      <div className="p-5 bg-[#0C121D] border border-slate-800/80 rounded-lg space-y-4">
        <h2 className="text-base font-semibold text-slate-100 inline-flex items-center gap-2">
          <Microscope className="w-4 h-4 text-cyan-400" />
          Recorded Experiment Results (Empirical Database Logs)
        </h2>

        {experiments.length === 0 ? (
          <p className="text-xs text-slate-400">No experiments recorded for this building yet. Select methods above and click Run.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="py-2 pr-3 font-medium">Method</th>
                  <th className="py-2 pr-3 font-medium">Source</th>
                  <th className="py-2 pr-3 font-medium text-right">MAE</th>
                  <th className="py-2 pr-3 font-medium text-right">RMSE</th>
                  <th className="py-2 pr-3 font-medium text-right">Acc %</th>
                  <th className="py-2 pr-3 font-medium text-right">Saving %</th>
                  <th className="py-2 pr-3 font-medium text-right">Peak kW</th>
                  <th className="py-2 pr-3 font-medium text-right">P / R / F1</th>
                  <th className="py-2 pr-3 font-medium text-right">Comfort Viol.</th>
                  <th className="py-2 pr-3 font-medium text-right">Adapt Steps</th>
                  <th className="py-2 font-medium text-right">X-Bldg</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
                {experiments.map((ex) => (
                  <tr key={ex.id} className="hover:bg-slate-800/30">
                    <td className="py-2.5 pr-3 text-slate-200">{ex.method}</td>
                    <td className="py-2.5 pr-3 text-slate-400 capitalize">{ex.source_type ?? 'demo'}</td>
                    <td className="py-2.5 pr-3 text-right text-slate-200">{ex.mae.toFixed(3)}</td>
                    <td className="py-2.5 pr-3 text-right text-slate-300">{ex.rmse.toFixed(3)}</td>
                    <td className="py-2.5 pr-3 text-right text-cyan-400">{ex.accuracy_pct.toFixed(1)}%</td>
                    <td className="py-2.5 pr-3 text-right text-emerald-400">{ex.savings_pct.toFixed(2)}%</td>
                    <td className="py-2.5 pr-3 text-right text-slate-200">{ex.peak_demand_kw.toFixed(1)}</td>
                    <td className="py-2.5 pr-3 text-right text-slate-300">
                      {ex.anomaly_precision.toFixed(2)}/{ex.anomaly_recall.toFixed(2)}/{ex.anomaly_f1.toFixed(2)}
                    </td>
                    <td className="py-2.5 pr-3 text-right text-slate-200">{ex.comfort_violations}</td>
                    <td className="py-2.5 pr-3 text-right text-slate-300">{ex.adaptation_time_steps}</td>
                    <td className="py-2.5 text-right text-blue-400">{ex.cross_building_score.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
