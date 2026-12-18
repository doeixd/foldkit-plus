/**
 * W12 item 67 phase 0, the write half of the hold plan: the reproductions of
 * the issues whose logical value is stored without the plan's write (phases 1
 * and 5). Each still breaks and is held by `stillBroken`, so the phase that
 * fixes it fails here until the marker becomes the law it states.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Expr, Path, Rec } from '@doeixd/metakit'
import { stillBroken } from './support/holdLaw.js'

/** `thunk`'s value, or none where it refused by name (`[metakit…`); any other throw is a crash and fails. */
const written = <A>(thunk: () => A): Option.Option<A> => {
  try {
    return Option.some(thunk())
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('[metakit')) return Option.none()
    throw error
  }
}

/** A write's result is admitted by its Schema, or the write refused. */
const admittedOrRefused = <A>(schema: Schema.Schema<A>, result: Option.Option<unknown>): boolean =>
  Option.match(result, { onNone: () => true, onSome: Schema.is(schema) })

describe('W12 item 67: the write half', () => {
  it('#790: Rec.merge keeps the merged Schema whichever side lists the field', () => {
    const A = Schema.Struct({ n: Schema.Int })
    const B = Schema.Struct({ n: Schema.optionalKey(Schema.String) })
    const p = Path.from(Schema.Struct({ a: A, b: B }))
    const env = { a: { n: 1 }, b: {} }
    const m = Rec.merge(p.a, Rec.make(B, {}))
    const merged = Result.getOrThrow(Expr.evalResult(m, env))
    const schema = Option.getOrThrow(Rec.schemaOf(m))
    expect(Result.getOrThrow(Expr.evalResult(Rec.merge(p.a, p.b), env))).toEqual({})
    stillBroken(790, 'the merged value fits the merged Schema', Schema.is(schema)(merged))
  })

  it('#791: Rec.pick and Rec.with beneath a null ancestor give null', () => {
    const Row = Schema.Struct({ n: Schema.Int })
    const p = Path.from(Schema.Struct({ c: Schema.NullOr(Schema.Struct({ row: Row })) }))
    const env = { c: null }
    expect(Result.getOrThrow(Expr.evalResult(p.c.row, env))).toBeNull()
    const picked = Expr.evalResult(
      Rec.pick(p.c.row, r => [r.n]),
      env,
    )
    const changed = Expr.evalResult(Rec.with(p.c.row, { n: 5 }), env)
    stillBroken(
      791,
      'a record built beneath a null ancestor is null',
      Result.getOrThrow(picked) === null && Result.getOrThrow(changed) === null,
    )
  })

  it('#792: Rec.with keeps an untouched required undefined field', () => {
    const R = Schema.Struct({ x: Schema.UndefinedOr(Schema.String), y: Schema.Int })
    const p = Path.from(Schema.Struct({ a: R }))
    const env = { a: { x: undefined, y: 1 } }
    const changed = Result.getOrThrow(Expr.evalResult(Rec.with(p.a, { y: 2 }), env))
    stillBroken(792, 'the changed record fits its Schema', Schema.is(R)(changed))
  })

  it('#813: Path.set refuses null into an Int place (its type already does)', () => {
    const S = Schema.Struct({ n: Schema.Int })
    const p = Path.from(S)
    // @ts-expect-error null is no Int: the type refuses it since 4ceb14bc2; the runtime write is phase 1's
    const next = written(() => Path.set(p.n, { n: 1 }, null))
    stillBroken(813, 'the runtime write is refused or admitted', admittedOrRefused(S, next))
  })

  it('#814: Path.set of null keeps the declared storage of absence', () => {
    const S = Schema.Struct({
      u: Schema.UndefinedOr(Schema.Int),
      opt: Schema.optionalKey(Schema.Int),
    })
    const p = Path.from(S)
    const base: typeof S.Type = { u: undefined }
    expect(Schema.is(S)(base)).toBe(true)
    const u = written(() => Path.set(p.u, base, null))
    const opt = written(() => Path.set(p.opt, base, null))
    stillBroken(
      814,
      'a null write is stored as its place holds absence, or refused',
      admittedOrRefused(S, u) && admittedOrRefused(S, opt),
    )
  })

  it('#815: Path.set beneath a null parent refuses rather than building a record', () => {
    const S = Schema.Struct({ r: Schema.NullOr(Schema.Struct({ x: Schema.Int, y: Schema.Int })) })
    const p = Path.from(S)
    const base: typeof S.Type = { r: null }
    const next = written(() => Path.set(p.r.x, base, 5))
    stillBroken(815, 'the child write is refused or admitted', admittedOrRefused(S, next))
  })

  it("#816: Path.set neither switches a union's tag alone nor writes another member's field", () => {
    const X = Schema.Union([
      Schema.TaggedStruct('A', { v: Schema.Int, a: Schema.Int }),
      Schema.TaggedStruct('B', { v: Schema.String, b: Schema.Int }),
    ])
    const S = Schema.Struct({ x: X })
    const p = Path.from(S)
    const base: typeof S.Type = { x: { _tag: 'A', v: 1, a: 8 } }
    const tag = written(() => Path.set(p.x._tag, base, 'B'))
    const field = written(() => Path.set(p.x.v, base, 'string'))
    stillBroken(
      816,
      'each write is refused or admitted',
      admittedOrRefused(S, tag) && admittedOrRefused(S, field),
    )
  })

  it('#817: a schema-free path reads an Option the same way through every reader', () => {
    type R = { n: Option.Option<number> }
    const state: R = { n: Option.some(5) }
    const p = Path.of<R>().n
    const got = Path.get(p, state)
    const evaluated = Expr.evaluate(Path.field<R, 'n'>('n'), state)
    // Storage, as part G says a schema-free path reads: the Option itself, by every reader.
    stillBroken(
      817,
      'Path.get and evaluation read the same stored Option',
      Option.isSome(got) && Option.isOption(got.value) && Option.isOption(evaluated),
    )
  })

  it('#818: Arr.with of null stores an UndefinedOr element as undefined, or refuses', () => {
    const L = Schema.Array(Schema.UndefinedOr(Schema.Int))
    const w = Arr.with(Path.from(Schema.Struct({ ns: L })).ns, 0, null)
    const list = Expr.evalResult(w, { ns: [1] })
    stillBroken(
      818,
      'the written list fits its Schema or the write refused',
      Result.match(list, { onSuccess: Schema.is(L), onFailure: () => true }),
    )
  })
})
