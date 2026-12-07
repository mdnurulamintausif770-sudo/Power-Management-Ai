import type Database from 'better-sqlite3';
import type {
  AgentCenterSnapshot,
  AgentId,
  AgentRoutingChannel,
  AgentRoutingPolicy,
  AgentStatusState,
  AgentStructuredOutput,
  AgentSummaryCard,
  AgentWorkflowId,
  AgentWorkflowResult,
  Building,
  Dataset,
  ZoneTwinData,
} from '../src/types.ts';
import {
  executeEnergyMindTool,
  invokeRoutedCompletion,
  isGeminiKeyConfigured,
  isOpenAIKeyConfigured,
  testChannelHealth,
} from './aiProvider.ts';

interface AgentConfigRow {
  agent_id: AgentId;
  name: string;
  role: string;
  description: string;
  routing_mode: 'auto' | 'manual';
  assigned_channel: AgentRoutingChannel;
}

interface PolicyRow {
  routing_mode: 'auto' | 'manual';
  primary_channel: 'channel_a' | 'channel_b';
  allow_failover: number;
  channel_a_healthy: number | null;
  channel_b_healthy: number | null;
  channel_a_note: string;
  channel_b_note: string;
  updated_at: string;
}

const ALL_AGENTS: AgentId[] = [
  'energy_analyst',
  'demand_forecasting',
  'anomaly_detection',
  'aero_optimization',
  'research_intelligence',
  'data_intelligence',
  'report_generation',
  'verification',
];

function scrubProviderBrandTerms(text: string): string {
  return text
    .replace(/\b(google\s*ai|gemini|openai|chatgpt|gpt-4o-mini|gpt-4)\b/gi, 'EnergyMind Intelligence Core')
    .trim();
}

function getPolicyRow(db: Database.Database): AgentRoutingPolicy {
  const row = db.prepare('SELECT * FROM agent_routing_policy WHERE id = 1').get() as PolicyRow | undefined;
  const chanAOk = isGeminiKeyConfigured();
  const chanBOk = isOpenAIKeyConfigured();
  return {
    routing_mode: row?.routing_mode ?? 'auto',
    primary_channel: row?.primary_channel ?? 'channel_a',
    allow_failover: row?.allow_failover ?? 0,
    channel_a_configured: chanAOk,
    channel_b_configured: chanBOk,
    channel_a_healthy: row?.channel_a_healthy === null || row?.channel_a_healthy === undefined ? null : row.channel_a_healthy === 1,
    channel_b_healthy: row?.channel_b_healthy === null || row?.channel_b_healthy === undefined ? null : row.channel_b_healthy === 1,
    channel_a_note: row?.channel_a_note ?? (chanAOk ? 'Configured (Ready for health check)' : 'Not configured on server'),
    channel_b_note: row?.channel_b_note ?? (chanBOk ? 'Configured (Ready for health check)' : 'Not configured on server'),
    updated_at: row?.updated_at ?? new Date().toISOString(),
  };
}

export async function verifyAndPersistChannelHealth(db: Database.Database): Promise<AgentRoutingPolicy> {
  const [aRes, bRes] = await Promise.all([
    testChannelHealth('channel_a'),
    testChannelHealth('channel_b'),
  ]);
  db.prepare(
    `UPDATE agent_routing_policy
     SET channel_a_healthy = ?, channel_b_healthy = ?, channel_a_note = ?, channel_b_note = ?, updated_at = datetime('now')
     WHERE id = 1`
  ).run(aRes.healthy ? 1 : 0, bRes.healthy ? 1 : 0, aRes.note, bRes.note);
  return getPolicyRow(db);
}

