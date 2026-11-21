/**
 * Names the functions and types a diff calls, for languages whose imports the context graph cannot resolve.
 *
 * In PHP, Ruby, Rust, C/C++ and C# a change often calls code from another file with no import line to
 * follow (`Plugin::getAll()`, `require_once` of a computed path, a C header). The called names are the next
 * best lead. Extraction is line-based text matching, so it can miss calls or pick up a same-named local; the
 * names only steer a bounded definition search and never become findings.
 */
import { DiffFilterService } from './diff-filter.service';
import { languageOf, type SymbolRequest } from './ai/definition-lookup';

type Language = NonNullable<ReturnType<typeof languageOf>>;

/** Languages whose related files are found by called names instead of imports. */
export const NAME_LOOKUP_LANGUAGES: ReadonlySet<Language> = new Set<Language>(['php', 'ruby', 'rust', 'c', 'csharp']);

export function nameLookupLanguage(path: string): Language | undefined {
  const language = languageOf(path);
  return language && NAME_LOOKUP_LANGUAGES.has(language) ? language : undefined;
}

export const MAX_CALLED_SYMBOLS = 12;

// Control flow and keywords that look like calls (`if (`, `sizeof(`), in any of the languages.
const KEYWORDS = new Set(('if else elseif elif for foreach while do switch case return catch try throw new delete sizeof '
  + 'typeof alignof decltype match loop when unless until and or not function fn def defined await yield assert echo '
  + 'print isset empty unset list array die exit include require include_once require_once lambda proc super self '
  + 'this static parent using lock fixed nameof default checked unchecked goto struct enum union impl where as in is '
  + 'let var const mut ref out params base operator template typename').split(' '));

// Builtins and standard-library calls whose definitions are not in the repository.
const BUILTINS: Record<Language, Set<string>> = {
  php: new Set(('count strlen implode explode sprintf printf trim rtrim ltrim intval floatval strval boolval in_array '
    + 'is_array is_string is_numeric is_int is_null is_object is_bool is_callable substr strpos stripos strtolower '
    + 'strtoupper ucfirst lcfirst date time strtotime file_exists file_get_contents file_put_contents dirname basename '
    + 'realpath define function_exists method_exists class_exists header urlencode urldecode rawurlencode '
    + 'base64_encode base64_decode md5 sha1 hash serialize unserialize var_dump print_r error_log round floor ceil min '
    + 'max abs number_format uniqid rand mt_rand random_int addslashes stripslashes nl2br htmlspecialchars htmlentities '
    + 'gettype get_class compact extract call_user_func call_user_func_array sort ksort usort is_dir mkdir unlink fopen '
    + 'fclose fwrite fread').split(' ')),
  ruby: new Set(('puts print p pp raise fail attr_accessor attr_reader attr_writer private protected public each '
    + 'each_with_index map flat_map select reject find detect any all none count sum sort sort_by group_by first last '
    + 'nil present blank to_s to_i to_f to_a to_h to_sym inspect freeze dup send respond_to is_a kind_of instance_of key '
    + 'fetch merge join split strip gsub sub tap then format sprintf block_given render redirect_to params call '
    + 'start_with end_with size length include downcase upcase').split(' ')),
  rust: new Set(('Some Ok Err None println print eprintln eprint format vec panic assert_eq assert_ne debug_assert '
    + 'write writeln matches todo unimplemented unreachable dbg unwrap expect unwrap_or unwrap_or_else unwrap_or_default '
    + 'clone into from to_string to_owned as_ref as_mut as_str iter iter_mut into_iter map and_then ok_or ok_or_else '
    + 'map_err collect len is_empty push insert get get_mut contains remove extend filter cloned copied is_some is_none '
    + 'is_ok is_err borrow borrow_mut with_capacity hash fmt eq cmp partial_cmp next keys values filter_map flat_map '
    + 'contains_key entry or_insert or_default chain take skip zip enumerate rev any all find position count fold '
    + 'split split_at split_at_mut split_first starts_with ends_with strip_prefix strip_suffix trim lines chars bytes '
    + 'parse as_bytes as_slice as_deref to_vec retain sort sort_by truncate drain pop join clamp read read_exact '
    + 'write_all flush').split(' ')),
  c: new Set(('printf fprintf sprintf snprintf vsnprintf puts malloc calloc realloc free memcpy memmove memset memcmp '
    + 'strlen strnlen strcmp strncmp strcpy strncpy strcat strncat strchr strrchr strstr strdup atoi atol strtol strtoul '
    + 'abort fopen fclose fread fwrite fgets perror static_cast dynamic_cast reinterpret_cast const_cast offsetof '
    + 'va_start va_end va_arg push_back emplace_back size begin end c_str data make_shared make_unique move forward '
    + 'reset find erase clear likely unlikely').split(' ')),
  csharp: new Set(('ToString Equals GetHashCode GetType Any All Where Select SelectMany First FirstOrDefault Single '
    + 'SingleOrDefault Last ToList ToArray ToDictionary Count Sum Max Min OrderBy OrderByDescending GroupBy Add AddRange '
    + 'Remove Contains ContainsKey TryGetValue Format Join Concat Split Trim Substring Replace StartsWith EndsWith '
    + 'IsNullOrEmpty IsNullOrWhiteSpace ConfigureAwait Dispose WriteLine Parse TryParse IndexOf IndexOfAny ToLower '
    + 'ToUpper ToLowerInvariant ToUpperInvariant Append AppendLine').split(' ')),
  python: new Set(), go: new Set(), jvm: new Set(), js: new Set(),
};

