/**
 * Tests for `Rec` (`make`, `with`, `pick`, `omit`, `merge`, `schemaOf`) in
 * `packages/metakit/src/ops/rec.ts` (W12 item 25(b), rows 114, 115, 118).
 */
import { Effect, Option, Result, Schema, pipe } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Num, Path } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Rec from '../src/ops/rec.js'

const Pos = Schema.Struct({
  row: Schema.Int,
  col: Schema.Int,
})
type Pos = typeof Pos.Type

const Item = Schema.Struct({
  id: Schema.Int,
  name: Schema.String,
  active: Schema.Boolean,
})
type Item = typeof Item.Type

const Extra = Schema.Struct({
  name: Schema.Int,
  score: Schema.Int,
})
type Extra = typeof Extra.Type

const Closed = Schema.TaggedStruct('Closed', {})
const Editing = Schema.TaggedStruct('Editing', {
  draft: Schema.String,
  count: Schema.Int,
})

const WithOptional = Schema.Struct({
  id: Schema.Int,
  note: Schema.Option(Schema.String),
  label: Schema.optionalKey(Schema.String),
})

const State = Schema.Struct({
  pos: Pos,
  maybePos: Schema.NullOr(Pos),
  optPos: Schema.Option(Pos),
  item: Item,
  maybeItem: Schema.NullOr(Item),
  extra: Extra,
  maybeExtra: Schema.NullOr(Extra),
  step: Schema.Int,
  text: Schema.String,
  optText: Schema.Option(Schema.String),
})
type State = typeof State.Type
const $ = Path.from(State)

const sampleState: State = {
  pos: { row: 2, col: 3 },
  maybePos: { row: 10, col: 20 },
  optPos: Option.some({ row: 4, col: 5 }),
  item: { id: 1, name: 'alpha', active: true },
  maybeItem: { id: 7, name: 'beta', active: false },
  extra: { name: 99, score: 500 },
  maybeExtra: { name: 42, score: 100 },
  step: 3,
  text: 'hello',
  optText: Option.some('hi'),
}

const decodeSync = (schema: Schema.Top, value: unknown) =>
  Schema.decodeUnknownSync(Schema.toType(schema) as Schema.Codec<unknown>)(value)

const encodeSync = (schema: Schema.Top, value: unknown) =>
  Schema.encodeSync(Schema.toType(schema) as Schema.Codec<unknown>)(value)

const fingerprint = (schema: Schema.Top) => Effect.runPromise(Artifact.schemaFingerprint(schema))

