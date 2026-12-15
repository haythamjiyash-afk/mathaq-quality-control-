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

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const out: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = decodeURIComponent(part.slice(0, idx).trim());
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    out[key] = val;
  }
  return out;
}

export function isSystemBootstrapped(): boolean {
  if (process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0) {
    return true;
  }
  const admin = db
    .prepare(`SELECT password_hash FROM users WHERE role = 'admin' AND password_hash != '' LIMIT 1`)
    .get() as { password_hash: string } | undefined;
  return Boolean(admin && admin.password_hash);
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

  if (usedCookie && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const xRequestedWith = req.headers['x-requested-with'];
    const origin = req.headers.origin;
    const host = (req.headers['x-forwarded-host'] || req.headers.host || '') as string;
    const originMatchesHost = origin && host ? origin.includes(host.split(':')[0]) : false;
    if (xRequestedWith !== 'AlmathaqOpsApp' && !originMatchesHost) {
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
