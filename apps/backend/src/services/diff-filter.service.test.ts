import { describe, it, expect } from 'vitest';
import { DiffFilterService } from './diff-filter.service';
import { AiPrConfig, DEFAULT_AIPR_CONFIG } from './config.service';
import { collectAddedLines } from './diff-lines';
import { reviewAnchors } from './ai/review-anchors';

describe('DiffFilterService', () => {
  it('returns no file chunks for empty or whitespace-only input', () => {
    expect(DiffFilterService.splitDiffByFile('')).toEqual([]);
    expect(DiffFilterService.splitDiffByFile(' \r\n\t')).toEqual([]);
    expect(DiffFilterService.splitDiffByFile('unrecognized nonempty diff')[0].filename).toBe('unknown');
  });
  const sampleDiff = `diff --git a/src/index.ts b/src/index.ts
index 1234567..89abcdef 100644
--- a/src/index.ts
+++ b/src/index.ts
@@ -1,3 +1,4 @@
+console.log('hello');
 
diff --git a/dist/bundle.js b/dist/bundle.js
index 1111111..2222222 100644
--- a/dist/bundle.js
+++ b/dist/bundle.js
@@ -1 +1 @@
-var a=1;
+var a=2;

diff --git a/package-lock.json b/package-lock.json
index 3333333..4444444 100644
--- a/package-lock.json
+++ b/package-lock.json
@@ -1,3 +1,3 @@
 "version": "1.0.0"
`;

  it('splits unified diff into per-file chunks', () => {
    const chunks = DiffFilterService.splitDiffByFile(sampleDiff);
    expect(chunks).toHaveLength(3);
    expect(chunks[0].filename).toBe('src/index.ts');
    expect(chunks[1].filename).toBe('dist/bundle.js');
    expect(chunks[2].filename).toBe('package-lock.json');
  });

  it.each([
    [String.raw`"a/src/caf\303\251.ts" "b/src/caf\303\251.ts"`, 'src/café.ts'],
    [String.raw`"a/src/\360\237\232\200.ts" "b/src/\360\237\232\200.ts"`, 'src/🚀.ts'],
    [String.raw`a/old.ts "b/src/caf\303\251.ts"`, 'src/café.ts'],
    [String.raw`"a/src/caf\303\251.ts" b/new.ts`, 'new.ts'],
    [String.raw`"a/src/café\tname.ts" "b/src/café\tname.ts"`, 'src/café\tname.ts'],
    [String.raw`"a/a\"b\\c\n.ts" "b/a\"b\\c\n.ts"`, 'a"b\\c\n.ts'],
    ['a/src/my file.ts b/src/my file.ts', 'src/my file.ts'],
  ])('decodes the Git destination path in %s', (header, filename) => {
    const diff = `diff --git ${header}\n@@ -0,0 +10 @@\n+changed();`;
    expect(DiffFilterService.splitDiffByFile(diff)).toEqual([{ filename, content: diff }]);
    expect(collectAddedLines(diff)).toEqual([{ filename, lineNumber: 10, text: 'changed();' }]);
  });

  it('keeps quoted files separate from ordinary neighbors and applies ignores to decoded paths', () => {
    const quoted = String.raw`diff --git "a/private/caf\303\251.ts" "b/private/caf\303\251.ts"` + '\n@@ -0,0 +1 @@\n+privateSource();';
    const before = 'diff --git a/src/before.ts b/src/before.ts\n@@ -0,0 +1 @@\n+before();';
    const after = 'diff --git a/src/after.ts b/src/after.ts\n@@ -0,0 +1 @@\n+after();';
    const diff = [before, quoted, after].join('\n');
    expect(DiffFilterService.splitDiffByFile(diff).map(chunk => chunk.filename)).toEqual(['src/before.ts', 'private/café.ts', 'src/after.ts']);
    const filtered = DiffFilterService.filterDiff(diff, { ...DEFAULT_AIPR_CONFIG, ignore: ['private/café.ts'] });
    expect(filtered.ignoredFiles).toEqual(['private/café.ts']);
    expect(filtered.includedFiles).toEqual(['src/before.ts', 'src/after.ts']);
    expect(filtered.filteredDiff).not.toContain('privateSource');
    expect(collectAddedLines(filtered.filteredDiff).map(line => line.filename)).toEqual(['src/before.ts', 'src/after.ts']);
  });

  it('builds verified comment anchors with the decoded original filename', () => {
    const diff = String.raw`diff --git "a/src/caf\303\251.ts" "b/src/caf\303\251.ts"` + '\n@@ -0,0 +12 @@\n+changed();';
    expect([...reviewAnchors(diff).values()]).toEqual([
      expect.objectContaining({ filePath: 'src/café.ts', lineNumber: 12, text: 'changed();' }),
    ]);
  });

  it('handles CRLF headers and isolates malformed quoted headers from neighboring files', () => {
    const header = String.raw`diff --git "a/caf\303\251.ts" "b/caf\303\251.ts"`;
    expect(DiffFilterService.splitDiffByFile(header + '\r\n@@ -0,0 +1 @@\r\n+x')[0].filename).toBe('café.ts');
    const diff = 'diff --git a/good.ts b/good.ts\n@@ -0,0 +1 @@\n+good();\n' +
      String.raw`diff --git "a/bad\q.ts" "b/bad\q.ts"` + '\n@@ -0,0 +1 @@\n+unknown();';
    const chunks = DiffFilterService.splitDiffByFile(diff);
    expect(chunks.map(chunk => chunk.filename)).toEqual(['good.ts', 'unknown']);
    expect(chunks[0].content).not.toContain('unknown();');
  });

  it('filters out ignored files according to config', () => {
    const config: AiPrConfig = {
      ...DEFAULT_AIPR_CONFIG,
      ignore: ['dist/**', 'package-lock.json'],
    };

    const { filteredDiff, ignoredFiles, includedFiles } = DiffFilterService.filterDiff(sampleDiff, config);

    expect(ignoredFiles).toContain('dist/bundle.js');
    expect(ignoredFiles).toContain('package-lock.json');
    expect(includedFiles).toEqual(['src/index.ts']);
    expect(filteredDiff).toContain('src/index.ts');
    expect(filteredDiff).not.toContain('dist/bundle.js');
    expect(filteredDiff).not.toContain('package-lock.json');
  });

  it('enforces min_severity threshold', () => {
    expect(DiffFilterService.isSeverityMet('low', 'low')).toBe(true);
    expect(DiffFilterService.isSeverityMet('low', 'medium')).toBe(false);
    expect(DiffFilterService.isSeverityMet('medium', 'medium')).toBe(true);
    expect(DiffFilterService.isSeverityMet('high', 'medium')).toBe(true);
    expect(DiffFilterService.isSeverityMet('critical', 'high')).toBe(true);
    expect(DiffFilterService.isSeverityMet('high', 'critical')).toBe(false);
  });

  it('handles uppercase severities emitted by the AI model', () => {
    expect(DiffFilterService.isSeverityMet('CRITICAL', 'critical')).toBe(true);
    expect(DiffFilterService.isSeverityMet('HIGH', 'critical')).toBe(false);
    expect(DiffFilterService.isSeverityMet('CRITICAL', 'high')).toBe(true);
    expect(DiffFilterService.isSeverityMet('INFO', 'low')).toBe(false);
    expect(DiffFilterService.isSeverityMet('INFO', 'info')).toBe(true);
  });

  it('only lets CRITICAL findings through a critical threshold', () => {
    // Regression: min_severity: critical used to be unreachable, so users got
    // zero findings with no error. Every level below CRITICAL must be filtered.
    for (const level of ['HIGH', 'MEDIUM', 'LOW', 'INFO']) {
      expect(DiffFilterService.isSeverityMet(level, 'critical')).toBe(false);
    }
    expect(DiffFilterService.isSeverityMet('CRITICAL', 'critical')).toBe(true);
  });

  it('treats an unrecognised severity as INFO instead of dropping it at the default threshold', () => {
    // Previously unknown values ranked 0 and passed min_severity: low.
    // Keeping them at INFO keeps them visible when the threshold is lowered.
    expect(DiffFilterService.isSeverityMet('WAT', 'info')).toBe(true);
    expect(DiffFilterService.isSeverityMet('WAT', 'low')).toBe(false);
  });

  it('handles synonyms the model may emit', () => {
    expect(DiffFilterService.isSeverityMet('blocker', 'critical')).toBe(true);
    expect(DiffFilterService.isSeverityMet('nit', 'info')).toBe(true);
  });

  it('augments prompt with repository guidelines', () => {
    const config: AiPrConfig = {
      ...DEFAULT_AIPR_CONFIG,
      guidelines: ['Use strict camelCase', 'Avoid any keyword'],
    };

    const prompt = DiffFilterService.augmentPromptWithGuidelines('Base prompt', config);
    expect(prompt).toContain('Base prompt');
    expect(prompt).toContain('1. Use strict camelCase');
    expect(prompt).toContain('2. Avoid any keyword');
  });
});
