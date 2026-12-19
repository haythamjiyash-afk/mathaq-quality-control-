import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import type { AuthUser, UserRole } from '../shared/types.js';
import { db } from './db.js';

export const SESSION_COOKIE_NAME = 'almathaq_session';

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
  sessionTokenHash?: string;
}

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash: derived, salt };
}

export function verifyPassword(password: string, storedHash: string, storedSalt: string): boolean {
  if (!storedHash || !storedSalt) return false;
  const derived = crypto.scryptSync(password, storedSalt, 64);
  const storedBuf = Buffer.from(storedHash, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function hashSessionToken(rawToken: string): string {
  const secret = process.env.SESSION_SECRET || '';
  return crypto.createHash('sha256').update(`${rawToken}:${secret}`).digest('hex');
}

export function createSessionForUser(userId: number): { rawToken: string; tokenHash: string; expiresAt: string } {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(rawToken);
  const expiresAtDate = new Date(Date.now() + 1000 * 60 * 60 * 24 * 7); // 7 days
  const expiresAt = expiresAtDate.toISOString();

  db.prepare(`DELETE FROM sessions WHERE expires_at < datetime('now')`).run();
  db.prepare(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)`).run(
    tokenHash,
    userId,
    expiresAt
  );

  return { rawToken, tokenHash, expiresAt };
}

export function setSessionCookie(res: Response, rawToken: string): void {
  res.cookie(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    maxAge: 1000 * 60 * 60 * 24 * 7,
    path: '/',
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    path: '/',
  });
}

const APP_CSRF_HEADER_VALUE = 'AlmathaqOpsApp';
const SAFE_HTTP_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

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
  // IPv6 literal with optional port or hostname/IPv4 with optional port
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

export function buildTrustedOrigins(req: Request): ParsedOriginParts[] {
  const byOrigin = new Map<string, ParsedOriginParts>();

  const addOrigin = (candidate: string | undefined) => {
    if (!candidate) return;
    const parsed = parseStrictOrigin(candidate);
    if (parsed) {
      byOrigin.set(parsed.origin, parsed);
    }
  };

  const envAppUrl = process.env.APP_URL?.trim();
  if (envAppUrl && envAppUrl !== 'MY_APP_URL') {
    addOrigin(envAppUrl.replace(/\/+$/, ''));
  }

  const trustProxy = Boolean(req.app?.get?.('trust proxy'));
  const forwardedProto = trustProxy ? firstHeaderValue(req.headers['x-forwarded-proto']).toLowerCase() : '';
  const reqProto = (forwardedProto === 'http' || forwardedProto === 'https'
    ? forwardedProto
    : (req.protocol || 'http').toLowerCase());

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

export function verifyCookieCsrf(req: Request): boolean {
  const trusted = buildTrustedOrigins(req);
  if (trusted.length === 0) {
    return false;
  }

  const rawOrigin = req.headers.origin;
  if (rawOrigin !== undefined) {
    if (Array.isArray(rawOrigin)) return false;
    const parsedOrigin = parseStrictOrigin(rawOrigin);
    if (!parsedOrigin) return false;
    return trusted.some((t) => originsEqual(parsedOrigin, t));
  }

  // Origin header is missing: verify Referer strictly if present; otherwise require custom X-Requested-With header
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

export function isSystemBootstrapped(): boolean {
  if (process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0) {
    return true;
  }

  const bootstrapLocked = db
    .prepare(`SELECT value_json FROM system_settings WHERE key = 'bootstrap_locked' LIMIT 1`)
    .get() as { value_json?: string } | undefined;
  if (bootstrapLocked?.value_json === 'true') {
    return true;
  }

  const adminWithCreds = db
    .prepare(
      `SELECT 1 AS ok FROM users WHERE role = 'admin' AND password_hash != '' AND password_salt != '' LIMIT 1`
    )
    .get() as { ok: number } | undefined;
  if (adminWithCreds?.ok === 1) {
    return true;
  }

  const anyInitializedUser = db
    .prepare(`SELECT 1 AS ok FROM users WHERE password_hash != '' LIMIT 1`)
    .get() as { ok: number } | undefined;
  if (anyInitializedUser?.ok === 1) {
    return true;
  }

  const auditEvidence = db
    .prepare(
      `SELECT 1 AS ok FROM audit_logs WHERE action IN ('BOOTSTRAP_SYSTEM', 'RESTORE_BACKUP', 'LOGIN') LIMIT 1`
    )
    .get() as { ok: number } | undefined;
  if (auditEvidence?.ok === 1) {
    return true;
  }

  // Never allow re-bootstrap if real business records already exist in the database.
  const businessTables = ['employees', 'employee_evaluations', 'employee_attendance', 'reports'];
  for (const table of businessTables) {
    try {
      const row = db.prepare(`SELECT 1 AS ok FROM ${table} LIMIT 1`).get() as { ok: number } | undefined;
      if (row?.ok === 1) {
        return true;
      }
    } catch {
      // Table may not exist yet in older test fixtures
    }
  }

  return false;
}

export function revokeAllSessions(): void {
  db.prepare(`DELETE FROM sessions`).run();
}

export function revokeSessionsForUser(userId: number): void {
  db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(userId);
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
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
    if (!verifyCookieCsrf(req)) {
      res.status(403).json({ error: 'تحقق الأمان مرفوض للطلب' });
      return;
    }
  }

  const tokenHash = hashSessionToken(rawToken);
  const row = db
    .prepare(
      `SELECT u.id, u.username, u.full_name, u.role, u.is_active, s.id as supervisor_id, sess.expires_at
       FROM sessions sess
       JOIN users u ON u.id = sess.user_id
       LEFT JOIN supervisors s ON s.user_id = u.id
       WHERE sess.token_hash = ?`
    )
    .get(tokenHash) as
    | {
        id: number;
        username: string;
        full_name: string;
        role: UserRole;
        is_active: number;
        supervisor_id: number | null;
        expires_at: string;
      }
    | undefined;

  if (!row) {
    res.status(401).json({ error: 'انتهت جلسة الدخول، يرجى إعادة تسجيل الدخول' });
    return;
  }

  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash);
    res.status(401).json({ error: 'انتهت صلاحية الجلسة، يرجى تسجيل الدخول مجددًا' });
    return;
  }

  if (!row.is_active) {
    res.status(403).json({ error: 'هذا الحساب موقوف حاليًا، تواصل مع مدير النظام' });
    return;
  }

  let resolvedSupervisorId = row.supervisor_id ?? null;
  if (row.role === 'supervisor' && !resolvedSupervisorId) {
    const fallbackSup = db
      .prepare(
        `SELECT id FROM supervisors WHERE user_id = ? OR trim(display_name) = trim(?) LIMIT 1`
      )
      .get(row.id, row.full_name) as { id: number } | undefined;
    resolvedSupervisorId = fallbackSup?.id ?? null;
  }

  let departmentNames: string[] = [];
  if (row.role === 'supervisor' && resolvedSupervisorId) {
    const deptRows = db
      .prepare(
        `SELECT d.name FROM department_supervisors ds
         JOIN departments d ON d.id = ds.department_id
         WHERE ds.supervisor_id = ? AND d.is_active = 1
         ORDER BY d.id ASC`
      )
      .all(resolvedSupervisorId) as Array<{ name: string }>;
    departmentNames = deptRows.map((d) => d.name);
  }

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
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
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
