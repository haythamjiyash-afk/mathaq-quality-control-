import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import {
  apiRequest,
  bootstrapWithServer,
  fetchAuthStatus,
  getAuthToken,
  loginWithServer,
  SERVER_UNREACHABLE_AUTH_MESSAGE,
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

function makeResponse(body: string, status: number, contentType: string): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': contentType },
  });
}

describe('Production Strict Backend Authentication', () => {
  const originalLocalStorage = (globalThis as any).localStorage;

  before(() => {
    (globalThis as any).localStorage = createMemoryStorage();
  });

  after(() => {
    setAuthToken(null);
    if (originalLocalStorage === undefined) {
      delete (globalThis as any).localStorage;
    } else {
      (globalThis as any).localStorage = originalLocalStorage;
    }
  });

  it('rejects /api/auth/status in strict production mode when server returns 404, HTML, or network error', async () => {
    await assert.rejects(
      () =>
        fetchAuthStatus({
          strictBackend: true,
          fetchImpl: async () => makeResponse('Not Found', 404, 'text/plain'),
        }),
      (err: any) => err?.message === SERVER_UNREACHABLE_AUTH_MESSAGE
    );

    await assert.rejects(
      () =>
        fetchAuthStatus({
          strictBackend: true,
          fetchImpl: async () => makeResponse('<!doctype html><html></html>', 200, 'text/html; charset=utf-8'),
        }),
      (err: any) => err?.message === SERVER_UNREACHABLE_AUTH_MESSAGE
    );

    await assert.rejects(
      () =>
        fetchAuthStatus({
          strictBackend: true,
          fetchImpl: async () => {
            throw new TypeError('Failed to fetch');
          },
        }),
      (err: any) => err?.message === SERVER_UNREACHABLE_AUTH_MESSAGE
    );
  });

  it('rejects /api/auth/login in strict production mode without falling back to DEFAULT_PINS or localStorage', async () => {
    (globalThis as any).localStorage.setItem(
      'mathaq_static_credentials_v1',
      JSON.stringify({ admin: '202600' })
    );

    await assert.rejects(
      () =>
        loginWithServer('admin', '202600', {
          strictBackend: true,
          fetchImpl: async () => makeResponse('Not Found', 404, 'text/html; charset=utf-8'),
        }),
      (err: any) => err?.message === SERVER_UNREACHABLE_AUTH_MESSAGE
    );

    await assert.rejects(
      () =>
        loginWithServer('haytham.jayash', '1001', {
          strictBackend: true,
          fetchImpl: async () => makeResponse('Method Not Allowed', 405, 'text/plain'),
        }),
      (err: any) => err?.message === SERVER_UNREACHABLE_AUTH_MESSAGE
    );

    await assert.rejects(
      () =>
        loginWithServer('admin', '202600', {
          strictBackend: true,
          fetchImpl: async () => {
            throw new TypeError('Failed to fetch');
          },
        }),
      (err: any) => err?.message === SERVER_UNREACHABLE_AUTH_MESSAGE
    );

    assert.equal(getAuthToken(), null);
  });

  it('rejects /api/auth/bootstrap in strict production mode when backend is unreachable', async () => {
    await assert.rejects(
      () =>
        bootstrapWithServer('StrongPass#2026', undefined, {
          strictBackend: true,
          fetchImpl: async () => makeResponse('<!doctype html><html></html>', 200, 'text/html'),
        }),
      (err: any) => err?.message === SERVER_UNREACHABLE_AUTH_MESSAGE
    );
  });

  it('clears stale static-session-* tokens when NODE_ENV=production', () => {
    const prevNodeEnv = process.env.NODE_ENV;
    try {
      setAuthToken('static-session-admin');
      process.env.NODE_ENV = 'production';
      assert.equal(getAuthToken(), null);
      assert.equal((globalThis as any).localStorage.getItem('mathaq_auth_token_v1'), null);
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it('preserves dev-mode fallback when strictBackend is false', async () => {
    const status = await fetchAuthStatus({
      strictBackend: false,
      fetchImpl: async () => makeResponse('Not Found', 404, 'text/html'),
    });
    assert.equal(status.bootstrapped, true);
    assert.ok(Array.isArray(status.accounts) && status.accounts.length > 0);

    const loginRes = await loginWithServer('admin', '202600', {
      strictBackend: false,
      fetchImpl: async () => makeResponse('Not Found', 404, 'text/html'),
    });
    assert.equal(loginRes.mode, 'fallback');
  });

  it('authenticates successfully against Express server + isolated SQLite DB in strict production mode', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mathaq-auth-test-'));
    const tempDbPath = path.join(tempDir, 'test-almathaq.db');
    const prevDbPath = process.env.ALMATHAQ_DB_PATH;
    process.env.ALMATHAQ_DB_PATH = tempDbPath;

    let server: http.Server | null = null;
    try {
      const { initDatabase } = await import('../server/db.ts');
      const { apiRouter } = await import('../server/routes.ts');

      initDatabase();

      const app = express();
      app.use(express.json());
      app.use('/api', apiRouter);

      server = http.createServer(app);
      await new Promise<void>((resolve) => {
        server!.listen(0, '127.0.0.1', () => resolve());
      });
      const address = server.address();
      assert.ok(address && typeof address === 'object');
      const baseUrl = `http://127.0.0.1:${address.port}`;

      const liveFetch: typeof fetch = (input, init) => {
        const url = typeof input === 'string' && input.startsWith('/') ? `${baseUrl}${input}` : input;
        return fetch(url, init);
      };

      const initialStatus = await fetchAuthStatus({ strictBackend: true, fetchImpl: liveFetch });
      assert.equal(initialStatus.bootstrapped, false);
      assert.ok(initialStatus.accounts.some((a) => a.username === 'admin'));

      const bootRes = await bootstrapWithServer('AdminSecret#2026', 'TeamSecret#2026', {
        strictBackend: true,
        fetchImpl: liveFetch,
      });
      assert.equal(bootRes.mode, 'server');
      if (bootRes.mode === 'server') {
        assert.equal(bootRes.user.username, 'admin');
        assert.ok(bootRes.token && !bootRes.token.startsWith('static-session-'));
      }

      // Wrong password must fail with 401 server error, never static fallback
      await assert.rejects(
        () =>
          loginWithServer('admin', '202600', {
            strictBackend: true,
            fetchImpl: liveFetch,
          }),
        (err: any) => err?.status === 401
      );

      // Valid server credentials succeed in strict production mode
      const okLogin = await loginWithServer('production', 'TeamSecret#2026', {
        strictBackend: true,
        fetchImpl: liveFetch,
      });
      assert.equal(okLogin.mode, 'server');
      if (okLogin.mode === 'server') {
        assert.equal(okLogin.user.role, 'production_manager');
      }

      const meRes = await apiRequest<{ user: { username: string; role: string } }>(
        '/api/auth/me',
        {},
        { strictBackend: true, fetchImpl: liveFetch }
      );
      assert.equal(meRes.user.username, 'production');
      assert.equal(meRes.user.role, 'production_manager');
    } finally {
      setAuthToken(null);
      if (server) {
        await new Promise<void>((resolve) => server!.close(() => resolve()));
      }
      if (prevDbPath === undefined) delete process.env.ALMATHAQ_DB_PATH;
      else process.env.ALMATHAQ_DB_PATH = prevDbPath;
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
