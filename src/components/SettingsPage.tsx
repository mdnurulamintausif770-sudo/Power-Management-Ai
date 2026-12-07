import React, { useEffect, useState } from 'react';
import { CheckCircle2, Cpu, Save, Server, ShieldCheck } from 'lucide-react';
import { apiGet, apiPut } from '../lib/api';
import type { AIStatusResponse, UserSettings } from '../types';

export const SettingsPage: React.FC = () => {
  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [aiStatus, setAiStatus] = useState<AIStatusResponse | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    Promise.all([
      apiGet<{ settings: UserSettings }>('/api/settings'),
      apiGet<AIStatusResponse>('/api/ai/status'),
    ]).then(([sRes, aiRes]) => {
      setSettings(sRes.settings);
      setAiStatus(aiRes);
    });
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    setSavedNotice(false);
    try {
      const res = await apiPut<{ settings: UserSettings }>('/api/settings', settings);
      setSettings(res.settings);
      const updatedStatus = await apiGet<AIStatusResponse>('/api/ai/status');
      setAiStatus(updatedStatus);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2500);
    } finally {
      setSaving(false);
    }
  };

  if (!settings || !aiStatus) {
    return <div className="h-72 bg-[#0C121D] border border-slate-800/80 rounded-lg animate-pulse" />;
  }

  return (
    <form onSubmit={handleSave} className="space-y-6 max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <h1 className="text-xl font-semibold text-slate-100">Model & System Settings</h1>
          <p className="text-xs text-slate-400 mt-1">
            Configure server-verified AI providers, AERO Context-Drift Gate parameters, and constraint optimization weights.
          </p>
        </div>
        <button
          type="submit"
          disabled={saving}
          className="px-4 py-2 text-xs font-medium bg-cyan-500 text-slate-950 rounded-md hover:bg-cyan-400 inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Save className="w-3.5 h-3.5" />
          {saving ? 'Saving...' : 'Save Configuration'}
        </button>
      </div>

      {savedNotice && (
        <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded text-xs text-emerald-300 inline-flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" />
          Settings saved to SQLite persistence.
        </div>
      )}

      {/* Multi-Agent Intelligence Channel Configuration */}
      <div className="p-5 bg-[#0C121D] border border-slate-800/80 rounded-lg space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-100 inline-flex items-center gap-2">
            <Cpu className="w-4 h-4 text-cyan-400" />
            EnergyMind Intelligence Router Configuration
          </h2>
          <span className="text-xs font-mono text-slate-400 inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            Credentials stored strictly server-side
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="p-4 bg-[#070B12] border border-slate-800 rounded space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-200">Intelligence Channel A (Primary)</span>
              <span className={`font-mono ${aiStatus.geminiConfigured ? 'text-emerald-400' : 'text-amber-400'}`}>
                {aiStatus.geminiConfigured ? 'Credential Detected' : 'Not Configured'}
              </span>
            </div>
            <label className="block text-slate-400 pt-1">Active Reasoning Tier</label>
            <select
              value={settings.gemini_model}
              onChange={(e) => setSettings({ ...settings, gemini_model: e.target.value })}
              className="w-full px-3 py-2 bg-[#0C121D] border border-slate-800 rounded text-slate-100"
            >
              {aiStatus.availableModels.gemini.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label} {m.confirmed ? '(Confirmed)' : '(Requires Server Secret)'}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-500">
              Tiers are only marked confirmed when the server verifies the primary intelligence secret is present.
            </p>
          </div>

          <div className="p-4 bg-[#070B12] border border-slate-800 rounded space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-200">Intelligence Channel B (Secondary)</span>
              <span className={`font-mono ${aiStatus.openaiConfigured ? 'text-emerald-400' : 'text-slate-500'}`}>
                {aiStatus.openaiConfigured ? 'Credential Detected' : 'Not Configured'}
              </span>
            </div>
            <label className="block text-slate-400 pt-1">Active Channel Routing</label>
            <select
              value={settings.ai_provider}
              onChange={(e) => setSettings({ ...settings, ai_provider: e.target.value as 'gemini' | 'openai' })}
              className="w-full px-3 py-2 bg-[#0C121D] border border-slate-800 rounded text-slate-100"
            >
              <option value="gemini">Channel A — Primary Core (Default)</option>
              <option value="openai" disabled={!aiStatus.openaiConfigured}>
                Channel B — Secondary Core {!aiStatus.openaiConfigured ? '(Unavailable)' : ''}
              </option>
            </select>
            <p className="text-[11px] text-slate-500">
              User data is never silently routed to secondary channels unless explicitly permitted by routing policy.
            </p>
          </div>
        </div>
      </div>

      {/* CDG Hyperparameters */}
      <div className="p-5 bg-[#0C121D] border border-slate-800/80 rounded-lg space-y-4">
        <h2 className="text-base font-semibold text-slate-100">
          Context-Drift Gate (CDG) & Confidence-Aware Adaptation
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="space-y-1">
            <label className="text-slate-300">Drift Threshold τ</label>
            <input
              type="number"
              step="0.1"
              min={1.0}
              max={6.0}
              value={settings.cdg_drift_threshold}
              onChange={(e) => setSettings({ ...settings, cdg_drift_threshold: Number(e.target.value) })}
              className="w-full px-3 py-2 bg-[#070B12] border border-slate-800 rounded font-mono text-slate-100"
            />
          </div>
          <div className="space-y-1">
            <label className="text-slate-300">Minimum Evidence Window (steps)</label>
            <input
              type="number"
              min={4}
              max={48}
              value={settings.cdg_min_evidence_window}
              onChange={(e) => setSettings({ ...settings, cdg_min_evidence_window: Number(e.target.value) })}
              className="w-full px-3 py-2 bg-[#070B12] border border-slate-800 rounded font-mono text-slate-100"
            />
          </div>
          <div className="space-y-1">
            <label className="text-slate-300">Base Learning Rate η₀</label>
            <input
              type="number"
              step="0.005"
              min={0.001}
              max={0.5}
              value={settings.base_learning_rate}
              onChange={(e) => setSettings({ ...settings, base_learning_rate: Number(e.target.value) })}
              className="w-full px-3 py-2 bg-[#070B12] border border-slate-800 rounded font-mono text-slate-100"
            />
          </div>
        </div>
      </div>

      {/* Runtime Environment Transparency */}
      <div className="p-5 bg-[#0C121D] border border-slate-800/80 rounded-lg space-y-2 text-xs text-slate-400">
        <div className="font-semibold text-slate-200 inline-flex items-center gap-2">
          <Server className="w-4 h-4 text-cyan-400" />
          Runtime Architecture & Python Reference Deployment
        </div>
        <p>
          In this container runtime, EnergyMind AI executes its full REST API, SQLite persistence (<code className="text-slate-300">better-sqlite3</code>), Ridge + GBDT forecasting, Isolation Forest anomaly detection, constraint optimizer, and Multi-Agent Intelligence Router natively in Node.js/TypeScript on port 3000. A companion Python/FastAPI/OR-Tools/XGBoost microservice configuration is also included in <code className="text-cyan-300">/python_backend</code> for containerized Cloud deployments.
        </p>
      </div>
    </form>
  );
};