describe('Rec.make', () => {
  it('builds a record from literals and expressions', async () => {
    const expr = Rec.make(Pos, { row: Num.add($.pos.row, $.step), col: 9 })
    expect(Result.getOrThrow(Expr.evalResult(expr, sampleState))).toEqual({ row: 5, col: 9 })
    const schema = Option.getOrThrow(Rec.schemaOf(expr))
    expect(decodeSync(schema, { row: 5, col: 9 })).toEqual({ row: 5, col: 9 })
    expect(typeof (await fingerprint(schema))).toBe('string')
  })

  it('automatically fills _tag for TaggedStruct', () => {
    const closedExpr = Rec.make(Closed, {})
    expect(Result.getOrThrow(Expr.evalResult(closedExpr, sampleState))).toEqual({ _tag: 'Closed' })

    const editingExpr = Rec.make(Editing, { draft: $.text, count: $.step })
    expect(Result.getOrThrow(Expr.evalResult(editingExpr, sampleState))).toEqual({
      _tag: 'Editing',
      draft: 'hello',
      count: 3,
    })
  })

  it('handles Option and optionalKey fields', () => {
    const withNote = Rec.make(WithOptional, { id: 1, note: $.optText, label: 'tag' })
    expect(Result.getOrThrow(Expr.evalResult(withNote, sampleState))).toEqual({
      id: 1,
      note: 'hi',
      label: 'tag',
    })

    const withoutLabel = Rec.make(WithOptional, { id: 2, note: null })
    const evaluated = Result.getOrThrow(Expr.evalResult(withoutLabel, sampleState))
    expect(evaluated).toStrictEqual({ id: 2, note: null, label: null })
  })

  it('works with Schema.toEncoded of a struct', () => {
    const EncodedPos = Schema.toEncoded(Pos)
    const expr = Rec.make(EncodedPos, { row: $.pos.row, col: 7 })
    expect(Result.getOrThrow(Expr.evalResult(expr, sampleState))).toEqual({ row: 2, col: 7 })
    const schema = Option.getOrThrow(Rec.schemaOf(expr))
    expect(Object.keys(schema.fields)).toEqual(['row', 'col'])
  })

  it('propagates a refused field expression', () => {
    const bad = Rec.make(Pos, { row: Num.add(Number.MAX_SAFE_INTEGER, 1), col: 2 })
    const result = Expr.evalResult(bad, sampleState)
    expect(Result.isFailure(result)).toBe(true)
  })

  it('throws at definition time on non-struct, missing required field, or extra field', () => {
    expect(() => Rec.make(Schema.Int as never, {} as never)).toThrow(/Schema\.Struct/)
    expect(() => Rec.make(Pos, { row: 1 } as never)).toThrow(/missing required field "col"/)
    expect(() => Rec.make(Pos, { row: 1, col: 2, extra: 3 } as never)).toThrow(
      /"extra" is not a field/,
    )
  })
})

describe('Rec.with', () => {
  it('updates fields on a struct path in data-first and data-last forms', () => {
    const first = Rec.with($.pos, { row: Num.add($.pos.row, 1) })
    const last = pipe($.pos, Rec.with({ col: Num.add($.pos.col, 10) }))
    expect(Result.getOrThrow(Expr.evalResult(first, sampleState))).toEqual({ row: 3, col: 3 })
    expect(Result.getOrThrow(Expr.evalResult(last, sampleState))).toEqual({ row: 2, col: 13 })
  })

  it('updates fields on a Rec.make expression and chains cleanly', () => {
    const built = Rec.make(Pos, { row: 1, col: 2 })
    const updated = pipe(built, Rec.with({ row: 8 }), Rec.with({ col: Num.add($.step, 4) }))
    expect(Result.getOrThrow(Expr.evalResult(updated, sampleState))).toEqual({ row: 8, col: 7 })
  })

  it('preserves null when updating a nullable or Option record path', () => {
    const nullState: State = { ...sampleState, maybePos: null, optPos: Option.none() }
    const movedNullOr = pipe($.maybePos, Rec.with({ row: 99 }), Rec.with({ col: 88 }))
    expect(Result.getOrThrow(Expr.evalResult(movedNullOr, sampleState))).toEqual({
      row: 99,
      col: 88,
    })
    expect(Result.getOrThrow(Expr.evalResult(movedNullOr, nullState))).toBeNull()

    const movedOpt = Rec.with($.optPos, { row: 7 })
    expect(Result.getOrThrow(Expr.evalResult(movedOpt, sampleState))).toEqual({ row: 7, col: 5 })
    expect(Result.getOrThrow(Expr.evalResult(movedOpt, nullState))).toBeNull()
  })

  it('throws at definition time on unknown field or non-record input', () => {
    expect(() => Rec.with($.pos, { nope: 1 } as never)).toThrow(/"nope" is not a field/)
    expect(() => Rec.with($.step as never, {} as never)).toThrow(/expected a struct record/)
    expect(() => Rec.with(Expr.lit(1) as never, {} as never)).toThrow(
      /expected a struct path or record expression/,
    )
  })
})

