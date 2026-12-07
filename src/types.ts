export type BuildingType = 'school' | 'home' | 'office' | 'university' | 'library' | 'other';
export type DataSourceType = 'real' | 'simulated' | 'demo';
export type DataCadence = 'hourly' | 'daily' | 'monthly';

export interface Building {
  id: number;
  name: string;
  building_type: BuildingType;
  area_sqm: number;
  operating_start_hour: number;
  operating_end_hour: number;
  base_load_kw: number;
  peak_load_kw: number;
  comfort_min_c: number;
  comfort_max_c: number;
  essential_load_floor_kw: number;
  location: string;
  notes: string;
  created_at: string;
}

export interface Dataset {
  id: number;
  building_id: number;
  name: string;
  source_type: DataSourceType;
  cadence: DataCadence;
  row_count: number;
  missing_count: number;
  duplicate_count: number;
  quality_score: number;
  columns_json: string;
  start_timestamp: string;
  end_timestamp: string;
  file_name: string;
  created_at: string;
}

export interface EnergyReading {
  id: number;
  dataset_id: number;
  building_id: number;
  timestamp: string;
  energy_kwh: number;
  predicted_kwh: number | null;
  temperature_c: number | null;
  occupancy_pct: number | null;
  is_holiday: number;
  is_special_event: number;
  source_type: DataSourceType;
  anomaly_score: number | null;
  is_anomaly: number;
}

export interface ForecastPoint {
  id?: number;
  building_id: number;
  dataset_id: number;
  model_version_id?: number | null;
  horizon_hours: number;
  target_timestamp: string;
  predicted_kwh: number;
  lower_bound_kwh: number;
  upper_bound_kwh: number;
  actual_kwh?: number | null;
  mae?: number | null;
  rmse?: number | null;
}

export interface AnomalyRecord {
  id: number;
  building_id: number;
  dataset_id: number;
  timestamp: string;
  actual_kwh: number;
  expected_kwh: number;
  residual_kwh: number;
  isolation_score: number;
  context_note: string;
  classification: 'waste' | 'justified_event' | 'sensor_spike';
  severity: 'low' | 'medium' | 'high';
  acknowledged: number;
  created_at: string;
}

export interface Recommendation {
  id: number;
  building_id: number;
  dataset_id: number;
  title: string;
  category: string;
  description: string;
  estimated_savings_kwh: number;
  estimated_savings_pct: number;
  peak_reduction_kw: number;
  comfort_impact: string;
  service_impact: string;
  objective_score: number;
  status: 'pending' | 'accepted' | 'dismissed';
  created_at: string;
}

export interface ModelVersion {
  id: number;
  building_id: number;
  dataset_id: number;
  algorithm: string;
  version_tag: string;
  train_mae: number;
  val_mae: number;
  test_mae: number;
  val_rmse: number;
  accuracy_pct: number;
  training_rows: number;
  cadence: DataCadence;
  is_active: number;
  created_at: string;
}

export interface LearningEvent {
  id: number;
  building_id: number;
  model_version_id: number | null;
  event_type: 'cdg_drift_detected' | 'anomaly_rejected' | 'confidence_update' | 'initial_train';
  drift_statistic: number;
  threshold: number;
  residual_mean: number;
  residual_std: number;
  confidence_score: number;
  data_quality_score: number;
  learning_rate_eta: number;
  parameter_delta_norm: number;
  trigger_reason: string;
  action_taken: string;
  created_at: string;
}

export interface ExperimentWithResult {
  id: number;
  building_id: number;
  dataset_id: number;
  name: string;
  method:
    | 'fixed_baseline'
    | 'prediction_opt'
    | 'full_aero'
    | 'ablation_no_cdg'
    | 'ablation_no_adaptive'
    | 'ablation_no_anomaly'
    | 'ablation_no_confidence';
  config_json: string;
  status: string;
  created_at: string;
  mae: number;
  rmse: number;
  accuracy_pct: number;
  baseline_energy_kwh: number;
  optimized_energy_kwh: number;
  savings_pct: number;
  peak_demand_kw: number;
  anomaly_precision: number;
  anomaly_recall: number;
  anomaly_f1: number;
  comfort_violations: number;
  adaptation_time_steps: number;
  cross_building_score: number;
  summary_json: string;
}

