import express from 'express';
import type pg from 'pg';
import { pgErrorMiddleware } from './pg.js';
import { createAsyncPgDb, type AsyncPgDb } from './pgCompat.js';
import { createApiRouterPg } from './routesPg.js';

export interface PgApiAppBundle {
  app: express.Express;
  db: AsyncPgDb;
}

/**
 * Builds the unified Express 4 application backed exclusively by PostgreSQL (Neon).
 * Keeps all Phase 1 Auth/Session/RBAC routes and every converted domain router
 * mounted under `/api`, with centralized PostgreSQL error handling.
 *
 * NOTE: The live preview server (`server.ts`) remains on SQLite until explicitly switched.
 */
export function createPgApiApp(pool: pg.Pool): PgApiAppBundle {
  const db = createAsyncPgDb(pool);
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '15mb' }));
  app.use('/api', createApiRouterPg(pool, db));
  app.use(pgErrorMiddleware);

  return { app, db };
}
