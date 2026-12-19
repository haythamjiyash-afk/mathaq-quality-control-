import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  assertExpectedEndpointMask,
  createPgPool,
  getMaskedNeonEndpointId,
  getPgHealth,
  pgErrorMiddleware,
} from './pg.js';
import { createAsyncPgDb } from './pgCompat.js';
import { createApiRouterPg } from './routesPg.js';

/**
 * Dormant Production Entrypoint for PostgreSQL (Neon) hosting.
 *
 * IMPORTANT:
 * - NOT active in `package.json` (`dev`/`start` remain on `server.ts` / SQLite).
 * - Intended for permanent hosting (e.g., Render, Railway, Fly.io, Cloud Run)
 *   only after explicit cutover approval.
 * - Requires `DATABASE_URL` pointing to Neon PostgreSQL (recommended: `sslmode=verify-full`).
 * - Optionally enforces `PG_EXPECTED_ENDPOINT_MASK` to prevent staging/prod mix-ups.
 */

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

function buildAllowedOrigins(): Set<string> {
  const allowed = new Set<string>([
    // Default Capacitor Android WebView origin when androidScheme === 'https'
    'https://localhost',
    'capacitor://localhost',
  ]);

  const addOrigin = (raw: string | undefined) => {
    if (!raw) return;
    const trimmed = raw.trim().replace(/\/+$/, '');
    if (!trimmed || trimmed === 'MY_APP_URL') return;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'https:' || (!isProd && parsed.protocol === 'http:')) {
        allowed.add(parsed.origin);
      }
    } catch {
      console.warn(`[CORS] Ignoring invalid origin entry: ${trimmed}`);
    }
  };

  addOrigin(process.env.APP_URL);
  const extra = process.env.CORS_ALLOWED_ORIGINS || '';
  for (const item of extra.split(',')) {
    addOrigin(item);
  }
  return allowed;
}

function normalizeAndCheckBlocked(rawInput: string): boolean {
  const pathOnly = rawInput.split(/[?#]/)[0];
  if (pathOnly.includes('\0')) return true;

  let decoded = pathOnly;
  for (let i = 0; i < 5; i += 1) {
    if (decoded.includes('\0')) return true;
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      return true;
    }
  }

  if (decoded.includes('\0')) return true;
  const forwardSlashed = decoded.replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  const normalized = path.posix
    .normalize(forwardSlashed.startsWith('/') ? forwardSlashed : `/${forwardSlashed}`)
    .toLowerCase();
  const rawLower = forwardSlashed.toLowerCase();

  const blockedPrefixes = [
    '/data',
    '/private_backups',
    '/server',
    '/scripts',
    '/tests',
    '/android',
    '/@fs',
    '/__open-in-editor',
    '/server.ts',
    '/server.js',
    '/vite.config.ts',
    '/vite.config.js',
    '/package.json',
    '/package-lock.json',
    '/bun.lock',
    '/tsconfig.json',
    '/netlify.toml',
    '/render.yaml',
    '/dockerfile',
    '/metadata.json',
    '/firestore.rules',
  ];

  for (const prefix of blockedPrefixes) {
    if (
      normalized === prefix ||
      normalized.startsWith(`${prefix}/`) ||
      rawLower === prefix ||
      rawLower.startsWith(`${prefix}/`)
    ) {
      return true;
    }
  }

  if (
    normalized.startsWith('/.') ||
    rawLower.startsWith('/.') ||
    normalized.includes('/.env') ||
    normalized.includes('/.git')
  ) {
    return true;
  }

  if (!normalized.startsWith('/api/')) {
    if (
      /\.(db|db-wal|db-shm|sqlite|sqlite3|bak|sql|env|pem|key|jks|keystore|p12)$/.test(normalized) ||
      normalized.endsWith('/backup_log.json')
    ) {
      return true;
    }
  }

  return false;
}

export function createPgProdExpressApp(pool: import('pg').Pool): express.Express {
  const allowedOrigins = buildAllowedOrigins();
  const allowIframeEmbed = process.env.ALLOW_IFRAME_EMBED === 'true';
  const db = createAsyncPgDb(pool);
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Baseline security headers for permanent HTTPS hosting
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (!allowIframeEmbed) {
      res.setHeader('X-Frame-Options', 'DENY');
    }
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || '').toLowerCase();
    if (isProd && (req.secure || proto.startsWith('https'))) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  // Strict CORS allowlist & no-store caching for API routes (supports Capacitor Android APK)
  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');

    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    if (origin && allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      if (origin && !allowedOrigins.has(origin)) {
        res.status(403).end();
        return;
      }
      res.status(204).end();
      return;
    }
    next();
  });

  // Block direct access to private paths, backups, secrets, and source files
  app.use((req, res, next) => {
    const rawUrl = req.originalUrl || req.url || req.path || '/';
    if (normalizeAndCheckBlocked(req.path || '/') || normalizeAndCheckBlocked(rawUrl)) {
      res.status(404).end();
      return;
    }
    next();
  });

  // 15mb JSON limit supports inline base64 report photo attachments & backup restores
  app.use(express.json({ limit: '15mb' }));
  app.use((err: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err && (err.type === 'entity.parse.failed' || (err instanceof SyntaxError && 'body' in err))) {
      res.status(400).json({ error: 'صيغة البيانات المرسلة (JSON) غير صالحة' });
      return;
    }
    if (err && err.type === 'entity.too.large') {
      res.status(413).json({ error: 'حجم البيانات أو المرفقات يتجاوز الحد المسموح (15MB)' });
      return;
    }
    next(err);
  });
  // Root /health endpoint for Render / uptime monitors (zero secrets leaked)
  app.get('/health', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    try {
      const health = await getPgHealth(pool);
      res.status(health.ok ? 200 : 503).json({
        ok: health.ok,
        engine: 'postgresql',
        tables: health.tableCount,
        indexes: health.indexCount,
        foreignKeys: health.foreignKeyCount,
        missingCredentialsCount: health.missingCredentialsCount,
        timestamp: new Date().toISOString(),
      });
    } catch {
      res.status(503).json({
        ok: false,
        engine: 'postgresql',
        error: 'Database unavailable',
        timestamp: new Date().toISOString(),
      });
    }
  });

  app.use('/api', createApiRouterPg(pool, db));
  app.use(pgErrorMiddleware);

  // Serve compiled frontend SPA (`npm run build` -> `dist/`)
  const distDir = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir, { dotfiles: 'ignore' }));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    console.warn('[PG Server] dist/ directory not found; serving API routes only until `npm run build` is run.');
  }

  return app;
}

