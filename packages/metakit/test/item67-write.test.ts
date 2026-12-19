/**
 * W12 item 67 phase 0, the write half of the hold plan: the reproductions of
 * the issues whose logical value is stored without the plan's write (phases 1
 * and 5). Phase 1's are asserted; each that still breaks is held by
 * `stillBroken`, so the phase that fixes it fails here until the marker
 * becomes the law it states.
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
    // The right Schema declares `n`, so the merged `n` is the right's, left out as it leaves it out.
    expect(merged).toEqual({})
    expect(Schema.is(schema)(merged)).toBe(true)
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
    expect(Result.getOrThrow(picked)).toBeNull()
    expect(Result.getOrThrow(changed)).toBeNull()
    // A present ancestor still builds the record.
    const present = { c: { row: { n: 1 } } }
    expect(Result.getOrThrow(Expr.evalResult(Rec.with(p.c.row, { n: 5 }), present))).toEqual({
      n: 5,
    })
  })

  it('#792: Rec.with keeps an untouched required undefined field', () => {
    const R = Schema.Struct({ x: Schema.UndefinedOr(Schema.String), y: Schema.Int })
    const p = Path.from(Schema.Struct({ a: R }))
    const env = { a: { x: undefined, y: 1 } }
    const changed = Result.getOrThrow(Expr.evalResult(Rec.with(p.a, { y: 2 }), env))
    // The field's null is stored as the field holds absence: undefined, its key kept.
    expect(changed).toStrictEqual({ x: undefined, y: 2 })
    expect(Schema.is(R)(changed)).toBe(true)
    // A null written to a field that may be left out leaves it out; to an Int field, it refuses.
    const O = Schema.Struct({ o: Schema.optionalKey(Schema.Int), n: Schema.Int })
    const q = Path.from(Schema.Struct({ b: O, m: Schema.NullOr(Schema.Int) }))
    const built = Expr.evalResult(Rec.make(O, { o: q.m, n: 1 }), { b: { n: 0 }, m: null })
    expect(Result.getOrThrow(built)).toStrictEqual({ n: 1 })
    // @ts-expect-error a nullable value is no Int: the type refuses it, and the runtime write does too
    const refused = Expr.evalResult(Rec.make(O, { n: q.m }), { b: { n: 0 }, m: null })
    expect(Result.isFailure(refused) ? refused.failure.reason : 'built').toBe('ill-typed')
  })

  it('#813: Path.set refuses null into an Int place (its type already does)', () => {
    const S = Schema.Struct({ n: Schema.Int })
    const p = Path.from(S)
    // @ts-expect-error null is no Int: the type refuses it since 4ceb14bc2; the runtime write is phase 1's
    const next = written(() => Path.set(p.n, { n: 1 }, null))
    // A scalar null is never stored verbatim: the place holds no absence, so the write refuses.
    expect(Option.isNone(next)).toBe(true)
  })

  it('#814: Path.set of null keeps the declared storage of absence', () => {
    const S = Schema.Struct({
      u: Schema.UndefinedOr(Schema.Int),
      opt: Schema.optionalKey(Schema.Int),
    })
    const p = Path.from(S)
    const base: typeof S.Type = { u: undefined }
    expect(Schema.is(S)(base)).toBe(true)
    // The no-op write of what the place reads keeps the state itself.
    expect(Path.set(p.u, base, null)).toBe(base)
    expect(Path.set(p.opt, base, null)).toBe(base)
    // Clearing a populated place stores absence in the place's own form.
    const full: typeof S.Type = { u: 1, opt: 2 }
    const cleared = Path.set(p.opt, Path.set(p.u, full, null), null)
    expect(cleared).toStrictEqual({ u: undefined })
    expect(Schema.is(S)(cleared)).toBe(true)
    // Where the key may be left out or hold undefined, clearing leaves it out, as `Rec.make` does.
    const O = Schema.Struct({ o: Schema.optional(Schema.Int) })
    expect(Path.set(Path.from(O).o, { o: 1 }, null)).toStrictEqual({})
    // A null inside a written record is held by its own field's form, at every depth. The type
    // already takes only the stored form there (phase 5); the runtime write holds it too.
    const Rows = Schema.Array(
      Schema.Struct({ k: Schema.optionalKey(Schema.Int), u: Schema.UndefinedOr(Schema.Int) }),
    )
    const rs = Path.from(Schema.Struct({ rs: Rows })).rs
    // @ts-expect-error a nested null is no stored value of these fields
    const w = Arr.with(rs, 0, { k: null, u: null })
    const rows = Result.getOrThrow(Expr.evalResult(w, { rs: [{ k: 1, u: 2 }] }))
    expect(rows).toStrictEqual([{ u: undefined }])
    expect(Schema.is(Rows)(rows)).toBe(true)
    // So does a record written whole through `Path.set`, over a record that holds the key.
    const Holder = Schema.Struct({
      r: Schema.Struct({ k: Schema.optionalKey(Schema.Int), i: Schema.Int }),
    })
    // @ts-expect-error a nested null is no stored value of the field
    const record = Path.set(Path.from(Holder).r, { r: { k: 3, i: 0 } }, { k: null, i: 1 })
    expect(record).toStrictEqual({ r: { i: 1 } })
  })

  it('#815: Path.set beneath a null parent refuses rather than building a record', () => {
    const S = Schema.Struct({ r: Schema.NullOr(Schema.Struct({ x: Schema.Int, y: Schema.Int })) })
    const p = Path.from(S)
    const base: typeof S.Type = { r: null }
    expect(Option.isNone(written(() => Path.set(p.r.x, base, 5)))).toBe(true)
    // Writing back the null the child reads beneath the null parent stores nothing.
    expect(Path.set(p.r.x, base, null)).toBe(base)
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
    const list = Result.getOrThrow(Expr.evalResult(w, { ns: [1] }))
    expect(list).toStrictEqual([undefined])
    expect(Schema.is(L)(list)).toBe(true)
    // An Int element holds no absence: its null write refuses.
    const Ints = Schema.Struct({ ns: Schema.Array(Schema.Int) })
    // @ts-expect-error null is no Int: the type refuses it, and the runtime write does too
    const ints = Arr.with(Path.from(Ints).ns, 0, null)
    expect(Result.isFailure(Expr.evalResult(ints, { ns: [1] }))).toBe(true)
  })
})
