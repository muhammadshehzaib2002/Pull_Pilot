import { describe, expect, it } from 'vitest';
import { lookupDefinitions, parseSymbol, type SourceReader } from './definition-lookup';

const repo = (files: Record<string, string>, preferredPaths: string[] = []): SourceReader & { reads: string[] } => {
  const reads: string[] = [];
  return { paths: Object.keys(files), preferredPaths, reads, read: async path => { reads.push(path); return files[path] ?? null; } };
};

describe('parseSymbol', () => {
  it.each([
    ['Plugin::getAll', { owner: 'Plugin', member: 'getAll' }],
    ['Plugin::getAll()', { owner: 'Plugin', member: 'getAll' }],
    ['request.body_stream', { owner: 'request', member: 'body_stream' }],
    ['App\\Models\\Plugin::getAll', { owner: 'Plugin', member: 'getAll' }],
    ['$this->read', { member: 'read' }],
    ['self::check', { member: 'check' }],
    ['a b', undefined],
    ['host_to_ip', { member: 'host_to_ip' }],
  ])('%s', (name, expected) => expect(parseSymbol(name)).toEqual(expected));
});

describe('lookupDefinitions', () => {
  it('finds a PHP static method through the file named after its class', async () => {
    const source = repo({
      'objects/plugins.json.php': '<?php\n$rows = Plugin::getAll();\n',
      'objects/plugin.php': '<?php\nclass Plugin extends ObjectYPT {\n  public static function getAll() {\n    $rows = [];\n    return $rows;\n  }\n  function other() {}\n}\n',
    });
    const [hit] = await lookupDefinitions([{ name: 'Plugin::getAll' }], source);
    expect(hit).toEqual({ symbol: 'Plugin::getAll', path: 'objects/plugin.php', startLine: 3, side: 'head',
      content: '  public static function getAll() {\n    $rows = [];\n    return $rows;\n  }' });
  });

  it.each([
    ['lib/handler.rb', 'class Handler\n  def body_stream\n    @request.body\n  end\n\n  def other; end\nend\n', 'Handler#body_stream', 2, '  def body_stream\n    @request.body\n  end'],
    ['src/read.rs', 'pub struct Reader;\nimpl Reader {\n    pub fn decode_band(d: &[u8]) -> u8 {\n        d[0]\n    }\n}\n', 'decode_band', 3, '    pub fn decode_band(d: &[u8]) -> u8 {\n        d[0]\n    }'],
    ['src/util.c', '#include <x.h>\nstatic int parse_len(const char *p,\n                     size_t n)\n{\n  return n;\n}\n', 'parse_len', 2, 'static int parse_len(const char *p,\n                     size_t n)\n{\n  return n;\n}'],
    ['src/Css.cs', 'public class Css\n{\n    protected static string DecodeCss(string css)\n    {\n        return css;\n    }\n}\n', 'DecodeCss', 3, '    protected static string DecodeCss(string css)\n    {\n        return css;\n    }'],
    ['pkg/net.py', 'import socket\n\ndef host_to_ip(host):\n    return socket.gethostbyname(host)\n\nx = 1\n', 'host_to_ip', 3, 'def host_to_ip(host):\n    return socket.gethostbyname(host)\n'],
    ['srv/limit.go', 'package srv\n\nfunc (s *Server) Allow(n int) bool {\n\treturn n < s.max\n}\n', 'Server.Allow', 3, 'func (s *Server) Allow(n int) bool {\n\treturn n < s.max\n}'],
    ['src/Mask.java', 'class Mask {\n  private String maskConfigValue(String k, String v) {\n    return v;\n  }\n}\n', 'maskConfigValue', 2, '  private String maskConfigValue(String k, String v) {\n    return v;\n  }'],
    ['src/auth.ts', 'export async function checkAccess(user: User): Promise<boolean> {\n  return user.admin;\n}\n', 'checkAccess', 1, 'export async function checkAccess(user: User): Promise<boolean> {\n  return user.admin;\n}'],
  ])('finds a definition in %s', async (path, text, name, line, content) => {
    const [hit] = await lookupDefinitions([{ name }], repo({ [path]: text }, [path]));
    expect(hit).toMatchObject({ path, startLine: line, content });
  });

  it('does not take a call or a return statement for a definition', async () => {
    const source = repo({ 'a.java': 'class A {\n  void run() {\n    return compute(x);\n  }\n}\n', 'b.c': 'int main() {\n  return parse_len(p, n);\n}\n' }, ['a.java', 'b.c']);
    expect(await lookupDefinitions([{ name: 'compute' }, { name: 'parse_len' }], source)).toEqual([]);
  });

  it('prefers a hinted file and falls back to the owner type when the member is inherited', async () => {
    const source = repo({ 'x/Plugin.php': '<?php\nclass Plugin extends Base {\n  public $name;\n}\n', 'y/other.php': '<?php\nfunction getAll() {}\n' });
    const [hit] = await lookupDefinitions([{ name: 'Plugin::getAll' }], source);
    expect(hit).toMatchObject({ path: 'x/Plugin.php', startLine: 2 });
  });

  it.each([
    ['objects/plugin.php', '<?php\nclass Plugin extends ObjectYPT {\n  public $name;\n}\n', 'objects/Object.php',
      '<?php\nabstract class ObjectYPT {\n  public static function getAll() {\n    return [];\n  }\n}\n', 'Plugin::getAll', 3],
    ['app/models/user.rb', 'class User < Record\nend\n', 'app/models/record.rb', 'class Record\n  def self.find_all\n    []\n  end\nend\n', 'User.find_all', 2],
    ['src/Child.cs', 'public class Child : BaseNode\n{\n}\n', 'src/BaseNode.cs', 'public class BaseNode\n{\n    public static int Count()\n    {\n        return 1;\n    }\n}\n', 'Child.Count', 3],
    ['pkg/child.py', 'class Child(Base):\n    pass\n', 'pkg/base.py', 'class Base:\n    def load(self):\n        return 1\n', 'Child.load', 2],
  ])('finds an inherited member through the base type of %s', async (owner, ownerText, basePath, baseText, name, line) => {
    const [hit] = await lookupDefinitions([{ name }], repo({ [owner]: ownerText, [basePath]: baseText, 'other/x.php': '<?php' }));
    expect(hit).toMatchObject({ path: basePath, startLine: line });
  });

  it('stays within the read, excerpt and byte limits', async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 20; i++) files[`f${i}.py`] = 'x = 1\n';
    const source = repo(files, Object.keys(files));
    expect(await lookupDefinitions([{ name: 'missing' }], source, { maxReads: 5 })).toEqual([]);
    expect(source.reads).toHaveLength(5);
    const long = repo({ 'big.py': 'def big():\n' + '    x = 1\n'.repeat(500) }, ['big.py']);
    const [hit] = await lookupDefinitions([{ name: 'big' }], long, { maxLinesPerExcerpt: 10, maxBytes: 60 });
    expect(hit.content.split('\n').length).toBeLessThanOrEqual(10);
    expect(Buffer.byteLength(hit.content)).toBeLessThanOrEqual(60);
    expect(await lookupDefinitions([{ name: 'a' }, { name: 'b' }], repo({ 'm.py': 'def a():\n  pass\ndef b():\n  pass\n' }, ['m.py']), { maxExcerpts: 1 })).toHaveLength(1);
  });

  it('treats an unreadable file as absent', async () => {
    const source: SourceReader = { paths: ['a.py'], preferredPaths: ['a.py'], read: async () => { throw new Error('gone'); } };
    expect(await lookupDefinitions([{ name: 'a' }], source)).toEqual([]);
  });
});
