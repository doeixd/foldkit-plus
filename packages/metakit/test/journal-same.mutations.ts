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
  each('any two sets are one', 'return members(a, b, depth, reading) ??', 'return'),
  each('maps are not read', 'return entries(a, b, depth, reading) ??', 'return'),
  each('one item is paired twice', 'taken[j] !== undefined || ', ''),
  each(
    'an item is one with the first of its hint',
    'if (taken[j] !== undefined || unlike(i, j)) continue',
    'if (taken[j] !== undefined) continue',
  ),
  each('an item left over asks none to move', '(!whole && reseat(i))', '(void reseat, false)'),
  each('items left over are tried without end', 'asked.tries-- <= 0', 'asked.tries < 0'),
  each(
    'a pairing given up is a difference',
    'gaveUp ? unread(asked) : HERE',
    '(void unread, HERE)',
  ),
  each(
    'a difference after a pairing given up is passed over',
    'gaveUp ? unread(asked) : HERE',
    'asked.tries < 0 ? unread(asked) : HERE',
  ),
  each('two secrets have one hint', "asked.secrets === 'apart'", 'asked.secrets !== undefined'),
  each(
    'a part that is unread is taken as read',
    "text: '?', whole: false",
    "text: '?', whole: true",
  ),
  each(
    'a hint tells decimals of one number apart',
    'BigDecimal.normalize(value)',
    '(void BigDecimal, value)',
  ),
  each(
    'a hint goes by the order of the keys',
    'return gathered(\n    kind,',
    'return joined(\n    kind,',
  ),
  each(
    "a hint goes by the order of a set's members",
    "return gathered('set',",
    "return joined('set',",
  ),
  each(
    'a hint tells no zero from another',
    "same(value, -0) ? '-0' : String(value)",
    'String(value)',
  ),
  each(
    'a hint says nothing of an object',
    'objectHint(value, depth + 1, asked)',
    "(void objectHint, leaf(''))",
  ),
  each('a hint is worked out at each level', 'asked.hints.set(value, hint)', 'void 0'),
  each('the holder of a place is not asked to move', 'asking.push(holder)', 'void holder'),
  each(
    'one who moves leaves its place to none',
    'free = before',
    'free = (void before, undefined)',
  ),
  each(
    "a map's value is not compared",
    'differs(one[1], other[1], depth, reading) === undefined',
    'true',
  ),
  each(
    'any two keyed lists are one',
    'return lists(left.rows(a), right.rows(b), depth, reading)',
    'return',
  ),
  each(
    'a field added to a built-in is not seen',
    'return members(a, b, depth, reading) ?? properties(a, b, depth, reading)',
    'return members(a, b, depth, reading)',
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
  each(
    "an Option's getter is run",
    `differs(left.held, right.held, depth, reading)
        : undefined`,
    `differs(left.held, right.held, depth, reading)
        : differs(Reflect.get(a, 'value'), Reflect.get(b, 'value'), depth, reading)`,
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
    "b === null) return HERE\n  if (depth >= MAX_DEPTH) throw new Error('too deep to compare')",
    'b === null) return HERE\n  if (depth >= MAX_DEPTH) return',
  ),
  each(
    'the rows a row was given of a relation are a part of it',
    'const rest = (value: object) => keysOf(value)',
    'const rest = (value: object) => ownKeys(value)',
  ),
  each(
    'two members of a set given other rows are not paired',
    'keysOf(value).map(key => {',
    'ownKeys(value).map(key => {',
  ),
  each(
    'no symbol is a part of a row',
    'filter(key => !isRelationSlot(key))',
    "filter(key => !isRelationSlot(key) && typeof key !== 'symbol')",
  ),
  each(
    'a journal compares two secrets',
    "secrets === 'apart' || !isEffectRedacted(a)",
    '!isEffectRedacted(a)',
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