export async function startPgProductionServer() {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required to start the PostgreSQL production server.');
  }

  let parsedDbUrl: URL;
  try {
    parsedDbUrl = new URL(databaseUrl);
  } catch {
    throw new Error('DATABASE_URL is not a valid PostgreSQL connection URL.');
  }
  if (parsedDbUrl.protocol !== 'postgres:' && parsedDbUrl.protocol !== 'postgresql:') {
    throw new Error('DATABASE_URL must use the postgresql:// or postgres:// protocol.');
  }
  const sslMode = (parsedDbUrl.searchParams.get('sslmode') || '').trim().toLowerCase();
  if (sslMode && !['require', 'verify-ca', 'verify-full'].includes(sslMode)) {
    throw new Error(
      `DATABASE_URL uses insecure sslmode="${sslMode}". Use sslmode=verify-full for Neon PostgreSQL.`
    );
  }

  const sessionSecret = process.env.SESSION_SECRET?.trim() || '';
  if (isProd && sessionSecret.length < 32) {
    throw new Error(
      'SESSION_SECRET must be set to a strong random value of at least 32 characters in production.'
    );
  }
  if (!isProd && sessionSecret.length < 32) {
    console.warn(
      '[SECURITY WARNING] SESSION_SECRET is unset or shorter than 32 chars. Configure a strong random SESSION_SECRET in production.'
    );
  }

  const expectedMask = process.env.PG_EXPECTED_ENDPOINT_MASK?.trim() || '';
  if (isProd && !expectedMask) {
    throw new Error(
      'PG_EXPECTED_ENDPOINT_MASK is required in production to prevent connecting to the wrong Neon branch.'
    );
  }
  if (expectedMask) {
    assertExpectedEndpointMask(databaseUrl, expectedMask);
  }

  const endpointInfo = getMaskedNeonEndpointId(databaseUrl);
  const pool = createPgPool(databaseUrl);
  const health = await getPgHealth(pool);

  console.log(
    `[PG] connected=true neon=${endpointInfo.isNeon} endpoint=${endpointInfo.endpointIdMasked} ` +
      `pooled=${endpointInfo.isPooled} tables=${health.tableCount} indexes=${health.indexCount} ` +
      `fks=${health.foreignKeyCount} users=${health.usersCount} missingCreds=${health.missingCredentialsCount}`
  );

  if (!health.ok || health.tableCount < 33 || health.missingCredentialsCount > 0) {
    await pool.end();
    throw new Error(
      `PostgreSQL startup integrity check failed (ok=${health.ok}, tables=${health.tableCount}, missingCreds=${health.missingCredentialsCount}).`
    );
  }

  const app = createPgProdExpressApp(pool);

  const httpServer = http.createServer(app);
  await new Promise<void>((resolve) => {
    httpServer.listen(PORT, '0.0.0.0', () => {
      console.log(`Almathaq PG Server ready on http://0.0.0.0:${PORT} (env=${process.env.NODE_ENV || 'development'})`);
      resolve();
    });
  });

  let shuttingDown = false;
  const gracefulShutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[PG Server] Received ${signal}. Closing HTTP server and PostgreSQL pool...`);
    const timer = setTimeout(() => {
      void pool.end().finally(() => process.exit(0));
    }, 8000);
    timer.unref?.();
    httpServer.close(() => {
      void pool.end().finally(() => {
        clearTimeout(timer);
        process.exit(0);
      });
    });
  };

  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
}

// Run only when invoked directly (`tsx server/pgProdServer.ts`)
const invokedDirectly =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (invokedDirectly) {
  startPgProductionServer().catch((err) => {
    console.error('[PG Startup Fatal]', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
