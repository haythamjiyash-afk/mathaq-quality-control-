import crypto from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type pg from 'pg';
import type { AuthUser, UserRole } from '../shared/types.js';
import { asyncHandler, withPgTransaction } from './pg.js';

export const SESSION_COOKIE_NAME = 'almathaq_session';
const APP_CSRF_HEADER_VALUE = 'AlmathaqOpsApp';
const SAFE_HTTP_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const SESSION_DURATION_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

export interface AuthenticatedPgRequest extends Request {
  user?: AuthUser;
  sessionTokenHash?: string;
}

export function hashPasswordPg(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash: derived, salt };
}

export function verifyPasswordPg(password: string, storedHash: string, storedSalt: string): boolean {
  if (!storedHash || !storedSalt) return false;
  const derived = crypto.scryptSync(password, storedSalt, 64);
  const storedBuf = Buffer.from(storedHash, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function hashSessionTokenPg(rawToken: string): string {
  const secret = process.env.SESSION_SECRET || '';
  return crypto.createHash('sha256').update(`${rawToken}:${secret}`).digest('hex');
}

export function setSessionCookiePg(res: Response, rawToken: string): void {
  res.cookie(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    maxAge: SESSION_DURATION_MS,
    path: '/',
  });
}

export function clearSessionCookiePg(res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    path: '/',
  });
}

interface ParsedOriginParts {
  origin: string;
  protocol: 'http:' | 'https:';
  hostname: string;
  port: string;
}

function effectivePort(url: URL): string {
  if (url.port) return url.port;
  return url.protocol === 'https:' ? '443' : '80';
}

function parseStrictOrigin(rawOrigin: string, allowPathFromReferer = false): ParsedOriginParts | null {
  if (typeof rawOrigin !== 'string') return null;
  const trimmed = rawOrigin.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null') return null;
  if (!allowPathFromReferer && trimmed.endsWith('/')) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username !== '' || parsed.password !== '') return null;
  if (!allowPathFromReferer && (parsed.pathname !== '/' || parsed.search !== '' || parsed.hash !== '')) {
    return null;
  }

  return {
    origin: parsed.origin,
    protocol: parsed.protocol,
    hostname: parsed.hostname.toLowerCase(),
    port: effectivePort(parsed),
  };
}

function isValidHostHeader(host: string): boolean {
  if (!host || host.length > 255) return false;
  if (/[\s/@?#\\]/.test(host)) return false;
  const match = host.match(/^(\[[0-9a-f:]+\]|[a-z0-9.-]+)(?::(\d{1,5}))?$/i);
  if (!match) return false;
  if (match[2]) {
    const portNum = Number(match[2]);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) return false;
  }
  return true;
}

function firstHeaderValue(header: string | string[] | undefined): string {
  const raw = Array.isArray(header) ? header[0] : header;
  if (!raw) return '';
  return raw.split(',')[0].trim();
}

function buildTrustedOrigins(req: Request): ParsedOriginParts[] {
  const byOrigin = new Map<string, ParsedOriginParts>();
  const addOrigin = (candidate: string | undefined) => {
    if (!candidate) return;
    const parsed = parseStrictOrigin(candidate);
    if (parsed) byOrigin.set(parsed.origin, parsed);
  };

  const envAppUrl = process.env.APP_URL?.trim();
  if (envAppUrl && envAppUrl !== 'MY_APP_URL') {
    addOrigin(envAppUrl.replace(/\/+$/, ''));
  }

  const trustProxy = Boolean(req.app?.get?.('trust proxy'));
  const forwardedProto = trustProxy ? firstHeaderValue(req.headers['x-forwarded-proto']).toLowerCase() : '';
  const reqProto =
    forwardedProto === 'http' || forwardedProto === 'https'
      ? forwardedProto
      : (req.protocol || 'http').toLowerCase();

  if (reqProto === 'http' || reqProto === 'https') {
    const forwardedHost = trustProxy ? firstHeaderValue(req.headers['x-forwarded-host']) : '';
    const rawHost = Array.isArray(req.headers.host) ? req.headers.host[0] : req.headers.host;
    const directHost = (rawHost || '').trim();
    if (forwardedHost && isValidHostHeader(forwardedHost)) {
      addOrigin(`${reqProto}://${forwardedHost}`);
    }
    if (directHost && isValidHostHeader(directHost)) {
      addOrigin(`${reqProto}://${directHost}`);
    }
  }

  return Array.from(byOrigin.values());
}

function originsEqual(a: ParsedOriginParts, b: ParsedOriginParts): boolean {
  return a.protocol === b.protocol && a.hostname === b.hostname && a.port === b.port;
}

export function verifyCookieCsrfPg(req: Request): boolean {
  const trusted = buildTrustedOrigins(req);
  if (trusted.length === 0) return false;

  const rawOrigin = req.headers.origin;
  if (rawOrigin !== undefined) {
    if (Array.isArray(rawOrigin)) return false;
    const parsedOrigin = parseStrictOrigin(rawOrigin);
    if (!parsedOrigin) return false;
    return trusted.some((t) => originsEqual(parsedOrigin, t));
  }

  const rawReferer = req.headers.referer;
  if (rawReferer !== undefined) {
    if (Array.isArray(rawReferer)) return false;
    const parsedReferer = parseStrictOrigin(rawReferer, true);
    if (!parsedReferer) return false;
    return trusted.some((t) => originsEqual(parsedReferer, t));
  }

  const xRequestedWith = Array.isArray(req.headers['x-requested-with'])
    ? req.headers['x-requested-with'][0]
    : req.headers['x-requested-with'];
  return xRequestedWith === APP_CSRF_HEADER_VALUE;
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const out: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    try {
      const key = decodeURIComponent(part.slice(0, idx).trim());
      const val = decodeURIComponent(part.slice(idx + 1).trim());
      out[key] = val;
    } catch {
      // Ignore malformed percent-encoded cookies
    }
  }
  return out;
}

