import crypto from 'crypto';
import type Database from 'better-sqlite3';
import type { CookieOptions, Request, Response } from 'express';
import type {
  ActivityLogEntry,
  AuthUser,
  Building,
  DataSourceType,
  NotificationPreferences,
  UserSettings,
} from '../src/types.ts';
import { generateSimulatedReadings, getBuildingProfileDefaults } from './aeroEngine.ts';
import { ingestAndRunAeroPipeline } from './db.ts';
import { ensureBuildingZones } from './twinEngine.ts';

export const SESSION_COOKIE_NAME = 'energymind_session';

const DEFAULT_PREFS: NotificationPreferences = {
  anomalyAlerts: true,
  driftEvents: true,
  workflowReports: true,
  emailDigest: false,
};

export interface DbUserRow {
  id: number;
  email: string;
  name: string;
  role: string;
  password_hash: string | null;
  email_verified: number;
  verification_token: string | null;
  reset_token: string | null;
  reset_expires_at: string | null;
  avatar_url: string;
  preferred_theme: string;
  notification_prefs_json: string;
  created_at: string;
}

export function serializeUser(row: DbUserRow): AuthUser {
  let prefs = { ...DEFAULT_PREFS };
  try {
    if (row.notification_prefs_json) {
      prefs = { ...DEFAULT_PREFS, ...(JSON.parse(row.notification_prefs_json) as Partial<NotificationPreferences>) };
    }
  } catch {
    prefs = { ...DEFAULT_PREFS };
  }
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    email_verified: Boolean(row.email_verified),
    avatar_url: row.avatar_url || '',
    preferred_theme: row.preferred_theme === 'midnight' ? 'midnight' : 'dark',
    notification_prefs: prefs,
    created_at: row.created_at,
  };
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const keyBuf = Buffer.from(keyHex, 'hex');
    if (derived.length !== keyBuf.length) return false;
    return crypto.timingSafeEqual(derived, keyBuf);
  } catch {
    return false;
  }
}

export function generateOpaqueToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function createUserSession(
  db: Database.Database,
  userId: number,
  rememberMe: boolean
): { token: string; expiresAtIso: string; maxAgeMs: number } {
  const token = generateOpaqueToken();
  const tokenHash = hashToken(token);
  const ttlHours = rememberMe ? 24 * 30 : 24;
  const maxAgeMs = ttlHours * 3600 * 1000;
  const expiresAtIso = new Date(Date.now() + maxAgeMs).toISOString();

  db.prepare(`INSERT INTO user_sessions (user_id, token_hash, expires_at) VALUES (?, ?, ?)`).run(
    userId,
    tokenHash,
    expiresAtIso
  );

  // Prune expired sessions opportunistically
  db.prepare(`DELETE FROM user_sessions WHERE expires_at < ?`).run(new Date().toISOString());

  return { token, expiresAtIso, maxAgeMs };
}

export function setSessionCookie(res: Response, token: string, maxAgeMs: number): void {
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    maxAge: maxAgeMs,
    path: '/',
  } as CookieOptions & { partitioned?: boolean });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    path: '/',
  } as CookieOptions & { partitioned?: boolean });
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

export function extractRequestToken(req: Request): { token: string | null; viaCookie: boolean } {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const raw = authHeader.slice(7).trim();
    if (raw) return { token: raw, viaCookie: false };
  }
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[SESSION_COOKIE_NAME]) {
    return { token: cookies[SESSION_COOKIE_NAME], viaCookie: true };
  }
  return { token: null, viaCookie: false };
}

export function authenticateRequest(db: Database.Database, req: Request): { user: AuthUser; tokenHash: string } | null {
  const { token, viaCookie } = extractRequestToken(req);
  if (!token) return null;

  // CSRF check for cookie-authenticated mutations
  if (viaCookie && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
    const origin = req.headers.origin;
    const host = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host;
    const xrw = req.headers['x-requested-with'];
    let originMatches = false;
    if (origin && host) {
      try {
        const parsed = new URL(origin);
        originMatches = parsed.host === host;
      } catch {
        originMatches = false;
      }
    }
    if (!originMatches && xrw !== 'EnergyMind') {
      return null;
    }
  }

  const tokenHash = hashToken(token);
  const nowIso = new Date().toISOString();
  const row = db
    .prepare(
      `SELECT u.*
       FROM user_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`
    )
    .get(tokenHash, nowIso) as DbUserRow | undefined;

  if (!row) return null;
  return { user: serializeUser(row), tokenHash };
}