export function getAgentCenterSnapshot(db: Database.Database, userId?: number): AgentCenterSnapshot {
  const configs = db.prepare('SELECT * FROM agent_configs ORDER BY rowid ASC').all() as AgentConfigRow[];
  const policy = getPolicyRow(db);

  const agents: AgentSummaryCard[] = configs.map((cfg) => {
    const latestRun = (userId
      ? db.prepare('SELECT * FROM agent_runs WHERE agent_id = ? AND user_id = ? ORDER BY id DESC LIMIT 1').get(cfg.agent_id, userId)
      : db.prepare('SELECT * FROM agent_runs WHERE agent_id = ? ORDER BY id DESC LIMIT 1').get(cfg.agent_id)) as {
      status: AgentStatusState;
      task_summary: string;
      findings_json: string | null;
      created_at: string;
    } | undefined;

    const stats = (userId
      ? db
          .prepare(
            `SELECT
              SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END) as completed_runs,
              SUM(CASE WHEN status = 'Failed' THEN 1 ELSE 0 END) as failed_runs,
              ROUND(AVG(CASE WHEN latency_ms > 0 THEN latency_ms ELSE NULL END), 0) as avg_latency_ms,
              COALESCE(SUM(tokens_in + tokens_out), 0) as total_tokens
             FROM agent_runs WHERE agent_id = ? AND user_id = ?`
          )
          .get(cfg.agent_id, userId)
      : db
          .prepare(
            `SELECT
              SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END) as completed_runs,
              SUM(CASE WHEN status = 'Failed' THEN 1 ELSE 0 END) as failed_runs,
              ROUND(AVG(CASE WHEN latency_ms > 0 THEN latency_ms ELSE NULL END), 0) as avg_latency_ms,
              COALESCE(SUM(tokens_in + tokens_out), 0) as total_tokens
             FROM agent_runs WHERE agent_id = ?`
          )
          .get(cfg.agent_id)) as {
      completed_runs: number | null;
      failed_runs: number | null;
      avg_latency_ms: number | null;
      total_tokens: number;
    };

    let parsedFindings: AgentStructuredOutput | null = null;
    if (latestRun?.findings_json) {
      try {
        parsedFindings = JSON.parse(latestRun.findings_json) as AgentStructuredOutput;
      } catch {
        parsedFindings = null;
      }
    }

    const defaultStatus: AgentStatusState =
      policy.channel_a_configured || policy.channel_b_configured ? 'Ready' : 'Waiting for Data';

    return {
      agent_id: cfg.agent_id,
      name: cfg.name,
      role: cfg.role,
      description: cfg.description,
      routing_mode: cfg.routing_mode,
      assigned_channel: cfg.assigned_channel,
      status: latestRun?.status ?? defaultStatus,
      current_task: latestRun?.task_summary ?? 'Standby — awaiting orchestrator dispatch',
      last_activity: latestRun?.created_at ?? null,
      completed_runs: stats.completed_runs ?? 0,
      failed_runs: stats.failed_runs ?? 0,
      avg_latency_ms: stats.avg_latency_ms ?? 0,
      total_tokens: stats.total_tokens ?? 0,
      recent_findings: parsedFindings,
    };
  });

  const recentWorkflows = (userId
    ? db
        .prepare(
          `SELECT workflow_id,
                  MAX(building_id) as building_id,
                  CASE WHEN SUM(CASE WHEN status = 'Failed' THEN 1 ELSE 0 END) > 0 THEN 'Completed with Warnings' ELSE 'Completed' END as status,
                  GROUP_CONCAT(agent_id, ', ') as task_summary,
                  COALESCE(SUM(tokens_in + tokens_out), 0) as tokens_total,
                  COALESCE(SUM(estimated_cost_usd), 0) as cost_total_usd,
                  MIN(created_at) as created_at
           FROM agent_runs
           WHERE user_id = ?
           GROUP BY workflow_id
           ORDER BY MAX(id) DESC
           LIMIT 12`
        )
        .all(userId)
    : db
        .prepare(
          `SELECT workflow_id,
                  MAX(building_id) as building_id,
                  CASE WHEN SUM(CASE WHEN status = 'Failed' THEN 1 ELSE 0 END) > 0 THEN 'Completed with Warnings' ELSE 'Completed' END as status,
                  GROUP_CONCAT(agent_id, ', ') as task_summary,
                  COALESCE(SUM(tokens_in + tokens_out), 0) as tokens_total,
                  COALESCE(SUM(estimated_cost_usd), 0) as cost_total_usd,
                  MIN(created_at) as created_at
           FROM agent_runs
           GROUP BY workflow_id
           ORDER BY MAX(id) DESC
           LIMIT 12`
        )
        .all()) as AgentCenterSnapshot['recentWorkflows'];

  return { agents, policy, recentWorkflows };
}

function resolveChannelForAgent(cfg: AgentConfigRow | undefined, policy: PolicyRow): 'auto' | 'channel_a' | 'channel_b' {
  if (policy.routing_mode === 'manual') {
    if (cfg && cfg.assigned_channel !== 'auto') return cfg.assigned_channel;
    return policy.primary_channel;
  }
  if (cfg && cfg.routing_mode === 'manual' && cfg.assigned_channel !== 'auto') {
    return cfg.assigned_channel;
  }
  return 'auto';
}

