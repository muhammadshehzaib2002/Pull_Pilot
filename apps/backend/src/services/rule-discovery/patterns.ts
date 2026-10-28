import type { DiscoveredRule, DiscoveryFile } from './types';
import { isTestPath, lineOf, makeRule } from './shared';

/** A convention is only claimed when most of the code already follows it. */
export const MIN_ADOPTION = 0.6;
export const MIN_HELPER_FILES = 5;
/** This many deliberate uses establishes a convention even when the overall share is lower. */
export const MIN_STRONG_USES = 10;
// Admin tools, jobs and scripts work across every owner on purpose, so they don't count against owner scoping.
const CROSS_OWNER_PATH = /(^|\/)(admin|internal|scripts?|seeds?|jobs?|schedulers?|workers?|cron|migrations?)(\/|[._-]|$)/i;
const MAX_EXAMPLES = 3;

interface PrismaModel { name: string; accessor: string; fields: Set<string>; unique: string[] }
interface Call { model: PrismaModel; op: string; args: string; before: string; path: string; line: number }

const SOFT_DELETE_FIELDS = ['deletedAt', 'deleted_at', 'isDeleted', 'is_deleted'];
const OWNER_FIELDS = ['userId', 'ownerId', 'tenantId', 'organizationId', 'orgId', 'accountId', 'workspaceId', 'teamId', 'companyId'];
const READS = new Set(['findMany', 'findFirst', 'findFirstOrThrow', 'count', 'aggregate', 'groupBy']);
const SCOPED_OPS = new Set([...READS, 'findUnique', 'findUniqueOrThrow', 'update', 'updateMany', 'delete', 'deleteMany']);

export function parsePrismaModels(files: DiscoveryFile[]): PrismaModel[] {
  const models: PrismaModel[] = [];
  for (const file of files.filter(item => item.path.endsWith('.prisma'))) {
    for (const block of file.content.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) {
      const fields = new Set<string>(), unique: string[] = [];
      for (const line of block[2].split('\n')) {
        const composite = /^\s*@@unique\(\s*(?:fields:\s*)?\[([^\]]+)\]/.exec(line);
        if (composite) { unique.push(composite[1].split(',').map(part => part.trim()).join('+')); continue; }
        const field = /^\s*(\w+)\s+\w+/.exec(line);
        if (!field || line.trim().startsWith('@@') || line.trim().startsWith('//')) continue;
        fields.add(field[1]);
        if (/@unique\b/.test(line)) unique.push(field[1]);
      }
      models.push({ name: block[1], accessor: block[1][0].toLowerCase() + block[1].slice(1), fields, unique });
    }
  }
  return models;
}

/** The argument text of a call, by bracket balance; strings are not parsed, so it is approximate and bounded. */
function argumentsAt(content: string, open: number): string {
  let depth = 0;
  for (let index = open; index < Math.min(content.length, open + 3000); index++) {
    if (content[index] === '(') depth++;
    else if (content[index] === ')' && --depth === 0) return content.slice(open + 1, index);
  }
  return content.slice(open + 1, open + 3000);
}

function prismaCalls(files: DiscoveryFile[], models: PrismaModel[]): Call[] {
  if (!models.length) return [];
  const byAccessor = new Map(models.map(model => [model.accessor, model]));
  const pattern = new RegExp(`\\.(${[...byAccessor.keys()].join('|')})\\s*\\.\\s*(\\w+)\\s*\\(`, 'g');
  return files.filter(file => !isTestPath(file.path) && !file.path.endsWith('.prisma')).flatMap(file =>
    [...file.content.matchAll(pattern)].map(match => ({ model: byAccessor.get(match[1])!, op: match[2],
      args: argumentsAt(file.content, match.index! + match[0].length - 1), before: file.content.slice(Math.max(0, match.index! - LOOKBEHIND), match.index!),
      path: file.path, line: lineOf(file.content, match.index!) })));
}

const examples = (calls: { path: string; line: number }[]) =>
  calls.slice(0, MAX_EXAMPLES).map(call => `${call.path}:${call.line}`).join(', ');
const list = (values: string[], max = 4) => values.slice(0, max).join(', ') + (values.length > max ? ` and ${values.length - max} more` : '');
const mentions = (text: string, field: string) => new RegExp(`\\b${field}\\b`).test(text);
// A where clause is often built a few lines above the call and passed in as a variable.
const LOOKBEHIND = 300;
const scopedBy = (call: Call, field: string) => mentions(call.args, field) || (/^\s*\{?\s*where\s*\}?\s*$|^\s*\w+\s*$/.test(call.args) && mentions(call.before, field));

