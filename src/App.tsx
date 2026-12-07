import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  Box,
  Building2,
  ChevronDown,
  Clock,
  Cpu,
  Database,
  FileText,
  FlaskConical,
  FolderKanban,
  HelpCircle,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  Microscope,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  ScrollText,
  Search,
  Settings,
  ShieldAlert,
  Sparkles,
  TrendingUp,
  User,
  UserCog,
  X,
  Zap,
} from 'lucide-react';
import {
  apiGet,
  apiPost,
  setAuthToken,
  setUnauthorizedHandler,
} from './lib/api';
import type {
  AeroEngineStatus,
  AnomalyRecord,
  AuthUser,
  Building,
  BuildingType,
  Dataset,
  LearningEvent,
  NavSection,
  Project,
} from './types';
import { AuthPages } from './components/AuthPages';
import { ProfileAccountPage } from './components/ProfileAccountPage';
import { OrchestrationDashboardPage } from './components/OrchestrationDashboardPage';
import { ProjectsPage } from './components/ProjectsPage';
import { ActivityLogsPage } from './components/ActivityLogsPage';
import { CommandCenterPage } from './components/CommandCenterPage';
import { Explorer3DPage } from './components/Explorer3DPage';
import { AgentCenterPage } from './components/AgentCenterPage';
import { OverviewPage } from './components/OverviewPage';
import { AssistantPage } from './components/AssistantPage';
import { AnalyticsPage } from './components/AnalyticsPage';
import { ForecastPage } from './components/ForecastPage';
import { WastePage } from './components/WastePage';
import { OptimizerPage } from './components/OptimizerPage';
import { SimulatorPage } from './components/SimulatorPage';
import { DatasetsPage } from './components/DatasetsPage';
import { ResearchLabPage } from './components/ResearchLabPage';
import { ReportsPage } from './components/ReportsPage';
import { SettingsPage } from './components/SettingsPage';
import { SourceOriginLabel } from './components/SourceBadge';
import {
  HelpSupportModal,
  ToastStack,
  UserAvatar,
  type ToastItem,
} from './components/FeedbackUI';

const PRIMARY_NAV_ITEMS: { id: NavSection; label: string; Icon: React.FC<{ className?: string }> }[] = [
  { id: 'dashboard', label: 'Dashboard', Icon: LayoutDashboard },
  { id: 'projects', label: 'Projects', Icon: FolderKanban },
  { id: 'agents', label: 'AI Agents', Icon: Network },
  { id: 'analytics', label: 'Energy Analytics', Icon: BarChart3 },
  { id: 'twin', label: '3D Digital Twin', Icon: Box },
  { id: 'optimizer', label: 'AERO Optimizer', Icon: Activity },
  { id: 'forecast', label: 'Demand Forecast', Icon: TrendingUp },
  { id: 'waste', label: 'Waste Detection', Icon: ShieldAlert },
  { id: 'simulator', label: 'Building Simulator', Icon: FlaskConical },
  { id: 'datasets', label: 'Dataset Manager', Icon: Database },
  { id: 'research', label: 'Research Lab', Icon: Microscope },
  { id: 'reports', label: 'Reports', Icon: FileText },
  { id: 'activity', label: 'Activity Logs', Icon: ScrollText },
  { id: 'settings', label: 'Settings', Icon: Settings },
];

const AERO_STATUS_STYLES: Record<AeroEngineStatus, string> = {
  Initializing: 'text-[#9BB0CE] border-[#1C3049] bg-[#101C2E]',
  Learning: 'text-[#438CFF] border-[#438CFF]/40 bg-[#438CFF]/10',
  Monitoring: 'text-[#35D6A0] border-[#35D6A0]/40 bg-[#35D6A0]/10',
  Optimizing: 'text-[#35D8FF] border-[#35D8FF]/40 bg-[#35D8FF]/10',
  'Model Update Required': 'text-[#F6BE57] border-[#F6BE57]/45 bg-[#F6BE57]/10',
};

interface SearchResponse {
  projects: { id: number; name: string; building_type: string; status: string }[];
  buildings: { id: number; name: string; building_type: string; project_id: number | null; location: string }[];
  zones: { id: number; building_id: number; floor_number: number; room_code: string; room_name: string; building_name: string }[];
  datasets: { id: number; building_id: number; name: string; source_type: string }[];
  agents: { agent_id: string; name: string; role: string }[];
}

