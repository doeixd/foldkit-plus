import { Expr, Rec, Transition, Verdict } from '@doeixd/metakit'
import { Abstract, covers } from '@doeixd/metakit/abstract'
import * as Prove from '@doeixd/metakit/prove'
import { Effect, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { refusedInvalid } from './support/refusedInvalid.js'
import { under } from './support/witness.js'

const input = Schema.Struct({})
const Box = Schema.Struct({ x: Schema.Int })
const Parent = Schema.Struct({ box: Box })

const checkProof = async <S extends Schema.Top>(
  schema: S,
  copy: Transition.Transition<S['Type'], typeof input.Type>,
) => {
  const proof = await Effect.runPromise(Prove.transition(schema, copy))
  for (const verdict of [Abstract.checkTransition(schema, copy), proof]) {
    if (!Verdict.isTrue(verdict)) throw Error(`expected a proof, got ${verdict._tag}`)
    expect(Option.getOrThrow(verdict.evidence).vacuous).toBeUndefined()
  }
}

const checkCounterexample = async <S extends Schema.Top>(
  schema: S,
  copy: Transition.Transition<S['Type'], typeof input.Type>,
  before: S['Type'],
) => {
  expect(covers(schema)(before)).toBe(true)
  expect(refusedInvalid(Transition.step(copy, before, {}))).toBe(true)
  const proof = await Effect.runPromise(Prove.transition(schema, copy))
  for (const verdict of [Abstract.checkTransition(schema, copy), proof]) {
    expect.soft(Verdict.isTrue(verdict)).toBe(false)
    if (!Verdict.isFalse(verdict)) continue
    const witness = Option.getOrThrow(verdict.witness)
    const state = under(witness, 'state')
    const args = under(witness, 'input')
    if (!covers(schema)(state) || !covers(input)(args)) throw Error('uncovered witness')
    expect(refusedInvalid(Transition.step(copy, state, args))).toBe(true)
  }
}

it.each(['nullable', 'omitted'] as const)(
  'checks a required child under the old parent (%s)',
  async kind => {
    const parent = kind === 'nullable' ? Schema.NullOr(Parent) : Schema.optionalKey(Parent)
    const state = Schema.Struct({ reset: Schema.Boolean, parent })
    const copy = Transition.make({
      state,
      input,
      apply: ({ state: s }) => {
        const box = Expr.when(s.reset, { then: Rec.make(Box, { x: 1 }), else: s.parent.box })
        // @ts-expect-error JavaScript can put a nullable branch into a required field.
        return [Transition.set(s.parent, Rec.make(Parent, { box }))]
      },
    })
    const missing = kind === 'nullable' ? { parent: null } : {}
    const before = Schema.decodeUnknownSync(state)({ reset: false, ...missing })
    const reset = Result.getOrThrow(Transition.run(copy, { ...before, reset: true }, {}))
    expect(reset.parent).toEqual({ box: { x: 1 } })
    await checkCounterexample(state, copy, before)
  },
)

it('proves a kept child when both parent and child are required', async () => {
  const state = Schema.Struct({ reset: Schema.Boolean, parent: Parent })
  const copy = Transition.make({
    state,
    input,
    apply: ({ state: s }) => {
      const box = Expr.when(s.reset, { then: Rec.make(Box, { x: 1 }), else: s.parent.box })
      return [Transition.set(s.parent, Rec.make(Parent, { box }))]
    },
  })
  const parent = { box: { x: 9 } }
  for (const reset of [false, true]) {
    const next = Result.getOrThrow(Transition.run(copy, { reset, parent }, {}))
    expect(next.parent.box.x).toBe(reset ? 1 : 9)
  }
  await checkProof(state, copy)
})

it.each(['required', 'nullable'] as const)(
  'checks a kept child against the %s field of a new variant',
  async kind => {
    const allowed: [number, number] = [1, 2]
    const Small = Schema.Struct({ x: Schema.Literals(allowed) })
    const Limited = Schema.TaggedStruct('Limited', {
      box: kind === 'required' ? Small : Schema.NullOr(Small),
    })
    const Open = Schema.TaggedStruct('Open', { box: Box })
    const state = Schema.Struct({ reset: Schema.Boolean, parent: Schema.Union([Limited, Open]) })
    const copy = Transition.make({
      state,
      input,
      apply: ({ state: s }) => {
        const box = Expr.when(s.reset, { then: Rec.make(Small, { x: 1 }), else: s.parent.box })
        return [Transition.set(s.parent, Rec.make(Limited, { box }))]
      },
    })
    const parent = Open.make({ box: { x: 9 } })
    const reset = Result.getOrThrow(Transition.run(copy, { reset: true, parent }, {}))
    expect(reset.parent).toEqual(Limited.make({ box: { x: 1 } }))
    await checkCounterexample(state, copy, { reset: false, parent })
  },
)

it.each([
  {
    name: 'undefined',
    active: Schema.UndefinedOr(Schema.Boolean),
    empty: undefined,
    present: false,
  },
  { name: 'null', active: Schema.NullOr(Schema.Boolean), empty: null, present: false },
  {
    name: 'Option',
    active: Schema.Option(Schema.Boolean),
    empty: Option.none(),
    present: Option.some(false),
  },
])('checks the stored form of $name copied from a union', async ({ active, empty, present }) => {
  const First = Schema.TaggedStruct('First', { active })
  const Second = Schema.TaggedStruct('Second', { active })
  const state = Schema.Struct({
    source: Schema.Union([First, Second]),
    target: Schema.Struct({ active: Schema.NullOr(Schema.Boolean) }),
  })
  const copy = Transition.make({
    state,
    input,
    apply: ({ state: s }) => [Transition.set(s.target, s.source)],
  })
  const target = { active: true }
  const source = Second.make({ active: present })
  const changed = Result.getOrThrow(Transition.run(copy, { source, target }, {}))
  expect(changed.target.active).toBe(false)
  const before = { source: First.make({ active: empty }), target }
  if (empty === undefined) return checkCounterexample(state, copy, before)
  expect(Result.getOrThrow(Transition.run(copy, before, {})).target.active).toBeNull()
  await checkProof(state, copy)
})