describe('Rec.pick', () => {
  it('picks fields in data-first and data-last forms and derives a real Schema.Struct', async () => {
    const first = Rec.pick($.item, r => [r.id, r.name])
    const last = pipe(
      $.item,
      Rec.pick(r => [r.id, r.active]),
    )
    expect(Result.getOrThrow(Expr.evalResult(first, sampleState))).toEqual({
      id: 1,
      name: 'alpha',
    })
    expect(Result.getOrThrow(Expr.evalResult(last, sampleState))).toEqual({
      id: 1,
      active: true,
    })

    const pickedSchema = Option.getOrThrow(Rec.schemaOf(first))
    expect(Object.keys(pickedSchema.fields)).toEqual(['id', 'name'])
    expect(decodeSync(pickedSchema, { id: 5, name: 'ok' })).toEqual({
      id: 5,
      name: 'ok',
    })
    expect(encodeSync(pickedSchema, { id: 5, name: 'ok' })).toEqual({
      id: 5,
      name: 'ok',
    })
    expect(typeof (await fingerprint(pickedSchema))).toBe('string')
  })

  it('works on Rec.make results and nullable records', () => {
    const fromMake = pipe(
      Rec.make(Item, { id: 3, name: $.text, active: false }),
      Rec.pick(r => [r.name]),
    )
    expect(Result.getOrThrow(Expr.evalResult(fromMake, sampleState))).toEqual({ name: 'hello' })

    const fromNull = pipe(
      $.maybeItem,
      Rec.pick(r => [r.id, r.name]),
    )
    expect(Result.getOrThrow(Expr.evalResult(fromNull, sampleState))).toEqual({
      id: 7,
      name: 'beta',
    })
    expect(
      Result.getOrThrow(Expr.evalResult(fromNull, { ...sampleState, maybeItem: null })),
    ).toBeNull()
  })

  it('throws on unknown, duplicate, or empty field selection', () => {
    expect(() => Rec.pick($.item, ((r: Record<string, never>) => [r['nope']]) as never)).toThrow(
      /has no field "nope"/,
    )
    expect(() => Rec.pick($.item, r => [r.id, r.id])).toThrow(/twice/)
    expect(() => Rec.pick($.item, () => [])).toThrow(/selector/)
  })
})

describe('Rec.omit', () => {
  it('omits fields in data-first and data-last forms and derives a real Schema.Struct', async () => {
    const first = Rec.omit($.item, r => [r.active])
    const last = pipe(
      $.item,
      Rec.omit(r => [r.id, r.active]),
    )
    expect(Result.getOrThrow(Expr.evalResult(first, sampleState))).toEqual({
      id: 1,
      name: 'alpha',
    })
    expect(Result.getOrThrow(Expr.evalResult(last, sampleState))).toEqual({ name: 'alpha' })

    const omittedSchema = Option.getOrThrow(Rec.schemaOf(first))
    expect(Object.keys(omittedSchema.fields)).toEqual(['id', 'name'])
    expect(decodeSync(omittedSchema, { id: 2, name: 'x' })).toEqual({
      id: 2,
      name: 'x',
    })
    expect(encodeSync(omittedSchema, { id: 2, name: 'x' })).toEqual({
      id: 2,
      name: 'x',
    })
    expect(typeof (await fingerprint(omittedSchema))).toBe('string')
  })

  it('works on Rec.make results and nullable records', () => {
    const fromMake = pipe(
      Rec.make(Item, { id: 3, name: $.text, active: true }),
      Rec.omit(r => [r.name]),
    )
    expect(Result.getOrThrow(Expr.evalResult(fromMake, sampleState))).toEqual({
      id: 3,
      active: true,
    })

    const fromNull = Rec.omit($.maybeItem, r => [r.active])
    expect(Result.getOrThrow(Expr.evalResult(fromNull, sampleState))).toEqual({
      id: 7,
      name: 'beta',
    })
    expect(
      Result.getOrThrow(Expr.evalResult(fromNull, { ...sampleState, maybeItem: null })),
    ).toBeNull()
  })

  it('throws on unknown field', () => {
    expect(() => Rec.omit($.item, ((r: Record<string, never>) => [r['nope']]) as never)).toThrow(
      /has no field "nope"/,
    )
  })
})