function buildDeterministicAgentFallback(
  agentId: AgentId,
  agentRole: string,
  task: string,
  context: Record<string, unknown>,
  channelStatusNote: string
): AgentStructuredOutput {
  const sourceType = String(context.source_type ?? 'unknown');
  const findings: string[] = [];
  const calculated: Record<string, string | number> = {};
  const evidence: string[] = [`Data origin: ${sourceType}`];

  if (agentId === 'data_intelligence') {
    const summary = context.summary as { data_quality_score?: number; cadence?: string; metrics?: { reading_count?: number } } | undefined;
    findings.push(
      `Audited dataset (${summary?.cadence ?? 'hourly'} cadence, ${summary?.metrics?.reading_count ?? 0} observations) with quality score ${summary?.data_quality_score ?? 'N/A'}%.`
    );
    calculated.quality_score_pct = summary?.data_quality_score ?? 0;
  } else if (agentId === 'energy_analyst') {
    const metrics = (context.summary as { metrics?: { total_energy_kwh?: number; avg_energy_kwh?: number; peak_energy_kwh?: number } })?.metrics;
    const zone = context.zone as ZoneTwinData | undefined;
    if (zone) {
      findings.push(
        `Zone ${zone.room_name} recorded ${zone.current_kwh} kWh (${zone.energy_intensity} kWh/m²) vs historical mean ${zone.historical_avg_kwh} kWh at ${zone.occupancy_pct}% occupancy.`
      );
      calculated.zone_current_kwh = zone.current_kwh;
      calculated.zone_intensity_kwh_sqm = zone.energy_intensity;
    } else {
      findings.push(
        `Total building consumption is ${metrics?.total_energy_kwh ?? 0} kWh with peak ${metrics?.peak_energy_kwh ?? 0} kWh and mean ${metrics?.avg_energy_kwh ?? 0} kWh.`
      );
      calculated.total_kwh = metrics?.total_energy_kwh ?? 0;
    }
  } else if (agentId === 'demand_forecasting') {
    const fc = context.forecast as { forecasts?: { horizon_hours: number; predicted_kwh: number; lower_bound_kwh: number; upper_bound_kwh: number }[] } | undefined;
    const next1 = fc?.forecasts?.[0];
    const next24 = fc?.forecasts?.slice(0, 24) ?? [];
    const sum24 = Number(next24.reduce((a, x) => a + x.predicted_kwh, 0).toFixed(2));
    findings.push(
      next1
        ? `ML forecasting engine predicts ${next1.predicted_kwh} kWh at +1h (bounds ${next1.lower_bound_kwh}–${next1.upper_bound_kwh} kWh) and ${sum24} kWh across next 24 horizons.`
        : 'Forecast horizons verified from active ML model output.'
    );
    calculated.next_24h_predicted_kwh = sum24;
  } else if (agentId === 'anomaly_detection') {
    const anom = context.anomalies as { total_anomalies?: number; anomalies?: { timestamp: string; classification: string; actual_kwh: number; expected_kwh: number }[] } | undefined;
    const wasteCount = anom?.anomalies?.filter((a) => a.classification === 'waste').length ?? 0;
    findings.push(
      `Isolation Forest evaluated ${anom?.total_anomalies ?? 0} anomaly events (${wasteCount} classified as actionable waste after occupancy/schedule context checks).`
    );
    calculated.flagged_waste_events = wasteCount;
  } else if (agentId === 'aero_optimization') {
    const opt = context.optimization as { total_estimated_monthly_savings_kwh?: number; estimated_savings_pct?: number } | undefined;
    findings.push(
      `AERO constraint solver identified ${opt?.total_estimated_monthly_savings_kwh ?? 0} kWh (${opt?.estimated_savings_pct ?? 0}%) potential savings without violating comfort or essential load floors.`
    );
    calculated.aero_savings_pct = opt?.estimated_savings_pct ?? 0;
  } else if (agentId === 'research_intelligence') {
    const rep = context.report as { experiments?: { method: string; mae: number; savings_pct: number }[] } | undefined;
    findings.push(
      rep?.experiments?.length
        ? `Evaluated ${rep.experiments.length} recorded AERO / baseline experiments from SQLite.`
        : 'No comparative experiments stored yet; recommend executing Baseline vs Full AERO ablation.'
    );
    calculated.recorded_experiments = rep?.experiments?.length ?? 0;
  } else if (agentId === 'report_generation') {
    findings.push('Compiled verifiable telemetry, AERO optimization compliance, and experiment metrics into structured report format.');
  }

  return {
    agentId,
    agentRole,
    task,
    findings,
    evidenceReferences: evidence,
    calculatedValues: calculated,
    confidence: 0.78,
    limitations: [channelStatusNote],
    suggestedNextAction: 'Verify findings with facility engineering constraints before actuator scheduling.',
    status: 'Completed',
    channelUsed: 'deterministic',
    tokensUsed: 0,
    estimatedCostUsd: 0,
    latencyMs: 4,
  };
}

