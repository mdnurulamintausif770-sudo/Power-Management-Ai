import { describe, expect, it } from 'vitest';
import express from 'express';
import {
  cleanAndValidateCsvDataset,
  detectAnomaliesIsolationForest,
  evaluateContextDriftGate,
  generateSimulatedReadings,
  runAeroOptimization,
  runComparativeExperiment,
  trainAndPredictDemand,
} from '../server/aeroEngine.ts';
import { getDb } from '../server/db.ts';
import { createApiRouter } from '../server/routes.ts';
import type { Building, UserSettings } from '../src/types.ts';

const sampleBuilding: Building = {
  id: 1,
  name: 'Test Office',
  building_type: 'office',
  area_sqm: 5000,
  operating_start_hour: 8,
  operating_end_hour: 18,
  base_load_kw: 30,
  peak_load_kw: 180,
  comfort_min_c: 20,
  comfort_max_c: 24.5,
  essential_load_floor_kw: 24,
  location: 'Lab',
  notes: '',
  created_at: '2026-01-01',
};

const sampleSettings: UserSettings = {
  id: 1,
  ai_provider: 'gemini',
  gemini_model: 'gemini-4-hydrogen',
  openai_model: 'gpt-4o-mini',
  enable_openai_fallback: 0,
  cdg_drift_threshold: 2.2,
  cdg_min_evidence_window: 12,
  base_learning_rate: 0.04,
  lambda_energy: 1.0,
  lambda_peak: 0.45,
  lambda_comfort: 4.0,
  lambda_service: 10.0,
  updated_at: '2026-01-01',
};

