import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import {
  apiRequest,
  loginWithServer,
  setAuthToken,
} from '../src/lib/api.ts';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

describe('Login Diagnostic & Auth Flow Verification (Isolated)', () => {
  const originalLocalStorage = (globalThis as any).localStorage;
  let tempDir = '';
  let prevDbPath: string | undefined;
  let server: http.Server | null = null;
  let baseUrl = '';

  before(async () => {
    (globalThis as any).localStorage = createMemoryStorage();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mathaq-login-diag-'));
    const tempDbPath = path.join(tempDir, 'diag-test.db');
    prevDbPath = process.env.ALMATHAQ_DB_PATH;
    process.env.ALMATHAQ_DB_PATH = tempDbPath;

    const { initDatabase } = await import('../server/db.ts');
    const { apiRouter } = await import('../server/routes.ts');

    initDatabase();

    const app = express();
    app.set('trust proxy', 1);
    app.use(express.json());
    app.use('/api', apiRouter);

    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server!.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  after(async () => {
    setAuthToken(null);
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (prevDbPath === undefined) delete process.env.ALMATHAQ_DB_PATH;
    else process.env.ALMATHAQ_DB_PATH = prevDbPath;
    if (tempDir) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
    if (originalLocalStorage === undefined) {
      delete (globalThis as any).localStorage;
    } else {
      (globalThis as any).localStorage = originalLocalStorage;
    }
  });

  it('verifies hashPassword / verifyPassword scrypt hex format and timing-safe check', async () => {
    const { hashPassword, verifyPassword } = await import('../server/auth.ts');
    const samplePass = 'IsolatedDiag#2026';
    const { hash, salt } = hashPassword(samplePass);

    assert.equal(hash.length, 128);
    assert.equal(salt.length, 32);
    assert.match(hash, /^[0-9a-f]{128}$/);
    assert.match(salt, /^[0-9a-f]{32}$/);

    assert.equal(verifyPassword(samplePass, hash, salt), true);
    assert.equal(verifyPassword('WrongPass', hash, salt), false);
    assert.equal(verifyPassword(samplePass, '', salt), false);
  });

  it('verifies full bootstrap -> login -> /api/auth/me (Bearer & Cookie) -> logout -> 401 rejection', async () => {
    const adminPass = 'IsolatedAdmin#9876';
    const teamPass = 'IsolatedTeam#5432';

    const bootRes = await fetch(`${baseUrl}/api/auth/bootstrap`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ adminPassword: adminPass, teamPassword: teamPass }),
    });
    assert.equal(bootRes.status, 200);

    // Wrong password must return 401 with Arabic message
    const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'InvalidPassword' }),
    });
    assert.equal(badLogin.status, 401);
    const badBody = (await badLogin.json()) as { error: string };
    assert.equal(badBody.error, 'اسم المستخدم أو كلمة المرور غير صحيحة');

    // Valid login via real Express endpoint
    const okLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: adminPass }),
    });
    assert.equal(okLogin.status, 200);
    const setCookieHeader = okLogin.headers.get('set-cookie') || '';
    assert.ok(setCookieHeader.includes('almathaq_session='));
    assert.ok(setCookieHeader.includes('HttpOnly'));
    assert.ok(setCookieHeader.includes('SameSite=None'));
    const cookiePair = setCookieHeader.split(';')[0];

    const loginJson = (await okLogin.json()) as {
      token: string;
      user: { username: string; role: string };
    };
    assert.ok(loginJson.token && loginJson.token.length >= 32);
    assert.equal(loginJson.user.username, 'admin');
    assert.equal(loginJson.user.role, 'admin');

    // /api/auth/me via Bearer
    const meBearer = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${loginJson.token}` },
    });
    assert.equal(meBearer.status, 200);
    const meBearerJson = (await meBearer.json()) as { user: { username: string; role: string } };
    assert.equal(meBearerJson.user.username, 'admin');

    // /api/auth/me via Cookie
    const meCookie = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: cookiePair },
    });
    assert.equal(meCookie.status, 200);
    const meCookieJson = (await meCookie.json()) as { user: { username: string; role: string } };
    assert.equal(meCookieJson.user.role, 'admin');

    // Logout using Bearer
    const outRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${loginJson.token}` },
    });
    assert.equal(outRes.status, 200);

    // Revoked session must fail for both Bearer and Cookie
    const afterBearer = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${loginJson.token}` },
    });
    assert.equal(afterBearer.status, 401);

    const afterCookie = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: cookiePair },
    });
    assert.equal(afterCookie.status, 401);

    // Verify client loginWithServer + apiRequest against live Express router
    const liveFetch: typeof fetch = (input, init) => {
      const url = typeof input === 'string' && input.startsWith('/') ? `${baseUrl}${input}` : input;
      return fetch(url, init);
    };
    const clientLogin = await loginWithServer('admin', adminPass, {
      strictBackend: true,
      fetchImpl: liveFetch,
    });
    assert.equal(clientLogin.mode, 'server');
    const meClient = await apiRequest<{ user: { username: string; role: string } }>(
      '/api/auth/me',
      {},
      { strictBackend: true, fetchImpl: liveFetch }
    );
    assert.equal(meClient.user.username, 'admin');
    assert.equal(meClient.user.role, 'admin');
  });
});
