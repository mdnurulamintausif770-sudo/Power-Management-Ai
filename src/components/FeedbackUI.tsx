import React from 'react';
import {
  AlertTriangle,
  BookOpen,
  Box,
  CheckCircle2,
  Cpu,
  HelpCircle,
  Info,
  Keyboard,
  Network,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';

export interface ToastItem {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  title: string;
  message?: string;
}

export const ToastStack: React.FC<{
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed bottom-4 right-4 z-[90] flex flex-col gap-2.5 max-w-sm w-full pointer-events-none px-3 sm:px-0"
    >
      {toasts.map((t) => {
        const meta =
          t.type === 'success'
            ? { border: 'border-[#35D6A0]/45', icon: <CheckCircle2 className="w-4 h-4 text-[#35D6A0] shrink-0" /> }
            : t.type === 'error'
              ? { border: 'border-[#FF6A75]/50', icon: <XCircle className="w-4 h-4 text-[#FF6A75] shrink-0" /> }
              : t.type === 'warning'
                ? { border: 'border-[#F6BE57]/45', icon: <AlertTriangle className="w-4 h-4 text-[#F6BE57] shrink-0" /> }
                : { border: 'border-[#35D8FF]/45', icon: <Info className="w-4 h-4 text-[#35D8FF] shrink-0" /> };

        return (
          <div
            key={t.id}
            className={`pointer-events-auto p-3.5 rounded-xl bg-[#101C2E]/95 border ${meta.border} shadow-2xl flex items-start gap-2.5 text-xs`}
          >
            {meta.icon}
            <div className="flex-1 min-w-0">
              <div className="font-semibold text-[#F2F6FC]">{t.title}</div>
              {t.message && <div className="text-[#9AAEC9] mt-0.5 leading-snug">{t.message}</div>}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              aria-label="Dismiss notification"
              className="text-[#6F84A4] hover:text-[#F2F6FC] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};

export const ConfirmDialog: React.FC<{
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  destructive = false,
  busy = false,
  onConfirm,
  onCancel,
}) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[80] bg-black/75 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-md bg-[#101C2E] border border-[#223754] rounded-xl p-5 space-y-4 shadow-2xl text-xs"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                destructive ? 'bg-[#FF6A75]/15 text-[#FF6A75]' : 'bg-[#35D8FF]/15 text-[#35D8FF]'
              }`}
            >
              <AlertTriangle className="w-4 h-4" />
            </div>
            <h2 className="text-sm font-semibold text-[#F2F6FC]">{title}</h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close dialog"
            className="text-[#6F84A4] hover:text-[#F2F6FC] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-[#9AAEC9] leading-relaxed">{description}</p>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="px-3.5 py-2 rounded-lg bg-[#172840] hover:bg-[#1C3049] text-[#D7E4F5] font-medium cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={`px-4 py-2 rounded-lg font-semibold cursor-pointer disabled:opacity-50 ${
              destructive
                ? 'bg-[#FF6A75] hover:bg-[#ff7f89] text-slate-950'
                : 'bg-[#35D8FF] hover:bg-[#5ce1ff] text-slate-950'
            }`}
          >
            {busy ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};

export const AVATAR_PRESETS: { id: string; label: string; gradient: string }[] = [
  { id: 'preset:cyan-pulse', label: 'Cyan Pulse', gradient: 'from-[#35D8FF] to-[#438CFF]' },
  { id: 'preset:emerald-aero', label: 'Emerald AERO', gradient: 'from-[#35D6A0] to-[#0EA5E9]' },
  { id: 'preset:violet-core', label: 'Violet Core', gradient: 'from-[#A56CFF] to-[#438CFF]' },
  { id: 'preset:amber-grid', label: 'Amber Grid', gradient: 'from-[#F6BE57] to-[#F97316]' },
  { id: 'preset:steel-twin', label: 'Steel Twin', gradient: 'from-[#64748B] to-[#35D8FF]' },
];

export const UserAvatar: React.FC<{
  name: string;
  avatarUrl?: string;
  size?: 'sm' | 'md' | 'lg';
}> = ({ name, avatarUrl, size = 'sm' }) => {
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('') || 'EM';

  const dim =
    size === 'lg' ? 'w-14 h-14 text-base' : size === 'md' ? 'w-9 h-9 text-xs' : 'w-7 h-7 text-[11px]';

  const isHttp = avatarUrl && (avatarUrl.startsWith('https://') || avatarUrl.startsWith('http://'));
  const preset = AVATAR_PRESETS.find((p) => p.id === avatarUrl) ?? AVATAR_PRESETS[0];

  if (isHttp) {
    return (
      <img
        src={avatarUrl}
        alt={name}
        className={`${dim} rounded-lg object-cover border border-[#35D8FF]/40 shrink-0`}
      />
    );
  }

  return (
    <div
      className={`${dim} rounded-lg bg-gradient-to-br ${preset.gradient} text-slate-950 font-bold flex items-center justify-center shrink-0 shadow-sm`}
    >
      {initials}
    </div>
  );
};

export const HelpSupportModal: React.FC<{
  open: boolean;
  onClose: () => void;
}> = ({ open, onClose }) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[80] bg-black/75 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-2xl bg-[#101C2E] border border-[#223754] rounded-xl p-6 space-y-5 shadow-2xl text-xs max-h-[88vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between border-b border-[#1D2F4A] pb-3">
          <div className="flex items-center gap-2.5">
            <HelpCircle className="w-5 h-5 text-[#35D8FF]" />
            <div>
              <h2 className="text-base font-semibold text-[#F2F6FC]">EnergyMind AI — Research & Platform Guide</h2>
              <p className="text-[11px] text-[#9AAEC9]">Intelligence That Understands Every Unit of Energy.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close help modal"
            className="p-1 text-[#6F84A4] hover:text-[#F2F6FC] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <div className="p-3.5 bg-[#0B1628] border border-[#1D2F4A] rounded-lg space-y-1.5">
            <div className="font-semibold text-[#35D6A0] inline-flex items-center gap-1.5">
              <Network className="w-4 h-4" />
              Multi-Agent Orchestration
            </div>
            <p className="text-[#9AAEC9] leading-relaxed">
              Every query routes through specialized EnergyMind AI Agents (Research, Analysis, Writing, and Decision). Workflow connectors animate exclusively during active execution.
            </p>
          </div>

          <div className="p-3.5 bg-[#0B1628] border border-[#1D2F4A] rounded-lg space-y-1.5">
            <div className="font-semibold text-[#35D8FF] inline-flex items-center gap-1.5">
              <Box className="w-4 h-4" />
              3D Building Digital Twin
            </div>
            <p className="text-[#9AAEC9] leading-relaxed">
              Inspect realistic multi-storey architecture across 7 modes (Realistic, Digital Twin, Heatmap, X-Ray, Anomaly, Forecast, AERO). Room loads are labeled Simulated Zone Telemetry unless room-level sub-meters are provided.
            </p>
          </div>

          <div className="p-3.5 bg-[#0B1628] border border-[#1D2F4A] rounded-lg space-y-1.5">
            <div className="font-semibold text-[#F6BE57] inline-flex items-center gap-1.5">
              <Cpu className="w-4 h-4" />
              AERO Engine & Context-Drift Gate
            </div>
            <p className="text-[#9AAEC9] leading-relaxed">
              AERO enforces comfort bounds and essential load floors while gating model updates via the Context-Drift Gate (CDG) so seasonal or holiday shifts do not corrupt baseline weights.
            </p>
          </div>

          <div className="p-3.5 bg-[#0B1628] border border-[#1D2F4A] rounded-lg space-y-1.5">
            <div className="font-semibold text-[#A56CFF] inline-flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4" />
              Evidence Verification Integrity
            </div>
            <p className="text-[#9AAEC9] leading-relaxed">
              The Decision Agent audits calculations against active database telemetry and returns Approved, Review Required, or Insufficient Evidence—never fabricated figures.
            </p>
          </div>
        </div>

        <div className="p-3.5 bg-[#0B1628] border border-[#1D2F4A] rounded-lg space-y-2">
          <div className="font-semibold text-[#F2F6FC] inline-flex items-center gap-1.5">
            <Keyboard className="w-4 h-4 text-[#35D8FF]" />
            3D Digital Twin Keyboard Shortcuts
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono text-[#9AAEC9]">
            <div><strong className="text-[#35D8FF]">R</strong> Reset camera</div>
            <div><strong className="text-[#35D8FF]">C</strong> Toggle cutaway</div>
            <div><strong className="text-[#35D8FF]">1–7</strong> Switch 3D mode</div>
            <div><strong className="text-[#35D8FF]">[ / ]</strong> Step floors</div>
          </div>
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-[#1D2F4A] text-[11px] text-[#6F84A4]">
          <span className="inline-flex items-center gap-1.5">
            <BookOpen className="w-3.5 h-3.5" />
            EnergyMind AI Platform Documentation
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-[#35D8FF] text-slate-950 font-semibold hover:bg-[#5ce1ff] cursor-pointer"
          >
            Got It
          </button>
        </div>
      </div>
    </div>
  );
};
