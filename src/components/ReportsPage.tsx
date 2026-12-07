import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, FileText, Printer } from 'lucide-react';
import { apiGet, getAuthFetchHeaders } from '../lib/api';
import type {
  AnomalyRecord,
  Building,
  Dataset,
  ExperimentWithResult,
  LearningEvent,
  ModelVersion,
  Recommendation,
  UserSettings,
} from '../types';

interface ReportPayload {
  generatedAt: string;
  building: Building;
  dataset: Dataset | null;
  settings: UserSettings;
  activeModel: ModelVersion | null;
  anomalies: AnomalyRecord[];
  recommendations: Recommendation[];
  experiments: ExperimentWithResult[];
  learningEvents: LearningEvent[];
}

export const ReportsPage: React.FC<{ buildingId: number | null }> = ({ buildingId }) => {
  const [report, setReport] = useState<ReportPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setLoading(true);
    apiGet<ReportPayload>(`/api/reports/data${buildingId ? `?buildingId=${buildingId}` : ''}`)
      .then(setReport)
      .finally(() => setLoading(false));
  }, [buildingId]);

  if (loading) {
    return <div className="h-72 bg-[#0C121D] border border-slate-800/80 rounded-lg animate-pulse" />;
  }

  if (!report) {
    return <div className="p-6 text-sm text-slate-400">No report data available.</div>;
  }

  const { building, dataset, activeModel, experiments, recommendations, anomalies, learningEvents } = report;

  const buildMarkdownReport = () => {
    return `# EnergyMind AI — Scientific Research Report
Generated: ${report.generatedAt}
Building: ${building.name} (${building.building_type}, ${building.area_sqm} m²)
Data Origin: ${dataset ? `${dataset.source_type.toUpperCase()} (${dataset.cadence}, ${dataset.row_count} rows, quality ${dataset.quality_score}%)` : 'No dataset'}

## 1. Project Overview
EnergyMind AI evaluates the Adaptive Energy Regulation and Optimization (AERO) architecture for building-independent demand forecasting, contextual waste detection, constraint-aware advisory optimization, and Context-Drift Gate (CDG) adaptation.

## 2. Model Configuration
- Active Model: ${activeModel ? `${activeModel.version_tag} (${activeModel.algorithm})` : 'None'}
- Validation MAE: ${activeModel?.val_mae ?? 'N/A'} kWh | RMSE: ${activeModel?.val_rmse ?? 'N/A'} kWh | Accuracy: ${activeModel?.accuracy_pct ?? 'N/A'}%

## 3. Experimental Results
${experiments.length === 0 ? 'No experiments recorded yet.' : experiments.map((e) => `- ${e.method}: MAE=${e.mae}, RMSE=${e.rmse}, Savings=${e.savings_pct}%, Peak=${e.peak_demand_kw} kW, F1=${e.anomaly_f1}, ComfortViolations=${e.comfort_violations}`).join('\n')}
`;
  };

  const handleCopyMarkdown = () => {
    void navigator.clipboard.writeText(buildMarkdownReport());
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleExportCsv = async () => {
    const resp = await fetch(`/api/reports/export-csv?buildingId=${building.id}`, {
      credentials: 'include',
      headers: getAuthFetchHeaders(),
    });
    if (!resp.ok) return;
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'energymind_experiment_report.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800/80 no-print">
        <div>
          <h1 className="text-xl font-semibold text-slate-100">Scientific Report Generator</h1>
          <p className="text-xs text-slate-400 mt-1">
            Structured publication-ready report populated strictly from verified database telemetry and recorded experiments.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={handleCopyMarkdown}
            className="px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-md inline-flex items-center gap-1.5 cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied Markdown' : 'Copy Markdown'}
          </button>
          <button
            type="button"
            onClick={() => void handleExportCsv()}
            className="px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-md inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            onClick={() => window.print()}
            className="px-3.5 py-2 text-xs font-medium bg-cyan-500 text-slate-950 rounded-md hover:bg-cyan-400 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Print / Save PDF
          </button>
        </div>
      </div>

      {/* Printable Report Document */}
      <article className="p-8 bg-[#0C121D] border border-slate-800/80 rounded-lg space-y-6 text-sm text-slate-200 leading-relaxed">
        <header className="pb-5 border-b border-slate-800 space-y-1.5">
          <div className="text-xs font-mono text-cyan-400 inline-flex items-center gap-1.5">
            <FileText className="w-3.5 h-3.5" />
            EnergyMind AI Technical Research Report
          </div>
          <h2 className="text-2xl font-bold text-slate-100">
            Adaptive Building Energy Management Study: {building.name}
          </h2>
          <div className="text-xs font-mono text-slate-400">
            Generated {report.generatedAt.slice(0, 19).replace('T', ' ')} UTC · Profile: {building.building_type} ({building.area_sqm} m²) · Data Source:{' '}
            <span className="text-cyan-300 uppercase">{dataset?.source_type ?? 'None'}</span>
          </div>
        </header>

        <section className="space-y-2">
          <h3 className="text-base font-semibold text-slate-100">1. Project Overview & Research Objective</h3>
          <p className="text-xs text-slate-300">
            This report documents the empirical performance of the <strong>AERO (Adaptive Energy Regulation and Optimization)</strong> framework and the proposed <strong>Context-Drift Gate (CDG)</strong> on {building.name}. The objective is to learn building-specific demand dynamics, predict multi-horizon electricity demand, isolate actionable energy waste from justified high-occupancy events, and generate constraint-compliant savings recommendations without violating essential services or occupant comfort bounds ({building.comfort_min_c}°C–{building.comfort_max_c}°C).
          </p>
        </section>

        <section className="space-y-2">
          <h3 className="text-base font-semibold text-slate-100">2. Dataset Description & Data Quality</h3>
          {dataset ? (
            <ul className="text-xs text-slate-300 space-y-1 list-disc pl-5 font-mono">
              <li>Dataset Name: {dataset.name}</li>
              <li>Origin Classification: {dataset.source_type.toUpperCase()} (strictly separated from other origins)</li>
              <li>Sampling Cadence: {dataset.cadence} · Observation Window: {dataset.start_timestamp.slice(0, 10)} to {dataset.end_timestamp.slice(0, 10)}</li>
              <li>Row Count: {dataset.row_count} · Missing Interpolated: {dataset.missing_count} · Duplicates Removed: {dataset.duplicate_count}</li>
              <li>Composite Data Quality Score: {dataset.quality_score.toFixed(1)}%</li>
            </ul>
          ) : (
            <p className="text-xs text-slate-400">No dataset has been ingested for this building.</p>
          )}
        </section>

        <section className="space-y-2">
          <h3 className="text-base font-semibold text-slate-100">3. Algorithm & Model Configuration</h3>
          <p className="text-xs text-slate-300">
            AERO executes five modular stages: (1) Context Feature Encoding (cyclical time, degree-days, occupancy, operating schedule, lags); (2) Chronological Ridge + Gradient-Boosted Stumps Demand Prediction with conformal [p10, p90] uncertainty intervals; (3) Isolation Forest Waste Detection with contextual residual filtering; (4) Constraint-Aware Optimization minimizing <code className="text-cyan-300">J = λE·Energy + λP·PeakPenalty + λC·ComfortPenalty + λV·ServicePenalty</code>; and (5) Context-Drift Gate with Confidence-Aware Adaptation <code className="text-cyan-300">θ(t+1) = θ(t) − η(t)·∇L(t)</code>.
          </p>
          {activeModel && (
            <div className="p-3 bg-[#070B12] border border-slate-800 rounded font-mono text-xs text-slate-300">
              Active Model: {activeModel.version_tag} ({activeModel.algorithm}) · Train MAE: {activeModel.train_mae} kWh · Val MAE: {activeModel.val_mae} kWh · Test MAE: {activeModel.test_mae} kWh · Val RMSE: {activeModel.val_rmse} kWh · Accuracy: {activeModel.accuracy_pct}%
            </div>
          )}
        </section>

        <section className="space-y-2">
          <h3 className="text-base font-semibold text-slate-100">4. Experimental Setup & Quantitative Results</h3>
          {experiments.length === 0 ? (
            <p className="text-xs text-slate-400">
              No formal benchmark experiments have been executed for this building yet. Visit Research Lab to run Baseline vs AERO comparisons.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border border-slate-800">
                <thead className="bg-[#070B12] text-slate-400">
                  <tr>
                    <th className="p-2">Method</th>
                    <th className="p-2 text-right">MAE</th>
                    <th className="p-2 text-right">RMSE</th>
                    <th className="p-2 text-right">Savings %</th>
                    <th className="p-2 text-right">Peak kW</th>
                    <th className="p-2 text-right">Anomaly F1</th>
                    <th className="p-2 text-right">Comfort Viol.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800 font-mono tabular-nums">
                  {experiments.map((e) => (
                    <tr key={e.id}>
                      <td className="p-2">{e.method}</td>
                      <td className="p-2 text-right">{e.mae.toFixed(3)}</td>
                      <td className="p-2 text-right">{e.rmse.toFixed(3)}</td>
                      <td className="p-2 text-right text-emerald-400">{e.savings_pct.toFixed(2)}%</td>
                      <td className="p-2 text-right">{e.peak_demand_kw.toFixed(1)}</td>
                      <td className="p-2 text-right">{e.anomaly_f1.toFixed(3)}</td>
                      <td className="p-2 text-right">{e.comfort_violations}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="text-xs text-slate-400 pt-1">
            Detected anomalies in active dataset: {anomalies.length} · Generated recommendations: {recommendations.length} · CDG events logged: {learningEvents.length}.
          </div>
        </section>

        <section className="space-y-2">
          <h3 className="text-base font-semibold text-slate-100">5. Limitations & Scientific Conclusions</h3>
          <p className="text-xs text-slate-300">
            Observed results apply strictly to the ingested dataset origin ({dataset?.source_type ?? 'N/A'}) and time window. Where simulated or demo telemetry is used, findings illustrate algorithmic behavior under controlled assumptions and should not be equated with multi-year physical metering validation until real sub-hourly BMS data is evaluated across seasonal transitions. AERO outputs advisory recommendations and leaves physical actuator control to facility engineers.
          </p>
        </section>
      </article>
    </div>
  );
};