export interface UserSettings {
  id: number;
  ai_provider: 'gemini' | 'openai';
  gemini_model: string;
  openai_model: string;
  enable_openai_fallback: number;
  cdg_drift_threshold: number;
  cdg_min_evidence_window: number;
  base_learning_rate: number;
  lambda_energy: number;
  lambda_peak: number;
  lambda_comfort: number;
  lambda_service: number;
  updated_at: string;
}

export interface AIStatusResponse {
  configuredProvider: 'gemini' | 'openai';
  geminiConfigured: boolean;
  openaiConfigured: boolean;
  availableModels: {
    gemini: { id: string; label: string; confirmed: boolean; note: string }[];
    openai: { id: string; label: string; confirmed: boolean; note: string }[];
  };
  activeModel: string;
  activeModelConfirmed: boolean;
}

export interface ChatSession {
  id: number;
  building_id: number | null;
  title: string;
  provider: string;
  model: string;
  created_at: string;
  updated_at: string;
}

export interface ChatMessage {
  id: number;
  session_id: number;
  role: 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls_json: string | null;
  created_at: string;
}

export type AeroEngineStatus =
  | 'Initializing'
  | 'Learning'
  | 'Monitoring'
  | 'Optimizing'
  | 'Model Update Required';

export type TwinViewMode =
  | 'realistic'
  | 'digital_twin'
  | 'normal'
  | 'heatmap'
  | 'xray'
  | 'anomaly'
  | 'efficiency'
  | 'forecast'
  | 'recommendation';

export type TwinTimeRange = 'latest' | '24h' | '7d' | '30d';

export type ZoneStatusLevel = 'efficient' | 'normal' | 'elevated' | 'anomaly' | 'critical';

export interface BuildingZone {
  id: number;
  building_id: number;
  floor_number: number;
  room_code: string;
  room_name: string;
  room_type: string;
  area_sqm: number;
  grid_x: number;
  grid_z: number;
  width: number;
  depth: number;
  share_weight: number;
  is_corridor: number;
}

export interface ZoneTwinData extends BuildingZone {
  current_kwh: number;
  historical_avg_kwh: number;
  predicted_kwh: number;
  energy_intensity: number;
  occupancy_pct: number;
  anomaly_score: number;
  status_level: ZoneStatusLevel;
  aero_recommendation: string;
  data_source_label: string;
  history_series: { timestamp: string; actual_kwh: number; predicted_kwh: number }[];
}

export interface TwinBuildingPayload {
  building: Building;
  dataset: Dataset | null;
  aeroStatus: AeroEngineStatus;
  floorsCount: number;
  latestTimestamp: string | null;
  selectedTimestamp: string | null;
  selectedTimeIndex: number;
  timeline: { timestamp: string; energy_kwh: number; predicted_kwh: number; is_anomaly: number }[];
  zones: ZoneTwinData[];
  recommendations: Recommendation[];
}

export type AgentId =
  | 'energy_analyst'
  | 'demand_forecasting'
  | 'anomaly_detection'
  | 'aero_optimization'
  | 'research_intelligence'
  | 'data_intelligence'
  | 'report_generation'
  | 'verification';

export type AgentStatusState =
  | 'Idle'
  | 'Ready'
  | 'Working'
  | 'Analyzing'
  | 'Collaborating'
  | 'Waiting for Data'
  | 'Completed'
  | 'Failed';

export type AgentRoutingChannel = 'auto' | 'channel_a' | 'channel_b';

export type AgentWorkflowId =
  | 'workflow_a_analysis'
  | 'workflow_b_saving_investigation'
  | 'workflow_c_experiment'
  | 'workflow_d_zone_investigation';

