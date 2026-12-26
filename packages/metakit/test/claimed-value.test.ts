/**
 * The value an operation claims (`identity`, `absorbing`) is one value to every reader: held as a
 * literal holds one, and given over no element as the result Schema holds it.
 * `pnpm mutate packages/metakit/test/claimed-value.mutations.ts`
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Conformance from '../src/conformance.js'
import { Arr, Eq, Expr, Path, Rec } from '../src/index.js'
import * as Kept from '../src/kept.js'
import * as Operation from '../src/operation.js'

const Best = Schema.Struct({ n: Schema.Int, by: Schema.Option(Schema.String) })
type Best = typeof Best.Type
const $ = Path.forSchema(Schema.Struct({ rows: Schema.Array(Best), one: Best }))

/** The better of two, whose identity holds `by`. */
const better = (by: Option.Option<string>) =>
  Operation.define({
    id: 'best.better',
    args: [Best, Best],
    returns: Best,
    claims: {
      commutative: true,
      associative: true,
      identity: { value: { n: 0, by }, side: 'both' },
    },
  })
const implementing = (op: ReturnType<typeof better>) =>
  Operation.implementations(
    'claimed-value',
    Operation.implement(op, (a, b) => (a.n >= b.n ? a : b)),
  )

const byNobody = Option.none<string>()
const row: Best = { n: 3, by: Option.some('ada') }

describe.each([
  ['a none', byNobody],
  ['a some', Option.some('nil')],
])('an identity that holds %s', (_, by) => {
  const op = better(by)
  const foreign = implementing(op)
  const best = Arr.reduce($.rows, op, each => each)

  it('is what the operation declares', () => {
    expect(Operation.validate(op)).toBe(op)
  })

  it('is the answer over no row, and is left out of the answer over some', () => {
    const over = (rows: ReadonlyArray<Best>) =>
      Expr.evalResult(best, { rows, one: { n: 0, by } }, { foreign })
    expect(over([])).toEqual(Result.succeed({ n: 0, by }))
    expect(over([row])).toEqual(Result.succeed(row))
  })

  it('reads and compares as the same value from the state does', () => {
    const env = { rows: [], one: { n: 0, by } }
    expect(Expr.eval(Eq.is(best, $.one), env, { foreign })).toBe(true)
    expect(
      Expr.eval(
        Eq.is(
          Rec.get(best, each => each.by),
          null,
        ),
        env,
        { foreign },
      ),
    ).toBe(Option.isNone(by))
  })

  it('is what a kept fold of no row gives, and gives again when its last row leaves', () => {
    const fold = Kept.reduce(Best, op, each => each, foreign)
    expect(Kept.foldOutcome(Kept.initFold(fold, []))).toEqual(Kept.keptValue({ n: 0, by }))
    const one = Kept.initFold(fold, [['a', row]])
    expect(Kept.foldOutcome(one)).toEqual(Kept.keptValue(row))
    const left = Kept.stepFold(one, [Kept.removedDelta('a', row)])
    expect(Kept.foldOutcome(left)).toEqual(Kept.keptValue({ n: 0, by }))
  })
})

it('is checked against the implementation as a value of the operation', () => {
  const Named = Schema.Struct({ by: Schema.Option(Schema.Int) })
  const first = Operation.define({
    id: 'named.first',
    args: [Named, Named],
    returns: Named,
    claims: { identity: { value: { by: Option.none() }, side: 'both' } },
  })
  const checked = (run: (a: typeof Named.Type, b: typeof Named.Type) => typeof Named.Type) =>
    Conformance.checkOperation(
      first,
      Operation.implementations('named', Operation.implement(first, run)),
    ).failures
  expect(checked((a, b) => (Option.isSome(a.by) ? a : b))).toEqual([])
  expect(checked(a => a)).not.toEqual([])
})

it('is refused by name where its result Schema does not admit it', () => {
  const Small = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 9 }))
  const op = Operation.define({
    id: 'small.max',
    args: [Small, Small],
    returns: Small,
    claims: { commutative: true, associative: true, identity: { value: 0, side: 'both' } },
  })
  const foreign = Operation.implementations(
    'small',
    Operation.implement(op, (a, b) => Math.max(a, b)),
  )
  const rows = Path.forSchema(Schema.Struct({ rows: Schema.Array(Small) })).rows
  expect(
    Expr.evalResult(
      Arr.reduce(rows, op, each => each),
      { rows: [] },
      { foreign },
    ),
  ).toMatchObject({ failure: { reason: 'ill-typed', at: 'small.max' } })
  expect(
    Kept.foldOutcome(
      Kept.initFold(
        Kept.reduce(Small, op, each => each, foreign),
        [],
      ),
    ),
  ).toMatchObject({ refusal: { reason: 'ill-typed', at: 'small.max' } })
  expect(() => Operation.validate(op)).toThrow(/the identity of "small.max" is 0/)
})

it('is refused where the operation is defined if no literal can hold it', () => {
  const At = Schema.Struct({ at: Schema.Date })
  expect(() =>
    Operation.define({
      id: 'at.first',
      args: [At, At],
      returns: At,
      claims: { identity: { value: { at: new Date(0) }, side: 'both' } },
    }),
  ).toThrow(/cannot be the identity of "at.first"/)
})

it('names one definition, however its value was built', () => {
  const described = (by: Option.Option<string>) => Operation.describe(better(by)).claims
  expect(described(byNobody)).toEqual({
    commutative: true,
    associative: true,
    identity: { value: { n: 0, by: null }, side: 'both' },
  })
  expect(described(Option.some('nil'))).not.toEqual(described(byNobody))
})