function softDeleteRule(models: PrismaModel[], calls: Call[]): DiscoveredRule[] {
  const soft = models.filter(model => SOFT_DELETE_FIELDS.some(field => model.fields.has(field)));
  if (!soft.length) return [];
  const field = SOFT_DELETE_FIELDS.find(name => soft.some(model => model.fields.has(name)))!;
  const reads = calls.filter(call => soft.includes(call.model) && READS.has(call.op));
  const filtered = reads.filter(call => mentions(call.args, field));
  // A soft-delete column plus many deliberate filters is a convention even where admin reads legitimately skip it.
  if (!(filtered.length >= MIN_STRONG_USES || (filtered.length >= 3 && filtered.length / reads.length >= MIN_ADOPTION))) return [];
  return [makeRule({ source: 'CODE_PATTERN', confidence: filtered.length >= MIN_STRONG_USES ? 'HIGH' : 'MEDIUM',
    guideline: `${list(soft.map(model => model.name))} use soft delete (\`${field}\`). Reads of these models must leave out deleted rows (filter on \`${field}\`); a query without that filter returns records that were deleted.`,
    evidence: `${filtered.length} of ${reads.length} list/count reads on these models filter on ${field}, e.g. ${examples(filtered)}` })];
}

function ownerScopingRule(models: PrismaModel[], calls: Call[]): DiscoveredRule[] {
  const best = OWNER_FIELDS.map(field => {
    const owned = models.filter(model => model.fields.has(field));
    const relevant = calls.filter(call => owned.includes(call.model) && SCOPED_OPS.has(call.op) && !CROSS_OWNER_PATH.test(call.path));
    return { field, owned, relevant, scoped: relevant.filter(call => scopedBy(call, field)) };
  }).sort((a, b) => b.scoped.length - a.scoped.length)[0];
  // Many deliberate owner filters are a convention even where shared lookups and reference data dilute the share.
  const share = best ? best.scoped.length / best.relevant.length : 0;
  if (!best || best.scoped.length < 5 || share < (best.scoped.length >= 2 * MIN_STRONG_USES ? 0.4 : MIN_ADOPTION)) return [];
  return [makeRule({ source: 'CODE_PATTERN', confidence: best.scoped.length >= 15 ? 'HIGH' : 'MEDIUM',
    guideline: `Rows that belong to an owner (${list(best.owned.map(model => model.name))}) are read and changed with the owner in the query itself (\`where: { id, ${best.field} }\`). A query that finds such a row by id alone, or checks the owner only after fetching, can return or change another owner's data.`,
    evidence: `${best.scoped.length} of ${best.relevant.length} queries on these models outside admin/job code include ${best.field}, e.g. ${examples(best.scoped)}` })];
}

