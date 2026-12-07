import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import type { Building, BuildingType, DataCadence, DataSourceType, UserSettings } from '../src/types.ts';
import {
  detectAnomaliesIsolationForest,
  evaluateContextDriftGate,
  generateSimulatedReadings,
  getBuildingProfileDefaults,
  runAeroOptimization,
  runComparativeExperiment,
  trainAndPredictDemand,
  type RawReadingInput,
} from './aeroEngine.ts';
import { ensureBuildingZones } from './twinEngine.ts';

let dbInstance: Database.Database | null = null;

export function getDb(customPath?: string): Database.Database {
  if (dbInstance && !customPath) return dbInstance;

  const dbPath = customPath || process.env.DATABASE_PATH || path.resolve(process.cwd(), 'data', 'energymind.db');
  if (dbPath !== ':memory:') {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  runMigrations(db);
  seedInitialDemoData(db);

  if (!customPath) {
    dbInstance = db;
  }
  return db;
}

export function runMigrations(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const applied = new Set<number>(
    (db.prepare('SELECT version FROM schema_migrations').all() as { version: number }[]).map((r) => r.version)
  );

  if (!applied.has(1)) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'researcher',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS buildings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL DEFAULT 1,
        name TEXT NOT NULL,
        building_type TEXT NOT NULL,
        area_sqm REAL NOT NULL,
        operating_start_hour INTEGER NOT NULL,
        operating_end_hour INTEGER NOT NULL,
        base_load_kw REAL NOT NULL,
        peak_load_kw REAL NOT NULL,
        comfort_min_c REAL NOT NULL DEFAULT 20.0,
        comfort_max_c REAL NOT NULL DEFAULT 24.5,
        essential_load_floor_kw REAL NOT NULL,
        location TEXT NOT NULL DEFAULT 'Research Campus',
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS datasets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        building_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        source_type TEXT NOT NULL CHECK (source_type IN ('real', 'simulated', 'demo')),
        cadence TEXT NOT NULL DEFAULT 'hourly' CHECK (cadence IN ('hourly', 'daily', 'monthly')),
        row_count INTEGER NOT NULL,
        missing_count INTEGER NOT NULL DEFAULT 0,
        duplicate_count INTEGER NOT NULL DEFAULT 0,
        quality_score REAL NOT NULL DEFAULT 100.0,
        columns_json TEXT NOT NULL DEFAULT '[]',
        start_timestamp TEXT NOT NULL,
        end_timestamp TEXT NOT NULL,
        file_name TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (building_id) REFERENCES buildings(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS energy_readings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        dataset_id INTEGER NOT NULL,
        building_id INTEGER NOT NULL,
        timestamp TEXT NOT NULL,
        energy_kwh REAL NOT NULL,
        predicted_kwh REAL,
        temperature_c REAL,
        occupancy_pct REAL,
        is_holiday INTEGER NOT NULL DEFAULT 0,
        is_special_event INTEGER NOT NULL DEFAULT 0,
        source_type TEXT NOT NULL DEFAULT 'demo',
        anomaly_score REAL,
        is_anomaly INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE,
        FOREIGN KEY (building_id) REFERENCES buildings(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_readings_dataset_ts ON energy_readings(dataset_id, timestamp);
      CREATE INDEX IF NOT EXISTS idx_readings_building ON energy_readings(building_id, timestamp);

      CREATE TABLE IF NOT EXISTS model_versions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        building_id INTEGER NOT NULL,
        dataset_id INTEGER NOT NULL,
        algorithm TEXT NOT NULL,
        version_tag TEXT NOT NULL,
        weights_json TEXT NOT NULL,
        train_mae REAL NOT NULL,
        val_mae REAL NOT NULL,
        test_mae REAL NOT NULL,
        val_rmse REAL NOT NULL,
        accuracy_pct REAL NOT NULL,
        training_rows INTEGER NOT NULL,
        cadence TEXT NOT NULL DEFAULT 'hourly',
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (building_id) REFERENCES buildings(id) ON DELETE CASCADE,
        FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS forecasts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        building_id INTEGER NOT NULL,
        dataset_id INTEGER NOT NULL,
        model_version_id INTEGER,
        horizon_hours INTEGER NOT NULL,
        target_timestamp TEXT NOT NULL,
        predicted_kwh REAL NOT NULL,
        lower_bound_kwh REAL NOT NULL,
        upper_bound_kwh REAL NOT NULL,
        actual_kwh REAL,
        mae REAL,
        rmse REAL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (building_id) REFERENCES buildings(id) ON DELETE CASCADE,
        FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS anomalies (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        building_id INTEGER NOT NULL,
        dataset_id INTEGER NOT NULL,
        timestamp TEXT NOT NULL,
        actual_kwh REAL NOT NULL,
        expected_kwh REAL NOT NULL,
        residual_kwh REAL NOT NULL,
        isolation_score REAL NOT NULL,
        context_note TEXT NOT NULL,
        classification TEXT NOT NULL CHECK (classification IN ('waste', 'justified_event', 'sensor_spike')),
        severity TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high')),
        acknowledged INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (building_id) REFERENCES buildings(id) ON DELETE CASCADE,
        FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS recommendations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        building_id INTEGER NOT NULL,
        dataset_id INTEGER NOT NULL,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        description TEXT NOT NULL,
        estimated_savings_kwh REAL NOT NULL,
        estimated_savings_pct REAL NOT NULL,
        peak_reduction_kw REAL NOT NULL,
        comfort_impact TEXT NOT NULL,
        service_impact TEXT NOT NULL,
        objective_score REAL NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'dismissed')),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (building_id) REFERENCES buildings(id) ON DELETE CASCADE,
        FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS experiments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        building_id INTEGER NOT NULL,
        dataset_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        method TEXT NOT NULL,
        config_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'completed',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (building_id) REFERENCES buildings(id) ON DELETE CASCADE,
        FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS experiment_results (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        experiment_id INTEGER NOT NULL,
        mae REAL NOT NULL,
        rmse REAL NOT NULL,
        accuracy_pct REAL NOT NULL,
        baseline_energy_kwh REAL NOT NULL,
        optimized_energy_kwh REAL NOT NULL,
        savings_pct REAL NOT NULL,
        peak_demand_kw REAL NOT NULL,
        anomaly_precision REAL NOT NULL,
        anomaly_recall REAL NOT NULL,
        anomaly_f1 REAL NOT NULL,
        comfort_violations INTEGER NOT NULL,
        adaptation_time_steps INTEGER NOT NULL,
        cross_building_score REAL NOT NULL,
        summary_json TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (experiment_id) REFERENCES experiments(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS learning_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        building_id INTEGER NOT NULL,
        model_version_id INTEGER,
        event_type TEXT NOT NULL,
        drift_statistic REAL NOT NULL,
        threshold REAL NOT NULL,
        residual_mean REAL NOT NULL,
        residual_std REAL NOT NULL,
        confidence_score REAL NOT NULL,
        data_quality_score REAL NOT NULL,
        learning_rate_eta REAL NOT NULL,
        parameter_delta_norm REAL NOT NULL,
        trigger_reason TEXT NOT NULL,
        action_taken TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (building_id) REFERENCES buildings(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS chat_sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        building_id INTEGER,
        title TEXT NOT NULL,
        provider TEXT NOT NULL DEFAULT 'gemini',
        model TEXT NOT NULL DEFAULT 'gemini-4-hydrogen',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS chat_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id INTEGER NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'tool')),
        content TEXT NOT NULL,
        tool_calls_json TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS user_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        ai_provider TEXT NOT NULL DEFAULT 'gemini',
        gemini_model TEXT NOT NULL DEFAULT 'gemini-4-hydrogen',
        openai_model TEXT NOT NULL DEFAULT 'gpt-4o-mini',
        enable_openai_fallback INTEGER NOT NULL DEFAULT 0,
        cdg_drift_threshold REAL NOT NULL DEFAULT 2.4,
        cdg_min_evidence_window INTEGER NOT NULL DEFAULT 12,
        base_learning_rate REAL NOT NULL DEFAULT 0.04,
        lambda_energy REAL NOT NULL DEFAULT 1.0,
        lambda_peak REAL NOT NULL DEFAULT 0.45,
        lambda_comfort REAL NOT NULL DEFAULT 4.0,
        lambda_service REAL NOT NULL DEFAULT 10.0,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);

    db.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)').run(1, 'initial_energymind_schema');
  }

  if (!applied.has(2)) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS building_zones (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        building_id INTEGER NOT NULL,
        floor_number INTEGER NOT NULL,
        room_code TEXT NOT NULL,
        room_name TEXT NOT NULL,
        room_type TEXT NOT NULL,
        area_sqm REAL NOT NULL,
        grid_x REAL NOT NULL,
        grid_z REAL NOT NULL,
        width REAL NOT NULL,
        depth REAL NOT NULL,
        share_weight REAL NOT NULL DEFAULT 1.0,
        is_corridor INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY (building_id) REFERENCES buildings(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_zones_building ON building_zones(building_id, floor_number);
    `);
    db.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)').run(2, 'building_zones_3d_twin');
  }

  if (!applied.has(3)) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS agent_configs (
        agent_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        role TEXT NOT NULL,
        description TEXT NOT NULL,
        routing_mode TEXT NOT NULL DEFAULT 'auto',
        assigned_channel TEXT NOT NULL DEFAULT 'auto',
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS agent_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        workflow_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        building_id INTEGER,
        status TEXT NOT NULL,
        task_summary TEXT NOT NULL,
        findings_json TEXT,
        confidence REAL NOT NULL DEFAULT 0,
        channel_used TEXT NOT NULL DEFAULT 'deterministic',
        tokens_in INTEGER NOT NULL DEFAULT 0,
        tokens_out INTEGER NOT NULL DEFAULT 0,
        estimated_cost_usd REAL NOT NULL DEFAULT 0,
        latency_ms INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        completed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_agent_runs_agent ON agent_runs(agent_id, id DESC);
      CREATE INDEX IF NOT EXISTS idx_agent_runs_wf ON agent_runs(workflow_id);

      CREATE TABLE IF NOT EXISTS agent_routing_policy (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        routing_mode TEXT NOT NULL DEFAULT 'auto',
        primary_channel TEXT NOT NULL DEFAULT 'channel_a',
        allow_failover INTEGER NOT NULL DEFAULT 0,
        channel_a_healthy INTEGER,
        channel_b_healthy INTEGER,
        channel_a_note TEXT NOT NULL DEFAULT 'Not yet tested',
        channel_b_note TEXT NOT NULL DEFAULT 'Not yet tested',
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);

    db.prepare(`INSERT OR IGNORE INTO agent_routing_policy (id) VALUES (1)`).run();

    const defaultAgents = [
      [
        'energy_analyst',
        'Energy Analyst Agent',
        'Consumption & Efficiency Analyst',
        'Analyzes historical electricity usage, daily/weekly trends, intensity metrics, and efficiency deviations.',
      ],
      [
        'demand_forecasting',
        'Demand Forecasting Agent',
        'Forecast Interpretation Specialist',
        'Interprets 1h, 6h, and 24h ML predictions and explains prediction confidence bounds.',
      ],
      [
        'anomaly_detection',
        'Anomaly Detection Agent',
        'Contextual Waste Investigator',
        'Reviews Isolation Forest residuals alongside occupancy and schedules before flagging waste.',
      ],
      [
        'aero_optimization',
        'AERO Optimization Agent',
        'Constraint Optimization Strategist',
        'Collaborates with the AERO solver to translate verified mathematical savings into operational actions.',
      ],
      [
        'research_intelligence',
        'Research Intelligence Agent',
        'Scientific Experiment Architect',
        'Analyzes ablation studies, benchmarks algorithms, and separates verified evidence from hypotheses.',
      ],
      [
        'data_intelligence',
        'Data Intelligence Agent',
        'Dataset Quality & Integrity Auditor',
        'Inspects uploaded CSV datasets for missing values, duplicate timestamps, cadence validity, and leakage.',
      ],
      [
        'report_generation',
        'Report Generation Agent',
        'Technical Documentation Compiler',
        'Compiles grounded building performance summaries and experimental research reports.',
      ],
      [
        'verification',
        'Verification Agent',
        'Final Quality-Control Auditor',
        'Audits numerical consistency, real vs simulated origin integrity, and cross-agent contradictions.',
      ],
    ];

    const insAgent = db.prepare(
      `INSERT OR IGNORE INTO agent_configs (agent_id, name, role, description) VALUES (?, ?, ?, ?)`
    );
    for (const [id, name, role, desc] of defaultAgents) {
      insAgent.run(id, name, role, desc);
    }

    db.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)').run(3, 'multi_agent_system');
  }

  if (!applied.has(4)) {
    const ensureColumn = (table: string, column: string, definition: string) => {
      const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
      if (!cols.some((c) => c.name === column)) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      }
    };

    ensureColumn('users', 'password_hash', 'TEXT');
    ensureColumn('users', 'email_verified', 'INTEGER NOT NULL DEFAULT 0');
    ensureColumn('users', 'verification_token', 'TEXT');
    ensureColumn('users', 'reset_token', 'TEXT');
    ensureColumn('users', 'reset_expires_at', 'TEXT');
    ensureColumn('users', 'avatar_url', "TEXT NOT NULL DEFAULT ''");
    ensureColumn('users', 'preferred_theme', "TEXT NOT NULL DEFAULT 'dark'");
    ensureColumn('users', 'notification_prefs_json', "TEXT NOT NULL DEFAULT '{}'");
    ensureColumn('users', 'updated_at', "TEXT NOT NULL DEFAULT ''");

    ensureColumn('buildings', 'project_id', 'INTEGER');
    ensureColumn('chat_sessions', 'user_id', 'INTEGER NOT NULL DEFAULT 1');
    ensureColumn('agent_runs', 'user_id', 'INTEGER NOT NULL DEFAULT 1');

    db.exec(`
      CREATE TABLE IF NOT EXISTS user_sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_user_sessions_hash ON user_sessions(token_hash);

      CREATE TABLE IF NOT EXISTS projects (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        building_type TEXT NOT NULL DEFAULT 'office',
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
        active_building_id INTEGER,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_projects_user ON projects(user_id, status);

      CREATE TABLE IF NOT EXISTS activity_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        project_id INTEGER,
        building_id INTEGER,
        category TEXT NOT NULL,
        action TEXT NOT NULL,
        detail TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'completed',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_activity_user ON activity_logs(user_id, id DESC);
    `);

    // Group existing user 1 demo buildings into a default project if none exists
    const u1 = db.prepare('SELECT id FROM users WHERE id = 1').get() as { id: number } | undefined;
    if (u1) {
      const existingProj = db.prepare('SELECT id FROM projects WHERE user_id = 1 LIMIT 1').get() as { id: number } | undefined;
      if (!existingProj) {
        const firstBldg = db.prepare('SELECT id FROM buildings WHERE user_id = 1 ORDER BY id ASC LIMIT 1').get() as
          | { id: number }
          | undefined;
        const pRes = db
          .prepare(
            `INSERT INTO projects (user_id, name, building_type, description, status, active_building_id)
             VALUES (1, 'Campus Energy Benchmark Suite', 'school', 'Default research project containing multi-building AERO demo profiles.', 'active', ?)`
          )
          .run(firstBldg?.id ?? null);
        db.prepare('UPDATE buildings SET project_id = ? WHERE user_id = 1 AND project_id IS NULL').run(pRes.lastInsertRowid);
      }
    }

    db.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)').run(4, 'auth_projects_activity_logs');
  }
}

export function ingestAndRunAeroPipeline(
  db: Database.Database,
  opts: {
    building: Building;
    datasetName: string;
    sourceType: DataSourceType;
    cadence: DataCadence;
    readings: RawReadingInput[];
    missingCount?: number;
    duplicateCount?: number;
    qualityScore?: number;
    fileName?: string;
    settings: UserSettings;
  }
): { datasetId: number; modelVersionId: number } {
  const { building, datasetName, sourceType, cadence, readings, settings } = opts;

  const forecast = trainAndPredictDemand(readings, building, cadence);
  const anomalies = detectAnomaliesIsolationForest(readings, forecast.predictions, building);
  const opt = runAeroOptimization(readings, building, settings);
  const cdg = evaluateContextDriftGate(readings, forecast.predictions, opts.qualityScore ?? 100, settings);

  const insertDataset = db.prepare(`
    INSERT INTO datasets (
      building_id, name, source_type, cadence, row_count, missing_count, duplicate_count,
      quality_score, columns_json, start_timestamp, end_timestamp, file_name
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const dsResult = insertDataset.run(
    building.id,
    datasetName,
    sourceType,
    cadence,
    readings.length,
    opts.missingCount ?? 0,
    opts.duplicateCount ?? 0,
    opts.qualityScore ?? 100,
    JSON.stringify(['timestamp', 'energy_kwh', 'temperature_c', 'occupancy_pct']),
    readings[0].timestamp,
    readings[readings.length - 1].timestamp,
    opts.fileName ?? ''
  );
  const datasetId = Number(dsResult.lastInsertRowid);

  const insertReading = db.prepare(`
    INSERT INTO energy_readings (
      dataset_id, building_id, timestamp, energy_kwh, predicted_kwh, temperature_c,
      occupancy_pct, is_holiday, is_special_event, source_type, anomaly_score, is_anomaly
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertReadingsTx = db.transaction((rows: RawReadingInput[]) => {
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const a = anomalies[i];
      insertReading.run(
        datasetId,
        building.id,
        r.timestamp,
        r.energy_kwh,
        forecast.predictions[i] ?? null,
        r.temperature_c,
        r.occupancy_pct,
        r.is_holiday ? 1 : 0,
        r.is_special_event ? 1 : 0,
        sourceType,
        a?.isolation_score ?? null,
        a?.is_anomaly ? 1 : 0
      );
    }
  });
  insertReadingsTx(readings);

  // Deactivate previous model versions for this building
  db.prepare('UPDATE model_versions SET is_active = 0 WHERE building_id = ?').run(building.id);

  const existingVersions = (
    db.prepare('SELECT COUNT(*) as cnt FROM model_versions WHERE building_id = ?').get(building.id) as { cnt: number }
  ).cnt;
  const versionTag = `aero-v${existingVersions + 1}.0`;

  const mvRes = db
    .prepare(
      `INSERT INTO model_versions (
        building_id, dataset_id, algorithm, version_tag, weights_json, train_mae, val_mae,
        test_mae, val_rmse, accuracy_pct, training_rows, cadence, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
    )
    .run(
      building.id,
      datasetId,
      'AERO Ridge + GBDT Ensemble',
      versionTag,
      JSON.stringify(forecast.weights),
      forecast.trainMae,
      forecast.valMae,
      forecast.testMae,
      forecast.valRmse,
      forecast.accuracyPct,
      readings.length,
      cadence
    );
  const modelVersionId = Number(mvRes.lastInsertRowid);

  // Store horizon forecasts
  db.prepare('DELETE FROM forecasts WHERE building_id = ? AND dataset_id = ?').run(building.id, datasetId);
  const insertForecast = db.prepare(`
    INSERT INTO forecasts (
      building_id, dataset_id, model_version_id, horizon_hours, target_timestamp,
      predicted_kwh, lower_bound_kwh, upper_bound_kwh, mae, rmse
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertForecastTx = db.transaction(() => {
    for (const hf of forecast.horizonForecasts) {
      insertForecast.run(
        building.id,
        datasetId,
        modelVersionId,
        hf.horizon_hours,
        hf.target_timestamp,
        hf.predicted_kwh,
        hf.lower_bound_kwh,
        hf.upper_bound_kwh,
        forecast.valMae,
        forecast.valRmse
      );
    }
  });
  insertForecastTx();

  // Store flagged anomalies
  const insertAnom = db.prepare(`
    INSERT INTO anomalies (
      building_id, dataset_id, timestamp, actual_kwh, expected_kwh, residual_kwh,
      isolation_score, context_note, classification, severity
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertAnomTx = db.transaction(() => {
    for (const a of anomalies.filter((item) => item.is_anomaly).slice(-30)) {
      insertAnom.run(
        building.id,
        datasetId,
        a.timestamp,
        a.actual_kwh,
        a.expected_kwh,
        a.residual_kwh,
        a.isolation_score,
        a.context_note,
        a.classification,
        a.severity
      );
    }
  });
  insertAnomTx();

  // Store constraint-aware recommendations
  const insertRec = db.prepare(`
    INSERT INTO recommendations (
      building_id, dataset_id, title, category, description, estimated_savings_kwh,
      estimated_savings_pct, peak_reduction_kw, comfort_impact, service_impact, objective_score
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertRecTx = db.transaction(() => {
    for (const rec of opt.recommendations) {
      insertRec.run(
        building.id,
        datasetId,
        rec.title,
        rec.category,
        rec.description,
        rec.estimated_savings_kwh,
        rec.estimated_savings_pct,
        rec.peak_reduction_kw,
        rec.comfort_impact,
        rec.service_impact,
        rec.objective_score
      );
    }
  });
  insertRecTx();

  // Record CDG learning event
  db.prepare(
    `INSERT INTO learning_events (
      building_id, model_version_id, event_type, drift_statistic, threshold, residual_mean,
      residual_std, confidence_score, data_quality_score, learning_rate_eta,
      parameter_delta_norm, trigger_reason, action_taken
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    building.id,
    modelVersionId,
    existingVersions === 0 ? 'initial_train' : cdg.eventType,
    cdg.driftStatistic,
    cdg.threshold,
    cdg.residualMean,
    cdg.residualStd,
    cdg.confidenceScore,
    cdg.dataQualityScore,
    cdg.learningRateEta,
    cdg.parameterDeltaNorm,
    existingVersions === 0
      ? `Initial AERO Stage 1-5 training on ${readings.length} ${cadence} observations (${sourceType}).`
      : cdg.triggerReason,
    existingVersions === 0
      ? `Initialized ${versionTag} (Val MAE ${forecast.valMae} kWh, Accuracy ${forecast.accuracyPct}%).`
      : cdg.actionTaken
  );

  return { datasetId, modelVersionId };
}

function seedInitialDemoData(db: Database.Database): void {
  const userCount = (db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number }).cnt;
  if (userCount === 0) {
    db.prepare('INSERT INTO users (email, name, role) VALUES (?, ?, ?)').run(
      'researcher@energymind.ai',
      'Lead Energy Researcher',
      'admin'
    );
  }

  const settingsCount = (db.prepare('SELECT COUNT(*) as cnt FROM user_settings').get() as { cnt: number }).cnt;
  if (settingsCount === 0) {
    db.prepare('INSERT INTO user_settings (id) VALUES (1)').run();
  }

  const bldgCount = (db.prepare('SELECT COUNT(*) as cnt FROM buildings').get() as { cnt: number }).cnt;
  if (bldgCount > 0) return;

  const settings = db.prepare('SELECT * FROM user_settings WHERE id = 1').get() as UserSettings;

  const demoSpecs: {
    name: string;
    type: BuildingType;
    location: string;
    scenario: 'normal' | 'high_occupancy' | 'long_term_drift';
    seed: number;
    days: number;
    notes: string;
  }[] = [
    {
      name: 'Northbridge High School',
      type: 'school',
      location: 'North Campus · Zone A',
      scenario: 'normal',
      seed: 101,
      days: 14,
      notes: 'Demo school profile with daytime classroom occupancy and occasional overnight HVAC anomalies.',
    },
    {
      name: 'Meridian Tech Hub',
      type: 'office',
      location: 'Downtown District · Tower 2',
      scenario: 'long_term_drift',
      seed: 204,
      days: 14,
      notes: 'Demo commercial office exhibiting gradual tenant expansion drift for CDG evaluation.',
    },
    {
      name: 'Oakwood Smart Residence',
      type: 'home',
      location: 'Suburban Feeder 4',
      scenario: 'normal',
      seed: 309,
      days: 14,
      notes: 'Demo residential home with morning/evening occupancy peaks and heat pump base load.',
    },
    {
      name: 'Westlake University Science Hall',
      type: 'university',
      location: 'Westlake Campus',
      scenario: 'high_occupancy',
      seed: 412,
      days: 14,
      notes: 'Demo university laboratory building including special symposium high-occupancy events.',
    },
    {
      name: 'Central Civic Library',
      type: 'library',
      location: 'Civic Square',
      scenario: 'normal',
      seed: 518,
      days: 14,
      notes: 'Demo municipal library operating 7 days/week with climate-controlled archives.',
    },
  ];

  for (const spec of demoSpecs) {
    const d = getBuildingProfileDefaults(spec.type);
    const res = db
      .prepare(
        `INSERT INTO buildings (
          user_id, name, building_type, area_sqm, operating_start_hour, operating_end_hour,
          base_load_kw, peak_load_kw, comfort_min_c, comfort_max_c, essential_load_floor_kw,
          location, notes
        ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, 20.0, 24.5, ?, ?, ?)`
      )
      .run(
        spec.name,
        spec.type,
        d.areaSqm,
        d.operatingStartHour,
        d.operatingEndHour,
        d.baseLoadKw,
        d.peakLoadKw,
        d.essentialFloorKw,
        spec.location,
        spec.notes
      );

    const building = db.prepare('SELECT * FROM buildings WHERE id = ?').get(res.lastInsertRowid) as Building;
    ensureBuildingZones(db, building);

    const rawReadings = generateSimulatedReadings({
      buildingType: spec.type,
      operatingStartHour: d.operatingStartHour,
      operatingEndHour: d.operatingEndHour,
      baseLoadKw: d.baseLoadKw,
      peakLoadKw: d.peakLoadKw,
      days: spec.days,
      baseTempC: 19.5,
      tempAmplitudeC: 4.5,
      occupancyPeakPct: 86,
      scenario: spec.scenario,
      seed: spec.seed,
      startDate: '2026-11-23T00:00:00.000Z',
    }).map((r) => ({ ...r, source_type: 'demo' as DataSourceType }));

    const { datasetId } = ingestAndRunAeroPipeline(db, {
      building,
      datasetName: `${spec.name} — 14-Day Demo Telemetry`,
      sourceType: 'demo',
      cadence: 'hourly',
      readings: rawReadings,
      qualityScore: 99.6,
      settings,
    });

    // For Meridian Tech Hub (drift demo), also log a second CDG evaluation event on the tail window so CDG history is rich and grounded
    if (spec.scenario === 'long_term_drift') {
      const readings = db
        .prepare('SELECT * FROM energy_readings WHERE dataset_id = ? ORDER BY timestamp ASC')
        .all(datasetId) as {
        timestamp: string;
        energy_kwh: number;
        predicted_kwh: number;
        temperature_c: number | null;
        occupancy_pct: number | null;
        is_holiday: number;
        is_special_event: number;
      }[];
      const cdgDrift = evaluateContextDriftGate(
        readings.map((r) => ({
          timestamp: r.timestamp,
          energy_kwh: r.energy_kwh,
          temperature_c: r.temperature_c,
          occupancy_pct: r.occupancy_pct,
          is_holiday: r.is_holiday,
          is_special_event: r.is_special_event,
        })),
        readings.map((r) => r.predicted_kwh),
        99.6,
        settings
      );
      db.prepare(
        `INSERT INTO learning_events (
          building_id, event_type, drift_statistic, threshold, residual_mean, residual_std,
          confidence_score, data_quality_score, learning_rate_eta, parameter_delta_norm,
          trigger_reason, action_taken
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        building.id,
        cdgDrift.eventType,
        cdgDrift.driftStatistic,
        cdgDrift.threshold,
        cdgDrift.residualMean,
        cdgDrift.residualStd,
        cdgDrift.confidenceScore,
        cdgDrift.dataQualityScore,
        cdgDrift.learningRateEta,
        cdgDrift.parameterDeltaNorm,
        cdgDrift.triggerReason,
        cdgDrift.actionTaken
      );
    }

    // Seed initial baseline vs Full AERO comparison on the first demo building so Research Lab starts with verifiable records
    if (spec.seed === 101) {
      const readings = db
        .prepare('SELECT * FROM energy_readings WHERE dataset_id = ? ORDER BY timestamp ASC')
        .all(datasetId) as RawReadingInput[];
      for (const method of ['fixed_baseline', 'prediction_opt', 'full_aero'] as const) {
        const expRes = db
          .prepare('INSERT INTO experiments (building_id, dataset_id, name, method, config_json) VALUES (?, ?, ?, ?, ?)')
          .run(
            building.id,
            datasetId,
            `Initial Benchmark · ${method}`,
            method,
            JSON.stringify({ source: 'demo', days: spec.days })
          );
        const metrics = runComparativeExperiment(readings, building, 'hourly', method, settings);
        db.prepare(
          `INSERT INTO experiment_results (
            experiment_id, mae, rmse, accuracy_pct, baseline_energy_kwh, optimized_energy_kwh,
            savings_pct, peak_demand_kw, anomaly_precision, anomaly_recall, anomaly_f1,
            comfort_violations, adaptation_time_steps, cross_building_score, summary_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          expRes.lastInsertRowid,
          metrics.mae,
          metrics.rmse,
          metrics.accuracy_pct,
          metrics.baseline_energy_kwh,
          metrics.optimized_energy_kwh,
          metrics.savings_pct,
          metrics.peak_demand_kw,
          metrics.anomaly_precision,
          metrics.anomaly_recall,
          metrics.anomaly_f1,
          metrics.comfort_violations,
          metrics.adaptation_time_steps,
          metrics.cross_building_score,
          metrics.summary_json
        );
      }
    }
  }

  // Link seeded demo buildings to default project on fresh DB creation
  const p1 = db.prepare('SELECT id, active_building_id FROM projects WHERE user_id = 1 ORDER BY id ASC LIMIT 1').get() as
    | { id: number; active_building_id: number | null }
    | undefined;
  const firstBldg = db.prepare('SELECT id FROM buildings WHERE user_id = 1 ORDER BY id ASC LIMIT 1').get() as
    | { id: number }
    | undefined;
  if (p1 && firstBldg) {
    db.prepare('UPDATE buildings SET project_id = ? WHERE user_id = 1 AND project_id IS NULL').run(p1.id);
    if (!p1.active_building_id) {
      db.prepare('UPDATE projects SET active_building_id = ? WHERE id = ?').run(firstBldg.id, p1.id);
    }
  }
}