describe('AERO Core Engine & Simulator', () => {
  it('generates reproducible seeded simulated datasets', () => {
    const runA = generateSimulatedReadings({
      buildingType: 'office',
      operatingStartHour: 8,
      operatingEndHour: 18,
      baseLoadKw: 30,
      peakLoadKw: 180,
      days: 7,
      baseTempC: 20,
      tempAmplitudeC: 4,
      occupancyPeakPct: 85,
      scenario: 'normal',
      seed: 777,
    });
    const runB = generateSimulatedReadings({
      buildingType: 'office',
      operatingStartHour: 8,
      operatingEndHour: 18,
      baseLoadKw: 30,
      peakLoadKw: 180,
      days: 7,
      baseTempC: 20,
      tempAmplitudeC: 4,
      occupancyPeakPct: 85,
      scenario: 'normal',
      seed: 777,
    });

    expect(runA.length).toBe(168);
    expect(runA[42].energy_kwh).toBe(runB[42].energy_kwh);
  });

  it('trains demand forecast with chronological split and uncertainty bounds', () => {
    const readings = generateSimulatedReadings({
      buildingType: 'school',
      operatingStartHour: 7,
      operatingEndHour: 16,
      baseLoadKw: 22,
      peakLoadKw: 135,
      days: 10,
      baseTempC: 19,
      tempAmplitudeC: 4,
      occupancyPeakPct: 88,
      scenario: 'normal',
      seed: 101,
    });

    const out = trainAndPredictDemand(readings, sampleBuilding, 'hourly');
    expect(out.predictions.length).toBe(readings.length);
    expect(out.horizonForecasts.length).toBe(24);
    expect(out.accuracyPct).toBeGreaterThan(70);
    expect(out.horizonForecasts[0].lower_bound_kwh).toBeLessThanOrEqual(out.horizonForecasts[0].upper_bound_kwh);
  });

  it('distinguishes justified special-event load from waste in Stage 3', () => {
    const readings = generateSimulatedReadings({
      buildingType: 'university',
      operatingStartHour: 7,
      operatingEndHour: 22,
      baseLoadKw: 80,
      peakLoadKw: 400,
      days: 10,
      baseTempC: 20,
      tempAmplitudeC: 4,
      occupancyPeakPct: 85,
      scenario: 'high_occupancy',
      seed: 412,
    });

    const out = trainAndPredictDemand(readings, sampleBuilding, 'hourly');
    const anomalies = detectAnomaliesIsolationForest(readings, out.predictions, sampleBuilding);
    const specialRows = anomalies.filter((_, idx) => readings[idx].is_special_event === 1);
    expect(specialRows.length).toBeGreaterThan(0);
    expect(specialRows.every((s) => s.classification === 'justified_event')).toBe(true);
  });

  it('respects hard essential load floor in Stage 4 constraint optimization', () => {
    const readings = generateSimulatedReadings({
      buildingType: 'office',
      operatingStartHour: 8,
      operatingEndHour: 18,
      baseLoadKw: 30,
      peakLoadKw: 180,
      days: 7,
      baseTempC: 21,
      tempAmplitudeC: 4,
      occupancyPeakPct: 85,
      scenario: 'normal',
      seed: 55,
    });

    const opt = runAeroOptimization(readings, sampleBuilding, sampleSettings);
    expect(opt.serviceViolations).toBe(0);
    expect(opt.comfortViolations).toBe(0);
    expect(opt.optimizedEnergyKwh).toBeLessThanOrEqual(opt.baselineEnergyKwh);
    expect(opt.hourlySchedule.every((s) => s.optimized_kwh >= sampleBuilding.essential_load_floor_kw)).toBe(true);
  });

  it('triggers Context-Drift Gate on long-term structural drift', () => {
    const readings = generateSimulatedReadings({
      buildingType: 'office',
      operatingStartHour: 8,
      operatingEndHour: 18,
      baseLoadKw: 30,
      peakLoadKw: 180,
      days: 14,
      baseTempC: 20,
      tempAmplitudeC: 4,
      occupancyPeakPct: 85,
      scenario: 'long_term_drift',
      seed: 204,
    });

    // Fit model only on pre-drift prefix to test CDG on tail shift
    const prefixForecast = trainAndPredictDemand(readings.slice(0, 180), sampleBuilding, 'hourly');
    const baselinePreds = readings.map((_, i) => prefixForecast.predictions[i % 168]);
    const cdg = evaluateContextDriftGate(readings, baselinePreds, 99, sampleSettings);

    expect(cdg.driftDetected).toBe(true);
    expect(cdg.eventType).toBe('cdg_drift_detected');
    expect(cdg.parameterDeltaNorm).toBeGreaterThan(0);
  });

  it('validates and cleans uploaded CSV datasets including monthly cadence detection', () => {
    const csv = [
      'timestamp,meter_reading,air_temperature',
      '2026-01-01T00:00:00Z,1200,14.2',
      '2026-02-01T00:00:00Z,1150,15.0',
      '2026-02-01T00:00:00Z,1150,15.0',
      '2026-03-01T00:00:00Z,,17.1',
      '2026-04-01T00:00:00Z,980,19.4',
    ].join('\n');

    const cleaned = cleanAndValidateCsvDataset(csv, {
      timestampCol: 'timestamp',
      energyCol: 'meter_reading',
      temperatureCol: 'air_temperature',
    });

    expect(cleaned.cadence).toBe('monthly');
    expect(cleaned.duplicateCount).toBe(1);
    expect(cleaned.missingCount).toBe(1);
    expect(cleaned.readings.length).toBe(4);
  });

  it('computes comparative experiment metrics with Saving % formula', () => {
    const readings = generateSimulatedReadings({
      buildingType: 'office',
      operatingStartHour: 8,
      operatingEndHour: 18,
      baseLoadKw: 30,
      peakLoadKw: 180,
      days: 7,
      baseTempC: 20,
      tempAmplitudeC: 4,
      occupancyPeakPct: 85,
      scenario: 'normal',
      seed: 12,
    });

    const full = runComparativeExperiment(readings, sampleBuilding, 'hourly', 'full_aero', sampleSettings);
    const base = runComparativeExperiment(readings, sampleBuilding, 'hourly', 'fixed_baseline', sampleSettings);

    expect(base.savings_pct).toBe(0);
    expect(full.savings_pct).toBeGreaterThan(0);
    expect(full.mae).toBeLessThan(base.mae);
  });
});

