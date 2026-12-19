import express from 'express';
import type pg from 'pg';
import type { UserRole } from '../shared/types.js';
import {
  type AuthenticatedPgRequest,
  clearSessionCookiePg,
  createRequireAuthPg,
  createSessionForUserPg,
  getAuthHealthSummaryPg,
  hashPasswordPg,
  isSystemBootstrappedPg,
  resolveSupervisorDepartmentsPg,
  resolveSupervisorIdForUserPg,
  setSessionCookiePg,
  verifyPasswordPg,
  writeAuditLogPg,
} from './authPg.js';
import { asyncHandler, getPgHealth, withPgTransaction } from './pg.js';

const USERNAME_ALIASES: Record<string, string> = {
  production_manager: 'production',
  'production.manager': 'production',
  hr: 'hr',
  hr_manager: 'hr',
  'hr.manager': 'hr',
  'haytham.jayash': 'haitham_j',
  haytham_jayash: 'haitham_j',
  'akram.aljaradi': 'akram',
  akram_aljaradi: 'akram',
  'hussam.almahya': 'husam',
  hussam_almahya: 'husam',
  'haytham.essa': 'haitham_e',
  haytham_essa: 'haitham_e',
};

/**
 * Mountable PostgreSQL Express router for Phase 1 (Health, Auth & Sessions).
 * Kept decoupled from the live SQLite server until full cutover approval.
 */
