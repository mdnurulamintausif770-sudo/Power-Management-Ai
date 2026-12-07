import React, { useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Box,
  CheckCircle2,
  Cpu,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  Network,
  ShieldCheck,
  Sparkles,
  User,
  Zap,
} from 'lucide-react';
import { apiGet, apiPost, setAuthToken } from '../lib/api';
import type { AuthUser } from '../types';

export type AuthViewMode = 'landing' | 'signin' | 'signup' | 'forgot' | 'reset' | 'verify';

interface AuthPagesProps {
  initialView?: AuthViewMode;
  onAuthenticated: (user: AuthUser, token: string, verificationTokenPreview?: string) => void;
}

function evaluatePasswordStrength(pw: string): { score: number; label: string; color: string } {
  if (!pw) return { score: 0, label: 'Enter password', color: 'bg-slate-700' };
  let score = 0;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++;
  if (/\d/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw)) score++;

  if (score <= 2) return { score: 1, label: 'Weak', color: 'bg-[#FF6A75]' };
  if (score === 3) return { score: 2, label: 'Fair', color: 'bg-[#F6BE57]' };
  if (score === 4) return { score: 3, label: 'Strong', color: 'bg-[#35D8FF]' };
  return { score: 4, label: 'Very Strong', color: 'bg-[#35D6A0]' };
}