describe('Rec.merge', () => {
  it('merges records with the right record winning in data-first and data-last forms', async () => {
    const first = Rec.merge($.item, $.extra)
    const last = pipe($.item, Rec.merge($.extra))
    const expected = { id: 1, name: 99, active: true, score: 500 }
    expect(Result.getOrThrow(Expr.evalResult(first, sampleState))).toEqual(expected)
    expect(Result.getOrThrow(Expr.evalResult(last, sampleState))).toEqual(expected)

    const mergedSchema = Option.getOrThrow(Rec.schemaOf(first))
    expect(Object.keys(mergedSchema.fields)).toEqual(['id', 'name', 'active', 'score'])
    expect(decodeSync(mergedSchema, expected)).toEqual(expected)
    expect(encodeSync(mergedSchema, expected)).toEqual(expected)
    expect(typeof (await fingerprint(mergedSchema))).toBe('string')
  })

  it('handles nullable operands (null if either side is null)', () => {
    const leftNull = Rec.merge($.maybeItem, $.extra)
    expect(Result.getOrThrow(Expr.evalResult(leftNull, sampleState))).toEqual({
      id: 7,
      name: 99,
      active: false,
      score: 500,
    })
    expect(
      Result.getOrThrow(Expr.evalResult(leftNull, { ...sampleState, maybeItem: null })),
    ).toBeNull()

    const rightNull = pipe($.item, Rec.merge($.maybeExtra))
    expect(Result.getOrThrow(Expr.evalResult(rightNull, sampleState))).toEqual({
      id: 1,
      name: 42,
      active: true,
      score: 100,
    })
    expect(
      Result.getOrThrow(Expr.evalResult(rightNull, { ...sampleState, maybeExtra: null })),
    ).toBeNull()

    const bothNull = Rec.merge($.maybeItem, $.maybeExtra)
    expect(Result.getOrThrow(Expr.evalResult(bothNull, sampleState))).toEqual({
      id: 7,
      name: 42,
      active: false,
      score: 100,
    })
    expect(
      Result.getOrThrow(Expr.evalResult(bothNull, { ...sampleState, maybeItem: null })),
    ).toBeNull()
    expect(
      Result.getOrThrow(Expr.evalResult(bothNull, { ...sampleState, maybeExtra: null })),
    ).toBeNull()
  })

  it('chains pick, with, and merge together', () => {
    const expr = pipe(
      $.item,
      Rec.pick(r => [r.id, r.name]),
      Rec.with({ name: 'updated' }),
      Rec.merge(Rec.make(Pos, { row: 1, col: 2 })),
    )
    expect(Result.getOrThrow(Expr.evalResult(expr, sampleState))).toEqual({
      id: 1,
      name: 'updated',
      row: 1,
      col: 2,
    })
  })
})

describe('Eq.is on Rec records', () => {
  it('compares constructed records with paths and other records', () => {
    const samePos = Eq.is($.pos, Rec.make(Pos, { row: 2, col: 3 }))
    const diffPos = Eq.is($.pos, Rec.with($.pos, { row: 9 }))
    expect(Result.getOrThrow(Expr.evalResult(samePos, sampleState))).toBe(true)
    expect(Result.getOrThrow(Expr.evalResult(diffPos, sampleState))).toBe(false)

    const nullEq = Eq.is($.maybePos, Rec.with($.maybePos, { row: 10 }))
    expect(Result.getOrThrow(Expr.evalResult(nullEq, sampleState))).toBe(true)
    expect(Result.getOrThrow(Expr.evalResult(nullEq, { ...sampleState, maybePos: null }))).toBe(
      true,
    )
  })
})
