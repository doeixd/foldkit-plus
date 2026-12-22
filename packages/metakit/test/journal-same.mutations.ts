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
    'if (ownKeys(b).length !== keys.length) {',
    'if (false) {',
  ),
  each('sets of any order are one', 'return lists(setItems(a), setItems(b), depth)', 'return'),
  each('maps are not read', 'return entries(a, b, depth)', 'return'),
  each('any two keyed lists are one', 'return lists(left.rows(a), right.rows(b), depth)', 'return'),
  each('any two Options are one', 'return differs(a.value, b.value, depth)', 'return'),
  each('any two dates are one', 'return same(time, dateTime(b)) ? undefined : HERE', 'return'),
  each(
    'any two decimals are one',
    'if (BigDecimal.isBigDecimal(a)) return Equal.equals(a, b) ? undefined : HERE',
    'if (BigDecimal.isBigDecimal(a)) return',
  ),
  each('any two URLs are one', 'b instanceof URL && a.href === b.href', 'b instanceof URL'),
  each(
    'a secret is the same as itself',
    'if (Redacted.isRedacted(a) || ArrayBuffer.isView(a) || regExpText(a) !== undefined) return HERE',
    'void regExpText',
  ),
  each(
    'a cycle is followed',
    'if (depth >= MAX_DEPTH) return HERE',
    'if (depth >= MAX_DEPTH) return',
  ),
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