// Standard namespaces and types: a call through them is not repository code.
const STANDARD_OWNERS = new Set(('std core alloc boost System Microsoft String string Math Console Task Convert Guid '
  + 'DateTime DateTimeOffset TimeSpan Enumerable Array List Dictionary Encoding Path File Directory Environment Debug '
  + 'Trace Regex StringBuilder Int32 Int64 Object object Activator Interlocked Thread Marshal BitConverter Vec Box Rc '
  + 'Arc HashMap HashSet BTreeMap Option Result Mutex RefCell Kernel JSON Time Date Hash Integer Float Rails').split(' '));

// A name followed by `(`, optionally through generics (`Get<User>(`, `parse::<u8>(`) or a Rust macro `!`.
const CALL = /([A-Za-z_]\w*)([?!]?)\s*(?:(?:::)?<[\w\s,.:<>[\]?&']*>\s*)?\(/g;
// Ruby calls a method without parentheses: `Plugin.get_all`, `User.find_by name: x`.
const RUBY_OWNER_CALL = /\b([A-Z]\w*)\.([a-z_]\w*)[?!]?/g;
const QUALIFIER = /((?:\$?[A-Za-z_\\][\w\\]*\s*(?:::|->|\.)\s*)+)$/;
const DEFINITION_PREFIX = /(?:\bfunction\s+&?|\bdef\s+(?:self\.)?|\bfn\s+|\bmacro_rules!\s*)$/;
// `static int parse(` declares; `return parse(` calls. C and C# only, where a type precedes a declaration.
const DECLARATION_PREFIX = /(?:^|[^\w.>:])([A-Za-z_]\w*)[\s*&]+$/;
const NOT_A_TYPE = new Set('return else case new await throw yield goto delete co_await co_return sizeof in is as and or not when'.split(' '));

/** Removes string literals and trailing comments, so text inside them is not read as a call. */
function codeOf(line: string, language: Language): string {
  const trimmed = line.trim();
  // Comments, attributes (`#[derive(...)]`) and preprocessor lines other than a C macro body or condition.
  if (/^(?:\/\/|\/\*|\*|#)/.test(trimmed) && !(language === 'c' && /^#\s*(?:define|if)/.test(trimmed))) return '';
  const chars = language === 'rust' || language === 'c' ? /'(?:[^'\\]|\\.){1,2}'/g : /'(?:[^'\\]|\\.)*'/g;
  let code = line.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(chars, "''").replace(/\/\*.*?\*\//g, ' ');
  code = code.replace(/\/\/.*$/, '');
  if (language === 'ruby' || language === 'php') code = code.replace(/(?:^|\s)#(?!\[).*$/, '');
  return code;
}

/** How strongly a call points at one definition: a named type, a plain function, a method on some value. */
enum Rank { Qualified, Function, Method }
interface Found { name: string; rank: Rank }

// The current object or a generic parameter (`$this->load`, `Self::parse`, `T::check`): no type to look for.
const RECEIVERLESS = /^(?:\$this|this|self|Self|static|parent|super|[A-Z])$/;

function callsOnLine(line: string, language: Language): Found[] {
  const code = codeOf(line, language);
  if (!code.trim()) return [];
  const found: Found[] = [];
  const bare = (member: string, rank: Rank) => {
    if (member.length > 1 && !KEYWORDS.has(member) && !BUILTINS[language].has(member)) found.push({ name: member, rank });
  };
  const qualified = (owner: string, member: string, separator: string) => {
    if (STANDARD_OWNERS.has(owner) || KEYWORDS.has(owner)) return;
    // A constructor names its type; `new` alone would match every constructor in the repository. A Rust
    // `Kind::Variant(..)` builds an enum value, whose definition is the enum, not a same-named type elsewhere.
    if (member === 'new' || language === 'rust' && separator === '::' && /^[A-Z]/.test(member)) found.push({ name: owner, rank: Rank.Qualified });
    else if (!KEYWORDS.has(member)) found.push({ name: `${owner}${separator}${member}`, rank: Rank.Qualified });
  };
  for (const match of code.matchAll(CALL)) {
    const [, name, bang] = match;
    if (bang === '!' && language !== 'rust' && language !== 'ruby') continue;
    const prefix = code.slice(0, match.index);
    if (DEFINITION_PREFIX.test(prefix)) continue;
    if (/\bnew\s+\\?(?:[A-Za-z_]\w*\\)*$/.test(prefix)) { qualified(name, 'new', ''); continue; }
    const declared = DECLARATION_PREFIX.exec(prefix);
    if ((language === 'c' || language === 'csharp') && declared && !NOT_A_TYPE.has(declared[1])) continue;
    const qualifier = QUALIFIER.exec(prefix);
    if (!qualifier) { bare(name, Rank.Function); continue; }
    const parts = qualifier[1].split(/\s*(::|->|\.)\s*/).filter(Boolean);
    const separator = parts.at(-1)!, owner = parts.at(-2)!.split('\\').pop()!;
    if (STANDARD_OWNERS.has(parts[0].replace(/^\\/, '').split('\\')[0])) continue;
    if (RECEIVERLESS.test(owner)) { bare(name, Rank.Function); continue; }
    // `$user->save()` or `user.save()` names a variable, not a type: the method alone is a weak lead. A Rust
    // `.` always follows a value, even an upper-case constant.
    const typeLike = separator === '::' || /^[A-Z]/.test(owner) && !owner.startsWith('$') && language !== 'rust';
    if (typeLike) qualified(owner, name, separator); else bare(name, Rank.Method);
  }
  if (language === 'ruby') {
    for (const match of code.matchAll(RUBY_OWNER_CALL)) qualified(match[1], match[2], '.');
  }
  return found;
}

/**
 * Called names in each listed file's hunks, capped at `max`. Added and removed lines come first; the hunk's
 * unchanged lines follow, because a changed line often uses a value an unchanged neighbour produced
 * (`$row = Plugin::getAll();` just above `$row[$key][...] = ''`). Within each, qualified names lead (they
 * point at one owner file), then plain functions, then methods called on a value, each in order of first
 * appearance.
 */
export function calledSymbols(diff: string, paths: string[], max = MAX_CALLED_SYMBOLS): SymbolRequest[] {
  const wanted = new Set(paths);
  const tiers: string[][] = [[], [], [], [], [], []];
  for (const chunk of DiffFilterService.splitDiffByFile(diff)) {
    const path = chunk.filename.replace(/^\.\//, '');
    const language = nameLookupLanguage(path);
    if (!language || !wanted.has(path)) continue;
    let inHunk = false;
    for (const line of chunk.content.split('\n')) {
      if (line.startsWith('@@')) { inHunk = true; continue; }
      if (!inHunk || !/^[ +-]/.test(line)) continue;
      const offset = line[0] === ' ' ? 3 : 0;
      for (const call of callsOnLine(line.slice(1), language)) tiers[offset + call.rank].push(call.name);
    }
  }
  return [...new Set(tiers.flat())].slice(0, max).map(name => ({ name }));
}
