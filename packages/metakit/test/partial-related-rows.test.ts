/**
 * Related rows known in part (outside review, row 79). A row's related rows
 * are held under it as `{ rows, whole }`; a partial environment may hold that
 * record without `rows` or without `whole`, or hold rows in part. Such a
 * record is not known: `Expr.residualize` leaves the fold over it open and
 * agrees with evaluation over every full environment that completes the
 * partial one, and `Expr.judge` answers True or False only where every
 * completion does.
 * `pnpm mutate packages/metakit/test/partial-related-rows.mutations.ts`
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Node, Path, Verdict, findFold, keepFold } from '@doeixd/metakit'
import { sameAnswer } from '@doeixd/metakit/build'
import * as Relation from '@doeixd/metakit/relation'

const Parent = Schema.Struct({ id: Schema.Int })
const Child = Schema.Struct({ n: Schema.Int })
const Follows = Relation.make('follows', Child, { cardinality: 'many' })
const { row } = Path.forSchema(Schema.Struct({ row: Parent }))
type Env = { readonly row: typeof Parent.Type }

const full = (rows: ReadonlyArray<typeof Child.Type>, whole: boolean): Env => ({
  row: Relation.withRows({ id: 1 }, Follows, rows, { whole }),
})

/** The full environments a partial one is checked against: those it agrees with. */
const pool: ReadonlyArray<Env> = [
  full([{ n: 1 }, { n: 2 }], true),
  full([{ n: 1 }, { n: 2 }], false),
  full([{ n: 3 }, { n: 2 }], true),
  full([{ n: 3 }, { n: 1 }], true),
  full([], true),
  full([], false),
]

/** Whether `full` holds everything `partial` does (a list element by element, of one length). */
const completes = (partial: unknown, whole: unknown): boolean => {
  if (partial === null || typeof partial !== 'object') return Object.is(partial, whole)
  if (Array.isArray(partial))
    return (
      Array.isArray(whole) &&
      whole.length === partial.length &&
      partial.every((item, index) => completes(item, whole[index]))
    )
  if (whole === null || typeof whole !== 'object' || Array.isArray(whole)) return false
  return Reflect.ownKeys(partial).every(key =>
    completes(Reflect.get(partial, key), Reflect.get(whole, key)),
  )
}

/** A partial environment written as JSON, its `follows` moved under the relation: what a reader told it in part holds. */
const partialOf = (json: string): { readonly row: Readonly<Record<PropertyKey, unknown>> } => {
  const { row: held } = JSON.parse(json)
  const { follows, ...rest } = held
  return { row: { ...rest, [Follows.slot]: follows } }
}

// Untyped, each with the completions in `pool` it has.
const partials = [
  [
    'whole missing, the parent row in part',
    '{ "row": { "follows": { "rows": [{ "n": 1 }, { "n": 2 }] } } }',
  ],
  ['rows missing, the parent row in part', '{ "row": { "follows": { "whole": true } } }'],
  [
    'the record whole, the parent row in part',
    '{ "row": { "follows": { "rows": [{ "n": 1 }, { "n": 2 }], "whole": true } } }',
  ],
  [
    'whole missing, the parent row whole',
    '{ "row": { "id": 1, "follows": { "rows": [{ "n": 1 }, { "n": 2 }] } } }',
  ],
  ['rows missing, the parent row whole', '{ "row": { "id": 1, "follows": { "whole": true } } }'],
  // No related row to leave it open: only the missing `whole` does.
  [
    'no rows and whole missing, the parent row whole',
    '{ "row": { "id": 1, "follows": { "rows": [] } } }',
  ],
  [
    'a related row in part, the parent row whole',
    '{ "row": { "id": 1, "follows": { "rows": [{}, { "n": 2 }], "whole": true } } }',
  ],
  [
    'a related row in part, the parent row in part',
    '{ "row": { "follows": { "rows": [{}, { "n": 2 }], "whole": true } } }',
  ],
  ['neither key, the parent row whole', '{ "row": { "id": 1, "follows": {} } }'],
] as const

const anyOne = Relation.any(row, Follows, element => Eq.is(element.n, 1))

const predicates = [
  ['any n == 1', anyOne],
  ['every n == 1', Relation.every(row, Follows, element => Eq.is(element.n, 1))],
] as const

/** A fold that gives rows themselves, which no `Relation` function makes of a row held with them. */
const given = (fold: Node.Fold): Expr.Expr<Env, unknown> =>
  Expr.fromNode(
    Node.Rows({
      fold,
      over: Node.RowsOver.Related({ of: Path.nodeOf(row), relation: Follows }),
      where: Option.none(),
      value: Option.none(),
      set: [],
      binder: Node.binder(),
    }),
  )

const folds = [
  ...predicates,
  ['count', Relation.count(row, Follows)],
  ['count where n == 1', Relation.count(row, Follows, element => Eq.is(element.n, 1))],
  ['sum of n', Relation.sum(row, Follows, element => element.n)],
  ['the rows themselves', given(keepFold)],
  ['the first row', given(findFold)],
] as const

const each = <E>(exprs: ReadonlyArray<readonly [string, E]>) =>
  exprs.flatMap(([fold, expr]) => partials.map(([held, json]) => [fold, held, expr, json] as const))

const cases = each<Expr.Expr<Env, unknown>>(folds)

describe('a related-rows record known in part', () => {
  it.each(cases)('%s, %s: the residual agrees with every completion', (_, __, expr, json) => {
    const partial = partialOf(json)
    const completions = pool.filter(env => completes(partial, env))
    expect(completions.length).toBeGreaterThan(0)
    const residual = Expr.residualize(expr, partial)
    for (const env of completions) {
      expect(
        sameAnswer(
          Result.merge(Expr.evalResult(expr, env)),
          Result.merge(Expr.evalResult(residual, env)),
        ),
        `${Expr.show(residual)} over ${JSON.stringify(env)}`,
      ).toBe(true)
    }
  })

  it.each(each(predicates))(
    '%s, %s: the judge decides only what every completion does',
    (_, __, expr, json) => {
      const partial = partialOf(json)
      const answers = pool
        .filter(env => completes(partial, env))
        .map(env => Result.merge(Expr.evalResult(expr, env)))
      Verdict.match(Expr.judge(expr, partial), {
        True: () => expect(answers.every(answer => answer === true)).toBe(true),
        False: () => expect(answers.every(answer => answer === false)).toBe(true),
        Unknown: () => undefined,
      })
    },
  )

  it("leaves the review's case open rather than refusing it", () => {
    for (const json of [partials[1][1], partials[3][1]]) {
      expect(Verdict.isUnknown(Expr.judge(anyOne, partialOf(json)))).toBe(true)
    }
  })

  it('still decides a fold over a record held whole', () => {
    expect(Path.nodeOf(Expr.residualize(anyOne, partialOf(partials[2][1])))).toEqual(
      Path.nodeOf(Expr.lit(true)),
    )
    expect(
      Path.nodeOf(Expr.residualize(Relation.count(row, Follows), partialOf(partials[6][1]))),
    ).toEqual(Path.nodeOf(Expr.lit(2)))
  })
})
