/** Functions over a row that holds nothing in every way a Schema can say so, drawn from a seed, and rows for them. */
import { Bool, Eq, Expr, Num, Opt, Ord } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'
import * as Prove from '@doeixd/metakit/prove'
import { Option, type Result, Schema } from 'effect'
import { drawBelow } from './keys.js'

const { NullOr, Struct, UndefinedOr, optional, optionalKey } = Schema
const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 }))
const Inner = Struct({ a: Schema.Option(Small), k: optionalKey(Small), z: Small })
const Row = Struct({
  i: Small,
  n: NullOr(Small),
  o: Schema.Option(Small),
  k: optionalKey(Small),
  q: optional(Small),
  u: UndefinedOr(Small),
  b: Schema.Boolean,
  inner: Inner,
  list: Schema.Array(Inner),
})
type Row = typeof Row.Type

const drawing = (seed: number) => {
  const below = drawBelow(seed)
  return {
    below,
    one: <A>(choices: readonly [A, ...ReadonlyArray<A>]): A => choices[below(choices.length)]!,
  }
}
type Drawing = ReturnType<typeof drawing>

const drawInner = ({ below }: Drawing): typeof Inner.Type => ({
  a: below(3) === 0 ? Option.none() : Option.some(below(4)),
  ...(below(2) === 0 ? {} : { k: below(4) }),
  z: below(4),
})

const drawRow = (draw: Drawing): Row => {
  const { below } = draw
  return {
    i: below(4),
    n: below(3) === 0 ? null : below(4),
    o: below(3) === 0 ? Option.none() : Option.some(below(4)),
    ...(below(3) === 0 ? {} : { k: below(4) }),
    ...(below(3) === 0 ? {} : { q: below(2) === 0 ? undefined : below(4) }),
    u: below(3) === 0 ? undefined : below(4),
    b: below(2) === 0,
    inner: drawInner(draw),
    list: Array.from({ length: below(3) }, () => drawInner(draw)),
  }
}

/** `count` rows drawn from `seed`. */
export const drawnRows = (seed: number, count: number): ReadonlyArray<Row> => {
  const draw = drawing(seed)
  return Array.from({ length: count }, () => drawRow(draw))
}

/** What is asked of a function: its proof, and a run of it. */
const asked = <R>(fn: Fn.Fn<{ readonly r: typeof Row }, R>) => ({
  proof: Prove.fn(fn, { timeoutMs: 4_000 }),
  ran: (r: Row): Result.Result<unknown, unknown> => Fn.runChecked(fn, { r }),
})

/** A function of a row drawn from `seed`, its result declared and perhaps promised something. */
export const drawnFn = (seed: number) => {
  const draw = drawing(seed)
  const { below, one } = draw
  const same = Fn.make({ r: Row }, ({ r }) => r)
  type Term = Expr.Expr<{ readonly r: Row }, number | null>
  type Test = Expr.Expr<{ readonly r: Row }, boolean | null>
  const asNumber = Fn.make({ r: Row }, ({ r }) => {
    const leaves: readonly [Term, ...ReadonlyArray<Term>] = [
      r.i,
      r.n,
      r.o,
      r.k,
      r.q,
      r.u,
      r.inner.a,
      r.inner.k,
      r.inner.z,
    ]
    const test = (): Test =>
      one<() => Test>([
        () => r.b,
        () => Opt.isNone(one(leaves)),
        () => Ord.lte(one(leaves), one(leaves)),
        () => Bool.not(Eq.is(one(leaves), one(leaves))),
      ])()
    const term = (depth: number): Term =>
      depth === 0 || below(3) === 0
        ? one(leaves)
        : one<() => Term>([
            () => Num.min(term(depth - 1), term(depth - 1)),
            () => Opt.getOrElse(term(depth - 1), term(depth - 1)),
            () => Expr.when(test(), { then: term(depth - 1), else: term(depth - 1) }),
          ])()
    return term(2)
  })
  const inner = Fn.make({ r: Row }, ({ r }) => r.inner).returns(Inner)
  return one([
    () => asked(same.returns(Row)),
    () => asked(inner),
    () => asked(Fn.make({ r: Row }, ({ r }) => r.list).returns(Schema.Array(Inner))),
    () => asked(inner.ensures(({ params, result }) => Eq.is(result.a, params.r.inner.a))),
    () => asked(asNumber.returns(NullOr(Small))),
    () =>
      asked(
        asNumber
          .returns(NullOr(Small))
          .ensures(({ params, result }) => Ord.lte(result, params.r.i)),
      ),
  ])()
}