export function revokeSession(db: Database.Database, tokenHash: string): void {
  db.prepare('DELETE FROM user_sessions WHERE token_hash = ?').run(tokenHash);
}

export function logActivity(
  db: Database.Database,
  opts: {
    userId: number;
    projectId?: number | null;
    buildingId?: number | null;
    category: ActivityLogEntry['category'];
    action: string;
    detail: string;
    status?: ActivityLogEntry['status'];
  }
): void {
  db.prepare(
    `INSERT INTO activity_logs (user_id, project_id, building_id, category, action, detail, status)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    opts.userId,
    opts.projectId ?? null,
    opts.buildingId ?? null,
    opts.category,
    opts.action.slice(0, 140),
    opts.detail.slice(0, 600),
    opts.status ?? 'completed'
  );
}

export function provisionStarterWorkspaceForUser(
  db: Database.Database,
  userId: number,
  userName: string
): { projectId: number; buildingId: number } {
  const existingProjects = db
    .prepare('SELECT id, active_building_id FROM projects WHERE user_id = ? ORDER BY id ASC LIMIT 1')
    .get(userId) as { id: number; active_building_id: number | null } | undefined;

  if (existingProjects) {
    return {
      projectId: existingProjects.id,
      buildingId: existingProjects.active_building_id ?? 0,
    };
  }

  const firstName = userName.trim().split(/\s+/)[0] || 'Research';
  const projRes = db
    .prepare(
      `INSERT INTO projects (user_id, name, building_type, description, status)
       VALUES (?, ?, 'office', ?, 'active')`
    )
    .run(
      userId,
      `${firstName}'s Energy Research Workspace`,
      'Starter workspace preloaded with an explicit Demo Office telemetry profile and 3D digital twin.'
    );
  const projectId = Number(projRes.lastInsertRowid);

  const defaults = getBuildingProfileDefaults('office');
  const bRes = db
    .prepare(
      `INSERT INTO buildings (
        user_id, project_id, name, building_type, area_sqm, operating_start_hour, operating_end_hour,
        base_load_kw, peak_load_kw, comfort_min_c, comfort_max_c, essential_load_floor_kw, location, notes
      ) VALUES (?, ?, ?, 'office', ?, ?, ?, ?, ?, 20.0, 24.5, ?, 'North Innovation Wing', ?)`
    )
    .run(
      userId,
      projectId,
      'Horizon Innovation Center',
      defaults.areaSqm,
      defaults.operatingStartHour,
      defaults.operatingEndHour,
      defaults.baseLoadKw,
      defaults.peakLoadKw,
      defaults.essentialFloorKw,
      'Demo commercial research building provisioned for private workspace isolation.'
    );
  const buildingId = Number(bRes.lastInsertRowid);

  db.prepare('UPDATE projects SET active_building_id = ? WHERE id = ?').run(buildingId, projectId);

  const building = db.prepare('SELECT * FROM buildings WHERE id = ?').get(buildingId) as Building;
  ensureBuildingZones(db, building);

  const settings = db.prepare('SELECT * FROM user_settings WHERE id = 1').get() as UserSettings;
  const rawReadings = generateSimulatedReadings({
    buildingType: 'office',
    operatingStartHour: defaults.operatingStartHour,
    operatingEndHour: defaults.operatingEndHour,
    baseLoadKw: defaults.baseLoadKw,
    peakLoadKw: defaults.peakLoadKw,
    days: 14,
    baseTempC: 19.8,
    tempAmplitudeC: 4.4,
    occupancyPeakPct: 86,
    scenario: 'normal',
    seed: 100 + (userId % 900),
    startDate: '2026-11-23T00:00:00.000Z',
  }).map((r) => ({ ...r, source_type: 'demo' as DataSourceType }));

  ingestAndRunAeroPipeline(db, {
    building,
    datasetName: 'Horizon Innovation Center — 14-Day Demo Telemetry',
    sourceType: 'demo',
    cadence: 'hourly',
    readings: rawReadings,
    qualityScore: 99.5,
    settings,
  });

  logActivity(db, {
    userId,
    projectId,
    buildingId,
    category: 'project',
    action: 'Initialized Research Workspace',
    detail: 'Created starter project and demo building telemetry for private AERO & 3D Digital Twin workflows.',
    status: 'completed',
  });

  return { projectId, buildingId };
}
