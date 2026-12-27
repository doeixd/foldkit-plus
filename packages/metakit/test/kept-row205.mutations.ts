// W12 items 1 and 24 (rows 202 B and 205): a composite key in Kept.join, a kept
// distinct, the threshold case, item 1's law (kept state equals a fresh one), and
// a moved row's old place read before its neighbours are renumbered.
const distinctFile = '../src/keptDistinct.ts'
const joinState = '../src/keptJoinState.ts'
const makeFile = '../src/keptMake.ts'
const groupFile = '../src/keptGroup.ts'
const opsFile = '../src/keptOperators.ts'
const joinFile = '../src/keptJoin.ts'

const row205 = 'packages/metakit/test/kept-row205.test.ts'
const laws = 'packages/metakit/test/kept-laws.test.ts'

export default [
  {
    name: 'Kept reads a caller entry twice to obtain its row',
    edits: [
      {
        file: '../src/keptMap.ts',
        find: 'return [entry[0], entry[1]] as const',
        replace: 'return [entry[0], entries[at]![1]] as const',
      },
    ],
    tests: [row205],
  },
  {
    name: 'a kept pipeline passes caller entries to its first operator',
    edits: [
      {
        file: '../src/keptPipeline.ts',
        find: '  let currentEntries: ReadonlyArray<readonly [unknown, unknown]> = enteringEntries(\n    enteringSource(spec.source),\n    takeEntries(entries),',
        replace:
          '  let currentEntries: ReadonlyArray<readonly [unknown, unknown]> = enteringEntries(\n    enteringSource(spec.source),\n    entries,',
      },
    ],
    tests: [row205],
  },
  {
    name: 'a composite join key reads only its first part',
    edits: [
      {
        file: joinState,
        find: '  if (fields.length === 1) return readJoinPart(row, fields[0]!, at)',
        replace: '  return readJoinPart(row, fields[0]!, at)',
      },
    ],
    tests: [row205, laws],
  },
  {
    name: 'a composite join key with a null part matches',
    edits: [
      {
        file: joinState,
        find: 'return Result.succeed(hasNull ? null : tupleText(parts))',
        replace: 'return Result.succeed(tupleText(parts))',
      },
    ],
    tests: [row205],
  },
  {
    name: 'a composite join key compares its parts as text, losing their types',
    edits: [
      {
        file: joinState,
        find: 'return Result.succeed(hasNull ? null : tupleText(parts))',
        replace: "return Result.succeed(hasNull ? null : parts.join('|'))",
      },
    ],
    tests: [row205],
  },
  {
    name: 'Kept.join accepts key parts that do not pair up',
    edits: [
      {
        file: makeFile,
        find: 'if (foreignKeyFields.length !== parentKeyFields.length) {',
        replace: 'if (false as boolean) {',
      },
    ],
    tests: [row205],
  },
  {
    name: 'distinct drops a value while another row still holds it',
    edits: [
      {
        file: distinctFile,
        find: '    if (count > 1) {\n      counts = counts.set(text, count - 1)\n      return\n    }',
        replace: '    if (count > 1) {\n      counts = counts.set(text, count - 1)\n    }',
      },
    ],
    tests: [row205, laws],
  },
  {
    name: 'distinct gives a change for a row that keeps its value',
    edits: [
      {
        file: distinctFile,
        find: '      if (Result.isSuccess(res) && reverse.get(k) === res.success.text) return\n',
        replace: '',
      },
    ],
    tests: [row205],
  },
  {
    name: 'distinct orders values by their encoded text',
    edits: [
      {
        file: distinctFile,
        find: '  const ra = shapeRank(a)',
        replace:
          '  return compareCanonicalKey(JSON.stringify(a), JSON.stringify(b))\n  const ra = shapeRank(a)',
      },
    ],
    tests: [row205, laws],
  },
  {
    name: 'distinct forgets a refusing row',
    edits: [
      {
        file: distinctFile,
        find: '    if (Result.isFailure(res)) refusals = setAuxAt(refusals, k, ord, res.failure)',
        replace: '    if (Result.isFailure(res)) return',
      },
    ],
    tests: [row205, laws],
  },
  {
    name: 'distinct keeps text holding NUL as a value',
    edits: [
      {
        file: distinctFile,
        find: '  const unequal = Node.refusedForEquality(AT, raw)',
        replace: '  const unequal = undefined',
      },
    ],
    tests: [row205],
  },
  {
    name: "a filter reads a moved row's old place after its neighbours are renumbered",
    edits: [
      {
        file: opsFile,
        find: '      const oldRank = rankBeforeRelabel(state.table, k)\n      if (oldRank !== undefined) {',
        replace:
          '      const oldRank = rankBeforeRelabel(table, k)\n      if (oldRank !== undefined) {',
      },
    ],
    tests: [laws],
  },
  {
    name: "a group reads a moved row's old place after its neighbours are renumbered",
    edits: [
      {
        file: groupFile,
        find: 'rankBeforeRelabel(state.buckets.get(gKey)!, k)',
        replace: 'rankBeforeRelabel(buckets.get(gKey)!, k)',
      },
    ],
    tests: [laws],
  },
  {
    name: "a join reads a moved child's old place after its neighbours are renumbered",
    edits: [
      {
        file: joinFile,
        find: 'rankBeforeRelabel(bucketsBefore.get(fk)!, ck)',
        replace: 'rankBeforeRelabel(childrenByParent.get(fk)!, ck)',
      },
    ],
    tests: [laws],
  },
  {
    name: 'distinct keeps a removed row in its reverse index (auxiliary state only, clause 2)',
    edits: [
      {
        file: distinctFile,
        find: '    reverse = reverse.remove(k)\n',
        replace: '',
      },
    ],
    tests: [laws],
  },
  {
    name: 'a group keeps an emptied bucket fold (auxiliary state only, clause 2)',
    edits: [
      {
        file: groupFile,
        find: '      folds = folds.remove(gKey)\n      foldRefusals = foldRefusals.remove(gKey)',
        replace: '      foldRefusals = foldRefusals.remove(gKey)',
      },
    ],
    tests: [laws],
  },
]