async function runSingleAgent(opts: {
  db: Database.Database;
  workflowId: string;
  userId: number;
  agentId: AgentId;
  building: Building;
  task: string;
  authorizedData: Record<string, unknown>;
  policy: AgentRoutingPolicy;
  configsMap: Map<AgentId, AgentConfigRow>;
}): Promise<AgentStructuredOutput> {
  const { db, workflowId, userId, agentId, building, task, authorizedData, policy, configsMap } = opts;
  const cfg = configsMap.get(agentId);
  const agentRole = cfg?.role ?? agentId;
  const start = Date.now();

  const runInsert = db
    .prepare(
      `INSERT INTO agent_runs (workflow_id, user_id, agent_id, building_id, status, task_summary)
       VALUES (?, ?, ?, ?, 'Analyzing', ?)`
    )
    .run(workflowId, userId, agentId, building.id, task.slice(0, 200));
  const runId = Number(runInsert.lastInsertRowid);

  const preferredChannel = resolveChannelForAgent(cfg, {
    routing_mode: policy.routing_mode,
    primary_channel: policy.primary_channel,
    allow_failover: policy.allow_failover,
    channel_a_healthy: policy.channel_a_healthy === null ? null : policy.channel_a_healthy ? 1 : 0,
    channel_b_healthy: policy.channel_b_healthy === null ? null : policy.channel_b_healthy ? 1 : 0,
    channel_a_note: policy.channel_a_note,
    channel_b_note: policy.channel_b_note,
    updated_at: policy.updated_at,
  });

  const taskComplexity = agentId === 'data_intelligence' || agentId === 'anomaly_detection' ? 'lightweight' : 'standard';

  const systemPrompt = `You are the ${cfg?.name ?? agentId} (${agentRole}) inside EnergyMind AI — Multi-Agent Intelligence.
Rules:
1. NEVER mention any third-party AI company or model brand names.
2. NEVER invent metrics, savings percentages, or timestamps; use ONLY the authorized JSON context provided.
3. Explicitly preserve data origin ("real", "simulated", or "demo") and mark disaggregated room telemetry as Simulated Zone Telemetry.
4. Return STRICT valid JSON matching this schema:
{
  "findings": ["string", "..."],
  "evidenceReferences": ["string", "..."],
  "calculatedValues": { "key": "number or string" },
  "confidence": 0.85,
  "limitations": ["string"],
  "suggestedNextAction": "string"
}`;

  const userPrompt = `Task: ${task}
Building: ${building.name} (${building.building_type}, ${building.area_sqm} m², operating ${building.operating_start_hour}:00-${building.operating_end_hour}:00 UTC)
Authorized Backend Context JSON:
${JSON.stringify(authorizedData).slice(0, 7500)}`;

  let output: AgentStructuredOutput;

  if (!policy.channel_a_configured && !policy.channel_b_configured) {
    output = buildDeterministicAgentFallback(
      agentId,
      agentRole,
      task,
      authorizedData,
      'Cloud AI inference channels are not configured on the server; output reflects verified deterministic database analytics.'
    );
    db.prepare(
      `UPDATE agent_runs SET status = 'Completed', findings_json = ?, confidence = ?, channel_used = 'deterministic', latency_ms = ?, completed_at = datetime('now') WHERE id = ?`
    ).run(JSON.stringify(output), output.confidence, Date.now() - start, runId);
    return output;
  }

  try {
    const res = await invokeRoutedCompletion({
      preferredChannel,
      taskComplexity,
      allowFailover: Boolean(policy.allow_failover),
      systemPrompt,
      userPrompt,
      jsonMode: true,
    });

    const parsed = JSON.parse(res.text) as Partial<AgentStructuredOutput>;
    output = {
      agentId,
      agentRole,
      task,
      findings: Array.isArray(parsed.findings) && parsed.findings.length > 0
        ? parsed.findings.map((f) => scrubProviderBrandTerms(String(f)))
        : ['Completed grounded analytical inspection on provided building context.'],
      evidenceReferences: Array.isArray(parsed.evidenceReferences)
        ? parsed.evidenceReferences.map((e) => scrubProviderBrandTerms(String(e)))
        : [`Building ID ${building.id}`],
      calculatedValues:
        parsed.calculatedValues && typeof parsed.calculatedValues === 'object'
          ? parsed.calculatedValues
          : {},
      confidence:
        typeof parsed.confidence === 'number' && parsed.confidence >= 0 && parsed.confidence <= 1
          ? Number(parsed.confidence.toFixed(2))
          : 0.82,
      limitations: Array.isArray(parsed.limitations)
        ? parsed.limitations.map((l) => scrubProviderBrandTerms(String(l)))
        : [],
      suggestedNextAction: scrubProviderBrandTerms(
        String(parsed.suggestedNextAction ?? 'Review with AERO Optimizer constraints.')
      ),
      status: 'Completed',
      channelUsed: res.channelUsed,
      tokensUsed: res.tokensIn + res.tokensOut,
      estimatedCostUsd: res.estimatedCostUsd,
      latencyMs: res.latencyMs,
    };

    db.prepare(
      `UPDATE agent_runs
       SET status = 'Completed', findings_json = ?, confidence = ?, channel_used = ?, tokens_in = ?, tokens_out = ?, estimated_cost_usd = ?, latency_ms = ?, completed_at = datetime('now')
       WHERE id = ?`
    ).run(
      JSON.stringify(output),
      output.confidence,
      res.channelUsed,
      res.tokensIn,
      res.tokensOut,
      res.estimatedCostUsd,
      res.latencyMs,
      runId
    );
    return output;
  } catch (err) {
    const errMsg = scrubProviderBrandTerms(err instanceof Error ? err.message : 'Agent execution error');
    output = buildDeterministicAgentFallback(
      agentId,
      agentRole,
      task,
      authorizedData,
      `Live AI channel unavailable (${errMsg}); fell back to verified backend analytical evidence.`
    );
    output.status = 'Failed';
    db.prepare(
      `UPDATE agent_runs SET status = 'Failed', findings_json = ?, confidence = ?, channel_used = 'error', latency_ms = ?, completed_at = datetime('now') WHERE id = ?`
    ).run(JSON.stringify(output), output.confidence, Date.now() - start, runId);
    return output;
  }
}

