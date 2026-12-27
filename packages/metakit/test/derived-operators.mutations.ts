/**
 * The helpers that replaced `eq.isNot`, `set.subset` and `set.disjoint`, and the
 * recogniser that reads a removal's `not(is(…))` back, each broken in turn:
 * `pnpm mutate packages/metakit/test/derived-operators.mutations.ts`.
 */
const derived = ['packages/metakit/test/derived-operators.test.ts']
const ways = ['packages/metakit/test/transition-way.test.ts']

const mutation = (
  name: string,
  file: string,
  find: string,
  replace: string,
  tests: ReadonlyArray<string>,
) => ({ name, edits: [{ file, find, replace }], tests })

export default [
  mutation(
    'isNot is equality',
    '../src/ops/eq.ts',
    `  call(notOp, [
    wrapOver<E1 & E2, boolean>(Node.Call({ op: isOp, args: compared(left, right, 'Eq.isNot') }), [
      left,
      right,
    ]),
  ])`,
    `  wrapOver<E1 & E2, boolean>(Node.Call({ op: isOp, args: compared(left, right, 'Eq.isNot') }), [
    left,
    right,
  ])`,
    derived,
  ),
  mutation(
    'subset tests the other direction',
    '../src/ops/set.ts',
    'call(Arr.isEmptyOp, [call(differenceOp, [a, b])])',
    'call(Arr.isEmptyOp, [call(differenceOp, [b, a])])',
    derived,
  ),
  mutation(
    'disjoint tests the union',
    '../src/ops/set.ts',
    'call(Arr.isEmptyOp, [call(intersectOp, [a, b])])',
    'call(Arr.isEmptyOp, [call(unionOp, [a, b])])',
    derived,
  ),
  mutation(
    'a patch of every other element is a keyed patch',
    '../src/transitionWay.ts',
    '        !negated &&\n',
    '',
    ways,
  ),
  mutation(
    'a removal is not recognised',
    '../src/transitionWay.ts',
    "node.fold.id === 'keep' &&\n      negated &&",
    "node.fold.id === 'keep' &&\n      !negated &&",
    ways,
  ),
]