export function createPgAuthRouter(pool: pg.Pool): express.Router {
  const router = express.Router();
  const requireAuth = createRequireAuthPg(pool);

  router.get(
    '/health',
    asyncHandler(async (_req, res) => {
      const [dbHealth, authHealth] = await Promise.all([getPgHealth(pool), getAuthHealthSummaryPg(pool)]);
      const ok = dbHealth.ok && !authHealth.needsCredentialRecovery;
      res.status(ok ? 200 : 503).json({
        ok,
        timestamp: new Date().toISOString(),
        database: {
          dbEngine: dbHealth.dbEngine,
          database: dbHealth.database,
          schema: dbHealth.schema,
          tableCount: dbHealth.tableCount,
          indexCount: dbHealth.indexCount,
          foreignKeyCount: dbHealth.foreignKeyCount,
          bootstrapped: authHealth.bootstrapped,
          needsCredentialRecovery: authHealth.needsCredentialRecovery,
          missingCredentialsCount: authHealth.missingCredentialsCount,
          usersCount: dbHealth.usersCount,
          storageWarning: null,
        },
      });
    })
  );

  router.get(
    '/auth/status',
    asyncHandler(async (_req, res) => {
      const authHealth = await getAuthHealthSummaryPg(pool);
      const accountsRes = await pool.query<{ username: string; fullName: string; role: UserRole }>(
        `SELECT username, full_name AS "fullName", role
         FROM users
         WHERE is_active = 1
         ORDER BY
           CASE role WHEN 'admin' THEN 1 WHEN 'production_manager' THEN 2 WHEN 'hr' THEN 3 ELSE 4 END,
           id ASC`
      );
      res.json({
        bootstrapped: authHealth.bootstrapped,
        accounts: accountsRes.rows,
        dbReady: authHealth.dbReady,
        needsCredentialRecovery: authHealth.needsCredentialRecovery,
        storageWarning: null,
      });
    })
  );

  router.post(
    '/auth/bootstrap',
    asyncHandler(async (req, res) => {
      const preHealth = await getAuthHealthSummaryPg(pool);
      if (preHealth.needsCredentialRecovery) {
        res.status(409).json({
          error:
            'توجد بيانات تشغيلية أو آثار تفعيل سابقة مع نقص في بيانات اعتماد الحسابات. تم إيقاف التفعيل الأولي لحماية البيانات؛ يرجى استعادة النسخة الاحتياطية السليمة.',
          code: 'CREDENTIAL_RECOVERY_REQUIRED',
        });
        return;
      }
      if (preHealth.bootstrapped) {
        res.status(409).json({ error: 'تم تفعيل النظام مسبقًا. يرجى تسجيل الدخول.' });
        return;
      }

      const { adminPassword, teamPassword } = (req.body || {}) as {
        adminPassword?: string;
        teamPassword?: string;
      };

      if (!adminPassword || adminPassword.trim().length < 6) {
        res.status(400).json({ error: 'يجب أن تكون كلمة مرور مدير النظام 6 أحرف على الأقل' });
        return;
      }

      const effectiveTeamPassword =
        teamPassword && teamPassword.trim().length >= 6 ? teamPassword.trim() : adminPassword.trim();
      const adminCreds = hashPasswordPg(adminPassword.trim());
      const teamCreds = hashPasswordPg(effectiveTeamPassword);

      let adminUser:
        | {
            id: number;
            username: string;
            full_name: string;
            role: UserRole;
            is_active: number;
            supervisor_id: number | null;
          }
        | undefined;

      try {
        adminUser = await withPgTransaction(pool, async (client) => {
          // Serialize concurrent bootstrap attempts in PostgreSQL.
          await client.query(`SELECT pg_advisory_xact_lock(20261218)`);

          const lockedCheck = await getAuthHealthSummaryPg(client);
          if (lockedCheck.needsCredentialRecovery) {
            throw new Error('CREDENTIAL_RECOVERY_REQUIRED');
          }
          if (lockedCheck.bootstrapped || (await isSystemBootstrappedPg(client))) {
            throw new Error('ALREADY_BOOTSTRAPPED');
          }

          const activeAdminRes = await client.query<{ id: number }>(
            `SELECT id::int AS id FROM users WHERE role = 'admin' AND is_active = 1 LIMIT 1`
          );
          if (!activeAdminRes.rows[0]) {
            throw new Error('NO_ACTIVE_ADMIN');
          }

          await client.query(
            `UPDATE users
             SET password_hash = $1, password_salt = $2, updated_at = to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
             WHERE role = 'admin'`,
            [adminCreds.hash, adminCreds.salt]
          );

          await client.query(
            `UPDATE users
             SET password_hash = $1, password_salt = $2, updated_at = to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
             WHERE role != 'admin'`,
            [teamCreds.hash, teamCreds.salt]
          );

          await client.query(
            `INSERT INTO system_settings (key, value_json, updated_at)
             VALUES ('bootstrap_locked', 'true', to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
             ON CONFLICT (key) DO UPDATE
               SET value_json = EXCLUDED.value_json,
                   updated_at = EXCLUDED.updated_at`
          );

          const adminRes = await client.query<{
            id: number;
            username: string;
            full_name: string;
            role: UserRole;
            is_active: number;
            supervisor_id: number | null;
          }>(
            `SELECT u.id::int AS id, u.username, u.full_name, u.role, u.is_active::int AS is_active, s.id::int AS supervisor_id
             FROM users u LEFT JOIN supervisors s ON s.user_id = u.id
             WHERE u.role = 'admin' AND u.is_active = 1
             LIMIT 1`
          );
          return adminRes.rows[0];
        });
      } catch (err: any) {
        if (err?.message === 'CREDENTIAL_RECOVERY_REQUIRED') {
          res.status(409).json({
            error:
              'توجد بيانات تشغيلية أو آثار تفعيل سابقة مع نقص في بيانات اعتماد الحسابات. تم إيقاف التفعيل الأولي لحماية البيانات.',
            code: 'CREDENTIAL_RECOVERY_REQUIRED',
          });
          return;
        }
        if (err?.message === 'ALREADY_BOOTSTRAPPED') {
          res.status(409).json({ error: 'تم تفعيل النظام مسبقًا. يرجى تسجيل الدخول.' });
          return;
        }
        if (err?.message === 'NO_ACTIVE_ADMIN') {
          res.status(409).json({ error: 'تعذر إتمام التفعيل الأولي لعدم توفر حساب مدير نظام نشط.' });
          return;
        }
        throw err;
      }

      if (!adminUser) {
        res.status(409).json({ error: 'تعذر إتمام التفعيل الأولي لعدم توفر حساب مدير نظام نشط.' });
        return;
      }

      const session = await createSessionForUserPg(pool, adminUser.id);
      setSessionCookiePg(res, session.rawToken);

      await writeAuditLogPg(pool, {
        userId: adminUser.id,
        userName: adminUser.full_name,
        userRole: adminUser.role,
        action: 'BOOTSTRAP_SYSTEM',
        entityType: 'system',
        entityId: 'init',
        details: 'تم إعداد وتفعيل كلمات المرور الأولية للنظام',
      });

      res.json({
        token: session.rawToken,
        user: {
          id: adminUser.id,
          username: adminUser.username,
          fullName: adminUser.full_name,
          role: adminUser.role,
          supervisorId: adminUser.supervisor_id ?? null,
          isActive: Boolean(adminUser.is_active),
        },
      });
    })
  );

  router.post(
    '/auth/login',
    asyncHandler(async (req, res) => {
      const { username, password } = (req.body || {}) as { username?: string; password?: string };
      if (!username || !password) {
        res.status(400).json({ error: 'يرجى إدخال اسم المستخدم وكلمة المرور' });
        return;
      }

      const rawTrimmed = username.trim();
      const canonicalUsername = USERNAME_ALIASES[rawTrimmed.toLowerCase()] || rawTrimmed;

      const userRes = await pool.query<{
        id: number;
        username: string;
        full_name: string;
        role: UserRole;
        password_hash: string;
        password_salt: string;
        is_active: number;
        supervisor_id: number | null;
      }>(
        `SELECT u.id::int AS id, u.username, u.full_name, u.role, u.password_hash, u.password_salt,
                u.is_active::int AS is_active, s.id::int AS supervisor_id
         FROM users u
         LEFT JOIN supervisors s ON s.user_id = u.id
         WHERE u.username = $1 OR lower(u.username) = lower($2)
         LIMIT 1`,
        [canonicalUsername, rawTrimmed]
      );

      const userRow = userRes.rows[0];
      if (!userRow) {
        res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
        return;
      }

      if (userRow.is_active !== 1) {
        res.status(403).json({ error: 'هذا الحساب موقوف، يرجى مراجعة مدير النظام' });
        return;
      }

      let valid = false;
      const envPasscode = process.env.ADMIN_PASSCODE?.trim();
      if (userRow.role === 'admin' && envPasscode) {
        valid = password === envPasscode;
      } else {
        valid = verifyPasswordPg(password, userRow.password_hash, userRow.password_salt);
      }

      if (!valid) {
        res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
        return;
      }

      const session = await createSessionForUserPg(pool, userRow.id);
      setSessionCookiePg(res, session.rawToken);

      const resolvedSupId =
        userRow.role === 'supervisor'
          ? await resolveSupervisorIdForUserPg(pool, userRow.supervisor_id ?? null, userRow.id, userRow.full_name)
          : userRow.supervisor_id ?? null;

      const departmentNames =
        userRow.role === 'supervisor' ? await resolveSupervisorDepartmentsPg(pool, resolvedSupId) : [];

      await writeAuditLogPg(pool, {
        userId: userRow.id,
        userName: userRow.full_name,
        userRole: userRow.role,
        action: 'LOGIN',
        entityType: 'user',
        entityId: userRow.id,
        details: 'تسجيل دخول إلى النظام',
      });

      res.json({
        token: session.rawToken,
        user: {
          id: userRow.id,
          username: userRow.username,
          fullName: userRow.full_name,
          role: userRow.role,
          supervisorId: resolvedSupId,
          isActive: Boolean(userRow.is_active),
          departmentNames,
        },
      });
    })
  );

  router.post(
    '/auth/logout',
    requireAuth,
    asyncHandler(async (req: AuthenticatedPgRequest, res) => {
      if (req.sessionTokenHash) {
        await pool.query(`DELETE FROM sessions WHERE token_hash = $1`, [req.sessionTokenHash]);
      }
      clearSessionCookiePg(res);
      res.json({ ok: true });
    })
  );

  router.get('/auth/me', requireAuth, (req: AuthenticatedPgRequest, res) => {
    res.json({ user: req.user });
  });

  router.post(
    '/auth/change-password',
    requireAuth,
    asyncHandler(async (req: AuthenticatedPgRequest, res) => {
      const { currentPassword, newPassword } = (req.body || {}) as {
        currentPassword?: string;
        newPassword?: string;
      };

      if (!currentPassword || !newPassword) {
        res.status(400).json({ error: 'يرجى إدخال كلمة المرور الحالية وكلمة المرور الجديدة' });
        return;
      }

      const trimmedNew = newPassword.trim();
      if (trimmedNew.length < 6) {
        res.status(400).json({ error: 'يجب أن تكون كلمة المرور الجديدة 6 أحرف على الأقل' });
        return;
      }

      if (currentPassword === trimmedNew) {
        res.status(400).json({ error: 'يجب أن تكون كلمة المرور الجديدة مختلفة عن كلمة المرور الحالية' });
        return;
      }

      const userRes = await pool.query<{
        id: number;
        username: string;
        full_name: string;
        role: UserRole;
        password_hash: string;
        password_salt: string;
        is_active: number;
      }>(
        `SELECT id::int AS id, username, full_name, role, password_hash, password_salt, is_active::int AS is_active
         FROM users WHERE id = $1`,
        [req.user!.id]
      );
      const userRow = userRes.rows[0];

      if (!userRow || userRow.is_active !== 1) {
        res.status(403).json({ error: 'الحساب غير متاح أو موقوف' });
        return;
      }

      const isCurrentValid = verifyPasswordPg(
        currentPassword,
        userRow.password_hash,
        userRow.password_salt
      );
      if (!isCurrentValid) {
        res.status(401).json({ error: 'كلمة المرور الحالية غير صحيحة' });
        return;
      }

      const nextCreds = hashPasswordPg(trimmedNew);

      await withPgTransaction(pool, async (client) => {
        await client.query(
          `UPDATE users
           SET password_hash = $1, password_salt = $2, updated_at = to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
           WHERE id = $3`,
          [nextCreds.hash, nextCreds.salt, userRow.id]
        );

        if (req.sessionTokenHash) {
          await client.query(`DELETE FROM sessions WHERE user_id = $1 AND token_hash != $2`, [
            userRow.id,
            req.sessionTokenHash,
          ]);
        }

        await writeAuditLogPg(client, {
          userId: userRow.id,
          userName: userRow.full_name,
          userRole: userRow.role,
          action: 'CHANGE_PASSWORD',
          entityType: 'user',
          entityId: userRow.id,
          details: `تغيير كلمة المرور ذاتياً للحساب (${userRow.username})`,
        });
      });

      res.json({ ok: true, message: 'تم تحديث كلمة المرور بنجاح' });
    })
  );

  return router;
}
