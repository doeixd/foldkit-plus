/**
 * A list telling what it is ordered by, or compares with its input, to who may
 * not read it: `pnpm mutate packages/remote-server/test/queryAsks.mutations.ts`.
 */
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/remote-server/test/queryAsks.test.ts'],
})

export default [
  edit(
    'a request is not asked whether its caller may read what it tells',
    '../src/index.ts',
    'shown => shown.length === keys.length)',
    '() => true)',
  ),
  edit(
    'an order the input chose is not asked of',
    '../src/asks.ts',
    '[...compared, ...kept(orderOf(input, principal))]',
    'compared',
  ),
  edit(
    'a comparison with the input is not asked of',
    '../src/asks.ts',
    '[...compared, ...kept(orderOf(input, principal))]',
    'kept(orderOf(input, principal))',
  ),
  edit(
    'the author’s own filter is refused',
    '../src/index.ts',
    "(each.by === 'Order' || each.chosen)",
    'true',
  ),
  edit(
    'an unserved order is let through',
    '../src/index.ts',
    "(each.by === 'Order' || each.chosen)",
    'each.chosen',
  ),
  edit(
    'an unserved comparison is let through',
    '../src/index.ts',
    "(each.by === 'Order' || each.chosen)",
    "each.by === 'Order'",
  ),
  edit(
    'what an and holds is read as one filter',
    '../../entity/src/expr/dependencies.ts',
    'node.op === Bool.andOp ? node.args.flatMap(conjuncts) : [node]',
    'node.op === Bool.andOp ? [node] : [node]',
  ),
  edit(
    'a member reached is not told',
    '../../entity/src/expr/dependencies.ts',
    '...reaches.flatMap(readsOf).map(asked(true))',
    '',
  ),
  edit(
    'a live list is run for whoever asks',
    '../src/index.ts',
    'if (!may) return yield* new RemoteLiveRefused',
    'if (!may && false) return yield* new RemoteLiveRefused',
  ),
]