type PgQueryable = pg.Pool | pg.PoolClient;

export async function writeAuditLogPg(
  db: PgQueryable,
  params: {
    userId: number | null;
    userName: string;
    userRole: string;
    action: string;
    entityType: string;
    entityId: string | number;
    details: string;
  }
): Promise<void> {
  await db.query(
    `INSERT INTO audit_logs (user_id, user_name, user_role, action, entity_type, entity_id, details)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      params.userId,
      params.userName,
      params.userRole,
      params.action,
      params.entityType,
      String(params.entityId),
      params.details,
    ]
  );
}

export async function createSessionForUserPg(
  pool: pg.Pool,
  userId: number
): Promise<{ rawToken: string; tokenHash: string; expiresAt: string }> {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashSessionTokenPg(rawToken);
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS).toISOString();

  await withPgTransaction(pool, async (client) => {
    // Compare as TIMESTAMPTZ in PostgreSQL so ISO UTC strings expire accurately.
    await client.query(`DELETE FROM sessions WHERE expires_at::timestamptz < $1::timestamptz`, [nowIso]);
    await client.query(
      `INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)`,
      [tokenHash, userId, expiresAt]
    );
  });

  return { rawToken, tokenHash, expiresAt };
}

export async function revokeAllSessionsPg(db: PgQueryable): Promise<void> {
  await db.query(`DELETE FROM sessions`);
}

export async function revokeSessionsForUserPg(db: PgQueryable, userId: number): Promise<void> {
  await db.query(`DELETE FROM sessions WHERE user_id = $1`, [userId]);
}

export async function resolveSupervisorIdForUserPg(
  db: PgQueryable,
  existingSupervisorId: number | null,
  userId: number,
  fullName: string
): Promise<number | null> {
  if (existingSupervisorId !== null) return Number(existingSupervisorId);
  const res = await db.query<{ id: number }>(
    `SELECT id::int AS id FROM supervisors WHERE user_id = $1 OR trim(display_name) = trim($2) LIMIT 1`,
    [userId, fullName]
  );
  return res.rows[0]?.id ?? null;
}

export async function resolveSupervisorDepartmentsPg(
  db: PgQueryable,
  supervisorId: number | null
): Promise<string[]> {
  if (!supervisorId) return [];
  const res = await db.query<{ name: string }>(
    `SELECT d.name
     FROM department_supervisors ds
     JOIN departments d ON d.id = ds.department_id
     WHERE ds.supervisor_id = $1 AND d.is_active = 1
     ORDER BY d.id ASC`,
    [supervisorId]
  );
  return res.rows.map((r) => r.name);
}

export async function getAuthHealthSummaryPg(db: PgQueryable): Promise<{
  bootstrapped: boolean;
  needsCredentialRecovery: boolean;
  missingCredentialsCount: number;
  usersCount: number;
  dbReady: boolean;
}> {
  const usersRes = await db.query<{ total: number; missing: number; admin_missing: number }>(
    `SELECT
       COUNT(*)::int AS total,
       COUNT(*) FILTER (WHERE password_hash = '' OR password_salt = '')::int AS missing,
       COUNT(*) FILTER (WHERE role = 'admin' AND (password_hash = '' OR password_salt = ''))::int AS admin_missing
     FROM users`
  );
  const total = usersRes.rows[0]?.total ?? 0;
  const missing = usersRes.rows[0]?.missing ?? 0;
  const adminMissing = (usersRes.rows[0]?.admin_missing ?? 0) > 0;

  const lockRes = await db.query<{ value_json: string }>(
    `SELECT value_json FROM system_settings WHERE key = 'bootstrap_locked' LIMIT 1`
  );
  const bootstrapLocked = lockRes.rows[0]?.value_json === 'true';

  const auditRes = await db.query<{ ok: number }>(
    `SELECT 1 AS ok FROM audit_logs WHERE action IN ('BOOTSTRAP_SYSTEM', 'RESTORE_BACKUP', 'LOGIN') LIMIT 1`
  );
  const hasBootstrapAudit = auditRes.rows.length > 0;

  const bizRes = await db.query<{ total: number }>(
    `SELECT (
       (SELECT COUNT(*)::int FROM employees) +
       (SELECT COUNT(*)::int FROM employee_evaluations) +
       (SELECT COUNT(*)::int FROM employee_attendance) +
       (SELECT COUNT(*)::int FROM reports)
     )::int AS total`
  );
  const hasBusinessData = (bizRes.rows[0]?.total ?? 0) > 0;
  const anyUserWithCreds = total > missing;
  const envPasscodeSet = Boolean(process.env.ADMIN_PASSCODE?.trim());

  const bootstrapped =
    envPasscodeSet || bootstrapLocked || anyUserWithCreds || hasBootstrapAudit || hasBusinessData;

  const needsCredentialRecovery =
    missing > 0 &&
    !envPasscodeSet &&
    (hasBusinessData || hasBootstrapAudit || bootstrapLocked || (adminMissing && anyUserWithCreds));

  return {
    bootstrapped,
    needsCredentialRecovery,
    missingCredentialsCount: missing,
    usersCount: total,
    dbReady: true,
  };
}

export async function isSystemBootstrappedPg(db: PgQueryable): Promise<boolean> {
  const summary = await getAuthHealthSummaryPg(db);
  return summary.bootstrapped;
}

export function createRequireAuthPg(pool: pg.Pool): RequestHandler {
  return asyncHandler(async (req: AuthenticatedPgRequest, res: Response, next: NextFunction) => {
    let rawToken: string | undefined;
    let usedCookie = false;

    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      rawToken = authHeader.slice(7).trim();
    } else {
      const cookies = parseCookies(req.headers.cookie);
      if (cookies[SESSION_COOKIE_NAME]) {
        rawToken = cookies[SESSION_COOKIE_NAME];
        usedCookie = true;
      }
    }

    if (!rawToken) {
      res.status(401).json({ error: 'يرجى تسجيل الدخول للوصول إلى النظام' });
      return;
    }

    const method = (req.method || 'GET').toUpperCase();
    if (usedCookie && !SAFE_HTTP_METHODS.has(method)) {
      if (!verifyCookieCsrfPg(req)) {
        res.status(403).json({ error: 'تحقق الأمان مرفوض للطلب' });
        return;
      }
    }

    const tokenHash = hashSessionTokenPg(rawToken);
    const result = await pool.query<{
      id: number;
      username: string;
      full_name: string;
      role: UserRole;
      is_active: number;
      supervisor_id: number | null;
      expires_at: string;
    }>(
      `SELECT u.id::int AS id, u.username, u.full_name, u.role, u.is_active::int AS is_active,
              s.id::int AS supervisor_id, sess.expires_at
       FROM sessions sess
       JOIN users u ON u.id = sess.user_id
       LEFT JOIN supervisors s ON s.user_id = u.id
       WHERE sess.token_hash = $1`,
      [tokenHash]
    );

    const row = result.rows[0];
    if (!row) {
      res.status(401).json({ error: 'انتهت جلسة الدخول، يرجى إعادة تسجيل الدخول' });
      return;
    }

    if (new Date(row.expires_at).getTime() < Date.now()) {
      await pool.query(`DELETE FROM sessions WHERE token_hash = $1`, [tokenHash]);
      res.status(401).json({ error: 'انتهت صلاحية الجلسة، يرجى تسجيل الدخول مجددًا' });
      return;
    }

    if (row.is_active !== 1) {
      res.status(403).json({ error: 'هذا الحساب موقوف حاليًا، تواصل مع مدير النظام' });
      return;
    }

    const resolvedSupervisorId =
      row.role === 'supervisor'
        ? await resolveSupervisorIdForUserPg(pool, row.supervisor_id ?? null, row.id, row.full_name)
        : row.supervisor_id ?? null;

    const departmentNames =
      row.role === 'supervisor' ? await resolveSupervisorDepartmentsPg(pool, resolvedSupervisorId) : [];

    req.user = {
      id: row.id,
      username: row.username,
      fullName: row.full_name,
      role: row.role,
      supervisorId: resolvedSupervisorId,
      isActive: Boolean(row.is_active),
      departmentNames,
    };
    req.sessionTokenHash = tokenHash;
    next();
  });
}

export function requireRolePg(...roles: UserRole[]): RequestHandler {
  return (req: AuthenticatedPgRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'غير مصرح' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ error: 'ليس لديك صلاحية لتنفيذ هذا الإجراء' });
      return;
    }
    next();
  };
}
