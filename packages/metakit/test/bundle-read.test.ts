import { Effect, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Opt, Path, Transition } from '../src/index.js'
import * as Artifact from '../src/artifact.js'
import * as Language from '../src/language.js'
import * as Interpreter from '../src/interpreter.js'
import { coreOps } from '../src/build.js'

const profile = Language.safeIntK3
const State = Schema.Struct({ ok: Schema.Boolean })
const Box = Schema.Struct({ x: Schema.Int })
const Input = Schema.Struct({ box: Box })
const Env = Schema.Struct({ input: Input })
const free = Opt.isSome(Path.of<typeof Env.Type>().input.box.x)
const claim = { _tag: 'ArtifactClaimError', fact: 'read', at: 'input.box.x' }

it('checks the interface of every read before shipping a bundle or a loadable', async () => {
  const step = Transition.make({
    state: State,
    input: Input,
    apply: ({ state }) => [Transition.set(state.ok, free)],
  })
  expect(
    await Effect.runPromise(
      Effect.flip(Artifact.encodeExprBundle(free, { env: { input: Input }, profile })),
    ),
  ).toMatchObject(claim)
  expect(
    await Effect.runPromise(Effect.flip(Artifact.encodeLoadable(step, { profile }))),
  ).toMatchObject(claim)
})

it('round trips a declared scalar through both bundle readers', async () => {
  const step = Transition.make({
    state: State,
    input: Input,
    apply: ({ state, input }) => [Transition.set(state.ok, Opt.isSome(input.box.x))],
  })
  const encoded = await Effect.runPromise(Artifact.encodeLoadable(step, { profile }))
  const env = { state: State, input: Input, supplied: Schema.Struct({}) }
  const received = await Effect.runPromise(
    Artifact.decodeLoadable(encoded.bundle, { env, profile }),
  )
  for (const value of [encoded, received]) {
    const loaded = Result.getOrThrow(Interpreter.load(value, Object.values(coreOps)))
    const result = Result.getOrThrow(Transition.step(loaded, { ok: false }, { box: { x: 1 } }))
    expect(result.state).toEqual({ ok: true })
  }
})

it('an Option in a union still puts the path outside the slot profile', async () => {
  const source = Schema.Struct({ box: Schema.Union([Box, Schema.Option(Box)]) })
  const answer = Artifact.encodeExprBundle(
    Opt.isSome(Path.of<{ input: typeof source.Type }>().input.box.x),
    { env: { input: source }, profile },
  )
  expect(await Effect.runPromise(Effect.flip(answer))).toMatchObject({
    _tag: 'BundleRefusedError',
    refusals: [
      { reason: 'slot', at: 'input.box.x', detail: expect.stringContaining('through an Option') },
    ],
  })
})
