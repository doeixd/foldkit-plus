/**
 * A claim that is true by what a builder gives (`Sets.difference(a, b)` meets
 * no `b`) is proved of the function it is the result of, and its opposite is
 * not. Each public builder that gives a list, a set, an `Option` or a record
 * stands here with one such claim. A result has no Schema of its own unless
 * the function `returns` one, so the prover goes by what the builder gives.
 * `pnpm mutate packages/metakit/test/builder-claims.mutations.ts`
 */
import { Arr, Bool, Eq, Expr, Num, Opt, Ord, Rec, Sets, Transition } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'
import * as Prove from '@doeixd/metakit/prove'
import { Effect, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

const Role = Schema.Literals(['read', 'write', 'admin'])
const Roles = Schema.Array(Role)
const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))
const Row = Schema.Struct({ id: Small, x: Small })
const Rows = Schema.Array(Row).check(Schema.isMaxLength(3))
const Pair = Schema.Struct({ a: Small, b: Schema.String })
const Maybe = Schema.Struct({ o: Schema.Option(Small), a: Small })
const Lists = { xs: Roles, ys: Roles }

const branched = Fn.make({ n: Small, ...Lists }, ({ n, xs, ys }) =>
  Expr.when(Ord.gt(n, 5), { then: Sets.union(xs, ys), else: Sets.difference(xs, ys) }),
)
const union = Fn.make(Lists, ({ xs, ys }) => Sets.union(xs, ys))
const intersect = Fn.make(Lists, ({ xs, ys }) => Sets.intersect(xs, ys))
const difference = Fn.make(Lists, ({ xs, ys }) => Sets.difference(xs, ys))
const symDiff = Fn.make(Lists, ({ xs, ys }) => Sets.symDiff(xs, ys))
const include = Fn.make({ xs: Roles, role: Role }, ({ xs, role }) => Sets.include(xs, role))
const exclude = Fn.make({ xs: Roles, role: Role }, ({ xs, role }) => Sets.exclude(xs, role))
const declared = Fn.make({ set: Sets.of(Role), xs: Roles }, ({ set, xs }) => Sets.union(set, xs))
const keep = Fn.make({ rows: Rows }, ({ rows }) => Arr.keep(rows, row => Ord.gt(row.x, 3)))
const find = Fn.make({ rows: Rows }, ({ rows }) => Arr.find(rows, row => Ord.gt(row.x, 3)))
const counted = Fn.make({ rows: Rows }, ({ rows }) => Arr.count(rows, row => Ord.gt(row.x, 3)))
const given = Fn.make({ rows: Rows }, ({ rows }) => rows)
const literal = Fn.make({ n: Small }, () => Expr.lit(['read', 'write']))
const makes = Fn.make({ n: Small }, ({ n }) => Rec.make(Pair, { a: n, b: 'x' }))
const makesList = Fn.make(Lists, ({ xs, ys }) =>
  Rec.make(Schema.Struct({ left: Roles }), { left: Sets.difference(xs, ys) }),
)
const makesOption = Fn.make({ n: Small }, ({ n }) => Rec.make(Maybe, { o: n, a: 1 }))
const withField = Fn.make({ pair: Pair, n: Small }, ({ pair, n }) => Rec.with(pair, { a: n }))
const holding = Fn.make({ maybe: Maybe }, ({ maybe }) => maybe)
const orElse = Fn.make({ o: Schema.Option(Small) }, ({ o }) => Opt.getOrElse(o, 7))
const mapped = Fn.make({ o: Schema.Option(Small) }, ({ o }) => Opt.map(o, v => Num.add(v, 1)))
const filtered = Fn.make({ o: Schema.Option(Small) }, ({ o }) => Opt.filter(o, v => Ord.gt(v, 3)))
const composed = Fn.compose(
  Fn.make({ n: Small }, ({ n }) => Num.add(n, 1)),
  Fn.make({ m: Schema.Int }, ({ m }) => Num.add(m, 1)),
)

type Proofs = readonly [holds: () => Proof, wrong: () => Proof]
type Proof = ReturnType<typeof Prove.fn>

