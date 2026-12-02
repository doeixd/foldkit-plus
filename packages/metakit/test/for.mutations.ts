/**
 * Mutations for `For` (`packages/metakit/src/ops/for.ts`):
 * `pnpm mutate packages/metakit/test/for.mutations.ts`.
 */
const tests = ['packages/metakit/test/for.test.ts']

export default [
  {
    name: 'For.range allows non-integer bounds',
    edits: [
      {
        file: '../src/ops/for.ts',
        find: '  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) {',
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'For.range allows start > end',
    edits: [
      {
        file: '../src/ops/for.ts',
        find: '  if (start > end) {',
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'For.range skips K7 bound check',
    edits: [
      {
        file: '../src/ops/for.ts',
        find: '  if (length > DEFAULT_LIMITS.maxNodes) {',
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'For.range excludes end bound',
    edits: [
      {
        file: '../src/ops/for.ts',
        find: '    for (let value = source.start, index = 0; value <= source.end; value++, index++) {',
        replace: '    for (let value = source.start, index = 0; value < source.end; value++, index++) {',
      },
    ],
    tests,
  },
  {
    name: 'For.fields accepts non-struct path',
    edits: [
      {
        file: '../src/ops/for.ts',
        find: '  if (!SchemaAST.isObjects(rawAst) || rawAst.indexSignatures.length > 0) {',
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'resolveSource allows Schema.Array or TupleWithRest',
    edits: [
      {
        file: '../src/ops/for.ts',
        find: '    if (tupleAst.rest.length > 0) {',
        replace: '    if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'expand skips K7 expanded node-count bound',
    edits: [
      {
        file: '../src/ops/for.ts',
        find: '  if (count > DEFAULT_LIMITS.maxNodes) {',
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'expand drops origin side-table entry',
    edits: [
      {
        file: '../src/ops/for.ts',
        find: '  origins.set(root, {',
        replace: '  if (false) origins.set(root, {',
      },
    ],
    tests,
  },
  {
    name: 'balanced uses unbalanced right-leaning split instead of midpoint',
    edits: [
      {
        file: '../src/ops/for.ts',
        find: '    const middle = from + Math.floor((until - from) / 2)',
        replace: '    const middle = from + 1',
      },
    ],
    tests,
  },
  {
    name: 'For.every returns false on empty source',
    edits: [
      {
        file: '../src/ops/for.ts',
        find: 'nodes => balanced(Bool.andOp, true, nodes),',
        replace: 'nodes => balanced(Bool.andOp, false, nodes),',
      },
    ],
    tests,
  },
  {
    name: 'For.any returns true on empty source',
    edits: [
      {
        file: '../src/ops/for.ts',
        find: 'nodes => balanced(Bool.orOp, false, nodes),',
        replace: 'nodes => balanced(Bool.orOp, true, nodes),',
      },
    ],
    tests,
  },
  {
    name: 'For.count swaps 1 and 0 branches',
    edits: [
      {
        file: '../src/ops/for.ts',
        find: '              then: Node.Lit({ value: 1 }),\n              otherwise: Node.Lit({ value: 0 }),',
        replace: '              then: Node.Lit({ value: 0 }),\n              otherwise: Node.Lit({ value: 1 }),',
      },
    ],
    tests,
  },
  {
    name: 'For.sum returns 1 on empty source',
    edits: [
      {
        file: '../src/ops/for.ts',
        find: 'nodes => balanced(Num.addOp, 0, nodes),',
        replace: 'nodes => balanced(Num.addOp, 1, nodes),',
      },
    ],
    tests,
  },
  {
    name: 'For.first reverses coalesce preference',
    edits: [
      {
        file: '../src/ops/for.ts',
        find: 'nodes => balanced(Null.coalesceOp, null, nodes),',
        replace: 'nodes => balanced(Null.coalesceOp, null, [...nodes].reverse()),',
      },
    ],
    tests,
  },
]
