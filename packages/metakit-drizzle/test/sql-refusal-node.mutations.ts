/**
 * A SQL refusal names the definition's own refused node through specialization
 * and an author's front, by the origin each rewrite records (compiled-path
 * soundness H1). `pnpm mutate packages/metakit-drizzle/test/sql-refusal-node.mutations.ts`.
 */
const tests = ['packages/metakit-drizzle/test/sql-refusal-node.test.ts']

export default [
  {
    name: 'the specializer records no origin',
    edits: [
      {
        file: '../../metakit/src/ops/residualize.ts',
        find: 'return handed.has(made) ? made : madeFrom(made, current)',
        replace: 'return made',
      },
    ],
    tests,
  },
  {
    name: 'bottomUp records a child the rule handed back as standing for its parent',
    edits: [
      {
        file: '../../metakit/src/passes/bottomUp.ts',
        find: 'const kept = known.has(ruled) ? ruled : madeFrom(ruled, node)',
        replace: 'const kept = madeFrom(ruled, node)',
      },
    ],
    tests,
  },
  {
    name: 'bottomUp records nothing',
    edits: [
      {
        file: '../../metakit/src/passes/bottomUp.ts',
        find: 'const kept = known.has(ruled) ? ruled : madeFrom(ruled, node)',
        replace: 'const kept = ruled',
      },
    ],
    tests,
  },
  {
    name: 'a refusal ignores the recorded origin',
    edits: [
      {
        file: '../../metakit/src/sqlSource.ts',
        find: 'hasOrigin(term)',
        replace: 'false',
      },
    ],
    tests,
  },
  {
    name: 'a node an inner site already named is replaced by the whole term',
    edits: [
      {
        file: '../../metakit/src/sqlSource.ts',
        find: 'onNone: () => originOf(refused),',
        replace: 'onNone: () => original,',
      },
    ],
    tests,
  },
  {
    name: 'attaching Schema ASTs records no origin',
    edits: [
      {
        file: '../../metakit/src/sqlCheckExact.ts',
        find: 'madeFrom(attachAst(node, root, prefix), node)',
        replace: 'attachAst(node, root, prefix)',
      },
    ],
    tests,
  },
  {
    name: 'a prefix that changes nothing rebuilds the Call the author holds',
    edits: [
      {
        file: '../../metakit/src/nodeWalks.ts',
        find: 'return moved ? finished',
        replace: 'return node !== undefined ? finished',
      },
    ],
    tests,
  },
  {
    name: 'a prefix by no segment rebuilds a read whose forms it leaves as they were',
    edits: [
      {
        file: '../../metakit/src/nodePaths.ts',
        find: 'if (bound === undefined && segments.length === 0 && sameItems(forms.forms, path.forms))\n        return path',
        replace: '',
      },
    ],
    tests,
  },
]