const proofs = <P extends Fn.ParamSchemas, R>(holds: Fn.Fn<P, R>, wrong: Fn.Fn<P, R>): Proofs => [
  () => Prove.fn(holds),
  () => Prove.fn(wrong),
]

/** A step that writes what a builder gives, and what it promises of the state it leaves: true, and not. */
const State = Schema.Struct({ pair: Pair, o: Schema.NullOr(Schema.Int), roles: Roles })
const Input = Schema.Struct({ o: Schema.Option(Small), n: Small, xs: Roles, ys: Roles })
type Step = Parameters<typeof Transition.make<typeof State, typeof Input>>[0]
type Promised = NonNullable<Step['ensures']>
const steps = (apply: Step['apply'], ...ensures: readonly [Promised, Promised]): Proofs => {
  const proofOf = (promise: Promised) => () =>
    Prove.transition(
      State,
      Transition.make({ state: State, input: Input, apply, ensures: promise }),
    )
  return [proofOf(ensures[0]), proofOf(ensures[1])]
}
const written: Record<string, Proofs> = {
  'Rec.make, written': steps(
    ({ state, input }) => [Transition.set(state.pair, Rec.make(Pair, { a: input.n, b: 'x' }))],
    ({ next, input }) => Eq.is(next.pair.a, input.n),
    ({ next, state }) => Eq.is(next.pair.a, state.pair.a),
  ),
  'Opt.map, written': steps(
    ({ state, input }) => [
      Transition.set(
        state.o,
        Opt.map(input.o, v => Num.add(v, 1)),
      ),
    ],
    ({ next }) => Bool.or(Opt.isNone(next.o), Ord.gt(next.o, 0)),
    ({ next }) => Bool.or(Opt.isNone(next.o), Ord.gt(next.o, 1)),
  ),
  'Sets.difference, written': steps(
    ({ state, input }) => [Transition.set(state.roles, Sets.difference(input.xs, input.ys))],
    ({ next, input }) => Sets.disjoint(next.roles, input.ys),
    ({ next, input }) => Sets.disjoint(next.roles, input.xs),
  ),
}

