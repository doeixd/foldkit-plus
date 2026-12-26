/**
 * A rewrite of a term's reads keeps sharing, and no memo carries an answer
 * from one scope to another (#703).
 * `pnpm mutate packages/metakit/test/node-sharing.mutations.ts`
 */
const tests = ['packages/metakit/test/node-sharing.test.ts']

export default [
  {
    name: 'the rewrite of reads forgets the nodes it rewrote',
    edits: [
      {
        file: '../src/nodePaths.ts',
        find: '    if (known !== undefined) return known\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'every rewrite of reads shares one memo',
    edits: [
      {
        file: '../src/nodePaths.ts',
        find: '  const memo = new WeakMap<Node, Node>()\n',
        replace: '',
      },
      {
        file: '../src/nodePaths.ts',
        find: 'export const rewriteReads = (',
        replace: 'const memo = new WeakMap<Node, Node>()\nexport const rewriteReads = (',
      },
    ],
    tests,
  },
  {
    name: 'Machine.each forgets the nodes it rewrote',
    edits: [
      {
        file: '../src/machineEachRewrite.ts',
        find: '    if (known !== undefined) return known\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'every Machine.each shares one memo, whatever its binder',
    edits: [
      {
        file: '../src/machineEachRewrite.ts',
        find: '  const memo = new WeakMap<Node.Node, Node.Node>()\n',
        replace: '',
      },
      {
        file: '../src/machineEachRewrite.ts',
        find: 'export const stateToEach = (',
        replace: 'const memo = new WeakMap<Node.Node, Node.Node>()\nexport const stateToEach = (',
      },
    ],
    tests,
  },
  {
    name: 'afterWrites forgets the nodes it rewrote',
    edits: [
      {
        file: '../src/abstract/replacedReads.ts',
        find: '    if (known !== undefined) return known\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'unbound keeps one answer per node, whatever the scope',
    edits: [
      {
        file: '../src/nodeReads.ts',
        find: '    let inScope = memo.get(scope)',
        replace: '    let inScope = memo.get(EMPTY_SCOPE)',
      },
      {
        file: '../src/nodeReads.ts',
        find: '      memo.set(scope, inScope)',
        replace: '      memo.set(EMPTY_SCOPE, inScope)',
      },
      {
        file: '../src/nodeReads.ts',
        find: 'export const unbound = (',
        replace: 'const EMPTY_SCOPE: ReadonlyArray<Binder> = []\nexport const unbound = (',
      },
    ],
    tests,
  },
  {
    name: 'assertNoOpaque checks a shared subterm once per use',
    edits: [
      {
        file: '../src/fnSubstitute.ts',
        find: '    if (seen.has(current)) continue\n',
        replace: '',
      },
    ],
    tests,
    survives:
      'Only the time changes: the walk finds the same opaque term or none, and these tests count nodes, not time (a depth-five body is checked in milliseconds either way).',
  },
]
