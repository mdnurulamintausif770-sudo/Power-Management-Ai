import React, { useState } from 'react';
import {
  Bell,
  CheckCircle2,
  KeyRound,
  LogOut,
  MailCheck,
  Palette,
  Save,
  ShieldAlert,
  ShieldCheck,
  User,
} from 'lucide-react';
import { apiPost, apiPut } from '../lib/api';
import type { AuthUser, NotificationPreferences } from '../types';
import { AVATAR_PRESETS, UserAvatar } from './FeedbackUI';

interface ProfileAccountPageProps {
  user: AuthUser;
  initialTab: 'profile' | 'account';
  verificationTokenPreview?: string | null;
  onUserUpdated: (user: AuthUser) => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, message?: string) => void;
  onSignOut: () => void;
}

export const ProfileAccountPage: React.FC<ProfileAccountPageProps> = ({
  user,
  initialTab,
  verificationTokenPreview,
  onUserUpdated,
  onNotify,
  onSignOut,
}) => {
  const [tab, setTab] = useState<'profile' | 'account'>(initialTab);
  const [name, setName] = useState(user.name);
  const [avatarUrl, setAvatarUrl] = useState(user.avatar_url || 'preset:cyan-pulse');
  const [customAvatarUrl, setCustomAvatarUrl] = useState(
    user.avatar_url?.startsWith('http') ? user.avatar_url : ''
  );
  const [theme, setTheme] = useState<'dark' | 'midnight'>(user.preferred_theme);
  const [prefs, setPrefs] = useState<NotificationPreferences>(user.notification_prefs);
  const [savingProfile, setSavingProfile] = useState(false);

  // Email verification state
  const [verifyTokenInput, setVerifyTokenInput] = useState(verificationTokenPreview ?? '');
  const [verifying, setVerifying] = useState(false);

  // Change password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const effectiveAvatar = customAvatarUrl.trim() ? customAvatarUrl.trim() : avatarUrl;
      const res = await apiPut<{ user: AuthUser }>('/api/auth/profile', {
        name: name.trim(),
        avatar_url: effectiveAvatar,
        preferred_theme: theme,
        notification_prefs: prefs,
      });
      onUserUpdated(res.user);
      onNotify('success', 'Profile Updated', 'Your display name, avatar, and preferences have been saved.');
    } catch (err) {
      onNotify('error', 'Update Failed', err instanceof Error ? err.message : 'Unable to save profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleResendVerification = async () => {
    setVerifying(true);
    try {
      const res = await apiPost<{ sent: boolean; verificationTokenPreview?: string }>(
        '/api/auth/resend-verification'
      );
      if (res.verificationTokenPreview) {
        setVerifyTokenInput(res.verificationTokenPreview);
      }
      onNotify('info', 'Verification Token Issued', 'Enter the verification token below to confirm your email.');
    } catch (err) {
      onNotify('error', 'Verification Error', err instanceof Error ? err.message : 'Failed to issue token.');
    } finally {
      setVerifying(false);
    }
  };

  const handleConfirmEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifyTokenInput.trim()) return;
    setVerifying(true);
    try {
      const res = await apiPost<{ verified: boolean; user: AuthUser }>('/api/auth/verify-email', {
        token: verifyTokenInput.trim(),
      });
      onUserUpdated(res.user);
      setVerifyTokenInput('');
      onNotify('success', 'Email Verified', 'Your email address is now verified.');
    } catch (err) {
      onNotify('error', 'Verification Failed', err instanceof Error ? err.message : 'Invalid token.');
    } finally {
      setVerifying(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      onNotify('error', 'Password Mismatch', 'New password and confirmation do not match.');
      return;
    }
    setSavingPassword(true);
    try {
      await apiPut('/api/auth/password', {
        currentPassword,
        newPassword,
        confirmPassword,
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onNotify('success', 'Password Updated', 'Your password was changed and other sessions were revoked.');
    } catch (err) {
      onNotify('error', 'Password Update Failed', err instanceof Error ? err.message : 'Check current password.');
    } finally {
      setSavingPassword(false);
    }
  };

  return (
    <div className="max-w-4xl space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#1D2F4A]">
        <div className="flex items-center gap-3.5">
          <UserAvatar name={name || user.name} avatarUrl={customAvatarUrl || avatarUrl} size="lg" />
          <div>
            <h1 className="text-xl font-semibold text-[#F2F6FC]">{user.name}</h1>
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#9AAEC9] mt-0.5">
              <span className="font-mono">{user.email}</span>
              <span aria-hidden="true">·</span>
              {user.email_verified ? (
                <span className="inline-flex items-center gap-1 text-[#35D6A0] font-mono">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Verified
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[#F6BE57] font-mono">
                  <ShieldAlert className="w-3.5 h-3.5" />
                  Verification Pending
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex p-1 rounded-lg bg-[#101C2E] border border-[#1D2F4A] text-xs">
            <button
              type="button"
              onClick={() => setTab('profile')}
              className={`px-3 py-1.5 rounded-md font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                tab === 'profile' ? 'bg-[#35D8FF] text-slate-950 font-semibold' : 'text-[#9AAEC9] hover:text-[#F2F6FC]'
              }`}
            >
              <User className="w-3.5 h-3.5" />
              User Profile
            </button>
            <button
              type="button"
              onClick={() => setTab('account')}
              className={`px-3 py-1.5 rounded-md font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                tab === 'account' ? 'bg-[#35D8FF] text-slate-950 font-semibold' : 'text-[#9AAEC9] hover:text-[#F2F6FC]'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              Account Security
            </button>
          </div>
        </div>
      </div>

      {/* Email Verification Banner if pending */}
      {!user.email_verified && (
        <form
          onSubmit={handleConfirmEmail}
          className="p-4 rounded-xl bg-[#101C2E] border border-[#F6BE57]/40 space-y-3 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[#F6BE57] font-semibold">
              <MailCheck className="w-4 h-4" />
              Verify Your Email Address
            </div>
            <button
              type="button"
              onClick={() => void handleResendVerification()}
              disabled={verifying}
              className="px-2.5 py-1 rounded bg-[#172840] border border-[#243B5C] text-[#35D8FF] hover:border-[#35D8FF]/50 cursor-pointer"
            >
              Generate Verification Token
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={verifyTokenInput}
              onChange={(e) => setVerifyTokenInput(e.target.value)}
              placeholder="Paste verification token"
              className="flex-1 min-w-[220px] px-3 py-2 rounded-lg bg-[#0B1628] border border-[#1D2F4A] font-mono text-[#F2F6FC]"
            />
            <button
              type="submit"
              disabled={verifying || !verifyTokenInput.trim()}
              className="px-4 py-2 rounded-lg bg-[#35D6A0] text-slate-950 font-semibold hover:bg-[#52e3b2] disabled:opacity-50 cursor-pointer"
            >
              Confirm Verification
            </button>
          </div>
        </form>
      )}

      {tab === 'profile' ? (
        <form onSubmit={handleSaveProfile} className="space-y-5 text-xs">
          {/* Identity & Avatar */}
          <div className="p-5 rounded-xl bg-[#101C2E] border border-[#1D2F4A] space-y-4">
            <h2 className="text-sm font-semibold text-[#F2F6FC]">Identity & Avatar</h2>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-[#D7E4F5]">Full Name</label>
                <input
                  type="text"
                  required
                  minLength={2}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#0B1628] border border-[#1D2F4A] text-[#F2F6FC] focus:outline-none focus:border-[#35D8FF]"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[#D7E4F5]">Account Email (Verified Identity)</label>
                <input
                  type="email"
                  disabled
                  value={user.email}
                  className="w-full px-3 py-2 rounded-lg bg-[#0B1628]/60 border border-[#1D2F4A] text-[#6F84A4] cursor-not-allowed"
                />
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-[#D7E4F5] block">Select Command Center Avatar</label>
              <div className="flex flex-wrap items-center gap-3">
                {AVATAR_PRESETS.map((p) => {
                  const selected = !customAvatarUrl.trim() && avatarUrl === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setCustomAvatarUrl('');
                        setAvatarUrl(p.id);
                      }}
                      className={`p-2 rounded-xl border flex items-center gap-2 cursor-pointer ${
                        selected
                          ? 'bg-[#172840] border-[#35D8FF] text-[#F2F6FC]'
                          : 'bg-[#0B1628] border-[#1D2F4A] text-[#9AAEC9] hover:border-[#243B5C]'
                      }`}
                    >
                      <UserAvatar name={name || user.name} avatarUrl={p.id} size="sm" />
                      <span>{p.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[#D7E4F5]">Custom Avatar Image URL (Optional HTTPS)</label>
              <input
                type="url"
                value={customAvatarUrl}
                onChange={(e) => setCustomAvatarUrl(e.target.value)}
                placeholder="https://example.com/avatar.png"
                className="w-full px-3 py-2 rounded-lg bg-[#0B1628] border border-[#1D2F4A] text-[#F2F6FC] focus:outline-none focus:border-[#35D8FF]"
              />
            </div>
          </div>

          {/* Theme & Notification Preferences */}
          <div className="p-5 rounded-xl bg-[#101C2E] border border-[#1D2F4A] space-y-4">
            <h2 className="text-sm font-semibold text-[#F2F6FC] inline-flex items-center gap-2">
              <Palette className="w-4 h-4 text-[#35D8FF]" />
              Interface & Notification Preferences
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setTheme('dark')}
                className={`p-3 rounded-xl border text-left cursor-pointer ${
                  theme === 'dark' ? 'bg-[#172840] border-[#35D8FF]' : 'bg-[#0B1628] border-[#1D2F4A]'
                }`}
              >
                <div className="font-semibold text-[#F2F6FC]">Deep Midnight Navy</div>
                <div className="text-[11px] text-[#9AAEC9] mt-0.5">Standard command center surface contrast</div>
              </button>
              <button
                type="button"
                onClick={() => setTheme('midnight')}
                className={`p-3 rounded-xl border text-left cursor-pointer ${
                  theme === 'midnight' ? 'bg-[#172840] border-[#35D8FF]' : 'bg-[#0B1628] border-[#1D2F4A]'
                }`}
              >
                <div className="font-semibold text-[#F2F6FC]">Obsidian Slate</div>
                <div className="text-[11px] text-[#9AAEC9] mt-0.5">Higher-contrast dark backdrop for 3D visualization</div>
              </button>
            </div>

            <div className="space-y-2.5 pt-2">
              <div className="text-[#D7E4F5] font-medium inline-flex items-center gap-1.5">
                <Bell className="w-3.5 h-3.5 text-[#35D8FF]" />
                Alert Subscriptions
              </div>
              {(
                [
                  { key: 'anomalyAlerts', label: 'Anomaly & Off-Schedule Waste Alerts' },
                  { key: 'driftEvents', label: 'AERO Context-Drift Gate (CDG) Notifications' },
                  { key: 'workflowReports', label: 'Multi-Agent Workflow Completion Summaries' },
                  { key: 'emailDigest', label: 'Weekly Energy Benchmark Digest' },
                ] as const
              ).map((item) => (
                <label key={item.key} className="flex items-center gap-2.5 text-[#9AAEC9] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={prefs[item.key]}
                    onChange={(e) => setPrefs({ ...prefs, [item.key]: e.target.checked })}
                    className="accent-[#35D8FF]"
                  />
                  <span>{item.label}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingProfile}
              className="px-5 py-2.5 rounded-lg bg-[#35D8FF] hover:bg-[#5ee1ff] text-slate-950 font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {savingProfile ? 'Saving...' : 'Save Profile Preferences'}
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-5 text-xs">
          <form
            onSubmit={handleChangePassword}
            className="p-5 rounded-xl bg-[#101C2E] border border-[#1D2F4A] space-y-4"
          >
            <h2 className="text-sm font-semibold text-[#F2F6FC] inline-flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#35D6A0]" />
              Change Account Password
            </h2>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="space-y-1">
                <label className="text-[#D7E4F5]">Current Password</label>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#0B1628] border border-[#1D2F4A] text-[#F2F6FC]"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[#D7E4F5]">New Password (min 8 chars)</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#0B1628] border border-[#1D2F4A] text-[#F2F6FC]"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[#D7E4F5]">Confirm New Password</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#0B1628] border border-[#1D2F4A] text-[#F2F6FC]"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingPassword}
                className="px-4 py-2 rounded-lg bg-[#35D8FF] hover:bg-[#5ee1ff] text-slate-950 font-semibold cursor-pointer disabled:opacity-50"
              >
                {savingPassword ? 'Updating...' : 'Update Password'}
              </button>
            </div>
          </form>

          <div className="p-5 rounded-xl bg-[#101C2E] border border-[#1D2F4A] flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-[#F2F6FC]">Active Session Control</h3>
              <p className="text-[#9AAEC9] mt-0.5">
                Sign out from this browser and revoke your active session token on the server.
              </p>
            </div>
            <button
              type="button"
              onClick={onSignOut}
              className="px-4 py-2 rounded-lg bg-[#FF6A75]/15 border border-[#FF6A75]/45 text-[#FF6A75] hover:bg-[#FF6A75]/25 font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              Sign Out
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
