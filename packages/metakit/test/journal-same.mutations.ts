/** `pnpm mutate packages/metakit/test/journal-same.mutations.ts`. */
const tests = ['packages/metakit/test/journal-same.test.ts']

const each = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/journalSame.ts', find, replace }],
  tests,
})

export default [
  each('a class instance is a record of its shape', 'if (proto !== other) return HERE', 'void 0'),
  each(
    'a key left out is one holding undefined',
    'if (others.length !== keys.length) {',
    'if (false) {',
  ),
  each(
    'sets of any order are one',
    'return lists(setItems(a), setItems(b), depth, reading) ??',
    'return',
  ),
  each('maps are not read', 'return entries(a, b, depth, reading) ??', 'return'),
  each(
    'any two keyed lists are one',
    'return lists(left.rows(a), right.rows(b), depth, reading)',
    'return',
  ),
  each(
    'a field added to a built-in is not seen',
    'setItems(b), depth, reading) ?? properties(a, b, depth, reading)',
    'setItems(b), depth, reading)',
  ),
  each(
    'a hidden key is one that is listed',
    'left.enumerable !== right.enumerable',
    'left.enumerable === undefined',
  ),
  each(
    'a field added to an Option is not seen',
    'return found ?? properties(a, b, depth, reading)',
    'return found',
  ),
  each('any two Options are one', 'return found ?? properties(a, b, depth, reading)', 'return'),
  each(
    'any two dates are one',
    'return same(time, dateTime(b)) ? properties(a, b, depth, reading) : HERE',
    'return',
  ),
  each(
    'any two decimals are one',
    'isEffectDecimal(b) && Equal.equals(a, b)',
    'isEffectDecimal(b)',
  ),
  each(
    'a decimal is one with a field of its own',
    '? properties(a, b, depth, reading, DECIMAL)',
    '? void DECIMAL',
  ),
  each(
    'a decimal is held to how it was written',
    'key => !compared.includes(key)',
    '() => compared.length >= 0',
  ),
  each('any two URLs are one', 'b instanceof URL && a.href === b.href', 'b instanceof URL'),
  each(
    'a value of any kind is read as a record',
    'if (!shown(a, proto)) return unread(reading)',
    'void shown',
  ),
  each(
    'a cycle is followed',
    "if (depth >= MAX_DEPTH) throw new Error('too deep to compare')",
    'if (depth >= MAX_DEPTH) return',
  ),
  each('a journal compares two secrets', "reading.secrets === 'apart' || ", ''),
  ...[
    ['two recorded values that differ are one', 'if (left === right) return []', 'return []'],
    [
      'a record and its escape are one',
      'return names.length === 0 ? [[]] : names.map(name => [name])',
      'return names.map(name => [name])',
    ],
    [
      'the field of a difference is not named',
      'if (Option.isNone(fields)) return [[]]',
      'if (Option.isNone(fields) || Option.isSome(fields)) return [[]]',
    ],
    [
      'a difference is placed in the escape of a record',
      'isWireEscape(record) ? (record.value as Fields) : record',
      '(void isWireEscape, record)',
    ],
  ].map(([name, find, replace]) => ({
    name: name!,
    edits: [{ file: '../src/journalHead.ts', find: find!, replace: replace! }],
    tests,
  })),
]
