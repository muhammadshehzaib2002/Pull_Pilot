import { describe, expect, it, vi } from 'vitest';
import { definitionContextFiles, isDefinitionCandidate } from './definition-context';

const diff = (path: string, lines: string[]) =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,${lines.length} +1,${lines.length} @@\n${lines.join('\n')}\n`;

function reader(sources: Record<string, string>) {
  return vi.fn(async (path: string) => sources[path] ?? null);
}

describe('definitionContextFiles', () => {
  const sources = {
    'src/a.php': '<?php\nfunction localHelper() {}\nlocalHelper();\nRepo::find(1);\n',
    'src/repo.php': '<?php\nclass Repo {\n  public static function find($id) {}\n}\n',
    'lib/send_mail.php': '<?php\nfunction send_mail($to) {}\n',
    'lib/send_mail.rb': 'def send_mail(to)\nend\n',
  };
  const input = (over: Partial<Parameters<typeof definitionContextFiles>[0]> = {}) => ({
    diff: diff('src/a.php', ['+localHelper();', '+Repo::find(1);', '+send_mail($to);']),
    changedPaths: ['src/a.php'], paths: Object.keys(sources), read: reader(sources), maxFiles: 5, ...over,
  });

  it('adds defining files in the change language, never the changed file itself', async () => {
    const result = await definitionContextFiles(input());
    expect(result.files.map(file => [file.path, file.reasons[0]])).toEqual([
      ['src/repo.php', 'defines `Repo::find`, called in the change (matched by name, not by import)'],
      ['lib/send_mail.php', 'defines `send_mail`, called in the change (matched by name, not by import)'],
    ]);
    expect(result.files[0].content).toBe(sources['src/repo.php']);
  });

  it('reads nothing without a free slot or a called name', async () => {
    const read = reader(sources);
    expect(await definitionContextFiles(input({ read, maxFiles: 0 }))).toEqual({ files: [], dropped: [] });
    expect(await definitionContextFiles(input({ read, diff: diff('src/a.php', ['+if (isset($x)) {}']) }))).toEqual({ files: [], dropped: [] });
    expect(read).not.toHaveBeenCalled();
  });

  it('lists files beyond the slot or byte limit as dropped', async () => {
    expect(await definitionContextFiles(input({ maxFiles: 1 }))).toMatchObject({ dropped: ['lib/send_mail.php'] });
    const tight = await definitionContextFiles(input({ maxBytes: Buffer.byteLength(sources['src/repo.php']) }));
    expect(tight.files.map(file => file.path)).toEqual(['src/repo.php']);
    expect(tight.dropped).toEqual(['lib/send_mail.php']);
  });

  it('treats a failed read as a missing file', async () => {
    const read = vi.fn(async (path: string) => {
      if (path === 'src/repo.php') throw new Error('timeout');
      return sources[path as keyof typeof sources] ?? null;
    });
    const result = await definitionContextFiles(input({ read }));
    expect(result.files.map(file => file.path)).toEqual(['lib/send_mail.php']);
  });
});

describe('isDefinitionCandidate', () => {
  it('accepts name-lookup languages under the import-graph path and size policy', () => {
    expect(isDefinitionCandidate('objects/plugin.php', 100)).toBe(true);
    expect(isDefinitionCandidate('include/io.h', 100)).toBe(true);
    expect(isDefinitionCandidate('vendor/lib/plugin.php', 100)).toBe(false);
    expect(isDefinitionCandidate('.github/x.rb', 100)).toBe(false);
    expect(isDefinitionCandidate('src/big.rs', 10_000_000)).toBe(false);
    expect(isDefinitionCandidate('src/app.ts', 100)).toBe(false);
    expect(isDefinitionCandidate('README', 100)).toBe(false);
  });
});