/** Each builder's function with a claim that is true of it, and with one that is not. */
const claims: Record<string, Proofs> = {
  'Sets.union': proofs(
    union.ensures(({ params, result }) => Sets.subset(params.xs, result)),
    union.ensures(({ params, result }) => Sets.subset(result, params.xs)),
  ),
  'Sets.intersect': proofs(
    intersect.ensures(({ params, result }) => Sets.subset(result, params.ys)),
    intersect.ensures(({ params, result }) => Sets.subset(params.ys, result)),
  ),
  'Sets.difference': proofs(
    difference.ensures(({ params, result }) => Sets.disjoint(result, params.ys)),
    difference.ensures(({ params, result }) => Sets.disjoint(result, params.xs)),
  ),
  'Sets.symDiff': proofs(
    symDiff.ensures(({ params, result }) => Sets.subset(result, Sets.union(params.xs, params.ys))),
    symDiff.ensures(({ params, result }) => Sets.subset(result, params.xs)),
  ),
  'Sets.include': proofs(
    include.ensures(({ params, result }) => Sets.has(result, params.role)),
    include.ensures(({ params, result }) => Sets.subset(result, params.xs)),
  ),
  'Sets.exclude': proofs(
    exclude.ensures(({ params, result }) => Bool.not(Sets.has(result, params.role))),
    exclude.ensures(({ params, result }) => Sets.subset(params.xs, result)),
  ),
  'Sets.of, a declared set': proofs(
    declared.ensures(({ params, result }) => Sets.subset(params.xs, result)),
    declared.ensures(({ params, result }) => Sets.subset(result, params.xs)),
  ),
  'a branch of sets': proofs(
    branched.ensures(({ params, result }) => Sets.subset(result, Sets.union(params.xs, params.ys))),
    branched.ensures(({ params, result }) => Sets.subset(params.xs, result)),
  ),
  'Arr.keep': proofs(
    keep.ensures(({ result }) => Arr.every(result, row => Ord.gt(row.x, 3))),
    keep.ensures(({ result }) => Arr.every(result, row => Ord.gt(row.x, 4))),
  ),
  'Arr.find': proofs(
    find.ensures(({ result }) => Bool.or(Opt.isNone(result), Ord.gt(result.x, 3))),
    find.ensures(({ result }) => Bool.or(Opt.isNone(result), Ord.gt(result.x, 4))),
  ),
  'Arr.count': proofs(
    counted.ensures(({ result }) => Ord.lte(result, 3)),
    counted.ensures(({ result }) => Ord.lte(result, 2)),
  ),
  'a list as given': proofs(
    given.ensures(({ result }) => Arr.every(result, row => Ord.gte(row.x, 0))),
    given.ensures(({ result }) => Arr.every(result, row => Ord.gt(row.x, 0))),
  ),
  'a list written out': proofs(
    literal.ensures(({ result }) => Arr.has(result, 'read')),
    literal.ensures(({ result }) => Arr.has(result, 'admin')),
  ),
  'Rec.make': proofs(
    makes.ensures(({ params, result }) => Eq.is(result.a, params.n)),
    makes.ensures(({ result }) => Eq.is(result.a, 1)),
  ),
  'Rec.make, of a set': proofs(
    makesList.ensures(({ params, result }) => Sets.disjoint(result.left, params.ys)),
    makesList.ensures(({ params, result }) => Sets.disjoint(result.left, params.xs)),
  ),
  'Rec.make, of an Option': proofs(
    makesOption.ensures(({ params, result }) => Eq.is(result.o, params.n)),
    makesOption.ensures(({ result }) => Opt.isNone(result.o)),
  ),
  'Rec.with': proofs(
    withField.ensures(({ params, result }) => Eq.is(result.a, params.n)),
    withField.ensures(({ params, result }) => Eq.is(result.a, params.pair.a)),
  ),
  'a record with an Option as given': proofs(
    holding.ensures(({ params, result }) =>
      Eq.is(Opt.isNone(result.o), Opt.isNone(params.maybe.o)),
    ),
    holding.ensures(({ result }) => Opt.isNone(result.o)),
  ),
  'Opt.getOrElse': proofs(
    orElse.ensures(({ result }) => Ord.gte(result, 0)),
    orElse.ensures(({ result }) => Ord.gte(result, 7)),
  ),
  'Opt.map': proofs(
    mapped.ensures(({ result }) => Bool.or(Opt.isNone(result), Ord.gt(result, 0))),
    mapped.ensures(({ result }) => Bool.or(Opt.isNone(result), Ord.gt(result, 1))),
  ),
  'Opt.filter': proofs(
    filtered.ensures(({ result }) => Bool.or(Opt.isNone(result), Ord.gt(result, 3))),
    filtered.ensures(({ result }) => Bool.or(Opt.isNone(result), Ord.gt(result, 4))),
  ),
  'Fn.compose': proofs(
    composed.ensures(({ params, result }) => Ord.gt(result, params.n)),
    composed.ensures(({ params, result }) => Eq.is(result, params.n)),
  ),
  ...written,
}

describe('a claim true by what a builder gives', () => {
  it('is proved, or is one of those listed here, which are only to grow fewer', async () => {
    const unknown: Record<string, string> = {}
    for (const [name, [claim]] of Object.entries(claims)) {
      const proof = await Effect.runPromise(claim())
      expect(proof._tag, name).not.toBe('False')
      if (proof._tag === 'Unknown') unknown[name] = proof.reason
    }
    expect(unknown).toMatchInlineSnapshot(`
      {
        "Arr.find": "a rule reads a field of a value rows.find computes",
        "Arr.keep": "z3 lowering unsupported: the fold rows.keep",
        "Rec.make": "z3 lowering unsupported: rec.make",
        "Rec.make, of a set": "z3 lowering unsupported: rec.make",
        "Rec.make, of an Option": "z3 lowering unsupported: rec.make",
        "Rec.with": "z3 lowering unsupported: rec.make",
        "Sets.difference, written": ""set.difference(input.xs, input.ys)" is not known to be what the field takes",
      }
    `)
  }, 60_000)

  it.each(Object.entries(claims))('is not proved of its opposite: %s', async (_, [, wrong]) => {
    expect((await Effect.runPromise(wrong()))._tag).not.toBe('True')
  })
})
