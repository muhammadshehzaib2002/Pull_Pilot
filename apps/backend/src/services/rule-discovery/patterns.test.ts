import { describe, expect, it } from 'vitest';
import { minePatternRules, parsePrismaModels } from './patterns';
import type { DiscoveryFile } from './types';

const schema: DiscoveryFile = { path: 'prisma/schema.prisma', content: [
  'model User {', '  id String @id', '  email String @unique', '  deletedAt DateTime?', '}',
  'model Note {', '  id String @id', '  userId String', '  body String', '  @@unique([userId, body])', '}',
  'model Plan {', '  id String @id', '  name String', '}',
].join('\n') };
const file = (path: string, lines: string[]): DiscoveryFile => ({ path, content: lines.join('\n') });
const repeat = (count: number, line: (index: number) => string) => Array.from({ length: count }, (_, index) => line(index));
const kinds = (files: DiscoveryFile[]) => minePatternRules(files).map(rule => rule.guideline.split(' ').slice(0, 3).join(' '));

describe('code-pattern conventions', () => {
  it('parses Prisma models, fields and unique constraints', () => {
    const [user, note] = parsePrismaModels([schema]);
    expect(user).toMatchObject({ name: 'User', accessor: 'user', unique: ['email'] });
    expect(user.fields.has('deletedAt')).toBe(true);
    expect(note.unique).toEqual(['userId+body']);
  });

  it('learns soft delete when most reads filter it, citing counts and examples', () => {
    const reads = file('src/services/user.service.ts', [...repeat(4, () => 'prisma.user.findMany({ where: { deletedAt: null } });'), 'prisma.user.count({});']);
    const [rule] = minePatternRules([schema, reads]);
    expect(rule.guideline).toContain('User use soft delete (`deletedAt`)');
    expect(rule.evidence).toMatch(/^4 of 5 list\/count reads .* e\.g\. src\/services\/user\.service\.ts:1, src\/services\/user\.service\.ts:2/);
    expect(rule.confidence).toBe('MEDIUM');
  });

  it('learns soft delete from many deliberate filters even when admin reads lower the share', () => {
    const reads = file('src/services/user.service.ts', [...repeat(10, () => 'prisma.user.findMany({ where: { deletedAt: null } });'), ...repeat(20, () => 'prisma.user.count({});')]);
    expect(minePatternRules([schema, reads])[0]).toMatchObject({ confidence: 'HIGH' });
  });

  it('claims nothing without a soft-delete column or with too few filters', () => {
    const plain = { ...schema, content: schema.content.replace('  deletedAt DateTime?\n', '') };
    const reads = file('src/a.ts', repeat(5, () => 'prisma.user.findMany({ where: { deletedAt: null } });'));
    expect(kinds([plain, reads])).toEqual([]);
    expect(kinds([schema, file('src/a.ts', ['prisma.user.findMany({ where: { deletedAt: null } });', ...repeat(4, () => 'prisma.user.count({});')])])).toEqual([]);
  });

  it('learns owner scoping, counts a where clause built just above the call, and leaves admin code out', () => {
    const service = file('src/services/note.service.ts', [
      ...repeat(4, () => 'prisma.note.findFirst({ where: { id, userId } });'),
      'const where = { id, userId: req.user.id };', 'await prisma.note.findMany({ where });',
    ]);
    const admin = file('src/services/admin/note.admin.ts', repeat(20, () => 'prisma.note.findMany({});'));
    const [rule] = minePatternRules([schema, service, admin]);
    expect(rule.guideline).toContain('with the owner in the query itself (`where: { id, userId }`)');
    expect(rule.evidence).toMatch(/^5 of 5 queries on these models outside admin\/job code include userId/);
  });

  it('claims no owner scoping when most user-facing queries skip the owner', () => {
    expect(kinds([schema, file('src/services/note.service.ts', [...repeat(5, () => 'prisma.note.findFirst({ where: { id, userId } });'),
      ...repeat(10, () => 'prisma.note.findFirst({ where: { id } });')])])).toEqual([]);
  });

  it('learns duplicate-row handling only when the project already handles the duplicate error', () => {
    const helper = file('src/utils/prismaErrors.ts', ['export function isUniqueConstraintError(error: unknown) { return false; }']);
    const callers = repeat(2, index => file(`src/services/s${index}.ts`, ['if (isUniqueConstraintError(error)) return existing;', 'await prisma.note.create({ data });']));
    const [rule] = minePatternRules([schema, helper, ...callers]);
    expect(rule.guideline).toContain("handle the duplicate-key error with the project's `isUniqueConstraintError`");
    expect(rule.evidence).toContain('defined at src/utils/prismaErrors.ts:1 and called from 2 files');
    expect(kinds([schema, file('src/services/s.ts', ['await prisma.note.create({ data });'])])).toEqual([]);
  });

  it('learns route authentication from route arguments and router.use', () => {
    const routes = file('src/routes/note.routes.ts', ['router.use(authenticate);', ...repeat(9, index => `router.get('/n${index}', handler);`)]);
    const open = file('src/routes/public.routes.ts', ["router.post('/login', login);"]);
    const [rule] = minePatternRules([routes, open]);
    expect(rule.guideline).toContain('Routes run authentication middleware (`authenticate`)');
    expect(rule.evidence).toBe('9 of 10 routes are protected; unprotected examples: src/routes/public.routes.ts:1');
    expect(kinds([routes])).toEqual([]); // nine routes are too few to call it a convention
    expect(kinds([file('src/routes/a.ts', repeat(10, index => `router.get('/a${index}', handler);`))])).toEqual([]);
  });

  it('learns a widely used timezone helper and ignores one used in too few files', () => {
    const helper = file('src/services/settings.ts', ['export async function getCachedTimezone() { return "UTC"; }']);
    const users = (count: number) => repeat(count, index => file(`src/services/u${index}.ts`, ['const zone = await getCachedTimezone();']));
    const [rule] = minePatternRules([helper, ...users(5)]);
    expect(rule.guideline).toContain('Date and time logic goes through `getCachedTimezone`');
    expect(kinds([helper, ...users(4)])).toEqual([]);
  });

  it('does not count test files as evidence', () => {
    const tests = file('src/__tests__/user.test.ts', repeat(20, () => 'prisma.user.findMany({ where: { deletedAt: null } });'));
    expect(kinds([schema, tests])).toEqual([]);
  });
});