describe('Express API, Auth, Isolation & SQLite Integration', () => {
  it('enforces authentication, workspace isolation, projects CRUD, activity logs, and serves authenticated AERO/Twin/Agent endpoints', async () => {
    const prevGemini = process.env.GEMINI_API_KEY;
    const prevOpenAI = process.env.OPENAI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;

    const db = getDb(':memory:');
    const app = express();
    app.use(express.json());
    app.use('/api', createApiRouter(db));

    const server = app.listen(0);
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const base = `http://127.0.0.1:${port}`;

    try {
      const health = await fetch(`${base}/api/health`).then((r) => r.json());
      expect(health.status).toBe('ok');

      // 1. Unauthenticated protected endpoints must return 401
      const unauthOverview = await fetch(`${base}/api/overview`);
      expect(unauthOverview.status).toBe(401);
      const unauthProjects = await fetch(`${base}/api/projects`);
      expect(unauthProjects.status).toBe(401);

      // 2. Bootstrap workspace claim
      const boot = await fetch(`${base}/api/auth/bootstrap-status`).then((r) => r.json());
      expect(boot.hasConfiguredAccounts).toBe(false);

      const claimRes = await fetch(`${base}/api/auth/claim-workspace`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Lead Researcher',
          email: boot.initialWorkspaceEmail || 'research@energymind.ai',
          password: 'StrongPassword!2026',
        }),
      });
      expect(claimRes.status).toBe(200);
      const claimData = await claimRes.json();
      expect(claimData.token).toBeTruthy();
      const authHeaders1 = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${claimData.token}`,
      };

      // 3. Register duplicate email -> 409; register second isolated user -> 201
      const dupRes = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Duplicate',
          email: claimData.user.email,
          password: 'StrongPassword!2026',
          acceptTerms: true,
        }),
      });
      expect(dupRes.status).toBe(409);

      const reg2Res = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Second Analyst',
          email: 'analyst2@energymind.ai',
          password: 'StrongPassword!2026',
          acceptTerms: true,
        }),
      });
      expect(reg2Res.status).toBe(201);
      const reg2Data = await reg2Res.json();
      const authHeaders2 = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${reg2Data.token}`,
      };

      // Verify email + update profile + forgot password non-enumeration
      const verifyRes = await fetch(`${base}/api/auth/verify-email`, {
        method: 'POST',
        headers: authHeaders2,
        body: JSON.stringify({ token: reg2Data.verificationTokenPreview }),
      });
      expect(verifyRes.status).toBe(200);
      expect((await verifyRes.json()).verified).toBe(true);

      const forgotUnknown = await fetch(`${base}/api/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'nobody@example.com' }),
      });
      expect(forgotUnknown.status).toBe(200);

      // 4. Projects CRUD & cross-user isolation
      const createdProjRes = await fetch(`${base}/api/projects`, {
        method: 'POST',
        headers: authHeaders1,
        body: JSON.stringify({
          name: 'User 1 Smart Tower',
          building_type: 'office',
          description: 'Isolated workspace study',
        }),
      });
      expect(createdProjRes.status).toBe(201);
      const createdProj = await createdProjRes.json();

      // User 2 must not be allowed to patch or delete User 1's project
      const crossPatch = await fetch(`${base}/api/projects/${createdProj.project.id}`, {
        method: 'PATCH',
        headers: authHeaders2,
        body: JSON.stringify({ name: 'Hijacked' }),
      });
      expect(crossPatch.status).toBe(404);

      const patchProj = await fetch(`${base}/api/projects/${createdProj.project.id}`, {
        method: 'PATCH',
        headers: authHeaders1,
        body: JSON.stringify({ status: 'archived', name: 'User 1 Tower Archived' }),
      });
      expect(patchProj.status).toBe(200);
      expect((await patchProj.json()).project.status).toBe('archived');

      // 5. Buildings, Overview, AI Status, AERO Status for User 1
      const bldgs = await fetch(`${base}/api/buildings`, { headers: authHeaders1 }).then((r) => r.json());
      expect(bldgs.buildings.length).toBeGreaterThanOrEqual(5);

      const overview = await fetch(`${base}/api/overview`, { headers: authHeaders1 }).then((r) => r.json());
      expect(overview.dataset.source_type).toBe('demo');
      expect(overview.kpis.totalConsumptionKwh).toBeGreaterThan(0);

      const aiStatus = await fetch(`${base}/api/ai/status`, { headers: authHeaders1 }).then((r) => r.json());
      expect(aiStatus.configuredProvider).toBe('gemini');

      const aeroStatus = await fetch(`${base}/api/aero/status`, { headers: authHeaders1 }).then((r) => r.json());
      expect(['Initializing', 'Learning', 'Monitoring', 'Optimizing', 'Model Update Required']).toContain(
        aeroStatus.status
      );

      // 6. 3D Twin & Simulator
      const twin = await fetch(`${base}/api/twin/building?range=24h`, { headers: authHeaders1 }).then((r) => r.json());
      expect(twin.floorsCount).toBeGreaterThanOrEqual(2);
      expect(twin.zones.length).toBeGreaterThan(4);
      expect(twin.zones[0].data_source_label).toContain('Simulated Zone Telemetry');

      const simTwinRes = await fetch(`${base}/api/twin/simulate`, {
        method: 'POST',
        headers: authHeaders1,
        body: JSON.stringify({
          buildingName: 'Test 3D Annex',
          buildingType: 'office',
          floors: 3,
          roomsPerFloor: 4,
          areaSqm: 2400,
          days: 5,
          scenario: 'seasonal_change',
          seed: 99,
        }),
      }).then((r) => r.json());
      expect(simTwinRes.snapshot.floorsCount).toBe(3);
      expect(simTwinRes.snapshot.zones.filter((z: { is_corridor: number }) => !z.is_corridor).length).toBe(12);

      // 7. Search & Activity Logs
      const searchRes = await fetch(`${base}/api/search?q=Annex`, { headers: authHeaders1 }).then((r) => r.json());
      expect(searchRes.buildings.some((b: { name: string }) => b.name.includes('Test 3D Annex'))).toBe(true);

      const logsRes = await fetch(`${base}/api/activity-logs?limit=20`, { headers: authHeaders1 }).then((r) => r.json());
      expect(logsRes.logs.length).toBeGreaterThan(0);

      // 8. Multi-Agent Status & Configuration + Decision Agent state
      const agentStatus = await fetch(`${base}/api/agents/status`, { headers: authHeaders1 }).then((r) => r.json());
      expect(agentStatus.agents.length).toBe(8);
      expect(agentStatus.policy.primary_channel).toBe('channel_a');
      expect(agentStatus.policy.channel_a_healthy).toBeNull();

      const updatedAgentCfg = await fetch(`${base}/api/agents/config`, {
        method: 'PUT',
        headers: authHeaders1,
        body: JSON.stringify({
          agentId: 'energy_analyst',
          routing_mode: 'manual',
          assigned_channel: 'channel_a',
          policy: { routing_mode: 'auto', primary_channel: 'channel_a', allow_failover: true },
        }),
      }).then((r) => r.json());
      expect(updatedAgentCfg.policy.allow_failover).toBe(1);
      expect(updatedAgentCfg.agents.find((a: { agent_id: string }) => a.agent_id === 'energy_analyst')?.routing_mode).toBe('manual');

      // Selective Workflow A execution
      const wfARes = await fetch(`${base}/api/agents/workflow`, {
        method: 'POST',
        headers: authHeaders1,
        body: JSON.stringify({
          workflowId: 'workflow_a_analysis',
          buildingId: simTwinRes.building.id,
        }),
      }).then((r) => r.json());
      expect(wfARes.result.workflowId).toBe('workflow_a_analysis');
      expect(wfARes.result.activatedAgents.length).toBeLessThan(8);
      expect(wfARes.result.skippedAgents.length).toBeGreaterThan(0);
      expect(wfARes.result.verificationSummary.verified).toBe(true);
      expect(['Approved', 'Review Required', 'Insufficient Evidence']).toContain(
        wfARes.result.verificationSummary.decisionState
      );
      expect(wfARes.result.finalNarrative).not.toMatch(/gemini|openai|chatgpt|google ai/i);

      // Selective Workflow D via 3D Zone Explanation
      const zoneObj = simTwinRes.snapshot.zones[0];
      const explainRes = await fetch(`${base}/api/twin/explain-zone`, {
        method: 'POST',
        headers: authHeaders1,
        body: JSON.stringify({
          buildingId: simTwinRes.building.id,
          zone: zoneObj,
          timestamp: simTwinRes.snapshot.activeTimestamp,
        }),
      }).then((r) => r.json());
      expect(explainRes.workflow.workflowId).toBe('workflow_d_zone_investigation');
      expect(Array.isArray(explainRes.workflow.activatedAgents)).toBe(true);
      expect(explainRes.explanation.length).toBeGreaterThan(20);
      expect(explainRes.explanation).not.toMatch(/gemini|openai|chatgpt|google ai/i);
      expect(explainRes.model).toBe('EnergyMind Multi-Agent Intelligence');
    } finally {
      if (prevGemini !== undefined) process.env.GEMINI_API_KEY = prevGemini;
      if (prevOpenAI !== undefined) process.env.OPENAI_API_KEY = prevOpenAI;
      server.close();
    }
  });
});