export const AuthPages: React.FC<AuthPagesProps> = ({ initialView = 'landing', onAuthenticated }) => {
  const [view, setView] = useState<AuthViewMode>(initialView);
  const [bootstrap, setBootstrap] = useState<{
    hasConfiguredAccounts: boolean;
    initialWorkspaceEmail: string | null;
  } | null>(null);

  // Sign In state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [showLoginPw, setShowLoginPw] = useState(false);

  // First-run workspace claim state
  const [claimMode, setClaimMode] = useState(false);
  const [claimPassword, setClaimPassword] = useState('');
  const [claimConfirm, setClaimConfirm] = useState('');

  // Sign Up state
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirm, setRegConfirm] = useState('');
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [showRegPw, setShowRegPw] = useState(false);

  // Forgot / Reset / Verify state
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotMessage, setForgotMessage] = useState<string | null>(null);
  const [resetToken, setResetToken] = useState('');
  const [resetPassword, setResetPassword] = useState('');
  const [resetConfirm, setResetConfirm] = useState('');
  const [verifyToken, setVerifyToken] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    apiGet<{ hasConfiguredAccounts: boolean; initialWorkspaceEmail: string | null }>('/api/auth/bootstrap-status')
      .then((res) => {
        setBootstrap(res);
        if (!res.hasConfiguredAccounts) {
          setClaimMode(true);
        }
      })
      .catch(() => {
        setBootstrap({ hasConfiguredAccounts: true, initialWorkspaceEmail: null });
      });
  }, []);

  const switchView = (next: AuthViewMode) => {
    setError(null);
    setNotice(null);
    setView(next);
  };

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await apiPost<{ user: AuthUser; token: string }>('/api/auth/login', {
        email: loginEmail.trim(),
        password: loginPassword,
        rememberMe,
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleClaimWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (claimPassword.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (claimPassword !== claimConfirm) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const res = await apiPost<{ user: AuthUser; token: string }>('/api/auth/claim-workspace', {
        password: claimPassword,
        rememberMe,
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to initialize workspace credentials.');
    } finally {
      setBusy(false);
    }
  };

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (regPassword !== regConfirm) {
      setError('Password and confirmation do not match.');
      return;
    }
    if (!acceptTerms) {
      setError('Please accept the Terms of Service and Research Policy.');
      return;
    }
    setBusy(true);
    try {
      const res = await apiPost<{ user: AuthUser; token: string; verificationTokenPreview?: string }>(
        '/api/auth/register',
        {
          name: regName.trim(),
          email: regEmail.trim(),
          password: regPassword,
          confirmPassword: regConfirm,
          acceptTerms,
          rememberMe: true,
        }
      );
      setAuthToken(res.token);
      onAuthenticated(res.user, res.token, res.verificationTokenPreview);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await apiPost<{ message: string }>('/api/auth/forgot-password', {
        email: forgotEmail.trim(),
      });
      setForgotMessage(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to process recovery request.');
    } finally {
      setBusy(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (resetPassword !== resetConfirm) {
      setError('New password and confirmation do not match.');
      return;
    }
    setBusy(true);
    try {
      await apiPost<{ reset: boolean }>('/api/auth/reset-password', {
        token: resetToken.trim(),
        password: resetPassword,
        confirmPassword: resetConfirm,
      });
      setNotice('Password reset complete. You may now sign in with your new credentials.');
      setView('signin');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset password.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await apiPost<{ verified: boolean }>('/api/auth/verify-email', { token: verifyToken.trim() });
      setNotice('Email address verified. Please sign in to access your workspace.');
      setView('signin');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Email verification failed.');
    } finally {
      setBusy(false);
    }
  };

  const pwStrength = evaluatePasswordStrength(regPassword);

  if (view === 'landing') {
    return (
      <div className="min-h-screen bg-[#07111F] command-grid-bg text-[#F2F6FC] flex flex-col">
        {/* Top Bar */}
        <header className="h-16 px-4 sm:px-8 border-b border-[#192B45] bg-[#07111F]/90 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-[#35D8FF]/15 border border-[#35D8FF]/40 flex items-center justify-center">
              <Zap className="w-5 h-5 text-[#35D8FF]" />
            </div>
            <div>
              <div className="text-base font-display font-bold tracking-tight text-[#F2F6FC]">EnergyMind AI</div>
              <div className="text-[11px] font-mono text-[#35D8FF]">Building Digital Twin & Energy Intelligence</div>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => switchView('signin')}
              className="px-4 py-2 rounded-lg border border-[#243B5C] bg-[#101C2E] hover:border-[#35D8FF]/50 text-xs font-medium text-[#D7E4F5] whitespace-nowrap shrink-0 cursor-pointer"
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => switchView('signup')}
              className="px-4 py-2 rounded-lg bg-[#35D8FF] hover:bg-[#5ee1ff] text-slate-950 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1.5"
            >
              Create Account
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </header>

        {/* Hero Section */}
        <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-8 py-12 lg:py-16 flex flex-col justify-center gap-12">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-7 space-y-6">
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#101C2E] border border-[#223754] text-xs font-mono text-[#35D8FF]">
                <Sparkles className="w-3.5 h-3.5" />
                AERO Adaptive Engine · Multi-Agent Intelligence
              </div>

              <h1 className="text-3xl sm:text-5xl font-display font-bold tracking-tight leading-tight text-[#F2F6FC]">
                Intelligence That Understands Every Unit of Energy.
              </h1>

              <p className="text-sm sm:text-base text-[#9AAEC9] leading-relaxed max-w-2xl">
                EnergyMind AI is an AI-powered Building Digital Twin and Energy Intelligence Platform. Coordinate specialized AI Agents, inspect multi-storey 3D architectural twins, forecast electricity demand, isolate off-schedule waste, and optimize HVAC operations without compromising occupant comfort.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => switchView('signin')}
                  className="px-6 py-3 rounded-xl bg-[#35D8FF] hover:bg-[#5ee1ff] text-slate-950 text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  {bootstrap && !bootstrap.hasConfiguredAccounts ? 'Initialize Researcher Workspace' : 'Launch Command Center'}
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => switchView('signup')}
                  className="px-6 py-3 rounded-xl bg-[#101C2E] hover:bg-[#172840] border border-[#243B5C] text-[#F2F6FC] text-sm font-medium cursor-pointer"
                >
                  Create New Account
                </button>
              </div>
            </div>

            {/* Architectural Orchestration Preview Card */}
            <div className="lg:col-span-5 p-5 rounded-2xl bg-[#101C2E]/95 border border-[#223754] space-y-4 shadow-2xl">
              <div className="flex items-center justify-between border-b border-[#1D2F4A] pb-3">
                <span className="text-xs font-semibold text-[#F2F6FC] inline-flex items-center gap-2">
                  <Network className="w-4 h-4 text-[#35D8FF]" />
                  Multi-Agent Orchestration Pipeline
                </span>
                <span className="text-[11px] font-mono text-[#35D6A0]">Evidence-Grounded</span>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="p-3 rounded-xl bg-[#132238] border border-[#35D6A0]/35 space-y-1">
                  <div className="font-semibold text-[#35D6A0]">Research Agent</div>
                  <div className="text-[11px] text-[#9AAEC9]">Audits datasets, provenance & building baseline</div>
                </div>
                <div className="p-3 rounded-xl bg-[#132238] border border-[#F6BE57]/35 space-y-1">
                  <div className="font-semibold text-[#F6BE57]">Analysis Agent</div>
                  <div className="text-[11px] text-[#9AAEC9]">Forecasts demand & scores anomaly residuals</div>
                </div>
                <div className="p-3 rounded-xl bg-[#132238] border border-[#438CFF]/35 space-y-1">
                  <div className="font-semibold text-[#438CFF]">Writing Agent</div>
                  <div className="text-[11px] text-[#9AAEC9]">Synthesizes technical briefs & exportable reports</div>
                </div>
                <div className="p-3 rounded-xl bg-[#132238] border border-[#A56CFF]/35 space-y-1">
                  <div className="font-semibold text-[#A56CFF]">Decision Agent</div>
                  <div className="text-[11px] text-[#9AAEC9]">Validates numbers & guards against unverified claims</div>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-[#0B1628] border border-[#1D2F4A] flex items-center justify-between text-[11px] text-[#9AAEC9]">
                <span>Supports Schools, Offices, Homes, Universities & Real CSVs</span>
                <ShieldCheck className="w-4 h-4 text-[#35D6A0] shrink-0" />
              </div>
            </div>
          </div>

          {/* Feature Pillars */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-5 rounded-xl bg-[#101C2E]/85 border border-[#1E314D] space-y-2">
              <Box className="w-5 h-5 text-[#35D8FF]" />
              <h2 className="text-sm font-semibold text-[#F2F6FC]">Architectural 3D Digital Twin</h2>
              <p className="text-xs text-[#9AAEC9] leading-relaxed">
                Explore multi-storey glass curtain-wall architecture with 7 visual modes, floor cutaway inspection, and direct zone-to-agent diagnosis.
              </p>
            </div>
            <div className="p-5 rounded-xl bg-[#101C2E]/85 border border-[#1E314D] space-y-2">
              <Cpu className="w-5 h-5 text-[#35D6A0]" />
              <h2 className="text-sm font-semibold text-[#F2F6FC]">AERO Adaptive Engine</h2>
              <p className="text-xs text-[#9AAEC9] leading-relaxed">
                Combines chronological ML demand forecasting, contextual Isolation Forest waste detection, and Context-Drift Gate (CDG) weight updates.
              </p>
            </div>
            <div className="p-5 rounded-xl bg-[#101C2E]/85 border border-[#1E314D] space-y-2">
              <Activity className="w-5 h-5 text-[#A56CFF]" />
              <h2 className="text-sm font-semibold text-[#F2F6FC]">Isolated Research Workspaces</h2>
              <p className="text-xs text-[#9AAEC9] leading-relaxed">
                Organize buildings, real CSV uploads, ablation benchmarks, and multi-agent audit logs inside private per-user projects.
              </p>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#07111F] command-grid-bg text-[#F2F6FC] flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md space-y-5">
        {/* Brand Header */}
        <div className="text-center space-y-2">
          <button
            type="button"
            onClick={() => switchView('landing')}
            className="inline-flex items-center gap-2.5 cursor-pointer group"
          >
            <div className="w-9 h-9 rounded-lg bg-[#35D8FF]/15 border border-[#35D8FF]/40 flex items-center justify-center">
              <Zap className="w-5 h-5 text-[#35D8FF]" />
            </div>
            <span className="text-xl font-display font-bold text-[#F2F6FC] group-hover:text-[#35D8FF] transition-colors">
              EnergyMind AI
            </span>
          </button>
          <p className="text-xs text-[#9AAEC9]">AI-Powered Building Digital Twin & Energy Intelligence</p>
        </div>

        {/* Auth Card */}
        <div className="p-6 rounded-2xl bg-[#101C2E]/95 border border-[#223754] shadow-2xl space-y-5 text-xs">
          {notice && (
            <div className="p-3 rounded-lg bg-[#35D6A0]/10 border border-[#35D6A0]/40 text-[#35D6A0] flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{notice}</span>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-lg bg-[#FF6A75]/10 border border-[#FF6A75]/45 text-[#FF6A75]">
              {error}
            </div>
          )}

          {view === 'signin' && (
            <div className="space-y-4">
              {bootstrap && !bootstrap.hasConfiguredAccounts && (
                <div className="flex gap-1.5 p-1 rounded-lg bg-[#0B1628] border border-[#1D2F4A]">
                  <button
                    type="button"
                    onClick={() => setClaimMode(true)}
                    className={`flex-1 py-1.5 rounded-md font-medium cursor-pointer ${
                      claimMode ? 'bg-[#35D8FF] text-slate-950 font-semibold' : 'text-[#9AAEC9]'
                    }`}
                  >
                    Initialize Workspace
                  </button>
                  <button
                    type="button"
                    onClick={() => setClaimMode(false)}
                    className={`flex-1 py-1.5 rounded-md font-medium cursor-pointer ${
                      !claimMode ? 'bg-[#35D8FF] text-slate-950 font-semibold' : 'text-[#9AAEC9]'
                    }`}
                  >
                    Standard Sign In
                  </button>
                </div>
              )}

              {bootstrap && !bootstrap.hasConfiguredAccounts && claimMode ? (
                <form onSubmit={handleClaimWorkspace} className="space-y-3.5">
                  <div>
                    <h2 className="text-base font-semibold text-[#F2F6FC]">Set Primary Researcher Password</h2>
                    <p className="text-[11px] text-[#9AAEC9] mt-1">
                      First-time setup for workspace{' '}
                      <span className="font-mono text-[#35D8FF]">{bootstrap.initialWorkspaceEmail}</span>. Choose a strong password to protect your buildings and datasets.
                    </p>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[#D7E4F5]">Create Password *</label>
                    <div className="relative">
                      <Lock className="w-3.5 h-3.5 text-[#6F84A4] absolute left-3 top-2.5" />
                      <input
                        type={showLoginPw ? 'text' : 'password'}
                        required
                        minLength={8}
                        value={claimPassword}
                        onChange={(e) => setClaimPassword(e.target.value)}
                        placeholder="Minimum 8 characters"
                        className="w-full pl-9 pr-9 py-2 rounded-lg bg-[#0B1628] border border-[#1D2F4A] text-[#F2F6FC] focus:outline-none focus:border-[#35D8FF]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowLoginPw((v) => !v)}
                        aria-label="Toggle password visibility"
                        className="absolute right-2.5 top-2.5 text-[#6F84A4] hover:text-[#F2F6FC] cursor-pointer"
                      >
                        {showLoginPw ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[#D7E4F5]">Confirm Password *</label>
                    <input
                      type={showLoginPw ? 'text' : 'password'}
                      required
                      minLength={8}
                      value={claimConfirm}
                      onChange={(e) => setClaimConfirm(e.target.value)}
                      placeholder="Re-enter password"
                      className="w-full px-3 py-2 rounded-lg bg-[#0B1628] border border-[#1D2F4A] text-[#F2F6FC] focus:outline-none focus:border-[#35D8FF]"
                    />
                  </div>

                  <label className="flex items-center gap-2 text-[#9AAEC9] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="accent-[#35D8FF]"
                    />
                    Keep session active on this device
                  </label>

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full py-2.5 rounded-lg bg-[#35D8FF] hover:bg-[#5ee1ff] text-slate-950 font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {busy ? 'Securing Workspace...' : 'Set Password & Enter Platform'}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleSignIn} className="space-y-3.5">
                  <div>
                    <h2 className="text-base font-semibold text-[#F2F6FC]">Sign In to EnergyMind AI</h2>
                    <p className="text-[11px] text-[#9AAEC9] mt-0.5">
                      Access your building digital twins, AERO models, and multi-agent workflows.
                    </p>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[#D7E4F5]">Email Address</label>
                    <div className="relative">
                      <Mail className="w-3.5 h-3.5 text-[#6F84A4] absolute left-3 top-2.5" />
                      <input
                        type="email"
                        required
                        value={loginEmail}
                        onChange={(e) => setLoginEmail(e.target.value)}
                        placeholder="you@organization.edu"
                        className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#0B1628] border border-[#1D2F4A] text-[#F2F6FC] focus:outline-none focus:border-[#35D8FF]"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <label className="text-[#D7E4F5]">Password</label>
                      <button
                        type="button"
                        onClick={() => switchView('forgot')}
                        className="text-[11px] text-[#35D8FF] hover:underline cursor-pointer"
                      >
                        Forgot Password?
                      </button>
                    </div>
                    <div className="relative">
                      <Lock className="w-3.5 h-3.5 text-[#6F84A4] absolute left-3 top-2.5" />
                      <input
                        type={showLoginPw ? 'text' : 'password'}
                        required
                        value={loginPassword}
                        onChange={(e) => setLoginPassword(e.target.value)}
                        placeholder="Enter your password"
                        className="w-full pl-9 pr-9 py-2 rounded-lg bg-[#0B1628] border border-[#1D2F4A] text-[#F2F6FC] focus:outline-none focus:border-[#35D8FF]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowLoginPw((v) => !v)}
                        aria-label="Toggle password visibility"
                        className="absolute right-2.5 top-2.5 text-[#6F84A4] hover:text-[#F2F6FC] cursor-pointer"
                      >
                        {showLoginPw ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>

                  <label className="flex items-center gap-2 text-[#9AAEC9] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="accent-[#35D8FF]"
                    />
                    Remember session (30 days)
                  </label>

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full py-2.5 rounded-lg bg-[#35D8FF] hover:bg-[#5ee1ff] text-slate-950 font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {busy ? 'Authenticating...' : 'Sign In'}
                  </button>
                </form>
              )}

              <div className="pt-3 border-t border-[#1D2F4A] flex items-center justify-between text-[11px] text-[#9AAEC9]">
                <span>New to EnergyMind AI?</span>
                <button
                  type="button"
                  onClick={() => switchView('signup')}
                  className="text-[#35D8FF] font-medium hover:underline cursor-pointer"
                >
                  Create Account
                </button>
              </div>
            </div>
          )}

          {view === 'signup' && (
            <form onSubmit={handleSignUp} className="space-y-3.5">
              <div>
                <h2 className="text-base font-semibold text-[#F2F6FC]">Create EnergyMind AI Account</h2>
                <p className="text-[11px] text-[#9AAEC9] mt-0.5">
                  Automatically provisions an isolated starter workspace and 3D building twin.
                </p>
              </div>

              <div className="space-y-1">
                <label className="text-[#D7E4F5]">Full Name *</label>
                <div className="relative">
                  <User className="w-3.5 h-3.5 text-[#6F84A4] absolute left-3 top-2.5" />
                  <input
                    type="text"
                    required
                    minLength={2}
                    value={regName}
                    onChange={(e) => setRegName(e.target.value)}
                    placeholder="Dr. Elena Vance"
                    className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#0B1628] border border-[#1D2F4A] text-[#F2F6FC] focus:outline-none focus:border-[#35D8FF]"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[#D7E4F5]">Email Address *</label>
                <div className="relative">
                  <Mail className="w-3.5 h-3.5 text-[#6F84A4] absolute left-3 top-2.5" />
                  <input
                    type="email"
                    required
                    value={regEmail}
                    onChange={(e) => setRegEmail(e.target.value)}
                    placeholder="researcher@institute.org"
                    className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#0B1628] border border-[#1D2F4A] text-[#F2F6FC] focus:outline-none focus:border-[#35D8FF]"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[#D7E4F5]">Password *</label>
                <div className="relative">
                  <Lock className="w-3.5 h-3.5 text-[#6F84A4] absolute left-3 top-2.5" />
                  <input
                    type={showRegPw ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="w-full pl-9 pr-9 py-2 rounded-lg bg-[#0B1628] border border-[#1D2F4A] text-[#F2F6FC] focus:outline-none focus:border-[#35D8FF]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowRegPw((v) => !v)}
                    aria-label="Toggle password visibility"
                    className="absolute right-2.5 top-2.5 text-[#6F84A4] hover:text-[#F2F6FC] cursor-pointer"
                  >
                    {showRegPw ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
                {/* Password Strength Meter */}
                <div className="pt-1 space-y-1">
                  <div className="grid grid-cols-4 gap-1 h-1.5">
                    {[1, 2, 3, 4].map((step) => (
                      <div
                        key={step}
                        className={`rounded-full ${
                          pwStrength.score >= step ? pwStrength.color : 'bg-[#1D2F4A]'
                        }`}
                      />
                    ))}
                  </div>
                  <div className="text-[10px] font-mono text-[#9AAEC9]">
                    Strength: <span className="text-[#F2F6FC]">{pwStrength.label}</span>
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[#D7E4F5]">Confirm Password *</label>
                <input
                  type={showRegPw ? 'text' : 'password'}
                  required
                  minLength={8}
                  value={regConfirm}
                  onChange={(e) => setRegConfirm(e.target.value)}
                  placeholder="Re-enter password"
                  className="w-full px-3 py-2 rounded-lg bg-[#0B1628] border border-[#1D2F4A] text-[#F2F6FC] focus:outline-none focus:border-[#35D8FF]"
                />
              </div>

              <label className="flex items-start gap-2 text-[11px] text-[#9AAEC9] cursor-pointer">
                <input
                  type="checkbox"
                  checked={acceptTerms}
                  onChange={(e) => setAcceptTerms(e.target.checked)}
                  className="accent-[#35D8FF] mt-0.5"
                />
                <span>
                  I agree to the EnergyMind AI Workspace Terms and acknowledge that simulated vs real telemetry remain strictly separated.
                </span>
              </label>

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 rounded-lg bg-[#35D8FF] hover:bg-[#5ee1ff] text-slate-950 font-semibold cursor-pointer disabled:opacity-50"
              >
                {busy ? 'Provisioning Workspace...' : 'Create Account'}
              </button>

              <div className="pt-3 border-t border-[#1D2F4A] flex items-center justify-between text-[11px] text-[#9AAEC9]">
                <span>Already have an account?</span>
                <button
                  type="button"
                  onClick={() => switchView('signin')}
                  className="text-[#35D8FF] font-medium hover:underline cursor-pointer"
                >
                  Sign In
                </button>
              </div>
            </form>
          )}

          {view === 'forgot' && (
            <form onSubmit={handleForgotPassword} className="space-y-4">
              <div>
                <h2 className="text-base font-semibold text-[#F2F6FC]">Forgot Password</h2>
                <p className="text-[11px] text-[#9AAEC9] mt-0.5">
                  Enter your account email to request a time-limited password recovery token.
                </p>
              </div>

              {forgotMessage && (
                <div className="p-3 rounded-lg bg-[#35D8FF]/10 border border-[#35D8FF]/35 text-[#D7E4F5]">
                  {forgotMessage}
                </div>
              )}

              <div className="space-y-1">
                <label className="text-[#D7E4F5]">Email Address</label>
                <input
                  type="email"
                  required
                  value={forgotEmail}
                  onChange={(e) => setForgotEmail(e.target.value)}
                  placeholder="you@organization.edu"
                  className="w-full px-3 py-2 rounded-lg bg-[#0B1628] border border-[#1D2F4A] text-[#F2F6FC] focus:outline-none focus:border-[#35D8FF]"
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 rounded-lg bg-[#35D8FF] hover:bg-[#5ee1ff] text-slate-950 font-semibold cursor-pointer disabled:opacity-50"
              >
                {busy ? 'Submitting...' : 'Request Recovery Token'}
              </button>

              <div className="pt-3 border-t border-[#1D2F4A] flex items-center justify-between text-[11px]">
                <button
                  type="button"
                  onClick={() => switchView('reset')}
                  className="text-[#35D8FF] hover:underline cursor-pointer"
                >
                  Have a reset token?
                </button>
                <button
                  type="button"
                  onClick={() => switchView('signin')}
                  className="text-[#9AAEC9] hover:text-[#F2F6FC] cursor-pointer"
                >
                  Back to Sign In
                </button>
              </div>
            </form>
          )}

          {view === 'reset' && (
            <form onSubmit={handleResetPassword} className="space-y-3.5">
              <div>
                <h2 className="text-base font-semibold text-[#F2F6FC]">Reset Password</h2>
                <p className="text-[11px] text-[#9AAEC9] mt-0.5">
                  Paste your recovery token and set a new password (minimum 8 characters).
                </p>
              </div>

              <div className="space-y-1">
                <label className="text-[#D7E4F5]">Recovery Token</label>
                <div className="relative">
                  <KeyRound className="w-3.5 h-3.5 text-[#6F84A4] absolute left-3 top-2.5" />
                  <input
                    type="text"
                    required
                    value={resetToken}
                    onChange={(e) => setResetToken(e.target.value)}
                    placeholder="Paste recovery token"
                    className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#0B1628] border border-[#1D2F4A] font-mono text-[#F2F6FC] focus:outline-none focus:border-[#35D8FF]"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[#D7E4F5]">New Password</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={resetPassword}
                  onChange={(e) => setResetPassword(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#0B1628] border border-[#1D2F4A] text-[#F2F6FC] focus:outline-none focus:border-[#35D8FF]"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[#D7E4F5]">Confirm New Password</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={resetConfirm}
                  onChange={(e) => setResetConfirm(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#0B1628] border border-[#1D2F4A] text-[#F2F6FC] focus:outline-none focus:border-[#35D8FF]"
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 rounded-lg bg-[#35D8FF] hover:bg-[#5ee1ff] text-slate-950 font-semibold cursor-pointer disabled:opacity-50"
              >
                {busy ? 'Updating Password...' : 'Confirm Password Reset'}
              </button>

              <div className="pt-2 text-right">
                <button
                  type="button"
                  onClick={() => switchView('signin')}
                  className="text-[11px] text-[#9AAEC9] hover:text-[#F2F6FC] cursor-pointer"
                >
                  Back to Sign In
                </button>
              </div>
            </form>
          )}

          {view === 'verify' && (
            <form onSubmit={handleVerifyEmail} className="space-y-4">
              <div>
                <h2 className="text-base font-semibold text-[#F2F6FC]">Verify Email Address</h2>
                <p className="text-[11px] text-[#9AAEC9] mt-0.5">
                  Enter the email verification token issued during account creation.
                </p>
              </div>

              <div className="space-y-1">
                <label className="text-[#D7E4F5]">Verification Token</label>
                <input
                  type="text"
                  required
                  value={verifyToken}
                  onChange={(e) => setVerifyToken(e.target.value)}
                  placeholder="Paste verification token"
                  className="w-full px-3 py-2 rounded-lg bg-[#0B1628] border border-[#1D2F4A] font-mono text-[#F2F6FC] focus:outline-none focus:border-[#35D8FF]"
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 rounded-lg bg-[#35D8FF] hover:bg-[#5ee1ff] text-slate-950 font-semibold cursor-pointer disabled:opacity-50"
              >
                {busy ? 'Verifying...' : 'Verify Email'}
              </button>

              <div className="pt-2 text-right">
                <button
                  type="button"
                  onClick={() => switchView('signin')}
                  className="text-[11px] text-[#9AAEC9] hover:text-[#F2F6FC] cursor-pointer"
                >
                  Back to Sign In
                </button>
              </div>
            </form>
          )}
        </div>

        <div className="flex items-center justify-center gap-4 text-[11px] text-[#6F84A4]">
          <button type="button" onClick={() => switchView('verify')} className="hover:text-[#9AAEC9] cursor-pointer">
            Verify Email
          </button>
          <span aria-hidden="true">·</span>
          <button type="button" onClick={() => switchView('reset')} className="hover:text-[#9AAEC9] cursor-pointer">
            Use Reset Token
          </button>
        </div>
      </div>
    </div>
  );
};
