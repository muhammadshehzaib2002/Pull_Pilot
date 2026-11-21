import { describe, expect, it } from 'vitest';
import { calledSymbols, nameLookupLanguage } from './called-symbols';

const diffFor = (path: string, lines: string[]) =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,${lines.length} +1,${lines.length} @@\n${lines.join('\n')}\n`;
const names = (path: string, lines: string[]) => calledSymbols(diffFor(path, lines), [path]).map(symbol => symbol.name);

describe('calledSymbols', () => {
  it('reads PHP static, instance and constructor calls from changed and nearby lines', () => {
    expect(names('objects/plugins.json.php', [
      ' $row = Plugin::getAll();',
      ' if (!User::isAdmin()) {',
      '-        if (isset($row[$key][\'object_data\'])) {',
      '+        if (!empty($row[$key]->installedPlugin[\'object_data\'])) {',
      '+            $obj->sanitizeRow($row, count($row));',
      '+            $log = new \\App\\AuditLog("Plugin::fake()");',
      '+            render_json($row); // Hidden::call()',
    ])).toEqual(['AuditLog', 'render_json', 'sanitizeRow', 'Plugin::getAll', 'User::isAdmin']);
  });

  it('skips definitions on changed lines, $this receivers keep the method', () => {
    expect(names('src/a.php', ['+function helper($x) {', '+    return $this->load($x);', '+}'])).toEqual(['load']);
  });

  it('reads Ruby calls with and without parentheses', () => {
    expect(names('app/models/user.rb', [
      '+  def admin?',
      '+    Role.find_by name: "admin"',
      '+    token = Session.new(user)',
      '+    user.valid?(scope) && verify_token!(token)',
      '+    items.each { |i| puts i }  # Comment.call',
    ])).toEqual(['Role.find_by', 'Session', 'verify_token', 'valid']);
  });

  it('reads Rust paths, methods and user macros but not std or common helpers', () => {
    expect(names('src/auth.rs', [
      '+#[derive(Debug)]',
      '+fn check(token: &str) -> Result<(), Error> {',
      '+    let claims = jwt::decode::<Claims>(token).map_err(Error::from)?;',
      '+    let session = Session::new(claims.sub.clone());',
      '+    let band = BandRef::Data(buf);',
      '+    std::fs::read_to_string(path).unwrap();',
      '+    T::check_owner(info)?; SPACES.iter().chain(LIMITS.rescale(2));',
      '+    ensure_scope!(session, "admin");',
      '+    println!("{}", validate_claims(&claims));',
    ])).toEqual(['jwt::decode', 'Session', 'BandRef', 'check_owner', 'ensure_scope', 'validate_claims', 'rescale']);
  });

  it('reads C calls but not declarations, keywords or libc', () => {
    expect(names('src/parse.c', [
      '+static int parse_header(const char *buf, size_t len) {',
      '+    if (len < HEADER_MIN) return parse_error(ctx);',
      '+    memcpy(out, buf, sizeof(*out));',
      '+    return checked_read(ctx->stream, len);',
      '+#include "parse.h"',
    ])).toEqual(['parse_error', 'checked_read']);
  });

  it('reads C++ qualified calls', () => {
    expect(names('src/session.cpp', ['+    auto s = SessionStore::lookup(id);', '+    std::move(s);'])).toEqual(['SessionStore::lookup']);
  });

  it('reads C# static calls and generics but not framework types or LINQ', () => {
    expect(names('Controllers/UserController.cs', [
      '+    public IActionResult Get(int id) {',
      '+        var user = UserService.FindById<User>(id);',
      '+        var names = users.Where(u => u.Active).Select(u => u.Name).ToList();',
      '+        Console.WriteLine(string.Format("{0}", id));',
      '+        foreach (var role in LoadRoles(user)) { }',
      '+        return Authorize(user) ? Ok(user) : Forbid();',
    ])).toEqual(['UserService.FindById', 'LoadRoles', 'Authorize', 'Ok', 'Forbid']);
  });

  it('caps the symbol count and ignores languages the import graph handles', () => {
    const many = Array.from({ length: 20 }, (_, i) => `+    call_${i}($x);`);
    expect(calledSymbols(diffFor('a.php', many), ['a.php'])).toHaveLength(12);
    expect(calledSymbols(diffFor('a.ts', ['+  Plugin.getAll();']), ['a.ts'])).toEqual([]);
    expect(calledSymbols(diffFor('a.php', ['+  helper();']), ['b.php'])).toEqual([]);
    expect(nameLookupLanguage('x.py')).toBeUndefined();
    expect(nameLookupLanguage('x.hpp')).toBe('c');
  });
});
