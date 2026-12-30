const edit = (name: string, find: string, replace: string, file = './spec/setOrder.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/spec-set-order.test.ts'],
})

export default [
  edit(
    'treat an untyped row like a declared Unknown',
    'opened(Option.none(), row)',
    'opened(Option.some(list), row)',
    './spec/held.ts',
  ),
  edit(
    'recursively convert an open array row',
    'Result.flatMap(opened(Option.none(), row), value => readWhole(list, value))',
    'converted(row)',
    './spec/held.ts',
  ),
  edit(
    'test for a set before opening its Option',
    'if (value instanceof Set) return readAt(here, held, [])',
    'if (held instanceof Set) return readAt(here, held, [])',
    './spec/held.ts',
  ),
  edit(
    'drop declared symbol keys from set order',
    'Object.getOwnPropertySymbols(value).map(name => keyOf(Reflect.get(value, name)))',
    '[]',
  ),
  edit('forget that a set has unordered members', 'unordered.add(members)', ''),
  edit(
    'leave duplicate members in a sorted set',
    'prior && compare(prior.key, key) === 0',
    'false',
  ),
  edit(
    'keep the last representative on ties',
    '.sort((a, b) => compare(a.key, b.key))',
    '.reverse().sort((a, b) => compare(a.key, b.key))',
  ),
  edit('use code units in member keys', 'char.codePointAt(0) ?? 0', 'char.charCodeAt(0)'),
  edit(
    'use field insertion order in set comparison',
    '.sort((a, b) => compare(points(a), points(b)))',
    '',
  ),
  edit('forget the tie breaker of zoned members', ', keyOf(value.zone)', ''),
  edit(
    'open nested sets at an undeclared place',
    'elements.length ? readPart(elements, each) : asHeld(each)',
    'elements.length ? readPart(elements, each) : converted(each)',
    './spec/held.ts',
  ),
  edit(
    'ignore the set element declaration',
    'elements.length ? readPart(elements, each) : asHeld(each)',
    'asHeld(each)',
    './spec/held.ts',
  ),
  edit(
    'read positions before set conversion',
    'if (value instanceof Set) return readAt(here, held, [])',
    '',
    './spec/held.ts',
  ),
]
