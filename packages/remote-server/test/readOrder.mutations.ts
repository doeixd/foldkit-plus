/**
 * A read answered in the order its source keeps:
 * `pnpm mutate packages/remote-server/test/readOrder.mutations.ts`.
 */
const tests = ['packages/remote-server/test/readOrder.test.ts']
const file = '../src/index.ts'

export default [
  {
    name: 'records stay as the source gives them',
    edits: [{ file, find: '.pipe(Effect.map(records => inOrder(ids, records)))', replace: '' }],
    tests,
  },
  {
    name: 'an id asked twice is answered twice',
    edits: [{ file, find: '[...new Set(ids)].flatMap(id =>', replace: '[...ids].flatMap(id =>' }],
    tests,
  },
]