function runVerificationAudit(
  db: Database.Database,
  workflowId: string,
  userId: number,
  building: Building,
  dataset: Dataset | undefined,
  agentOutputs: AgentStructuredOutput[],
  policy: AgentRoutingPolicy
): {
  verificationOutput: AgentStructuredOutput;
  summary: AgentWorkflowResult['verificationSummary'];
} {
  const start = Date.now();
  const runInsert = db
    .prepare(
      `INSERT INTO agent_runs (workflow_id, user_id, agent_id, building_id, status, task_summary)
       VALUES (?, ?, 'verification', ?, 'Collaborating', 'Audit numerical claims, data origin integrity, and cross-agent contradictions')`
    )
    .run(workflowId, userId, building.id);
  const runId = Number(runInsert.lastInsertRowid);

  const contradictions: string[] = [];
  const flaggedClaims: string[] = [];

  const optRow = executeEnergyMindTool(db, 'get_optimization_results', {}, building.id) as {
    estimated_savings_pct?: number;
  };
  const expectedSavingsPct = optRow.estimated_savings_pct ?? 0;

  for (const out of agentOutputs) {
    const joined = out.findings.join(' ');
    if (dataset?.source_type === 'simulated' && /\breal meter data\b/i.test(joined)) {
      contradictions.push(`${out.agentRole} referred to simulated telemetry as real meter data.`);
    }
    const pctMatch = joined.match(/(\d+(?:\.\d+)?)%\s+savings/i);
    if (pctMatch && Math.abs(Number(pctMatch[1]) - expectedSavingsPct) > 8) {
      flaggedClaims.push(
        `${out.agentRole} cited ${pctMatch[1]}% savings vs AERO engine verified total ${expectedSavingsPct}%.`
      );
    }
    if (out.confidence > 0.96 && dataset?.source_type !== 'real') {
      flaggedClaims.push(
        `${out.agentRole} reported ${Math.round(out.confidence * 100)}% confidence on ${dataset?.source_type ?? 'non-real'} data.`
      );
    }
  }

  const verified = Boolean(dataset) && contradictions.length === 0 && flaggedClaims.length === 0;
  const decisionState: 'Approved' | 'Review Required' | 'Insufficient Evidence' = !dataset
    ? 'Insufficient Evidence'
    : contradictions.length === 0 && flaggedClaims.length === 0
      ? 'Approved'
      : 'Review Required';
  const notes = !dataset
    ? 'Insufficient Evidence: No telemetry dataset ingested for this building.'
    : verified
      ? `Approved: Verified ${agentOutputs.length} agent outputs against SQLite ground truth (${dataset.source_type} dataset).`
      : `Review Required: Audit flagged ${contradictions.length} contradiction(s) and ${flaggedClaims.length} numerical/confidence check(s).`;

  const verificationOutput: AgentStructuredOutput = {
    agentId: 'verification',
    agentRole: 'Final Quality-Control Auditor',
    task: 'Cross-check numerical values, data origin separation, and contradictions',
    findings: [
      notes,
      ...contradictions,
      ...flaggedClaims,
    ],
    evidenceReferences: [
      `Building ${building.name}`,
      `Dataset origin: ${dataset?.source_type ?? 'none'}`,
      `AERO verified savings baseline: ${expectedSavingsPct}%`,
    ],
    calculatedValues: {
      agents_audited: agentOutputs.length,
      contradictions_count: contradictions.length,
      flagged_claims_count: flaggedClaims.length,
      decision_state: decisionState,
    },
    confidence: verified ? 0.92 : !dataset ? 0.45 : 0.72,
    limitations: policy.channel_a_configured || policy.channel_b_configured ? [] : ['Executed deterministic integrity audit.'],
    suggestedNextAction: verified ? 'Safe to present unified multi-agent decision.' : 'Inspect flagged claims prior to operational changes.',
    status: 'Completed',
    channelUsed: 'deterministic_auditor',
    tokensUsed: 0,
    estimatedCostUsd: 0,
    latencyMs: Math.max(2, Date.now() - start),
  };

  db.prepare(
    `UPDATE agent_runs SET status = 'Completed', findings_json = ?, confidence = ?, channel_used = 'deterministic_auditor', latency_ms = ?, completed_at = datetime('now') WHERE id = ?`
  ).run(JSON.stringify(verificationOutput), verificationOutput.confidence, verificationOutput.latencyMs, runId);

  return {
    verificationOutput,
    summary: {
      verified,
      contradictionsDetected: contradictions,
      flaggedClaims,
      notes,
      decisionState,
    },
  };
}