function definitions(files: DiscoveryFile[]): { name: string; path: string; line: number }[] {
  const pattern = /^\s*export\s+(?:async\s+)?function\s+(\w+)|^\s*export\s+const\s+(\w+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*(?::[^=]+)?=>|^def\s+(\w+)|^func\s+(\w+)/gm;
  return files.filter(file => !isTestPath(file.path)).flatMap(file => [...file.content.matchAll(pattern)].map(match =>
    ({ name: match[1] || match[2] || match[3] || match[4], path: file.path, line: lineOf(file.content, match.index!) })));
}

function callingFiles(files: DiscoveryFile[], name: string, definedIn: string): number {
  const call = new RegExp(`\\b${name}\\s*\\(`);
  return files.filter(file => file.path !== definedIn && !isTestPath(file.path) && call.test(file.content)).length;
}

function uniqueRaceRule(files: DiscoveryFile[], models: PrismaModel[], calls: Call[]): DiscoveredRule[] {
  const unique = models.filter(model => model.unique.length);
  const creates = calls.filter(call => unique.includes(call.model) && (call.op === 'create' || call.op === 'upsert'));
  const helper = definitions(files).filter(def => /^is\w*(Unique|Duplicate)\w*$/i.test(def.name))
    .map(def => ({ ...def, files: callingFiles(files, def.name, def.path) })).sort((a, b) => b.files - a.files)[0];
  const p2002 = files.filter(file => !isTestPath(file.path) && /P2002/.test(file.content)).length;
  if (!creates.length || (!helper?.files && p2002 < 2)) return [];
  const targets = list(unique.flatMap(model => model.unique.slice(0, 1).map(field => `${model.name}.${field}`)));
  const handler = helper?.files ? `the project's \`${helper.name}\`` : 'a duplicate-key (P2002) check';
  return [makeRule({ source: 'CODE_PATTERN', confidence: 'MEDIUM',
    guideline: `Models with unique constraints (${targets}) can collide when two requests create the same row at once. A find-then-create or create on them must handle the duplicate-key error with ${handler} and return the row that won, not fail with a 500 or overwrite it with defaults.`,
    evidence: helper?.files ? `${helper.name} is defined at ${helper.path}:${helper.line} and called from ${helper.files} files; ${creates.length} creates target these models`
      : `P2002 is handled in ${p2002} files; ${creates.length} creates target these models` })];
}

const HELPER_FAMILIES: { pattern: RegExp; guideline: (name: string) => string }[] = [
  { pattern: /timezone|time_?zone|^tz|tz$|dateonly|date_only|^today|nowin|localtime|zoned/i,
    guideline: name => `Date and time logic goes through \`${name}\` (the project's timezone/date helper) rather than the server clock's timezone or bare \`new Date()\` arithmetic. New date code that bypasses it can land on the wrong day.` },
  { pattern: /^(send|respond|reply)_?(success|error|ok|json|response|created|fail\w*)$|^(api|success|error|ok)_?response$/i,
    guideline: name => `API responses are built with \`${name}\`. A handler that builds its own response shape breaks clients that parse the shared envelope.` },
  { pattern: /^(with|run_?in)_?transaction$|^transactional$/i,
    guideline: name => `Multi-step writes run inside \`${name}\`. Related writes made outside it can leave partial data behind when one of them fails.` },
];

function helperRules(files: DiscoveryFile[]): DiscoveredRule[] {
  const defs = definitions(files);
  return HELPER_FAMILIES.flatMap(family => {
    const best = defs.filter(def => family.pattern.test(def.name)).map(def => ({ ...def, files: callingFiles(files, def.name, def.path) }))
      .sort((a, b) => b.files - a.files)[0];
    if (!best || best.files < MIN_HELPER_FILES) return [];
    return [makeRule({ source: 'CODE_PATTERN', confidence: best.files >= 15 ? 'HIGH' : 'MEDIUM', guideline: family.guideline(best.name),
      evidence: `${best.name} is defined at ${best.path}:${best.line} and called from ${best.files} files` })];
  });
}

const AUTH = /\b(authenticate\w*|requireAuth\w*|isAuthenticated|ensureAuth\w*|verifyToken|verifyJwt|protect|authMiddleware|requireUser|authorize\w*|requireRole\w*)\b/;

function routeAuthRule(files: DiscoveryFile[]): DiscoveredRule[] {
  const counts = new Map<string, number>();
  let routes = 0, protectedRoutes = 0;
  const open: { path: string; line: number }[] = [];
  for (const file of files.filter(item => !isTestPath(item.path) && /\.(c|m)?[jt]s$/.test(item.path))) {
    const fileWide = [...file.content.matchAll(/\b\w*(?:router|app)\.use\(\s*([^)]*)\)/gi)].map(match => AUTH.exec(match[1])?.[1]).find(Boolean);
    for (const match of file.content.matchAll(/\b\w*(?:router|app)\.(get|post|put|patch|delete)\s*\(\s*['"`]/gi)) {
      routes++;
      const auth = fileWide ?? AUTH.exec(argumentsAt(file.content, file.content.indexOf('(', match.index!)))?.[1];
      if (auth) { protectedRoutes++; counts.set(auth, (counts.get(auth) ?? 0) + 1); }
      else open.push({ path: file.path, line: lineOf(file.content, match.index!) });
    }
  }
  if (routes < 10 || protectedRoutes / routes < 0.7) return [];
  const name = [...counts].sort((a, b) => b[1] - a[1])[0][0];
  return [makeRule({ source: 'CODE_PATTERN', confidence: protectedRoutes / routes >= 0.9 ? 'HIGH' : 'MEDIUM',
    guideline: `Routes run authentication middleware (\`${name}\`), on the route or through router.use. A new route without it is open to anyone; flag it unless it is clearly meant to be public.`,
    evidence: `${protectedRoutes} of ${routes} routes are protected${open.length ? `; unprotected examples: ${examples(open)}` : ''}` })];
}

/** Conventions the codebase already follows almost everywhere, with counts as evidence. */
export function minePatternRules(files: DiscoveryFile[]): DiscoveredRule[] {
  const models = parsePrismaModels(files);
  const calls = prismaCalls(files, models);
  return [...ownerScopingRule(models, calls), ...softDeleteRule(models, calls), ...uniqueRaceRule(files, models, calls),
    ...routeAuthRule(files), ...helperRules(files)];
}
