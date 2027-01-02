/**
 * Review of #610: emitted-record tags, and totals kept by deltas.
 * `pnpm mutate packages/metakit/test/review-610.mutations.ts`.
 */
const tests = [
  'packages/metakit/test/emit.test.ts',
  'packages/metakit/test/aggregates-review.test.ts',
]

export default [
  {
    name: 'emit accepts a payload field named _tag',
    edits: [
      {
        file: '../src/transitionMake.ts',
        find: '      rejectReservedField(name)\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a hand-built emission may overwrite its tag',
    edits: [
      {
        file: '../src/transitionEntries.ts',
        find: 'const problem = emitFieldsProblem(pairs.map(([name]) => name))',
        replace: 'const problem = Option.none<string>()',
      },
    ],
    tests,
  },
  {
    name: 'contract admission reads caller fields again after checking them',
    edits: [
      {
        file: '../src/transitionEntries.ts',
        find: 'return { tag, fields: pairs, when: Option.map(when, node => closed(node, what)) }',
        replace: 'return { tag, fields, when: Option.map(when, node => closed(node, what)) }',
      },
    ],
    tests,
  },
  {
    name: 'the transition lets the caller map away its emissions',
    edits: [
      {
        file: '../src/transitionEntries.ts',
        find: 'Array.from(entries, ({ tag, fields, when }) => {',
        replace: 'entries.map(({ tag, fields, when }) => {',
      },
    ],
    tests,
  },
  {
    name: 'a contract uses the original writes after checking their targets',
    edits: [
      {
        file: '../src/transitionEntries.ts',
        find: '  return snapped',
        replace: '  return writes',
      },
    ],
    tests,
  },
  {
    name: 'updateDelta carries a difference past the safe range',
    edits: [
      {
        file: '../src/aggregatesRun.ts',
        find: `  const [was, now] = [contributionOf(aggregate, before), contributionOf(aggregate, after)]
  if (!Number.isSafeInteger(was) || !Number.isSafeInteger(now)) {
    return exactTotal(aggregate, [now, -was]) as A
  }
  const delta = BigInt(now) - BigInt(was)
  if (delta > SAFE_TOTAL || delta < -SAFE_TOTAL) {
    throw new Node.Refusal({
      reason: 'unsafe-integer',
      at: \`Rows.\${foldNames[aggregate._tag]}\`,
      detail: 'the update delta is past ±(2^53−1); replaceTotal keeps the exact total',
    })
  }
  return Number(delta) as A`,
        replace:
          '  return (contributionOf(aggregate, after) - contributionOf(aggregate, before)) as A',
      },
    ],
    tests,
  },
  {
    name: 'replaceTotal does not check its final total',
    edits: [
      {
        file: '../src/aggregatesRun.ts',
        find: `): A =>
  exactTotal(aggregate, [
    total,
    -contributionOf(aggregate, before),
    contributionOf(aggregate, after),
  ]) as A`,
        replace: `): A =>
  Number(
    BigInt(total) - BigInt(contributionOf(aggregate, before)) + BigInt(contributionOf(aggregate, after)),
  ) as A`,
      },
    ],
    tests,
  },
  {
    name: 'symbolic deltas subtract a missing contribution as null',
    edits: [
      {
        file: '../src/aggregatesMake.ts',
        find: `    symbolicInsertDelta: Opt.getOrElse(liftNumber('row'), missing),
    symbolicUpdateDelta: Num.sub(
      Opt.getOrElse(liftNumber('after'), missing),
      Opt.getOrElse(liftNumber('before'), missing),
    ),`,
        replace: `    symbolicInsertDelta: liftNumber('row') as never,
    symbolicUpdateDelta: Num.sub(liftNumber('after') as never, liftNumber('before') as never),`,
      },
    ],
    tests,
  },
]
