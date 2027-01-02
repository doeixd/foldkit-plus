/**
 * Each part of #706's fix put back as it was: `evaluate`'s own fold for
 * `every` and `any`, for `min` and `max`, and for `sum`, and the SQL that
 * refused `any` and `every` on any refused row or let a non-finite extreme by.
 *   `pnpm mutate packages/metakit/test/aggregates-kernel-conformance.mutations.ts`
 */
const aggregates = '../src/aggregatesRun.ts'
const aggregatesSql = '../src/aggregatesSql.ts'
const tests = ['packages/metakit/test/aggregates-kernel-conformance.test.ts']

export default [
  {
    name: 'every and any refuse on any refused row',
    edits: [
      {
        file: aggregates,
        find: 'Every: ({ expr }) => kernelFold(everyFold, { where: nodeOf(expr) }),',
        replace:
          'Every: ({ expr }) => (rows: ReadonlyArray<unknown>) => rows.reduce((acc: boolean, row) => acc && evalNode(nodeOf(expr), row) === true, true),',
      },
      {
        file: aggregates,
        find: 'Any: ({ expr }) => kernelFold(anyFold, { where: nodeOf(expr) }),',
        replace:
          'Any: ({ expr }) => (rows: ReadonlyArray<unknown>) => rows.reduce((acc: boolean, row) => acc || evalNode(nodeOf(expr), row) === true, false),',
      },
    ],
    tests,
  },
  {
    name: 'min and max let NaN win and pass an infinity',
    edits: [
      {
        file: aggregates,
        find: 'const of = kernelFold(minFold, { value: nodeOf(expr) })\n      return (rows: ReadonlyArray<unknown>) => Option.fromNullOr(of(rows))',
        replace:
          'return (rows: ReadonlyArray<unknown>) => rows.reduce((acc: Option.Option<number>, row) => { const v = evalNode(nodeOf(expr), row) as number | null; return isMissing(v) ? acc : Option.isNone(acc) || Number.isNaN(v) || v < acc.value ? Option.some(v) : acc }, Option.none<number>())',
      },
      {
        file: aggregates,
        find: 'const of = kernelFold(maxFold, { value: nodeOf(expr) })\n      return (rows: ReadonlyArray<unknown>) => Option.fromNullOr(of(rows))',
        replace:
          'return (rows: ReadonlyArray<unknown>) => rows.reduce((acc: Option.Option<number>, row) => { const v = evalNode(nodeOf(expr), row) as number | null; return isMissing(v) ? acc : Option.isNone(acc) || Number.isNaN(v) || v > acc.value ? Option.some(v) : acc }, Option.none<number>())',
      },
    ],
    tests,
  },
  {
    name: 'sum totals by BigInt, which throws on a fraction',
    edits: [
      {
        file: aggregates,
        find: 'Sum: ({ contribution }) => kernelFold(sumFold, { value: nodeOf(contribution) }),',
        replace:
          'Sum: ({ contribution }) => (rows: ReadonlyArray<unknown>) => Number(rows.reduce<bigint>((acc, row) => acc + BigInt((evalNode(nodeOf(contribution), row) as number | null) ?? 0), 0n)),',
      },
    ],
    tests,
  },
  {
    name: 'SQL any and every are refused on any refused row',
    edits: [
      {
        file: aggregatesSql,
        find: "{ domain: 'boolean', settles: x => (postgres ? `(${x}) IS NOT TRUE` : `(${x}) IS NOT 1`) },",
        replace: "{ domain: 'boolean' },",
      },
      {
        file: aggregatesSql,
        find: "{ domain: 'boolean', settles: x => (postgres ? `(${x}) IS TRUE` : `(${x}) IS 1`) },",
        replace: "{ domain: 'boolean' },",
      },
    ],
    tests,
  },
  {
    name: 'SQL min and max are not refused over a value that is not finite',
    edits: [
      {
        file: aggregatesSql,
        find: '? combineChecks(nonFiniteScreens(dialect, [[node, lowered.success]]))',
        replace: '? []',
      },
    ],
    tests,
  },
]