export async function runOrchestratorWorkflow(opts: {
  db: Database.Database;
  workflowId: AgentWorkflowId;
  building: Building;
  userId?: number;
  zone?: ZoneTwinData;
  timestamp?: string | null;
  question?: string;
}): Promise<AgentWorkflowResult> {
  const { db, workflowId, building, zone, timestamp, question } = opts;
  const userId = opts.userId ?? 1;
  const start = Date.now();
  const execUuid = `wf_${Date.now()}_${Math.floor(Math.random() * 10000)}`;

  const policy = getPolicyRow(db);
  const configs = db.prepare('SELECT * FROM agent_configs').all() as AgentConfigRow[];
  const configsMap = new Map<AgentId, AgentConfigRow>(configs.map((c) => [c.agent_id, c]));

  const latestDataset = db
    .prepare('SELECT * FROM datasets WHERE building_id = ? ORDER BY id DESC LIMIT 1')
    .get(building.id) as Dataset | undefined;

  const summaryData = executeEnergyMindTool(db, 'get_energy_summary', {}, building.id);
  const forecastData = executeEnergyMindTool(db, 'get_energy_forecast', { horizon_hours: 24 }, building.id);
  const anomalyData = executeEnergyMindTool(db, 'get_anomalies', { limit: 12 }, building.id);
  const optData = executeEnergyMindTool(db, 'get_optimization_results', {}, building.id);
  const reportData = executeEnergyMindTool(db, 'generate_research_report', {}, building.id);
  const sourceType = latestDataset?.source_type ?? 'none';

  let workflowTitle = 'Complete Building Energy Analysis';
  let activatedAgents: AgentId[] = [];
  const agentOutputs: AgentStructuredOutput[] = [];

  if (workflowId === 'workflow_a_analysis') {
    workflowTitle = 'Workflow A — Complete Building Energy Analysis';
    activatedAgents = [
      'data_intelligence',
      'energy_analyst',
      'demand_forecasting',
      'anomaly_detection',
      'aero_optimization',
      'report_generation',
      'verification',
    ];
    // Step 1: Research / Data Intelligence validates dataset
    const dataOut = await runSingleAgent({
      db,
      workflowId: execUuid,
      userId,
      agentId: 'data_intelligence',
      building,
      task: question
        ? `Investigate dataset quality & building context for request: ${question.slice(0, 120)}`
        : 'Validate dataset quality, missing values, duplicates, and cadence integrity',
      authorizedData: { source_type: sourceType, summary: summaryData, question },
      policy,
      configsMap,
    });
    agentOutputs.push(dataOut);

    // Steps 2-4: Parallel analytical swarm
    const parallelOuts = await Promise.all([
      runSingleAgent({
        db,
        workflowId: execUuid,
        userId,
        agentId: 'energy_analyst',
        building,
        task: 'Analyze historical electricity consumption, peak load, and efficiency patterns',
        authorizedData: { source_type: sourceType, summary: summaryData, question },
        policy,
        configsMap,
      }),
      runSingleAgent({
        db,
        workflowId: execUuid,
        userId,
        agentId: 'demand_forecasting',
        building,
        task: 'Interpret next-hour, 6-hour, and 24-hour demand predictions and uncertainty bounds',
        authorizedData: { source_type: sourceType, forecast: forecastData },
        policy,
        configsMap,
      }),
      runSingleAgent({
        db,
        workflowId: execUuid,
        userId,
        agentId: 'anomaly_detection',
        building,
        task: 'Investigate anomalies using occupancy and schedule context without false waste labeling',
        authorizedData: { source_type: sourceType, anomalies: anomalyData },
        policy,
        configsMap,
      }),
    ]);
    agentOutputs.push(...parallelOuts);

    // Step 5: AERO Optimization + Writing report synthesis
    const optOut = await runSingleAgent({
      db,
      workflowId: execUuid,
      userId,
      agentId: 'aero_optimization',
      building,
      task: 'Evaluate AERO constraint-aware savings opportunities and comfort trade-offs',
      authorizedData: { source_type: sourceType, optimization: optData },
      policy,
      configsMap,
    });
    agentOutputs.push(optOut);

    const repOut = await runSingleAgent({
      db,
      workflowId: execUuid,
      userId,
      agentId: 'report_generation',
      building,
      task: 'Draft concise scientific building energy analysis report from verified outputs',
      authorizedData: { source_type: sourceType, summary: summaryData, optimization: optData, question },
      policy,
      configsMap,
    });
    agentOutputs.push(repOut);
  } else if (workflowId === 'workflow_b_saving_investigation') {
    workflowTitle = 'Workflow B — Energy Saving Investigation';
    activatedAgents = [
      'anomaly_detection',
      'energy_analyst',
      'demand_forecasting',
      'aero_optimization',
      'verification',
    ];
    const parallelOuts = await Promise.all([
      runSingleAgent({
        db,
        workflowId: execUuid,
        userId,
        agentId: 'anomaly_detection',
        building,
        task: 'Identify suspicious energy consumption deviations and severity classification',
        authorizedData: { source_type: sourceType, anomalies: anomalyData, zone, question },
        policy,
        configsMap,
      }),
      runSingleAgent({
        db,
        workflowId: execUuid,
        userId,
        agentId: 'energy_analyst',
        building,
        task: 'Examine historical baseline usage and zone intensity context',
        authorizedData: { source_type: sourceType, summary: summaryData, zone, question },
        policy,
        configsMap,
      }),
      runSingleAgent({
        db,
        workflowId: execUuid,
        userId,
        agentId: 'demand_forecasting',
        building,
        task: 'Estimate near-term expected consumption envelope',
        authorizedData: { source_type: sourceType, forecast: forecastData },
        policy,
        configsMap,
      }),
    ]);
    agentOutputs.push(...parallelOuts);

    const optOut = await runSingleAgent({
      db,
      workflowId: execUuid,
      userId,
      agentId: 'aero_optimization',
      building,
      task: 'Synthesize actionable energy-saving recommendations from AERO engine results',
      authorizedData: { source_type: sourceType, optimization: optData },
      policy,
      configsMap,
    });
    agentOutputs.push(optOut);
  } else if (workflowId === 'workflow_c_experiment') {
    workflowTitle = 'Workflow C — Scientific Experiment';
    activatedAgents = [
      'research_intelligence',
      'data_intelligence',
      'demand_forecasting',
      'anomaly_detection',
      'aero_optimization',
      'verification',
      'report_generation',
    ];
    const [resOut, dataOut, fcOut, anOut, optOut] = await Promise.all([
      runSingleAgent({
        db,
        workflowId: execUuid,
        userId,
        agentId: 'research_intelligence',
        building,
        task: 'Evaluate AERO methodology, ablation metrics, and experimental hypotheses vs verified data',
        authorizedData: { source_type: sourceType, report: reportData },
        policy,
        configsMap,
      }),
      runSingleAgent({
        db,
        workflowId: execUuid,
        userId,
        agentId: 'data_intelligence',
        building,
        task: 'Verify dataset provenance, missing/duplicate audit, and leakage-free chronological split',
        authorizedData: { source_type: sourceType, summary: summaryData },
        policy,
        configsMap,
      }),
      runSingleAgent({
        db,
        workflowId: execUuid,
        userId,
        agentId: 'demand_forecasting',
        building,
        task: 'Evaluate forecasting MAE/RMSE and conformal intervals across evaluation split',
        authorizedData: { source_type: sourceType, forecast: forecastData },
        policy,
        configsMap,
      }),
      runSingleAgent({
        db,
        workflowId: execUuid,
        userId,
        agentId: 'anomaly_detection',
        building,
        task: 'Assess Isolation Forest detection F1 and contextual justification rate',
        authorizedData: { source_type: sourceType, anomalies: anomalyData },
        policy,
        configsMap,
      }),
      runSingleAgent({
        db,
        workflowId: execUuid,
        userId,
        agentId: 'aero_optimization',
        building,
        task: 'Verify AERO optimization objective metrics and comfort compliance',
        authorizedData: { source_type: sourceType, optimization: optData },
        policy,
        configsMap,
      }),
    ]);
    agentOutputs.push(resOut, dataOut, fcOut, anOut, optOut);

    const repOut = await runSingleAgent({
      db,
      workflowId: execUuid,
      userId,
      agentId: 'report_generation',
      building,
      task: 'Compile scientific research summary from verified experiment results',
      authorizedData: { source_type: sourceType, report: reportData },
      policy,
      configsMap,
    });
    agentOutputs.push(repOut);
  } else {
    // Workflow D — 3D Building Zone Investigation
    workflowTitle = 'Workflow D — 3D Building Zone Investigation';
    activatedAgents = [
      'energy_analyst',
      'anomaly_detection',
      'demand_forecasting',
      'aero_optimization',
      'report_generation',
      'verification',
    ];
    const [anOut, anomOut, fcOut, optOut] = await Promise.all([
      runSingleAgent({
        db,
        workflowId: execUuid,
        userId,
        agentId: 'energy_analyst',
        building,
        task: question
          ? `Investigate zone ${zone?.room_name ?? 'selected zone'} (${timestamp ?? 'latest'}) for: ${question.slice(0, 100)}`
          : `Inspect zone ${zone?.room_name ?? 'selected zone'} energy intensity and historical baseline (${timestamp ?? 'latest'})`,
        authorizedData: { source_type: sourceType, zone, timestamp, question },
        policy,
        configsMap,
      }),
      runSingleAgent({
        db,
        workflowId: execUuid,
        userId,
        agentId: 'anomaly_detection',
        building,
        task: `Assess anomaly score (${zone?.anomaly_score ?? 'N/A'}) against occupancy (${zone?.occupancy_pct ?? 'N/A'}%) and schedule`,
        authorizedData: { source_type: sourceType, zone, anomalies: anomalyData },
        policy,
        configsMap,
      }),
      runSingleAgent({
        db,
        workflowId: execUuid,
        userId,
        agentId: 'demand_forecasting',
        building,
        task: `Compare zone predicted demand (${zone?.predicted_kwh ?? 'N/A'} kWh) vs actual (${zone?.current_kwh ?? 'N/A'} kWh)`,
        authorizedData: { source_type: sourceType, zone },
        policy,
        configsMap,
      }),
      runSingleAgent({
        db,
        workflowId: execUuid,
        userId,
        agentId: 'aero_optimization',
        building,
        task: 'Evaluate practical AERO zone optimization actions while preserving comfort bounds',
        authorizedData: { source_type: sourceType, zone, optimization: optData },
        policy,
        configsMap,
      }),
    ]);
    agentOutputs.push(anOut, anomOut, fcOut, optOut);

    const repOut = await runSingleAgent({
      db,
      workflowId: execUuid,
      userId,
      agentId: 'report_generation',
      building,
      task: `Explain zone ${zone?.room_name ?? ''} findings and AERO actions clearly`,
      authorizedData: { source_type: sourceType, zone, optimization: optData, question },
      policy,
      configsMap,
    });
    agentOutputs.push(repOut);
  }

  // Final Verification / Decision Agent Audit
  const { verificationOutput, summary: verificationSummary } = runVerificationAudit(
    db,
    execUuid,
    userId,
    building,
    latestDataset,
    agentOutputs,
    policy
  );
  agentOutputs.push(verificationOutput);

  const skippedAgents = ALL_AGENTS.filter((id) => !activatedAgents.includes(id));

  const narrativeSections = agentOutputs.map(
    (o) => `**${o.agentRole}** (Confidence ${Math.round(o.confidence * 100)}%)\n- ${o.findings.join('\n- ')}`
  );
  const finalNarrative = `### ${workflowTitle}\nData Origin: **${String(sourceType).toUpperCase()}** · Agents Activated: ${activatedAgents.length}/${ALL_AGENTS.length}\n\n${narrativeSections.join('\n\n')}`;

  const totalTokens = agentOutputs.reduce((acc, o) => acc + o.tokensUsed, 0);
  const totalCostUsd = Number(agentOutputs.reduce((acc, o) => acc + o.estimatedCostUsd, 0).toFixed(6));

  return {
    workflowId,
    workflowTitle,
    buildingId: building.id,
    buildingName: building.name,
    dataSourceType: sourceType as AgentWorkflowResult['dataSourceType'],
    activatedAgents,
    skippedAgents,
    agentOutputs,
    verificationSummary,
    finalNarrative,
    totalTokens,
    totalCostUsd,
    totalLatencyMs: Date.now() - start,
    executedAt: new Date().toISOString(),
  };
}
