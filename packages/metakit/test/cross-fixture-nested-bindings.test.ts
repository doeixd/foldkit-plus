/**
 * W12 item 19, fixture three: nested bindings. Folds inside folds, where the
 * inner body reads the outer element, its own, and a free field of the
 * environment that is itself named `each`, the word an inner binder was once
 * written as. Evaluation, the prepared and partial evaluators, JavaScript, the
 * artifact codec and the two provers all have to keep the three apart; SQL,
 * which holds no list in a column, declines each fold by name.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Node, Num, Ord, Path } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Sql from '@doeixd/metakit/sql'
import {
  codecRoundTrip,
  contradictions,
  expectJsAgrees,
  inMemoryAgreement,
  jsReader,
  proofs,
  reference,
} from './support/crossReaders.js'

const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))
const Item = Schema.Struct({ k: Small, w: Small })
const Items = Schema.Array(Item).check(Schema.isMaxLength(3))
const Env = Schema.Struct({ xs: Items, ys: Items, each: Small })
type Env = typeof Env.Type

// The inner body reads the outer element x, its own element y and the free field `each`.
const crossed = Expr.in(Env.fields, ({ xs, ys, each }) =>
  Arr.any(xs, x => Arr.any(ys, y => Bool.and(Eq.is(x.k, y.k), Ord.gt(Num.add(x.w, y.w), each)))),
)
const covered = Expr.in(Env.fields, ({ xs, ys }) =>
  Arr.every(xs, x => Arr.any(ys, y => Eq.is(x.k, y.k))),
)
const repeated = Expr.in(Env.fields, ({ xs, ys }) =>
  Arr.count(xs, x =>
    Ord.gt(
      Arr.count(ys, y => Eq.is(x.k, y.k)),
      1,
    ),
  ),
)
// The same shape as `crossed`'s key test, reading the outer element twice instead.
const crossKeys = Expr.in(Env.fields, ({ xs, ys }) =>
  Arr.any(xs, x => Arr.any(ys, y => Eq.is(x.k, y.k))),
)
const selfKeys = Expr.in(Env.fields, ({ xs, ys }) =>
  Arr.any(xs, x => Arr.any(ys, () => Eq.is(x.k, x.k))),
)

const some = (...items: ReadonlyArray<readonly [k: number, w: number]>) =>
  items.map(([k, w]) => ({ k, w }))
const samples: ReadonlyArray<Env> = [
  { xs: some([1, 2], [2, 5]), ys: some([2, 9]), each: 10 },
  { xs: some([1, 2], [2, 5]), ys: some([2, 9]), each: 20 },
  { xs: [], ys: some([2, 9]), each: 0 },
  { xs: some([1, 2]), ys: [], each: 0 },
  { xs: some([1, 1], [1, 2]), ys: some([1, 3], [1, 4]), each: 4 },
  // From the wire: the first pair overflows and is refused, the second settles the `any` true.
  // cast: a weight the Schema's bounds do not admit
  { xs: some([1, Number.MAX_SAFE_INTEGER]), ys: some([1, 1], [1, 0]), each: 5 } as never,
  // From the wire: every pair is refused, so the fold is.
  // cast: as above
  { xs: some([1, Number.MAX_SAFE_INTEGER]), ys: some([1, 1], [1, 2]), each: 5 } as never,
]

const raw = {
  crossed: { expr: crossed, result: Schema.Boolean },
  covered: { expr: covered, result: Schema.Boolean },
  repeated: { expr: repeated, result: Schema.Number },
  crossKeys: { expr: crossKeys, result: Schema.Boolean },
  selfKeys: { expr: selfKeys, result: Schema.Boolean },
}
const terms: Record<keyof typeof raw, { expr: Expr.Expr<Env, unknown>; result: Schema.Top }> = raw
const names = Object.keys(terms) as ReadonlyArray<keyof typeof terms>

describe('nested folds are answered as the reference answers them', () => {
  it('the reference keeps the outer element, the inner element and the free field apart', () => {
    const answers = samples.map(sample => reference(crossed, sample))
    // 5 + 9 > 10 holds and > 20 does not: the free `each` is read, not an element's field.
    expect(answers.slice(0, 2)).toEqual([true, false])
    // An any settled true past a refused pair is true; every pair refused, the fold is.
    expect(answers[5]).toBe(true)
    expect(answers[6]).toMatchObject({ reason: 'unsafe-integer' })
    expect(reference(crossKeys, samples[0]!)).toBe(true)
    expect(reference(selfKeys, samples[0]!)).toBe(true)
    expect(reference(crossKeys, { xs: some([1, 1]), ys: some([2, 1]), each: 0 })).toBe(false)
    expect(reference(selfKeys, { xs: some([1, 1]), ys: some([2, 1]), each: 0 })).toBe(true)
  })

  it.each(names)('%s: prepared and partial evaluation', async name => {
    await inMemoryAgreement(terms[name].expr, samples)
  })

  it.each(names)('%s: JavaScript', name => {
    const compiled = jsReader(terms[name].expr)
    if (Result.isFailure(compiled)) throw compiled.failure
    expectJsAgrees(terms[name].expr, compiled.success, samples)
  })

  // A fold's element is named by its depth, so the two folds print apart as they evaluate apart.
  it('prints a read of the outer element apart from a read of the inner one', () => {
    expect(Expr.show(crossKeys)).toBe('any(xs where any(ys where (element.k == element2.k)))')
    expect(Expr.show(selfKeys)).toBe('any(xs where any(ys where (element.k == element.k)))')
  })
})

describe('nested folds on SQL, which holds no list in a column', () => {
  it.each(['postgres', 'sqlite'] as const)('declines each fold by name on %s', dialect => {
    const refusals = (name: keyof typeof terms) => [
      Sql.toValue(terms[name].expr, { dialect, rowPrefix: Path.root() }),
      // A number is no predicate, so only the terms that answer a boolean are asked as one.
      ...(terms[name].result === Schema.Boolean
        ? [
            Sql.toWhere(terms[name].expr as Expr.Expr<Env, boolean | null>, {
              dialect,
              rowPrefix: Path.root(),
            }),
          ]
        : []),
    ]
    for (const name of names) {
      for (const lowered of refusals(name)) {
        expect(Result.isFailure(lowered), name).toBe(true)
        if (Result.isSuccess(lowered)) continue
        expect(lowered.failure._tag).toBe('LowerUnsupportedError')
        expect(lowered.failure.message, name).toMatch(
          /rows\.(any|every|count) over a list: a list held in a column is not lowered to SQL/,
        )
      }
    }
  })
})

describe('nested folds under the abstract checker and the solver', () => {
  const $ = Path.forSchema(Env)
  const meets = Arr.any($.xs, x =>
    Arr.any($.ys, y => Bool.and(Eq.is(x.k, y.k), Ord.gt(Num.add(x.w, y.w), $.each))),
  )
  const goals = {
    // A pair needs a second list with an element: true of every value of the Schema.
    needsAnElement: Expr.implies(meets, Ord.gt(Arr.count($.ys), 0)),
    // False: a pair can meet with one element in `xs`.
    needsTwo: Expr.implies(meets, Ord.gt(Arr.count($.xs), 1)),
  }

  it.each(Object.keys(goals) as ReadonlyArray<keyof typeof goals>)(
    '%s: no verdict contradicts the reference',
    async name => {
      const { abstract, z3 } = await proofs(Env, goals[name])
      expect(abstract._tag).toBe('Unknown')
      expect(contradictions(Env, abstract, goals[name], samples.slice(0, 5))).toEqual([])
      expect(contradictions(Env, z3, goals[name], samples.slice(0, 5))).toEqual([])
      expect(z3._tag).toBe(name === 'needsAnElement' ? 'True' : 'False')
    },
  )

  it('names the fold the solver and the checker leave open', async () => {
    const open = Expr.implies(
      Arr.every($.xs, x => Arr.any($.ys, y => Eq.is(x.k, y.k))),
      Expr.lit(true),
    )
    const { abstract } = await proofs(Env, open)
    expect(abstract._tag === 'Unknown' && Option.isSome(abstract.obligation)).toBe(true)
  })
})

describe('nested folds through the codec', () => {
  it.each(names)('%s: the fingerprint, the printing and the answers survive', async name => {
    await codecRoundTrip(terms[name].expr, { env: Env.fields, result: terms[name].result }, samples)
  })

  it('keeps a read of the outer element apart from a read of the inner one in the fingerprint', async () => {
    const [cross, self] = await Promise.all(
      [crossKeys, selfKeys].map(expr =>
        codecRoundTrip(expr, { env: Env.fields, result: Schema.Boolean }, samples),
      ),
    )
    expect(cross!.fingerprint).not.toBe(self!.fingerprint)
  })

  it('writes an outer element as the distance of its fold, so a free `each` is not captured', async () => {
    const encoded = await Effect.runPromise(Artifact.encodeExpr(crossed))
    const text = JSON.stringify(encoded.nodes)
    expect(text).toContain('"segments":["k"],"bound":0')
    expect(text).toContain('"segments":["k"],"bound":1')
    expect(text).toContain('"segments":["each"],"read"')
    expect(Node.$is('Rows')(Path.nodeOf(crossed))).toBe(true)
  })
})
