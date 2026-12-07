import express, { type Request, type Response } from 'express';
import multer from 'multer';
import type Database from 'better-sqlite3';
import {
  cleanAndValidateCsvDataset,
  evaluateContextDriftGate,
  generateSimulatedReadings,
  getBuildingProfileDefaults,
  inspectCsvContent,
  runAeroOptimization,
  runComparativeExperiment,
  trainAndPredictDemand,
  type RawReadingInput,
  type SimulationScenario,
} from './aeroEngine.ts';
import {
  createAIProvider,
  isGeminiKeyConfigured,
  isOpenAIKeyConfigured,
  MODEL_REGISTRY,
} from './aiProvider.ts';
import {
  authenticateRequest,
  clearSessionCookie,
  createUserSession,
  extractRequestToken,
  generateOpaqueToken,
  hashPassword,
  hashToken,
  logActivity,
  provisionStarterWorkspaceForUser,
  revokeSession,
  serializeUser,
  setSessionCookie,
  verifyPassword,
  type DbUserRow,
} from './auth.ts';
import { ingestAndRunAeroPipeline } from './db.ts';
import {
  getAgentCenterSnapshot,
  runOrchestratorWorkflow,
  verifyAndPersistChannelHealth,
} from './multiAgent.ts';
import {
  computeTwinSnapshot,
  ensureBuildingZones,
  getAeroEngineStatus,
} from './twinEngine.ts';
import type {
  AgentId,
  AgentRoutingChannel,
  AgentWorkflowId,
  AuthUser,
  Building,
  BuildingType,
  Dataset,
  NotificationPreferences,
  Project,
  TwinTimeRange,
  UserSettings,
  ZoneTwinData,
} from '../src/types.ts';

type AuthedRequest = Request & { authUser?: AuthUser; authTokenHash?: string };

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed =
      file.mimetype === 'text/csv' ||
      file.mimetype === 'application/vnd.ms-excel' ||
      file.originalname.toLowerCase().endsWith('.csv');
    if (!allowed) {
      cb(new Error('Only .csv files are permitted.'));
      return;
    }
    cb(null, true);
  },
});

// Simple per-IP sliding-window rate limiter for AI endpoints
const aiRateBuckets = new Map<string, number[]>();
function aiRateLimiter(req: Request, res: Response, next: express.NextFunction): void {
  const ip = req.ip || 'unknown';
  const now = Date.now();
  const windowMs = 60_000;
  const maxRequests = 30;
  const timestamps = (aiRateBuckets.get(ip) ?? []).filter((t) => now - t < windowMs);
  if (timestamps.length >= maxRequests) {
    res.status(429).json({ error: 'Rate limit exceeded for EnergyMind Intelligence. Please wait a moment and retry.' });
    return;
  }
  timestamps.push(now);
  aiRateBuckets.set(ip, timestamps);
  next();
}

