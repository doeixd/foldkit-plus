// W12 item 24 (kept collections): persistent order-statistic B-tree, RowDelta laws,
// kept folds, filter/sort/group/join/fallback operators, O(1) stop, and classification.
const orderTree = '../src/keptOrderTree.ts'
const delta = '../src/keptDelta.ts'
const sumFile = '../src/keptSum.ts'
const foldsFile = '../src/keptFolds.ts'
const sortFile = '../src/keptSort.ts'
const opsFile = '../src/keptOperators.ts'
const pipeFile = '../src/keptPipeline.ts'
const joinFile = '../src/keptJoin.ts'
const classifyFile = '../src/keptClassify.ts'

const orderTest = 'packages/metakit/test/kept-order-tree.test.ts'
const deltaTest = 'packages/metakit/test/kept-deltas.test.ts'
const keptTest = 'packages/metakit/test/kept-collections.test.ts'

export default [
  {
    name: 'a delta accepts a relabeled table',
    edits: [
      {
        file: '../src/keptTable.ts',
        find: '  if (!isTable(table)) throw new TypeError(LIST_NOT_MADE_HERE)\n',
        replace: '',
      },
    ],
    tests: [deltaTest],
  },
  {
    name: 'a delta treats known rows as the entire table',
    edits: [
      {
        file: '../src/keptTable.ts',
        find: '  if (isPart(table)) throw new TypeError(PARTIAL_LIST)\n',
        replace: '',
      },
    ],
    tests: [deltaTest],
  },
  {
    name: 'an empty batch skips the table check',
    edits: [
      {
        file: delta,
        find: '  requireWhole(table)\n  let current = table',
        replace: '  let current = table',
      },
    ],
    tests: [deltaTest],
  },
  {
    name: 'OrderIndex.rankOf forgets left-sibling sizes',
    edits: [
      {
        file: orderTree,
        find: 'for (let i = 0; i < at; i++) rank += node.kids[i]!.size',
        replace: 'for (let i = 0; i < at; i++) rank += 0',
      },
    ],
    tests: [orderTest],
  },
  {
    name: 'OrderIndex.min descends rightmost child instead of leftmost',
    edits: [
      {
        file: orderTree,
        find: 'while (!node.leaf) node = node.kids[0]!\n    return node.entries[0]',
        replace:
          'while (!node.leaf) node = node.kids[node.kids.length - 1]!\n    return node.entries[0]',
      },
    ],
    tests: [orderTest],
  },
  {
    name: 'OrderIndex.remove fails to drop a single-entry leaf',
    edits: [
      {
        file: orderTree,
        find: 'if (node.entries.length === 1) return undefined',
        replace: 'if (node.entries.length === 1) return node',
      },
    ],
    tests: [orderTest],
  },
  {
    name: 'composeKeyDeltas fails to cancel Added followed by Removed',
    edits: [
      {
        file: delta,
        find: 'Removed: () => [],',
        replace: 'Removed: r => [r],',
      },
    ],
    tests: [deltaTest],
  },
  {
    name: 'deltasFromObserved fails to stop in O(1) on disjoint writes',
    edits: [
      {
        file: delta,
        find: 'if (!relevant) return []',
        replace: 'if (!relevant) return [addedDelta("bogus", {} as Row)]',
      },
    ],
    tests: [deltaTest],
  },
  {
    name: 'kept sum drops safe-integer overflow refusal',
    edits: [
      {
        file: sumFile,
        find: 'if (state.exactSum > SAFE_MAX || state.exactSum < -SAFE_MAX) {',
        replace: 'if (false) {',
      },
    ],
    tests: [keptTest],
  },
  {
    name: 'kept sum ignores per-row refusals (NaN / expression refusal)',
    edits: [
      {
        file: sumFile,
        find: 'if (state.refusals.size > 0) return keptRefused(entryAt(state.refusals, 0)[2] as Node.Refusal)',
        replace: 'if (false) return keptRefused(entryAt(state.refusals, 0)[2] as Node.Refusal)',
      },
    ],
    tests: [keptTest],
  },
  {
    name: 'kept any refuses instead of settling to true past a refused row',
    edits: [
      {
        file: foldsFile,
        find: 'if (a.decisiveCount > 0) return keptValue(true) as KeptOutcome<Out>\n      if (a.refusals.size > 0) return keptRefused(entryAt(a.refusals, 0)[2] as Node.Refusal)',
        replace:
          'if (a.refusals.size > 0) return keptRefused(entryAt(a.refusals, 0)[2] as Node.Refusal)\n      if (a.decisiveCount > 0) return keptValue(true) as KeptOutcome<Out>',
      },
    ],
    tests: [keptTest],
  },
  {
    name: 'kept min/max forgets to remove deleted row from OrderIndex',
    edits: [
      {
        file: foldsFile,
        find: 'refusals = removeAuxKey(refusals, key)\n      order = order.remove(key).index',
        replace: 'refusals = removeAuxKey(refusals, key)',
      },
    ],
    tests: [keptTest],
  },
  {
    name: 'bounded sort returns partial top-k instead of Incomplete when complete is false',
    edits: [
      {
        file: sortFile,
        find: 'if (state.spec.limit !== undefined && !state.spec.complete) {',
        replace: 'if (false) {',
      },
    ],
    tests: [keptTest],
  },
  {
    name: 'bounded sort forgets to slide next ranked entry into window on removal',
    edits: [
      {
        file: sortFile,
        find: 'if (nextIndex.size >= limit) {\n    const slid = nextIndex.entryAt(limit - 1)!',
        replace: 'if (false) {\n    const slid = nextIndex.entryAt(limit - 1)!',
      },
    ],
    tests: [keptTest],
  },
  {
    name: 'fallback operator forgets to report itself in recomputed',
    edits: [
      {
        file: opsFile,
        find: 'recomputed: [{ name: state.spec.name, reason: state.spec.reason }],',
        replace: 'recomputed: [],',
      },
    ],
    tests: [keptTest],
  },
  {
    name: 'stepPipeline drops O(1) empty-delta stop before terminal fold',
    edits: [
      {
        file: pipeFile,
        find: 'if (nextFold !== undefined && currentDeltas.length > 0) {',
        replace: 'if (nextFold !== undefined) {\n    nextFold = { ...nextFold }',
      },
    ],
    tests: [keptTest],
  },
  {
    name: 'stepJoin drops cross-term propagation from touched child foreign keys to parents',
    edits: [
      {
        file: joinFile,
        find: 'for (const jk of touchedJoinKeys) {',
        replace: 'for (const jk of [] as Array<unknown>) {',
      },
    ],
    tests: [keptTest],
  },
  {
    name: 'classifyFold misclassifies floating-point sum as invertible',
    edits: [
      {
        file: classifyFile,
        find: "s.integerOnly\n        ? Classification.Update({ by: 'fold-invertible' })",
        replace: "true\n        ? Classification.Update({ by: 'fold-invertible' })",
      },
    ],
    tests: [keptTest],
  },
  {
    name: 'a kept sort ties a structured key by its encoded text (row 202 B)',
    edits: [
      {
        file: sortFile,
        find: 'return keyOrder.compare(a[orderBy.length], b[orderBy.length])',
        replace: 'return String(a[orderBy.length]) < String(b[orderBy.length]) ? -1 : 1',
      },
    ],
    tests: ['packages/metakit/test/kept-structured-key.test.ts'],
  },
]
