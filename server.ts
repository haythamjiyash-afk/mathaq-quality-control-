import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { closeDatabase, initDatabase, verifyDatabaseStartupState } from './server/db.js';
import { apiRouter } from './server/routes.js';

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

async function startServer() {
  initDatabase();
  const dbHealth = verifyDatabaseStartupState();
  console.log(
    `[DB] mode=${dbHealth.dbMode} file=${dbHealth.dbFileName} existed=${dbHealth.dbExistedOnBoot} ` +
      `integrity=${dbHealth.integrity} fkErrors=${dbHealth.foreignKeyErrors} bootstrapped=${dbHealth.bootstrapped} ` +
      `users=${dbHealth.counts.users} missingCreds=${dbHealth.missingCredentialsCount} ` +
      `employees=${dbHealth.counts.employees} evals=${dbHealth.counts.employeeEvaluations} reports=${dbHealth.counts.reports}`
  );
  if (dbHealth.needsCredentialRecovery) {
    console.warn(
      '[DB WARNING] Existing data or prior bootstrap detected, but one or more user accounts are missing password credentials. Restore the intact database backup.'
    );
  }
  if (dbHealth.storageWarning) {
    console.warn(`[DB WARNING] ${dbHealth.storageWarning}`);
  }

  const app = express();
  app.set('trust proxy', 1);
  const httpServer = http.createServer(app);

  app.use(express.json({ limit: '15mb' }));

  // Block direct, encoded, traversal, or Vite /@fs/ HTTP access to server-private files, SQLite DB, and backups
  const normalizeAndCheckBlocked = (rawInput: string): boolean => {
    const pathOnly = rawInput.split(/[?#]/)[0];
    if (pathOnly.includes('\0')) return true;

    let decoded = pathOnly;
    for (let i = 0; i < 5; i += 1) {
      if (decoded.includes('\0')) return true;
      let next: string;
      try {
        next = decodeURIComponent(decoded);
      } catch {
        // Malformed percent-encoding
        return true;
      }
      if (next === decoded) break;
      decoded = next;
    }

    if (decoded.includes('\0')) return true;
    const forwardSlashed = decoded.replace(/\\/g, '/').replace(/\/{2,}/g, '/');
    const normalized = path.posix.normalize(forwardSlashed.startsWith('/') ? forwardSlashed : `/${forwardSlashed}`).toLowerCase();
    const rawLower = forwardSlashed.toLowerCase();

    const blockedExactOrPrefixes = [
      '/data',
      '/server',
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
      '/metadata.json',
      '/firestore.rules',
    ];

    for (const prefix of blockedExactOrPrefixes) {
      if (
        normalized === prefix ||
        normalized.startsWith(`${prefix}/`) ||
        rawLower === prefix ||
        rawLower.startsWith(`${prefix}/`)
      ) {
        return true;
      }
    }

    if (normalized.startsWith('/.') || rawLower.startsWith('/.') || normalized.includes('/.env') || normalized.includes('/.git')) {
      return true;
    }

    if (!normalized.startsWith('/api/')) {
      if (
        /\.(db|db-wal|db-shm|sqlite|sqlite3|bak|sql|env|pem|key)$/.test(normalized) ||
        normalized.endsWith('/backup_log.json') ||
        normalized.includes('/almathaq.db')
      ) {
        return true;
      }
    }

    return false;
  };

  app.use((req, res, next) => {
    const rawUrl = req.originalUrl || req.url || req.path || '/';
    if (normalizeAndCheckBlocked(req.path || '/') || normalizeAndCheckBlocked(rawUrl)) {
      res.status(404).end();
      return;
    }
    next();
  });

  app.use('/api', apiRouter);

  if (isProd) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { dotfiles: 'ignore' }));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: !hmrDisabled,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);

    // Fallback for SPA routes in dev if needed
    app.use('*', async (req, res, next) => {
      if (req.originalUrl.startsWith('/api')) {
        next();
        return;
      }
      try {
        const htmlPath = path.resolve(process.cwd(), 'index.html');
        let html = fs.readFileSync(htmlPath, 'utf-8');
        html = await vite.transformIndexHtml(req.originalUrl, html);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (err) {
        next(err);
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Almathaq Operational Control Server running on http://0.0.0.0:${PORT}`);
  });

  let shuttingDown = false;
  const gracefulShutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[Server] Received ${signal}. Flushing SQLite WAL and shutting down...`);
    const forceTimer = setTimeout(() => {
      closeDatabase();
      process.exit(0);
    }, 5000);
    forceTimer.unref?.();
    httpServer.close(() => {
      closeDatabase();
      clearTimeout(forceTimer);
      process.exit(0);
    });
  };

  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
}

startServer().catch((err) => {
  console.error('[Startup Fatal]', err instanceof Error ? err.message : err);
  process.exit(1);
});
