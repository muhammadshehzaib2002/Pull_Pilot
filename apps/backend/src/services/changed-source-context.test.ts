import { describe, expect, it } from 'vitest';
import { changedSourceContext, CHANGED_SOURCE_CHAR_LIMIT } from './changed-source-context';
import { formatContextForPrompt } from './ai/context-prompt';

const diff = (path: string, line = 100) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -${line},1 +${line},1 @@\n-old\n+await mapper(value, index++);\n`;

describe('changed source context', () => {
  it('includes state outside a small diff hunk with exact source coordinates', () => {
    const lines = Array.from({ length: 200 }, () => '// background');
    lines[69] = 'let index = 0;'; lines[99] = 'await mapper(value, index++);';
    const result = changedSourceContext(diff('src/map.ts'), new Map([['src/map.ts', lines.join('\n')]]), ['src/map.ts'], 1);
    expect(result.excerpts[0].content).toContain('let index = 0;');
    expect(result.excerpts[0].startLine).toBe(1);
    const rendered = formatContextForPrompt({ files: [], droppedPaths: [], treeTruncated: false, incomplete: false,
      changedSource: result.excerpts }, 20000);
    expect(rendered).toContain('70: let index = 0;');
    expect(rendered).toContain('100: await mapper(value, index++);');
    expect(rendered).toContain('not inline anchors');
  });
  it('bounds large sources around the changed hunk and never invents partial source lines', () => {
    const lines = Array.from({ length: 2000 }, (_, i) => `const item${i} = ${i};`);
    lines[969] = 'let index = 0;';
    const result = changedSourceContext(diff('src/map.ts', 1000), new Map([['src/map.ts', lines.join('\n')]]), ['src/map.ts'], 1);
    expect(result.incomplete).toBe(true);
    expect(result.excerpts.some(f => f.content.includes('let index = 0;'))).toBe(true);
    expect(result.excerpts.reduce((n, f) => n + f.content.length, 0)).toBeLessThanOrEqual(CHANGED_SOURCE_CHAR_LIMIT);
    for (const f of result.excerpts) expect(f.content).toBe(lines.slice(f.startLine - 1, f.endLine).join('\n'));
    const huge = changedSourceContext(diff('src/map.ts', 1), new Map([['src/map.ts', 'x'.repeat(20000)]]), ['src/map.ts'], 1);
    expect(huge.excerpts).toEqual([]);
    expect(huge.incomplete).toBe(true);
  });
  it('excludes ignored/unavailable content and honors the selected file and shared rendering limits', () => {
    const sources = new Map([['src/a.ts', 'a'.repeat(8000)], ['src/b.ts', 'b'.repeat(8000)], ['secret.ts', 'PRIVATE']]);
    const result = changedSourceContext(diff('src/a.ts') + diff('src/b.ts') + diff('secret.ts'), sources, ['src/a.ts', 'src/b.ts'], 1);
    expect(result.fileCount).toBe(1); expect(result.incomplete).toBe(true);
    expect(result.excerpts.some(f => f.path === 'secret.ts')).toBe(false);
    const rendered = formatContextForPrompt({ files: [{ path: 'caller.ts', content: 'caller'.repeat(9000), reasons: ['caller'], hops: 1 }],
      droppedPaths: [], treeTruncated: false, incomplete: false, changedSource: result.excerpts, changedSourceIncomplete: true }, 12000);
    expect(rendered.length).toBeLessThanOrEqual(12000);
    expect(rendered).toContain('Changed-file source is partial');
    expect(rendered).not.toContain('PRIVATE');
    expect(changedSourceContext(diff('missing.ts'), new Map(), ['missing.ts'], 1).incomplete).toBe(true);
  });
});
