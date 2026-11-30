/**
 * Each part of #706's fix put back as it was: `evaluate`'s own fold for
 * `every` and `any`, for `min` and `max`, and for `sum`, and the SQL that
 * refused `any` and `every` on any refused row or let a non-finite extreme by.
 *   `pnpm mutate packages/metakit/test/aggregates-kernel-conformance.mutations.ts`
 */
const aggregates = '../src/aggregates.ts'
const aggregatesSql = '../src/aggregatesSql.ts'
const tests = ['packages/metakit/test/aggregates-kernel-conformance.test.ts']

export default [
  {
    name: 'every and any refuse on any refused row',
    edits: [
      {
        file: aggregates,
        find: 'const evaluate = kernelFold(fold, { where: expr.node }) as (rows: ReadonlyArray<Row>) => boolean',
        replace:
          'const evaluate = (rows: ReadonlyArray<Row>) => rows.reduce((acc, row) => (decisive ? acc || Expr.eval(expr, row) === true : acc && Expr.eval(expr, row) === true), !decisive)',
      },
    ],
    tests,
  },
  {
    name: 'min and max let NaN win and pass an infinity',
    edits: [
      {
        file: aggregates,
        find: 'const evaluate = (rows: ReadonlyArray<Row>) => Option.fromNullOr(of(rows) as number | null)',
        replace:
          'const evaluate = (rows: ReadonlyArray<Row>) => rows.reduce((acc: Option.Option<number>, row) => { const v = Expr.eval(expr, row); return isMissing(v) ? acc : Option.isNone(acc) || Number.isNaN(v) || better(v, acc.value) ? Option.some(v) : acc }, Option.none<number>()); void of',
      },
    ],
    tests,
  },
  {
    name: 'sum totals by BigInt, which throws on a fraction',
    edits: [
      {
        file: aggregates,
        find: 'kernelFold(sumFold, { value: contribution.node }),',
        replace:
          '(rows: ReadonlyArray<unknown>) => Number(rows.reduce<bigint>((acc, row) => acc + BigInt((Expr.eval(contribution, row as never) as number | null) ?? 0), 0n)),',
      },
    ],
    tests,
  },
  {
    name: 'SQL any and every are refused on any refused row',
    edits: [
      { file: aggregatesSql, find: '{ settles: x => `(${x}) IS NOT TRUE` },', replace: '{},' },
      { file: aggregatesSql, find: '{ settles: x => `(${x}) IS TRUE` },', replace: '{},' },
    ],
    tests,
  },
  {
    name: 'SQL min and max are not refused over a value that is not finite',
    edits: [
      {
        file: aggregatesSql,
        find: '? combineChecks(nonFiniteScreens(dialect, [[expr.node, lowered.success]]))',
        replace: '? []',
      },
    ],
    tests,
  },
]