export default function App() {
  // Authentication State
  const [authChecking, setAuthChecking] = useState(true);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [verificationPreview, setVerificationPreview] = useState<string | null>(null);

  // Navigation & Shell Layout State
  const [activeNav, setActiveNav] = useState<NavSection>('dashboard');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);

  // Workspace State
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<number | null>(null);
  const [buildings, setBuildings] = useState<Building[]>([]);
  const [selectedBuildingId, setSelectedBuildingId] = useState<number | null>(null);
  const [pendingZoneId, setPendingZoneId] = useState<number | null>(null);

  // Global Search State
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResponse | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const searchBoxRef = useRef<HTMLDivElement>(null);

  // Telemetry & Status
  const [animationsEnabled, setAnimationsEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return true;
    return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  const [aeroStatus, setAeroStatus] = useState<AeroEngineStatus>('Initializing');
  const [activeDatasetMeta, setActiveDatasetMeta] = useState<Dataset | null>(null);
  const [latestTimestamp, setLatestTimestamp] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<{
    anomalies: AnomalyRecord[];
    events: LearningEvent[];
  }>({ anomalies: [], events: [] });

  // Toast Notifications
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const pushToast = useCallback((type: ToastItem['type'], title: string, message?: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, type, title, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  // New Building Modal
  const [showNewBuildingModal, setShowNewBuildingModal] = useState(false);
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState<BuildingType>('office');
  const [newArea, setNewArea] = useState(4500);
  const [newOpStart, setNewOpStart] = useState(8);
  const [newOpEnd, setNewOpEnd] = useState(18);
  const [newEssentialFloor, setNewEssentialFloor] = useState(25);
  const [creatingBuilding, setCreatingBuilding] = useState(false);

  // Session restoration & 401 handler
  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuthUser(null);
      setProjects([]);
      setBuildings([]);
      setSelectedBuildingId(null);
      setActiveProjectId(null);
    });

    apiGet<{ user: AuthUser }>('/api/auth/me')
      .then((res) => {
        setAuthUser(res.user);
      })
      .catch(() => {
        setAuthUser(null);
      })
      .finally(() => {
        setAuthChecking(false);
      });
  }, []);

  // Load workspace projects & buildings
  const loadWorkspace = useCallback(
    async (preferProjectId?: number, preferBuildingId?: number) => {
      if (!authUser) return;
      const [projRes, bldgRes] = await Promise.all([
        apiGet<{ projects: Project[] }>('/api/projects'),
        apiGet<{ buildings: Building[] }>('/api/buildings'),
      ]);
      setProjects(projRes.projects);
      setBuildings(bldgRes.buildings);

      const activeProj =
        projRes.projects.find((p) => p.id === (preferProjectId ?? activeProjectId)) ??
        projRes.projects.find((p) => p.status === 'active') ??
        projRes.projects[0] ??
        null;
      setActiveProjectId(activeProj?.id ?? null);

      const projectBuildings = activeProj
        ? bldgRes.buildings.filter((b) => (b as Building & { project_id?: number | null }).project_id === activeProj.id)
        : bldgRes.buildings;
      const candidatePool = projectBuildings.length > 0 ? projectBuildings : bldgRes.buildings;

      const resolvedBldg =
        candidatePool.find((b) => b.id === (preferBuildingId ?? selectedBuildingId)) ??
        candidatePool.find((b) => b.id === activeProj?.active_building_id) ??
        candidatePool[0] ??
        null;
      setSelectedBuildingId(resolvedBldg?.id ?? null);
    },
    [authUser, activeProjectId, selectedBuildingId]
  );

  useEffect(() => {
    if (authUser) {
      void loadWorkspace();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authUser?.id]);

  // Switch active building automatically if project changes
  const handleSelectProject = (projectId: number) => {
    setActiveProjectId(projectId);
    const matching = buildings.filter(
      (b) => (b as Building & { project_id?: number | null }).project_id === projectId
    );
    const proj = projects.find((p) => p.id === projectId);
    const targetBldg =
      matching.find((b) => b.id === proj?.active_building_id) ?? matching[0] ?? buildings[0] ?? null;
    if (targetBldg) setSelectedBuildingId(targetBldg.id);
  };

  // Sync AERO status & alerts
  useEffect(() => {
    if (!authUser) return;
    const bParam = selectedBuildingId ? `?buildingId=${selectedBuildingId}` : '';
    let cancelled = false;

    const syncStatus = async () => {
      try {
        const [statusRes, ovRes] = await Promise.all([
          apiGet<{ status: AeroEngineStatus }>(`/api/aero/status${bParam}`),
          apiGet<{
            dataset?: Dataset | null;
            anomalies?: AnomalyRecord[];
            learningEvents?: LearningEvent[];
          }>(`/api/overview${bParam}`),
        ]);
        if (!cancelled) {
          setAeroStatus(statusRes.status);
          setActiveDatasetMeta(ovRes.dataset ?? null);
          setLatestTimestamp(ovRes.dataset?.end_timestamp ?? null);
          setNotifications({
            anomalies: ovRes.anomalies ?? [],
            events: ovRes.learningEvents ?? [],
          });
        }
      } catch {
        // Keep last verified status
      }
    };

    void syncStatus();
    return () => {
      cancelled = true;
    };
  }, [authUser, selectedBuildingId, activeNav]);

  // Debounced cross-app search
  useEffect(() => {
    if (!authUser || !searchQuery.trim()) {
      setSearchResults(null);
      return;
    }
    const timer = setTimeout(() => {
      setSearching(true);
      apiGet<SearchResponse>(`/api/search?q=${encodeURIComponent(searchQuery.trim())}`)
        .then((res) => {
          setSearchResults(res);
          setSearchOpen(true);
        })
        .catch(() => {
          setSearchResults(null);
        })
        .finally(() => setSearching(false));
    }, 220);
    return () => clearTimeout(timer);
  }, [authUser, searchQuery]);

  // Close search dropdown on outside click
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  const handleSignOut = async () => {
    try {
      await apiPost('/api/auth/logout');
    } catch {
      // Clear local session regardless
    }
    setAuthToken(null);
    setAuthUser(null);
    setUserMenuOpen(false);
    setProjects([]);
    setBuildings([]);
    setSelectedBuildingId(null);
    pushToast('info', 'Signed Out', 'Your EnergyMind AI session has ended.');
  };

  const handleCreateBuilding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setCreatingBuilding(true);
    try {
      const res = await apiPost<{ building: Building }>('/api/buildings', {
        name: newName.trim(),
        building_type: newType,
        area_sqm: newArea,
        operating_start_hour: newOpStart,
        operating_end_hour: newOpEnd,
        essential_load_floor_kw: newEssentialFloor,
        project_id: activeProjectId,
      });
      setShowNewBuildingModal(false);
      setNewName('');
      await loadWorkspace(activeProjectId ?? undefined, res.building.id);
      pushToast('success', 'Building Added', `${res.building.name} provisioned in active project.`);
    } catch (err) {
      pushToast('error', 'Failed to Create Building', err instanceof Error ? err.message : undefined);
    } finally {
      setCreatingBuilding(false);
    }
  };

  const handleNavClick = (id: NavSection) => {
    setActiveNav(id);
    setMobileMenuOpen(false);
    setNotificationsOpen(false);
    setUserMenuOpen(false);
  };

  if (authChecking) {
    return (
      <div className="min-h-screen bg-[#07111F] midnight-theme-bg flex flex-col items-center justify-center gap-3 text-xs text-[#9BB0CE]">
        <Loader2 className="w-7 h-7 animate-spin text-[#35D8FF]" />
        <span>Verifying EnergyMind AI Session...</span>
      </div>
    );
  }

  if (!authUser) {
    return (
      <>
        <AuthPages
          onAuthenticated={(user, token, previewToken) => {
            setAuthToken(token);
            setAuthUser(user);
            if (previewToken) setVerificationPreview(previewToken);
            setActiveNav('dashboard');
            pushToast('success', `Welcome, ${user.name}`, 'EnergyMind AI workspace initialized.');
          }}
        />
        <ToastStack toasts={toasts} onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))} />
      </>
    );
  }

  const scopedBuildings = activeProjectId
    ? buildings.filter((b) => (b as Building & { project_id?: number | null }).project_id === activeProjectId)
    : buildings;
  const selectableBuildings = scopedBuildings.length > 0 ? scopedBuildings : buildings;
  const activeBuilding = buildings.find((b) => b.id === selectedBuildingId) ?? selectableBuildings[0] ?? null;

  const visibleAnomalies = authUser.notification_prefs?.anomalyAlerts === false ? [] : notifications.anomalies;
  const visibleEvents = authUser.notification_prefs?.driftEvents === false ? [] : notifications.events;
  const totalAlertCount =
    visibleAnomalies.filter((a) => a.classification === 'waste').length +
    visibleEvents.filter((e) => e.event_type === 'cdg_drift_detected').length;

  const totalSearchHits = searchResults
    ? searchResults.projects.length +
      searchResults.buildings.length +
      searchResults.zones.length +
      searchResults.datasets.length +
      searchResults.agents.length
    : 0;

  return (
    <div
      className={`min-h-screen ${
        authUser.preferred_theme === 'dark' ? 'bg-[#04070D] command-grid-bg' : 'bg-[#07111F] midnight-theme-bg'
      } text-[#F2F6FF] flex ${animationsEnabled ? '' : 'reduce-motion'}`}
    >
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 bg-black/70 z-40 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Collapsible Left Command Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-50 h-screen bg-[#0B1628]/95 border-r border-[#1C3049] flex flex-col transition-all duration-200 no-print ${
          sidebarCollapsed ? 'lg:w-[70px]' : 'lg:w-[244px]'
        } ${mobileMenuOpen ? 'translate-x-0 w-[244px]' : '-translate-x-full lg:translate-x-0'}`}
      >
        {/* Brand Identity */}
        <div className="h-14 px-3.5 border-b border-[#1C3049] flex items-center justify-between gap-2">
          <div className={`flex items-center gap-2.5 min-w-0 ${sidebarCollapsed ? 'lg:justify-center lg:w-full' : ''}`}>
            <div className="w-8 h-8 rounded-lg bg-[#35D8FF]/15 border border-[#35D8FF]/40 flex items-center justify-center shrink-0">
              <Zap className="w-4 h-4 text-[#35D8FF]" />
            </div>
            {(!sidebarCollapsed || mobileMenuOpen) && (
              <div className="min-w-0">
                <div className="text-sm font-display font-bold tracking-tight text-[#F2F6FF] truncate">
                  Power Management Ai
                </div>
                <div className="text-[10px] text-[#35D8FF] font-mono truncate">
                  Digital Twin Command
                </div>
              </div>
            )}
          </div>

          <button
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation"
            className="lg:hidden p-1 text-[#9BB0CE] hover:text-[#F2F6FF]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 14 Primary Navigation Items */}
        <nav className="flex-1 overflow-y-auto overflow-x-visible px-2 py-2.5 space-y-0.5">
          {PRIMARY_NAV_ITEMS.map(({ id, label, Icon }) => {
            const active =
              activeNav === id ||
              (id === 'twin' && activeNav === 'explorer') ||
              (id === 'dashboard' && activeNav === 'command');
            return (
              <button
                key={id}
                onClick={() => handleNavClick(id)}
                title={label}
                aria-label={label}
                className={`group relative w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#35D8FF]/16 text-[#35D8FF] border border-[#35D8FF]/40'
                    : 'text-[#9BB0CE] hover:text-[#F2F6FF] hover:bg-[#132238] border border-transparent'
                } ${sidebarCollapsed ? 'lg:justify-center lg:px-0' : ''}`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#35D8FF]' : 'text-[#9BB0CE] group-hover:text-[#35D8FF]'}`} />
                {(!sidebarCollapsed || mobileMenuOpen) && <span className="truncate">{label}</span>}
                {sidebarCollapsed && !mobileMenuOpen && (
                  <span className="pointer-events-none hidden lg:group-hover:block fixed left-[76px] z-50 px-2.5 py-1 rounded-md bg-[#101C2E] border border-[#35D8FF]/40 text-xs text-[#F2F6FF] shadow-lg whitespace-nowrap">
                    {label}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Bottom Utility Links: Help, Profile, Account Settings, Sign Out + Collapse */}
        <div className="p-2 border-t border-[#1C3049] space-y-0.5">
          <button
            onClick={() => setHelpOpen(true)}
            title="Help & Support"
            className={`w-full flex items-center gap-3 px-2.5 py-1.5 rounded-lg text-xs text-[#9BB0CE] hover:text-[#F2F6FF] hover:bg-[#132238] cursor-pointer ${
              sidebarCollapsed ? 'lg:justify-center lg:px-0' : ''
            }`}
          >
            <HelpCircle className="w-4 h-4 shrink-0" />
            {(!sidebarCollapsed || mobileMenuOpen) && <span>Help & Support</span>}
          </button>

          <button
            onClick={() => handleNavClick('profile')}
            title="User Profile"
            className={`w-full flex items-center gap-3 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer ${
              activeNav === 'profile'
                ? 'bg-[#35D8FF]/16 text-[#35D8FF]'
                : 'text-[#9BB0CE] hover:text-[#F2F6FF] hover:bg-[#132238]'
            } ${sidebarCollapsed ? 'lg:justify-center lg:px-0' : ''}`}
          >
            <User className="w-4 h-4 shrink-0" />
            {(!sidebarCollapsed || mobileMenuOpen) && <span>User Profile</span>}
          </button>

          <button
            onClick={() => handleNavClick('account')}
            title="Account Settings"
            className={`w-full flex items-center gap-3 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer ${
              activeNav === 'account'
                ? 'bg-[#35D8FF]/16 text-[#35D8FF]'
                : 'text-[#9BB0CE] hover:text-[#F2F6FF] hover:bg-[#132238]'
            } ${sidebarCollapsed ? 'lg:justify-center lg:px-0' : ''}`}
          >
            <UserCog className="w-4 h-4 shrink-0" />
            {(!sidebarCollapsed || mobileMenuOpen) && <span>Account Settings</span>}
          </button>

          <button
            onClick={() => void handleSignOut()}
            title="Sign Out"
            className={`w-full flex items-center gap-3 px-2.5 py-1.5 rounded-lg text-xs text-[#FF6A75] hover:bg-[#FF6A75]/10 cursor-pointer ${
              sidebarCollapsed ? 'lg:justify-center lg:px-0' : ''
            }`}
          >
            <LogOut className="w-4 h-4 shrink-0" />
            {(!sidebarCollapsed || mobileMenuOpen) && <span>Sign Out</span>}
          </button>

          <button
            onClick={() => setSidebarCollapsed((c) => !c)}
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="hidden lg:flex w-full mt-1 py-1.5 px-2 text-xs text-[#647A9B] hover:text-[#35D8FF] hover:bg-[#132238] rounded-lg items-center justify-center gap-2 cursor-pointer"
          >
            {sidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
            {!sidebarCollapsed && <span>Collapse Rail</span>}
          </button>
        </div>
      </aside>

      {/* Main Content Workspace */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Compact Top Command Bar */}
        <header className="sticky top-0 z-30 h-14 px-3 sm:px-5 bg-[#0B1628]/95 border-b border-[#1C3049] flex items-center justify-between gap-2.5 no-print">
          {/* Left: Mobile Trigger + Live Cross-App Search */}
          <div className="flex items-center gap-2.5 min-w-0 flex-1 max-w-xl">
            <button
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open menu"
              className="lg:hidden p-1.5 text-[#9BB0CE] hover:text-[#F2F6FF] rounded-lg border border-[#1C3049]"
            >
              <Menu className="w-4 h-4" />
            </button>

            <div ref={searchBoxRef} className="relative flex-1 max-w-sm">
              <Search className="w-3.5 h-3.5 text-[#647A9B] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                aria-label="Search projects, buildings, zones, datasets, agents"
                value={searchQuery}
                onFocus={() => searchResults && setSearchOpen(true)}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search projects, zones, datasets..."
                className="w-full pl-8 pr-7 py-1.5 bg-[#07111F] border border-[#1C3049] rounded-lg text-xs text-[#F2F6FF] placeholder:text-[#647A9B] focus:outline-none focus:border-[#35D8FF]"
              />
              {searching && (
                <Loader2 className="w-3 h-3 animate-spin text-[#35D8FF] absolute right-2.5 top-1/2 -translate-y-1/2" />
              )}

              {searchOpen && searchResults && searchQuery.trim() && (
                <div className="absolute left-0 right-0 mt-1.5 bg-[#101C2E] border border-[#1C3049] rounded-xl shadow-2xl p-2 z-50 max-h-80 overflow-y-auto text-xs space-y-2">
                  {totalSearchHits === 0 ? (
                    <div className="p-2 text-[#9BB0CE]">No matches in workspace for "{searchQuery}".</div>
                  ) : (
                    <>
                      {searchResults.projects.length > 0 && (
                        <div>
                          <div className="px-2 py-1 text-[10px] font-mono uppercase text-[#647A9B]">Projects</div>
                          {searchResults.projects.map((p) => (
                            <button
                              key={`sp-${p.id}`}
                              onClick={() => {
                                handleSelectProject(p.id);
                                setActiveNav('projects');
                                setSearchOpen(false);
                              }}
                              className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-[#172840] flex items-center justify-between cursor-pointer"
                            >
                              <span className="text-[#F2F6FF] truncate">{p.name}</span>
                              <span className="text-[10px] font-mono text-[#35D8FF] capitalize">{p.building_type}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {searchResults.buildings.length > 0 && (
                        <div>
                          <div className="px-2 py-1 text-[10px] font-mono uppercase text-[#647A9B]">Buildings</div>
                          {searchResults.buildings.map((b) => (
                            <button
                              key={`sb-${b.id}`}
                              onClick={() => {
                                if (b.project_id) setActiveProjectId(b.project_id);
                                setSelectedBuildingId(b.id);
                                setActiveNav('twin');
                                setSearchOpen(false);
                              }}
                              className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-[#172840] flex items-center justify-between cursor-pointer"
                            >
                              <span className="text-[#F2F6FF] truncate">{b.name}</span>
                              <span className="text-[10px] font-mono text-[#438CFF] capitalize">{b.building_type}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {searchResults.zones.length > 0 && (
                        <div>
                          <div className="px-2 py-1 text-[10px] font-mono uppercase text-[#647A9B]">3D Zones</div>
                          {searchResults.zones.map((z) => (
                            <button
                              key={`sz-${z.id}`}
                              onClick={() => {
                                setSelectedBuildingId(z.building_id);
                                setPendingZoneId(z.id);
                                setActiveNav('twin');
                                setSearchOpen(false);
                              }}
                              className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-[#172840] flex items-center justify-between cursor-pointer"
                            >
                              <span className="text-[#F2F6FF] truncate">
                                F{z.floor_number} · {z.room_name} ({z.building_name})
                              </span>
                              <span className="text-[10px] font-mono text-[#35D6A0]">{z.room_code}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {searchResults.datasets.length > 0 && (
                        <div>
                          <div className="px-2 py-1 text-[10px] font-mono uppercase text-[#647A9B]">Datasets</div>
                          {searchResults.datasets.map((d) => (
                            <button
                              key={`sd-${d.id}`}
                              onClick={() => {
                                setSelectedBuildingId(d.building_id);
                                setActiveNav('datasets');
                                setSearchOpen(false);
                              }}
                              className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-[#172840] flex items-center justify-between cursor-pointer"
                            >
                              <span className="text-[#F2F6FF] truncate">{d.name}</span>
                              <span className="text-[10px] font-mono text-[#F6BE57]">{d.source_type}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {searchResults.agents.length > 0 && (
                        <div>
                          <div className="px-2 py-1 text-[10px] font-mono uppercase text-[#647A9B]">AI Agents</div>
                          {searchResults.agents.map((ag) => (
                            <button
                              key={`sa-${ag.agent_id}`}
                              onClick={() => {
                                setActiveNav('agents');
                                setSearchOpen(false);
                              }}
                              className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-[#172840] flex items-center justify-between cursor-pointer"
                            >
                              <span className="text-[#F2F6FF] truncate">{ag.name}</span>
                              <span className="text-[10px] font-mono text-[#A56CFF]">{ag.role}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Right: Project & Building Switchers, Telemetry Status, Alerts, Activity, User Profile */}
          <div className="flex items-center gap-2 shrink-0">
            {/* Origin & Latest Timestamp */}
            <div className="hidden 2xl:flex items-center gap-2 text-[11px] font-mono pr-1">
              {activeDatasetMeta && <SourceOriginLabel sourceType={activeDatasetMeta.source_type} />}
              {latestTimestamp && (
                <span className="text-[#9BB0CE] inline-flex items-center gap-1 tabular-nums whitespace-nowrap">
                  <Clock className="w-3 h-3 text-[#35D8FF]" />
                  {latestTimestamp.slice(5, 16).replace('T', ' ')}
                </span>
              )}
              <div
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] whitespace-nowrap ${AERO_STATUS_STYLES[aeroStatus]}`}
              >
                <Cpu className="w-3 h-3 shrink-0" />
                <span>AERO: {aeroStatus}</span>
              </div>
            </div>

            {/* Active Project Selector */}
            {projects.length > 0 && (
              <div className="hidden xl:flex items-center gap-1.5 bg-[#07111F] border border-[#1C3049] rounded-lg px-2 py-1">
                <FolderKanban className="w-3.5 h-3.5 text-[#A56CFF] shrink-0" />
                <select
                  aria-label="Active Project"
                  value={activeProjectId ?? ''}
                  onChange={(e) => handleSelectProject(Number(e.target.value))}
                  className="bg-transparent text-xs text-[#F2F6FF] focus:outline-none max-w-[140px] truncate cursor-pointer"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id} className="bg-[#0B1628] text-[#F2F6FF]">
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Active Building Selector */}
            <div className="flex items-center gap-1.5 bg-[#07111F] border border-[#1C3049] rounded-lg px-2 py-1">
              <Building2 className="w-3.5 h-3.5 text-[#35D8FF] shrink-0" />
              <select
                aria-label="Active Building Profile"
                value={selectedBuildingId ?? ''}
                onChange={(e) => setSelectedBuildingId(Number(e.target.value))}
                className="bg-transparent text-xs text-[#F2F6FF] focus:outline-none max-w-[130px] sm:max-w-[175px] truncate cursor-pointer"
              >
                {selectableBuildings.map((b) => (
                  <option key={b.id} value={b.id} className="bg-[#0B1628] text-[#F2F6FF]">
                    {b.name}
                  </option>
                ))}
              </select>
            </div>

            <button
              onClick={() => setShowNewBuildingModal(true)}
              title="Add Building Profile"
              aria-label="New Building"
              className="p-1.5 sm:px-2.5 sm:py-1 text-xs font-medium bg-[#132238] border border-[#1C3049] hover:border-[#35D8FF]/50 text-[#F2F6FF] rounded-lg inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-[#35D8FF]" />
              <span className="hidden sm:inline">New</span>
            </button>

            {/* Reduced Motion Toggle */}
            <button
              onClick={() => setAnimationsEnabled((v) => !v)}
              aria-label={animationsEnabled ? 'Reduce motion' : 'Enable animations'}
              title={animationsEnabled ? 'Animations enabled' : 'Reduced motion active'}
              className={`hidden md:inline-flex items-center p-1.5 rounded-lg border cursor-pointer ${
                animationsEnabled
                  ? 'bg-[#07111F] border-[#1C3049] text-[#35D8FF]'
                  : 'bg-[#07111F] border-[#1C3049] text-[#647A9B]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
            </button>

            {/* Activity Logs Shortcut */}
            <button
              onClick={() => handleNavClick('activity')}
              aria-label="Workspace Activity Logs"
              title="Workspace Activity Logs"
              className={`hidden sm:inline-flex p-1.5 rounded-lg border cursor-pointer ${
                activeNav === 'activity'
                  ? 'bg-[#35D8FF]/20 border-[#35D8FF]/50 text-[#35D8FF]'
                  : 'bg-[#07111F] border-[#1C3049] text-[#9BB0CE] hover:text-[#35D8FF]'
              }`}
            >
              <ScrollText className="w-3.5 h-3.5" />
            </button>

            {/* Notifications */}
            <div className="relative">
              <button
                onClick={() => {
                  setNotificationsOpen((o) => !o);
                  setUserMenuOpen(false);
                }}
                aria-label="Notifications"
                className="relative p-1.5 rounded-lg border border-[#1C3049] bg-[#07111F] text-[#9BB0CE] hover:border-[#35D8FF]/45 hover:text-[#35D8FF] inline-flex items-center cursor-pointer"
              >
                <Bell className="w-3.5 h-3.5" />
                {totalAlertCount > 0 && (
                  <span className="ml-1 text-[10px] font-mono tabular-nums text-[#F6BE57]">
                    {totalAlertCount}
                  </span>
                )}
              </button>

              {notificationsOpen && (
                <div className="absolute right-0 mt-2 w-80 bg-[#101C2E] border border-[#1C3049] rounded-xl shadow-2xl p-3 space-y-2.5 z-50 text-xs">
                  <div className="flex items-center justify-between border-b border-[#1C3049] pb-2">
                    <span className="font-semibold text-[#F2F6FF]">EnergyMind Alerts</span>
                    <button
                      onClick={() => setNotificationsOpen(false)}
                      aria-label="Close notifications"
                      className="text-[#9BB0CE] hover:text-[#F2F6FF] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {visibleAnomalies.length === 0 && visibleEvents.length === 0 ? (
                    <div className="text-[#9BB0CE] py-2">No active alerts matching your preferences.</div>
                  ) : (
                    <div className="space-y-2 max-h-64 overflow-y-auto">
                      {visibleEvents.slice(0, 3).map((ev) => (
                        <div key={`ev-${ev.id}`} className="p-2 bg-[#0B1628] border border-[#1C3049] rounded-lg">
                          <div className="font-mono text-[11px] text-[#35D8FF]">{ev.event_type}</div>
                          <div className="text-[#9BB0CE] text-[11px] mt-0.5">{ev.trigger_reason}</div>
                        </div>
                      ))}
                      {visibleAnomalies.slice(0, 4).map((an) => (
                        <button
                          key={`an-${an.id}`}
                          onClick={() => handleNavClick('waste')}
                          className="w-full text-left p-2 bg-[#0B1628] border border-[#1C3049] hover:border-[#F6BE57]/50 rounded-lg cursor-pointer"
                        >
                          <div className="flex justify-between font-mono text-[11px]">
                            <span className="text-[#F6BE57]">{an.classification}</span>
                            <span className="text-[#647A9B]">{an.timestamp.slice(5, 16).replace('T', ' ')}</span>
                          </div>
                          <div className="text-[#9BB0CE] text-[11px] mt-0.5 truncate">{an.context_note}</div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Settings Shortcut */}
            <button
              onClick={() => handleNavClick('settings')}
              aria-label="System Settings"
              className={`hidden sm:inline-flex p-1.5 rounded-lg border cursor-pointer ${
                activeNav === 'settings'
                  ? 'bg-[#35D8FF]/20 border-[#35D8FF]/50 text-[#35D8FF]'
                  : 'bg-[#07111F] border-[#1C3049] text-[#9BB0CE] hover:text-[#35D8FF]'
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
            </button>

            {/* User Profile Menu */}
            <div className="relative">
              <button
                onClick={() => {
                  setUserMenuOpen((o) => !o);
                  setNotificationsOpen(false);
                }}
                aria-label="User Profile Menu"
                className="flex items-center gap-1.5 pl-1 pr-2 py-1 rounded-lg bg-[#07111F] border border-[#1C3049] hover:border-[#35D8FF]/50 cursor-pointer"
              >
                <UserAvatar name={authUser.name} avatarUrl={authUser.avatar_url} size="sm" />
                <span className="hidden md:inline text-xs font-medium text-[#F2F6FF] max-w-[110px] truncate">
                  {authUser.name}
                </span>
                <ChevronDown className="w-3 h-3 text-[#9BB0CE]" />
              </button>

              {userMenuOpen && (
                <div className="absolute right-0 mt-2 w-56 bg-[#101C2E] border border-[#1C3049] rounded-xl shadow-2xl p-2 z-50 text-xs space-y-1">
                  <div className="px-2.5 py-2 border-b border-[#1C3049]">
                    <div className="font-semibold text-[#F2F6FF] truncate">{authUser.name}</div>
                    <div className="text-[11px] text-[#9BB0CE] truncate">{authUser.email}</div>
                  </div>
                  <button
                    onClick={() => handleNavClick('profile')}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[#172840] text-[#F2F6FF] inline-flex items-center gap-2 cursor-pointer"
                  >
                    <User className="w-3.5 h-3.5 text-[#35D8FF]" />
                    User Profile
                  </button>
                  <button
                    onClick={() => handleNavClick('account')}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[#172840] text-[#F2F6FF] inline-flex items-center gap-2 cursor-pointer"
                  >
                    <UserCog className="w-3.5 h-3.5 text-[#438CFF]" />
                    Account Settings
                  </button>
                  <button
                    onClick={() => handleNavClick('settings')}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[#172840] text-[#F2F6FF] inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Settings className="w-3.5 h-3.5 text-[#A56CFF]" />
                    AERO & Router Settings
                  </button>
                  <div className="border-t border-[#1C3049] pt-1">
                    <button
                      onClick={() => void handleSignOut()}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[#FF6A75]/10 text-[#FF6A75] inline-flex items-center gap-2 cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Sign Out
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Active Viewport */}
        <main className="flex-1 p-3 sm:p-5 max-w-[1620px] w-full mx-auto">
          {activeNav === 'dashboard' && (
            <OrchestrationDashboardPage
              buildingId={selectedBuildingId}
              projectId={activeProjectId}
              animationsEnabled={animationsEnabled}
              onNavigate={handleNavClick}
              onNotify={pushToast}
            />
          )}
          {activeNav === 'projects' && (
            <ProjectsPage
              projects={projects}
              activeProjectId={activeProjectId}
              onSelectProject={handleSelectProject}
              onProjectsChanged={loadWorkspace}
              onNavigate={handleNavClick}
              onNotify={pushToast}
            />
          )}
          {activeNav === 'agents' && <AgentCenterPage buildingId={selectedBuildingId} />}
          {(activeNav === 'twin' || activeNav === 'explorer') && (
            <Explorer3DPage
              buildingId={selectedBuildingId}
              animationsEnabled={animationsEnabled}
              initialSelectedZoneId={pendingZoneId}
            />
          )}
          {activeNav === 'command' && (
            <CommandCenterPage
              buildingId={selectedBuildingId}
              animationsEnabled={animationsEnabled}
              onNavigate={handleNavClick}
            />
          )}
          {activeNav === 'overview' && (
            <OverviewPage buildingId={selectedBuildingId} onNavigate={handleNavClick} />
          )}
          {activeNav === 'assistant' && <AssistantPage building={activeBuilding} />}
          {activeNav === 'analytics' && <AnalyticsPage buildingId={selectedBuildingId} />}
          {activeNav === 'forecast' && <ForecastPage buildingId={selectedBuildingId} />}
          {activeNav === 'waste' && <WastePage buildingId={selectedBuildingId} />}
          {activeNav === 'optimizer' && <OptimizerPage buildingId={selectedBuildingId} />}
          {activeNav === 'simulator' && (
            <SimulatorPage
              buildings={buildings}
              onSimulated={(id) => {
                void loadWorkspace(activeProjectId ?? undefined, id);
              }}
              onNavigate={handleNavClick}
            />
          )}
          {activeNav === 'datasets' && (
            <DatasetsPage
              buildings={buildings}
              activeBuildingId={selectedBuildingId}
              onDatasetImported={(id) => {
                void loadWorkspace(activeProjectId ?? undefined, id);
              }}
            />
          )}
          {activeNav === 'research' && <ResearchLabPage building={activeBuilding} />}
          {activeNav === 'reports' && <ReportsPage buildingId={selectedBuildingId} />}
          {activeNav === 'activity' && <ActivityLogsPage projectId={activeProjectId} />}
          {activeNav === 'settings' && <SettingsPage />}
          {(activeNav === 'profile' || activeNav === 'account') && (
            <ProfileAccountPage
              user={authUser}
              initialTab={activeNav}
              verificationTokenPreview={verificationPreview}
              onUserUpdated={setAuthUser}
              onNotify={pushToast}
              onSignOut={handleSignOut}
            />
          )}
        </main>
      </div>

      {/* Create Building Modal */}
      {showNewBuildingModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateBuilding}
            className="w-full max-w-md bg-[#101C2E] border border-[#1C3049] rounded-xl p-5 space-y-4 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#F2F6FF]">Create Building Profile</h2>
              <button
                type="button"
                onClick={() => setShowNewBuildingModal(false)}
                className="text-[#9BB0CE] hover:text-[#F2F6FF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1">
              <label className="text-[#9BB0CE]">Building Name *</label>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g., East Engineering Hall"
                className="w-full px-3 py-2 bg-[#07111F] border border-[#1C3049] rounded-lg text-[#F2F6FF]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[#9BB0CE]">Building Type</label>
                <select
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as BuildingType)}
                  className="w-full px-3 py-2 bg-[#07111F] border border-[#1C3049] rounded-lg text-[#F2F6FF]"
                >
                  <option value="school">School</option>
                  <option value="home">Home</option>
                  <option value="office">Office</option>
                  <option value="university">University</option>
                  <option value="library">Library</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-[#9BB0CE]">Area (m²)</label>
                <input
                  type="number"
                  min={20}
                  value={newArea}
                  onChange={(e) => setNewArea(Number(e.target.value))}
                  className="w-full px-3 py-2 bg-[#07111F] border border-[#1C3049] rounded-lg font-mono text-[#F2F6FF]"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[#9BB0CE]">Op Start (UTC hr)</label>
                <input
                  type="number"
                  min={0}
                  max={22}
                  value={newOpStart}
                  onChange={(e) => setNewOpStart(Number(e.target.value))}
                  className="w-full px-3 py-2 bg-[#07111F] border border-[#1C3049] rounded-lg font-mono text-[#F2F6FF]"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[#9BB0CE]">Op End (UTC hr)</label>
                <input
                  type="number"
                  min={1}
                  max={23}
                  value={newOpEnd}
                  onChange={(e) => setNewOpEnd(Number(e.target.value))}
                  className="w-full px-3 py-2 bg-[#07111F] border border-[#1C3049] rounded-lg font-mono text-[#F2F6FF]"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[#9BB0CE]">Essential Service Load Floor (kW)</label>
              <input
                type="number"
                step="0.5"
                min={0.2}
                value={newEssentialFloor}
                onChange={(e) => setNewEssentialFloor(Number(e.target.value))}
                className="w-full px-3 py-2 bg-[#07111F] border border-[#1C3049] rounded-lg font-mono text-[#F2F6FF]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowNewBuildingModal(false)}
                className="px-3.5 py-2 bg-[#132238] border border-[#1C3049] text-[#9BB0CE] rounded-lg hover:text-[#F2F6FF] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingBuilding}
                className="px-4 py-2 bg-[#35D8FF] text-[#07111F] font-semibold rounded-lg hover:bg-[#5ce0ff] cursor-pointer"
              >
                {creatingBuilding ? 'Creating...' : 'Create Building'}
              </button>
            </div>
          </form>
        </div>
      )}

      <HelpSupportModal open={helpOpen} onClose={() => setHelpOpen(false)} />
      <ToastStack
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}
