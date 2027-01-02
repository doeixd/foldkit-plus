import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Path, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { hold } from '@doeixd/metakit/lowered'
import { receiverOf } from '../src/receiver.js'
import { variantChecks } from '../src/variantWrite.js'

const Phase = Schema.Union([
  Schema.Struct({ tag: Schema.Literal(0), value: Schema.Option(Schema.Int), only: Schema.Int }),
  Schema.Struct({ tag: Schema.Literal(1), value: Schema.NullOr(Schema.Int) }),
])
const State = Schema.Struct({ phase: Phase })
const Next = Schema.Struct({
  tag: Schema.Literal(0),
  value: Schema.Option(Schema.Int),
  only: Schema.Int,
  extra: Schema.Boolean,
})
const replace = Transition.make({
  state: State,
  input: Schema.Struct({ next: Next }),
  apply: ({ state, input }) => [Transition.set(state.phase, input.next)],
})
const Input = Schema.Struct({ n: Schema.Int })
const update = Transition.make({
  state: State,
  input: Input,
  apply: ({ state, input }) => [Transition.set(state.phase.value, input.n)],
})
// Reach a field not common to both variants through its broader read shape.
const only = Path.of<{ readonly tag: number; readonly only?: number }>().only
const specific = Transition.make({
  state: State,
  input: Input,
  apply: ({ state, input }) => [Transition.set(Path.compose(state.phase, only), input.n)],
})
const retag = Transition.make({
  state: State,
  input: Schema.Struct({ tag: Schema.Literals([0, 1]) }),
  apply: ({ state, input }) => [Transition.set(state.phase.tag, input.tag)],
})
const start: typeof State.Type = { phase: { tag: -0, value: Option.some(-0), only: 3 } }
const other: typeof State.Type = { phase: { tag: 1, value: null } }

it('chooses the lowered whole-write arm before a path has normalized the tag', () => {
  const phase = { tag: -0, value: 3, only: 5 }
  const held = hold(phase, {
    _tag: 'Variants',
    tag: 'tag',
    members: [[0, { _tag: 'Fields', fields: [['value', { _tag: 'Option' }]] }]],
  })
  expect(held).toStrictEqual({ ...phase, value: { _tag: 'Some', value: 3 } })
})

it('selects the same receiver and whole-write arm as the literal Schema', () => {
  const phase = { tag: -0, value: Option.some(3), only: 5 } as const
  expect(Schema.is(Phase)(phase)).toBe(true)
  expect(receiverOf(Phase.ast)({ ...phase, value: 3 })).toStrictEqual(phase)
  const next = { ...phase, extra: true }
  // Read as `Next` declares it and stored as `Phase` does, so its zero is the one a term reads.
  const written = { ...phase, tag: 0 }
  const stepped = Result.getOrThrow(Transition.step(replace, start, { next }))
  expect(stepped.state.phase).toStrictEqual(written)
  const compiled = Compile.transition(replace)(start, { next })
  expect(compiled.ok && compiled.state.phase).toStrictEqual(written)
})

it('chooses the field hold by tag while a numeric term normalizes minus zero', () => {
  const run = Compile.transition(update)
  for (const n of [7, -0]) {
    const expected = Option.some(n === 0 ? 0 : n)
    const stepped = Result.getOrThrow(Transition.step(update, start, { n }))
    expect(stepped.state.phase.value).toStrictEqual(expected)
    const compiled = run(start, { n })
    expect(compiled.ok && compiled.state.phase.value).toStrictEqual(expected)
  }
  const bare = Result.getOrThrow(Transition.step(update, other, { n: 7 }))
  expect(bare.state.phase.value).toBe(7)
})

it('admits only the variant declaring the destination field', () => {
  const input = { n: 7 }
  const stepped = Result.getOrThrow(Transition.step(specific, start, input))
  expect(stepped.state.phase).toStrictEqual({ ...start.phase, only: 7 })
  const run = Compile.transition(specific)
  const compiled = run(start, input)
  expect(compiled.ok && compiled.state.phase).toEqual({ ...start.phase, only: 7 })
  const refused = Transition.step(specific, other, input)
  expect(Result.isFailure(refused) && refused.failure.why._tag).toBe('Unwritable')
  const blocked = run(other, input)
  expect(!blocked.ok && blocked.why._tag).toBe('Unwritable')
})

it('writing the opposite sign keeps the variant but stores the actual written number', () => {
  const stepped = Result.getOrThrow(Transition.step(retag, start, { tag: 0 }))
  expect(stepped.state.phase.tag).toBe(0)
  const run = Compile.transition(retag)
  const compiled = run(start, { tag: 0 })
  expect(compiled.ok && compiled.state.phase.tag).toBe(0)
  const refused = Transition.step(retag, start, { tag: 1 })
  expect(Result.isFailure(refused) && refused.failure.why._tag).toBe('Unwritable')
  const blocked = run(start, { tag: 1 })
  expect(!blocked.ok && blocked.why._tag).toBe('Unwritable')
})

const branch = (zero: 0) =>
  Schema.Union([
    Schema.Struct({ tag: Schema.Literal(zero), draft: Schema.String }),
    Schema.Struct({ tag: Schema.Literal(1) }),
  ])
const under = <const P extends string>(prefix: P, zero: 0) =>
  Schema.Record(Schema.TemplateLiteral([prefix, Schema.String]), branch(zero))

it('intersects permissions at an overlapping key using the literal identity', () => {
  const schema = Schema.StructWithRest(Schema.Struct({}), [under('p', 0), under('phase_', -0)])
  const check = Result.getOrThrow(variantChecks(schema.ast, ['phase_a', 'draft']))
  expect(check.checks.map(c => c.allowed)).toEqual([[0]])
})

it('merges the same nested variant once when its parents use different signs', () => {
  const schema = Schema.Union([
    Schema.TaggedStruct('A', { phase: branch(0) }),
    Schema.TaggedStruct('B', { phase: branch(-0) }),
  ])
  const check = Result.getOrThrow(variantChecks(schema.ast, ['phase', 'draft']))
  expect(check.checks.map(c => c.allowed)).toEqual([[0]])
})

it('refuses to merge parent arms that disagree on permission for signed zero', () => {
  const another = Schema.Union([
    Schema.Struct({ tag: Schema.Literal(-0) }),
    Schema.Struct({ tag: Schema.Literal(2), draft: Schema.String }),
  ])
  const schema = Schema.Union([
    Schema.TaggedStruct('A', { phase: branch(0) }),
    Schema.TaggedStruct('B', { phase: another }),
  ])
  const result = variantChecks(schema.ast, ['phase', 'draft'])
  expect(Result.isFailure(result) && result.failure).toContain('depends on which variant')
})