function getSettings(db: Database.Database): UserSettings {
  return db.prepare('SELECT * FROM user_settings WHERE id = 1').get() as UserSettings;
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function isSafeAvatarUrl(url: string): boolean {
  if (!url) return true;
  if (url.startsWith('preset:')) return /^preset:[a-z0-9_-]{1,32}$/i.test(url);
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function resolveUserProject(
  db: Database.Database,
  userId: number,
  projectIdRaw: unknown
): Project | undefined {
  const pId = Number(projectIdRaw);
  if (Number.isInteger(pId) && pId > 0) {
    return db
      .prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?')
      .get(pId, userId) as Project | undefined;
  }
  return db
    .prepare("SELECT * FROM projects WHERE user_id = ? AND status = 'active' ORDER BY id ASC LIMIT 1")
    .get(userId) as Project | undefined;
}

function resolveBuildingAndDataset(
  db: Database.Database,
  userId: number,
  buildingIdRaw: unknown,
  datasetIdRaw?: unknown,
  projectIdRaw?: unknown
): { building: Building | undefined; dataset: Dataset | undefined } {
  const bId = Number(buildingIdRaw);
  let building: Building | undefined;

  if (buildingIdRaw !== undefined && buildingIdRaw !== null && buildingIdRaw !== '') {
    if (!Number.isInteger(bId) || bId <= 0) {
      return { building: undefined, dataset: undefined };
    }
    building = db
      .prepare('SELECT * FROM buildings WHERE id = ? AND user_id = ?')
      .get(bId, userId) as Building | undefined;
  } else {
    const pId = Number(projectIdRaw);
    if (Number.isInteger(pId) && pId > 0) {
      building = db
        .prepare('SELECT * FROM buildings WHERE user_id = ? AND project_id = ? ORDER BY id ASC LIMIT 1')
        .get(userId, pId) as Building | undefined;
    }
    if (!building) {
      building = db
        .prepare('SELECT * FROM buildings WHERE user_id = ? ORDER BY id ASC LIMIT 1')
        .get(userId) as Building | undefined;
    }
  }

  if (!building) return { building: undefined, dataset: undefined };

  const dId = Number(datasetIdRaw);
  const dataset =
    Number.isInteger(dId) && dId > 0
      ? (db.prepare('SELECT * FROM datasets WHERE id = ? AND building_id = ?').get(dId, building.id) as Dataset | undefined)
      : (db.prepare('SELECT * FROM datasets WHERE building_id = ? ORDER BY id DESC LIMIT 1').get(building.id) as Dataset | undefined);

  return { building, dataset };
}

export function createApiRouter(db: Database.Database): express.Router {
  const router = express.Router();

  // =========================================================================
  // PUBLIC HEALTH & AUTHENTICATION ROUTES
  // =========================================================================

  router.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      runtime: 'node-express-sqlite',
      pythonFastApiReference: '/python_backend',
      timestamp: new Date().toISOString(),
    });
  });

  router.get('/auth/bootstrap-status', (_req, res) => {
    const configuredCount = (
      db.prepare('SELECT COUNT(*) as cnt FROM users WHERE password_hash IS NOT NULL').get() as { cnt: number }
    ).cnt;
    if (configuredCount === 0) {
      const starter = db.prepare('SELECT email FROM users WHERE id = 1').get() as { email: string } | undefined;
      res.json({
        hasConfiguredAccounts: false,
        initialWorkspaceEmail: starter?.email ?? null,
      });
      return;
    }
    res.json({ hasConfiguredAccounts: true, initialWorkspaceEmail: null });
  });

  // One-time initial claim for seeded workspace when zero passwords exist yet
  router.post('/auth/claim-workspace', (req, res) => {
    const configuredCount = (
      db.prepare('SELECT COUNT(*) as cnt FROM users WHERE password_hash IS NOT NULL').get() as { cnt: number }
    ).cnt;
    if (configuredCount > 0) {
      res.status(409).json({ error: 'Workspace already has configured credentials. Please sign in.' });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const rememberMe = Boolean(req.body?.rememberMe);
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Password must be 8–128 characters.' });
      return;
    }

    const userRow = db.prepare('SELECT * FROM users WHERE id = 1').get() as DbUserRow | undefined;
    if (!userRow) {
      res.status(404).json({ error: 'Initial workspace user not found.' });
      return;
    }

    const pwHash = hashPassword(password);
    db.prepare(
      `UPDATE users SET password_hash = ?, email_verified = 1, updated_at = datetime('now') WHERE id = 1`
    ).run(pwHash);

    const updated = db.prepare('SELECT * FROM users WHERE id = 1').get() as DbUserRow;
    const session = createUserSession(db, updated.id, rememberMe);
    if (rememberMe) {
      setSessionCookie(res, session.token, session.maxAgeMs);
    }
    logActivity(db, {
      userId: updated.id,
      category: 'auth',
      action: 'Initialized Primary Researcher Credentials',
      detail: `Configured password protection for ${updated.email}.`,
      status: 'completed',
    });

    res.json({ user: serializeUser(updated), token: session.token });
  });

  router.post('/auth/register', (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const emailRaw = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const confirmPassword =
      typeof req.body?.confirmPassword === 'string' ? req.body.confirmPassword : password;
    const acceptTerms = Boolean(req.body?.acceptTerms);
    const rememberMe = Boolean(req.body?.rememberMe);

    if (name.length < 2 || name.length > 80) {
      res.status(400).json({ error: 'Full name must be 2–80 characters.' });
      return;
    }
    if (!isValidEmail(emailRaw)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
      return;
    }
    if (password !== confirmPassword) {
      res.status(400).json({ error: 'Password and confirmation do not match.' });
      return;
    }
    if (!acceptTerms) {
      res.status(400).json({ error: 'Please accept the EnergyMind AI Terms of Service and Research Policy.' });
      return;
    }

    const existing = db
      .prepare('SELECT id FROM users WHERE LOWER(email) = ?')
      .get(emailRaw) as { id: number } | undefined;
    if (existing) {
      res.status(409).json({ error: 'An account with this email address already exists.' });
      return;
    }

    const pwHash = hashPassword(password);
    const verificationToken = generateOpaqueToken();
    const verificationTokenHash = hashToken(verificationToken);

    const ins = db
      .prepare(
        `INSERT INTO users (
          email, name, role, password_hash, email_verified, verification_token, avatar_url, preferred_theme, notification_prefs_json, updated_at
        ) VALUES (?, ?, 'researcher', ?, 0, ?, 'preset:cyan-pulse', 'dark', ?, datetime('now'))`
      )
      .run(
        emailRaw,
        name,
        pwHash,
        verificationTokenHash,
        JSON.stringify({ anomalyAlerts: true, driftEvents: true, workflowReports: true, emailDigest: false })
      );
    const newUserId = Number(ins.lastInsertRowid);

    const { projectId, buildingId } = provisionStarterWorkspaceForUser(db, newUserId, name);
    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(newUserId) as DbUserRow;
    const session = createUserSession(db, newUserId, rememberMe);
    if (rememberMe) {
      setSessionCookie(res, session.token, session.maxAgeMs);
    }

    logActivity(db, {
      userId: newUserId,
      projectId,
      buildingId,
      category: 'auth',
      action: 'Created EnergyMind Account',
      detail: `Registered ${emailRaw} and provisioned private starter workspace.`,
      status: 'completed',
    });

    res.status(201).json({
      user: serializeUser(userRow),
      token: session.token,
      verificationTokenPreview: process.env.NODE_ENV === 'production' ? undefined : verificationToken,
    });
  });

  router.post('/auth/login', (req, res) => {
    const emailRaw = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const rememberMe = Boolean(req.body?.rememberMe);

    if (!emailRaw || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const userRow = db
      .prepare('SELECT * FROM users WHERE LOWER(email) = ?')
      .get(emailRaw) as DbUserRow | undefined;

    if (!userRow || !userRow.password_hash || !verifyPassword(password, userRow.password_hash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    provisionStarterWorkspaceForUser(db, userRow.id, userRow.name);
    const session = createUserSession(db, userRow.id, rememberMe);
    if (rememberMe) {
      setSessionCookie(res, session.token, session.maxAgeMs);
    }

    logActivity(db, {
      userId: userRow.id,
      category: 'auth',
      action: 'Signed In',
      detail: `Authenticated session started (${rememberMe ? 'persistent' : 'session'}).`,
      status: 'completed',
    });

    res.json({ user: serializeUser(userRow), token: session.token });
  });

  router.post('/auth/logout', (req, res) => {
    const { token } = extractRequestToken(req);
    if (token) {
      const auth = authenticateRequest(db, req);
      revokeSession(db, hashToken(token));
      if (auth) {
        logActivity(db, {
          userId: auth.user.id,
          category: 'auth',
          action: 'Signed Out',
          detail: 'Terminated authenticated session.',
          status: 'info',
        });
      }
    }
    clearSessionCookie(res);
    res.json({ loggedOut: true });
  });

  router.post('/auth/verify-email', (req, res) => {
    const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!rawToken || rawToken.length < 16) {
      res.status(400).json({ error: 'A valid verification token is required.' });
      return;
    }

    const tokenHash = hashToken(rawToken);
    const row = db
      .prepare('SELECT * FROM users WHERE verification_token = ?')
      .get(tokenHash) as DbUserRow | undefined;

    if (!row) {
      res.status(400).json({ error: 'Verification token is invalid or has already been verified.' });
      return;
    }

    db.prepare(
      `UPDATE users SET email_verified = 1, verification_token = NULL, updated_at = datetime('now') WHERE id = ?`
    ).run(row.id);

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(row.id) as DbUserRow;
    logActivity(db, {
      userId: row.id,
      category: 'auth',
      action: 'Verified Email Address',
      detail: `Confirmed email verification for ${row.email}.`,
      status: 'completed',
    });

    res.json({ verified: true, user: serializeUser(updated) });
  });

  router.post('/auth/forgot-password', (req, res) => {
    const emailRaw = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!isValidEmail(emailRaw)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }

    const userRow = db
      .prepare('SELECT * FROM users WHERE LOWER(email) = ?')
      .get(emailRaw) as DbUserRow | undefined;

    if (userRow && userRow.password_hash) {
      const resetToken = generateOpaqueToken();
      const resetHash = hashToken(resetToken);
      const expiresAt = new Date(Date.now() + 30 * 60_000).toISOString();
      db.prepare(
        `UPDATE users SET reset_token = ?, reset_expires_at = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(resetHash, expiresAt, userRow.id);

      logActivity(db, {
        userId: userRow.id,
        category: 'auth',
        action: 'Password Recovery Requested',
        detail: 'Generated time-limited password recovery token.',
        status: 'info',
      });
    }

    // Identical response regardless of whether the email exists (anti-enumeration)
    res.json({
      accepted: true,
      message: 'If an account matches that email address, password recovery instructions have been issued.',
    });
  });

  router.post('/auth/reset-password', (req, res) => {
    const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const confirmPassword =
      typeof req.body?.confirmPassword === 'string' ? req.body.confirmPassword : password;

    if (!rawToken || rawToken.length < 16) {
      res.status(400).json({ error: 'A valid reset token is required.' });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'New password must be 8–128 characters.' });
      return;
    }
    if (password !== confirmPassword) {
      res.status(400).json({ error: 'New password and confirmation do not match.' });
      return;
    }

    const tokenHash = hashToken(rawToken);
    const nowIso = new Date().toISOString();
    const row = db
      .prepare('SELECT * FROM users WHERE reset_token = ? AND reset_expires_at > ?')
      .get(tokenHash, nowIso) as DbUserRow | undefined;

    if (!row) {
      res.status(400).json({ error: 'Reset token is invalid or has expired.' });
      return;
    }

    const pwHash = hashPassword(password);
    db.prepare(
      `UPDATE users SET password_hash = ?, reset_token = NULL, reset_expires_at = NULL, updated_at = datetime('now') WHERE id = ?`
    ).run(pwHash, row.id);
    db.prepare('DELETE FROM user_sessions WHERE user_id = ?').run(row.id);

    logActivity(db, {
      userId: row.id,
      category: 'auth',
      action: 'Password Reset Completed',
      detail: 'Password updated via recovery token and prior sessions revoked.',
      status: 'completed',
    });

    res.json({ reset: true });
  });

  // =========================================================================
  // AUTHENTICATION GATE FOR ALL PRIVATE PLATFORM ROUTES
  // =========================================================================

  router.use((req: AuthedRequest, res, next) => {
    const auth = authenticateRequest(db, req);
    if (!auth) {
      res.status(401).json({ error: 'Authentication required. Please sign in to EnergyMind AI.' });
      return;
    }
    req.authUser = auth.user;
    req.authTokenHash = auth.tokenHash;
    next();
  });

  // Authenticated User Profile & Account Settings
  router.get('/auth/me', (req: AuthedRequest, res) => {
    res.json({ user: req.authUser });
  });

  router.post('/auth/resend-verification', (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const verificationToken = generateOpaqueToken();
    db.prepare(
      `UPDATE users SET verification_token = ?, updated_at = datetime('now') WHERE id = ?`
    ).run(hashToken(verificationToken), user.id);

    res.json({
      sent: true,
      verificationTokenPreview: process.env.NODE_ENV === 'production' ? undefined : verificationToken,
    });
  });

  router.put('/auth/profile', (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : user.name;
    const avatarUrl = typeof req.body?.avatar_url === 'string' ? req.body.avatar_url.trim() : user.avatar_url;
    const preferredTheme = req.body?.preferred_theme === 'midnight' ? 'midnight' : 'dark';
    const rawPrefs = (req.body?.notification_prefs ?? {}) as Partial<NotificationPreferences>;

    if (name.length < 2 || name.length > 80) {
      res.status(400).json({ error: 'Display name must be 2–80 characters.' });
      return;
    }
    if (!isSafeAvatarUrl(avatarUrl)) {
      res.status(400).json({ error: 'Avatar must be a preset identifier or valid http(s) image URL.' });
      return;
    }

    const nextPrefs: NotificationPreferences = {
      anomalyAlerts: rawPrefs.anomalyAlerts ?? user.notification_prefs.anomalyAlerts,
      driftEvents: rawPrefs.driftEvents ?? user.notification_prefs.driftEvents,
      workflowReports: rawPrefs.workflowReports ?? user.notification_prefs.workflowReports,
      emailDigest: rawPrefs.emailDigest ?? user.notification_prefs.emailDigest,
    };

    db.prepare(
      `UPDATE users SET name = ?, avatar_url = ?, preferred_theme = ?, notification_prefs_json = ?, updated_at = datetime('now') WHERE id = ?`
    ).run(name, avatarUrl, preferredTheme, JSON.stringify(nextPrefs), user.id);

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as DbUserRow;
    logActivity(db, {
      userId: user.id,
      category: 'auth',
      action: 'Updated Profile & Notification Preferences',
      detail: `Updated display profile (${name}) and alert preferences.`,
      status: 'completed',
    });

    res.json({ user: serializeUser(updated) });
  });

  router.put('/auth/password', (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    const confirmPassword =
      typeof req.body?.confirmPassword === 'string' ? req.body.confirmPassword : newPassword;

    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as DbUserRow | undefined;
    if (!row || !row.password_hash || !verifyPassword(currentPassword, row.password_hash)) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }
    if (newPassword.length < 8 || newPassword.length > 128) {
      res.status(400).json({ error: 'New password must be 8–128 characters.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      res.status(400).json({ error: 'New password and confirmation do not match.' });
      return;
    }

    db.prepare(`UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?`).run(
      hashPassword(newPassword),
      user.id
    );
    if (req.authTokenHash) {
      db.prepare('DELETE FROM user_sessions WHERE user_id = ? AND token_hash != ?').run(user.id, req.authTokenHash);
    }

    logActivity(db, {
      userId: user.id,
      category: 'auth',
      action: 'Changed Account Password',
      detail: 'Password updated and other active sessions invalidated.',
      status: 'completed',
    });

    res.json({ updated: true });
  });

  // =========================================================================
  // PROJECTS WORKSPACE CRUD (USER-SCOPED)
  // =========================================================================

  router.get('/projects', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const projects = db
      .prepare(
        `SELECT p.*,
                (SELECT COUNT(*) FROM buildings b WHERE b.project_id = p.id AND b.user_id = p.user_id) as building_count,
                (SELECT COUNT(*) FROM datasets d JOIN buildings b ON b.id = d.building_id WHERE b.project_id = p.id AND b.user_id = p.user_id) as dataset_count,
                (SELECT COUNT(*) FROM experiments e JOIN buildings b ON b.id = e.building_id WHERE b.project_id = p.id AND b.user_id = p.user_id) as experiment_count
         FROM projects p
         WHERE p.user_id = ?
         ORDER BY CASE WHEN p.status = 'active' THEN 0 ELSE 1 END, p.updated_at DESC, p.id DESC`
      )
      .all(userId);
    res.json({ projects });
  });

  router.post('/projects', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 400) : '';
    const validTypes: BuildingType[] = ['school', 'home', 'office', 'university', 'library', 'other'];
    const buildingType: BuildingType = validTypes.includes(req.body?.building_type) ? req.body.building_type : 'office';
    const createStarterBuilding = req.body?.createStarterBuilding !== false;

    if (name.length < 2 || name.length > 90) {
      res.status(400).json({ error: 'Project name must be 2–90 characters.' });
      return;
    }

    const pRes = db
      .prepare(
        `INSERT INTO projects (user_id, name, building_type, description, status)
         VALUES (?, ?, ?, ?, 'active')`
      )
      .run(userId, name, buildingType, description);
    const projectId = Number(pRes.lastInsertRowid);

    let createdBuilding: Building | null = null;
    if (createStarterBuilding) {
      const defaults = getBuildingProfileDefaults(buildingType);
      const bRes = db
        .prepare(
          `INSERT INTO buildings (
            user_id, project_id, name, building_type, area_sqm, operating_start_hour, operating_end_hour,
            base_load_kw, peak_load_kw, comfort_min_c, comfort_max_c, essential_load_floor_kw, location, notes
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 20.0, 24.5, ?, ?, ?)`
        )
        .run(
          userId,
          projectId,
          `${name} — Primary Facility`,
          buildingType,
          defaults.areaSqm,
          defaults.operatingStartHour,
          defaults.operatingEndHour,
          defaults.baseLoadKw,
          defaults.peakLoadKw,
          defaults.essentialFloorKw,
          'Project Site',
          `Primary digital twin profile for project "${name}".`
        );
      const buildingId = Number(bRes.lastInsertRowid);
      db.prepare('UPDATE projects SET active_building_id = ? WHERE id = ?').run(buildingId, projectId);
      createdBuilding = db.prepare('SELECT * FROM buildings WHERE id = ?').get(buildingId) as Building;
      ensureBuildingZones(db, createdBuilding);

      const settings = getSettings(db);
      const readings = generateSimulatedReadings({
        buildingType,
        operatingStartHour: defaults.operatingStartHour,
        operatingEndHour: defaults.operatingEndHour,
        baseLoadKw: defaults.baseLoadKw,
        peakLoadKw: defaults.peakLoadKw,
        days: 10,
        baseTempC: 20,
        tempAmplitudeC: 4,
        occupancyPeakPct: 82,
        scenario: 'normal',
        seed: 300 + (projectId % 500),
        startDate: '2026-11-25T00:00:00.000Z',
      });
      ingestAndRunAeroPipeline(db, {
        building: createdBuilding,
        datasetName: `${name} — Initial Simulated Baseline`,
        sourceType: 'simulated',
        cadence: 'hourly',
        readings,
        qualityScore: 100,
        settings,
      });
    }

    const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId) as Project;
    logActivity(db, {
      userId,
      projectId,
      buildingId: createdBuilding?.id ?? null,
      category: 'project',
      action: 'Created Project',
      detail: `Created research project "${name}" (${buildingType}).`,
      status: 'completed',
    });

    res.status(201).json({ project, building: createdBuilding });
  });

  router.patch('/projects/:id', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid project ID.' });
      return;
    }

    const existing = db
      .prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?')
      .get(id, userId) as Project | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Project not found in your workspace.' });
      return;
    }

    const nextName =
      typeof req.body?.name === 'string' && req.body.name.trim().length >= 2
        ? req.body.name.trim().slice(0, 90)
        : existing.name;
    const nextDesc =
      typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 400) : existing.description;
    const validTypes: BuildingType[] = ['school', 'home', 'office', 'university', 'library', 'other'];
    const nextType: BuildingType = validTypes.includes(req.body?.building_type)
      ? req.body.building_type
      : existing.building_type;
    const nextStatus =
      req.body?.status === 'archived' || req.body?.status === 'active' ? req.body.status : existing.status;

    let nextActiveBldg = existing.active_building_id;
    if (req.body?.active_building_id !== undefined) {
      const bId = Number(req.body.active_building_id);
      if (Number.isInteger(bId) && bId > 0) {
        const ownedB = db
          .prepare('SELECT id FROM buildings WHERE id = ? AND user_id = ?')
          .get(bId, userId) as { id: number } | undefined;
        if (!ownedB) {
          res.status(403).json({ error: 'Target building does not belong to your workspace.' });
          return;
        }
        nextActiveBldg = bId;
      }
    }

    db.prepare(
      `UPDATE projects SET name = ?, description = ?, building_type = ?, status = ?, active_building_id = ?, updated_at = datetime('now')
       WHERE id = ? AND user_id = ?`
    ).run(nextName, nextDesc, nextType, nextStatus, nextActiveBldg, id, userId);

    const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Project;
    logActivity(db, {
      userId,
      projectId: id,
      category: 'project',
      action: nextStatus !== existing.status ? (nextStatus === 'archived' ? 'Archived Project' : 'Restored Project') : 'Updated Project',
      detail: `Updated project "${nextName}".`,
      status: 'completed',
    });

    res.json({ project });
  });

  router.delete('/projects/:id', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid project ID.' });
      return;
    }

    const existing = db
      .prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?')
      .get(id, userId) as Project | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Project not found in your workspace.' });
      return;
    }

    const tx = db.transaction(() => {
      db.prepare('DELETE FROM buildings WHERE project_id = ? AND user_id = ?').run(id, userId);
      db.prepare('DELETE FROM projects WHERE id = ? AND user_id = ?').run(id, userId);
    });
    tx();

    logActivity(db, {
      userId,
      category: 'project',
      action: 'Deleted Project',
      detail: `Permanently removed project "${existing.name}" and associated building telemetry.`,
      status: 'warning',
    });

    res.json({ deleted: true });
  });

  // =========================================================================
  // ACTIVITY LOGS & CROSS-APP SEARCH
  // =========================================================================

  router.get('/activity-logs', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const category = typeof req.query.category === 'string' && req.query.category !== 'all' ? req.query.category : null;
    const projectId = Number(req.query.projectId);
    const limit = Math.max(10, Math.min(200, Number(req.query.limit) || 60));

    let sql = 'SELECT * FROM activity_logs WHERE user_id = ?';
    const params: (string | number)[] = [userId];
    if (category) {
      sql += ' AND category = ?';
      params.push(category);
    }
    if (Number.isInteger(projectId) && projectId > 0) {
      sql += ' AND project_id = ?';
      params.push(projectId);
    }
    sql += ' ORDER BY id DESC LIMIT ?';
    params.push(limit);

    const logs = db.prepare(sql).all(...params);
    res.json({ logs });
  });

  router.get('/search', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!q) {
      res.json({ projects: [], buildings: [], zones: [], datasets: [], agents: [] });
      return;
    }
    const like = `%${q}%`;

    const projects = db
      .prepare('SELECT id, name, building_type, status FROM projects WHERE user_id = ? AND (name LIKE ? OR description LIKE ?) LIMIT 6')
      .all(userId, like, like);
    const buildings = db
      .prepare('SELECT id, name, building_type, project_id, location FROM buildings WHERE user_id = ? AND (name LIKE ? OR building_type LIKE ? OR location LIKE ?) LIMIT 6')
      .all(userId, like, like, like);
    const zones = db
      .prepare(
        `SELECT z.id, z.building_id, z.floor_number, z.room_code, z.room_name, z.room_type, b.name as building_name
         FROM building_zones z
         JOIN buildings b ON b.id = z.building_id
         WHERE b.user_id = ? AND (z.room_name LIKE ? OR z.room_code LIKE ? OR z.room_type LIKE ?)
         LIMIT 6`
      )
      .all(userId, like, like, like);
    const datasets = db
      .prepare(
        `SELECT d.id, d.building_id, d.name, d.source_type, d.cadence
         FROM datasets d
         JOIN buildings b ON b.id = d.building_id
         WHERE b.user_id = ? AND d.name LIKE ?
         LIMIT 6`
      )
      .all(userId, like);
    const agents = db
      .prepare('SELECT agent_id, name, role FROM agent_configs WHERE name LIKE ? OR role LIKE ? OR description LIKE ? LIMIT 6')
      .all(like, like, like);

    res.json({ projects, buildings, zones, datasets, agents });
  });

  // =========================================================================
  // BUILDINGS CRUD (USER-SCOPED)
  // =========================================================================

  router.get('/buildings', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const projectId = Number(req.query.projectId);
    const buildings =
      Number.isInteger(projectId) && projectId > 0
        ? db.prepare('SELECT * FROM buildings WHERE user_id = ? AND project_id = ? ORDER BY id ASC').all(userId, projectId)
        : db.prepare('SELECT * FROM buildings WHERE user_id = ? ORDER BY id ASC').all(userId);
    res.json({ buildings });
  });

  router.post('/buildings', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const {
      name,
      building_type,
      area_sqm,
      operating_start_hour,
      operating_end_hour,
      base_load_kw,
      peak_load_kw,
      comfort_min_c,
      comfort_max_c,
      essential_load_floor_kw,
      location,
      notes,
      project_id,
    } = req.body ?? {};

    if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 80) {
      res.status(400).json({ error: 'Building name must be 2–80 characters.' });
      return;
    }

    const project = resolveUserProject(db, userId, project_id);
    const validTypes: BuildingType[] = ['school', 'home', 'office', 'university', 'library', 'other'];
    const bType: BuildingType = validTypes.includes(building_type) ? building_type : 'other';
    const defaults = getBuildingProfileDefaults(bType);

    const opStart = Number.isFinite(Number(operating_start_hour))
      ? Math.max(0, Math.min(23, Number(operating_start_hour)))
      : defaults.operatingStartHour;
    const opEnd = Number.isFinite(Number(operating_end_hour))
      ? Math.max(opStart, Math.min(23, Number(operating_end_hour)))
      : defaults.operatingEndHour;

    const info = db
      .prepare(
        `INSERT INTO buildings (
          user_id, project_id, name, building_type, area_sqm, operating_start_hour, operating_end_hour,
          base_load_kw, peak_load_kw, comfort_min_c, comfort_max_c, essential_load_floor_kw, location, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        userId,
        project?.id ?? null,
        name.trim(),
        bType,
        Math.max(20, Number(area_sqm) || defaults.areaSqm),
        opStart,
        opEnd,
        Math.max(0.1, Number(base_load_kw) || defaults.baseLoadKw),
        Math.max(0.5, Number(peak_load_kw) || defaults.peakLoadKw),
        Number(comfort_min_c) || 20.0,
        Number(comfort_max_c) || 24.5,
        Math.max(0.1, Number(essential_load_floor_kw) || defaults.essentialFloorKw),
        typeof location === 'string' && location.trim() ? location.trim().slice(0, 80) : 'Research Site',
        typeof notes === 'string' ? notes.trim().slice(0, 400) : ''
      );

    const building = db.prepare('SELECT * FROM buildings WHERE id = ?').get(info.lastInsertRowid) as Building;
    ensureBuildingZones(db, building);

    logActivity(db, {
      userId,
      projectId: project?.id ?? null,
      buildingId: building.id,
      category: 'project',
      action: 'Created Building Profile',
      detail: `Added ${building.name} (${building.building_type}, ${building.area_sqm} m²).`,
      status: 'completed',
    });

    res.status(201).json({ building });
  });

  router.delete('/buildings/:id', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid building ID.' });
      return;
    }

    const existing = db
      .prepare('SELECT * FROM buildings WHERE id = ? AND user_id = ?')
      .get(id, userId) as Building | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Building profile not found.' });
      return;
    }

    const count = (
      db.prepare('SELECT COUNT(*) as cnt FROM buildings WHERE user_id = ?').get(userId) as { cnt: number }
    ).cnt;
    if (count <= 1) {
      res.status(400).json({ error: 'At least one building profile must remain in your workspace.' });
      return;
    }
    db.prepare('DELETE FROM buildings WHERE id = ? AND user_id = ?').run(id, userId);

    logActivity(db, {
      userId,
      category: 'project',
      action: 'Deleted Building Profile',
      detail: `Removed "${existing.name}" from workspace.`,
      status: 'warning',
    });

    res.json({ deleted: true });
  });

  // =========================================================================
  // OVERVIEW, ANALYTICS, FORECASTS, ANOMALIES, OPTIMIZER (USER-SCOPED)
  // =========================================================================

  router.get('/overview', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const { building, dataset } = resolveBuildingAndDataset(
      db,
      userId,
      req.query.buildingId,
      req.query.datasetId,
      req.query.projectId
    );
    if (!building) {
      res.json({ empty: true });
      return;
    }

    const buildings = db
      .prepare('SELECT * FROM buildings WHERE user_id = ? ORDER BY id ASC')
      .all(userId) as Building[];

    const usageByBuildingType = db
      .prepare(
        `SELECT b.building_type, b.name, ROUND(AVG(er.energy_kwh), 2) as avg_kwh, ROUND(MAX(er.energy_kwh), 2) as peak_kwh,
                d.source_type
         FROM buildings b
         JOIN datasets d ON d.id = (SELECT id FROM datasets WHERE building_id = b.id ORDER BY id DESC LIMIT 1)
         JOIN energy_readings er ON er.dataset_id = d.id
         WHERE b.user_id = ?
         GROUP BY b.id`
      )
      .all(userId);

    if (!dataset) {
      res.json({
        building,
        buildings,
        dataset: null,
        kpis: null,
        usageByBuildingType,
      });
      return;
    }

    const readings = db
      .prepare('SELECT * FROM energy_readings WHERE dataset_id = ? ORDER BY timestamp ASC')
      .all(dataset.id) as {
      id: number;
      timestamp: string;
      energy_kwh: number;
      predicted_kwh: number | null;
      temperature_c: number | null;
      occupancy_pct: number | null;
      is_anomaly: number;
      anomaly_score: number | null;
      source_type: string;
    }[];

    const totalKwh = Number(readings.reduce((a, r) => a + r.energy_kwh, 0).toFixed(2));
    const peakDemandKw = Number(Math.max(...readings.map((r) => r.energy_kwh), 0).toFixed(2));
    const activeModel = db
      .prepare('SELECT * FROM model_versions WHERE building_id = ? AND is_active = 1 ORDER BY id DESC LIMIT 1')
      .get(building.id) as Record<string, unknown> | undefined;

    const forecasts = db
      .prepare('SELECT * FROM forecasts WHERE dataset_id = ? ORDER BY horizon_hours ASC')
      .all(dataset.id) as {
      horizon_hours: number;
      target_timestamp: string;
      predicted_kwh: number;
      lower_bound_kwh: number;
      upper_bound_kwh: number;
    }[];

    const predicted24hKwh = Number(forecasts.slice(0, 24).reduce((a, f) => a + f.predicted_kwh, 0).toFixed(2));
    const anomalies = db
      .prepare('SELECT * FROM anomalies WHERE dataset_id = ? ORDER BY timestamp DESC')
      .all(dataset.id);
    const recommendations = db
      .prepare('SELECT * FROM recommendations WHERE dataset_id = ? ORDER BY estimated_savings_kwh DESC')
      .all(dataset.id) as { estimated_savings_kwh: number; estimated_savings_pct: number }[];

    const potentialSavingsKwh = Number(
      recommendations.reduce((a, r) => a + r.estimated_savings_kwh, 0).toFixed(1)
    );
    const potentialSavingsPct = Number(
      Math.min(45, recommendations.reduce((a, r) => a + r.estimated_savings_pct, 0)).toFixed(2)
    );

    const learningEvents = db
      .prepare('SELECT * FROM learning_events WHERE building_id = ? ORDER BY id DESC LIMIT 6')
      .all(building.id);

    const hourlySeries = readings.slice(-48).map((r) => ({
      label: r.timestamp.slice(5, 16).replace('T', ' '),
      timestamp: r.timestamp,
      actual: r.energy_kwh,
      predicted: r.predicted_kwh ?? r.energy_kwh,
      anomaly: r.is_anomaly === 1 ? r.energy_kwh : null,
      temperature: r.temperature_c,
      occupancy: r.occupancy_pct,
    }));

    const dailyMap = new Map<string, { actual: number; predicted: number; count: number }>();
    const weeklyMap = new Map<string, { actual: number; predicted: number; count: number }>();
    const monthlyMap = new Map<string, { actual: number; predicted: number; count: number }>();

    for (const r of readings) {
      const dayKey = r.timestamp.slice(0, 10);
      const d = dailyMap.get(dayKey) ?? { actual: 0, predicted: 0, count: 0 };
      d.actual += r.energy_kwh;
      d.predicted += r.predicted_kwh ?? r.energy_kwh;
      d.count++;
      dailyMap.set(dayKey, d);

      const dt = new Date(r.timestamp);
      const weekNum = Math.ceil(dt.getUTCDate() / 7);
      const weekKey = `${r.timestamp.slice(0, 7)} W${weekNum}`;
      const w = weeklyMap.get(weekKey) ?? { actual: 0, predicted: 0, count: 0 };
      w.actual += r.energy_kwh;
      w.predicted += r.predicted_kwh ?? r.energy_kwh;
      w.count++;
      weeklyMap.set(weekKey, w);

      const monthKey = r.timestamp.slice(0, 7);
      const m = monthlyMap.get(monthKey) ?? { actual: 0, predicted: 0, count: 0 };
      m.actual += r.energy_kwh;
      m.predicted += r.predicted_kwh ?? r.energy_kwh;
      m.count++;
      monthlyMap.set(monthKey, m);
    }

    const dailySeries = Array.from(dailyMap.entries()).map(([label, v]) => ({
      label,
      actual: Number(v.actual.toFixed(1)),
      predicted: Number(v.predicted.toFixed(1)),
    }));
    const weeklySeries = Array.from(weeklyMap.entries()).map(([label, v]) => ({
      label,
      actual: Number(v.actual.toFixed(1)),
      predicted: Number(v.predicted.toFixed(1)),
    }));
    const monthlySeries = Array.from(monthlyMap.entries()).map(([label, v]) => ({
      label,
      actual: Number(v.actual.toFixed(1)),
      predicted: Number(v.predicted.toFixed(1)),
    }));

    const settings = getSettings(db);
    const optPreview = runAeroOptimization(
      readings.map((r) => ({
        timestamp: r.timestamp,
        energy_kwh: r.energy_kwh,
        temperature_c: r.temperature_c,
        occupancy_pct: r.occupancy_pct,
      })),
      building,
      settings
    );

    res.json({
      building,
      buildings,
      dataset,
      kpis: {
        totalConsumptionKwh: totalKwh,
        predictedDemand24hKwh: predicted24hKwh,
        potentialSavingsKwh,
        potentialSavingsPct,
        peakDemandKw,
        detectedAnomalies: anomalies.length,
        modelAccuracyPct: activeModel ? (activeModel.accuracy_pct as number) : null,
        valMae: activeModel ? (activeModel.val_mae as number) : null,
        activeModelVersion: activeModel ? (activeModel.version_tag as string) : null,
      },
      series: {
        hourly: hourlySeries,
        daily: dailySeries,
        weekly: weeklySeries,
        monthly: monthlySeries,
      },
      optimizationSchedule: optPreview.hourlySchedule,
      optimizationSummary: {
        baselineEnergyKwh: optPreview.baselineEnergyKwh,
        optimizedEnergyKwh: optPreview.optimizedEnergyKwh,
        savingsPct: optPreview.savingsPct,
        baselinePeakKw: optPreview.baselinePeakKw,
        optimizedPeakKw: optPreview.optimizedPeakKw,
      },
      usageByBuildingType,
      anomalies: anomalies.slice(0, 12),
      recommendations,
      learningEvents,
    });
  });

  router.get('/analytics', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const { building, dataset } = resolveBuildingAndDataset(db, userId, req.query.buildingId, req.query.datasetId);
    if (!building || !dataset) {
      res.json({ building: building ?? null, dataset: null, readings: [], hourlyProfile: [], heatmap: [] });
      return;
    }

    const readings = db
      .prepare('SELECT * FROM energy_readings WHERE dataset_id = ? ORDER BY timestamp ASC')
      .all(dataset.id) as {
      timestamp: string;
      energy_kwh: number;
      predicted_kwh: number | null;
      temperature_c: number | null;
      occupancy_pct: number | null;
      is_anomaly: number;
    }[];

    const hourStats: { sum: number; count: number; occSum: number; tempSum: number }[] = Array.from(
      { length: 24 },
      () => ({ sum: 0, count: 0, occSum: 0, tempSum: 0 })
    );
    const heatmapGrid: { sum: number; count: number }[][] = Array.from({ length: 7 }, () =>
      Array.from({ length: 24 }, () => ({ sum: 0, count: 0 }))
    );

    for (const r of readings) {
      const dt = new Date(r.timestamp);
      const h = dt.getUTCHours();
      const dow = dt.getUTCDay();
      hourStats[h].sum += r.energy_kwh;
      hourStats[h].count++;
      hourStats[h].occSum += r.occupancy_pct ?? 0;
      hourStats[h].tempSum += r.temperature_c ?? 20;

      heatmapGrid[dow][h].sum += r.energy_kwh;
      heatmapGrid[dow][h].count++;
    }

    const hourlyProfile = hourStats.map((s, h) => ({
      hour: `${String(h).padStart(2, '0')}:00`,
      avgKwh: s.count ? Number((s.sum / s.count).toFixed(2)) : 0,
      avgOccupancy: s.count ? Number((s.occSum / s.count).toFixed(1)) : 0,
      avgTemp: s.count ? Number((s.tempSum / s.count).toFixed(1)) : 0,
    }));

    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const heatmap = heatmapGrid.map((hours, dow) => ({
      day: dayNames[dow],
      hours: hours.map((c, h) => ({
        hour: h,
        avgKwh: c.count ? Number((c.sum / c.count).toFixed(2)) : 0,
      })),
    }));

    const scatter = readings.slice(-168).map((r) => ({
      timestamp: r.timestamp,
      energy_kwh: r.energy_kwh,
      temperature_c: r.temperature_c,
      occupancy_pct: r.occupancy_pct,
    }));

    res.json({
      building,
      dataset,
      hourlyProfile,
      heatmap,
      scatter,
      totalRows: readings.length,
    });
  });

  router.get('/forecasts', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const { building, dataset } = resolveBuildingAndDataset(db, userId, req.query.buildingId, req.query.datasetId);
    if (!building || !dataset) {
      res.json({ building: building ?? null, dataset: null, forecasts: [], models: [] });
      return;
    }

    const forecasts = db
      .prepare('SELECT * FROM forecasts WHERE dataset_id = ? ORDER BY horizon_hours ASC')
      .all(dataset.id);
    const models = db
      .prepare('SELECT id, algorithm, version_tag, train_mae, val_mae, test_mae, val_rmse, accuracy_pct, training_rows, cadence, is_active, created_at FROM model_versions WHERE building_id = ? ORDER BY id DESC LIMIT 10')
      .all(building.id);
    const validationReadings = db
      .prepare('SELECT timestamp, energy_kwh as actual, predicted_kwh as predicted FROM energy_readings WHERE dataset_id = ? ORDER BY timestamp DESC LIMIT 72')
      .all(dataset.id) as { timestamp: string; actual: number; predicted: number | null }[];

    res.json({
      building,
      dataset,
      forecasts,
      models,
      recentComparison: validationReadings.reverse(),
    });
  });

  router.post('/forecasts/retrain', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const { building, dataset } = resolveBuildingAndDataset(db, userId, req.body?.buildingId, req.body?.datasetId);
    if (!building || !dataset) {
      res.status(404).json({ error: 'Building or dataset not found.' });
      return;
    }

    const readings = db
      .prepare('SELECT * FROM energy_readings WHERE dataset_id = ? ORDER BY timestamp ASC')
      .all(dataset.id) as RawReadingInput[];

    const forecast = trainAndPredictDemand(readings, building, dataset.cadence);
    db.prepare('UPDATE model_versions SET is_active = 0 WHERE building_id = ?').run(building.id);
    const prevCount = (
      db.prepare('SELECT COUNT(*) as cnt FROM model_versions WHERE building_id = ?').get(building.id) as { cnt: number }
    ).cnt;
    const versionTag = `aero-v${prevCount + 1}.0`;

    const mvRes = db
      .prepare(
        `INSERT INTO model_versions (
          building_id, dataset_id, algorithm, version_tag, weights_json, train_mae, val_mae,
          test_mae, val_rmse, accuracy_pct, training_rows, cadence, is_active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      )
      .run(
        building.id,
        dataset.id,
        'AERO Ridge + GBDT Ensemble',
        versionTag,
        JSON.stringify(forecast.weights),
        forecast.trainMae,
        forecast.valMae,
        forecast.testMae,
        forecast.valRmse,
        forecast.accuracyPct,
        readings.length,
        dataset.cadence
      );

    db.prepare('DELETE FROM forecasts WHERE dataset_id = ?').run(dataset.id);
    const ins = db.prepare(
      `INSERT INTO forecasts (building_id, dataset_id, model_version_id, horizon_hours, target_timestamp, predicted_kwh, lower_bound_kwh, upper_bound_kwh, mae, rmse)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const tx = db.transaction(() => {
      for (const hf of forecast.horizonForecasts) {
        ins.run(
          building.id,
          dataset.id,
          mvRes.lastInsertRowid,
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
    tx();

    logActivity(db, {
      userId,
      buildingId: building.id,
      category: 'aero',
      action: `Retrained Forecast Model (${versionTag})`,
      detail: `Chronological validation MAE ${forecast.valMae} kWh, accuracy ${forecast.accuracyPct}%.`,
      status: 'completed',
    });

    res.json({
      retrained: true,
      versionTag,
      trainMae: forecast.trainMae,
      valMae: forecast.valMae,
      testMae: forecast.testMae,
      valRmse: forecast.valRmse,
      accuracyPct: forecast.accuracyPct,
    });
  });

  router.get('/anomalies', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const { building, dataset } = resolveBuildingAndDataset(db, userId, req.query.buildingId, req.query.datasetId);
    if (!building || !dataset) {
      res.json({ building: building ?? null, dataset: null, anomalies: [], timeline: [] });
      return;
    }

    const anomalies = db
      .prepare('SELECT * FROM anomalies WHERE dataset_id = ? ORDER BY timestamp DESC')
      .all(dataset.id);
    const timeline = db
      .prepare(
        `SELECT timestamp, energy_kwh, predicted_kwh, anomaly_score, is_anomaly, is_special_event, occupancy_pct
         FROM energy_readings WHERE dataset_id = ? ORDER BY timestamp DESC LIMIT 168`
      )
      .all(dataset.id)
      .reverse();

    res.json({ building, dataset, anomalies, timeline });
  });

  router.post('/anomalies/:id/acknowledge', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid anomaly ID.' });
      return;
    }
    const owned = db
      .prepare(
        `SELECT a.id FROM anomalies a JOIN buildings b ON b.id = a.building_id WHERE a.id = ? AND b.user_id = ?`
      )
      .get(id, userId);
    if (!owned) {
      res.status(404).json({ error: 'Anomaly record not found.' });
      return;
    }
    db.prepare('UPDATE anomalies SET acknowledged = 1 WHERE id = ?').run(id);
    res.json({ acknowledged: true });
  });

  router.get('/optimizer', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const { building, dataset } = resolveBuildingAndDataset(db, userId, req.query.buildingId, req.query.datasetId);
    const settings = getSettings(db);
    if (!building || !dataset) {
      res.json({ building: building ?? null, dataset: null, optimization: null, recommendations: [], learningEvents: [] });
      return;
    }

    const readings = db
      .prepare('SELECT * FROM energy_readings WHERE dataset_id = ? ORDER BY timestamp ASC')
      .all(dataset.id) as RawReadingInput[];
    const optimization = runAeroOptimization(readings, building, settings);
    const recommendations = db
      .prepare('SELECT * FROM recommendations WHERE dataset_id = ? ORDER BY id DESC')
      .all(dataset.id);
    const learningEvents = db
      .prepare('SELECT * FROM learning_events WHERE building_id = ? ORDER BY id DESC LIMIT 15')
      .all(building.id);

    res.json({
      building,
      dataset,
      settings,
      optimization,
      recommendations,
      learningEvents,
    });
  });

  router.post('/optimizer/run', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const { building, dataset } = resolveBuildingAndDataset(db, userId, req.body?.buildingId, req.body?.datasetId);
    if (!building || !dataset) {
      res.status(404).json({ error: 'Building or dataset not found.' });
      return;
    }

    const baseSettings = getSettings(db);
    const weights = {
      lambda_energy: Number(req.body?.lambda_energy) || baseSettings.lambda_energy,
      lambda_peak: Number(req.body?.lambda_peak) || baseSettings.lambda_peak,
      lambda_comfort: Number(req.body?.lambda_comfort) || baseSettings.lambda_comfort,
      lambda_service: Number(req.body?.lambda_service) || baseSettings.lambda_service,
    };

    const readings = db
      .prepare('SELECT * FROM energy_readings WHERE dataset_id = ? ORDER BY timestamp ASC')
      .all(dataset.id) as RawReadingInput[];
    const optimization = runAeroOptimization(readings, building, weights);

    db.prepare('DELETE FROM recommendations WHERE dataset_id = ?').run(dataset.id);
    const ins = db.prepare(`
      INSERT INTO recommendations (
        building_id, dataset_id, title, category, description, estimated_savings_kwh,
        estimated_savings_pct, peak_reduction_kw, comfort_impact, service_impact, objective_score
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const tx = db.transaction(() => {
      for (const r of optimization.recommendations) {
        ins.run(
          building.id,
          dataset.id,
          r.title,
          r.category,
          r.description,
          r.estimated_savings_kwh,
          r.estimated_savings_pct,
          r.peak_reduction_kw,
          r.comfort_impact,
          r.service_impact,
          r.objective_score
        );
      }
    });
    tx();

    const recommendations = db
      .prepare('SELECT * FROM recommendations WHERE dataset_id = ? ORDER BY id DESC')
      .all(dataset.id);

    logActivity(db, {
      userId,
      buildingId: building.id,
      category: 'aero',
      action: 'Executed AERO Constraint Optimizer',
      detail: `Calculated ${optimization.savingsPct}% verified reduction (${optimization.comfortViolations} comfort violations).`,
      status: 'completed',
    });

    res.json({ optimization, recommendations });
  });

  router.post('/optimizer/recommendations/:id/status', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const id = Number(req.params.id);
    const status = req.body?.status;
    if (!Number.isInteger(id) || id <= 0 || !['pending', 'accepted', 'dismissed'].includes(status)) {
      res.status(400).json({ error: 'Invalid recommendation ID or status.' });
      return;
    }
    const owned = db
      .prepare(
        `SELECT r.id FROM recommendations r JOIN buildings b ON b.id = r.building_id WHERE r.id = ? AND b.user_id = ?`
      )
      .get(id, userId);
    if (!owned) {
      res.status(404).json({ error: 'Recommendation not found.' });
      return;
    }
    db.prepare('UPDATE recommendations SET status = ? WHERE id = ?').run(status, id);
    res.json({ updated: true, status });
  });

  router.post('/learning/evaluate-cdg', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const { building, dataset } = resolveBuildingAndDataset(db, userId, req.body?.buildingId, req.body?.datasetId);
    if (!building || !dataset) {
      res.status(404).json({ error: 'Building or dataset not found.' });
      return;
    }
    const settings = getSettings(db);
    const rows = db
      .prepare('SELECT * FROM energy_readings WHERE dataset_id = ? ORDER BY timestamp ASC')
      .all(dataset.id) as {
      timestamp: string;
      energy_kwh: number;
      predicted_kwh: number | null;
      temperature_c: number | null;
      occupancy_pct: number | null;
      is_holiday: number;
      is_special_event: number;
    }[];

    const cdg = evaluateContextDriftGate(
      rows.map((r) => ({
        timestamp: r.timestamp,
        energy_kwh: r.energy_kwh,
        temperature_c: r.temperature_c,
        occupancy_pct: r.occupancy_pct,
        is_holiday: r.is_holiday,
        is_special_event: r.is_special_event,
      })),
      rows.map((r) => r.predicted_kwh ?? r.energy_kwh),
      dataset.quality_score,
      settings
    );

    const activeModel = db
      .prepare('SELECT id FROM model_versions WHERE building_id = ? AND is_active = 1 ORDER BY id DESC LIMIT 1')
      .get(building.id) as { id: number } | undefined;

    db.prepare(
      `INSERT INTO learning_events (
        building_id, model_version_id, event_type, drift_statistic, threshold, residual_mean,
        residual_std, confidence_score, data_quality_score, learning_rate_eta,
        parameter_delta_norm, trigger_reason, action_taken
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      building.id,
      activeModel?.id ?? null,
      cdg.eventType,
      cdg.driftStatistic,
      cdg.threshold,
      cdg.residualMean,
      cdg.residualStd,
      cdg.confidenceScore,
      cdg.dataQualityScore,
      cdg.learningRateEta,
      cdg.parameterDeltaNorm,
      cdg.triggerReason,
      cdg.actionTaken
    );

    logActivity(db, {
      userId,
      buildingId: building.id,
      category: 'aero',
      action: `Context-Drift Gate: ${cdg.eventType}`,
      detail: cdg.triggerReason,
      status: cdg.driftDetected ? 'warning' : 'completed',
    });

    res.json({ cdg });
  });

  // =========================================================================
  // BUILDING SIMULATOR & DATASETS (USER-SCOPED)
  // =========================================================================

  router.post('/simulator/run', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const body = req.body ?? {};
    const validTypes: BuildingType[] = ['school', 'home', 'office', 'university', 'library', 'other'];
    const buildingType: BuildingType = validTypes.includes(body.buildingType) ? body.buildingType : 'office';
    const validScenarios: SimulationScenario[] = [
      'normal',
      'weekend',
      'holiday',
      'high_occupancy',
      'schedule_shift',
      'unexpected_demand',
      'seasonal_change',
      'long_term_drift',
    ];
    const scenario: SimulationScenario = validScenarios.includes(body.scenario) ? body.scenario : 'normal';
    const days = Math.max(3, Math.min(60, Number(body.days) || 14));
    const seed = Math.max(1, Math.min(999999, Number(body.seed) || 2026));

    const defaults = getBuildingProfileDefaults(buildingType);
    const opStart = Number.isFinite(Number(body.operatingStartHour))
      ? Math.max(0, Math.min(23, Number(body.operatingStartHour)))
      : defaults.operatingStartHour;
    const opEnd = Number.isFinite(Number(body.operatingEndHour))
      ? Math.max(opStart, Math.min(23, Number(body.operatingEndHour)))
      : defaults.operatingEndHour;
    const baseLoadKw = Math.max(0.2, Number(body.baseLoadKw) || defaults.baseLoadKw);
    const peakLoadKw = Math.max(baseLoadKw + 0.5, Number(body.peakLoadKw) || defaults.peakLoadKw);

    let building: Building | undefined;
    if (body.buildingId) {
      building = db
        .prepare('SELECT * FROM buildings WHERE id = ? AND user_id = ?')
        .get(Number(body.buildingId), userId) as Building | undefined;
      if (!building) {
        res.status(404).json({ error: 'Target building not found in your workspace.' });
        return;
      }
    }

    if (!building) {
      const project = resolveUserProject(db, userId, body.projectId);
      const bName =
        typeof body.buildingName === 'string' && body.buildingName.trim()
          ? body.buildingName.trim().slice(0, 70)
          : `Simulated ${buildingType.charAt(0).toUpperCase() + buildingType.slice(1)} #${seed}`;
      const info = db
        .prepare(
          `INSERT INTO buildings (
            user_id, project_id, name, building_type, area_sqm, operating_start_hour, operating_end_hour,
            base_load_kw, peak_load_kw, comfort_min_c, comfort_max_c, essential_load_floor_kw, location, notes
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 20.0, 24.5, ?, 'Virtual Simulator', ?)`
        )
        .run(
          userId,
          project?.id ?? null,
          bName,
          buildingType,
          defaults.areaSqm,
          opStart,
          opEnd,
          baseLoadKw,
          peakLoadKw,
          Number((baseLoadKw * 0.8).toFixed(2)),
          `Virtual simulation (${scenario}, seed=${seed})`
        );
      building = db.prepare('SELECT * FROM buildings WHERE id = ?').get(info.lastInsertRowid) as Building;
      ensureBuildingZones(db, building);
    }

    const readings = generateSimulatedReadings({
      buildingType,
      operatingStartHour: opStart,
      operatingEndHour: opEnd,
      baseLoadKw,
      peakLoadKw,
      days,
      baseTempC: Number(body.baseTempC) || 20,
      tempAmplitudeC: Number(body.tempAmplitudeC) || 4.5,
      occupancyPeakPct: Math.max(10, Math.min(100, Number(body.occupancyPeakPct) || 85)),
      scenario,
      seed,
      startDate: '2026-11-20T00:00:00.000Z',
    });

    const settings = getSettings(db);
    const { datasetId, modelVersionId } = ingestAndRunAeroPipeline(db, {
      building,
      datasetName: `Simulated (${scenario.replace('_', ' ')}) · ${days}d · Seed ${seed}`,
      sourceType: 'simulated',
      cadence: 'hourly',
      readings,
      qualityScore: 100,
      settings,
    });

    logActivity(db, {
      userId,
      buildingId: building.id,
      category: 'dataset',
      action: 'Generated Simulated Building Dataset',
      detail: `${building.name}: ${days} days (${scenario}, seed ${seed}) ingested into AERO pipeline.`,
      status: 'completed',
    });

    res.status(201).json({
      building,
      datasetId,
      modelVersionId,
      rowCount: readings.length,
      preview: readings.slice(0, 48),
      sourceType: 'simulated',
    });
  });

  router.get('/datasets', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const buildingId = Number(req.query.buildingId);
    const datasets =
      Number.isInteger(buildingId) && buildingId > 0
        ? db
            .prepare(
              'SELECT d.*, b.name as building_name, b.building_type FROM datasets d JOIN buildings b ON b.id = d.building_id WHERE d.building_id = ? AND b.user_id = ? ORDER BY d.id DESC'
            )
            .all(buildingId, userId)
        : db
            .prepare(
              'SELECT d.*, b.name as building_name, b.building_type FROM datasets d JOIN buildings b ON b.id = d.building_id WHERE b.user_id = ? ORDER BY d.id DESC'
            )
            .all(userId);
    res.json({ datasets });
  });

  router.get('/datasets/sample-csv', (_req, res) => {
    const start = new Date('2026-11-10T00:00:00.000Z');
    const lines = ['timestamp,energy_kwh,air_temperature_c,occupancy_pct'];
    for (let i = 0; i < 24 * 10; i++) {
      const dt = new Date(start.getTime() + i * 3600_000);
      const h = dt.getUTCHours();
      const dow = dt.getUTCDay();
      const isOp = dow !== 0 && dow !== 6 && h >= 8 && h <= 18;
      const temp = (18 + 5 * Math.sin(((h - 6) * Math.PI) / 12)).toFixed(1);
      const occ = isOp ? (65 + Math.sin(h) * 18).toFixed(0) : '8';
      let kwh = isOp ? 85 + Number(occ) * 0.65 + Math.abs(Number(temp) - 21) * 2.2 : 24 + Math.sin(i) * 1.5;
      if (i === 50) kwh = 162.4;
      lines.push(`${dt.toISOString()},${kwh.toFixed(2)},${temp},${occ}`);
    }
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="energymind_sample_building.csv"');
    res.send(lines.join('\n'));
  });

  router.post('/datasets/inspect-csv', upload.single('file'), (req, res) => {
    try {
      const csvText = req.file ? req.file.buffer.toString('utf-8') : String(req.body?.csvText ?? '');
      if (!csvText || csvText.length > 5 * 1024 * 1024) {
        res.status(400).json({ error: 'CSV content is empty or exceeds the 5 MB limit.' });
        return;
      }
      const inspection = inspectCsvContent(csvText);
      res.json({
        ...inspection,
        fileName: req.file?.originalname ?? 'uploaded.csv',
      });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to parse CSV.' });
    }
  });

  router.post('/datasets/import-csv', upload.single('file'), (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    try {
      const csvText = req.file ? req.file.buffer.toString('utf-8') : String(req.body?.csvText ?? '');
      if (!csvText || csvText.length > 5 * 1024 * 1024) {
        res.status(400).json({ error: 'CSV content is empty or exceeds the 5 MB limit.' });
        return;
      }

      const buildingId = Number(req.body?.buildingId);
      const timestampCol = String(req.body?.timestampCol ?? '');
      const energyCol = String(req.body?.energyCol ?? '');
      const temperatureCol = req.body?.temperatureCol ? String(req.body.temperatureCol) : null;
      const occupancyCol = req.body?.occupancyCol ? String(req.body.occupancyCol) : null;
      const datasetName = String(req.body?.datasetName ?? req.file?.originalname ?? 'Uploaded Real Dataset').slice(0, 100);

      const building = db
        .prepare('SELECT * FROM buildings WHERE id = ? AND user_id = ?')
        .get(buildingId, userId) as Building | undefined;
      if (!building) {
        res.status(404).json({ error: 'Target building profile not found in your workspace.' });
        return;
      }

      const cleaned = cleanAndValidateCsvDataset(csvText, {
        timestampCol,
        energyCol,
        temperatureCol,
        occupancyCol,
      });

      const settings = getSettings(db);
      const { datasetId, modelVersionId } = ingestAndRunAeroPipeline(db, {
        building,
        datasetName,
        sourceType: 'real',
        cadence: cleaned.cadence,
        readings: cleaned.readings,
        missingCount: cleaned.missingCount,
        duplicateCount: cleaned.duplicateCount,
        qualityScore: cleaned.qualityScore,
        fileName: req.file?.originalname ?? 'uploaded.csv',
        settings,
      });

      logActivity(db, {
        userId,
        buildingId: building.id,
        category: 'dataset',
        action: 'Imported Real CSV Dataset',
        detail: `${datasetName}: ${cleaned.readings.length} rows (${cleaned.cadence} cadence, ${cleaned.qualityScore}% quality).`,
        status: 'completed',
      });

      const dataset = db.prepare('SELECT * FROM datasets WHERE id = ?').get(datasetId);
      res.status(201).json({
        dataset,
        modelVersionId,
        cleaningSummary: {
          rowsImported: cleaned.readings.length,
          missingCount: cleaned.missingCount,
          duplicateCount: cleaned.duplicateCount,
          qualityScore: cleaned.qualityScore,
          detectedCadence: cleaned.cadence,
        },
      });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Dataset import failed.' });
    }
  });

  router.get('/datasets/:id/download', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid dataset ID.' });
      return;
    }
    const ds = db
      .prepare('SELECT d.* FROM datasets d JOIN buildings b ON b.id = d.building_id WHERE d.id = ? AND b.user_id = ?')
      .get(id, userId) as Dataset | undefined;
    if (!ds) {
      res.status(404).json({ error: 'Dataset not found.' });
      return;
    }
    const rows = db
      .prepare('SELECT timestamp, energy_kwh, predicted_kwh, temperature_c, occupancy_pct, is_anomaly, source_type FROM energy_readings WHERE dataset_id = ? ORDER BY timestamp ASC')
      .all(id) as Record<string, unknown>[];

    const header = 'timestamp,energy_kwh,predicted_kwh,temperature_c,occupancy_pct,is_anomaly,source_type';
    const body = rows
      .map((r) => `${r.timestamp},${r.energy_kwh},${r.predicted_kwh ?? ''},${r.temperature_c ?? ''},${r.occupancy_pct ?? ''},${r.is_anomaly},${r.source_type}`)
      .join('\n');

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="cleaned_dataset_${id}.csv"`);
    res.send(`${header}\n${body}`);
  });

  // =========================================================================
  // RESEARCH LAB EXPERIMENTS & REPORTS (USER-SCOPED)
  // =========================================================================

  router.get('/experiments', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const buildingId = Number(req.query.buildingId);
    const rows =
      Number.isInteger(buildingId) && buildingId > 0
        ? db
            .prepare(
              `SELECT e.*, r.mae, r.rmse, r.accuracy_pct, r.baseline_energy_kwh, r.optimized_energy_kwh,
                      r.savings_pct, r.peak_demand_kw, r.anomaly_precision, r.anomaly_recall, r.anomaly_f1,
                      r.comfort_violations, r.adaptation_time_steps, r.cross_building_score, r.summary_json,
                      b.name as building_name, d.source_type, d.name as dataset_name
               FROM experiments e
               JOIN experiment_results r ON r.experiment_id = e.id
               JOIN buildings b ON b.id = e.building_id
               JOIN datasets d ON d.id = e.dataset_id
               WHERE e.building_id = ? AND b.user_id = ?
               ORDER BY e.id DESC`
            )
            .all(buildingId, userId)
        : db
            .prepare(
              `SELECT e.*, r.mae, r.rmse, r.accuracy_pct, r.baseline_energy_kwh, r.optimized_energy_kwh,
                      r.savings_pct, r.peak_demand_kw, r.anomaly_precision, r.anomaly_recall, r.anomaly_f1,
                      r.comfort_violations, r.adaptation_time_steps, r.cross_building_score, r.summary_json,
                      b.name as building_name, d.source_type, d.name as dataset_name
               FROM experiments e
               JOIN experiment_results r ON r.experiment_id = e.id
               JOIN buildings b ON b.id = e.building_id
               JOIN datasets d ON d.id = e.dataset_id
               WHERE b.user_id = ?
               ORDER BY e.id DESC`
            )
            .all(userId);

    res.json({ experiments: rows });
  });

  router.post('/experiments/run', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const { building, dataset } = resolveBuildingAndDataset(db, userId, req.body?.buildingId, req.body?.datasetId);
    if (!building || !dataset) {
      res.status(404).json({ error: 'Building or dataset not found for experiment.' });
      return;
    }

    const allowedMethods = [
      'fixed_baseline',
      'prediction_opt',
      'full_aero',
      'ablation_no_cdg',
      'ablation_no_adaptive',
      'ablation_no_anomaly',
      'ablation_no_confidence',
    ] as const;

    const requestedMethods: (typeof allowedMethods)[number][] = Array.isArray(req.body?.methods)
      ? req.body.methods.filter(
          (m: unknown): m is (typeof allowedMethods)[number] =>
            typeof m === 'string' && (allowedMethods as readonly string[]).includes(m)
        )
      : ['fixed_baseline', 'prediction_opt', 'full_aero'];

    if (requestedMethods.length === 0) {
      res.status(400).json({ error: 'Select at least one valid experiment method.' });
      return;
    }

    const readings = db
      .prepare('SELECT * FROM energy_readings WHERE dataset_id = ? ORDER BY timestamp ASC')
      .all(dataset.id) as RawReadingInput[];
    const settings = getSettings(db);
    const created: unknown[] = [];

    for (const method of requestedMethods) {
      const expName =
        typeof req.body?.name === 'string' && req.body.name.trim()
          ? `${req.body.name.trim()} · ${method}`
          : `${building.name} · ${method}`;

      const expRes = db
        .prepare('INSERT INTO experiments (building_id, dataset_id, name, method, config_json) VALUES (?, ?, ?, ?, ?)')
        .run(
          building.id,
          dataset.id,
          expName,
          method,
          JSON.stringify({ source_type: dataset.source_type, cadence: dataset.cadence })
        );

      const metrics = runComparativeExperiment(readings, building, dataset.cadence, method, settings);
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

      created.push({ experimentId: expRes.lastInsertRowid, method, ...metrics });
    }

    logActivity(db, {
      userId,
      buildingId: building.id,
      category: 'experiment',
      action: 'Executed AERO Benchmark Suite',
      detail: `Ran ${requestedMethods.length} benchmark/ablation methods on ${building.name}.`,
      status: 'completed',
    });

    res.status(201).json({ results: created });
  });

  router.get('/reports/data', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const { building, dataset } = resolveBuildingAndDataset(db, userId, req.query.buildingId, req.query.datasetId);
    if (!building) {
      res.status(404).json({ error: 'Building not found.' });
      return;
    }

    const settings = getSettings(db);
    const model = db
      .prepare('SELECT * FROM model_versions WHERE building_id = ? AND is_active = 1 ORDER BY id DESC LIMIT 1')
      .get(building.id);
    const anomalies = dataset
      ? db.prepare('SELECT * FROM anomalies WHERE dataset_id = ? ORDER BY timestamp DESC LIMIT 15').all(dataset.id)
      : [];
    const recommendations = dataset
      ? db.prepare('SELECT * FROM recommendations WHERE dataset_id = ?').all(dataset.id)
      : [];
    const experiments = db
      .prepare(
        `SELECT e.name, e.method, e.created_at, r.*
         FROM experiments e
         JOIN experiment_results r ON r.experiment_id = e.id
         WHERE e.building_id = ?
         ORDER BY e.id DESC LIMIT 15`
      )
      .all(building.id);
    const learningEvents = db
      .prepare('SELECT * FROM learning_events WHERE building_id = ? ORDER BY id DESC LIMIT 10')
      .all(building.id);

    res.json({
      generatedAt: new Date().toISOString(),
      building,
      dataset: dataset ?? null,
      settings,
      activeModel: model ?? null,
      anomalies,
      recommendations,
      experiments,
      learningEvents,
    });
  });

  router.get('/reports/export-csv', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const buildingId = Number(req.query.buildingId);
    const rows = (
      Number.isInteger(buildingId) && buildingId > 0
        ? db
            .prepare(
              `SELECT e.id, e.name, e.method, e.created_at, r.mae, r.rmse, r.accuracy_pct,
                      r.baseline_energy_kwh, r.optimized_energy_kwh, r.savings_pct, r.peak_demand_kw,
                      r.anomaly_precision, r.anomaly_recall, r.anomaly_f1, r.comfort_violations,
                      r.adaptation_time_steps, r.cross_building_score
               FROM experiments e
               JOIN experiment_results r ON r.experiment_id = e.id
               JOIN buildings b ON b.id = e.building_id
               WHERE e.building_id = ? AND b.user_id = ?
               ORDER BY e.id DESC`
            )
            .all(buildingId, userId)
        : db
            .prepare(
              `SELECT e.id, e.name, e.method, e.created_at, r.mae, r.rmse, r.accuracy_pct,
                      r.baseline_energy_kwh, r.optimized_energy_kwh, r.savings_pct, r.peak_demand_kw,
                      r.anomaly_precision, r.anomaly_recall, r.anomaly_f1, r.comfort_violations,
                      r.adaptation_time_steps, r.cross_building_score
               FROM experiments e
               JOIN experiment_results r ON r.experiment_id = e.id
               JOIN buildings b ON b.id = e.building_id
               WHERE b.user_id = ?
               ORDER BY e.id DESC`
            )
            .all(userId)
    ) as Record<string, unknown>[];

    const cols = [
      'id',
      'name',
      'method',
      'created_at',
      'mae',
      'rmse',
      'accuracy_pct',
      'baseline_energy_kwh',
      'optimized_energy_kwh',
      'savings_pct',
      'peak_demand_kw',
      'anomaly_precision',
      'anomaly_recall',
      'anomaly_f1',
      'comfort_violations',
      'adaptation_time_steps',
      'cross_building_score',
    ];
    const csvRows = [cols.join(','), ...rows.map((r) => cols.map((c) => JSON.stringify(r[c] ?? '')).join(','))];

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="energymind_experiment_report.csv"');
    res.send(csvRows.join('\n'));
  });

  // =========================================================================
  // SETTINGS, AI STATUS, & USER-SCOPED CHAT
  // =========================================================================

  router.get('/settings', (_req, res) => {
    const settings = getSettings(db);
    res.json({ settings });
  });

  router.put('/settings', (req: AuthedRequest, res) => {
    const current = getSettings(db);
    const body = req.body ?? {};
    const aiProvider = body.ai_provider === 'openai' && isOpenAIKeyConfigured() ? 'openai' : 'gemini';
    const geminiModel = [MODEL_REGISTRY.channel_a.primary, MODEL_REGISTRY.channel_a.fast].includes(body.gemini_model)
      ? body.gemini_model
      : current.gemini_model;

    db.prepare(
      `UPDATE user_settings SET
        ai_provider = ?,
        gemini_model = ?,
        openai_model = ?,
        enable_openai_fallback = ?,
        cdg_drift_threshold = ?,
        cdg_min_evidence_window = ?,
        base_learning_rate = ?,
        lambda_energy = ?,
        lambda_peak = ?,
        lambda_comfort = ?,
        lambda_service = ?,
        updated_at = datetime('now')
       WHERE id = 1`
    ).run(
      aiProvider,
      geminiModel,
      typeof body.openai_model === 'string' && body.openai_model.trim()
        ? body.openai_model.trim().slice(0, 40)
        : current.openai_model,
      body.enable_openai_fallback ? 1 : 0,
      Math.max(1.0, Math.min(6.0, Number(body.cdg_drift_threshold) || current.cdg_drift_threshold)),
      Math.max(4, Math.min(48, Number(body.cdg_min_evidence_window) || current.cdg_min_evidence_window)),
      Math.max(0.001, Math.min(0.5, Number(body.base_learning_rate) || current.base_learning_rate)),
      Math.max(0.1, Math.min(10, Number(body.lambda_energy) || current.lambda_energy)),
      Math.max(0, Math.min(10, Number(body.lambda_peak) || current.lambda_peak)),
      Math.max(0.5, Math.min(25, Number(body.lambda_comfort) || current.lambda_comfort)),
      Math.max(1, Math.min(50, Number(body.lambda_service) || current.lambda_service))
    );

    logActivity(db, {
      userId: req.authUser!.id,
      category: 'aero',
      action: 'Updated AERO & Router Configuration',
      detail: 'Persisted Context-Drift Gate parameters and intelligence channel policy.',
      status: 'completed',
    });

    const updated = getSettings(db);
    res.json({ settings: updated });
  });

  router.get('/ai/status', (_req, res) => {
    const settings = getSettings(db);
    const geminiOk = isGeminiKeyConfigured();
    const openaiOk = isOpenAIKeyConfigured();
    const activeProvider = settings.ai_provider === 'openai' && openaiOk ? 'openai' : 'gemini';
    const activeModel = activeProvider === 'openai' ? settings.openai_model : settings.gemini_model;

    res.json({
      configuredProvider: activeProvider,
      geminiConfigured: geminiOk,
      openaiConfigured: openaiOk,
      availableModels: {
        gemini: [
          {
            id: MODEL_REGISTRY.channel_a.primary,
            label: 'Primary Deep Reasoning Core',
            confirmed: geminiOk,
            note: 'Default scientific reasoning & multi-agent orchestrator core',
          },
          {
            id: MODEL_REGISTRY.channel_a.fast,
            label: 'Low-Latency Analytical Core',
            confirmed: geminiOk,
            note: 'High-speed telemetry & anomaly screening core',
          },
        ],
        openai: [
          {
            id: MODEL_REGISTRY.channel_b.primary,
            label: 'Secondary Intelligence Core',
            confirmed: openaiOk,
            note: openaiOk ? 'Server credential detected' : 'Not configured on server',
          },
        ],
      },
      activeModel,
      activeModelConfirmed: activeProvider === 'gemini' ? geminiOk : openaiOk,
    });
  });

  router.get('/chat/sessions', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const sessions = db
      .prepare('SELECT * FROM chat_sessions WHERE user_id = ? ORDER BY updated_at DESC, id DESC')
      .all(userId);
    res.json({ sessions });
  });

  router.post('/chat/sessions', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const settings = getSettings(db);
    let buildingId: number | null = null;
    if (req.body?.buildingId) {
      const bId = Number(req.body.buildingId);
      const owned = db.prepare('SELECT id FROM buildings WHERE id = ? AND user_id = ?').get(bId, userId) as
        | { id: number }
        | undefined;
      if (!owned) {
        res.status(403).json({ error: 'Building does not belong to your workspace.' });
        return;
      }
      buildingId = bId;
    }
    const title =
      typeof req.body?.title === 'string' && req.body.title.trim()
        ? req.body.title.trim().slice(0, 80)
        : 'New Research Session';
    const info = db
      .prepare('INSERT INTO chat_sessions (user_id, building_id, title, provider, model) VALUES (?, ?, ?, ?, ?)')
      .run(userId, buildingId, title, settings.ai_provider, settings.gemini_model);
    const session = db.prepare('SELECT * FROM chat_sessions WHERE id = ?').get(info.lastInsertRowid);
    res.status(201).json({ session });
  });

  router.delete('/chat/sessions/:id', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid session ID.' });
      return;
    }
    const del = db.prepare('DELETE FROM chat_sessions WHERE id = ? AND user_id = ?').run(id, userId);
    if (del.changes === 0) {
      res.status(404).json({ error: 'Chat session not found.' });
      return;
    }
    res.json({ deleted: true });
  });

  router.get('/chat/sessions/:id/messages', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid session ID.' });
      return;
    }
    const owned = db.prepare('SELECT id FROM chat_sessions WHERE id = ? AND user_id = ?').get(id, userId);
    if (!owned) {
      res.status(404).json({ error: 'Chat session not found.' });
      return;
    }
    const messages = db.prepare('SELECT * FROM chat_messages WHERE session_id = ? ORDER BY id ASC').all(id);
    res.json({ messages });
  });

  router.post('/chat/stream', aiRateLimiter, async (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    let buildingId: number | null = null;
    if (req.body?.buildingId) {
      const bId = Number(req.body.buildingId);
      const owned = db.prepare('SELECT id FROM buildings WHERE id = ? AND user_id = ?').get(bId, userId) as
        | { id: number }
        | undefined;
      if (!owned) {
        res.status(403).json({ error: 'Building does not belong to your workspace.' });
        return;
      }
      buildingId = bId;
    }

    let sessionId = req.body?.sessionId ? Number(req.body.sessionId) : 0;
    if (!message || message.length > 4000) {
      res.status(400).json({ error: 'Message must be 1–4000 characters.' });
      return;
    }

    if (sessionId) {
      const ownedSess = db
        .prepare('SELECT id FROM chat_sessions WHERE id = ? AND user_id = ?')
        .get(sessionId, userId);
      if (!ownedSess) {
        res.status(404).json({ error: 'Chat session not found.' });
        return;
      }
    }

    const settings = getSettings(db);
    const provider = createAIProvider(db, settings);

    if (!sessionId) {
      const info = db
        .prepare('INSERT INTO chat_sessions (user_id, building_id, title, provider, model) VALUES (?, ?, ?, ?, ?)')
        .run(userId, buildingId, message.slice(0, 48), provider.name, settings.gemini_model);
      sessionId = Number(info.lastInsertRowid);
    }

    const historyRows = db
      .prepare("SELECT role, content FROM chat_messages WHERE session_id = ? AND role IN ('user', 'assistant') ORDER BY id ASC LIMIT 20")
      .all(sessionId) as { role: 'user' | 'assistant'; content: string }[];

    db.prepare('INSERT INTO chat_messages (session_id, role, content) VALUES (?, ?, ?)').run(
      sessionId,
      'user',
      message
    );
    db.prepare("UPDATE chat_sessions SET updated_at = datetime('now') WHERE id = ?").run(sessionId);
    db.prepare("UPDATE chat_sessions SET title = ? WHERE id = ? AND title = 'New Research Session'").run(
      message.slice(0, 48),
      sessionId
    );

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');

    const sendSse = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    sendSse('session', { sessionId, model: 'EnergyMind Intelligence Core' });

    await provider.streamChat(
      {
        sessionId,
        buildingId,
        history: historyRows,
        message,
      },
      {
        onToolCall: (name, args, result) => {
          sendSse('tool', { name, args, result });
        },
        onToken: (text) => {
          sendSse('token', { text });
        },
        onDone: (fullText, toolCalls) => {
          db.prepare('INSERT INTO chat_messages (session_id, role, content, tool_calls_json) VALUES (?, ?, ?, ?)').run(
            sessionId,
            'assistant',
            fullText,
            toolCalls.length ? JSON.stringify(toolCalls) : null
          );
          sendSse('done', { sessionId, toolCalls });
          res.end();
        },
        onError: (errMessage, code) => {
          sendSse('error', { error: errMessage, code });
          res.end();
        },
      }
    );
  });

  // =========================================================================
  // 3D DIGITAL TWIN EXPLORER & MULTI-AGENT ORCHESTRATOR (USER-SCOPED)
  // =========================================================================

  router.get('/aero/status', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const { building } = resolveBuildingAndDataset(db, userId, req.query.buildingId);
    if (!building) {
      res.json({ status: 'Initializing' });
      return;
    }
    const status = getAeroEngineStatus(db, building.id);
    const activeModel = db
      .prepare('SELECT version_tag, accuracy_pct, val_mae, created_at FROM model_versions WHERE building_id = ? AND is_active = 1 ORDER BY id DESC LIMIT 1')
      .get(building.id);
    const latestEvent = db
      .prepare('SELECT event_type, drift_statistic, threshold, action_taken, created_at FROM learning_events WHERE building_id = ? ORDER BY id DESC LIMIT 1')
      .get(building.id);

    res.json({ status, activeModel: activeModel ?? null, latestEvent: latestEvent ?? null });
  });

  router.get('/twin/building', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const { building } = resolveBuildingAndDataset(db, userId, req.query.buildingId, undefined, req.query.projectId);
    if (!building) {
      res.status(404).json({ error: 'No building profile found in your workspace.' });
      return;
    }
    const rawRange = String(req.query.range || 'latest');
    const range: TwinTimeRange = (['latest', '24h', '7d', '30d'].includes(rawRange) ? rawRange : 'latest') as TwinTimeRange;
    const rawIdx = req.query.timeIndex !== undefined ? Number(req.query.timeIndex) : undefined;

    const payload = computeTwinSnapshot(db, building, range, rawIdx);
    res.json(payload);
  });

  router.post('/twin/simulate', (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const body = req.body ?? {};
    const validTypes: BuildingType[] = ['school', 'home', 'office', 'university', 'library', 'other'];
    const buildingType: BuildingType = validTypes.includes(body.buildingType) ? body.buildingType : 'office';
    const validScenarios: SimulationScenario[] = [
      'normal',
      'weekend',
      'holiday',
      'high_occupancy',
      'schedule_shift',
      'unexpected_demand',
      'seasonal_change',
      'long_term_drift',
    ];
    const scenario: SimulationScenario = validScenarios.includes(body.scenario) ? body.scenario : 'normal';
    const floors = Math.max(1, Math.min(8, Number(body.floors) || 4));
    const roomsPerFloor = Math.max(2, Math.min(12, Number(body.roomsPerFloor) || 6));
    const days = Math.max(3, Math.min(30, Number(body.days) || 14));
    const seed = Math.max(1, Math.min(999999, Number(body.seed) || 4042));

    const defaults = getBuildingProfileDefaults(buildingType);
    const areaSqm = Math.max(60, Number(body.areaSqm) || defaults.areaSqm);
    const opStart = Number.isFinite(Number(body.operatingStartHour))
      ? Math.max(0, Math.min(23, Number(body.operatingStartHour)))
      : defaults.operatingStartHour;
    const opEnd = Number.isFinite(Number(body.operatingEndHour))
      ? Math.max(opStart, Math.min(23, Number(body.operatingEndHour)))
      : defaults.operatingEndHour;

    const scaleRatio = areaSqm / Math.max(100, defaults.areaSqm);
    const baseLoadKw = Number(Math.max(0.4, defaults.baseLoadKw * scaleRatio).toFixed(2));
    const peakLoadKw = Number(Math.max(baseLoadKw + 1, defaults.peakLoadKw * scaleRatio).toFixed(2));

    const project = resolveUserProject(db, userId, body.projectId);
    const bName =
      typeof body.buildingName === 'string' && body.buildingName.trim()
        ? body.buildingName.trim().slice(0, 75)
        : `3D Twin ${buildingType.charAt(0).toUpperCase() + buildingType.slice(1)} (${floors}F · #${seed})`;

    const info = db
      .prepare(
        `INSERT INTO buildings (
          user_id, project_id, name, building_type, area_sqm, operating_start_hour, operating_end_hour,
          base_load_kw, peak_load_kw, comfort_min_c, comfort_max_c, essential_load_floor_kw, location, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 20.0, 24.5, ?, '3D Digital Twin Lab', ?)`
      )
      .run(
        userId,
        project?.id ?? null,
        bName,
        buildingType,
        areaSqm,
        opStart,
        opEnd,
        baseLoadKw,
        peakLoadKw,
        Number((baseLoadKw * 0.8).toFixed(2)),
        `Synthetic 3D Digital Twin (${floors} floors, ${roomsPerFloor} rooms/floor, scenario=${scenario}, seed=${seed})`
      );

    const building = db.prepare('SELECT * FROM buildings WHERE id = ?').get(info.lastInsertRowid) as Building;
    ensureBuildingZones(db, building, floors, roomsPerFloor);

    const readings = generateSimulatedReadings({
      buildingType,
      operatingStartHour: opStart,
      operatingEndHour: opEnd,
      baseLoadKw,
      peakLoadKw,
      days,
      baseTempC: 20,
      tempAmplitudeC: 4.5,
      occupancyPeakPct: Math.max(15, Math.min(100, Number(body.occupancyPeakPct) || 85)),
      scenario,
      seed,
      startDate: '2026-11-23T00:00:00.000Z',
    });

    const settings = getSettings(db);
    const { datasetId } = ingestAndRunAeroPipeline(db, {
      building,
      datasetName: `Synthetic 3D Twin (${scenario.replace('_', ' ')}) · ${days}d · Seed ${seed}`,
      sourceType: 'simulated',
      cadence: 'hourly',
      readings,
      qualityScore: 100,
      settings,
    });

    logActivity(db, {
      userId,
      projectId: project?.id ?? null,
      buildingId: building.id,
      category: 'twin',
      action: 'Synthesized 3D Digital Twin',
      detail: `Built ${floors}-floor / ${roomsPerFloor}-zone model "${building.name}" (${scenario}).`,
      status: 'completed',
    });

    const snapshot = computeTwinSnapshot(db, building, 'latest');
    res.status(201).json({ building, datasetId, snapshot });
  });

  router.post('/twin/explain-zone', aiRateLimiter, async (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const { buildingId, zone, timestamp, question } = req.body ?? {};
    if (!zone || typeof zone !== 'object') {
      res.status(400).json({ error: 'Selected zone telemetry object is required.' });
      return;
    }

    const { building } = resolveBuildingAndDataset(db, userId, buildingId);
    if (!building) {
      res.status(404).json({ error: 'Building profile not found.' });
      return;
    }

    try {
      const workflow = await runOrchestratorWorkflow({
        db,
        workflowId: 'workflow_d_zone_investigation',
        building,
        userId,
        zone: zone as ZoneTwinData,
        timestamp: typeof timestamp === 'string' ? timestamp : null,
        question: typeof question === 'string' ? question.trim().slice(0, 400) : undefined,
      });

      logActivity(db, {
        userId,
        buildingId: building.id,
        category: 'twin',
        action: `3D Zone Investigation: ${(zone as ZoneTwinData).room_name}`,
        detail: `Decision: ${workflow.verificationSummary.decisionState ?? (workflow.verificationSummary.verified ? 'Approved' : 'Review Required')}.`,
        status: workflow.verificationSummary.verified ? 'completed' : 'warning',
      });

      res.json({
        explanation: workflow.finalNarrative,
        workflow,
        model: 'EnergyMind Multi-Agent Intelligence',
      });
    } catch (err: unknown) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Multi-agent zone investigation failed.',
      });
    }
  });

  router.get('/agents/status', (req: AuthedRequest, res) => {
    res.json(getAgentCenterSnapshot(db, req.authUser!.id));
  });

  router.put('/agents/config', (req: AuthedRequest, res) => {
    const body = req.body ?? {};
    if (body.policy && typeof body.policy === 'object') {
      const p = body.policy as { routing_mode?: string; primary_channel?: string; allow_failover?: boolean | number };
      const rMode = p.routing_mode === 'manual' ? 'manual' : 'auto';
      const pChan = p.primary_channel === 'channel_b' ? 'channel_b' : 'channel_a';
      const failover = p.allow_failover ? 1 : 0;
      db.prepare(
        `UPDATE agent_routing_policy SET routing_mode = ?, primary_channel = ?, allow_failover = ?, updated_at = datetime('now') WHERE id = 1`
      ).run(rMode, pChan, failover);
    }

    if (body.agentId && typeof body.agentId === 'string') {
      const validIds: AgentId[] = [
        'energy_analyst',
        'demand_forecasting',
        'anomaly_detection',
        'aero_optimization',
        'research_intelligence',
        'data_intelligence',
        'report_generation',
        'verification',
      ];
      if (!validIds.includes(body.agentId as AgentId)) {
        res.status(400).json({ error: 'Invalid agent ID.' });
        return;
      }
      const rMode = body.routing_mode === 'manual' ? 'manual' : 'auto';
      const validChan: AgentRoutingChannel[] = ['auto', 'channel_a', 'channel_b'];
      const chan: AgentRoutingChannel = validChan.includes(body.assigned_channel) ? body.assigned_channel : 'auto';
      db.prepare(
        `UPDATE agent_configs SET routing_mode = ?, assigned_channel = ?, updated_at = datetime('now') WHERE agent_id = ?`
      ).run(rMode, chan, body.agentId);
    }

    res.json(getAgentCenterSnapshot(db, req.authUser!.id));
  });

  router.post('/agents/health-check', aiRateLimiter, async (_req, res) => {
    const policy = await verifyAndPersistChannelHealth(db);
    res.json({ policy });
  });

  router.post('/agents/workflow', aiRateLimiter, async (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const body = req.body ?? {};
    const validWorkflows: AgentWorkflowId[] = [
      'workflow_a_analysis',
      'workflow_b_saving_investigation',
      'workflow_c_experiment',
      'workflow_d_zone_investigation',
    ];
    const workflowId: AgentWorkflowId = validWorkflows.includes(body.workflowId)
      ? body.workflowId
      : 'workflow_a_analysis';

    const { building } = resolveBuildingAndDataset(db, userId, body.buildingId);
    if (!building) {
      res.status(404).json({ error: 'Target building not found in your workspace.' });
      return;
    }

    let zoneObj = body.zone as ZoneTwinData | undefined;
    if (workflowId === 'workflow_d_zone_investigation' && !zoneObj) {
      const snap = computeTwinSnapshot(db, building, 'latest');
      zoneObj =
        snap.zones.find((z) => !z.is_corridor && (z.status_level === 'critical' || z.status_level === 'anomaly')) ??
        snap.zones.find((z) => !z.is_corridor);
    }

    const result = await runOrchestratorWorkflow({
      db,
      workflowId,
      building,
      userId,
      zone: zoneObj,
      timestamp: typeof body.timestamp === 'string' ? body.timestamp : null,
      question: typeof body.question === 'string' ? body.question.trim().slice(0, 400) : undefined,
    });

    logActivity(db, {
      userId,
      buildingId: building.id,
      category: 'agent',
      action: result.workflowTitle,
      detail: `Activated ${result.activatedAgents.length}/8 agents · Decision: ${
        result.verificationSummary.decisionState ?? (result.verificationSummary.verified ? 'Approved' : 'Review Required')
      }.`,
      status: result.verificationSummary.verified ? 'completed' : 'warning',
    });

    res.json({ result, snapshot: getAgentCenterSnapshot(db, userId) });
  });

  return router;
}
