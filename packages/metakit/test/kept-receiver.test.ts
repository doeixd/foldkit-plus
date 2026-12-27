import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Path, Rec } from '@doeixd/metakit'
import * as Kept from '@doeixd/metakit/kept'

const Marker = Schema.TaggedStruct('Some', { value: Schema.Int })
const Child = Schema.Struct({ v: Schema.Option(Marker) })
const Row = Schema.Struct({ child: Child })
const row = (n: number) => ({ child: { v: Option.some(Marker.make({ value: n })) } })
const original = row(1)
const changed = row(2)
const entries = (r: typeof Row.Type) => [['row', r] as const]
const keep = Kept.filter(Child, c => Eq.is(c.v.value, 1))
const selected = Kept.count(Child, c => Eq.is(c.v.value, 1))

for (const mode of ['declared', 'free'] as const) {
  const map = Kept.map(Row, r => (mode === 'declared' ? r.child : Path.of<typeof Row.Type>().child))
  const mapped = Kept.pipe(Schema.Array(Row), map)
  const filtered = Kept.pipe(Schema.Array(Row), map, keep)
  const folded = Kept.pipeFold(mapped, selected)
  describe(mode, () => {
    it('holds the next row on full recompute', () => {
      expect(Schema.is(Row)(original)).toBe(true)
      expect(Kept.evaluatePipeline(filtered, entries(original))).toEqual(
        Kept.keptValue([original.child]),
      )
    })
    it('holds the next row on initialization', () => {
      expect(Kept.pipelineOutcome(Kept.initPipeline(filtered, entries(original)))).toEqual(
        Kept.keptValue([original.child]),
      )
    })
    it('holds the next row on persistent update', () => {
      const initial = Kept.initPipeline(filtered, entries(changed))
      const next = Kept.stepPipeline(initial, [Kept.updatedDelta('row', changed, original)])
      expect(Kept.pipelineOutcome(initial)).toEqual(Kept.keptValue([]))
      expect(Kept.pipelineOutcome(next.state)).toEqual(Kept.keptValue([original.child]))
      expect(next.deltas).toEqual([Kept.addedDelta('row', original.child, 0)])
    })
    it('holds the next row for a fold', () => {
      expect(Kept.evaluatePipeline(folded, entries(original))).toEqual(Kept.keptValue(1))
    })
  })
}

const project = Kept.map(Row, () => Path.of<typeof Row.Type>().child)
const always = Kept.filter(Child, () => true)
const watched = Kept.pipe(Schema.Array(Row), project, always)
it('retains even an unread declaration when an added row passes a constant predicate', () => {
  const initial = Kept.initPipeline(watched, [])
  const next = Kept.stepPipeline(initial, [Kept.addedDelta('row', original)])
  expect(next.deltas).toEqual([Kept.addedDelta('row', original.child, 0)])
  expect(Kept.pipelineOutcome(next.state)).toEqual(Kept.keptValue([original.child]))
})
it('holds before a second mapping reads its input', () => {
  const chained = Kept.pipe(
    Schema.Array(Row),
    project,
    Kept.map(Child, c => c.v.value),
  )
  expect(Kept.evaluatePipeline(chained, entries(original))).toEqual(Kept.keptValue([1]))
})
it('closes a mapped row by its Schema, passed on or computed', () => {
  const Optional = Schema.Struct({ v: Schema.optional(Schema.Int) })
  const Source = Schema.Struct({ child: Optional })
  const input = { child: { v: 1, other: 1 } }
  expect(Schema.is(Source)(input)).toBe(true)
  const held = (map: Kept.MapOp<typeof Source.Type, typeof Optional.Type>) => {
    const out = Kept.evaluatePipeline(
      Kept.pipe(
        Schema.Array(Source),
        map,
        Kept.filter(Optional, () => true),
      ),
      [['row', input]],
    )
    if (out._tag !== 'Value') throw new Error('expected held optional row')
    return out.value[0]
  }
  expect(held(Kept.map(Source, r => r.child))).toStrictEqual({ v: 1 })
  const computed = held(Kept.map(Source, r => Rec.make(Optional, { v: r.child.v })))
  expect(computed).toStrictEqual({ v: 1 })
  expect(held(Kept.map(Source, () => Path.of<typeof Source.Type>().child))).toStrictEqual({ v: 1 })
})
it("a map's own move gives the row it holds", () => {
  const declared = Kept.map(Row, r => r.child)
  const initial = Kept.initPipeline(Kept.pipe(Schema.Array(Row), declared), [
    ['row', original],
    ['next', changed],
  ])
  const next = Kept.stepPipeline(initial, [Kept.movedDelta('row', 0, 1, original)])
  expect(next.deltas).toEqual([Kept.movedDelta('row', 0, 1, original.child)])
})
it('moves the already held value without re-reading the source', () => {
  const initial = Kept.initPipeline(watched, [
    ['row', original],
    ['next', changed],
  ])
  const poison = {
    get child(): never {
      throw new Error('a move read the row')
    },
  }
  const next = Kept.stepPipeline(initial, [Kept.movedDelta('row', 0, 1, poison)])
  expect(Kept.pipelineOutcome(next.state)).toEqual(Kept.keptValue([changed.child, original.child]))
  expect(next.deltas).toEqual([Kept.movedDelta('row', 0, 1, original.child)])
})

it('preserves a failed map, and accepts a union member passed on whole', () => {
  const Alternative = Schema.Union([
    Schema.Struct({ v: Schema.Option(Schema.Int) }),
    Schema.Struct({ b: Schema.Int }),
  ])
  const Source = Schema.Struct({ child: Alternative })
  const rows = Schema.Array(Source)
  const projectChild = Kept.map(Source, () => Path.of<typeof Source.Type>().child)
  const mapped = Kept.pipe(rows, projectChild)
  const pipeline = Kept.pipe(
    rows,
    projectChild,
    Kept.filter(Alternative, () => true),
  )
  let calls = 0
  const failed = {
    get child(): never {
      calls++
      throw new Error('accessor')
    },
  }
  const bad = [['row', failed] as const]
  const good = { child: { b: 1 } }
  // Only the second member admits it, and it goes on as it is.
  const passed = Kept.evaluatePipeline(pipeline, [['row', good]])
  if (passed._tag !== 'Value') throw new Error('expected the passed member')
  expect(passed.value[0]).toStrictEqual(good.child)
  const prior = Kept.evaluatePipeline(mapped, bad)
  expect(prior).toMatchObject({ _tag: 'Refused', refusal: { reason: 'unsupported' } })
  expect(Kept.evaluatePipeline(pipeline, bad)).toEqual(prior)
  expect(Kept.pipelineOutcome(Kept.initPipeline(pipeline, bad))).toEqual(prior)
  const next = Kept.stepPipeline(Kept.initPipeline(pipeline, []), [Kept.addedDelta('row', failed)])
  expect(Kept.pipelineOutcome(next.state)).toEqual(prior)
  expect(calls).toBe(0)
})
