import fs from 'node:fs';

/**
 * Character-accurate lexer helper: skips strings (including nested template literals)
 * and line/block comments when finding matching delimiters `(` <-> `)` or `{` <-> `}`.
 */
function findMatchingClose(code, openIdx, openChar, closeChar) {
  let depth = 0;
  let i = openIdx;
  const len = code.length;
  while (i < len) {
    const ch = code[i];
    const next = code[i + 1];

    if (ch === '/' && next === '/') {
      while (i < len && code[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < len - 1 && !(code[i] === '*' && code[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const q = ch;
      i += 1;
      while (i < len) {
        if (code[i] === '\\') {
          i += 2;
          continue;
        }
        if (code[i] === q) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === '`') {
      i += 1;
      while (i < len) {
        if (code[i] === '\\') {
          i += 2;
          continue;
        }
        if (code[i] === '$' && code[i + 1] === '{') {
          const endBrace = findMatchingClose(code, i + 1, '{', '}');
          if (endBrace === -1) return -1;
          i = endBrace + 1;
          continue;
        }
        if (code[i] === '`') {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    if (ch === openChar) depth += 1;
    else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return -1;
}

/** Splits top-level comma-separated argument ranges inside `code[openParen+1 .. closeParen-1]`. */
function splitTopLevelArgs(code, openParen, closeParen) {
  const args = [];
  let start = openParen + 1;
  let depthParen = 0;
  let depthBrace = 0;
  let depthBracket = 0;
  let i = openParen + 1;
  while (i < closeParen) {
    const ch = code[i];
    const next = code[i + 1];
    if (ch === '/' && next === '/') {
      while (i < closeParen && code[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < closeParen - 1 && !(code[i] === '*' && code[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const q = ch;
      i += 1;
      while (i < closeParen) {
        if (code[i] === '\\') {
          i += 2;
          continue;
        }
        if (code[i] === q) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === '`') {
      i += 1;
      while (i < closeParen) {
        if (code[i] === '\\') {
          i += 2;
          continue;
        }
        if (code[i] === '$' && code[i + 1] === '{') {
          const endBrace = findMatchingClose(code, i + 1, '{', '}');
          i = endBrace === -1 ? closeParen : endBrace + 1;
          continue;
        }
        if (code[i] === '`') {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    if (ch === '(') depthParen += 1;
    else if (ch === ')') depthParen -= 1;
    else if (ch === '{') depthBrace += 1;
    else if (ch === '}') depthBrace -= 1;
    else if (ch === '[') depthBracket += 1;
    else if (ch === ']') depthBracket -= 1;
    else if (ch === ',' && depthParen === 0 && depthBrace === 0 && depthBracket === 0) {
      args.push({ start, end: i });
      start = i + 1;
    }
    i += 1;
  }
  if (start < closeParen && code.slice(start, closeParen).trim().length > 0) {
    args.push({ start, end: closeParen });
  }
  return args;
}

/** Transforms every `router.(get|post|put|patch|delete)(...)` call handler into `asyncHandler(async ...)`. */
function wrapRouteHandlers(code, routerVar, skipPaths = new Set()) {
  const re = new RegExp(`\\b${routerVar}\\.(get|post|put|patch|delete)\\s*\\(`, 'g');
  const edits = [];
  let match;
  while ((match = re.exec(code)) !== null) {
    const stmtStart = match.index;
    const openParen = code.indexOf('(', stmtStart);
    const closeParen = findMatchingClose(code, openParen, '(', ')');
    if (closeParen === -1) continue;
    const args = splitTopLevelArgs(code, openParen, closeParen);
    if (args.length < 2) continue;

    const firstArg = code.slice(args[0].start, args[0].end).trim();
    const pathMatch = firstArg.match(/^['"]([^'"]+)['"]$/);
    if (pathMatch && skipPaths.has(pathMatch[1])) {
      let endIdx = closeParen + 1;
      if (code[endIdx] === ';') endIdx += 1;
      edits.push({ start: stmtStart, end: endIdx, text: `/* Handled by createPgAuthRouter: ${pathMatch[1]} */` });
      re.lastIndex = endIdx;
      continue;
    }

    const lastArg = args[args.length - 1];
    const handlerText = code.slice(lastArg.start, lastArg.end);
    const trimmed = handlerText.trim();
    if (trimmed.startsWith('asyncHandler(')) continue;
    if (/^\(?[\s\S]*?=>\s*\{/.test(trimmed)) {
      const leadWs = handlerText.match(/^\s*/)?.[0] ?? '';
      const trailWs = handlerText.match(/\s*$/)?.[0] ?? '';
      const newHandler = trimmed.startsWith('async ')
        ? `${leadWs}asyncHandler(${trimmed})${trailWs}`
        : `${leadWs}asyncHandler(async ${trimmed})${trailWs}`;
      edits.push({ start: lastArg.start, end: lastArg.end, text: newHandler });
    }
    re.lastIndex = closeParen + 1;
  }

  let out = code;
  for (const e of edits.sort((a, b) => b.start - a.start)) {
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
  }
  return out;
}

/** Transforms every `db.prepare(...).get/all/run(...)` call into `await db.prepare(...).get/all/run(...)`. */
function awaitDbPrepareChains(code) {
  const re = /\bdb\s*\.prepare\s*\(/g;
  const edits = [];
  let match;
  while ((match = re.exec(code)) !== null) {
    const start = match.index;
    const before = code.slice(Math.max(0, start - 10), start);
    if (/await\s+$/.test(before)) continue;
    const openParen = code.indexOf('(', start);
    const closeParen = findMatchingClose(code, openParen, '(', ')');
    if (closeParen === -1) continue;
    const after = code.slice(closeParen + 1);
    const methodMatch = after.match(/^\s*\.\s*(get|all|run)\s*\(/);
    if (methodMatch) {
      edits.push({ start, end: start, text: 'await ' });
    }
  }
  let out = code;
  for (const e of edits.sort((a, b) => b.start - a.start)) {
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
  }
  return out;
}

/** Wraps function return type annotation `: T` into `: Promise<T>` when converting a sync helper to async. */
function makeFunctionAsync(code, fnName) {
  const re = new RegExp(`(^|\\n)(\\s*)(export\\s+)?function\\s+${fnName}\\s*\\(`, 'g');
  const edits = [];
  let match;
  while ((match = re.exec(code)) !== null) {
    const fnKeywordIdx = code.indexOf('function', match.index);
    const openParen = code.indexOf('(', fnKeywordIdx);
    const closeParen = findMatchingClose(code, openParen, '(', ')');
    if (closeParen === -1) continue;
    const afterParen = code.slice(closeParen + 1);
    const retMatch = afterParen.match(/^(\s*:\s*)([\s\S]*?)(\s*\{)/);
    edits.push({ start: fnKeywordIdx, end: fnKeywordIdx, text: 'async ' });
    if (retMatch) {
      const retStart = closeParen + 1 + retMatch[1].length;
      const retEnd = retStart + retMatch[2].length;
      const retType = retMatch[2].trim();
      if (!retType.startsWith('Promise<')) {
        edits.push({ start: retStart, end: retEnd, text: `Promise<${retType}>` });
      }
    }
  }
  let out = code;
  for (const e of edits.sort((a, b) => b.start - a.start)) {
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
  }
  return out;
}

function makeAllDbCallsAsync(code, dbFnNames, stmtVarNames = [], txVarNames = []) {
  let out = awaitDbPrepareChains(code);

  // await stmt.run/get/all calls
  if (stmtVarNames.length > 0) {
    const stmtRe = new RegExp(`(?<!await\\s)\\b(${stmtVarNames.join('|')})\\s*\\.\\s*(run|get|all)\\s*\\(`, 'g');
    out = out.replace(stmtRe, 'await $1.$2(');
  }

  // await db.exec / db.pragma
  out = out.replace(/(?<!await\s)\bdb\.exec\(/g, 'await db.exec(');
  out = out.replace(/(?<!await\s)\bdb\.pragma\(/g, 'await db.pragma(');

  // make db.transaction callbacks async
  out = out.replace(/\bdb\.transaction\(\s*(\([^)]*\))\s*=>\s*\{/g, 'db.transaction(async $1 => {');

  // await tx() calls (not declarations!)
  if (txVarNames.length > 0) {
    for (const txName of txVarNames) {
      const txCallRe = new RegExp(`(?<!const\\s)(?<!await\\s)\\b${txName}\\s*\\(`, 'g');
      out = out.replace(txCallRe, `await ${txName}(`);
    }
  }

  // convert helper declarations + call sites to async/await
  for (const fn of dbFnNames) {
    out = makeFunctionAsync(out, fn);
    out = out.replace(new RegExp(`(?<!function\\s)(?<!await\\s)\\b${fn}\\(`, 'g'), `await ${fn}(`);
  }

  // clean accidental double awaits
  out = out.replace(/\bawait\s+await\s+/g, 'await ');
  return out;
}

function indentBlock(text, spaces = 2) {
  const pad = ' '.repeat(spaces);
  return text
    .split('\n')
    .map((line) => (line.length > 0 ? pad + line : line))
    .join('\n');
}

function extractImportsAndBody(src) {
  const code = fs.readFileSync(src, 'utf8');
  const lines = code.split('\n');
  const importLines = [];
  let i = 0;
  let inImport = false;
  while (i < lines.length) {
    const l = lines[i];
    if (/^\s*import\s/.test(l)) {
      importLines.push(l);
      if (!l.includes(';')) inImport = true;
      i += 1;
      continue;
    }
    if (inImport) {
      importLines.push(l);
      if (l.includes(';')) inImport = false;
      i += 1;
      continue;
    }
    if (l.trim() === '') {
      i += 1;
      continue;
    }
    break;
  }
  return {
    imports: importLines
      .join('\n')
      .replace(/import\s*\{[\s\S]*?\}\s*from\s*['"]\.\/auth\.js['"];\n?/g, '')
      .replace(/import\s*\{[\s\S]*?\}\s*from\s*['"]\.\/db\.js['"];\n?/g, '')
      .replace(/import\s*\{\s*employeeRouter\s*\}\s*from\s*['"]\.\/employeeRoutes\.js['"];\n?/g, '')
      .replace(/import\s*\{\s*foodSafetyRouter\s*\}\s*from\s*['"]\.\/foodSafetyRoutes\.js['"];\n?/g, '')
      .replace(/import\s*\{\s*productionPlanningRouter\s*\}\s*from\s*['"]\.\/productionPlanningRoutes\.js['"];\n?/g, ''),
    body: lines.slice(i).join('\n'),
  };
}

function commonReplacements(code) {
  return code
    .replace(/\bAuthenticatedRequest\b/g, 'AuthenticatedPgRequest')
    .replace(/\brequireRole\b/g, 'requireRolePg')
    .replace(/\bhashPassword\b/g, 'hashPasswordPg')
    .replace(/\bverifyPassword\b/g, 'verifyPasswordPg')
    .replace(/\bclearSessionCookie\b/g, 'clearSessionCookiePg')
    .replace(/\bsetSessionCookie\b/g, 'setSessionCookiePg')
    .replace(/\bcreateSessionForUser\b/g, 'createSessionForUserPg')
    .replace(/\bisSystemBootstrapped\b/g, 'isSystemBootstrappedPg')
    .replace(/\brevokeAllSessions\(\)/g, 'await revokeAllSessionsPg(db.pool)')
    .replace(/\brevokeSessionsForUser\(([^)]+)\)/g, 'await revokeSessionsForUserPg(db.pool, $1)')
    .replace(/\bgetSystemSettings\(\)/g, 'await getSystemSettingsPg(db)')
    .replace(/\bgetFoodSafetyPolicyConfig\(\)/g, 'await getFoodSafetyPolicyConfigPg(db)')
    .replace(/\bnextReportNumber\(\)/g, 'await nextReportNumberPg(db)')
    .replace(/\bnextEmployeeEvaluationNumber\(\)/g, 'await nextEmployeeEvaluationNumberPg(db)')
    .replace(/\bnextActionCode\(\)/g, 'await nextActionCodePg(db)')
    .replace(/\bnextProductionPlanNumber\(\)/g, 'await nextProductionPlanNumberPg(db)')
    .replace(/\bnextHygieneInspectionCode\(\)/g, 'await nextHygieneInspectionCodePg(db)')
    .replace(/\bnextProductQualityCheckCode\(\)/g, 'await nextProductQualityCheckCodePg(db)')
    .replace(/\bnextFoodSafetyViolationCode\(\)/g, 'await nextFoodSafetyViolationCodePg(db)')
    .replace(/\bwriteAuditLog\(/g, 'await writeAuditLogPgDb(db, ');
}

function findLocalStmtAndTxVars(code) {
  const stmtVars = new Set();
  const txVars = new Set();
  for (const m of code.matchAll(/\bconst\s+([a-zA-Z0-9_]+)\s*=\s*db\.prepare\(/g)) {
    stmtVars.add(m[1]);
  }
  for (const m of code.matchAll(/\bconst\s+([a-zA-Z0-9_]+)\s*=\s*db\.transaction\(/g)) {
    txVars.add(m[1]);
  }
  return { stmtVars: [...stmtVars], txVars: [...txVars] };
}

function buildPgRouteFile({
  src,
  dest,
  routerVar,
  factoryName,
  dbFnNames,
  skipPaths = new Set(),
  extraImports = '',
  customPostProcess = (c) => c,
}) {
  const { imports, body: rawBody } = extractImportsAndBody(src);
  let body = rawBody.replace(new RegExp(`export const ${routerVar} = express\\.Router\\(\\);?\\s*`), '');
  body = commonReplacements(body);
  const { stmtVars, txVars } = findLocalStmtAndTxVars(body);
  body = wrapRouteHandlers(body, routerVar, skipPaths);
  body = makeAllDbCallsAsync(body, dbFnNames, stmtVars, txVars);
  body = customPostProcess(body);

  const header = `${imports.trim()}
import type pg from 'pg';
import {
  type AuthenticatedPgRequest,
  clearSessionCookiePg,
  createRequireAuthPg,
  hashPasswordPg,
  requireRolePg,
  revokeAllSessionsPg,
  revokeSessionsForUserPg,
  verifyPasswordPg,
} from './authPg.js';
import { asyncHandler, PG_IDENTITY_TABLES } from './pg.js';
import {
  type AsyncPgDb,
  getFoodSafetyPolicyConfigPg,
  getSystemSettingsPg,
  nextActionCodePg,
  nextEmployeeEvaluationNumberPg,
  nextFoodSafetyViolationCodePg,
  nextHygieneInspectionCodePg,
  nextProductionPlanNumberPg,
  nextProductQualityCheckCodePg,
  nextReportNumberPg,
  writeAuditLogPgDb,
} from './pgCompat.js';
${extraImports}

export function ${factoryName}(pool: pg.Pool, db: AsyncPgDb): express.Router {
  const ${routerVar} = express.Router();
  const requireAuth = createRequireAuthPg(pool);
`;

  const footer = `\n  return ${routerVar};\n}\n`;
  fs.writeFileSync(dest, `${header}\n${indentBlock(body, 2)}${footer}`);
  console.log(`Generated ${dest} (stmtVars=${stmtVars.length}, txVars=${txVars.length}, asyncFns=${dbFnNames.length})`);
}

// 1. employeeRoutesPg.ts
buildPgRouteFile({
  src: 'server/employeeRoutes.ts',
  dest: 'server/employeeRoutesPg.ts',
  routerVar: 'employeeRouter',
  factoryName: 'createEmployeeRouterPg',
  dbFnNames: [
    'resolveSupervisorIdForUser',
    'getAssignedDepartmentIdsForSupervisor',
    'loadEvaluationScoresMap',
    'validateSupervisorExists',
    'findDuplicateEmployeeCode',
    'validateEvaluationScoresStrict',
  ],
});

// 2. productionPlanningRoutesPg.ts
buildPgRouteFile({
  src: 'server/productionPlanningRoutes.ts',
  dest: 'server/productionPlanningRoutesPg.ts',
  routerVar: 'productionPlanningRouter',
  factoryName: 'createProductionPlanningRouterPg',
  dbFnNames: [
    'resolveSupervisorIdForUser',
    'getAssignedDepartmentIdsForSupervisor',
    'loadPlanDetail',
  ],
});

// 3. foodSafetyRoutesPg.ts
buildPgRouteFile({
  src: 'server/foodSafetyRoutes.ts',
  dest: 'server/foodSafetyRoutesPg.ts',
  routerVar: 'foodSafetyRouter',
  factoryName: 'createFoodSafetyRouterPg',
  dbFnNames: [
    'resolveSupervisorIdForUser',
    'getAssignedDepartmentIdsForSupervisor',
    'insertLinkedCorrectiveAction',
    'getViolationById',
  ],
});

// 4. routesPg.ts (mounts Phase 1 auth router + skips duplicate auth routes + adapts /admin/restore to PG)
buildPgRouteFile({
  src: 'server/routes.ts',
  dest: 'server/routesPg.ts',
  routerVar: 'apiRouter',
  factoryName: 'createApiRouterPg',
  dbFnNames: [
    'resolveSupervisorIdForUser',
    'getAssignedDepartmentIdsForSupervisor',
    'findDuplicateSubmittedEvaluation',
    'loadEmployeeEvaluationRowsForScope',
    'loadEmployeeAttendanceRowsForScope',
    'writeApprovalLog',
  ],
  skipPaths: new Set([
    '/health',
    '/auth/status',
    '/auth/bootstrap',
    '/auth/login',
    '/auth/logout',
    '/auth/me',
    '/auth/change-password',
  ]),
  extraImports: `import { createPgAuthRouter } from './authRoutesPg.js';
import { createEmployeeRouterPg } from './employeeRoutesPg.js';
import { createFoodSafetyRouterPg } from './foodSafetyRoutesPg.js';
import { createProductionPlanningRouterPg } from './productionPlanningRoutesPg.js';`,
  customPostProcess: (code) => {
    let out = code;
    // Mount Phase 1 verified auth router at top of apiRouter
    out = `apiRouter.use(createPgAuthRouter(pool));\n\n` + out;
    // Replace sub-router mounts at bottom
    out = out
      .replace(/apiRouter\.use\(employeeRouter\);/g, 'apiRouter.use(createEmployeeRouterPg(pool, db));')
      .replace(/apiRouter\.use\(productionPlanningRouter\);/g, 'apiRouter.use(createProductionPlanningRouterPg(pool, db));')
      .replace(/apiRouter\.use\('\/food-safety',\s*foodSafetyRouter\);/g, "apiRouter.use('/food-safety', createFoodSafetyRouterPg(pool, db));");
    // Replace SQLite PRAGMA table_info in /admin/restore with PostgreSQL information_schema.columns
    out = out.replace(
      /const schemaCols = await db\s*\.prepare\(`PRAGMA table_info\(\$\{tbl\}\)`\)\s*\.all\(\) as Array<\{ name: string \}>;/g,
      `const schemaCols = (await db.queryRaw(\`SELECT column_name AS name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1\`, [tbl])).rows as Array<{ name: string }>;`
    );
    // Replace SQLite PRAGMA foreign_key_check in /admin/restore (PG enforces FKs immediately inside transaction) + reset sequences
    out = out.replace(
      /const fkViolations = await db\.prepare\(`PRAGMA foreign_key_check`\)\.all\(\);/g,
      `for (const idTbl of PG_IDENTITY_TABLES) {
        const seqRes = await db.queryRaw(\`SELECT pg_get_serial_sequence($1, 'id') AS seq_name\`, [\`public.\${idTbl}\`]);
        const seqName = seqRes.rows[0]?.seq_name;
        if (seqName) {
          const maxRes = await db.queryRaw(\`SELECT MAX(id)::int AS max_id FROM "\${idTbl}"\`);
          const maxId = maxRes.rows[0]?.max_id ?? null;
          if (maxId && maxId > 0) await db.queryRaw(\`SELECT setval($1, $2, true)\`, [seqName, maxId]);
          else await db.queryRaw(\`SELECT setval($1, 1, false)\`, [seqName]);
        }
      }
      const fkViolations: any[] = [];`
    );
    return out;
  },
});
