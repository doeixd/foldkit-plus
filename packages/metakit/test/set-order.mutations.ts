/**
 * Mutations proving the law of a set's order can fail: each parts the order of
 * members from equality, lets a value with no order into a set, or keeps the
 * wrong one of two members that are one.
 *
 * Run: `pnpm mutate packages/metakit/test/set-order.mutations.ts`
 */
const tests = ['packages/metakit/test/set-order.test.ts']
const order = '../src/nodeOrder.ts'
const kernel = '../src/nodeText.ts'
const mirror = '../src/loweredScreen.ts'
const sets = '../src/ops/set.ts'

/** Each comparison of text a page makes, which `lowered-ops.test.ts` holds to evaluation. */
const compared = (
  [
    ['str.lt', '<', '<='],
    ['str.lte', '<=', '<'],
    ['str.gt', '>', '>='],
    ['str.gte', '>=', '>'],
  ] as const
).map(([id, sign, other]) => ({
  name: `the page's ${id} answers as ${other}`,
  edits: [
    {
      file: '../src/loweredOps.ts',
      find: `'${id}', [a, b], (x, y) => byCodePoint(x, y) ${sign} 0)`,
      replace: `'${id}', [a, b], (x, y) => byCodePoint(x, y) ${other} 0)`,
    },
  ],
  tests: ['packages/metakit/test/lowered-ops.test.ts'],
}))

const one = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  one('skips shifting survivors', order, 'if (removed > 0)', 'if (removed < 0)'),
  one(
    'let native sort move undefined away from null',
    order,
    'if (includes(sorted, undefined))',
    'if (false)',
  ),
  one('keeps a stale tail', order, 'sorted.length -= removed', 'sorted.length -= 0'),
  one(
    'misses later conflicts',
    order,
    'if (compareWithin(sorted[at - 1]',
    'if (removed === 0 && compareWithin(sorted[at - 1]',
  ),
  ...compared,
  one('a DateTime has no order', order, '      : scalar(9, instant)', '      : UNORDERED'),
  one(
    'a zoned DateTime is ordered by its time, whatever its zone',
    order,
    'held: [instant, zoneOf(zone)]',
    'held: [instant]',
  ),
  one(
    'a zone is told by the name it was asked for',
    order,
    "part(zone, 'resolvedId') ?? part(zone, 'id')",
    "part(zone, 'id')",
  ),
  one(
    'milliseconds are compared with nanoseconds as they stand',
    order,
    'toBigInt(millis) * 1000000n',
    'toBigInt(millis)',
  ),
  one(
    'the scale of a decimal is not read where its digits start',
    order,
    'by(x.length - y.length, aScale - bScale)',
    'by(x.length, y.length)',
  ),
  one(
    'a decimal that ends before another is not read as ending in noughts',
    order,
    'at < y.length ? codeAt(y, at) : 48',
    'at < y.length ? codeAt(y, at) : 0',
  ),
  one(
    'negative decimals are ordered by size',
    order,
    '  return order * sign\n',
    '  return order\n',
  ),
  one(
    'an Effect Option ties with a list of its contents',
    order,
    "  if (option?.read === 'some') return { place: 7, held: [option.held] }",
    "  if (option?.read === 'some') return { place: 4, held: [option.held] }",
  ),
  one(
    'NaN is ordered as equal to every number',
    order,
    'a !== a ? (b !== b ? 0 : 1) : b !== b ? -1 : 0',
    '0',
  ),
  one(
    'a value left undefined is ordered after null',
    order,
    'if (value === null || value === undefined) return scalar(0, 0)',
    'if (value === null) return scalar(0, 0)\n  if (value === undefined) return scalar(1, -1)',
  ),
  one(
    'the last given of two members that are one is kept',
    order,
    'let sorted = listOf(items)',
    'let sorted = listOf(items).reverse()',
  ),
  one(
    'every value has an order, so a set of secrets is compared',
    order,
    'placed(value) !== UNORDERED',
    'true',
  ),
  one(
    'the kernel does not know that it is inside a set',
    kernel,
    'member ?? (isSet ? { held: false } : undefined)',
    'member',
  ),
  one(
    'the kernel does not screen again inside a set what it passed outside one',
    kernel,
    'isSet && member === undefined ? new Set<object>() : seen',
    'seen',
  ),
  one(
    'the mirror does not know that it is inside a set',
    mirror,
    '            member: { held: false },\n',
    '            member: undefined,\n',
  ),
  one(
    'the mirror does not screen again inside a set what it passed outside one',
    mirror,
    '            seen: marks(),\n',
    '            seen: within.seen,\n',
  ),
  one(
    'a set is declared over an element with no order',
    sets,
    '  if (unordered !== undefined) {',
    '  if (false) {',
  ),
  one(
    'an element with no order is found only at the top',
    sets,
    '  if (SchemaAST.isObjects(ast)) {',
    '  if (SchemaAST.isObjects(ast) && ast.indexSignatures.length > 0) {',
  ),
]