export interface AgentStructuredOutput {
  agentId: AgentId;
  agentRole: string;
  task: string;
  findings: string[];
  evidenceReferences: string[];
  calculatedValues: Record<string, string | number>;
  confidence: number;
  limitations: string[];
  suggestedNextAction: string;
  status: AgentStatusState;
  channelUsed: string;
  tokensUsed: number;
  estimatedCostUsd: number;
  latencyMs: number;
}

export interface AgentSummaryCard {
  agent_id: AgentId;
  name: string;
  role: string;
  description: string;
  routing_mode: 'auto' | 'manual';
  assigned_channel: AgentRoutingChannel;
  status: AgentStatusState;
  current_task: string;
  last_activity: string | null;
  completed_runs: number;
  failed_runs: number;
  avg_latency_ms: number;
  total_tokens: number;
  recent_findings: AgentStructuredOutput | null;
}

export interface AgentRoutingPolicy {
  routing_mode: 'auto' | 'manual';
  primary_channel: 'channel_a' | 'channel_b';
  allow_failover: number;
  channel_a_configured: boolean;
  channel_b_configured: boolean;
  channel_a_healthy: boolean | null;
  channel_b_healthy: boolean | null;
  channel_a_note: string;
  channel_b_note: string;
  updated_at: string;
}

export interface AgentWorkflowResult {
  workflowId: AgentWorkflowId;
  workflowTitle: string;
  buildingId: number;
  buildingName: string;
  dataSourceType: DataSourceType | 'none';
  activatedAgents: AgentId[];
  skippedAgents: AgentId[];
  agentOutputs: AgentStructuredOutput[];
  verificationSummary: {
    verified: boolean;
    contradictionsDetected: string[];
    flaggedClaims: string[];
    notes: string;
    decisionState?: 'Approved' | 'Review Required' | 'Insufficient Evidence';
  };
  finalNarrative: string;
  totalTokens: number;
  totalCostUsd: number;
  totalLatencyMs: number;
  executedAt: string;
}

export interface AgentCenterSnapshot {
  agents: AgentSummaryCard[];
  policy: AgentRoutingPolicy;
  recentWorkflows: {
    workflow_id: string;
    building_id: number;
    status: string;
    task_summary: string;
    tokens_total: number;
    cost_total_usd: number;
    created_at: string;
  }[];
}

export interface NotificationPreferences {
  anomalyAlerts: boolean;
  driftEvents: boolean;
  workflowReports: boolean;
  emailDigest: boolean;
}

export interface AuthUser {
  id: number;
  email: string;
  name: string;
  role: string;
  email_verified: boolean;
  avatar_url: string;
  preferred_theme: 'dark' | 'midnight';
  notification_prefs: NotificationPreferences;
  created_at: string;
}

export interface Project {
  id: number;
  user_id: number;
  name: string;
  building_type: BuildingType;
  description: string;
  status: 'active' | 'archived';
  active_building_id: number | null;
  building_count?: number;
  dataset_count?: number;
  experiment_count?: number;
  created_at: string;
  updated_at: string;
}

export interface ActivityLogEntry {
  id: number;
  user_id: number;
  project_id: number | null;
  building_id: number | null;
  category: 'auth' | 'project' | 'agent' | 'aero' | 'dataset' | 'twin' | 'experiment';
  action: string;
  detail: string;
  status: 'completed' | 'warning' | 'failed' | 'info';
  created_at: string;
}

export type NavSection =
  | 'dashboard'
  | 'projects'
  | 'agents'
  | 'analytics'
  | 'twin'
  | 'optimizer'
  | 'forecast'
  | 'waste'
  | 'simulator'
  | 'datasets'
  | 'research'
  | 'reports'
  | 'activity'
  | 'settings'
  | 'profile'
  | 'account'
  | 'assistant'
  | 'command'
  | 'explorer'
  | 'overview';



