/**
 * A page that loads a bundle holds no Schema, and its paths carry none of what
 * a Schema says of the value inside a place. That is sound because a bundle
 * reads only whole numbers, booleans and text: each place that holds an object
 * or an Option is refused where the bundle is written, and a scalar is read
 * alike with a Schema and without one.
 */
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Path, Sets, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import { coreOps } from '@doeixd/metakit/build'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Language from '@doeixd/metakit/language'

const profile = Language.safeIntK3
const Row = Schema.Struct({ id: Schema.Int })

describe('a place a bundle cannot read without a Schema', () => {
  it.each([
    ['a record', Row],
    ['an Option', Schema.Option(Schema.Int)],
    ['an Option of a record', Schema.Option(Row)],
    ['a list', Schema.Array(Schema.Int)],
    ['a set', Sets.of(Schema.Int)],
    ['a keyed list', Arr.keyed(Row, row => row.id)],
    ['a union of records', Schema.Union([Row, Schema.Struct({ name: Schema.String })])],
    ['a record or text', Schema.Union([Row, Schema.String])],
    ['any value', Schema.Unknown],
  ])('refuses %s by the name of the path', async (_, held) => {
    const env = { row: Schema.Struct({ held }) }
    const { held: read } = Path.from(Schema.Struct(env)).row
    const term = Eq.is(read, read)
    const refused = await Effect.runPromise(
      Effect.flip(Artifact.encodeExprBundle(term, { env, profile })),
    )
    expect(refused).toMatchObject({
      _tag: 'BundleRefusedError',
      refusals: [{ at: 'row.held', reason: 'slot' }],
    })
  })
})

const State = Schema.Struct({
  tagged: Schema.Union([Schema.TaggedStruct('A', {}), Schema.TaggedStruct('B', { x: Schema.Int })]),
  maybe: Schema.optionalKey(Schema.Struct({ x: Schema.Int })),
  hit: Schema.Boolean,
  deep: Schema.Boolean,
})

it('steps loaded as it steps with its Schemas, where a member leaves the field out', async () => {
  const live = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [
      Transition.set(state.hit, Expr.matchTags(state.tagged, { B: ({ x }) => Eq.is(x, 5) }, false)),
      Transition.set(state.deep, Eq.is(state.maybe.x, 5)),
    ],
  })
  const written = await Effect.runPromise(Artifact.encodeLoadable(live, { profile }))
  const loaded = Result.getOrThrow(Interpreter.load(written, Object.values(coreOps)))
  const extra = { _tag: 'A' as const, x: 5 }
  const rest = { hit: false, deep: false }
  const states: ReadonlyArray<readonly [typeof State.Type, boolean, boolean]> = [
    [{ tagged: { _tag: 'A' }, ...rest }, false, false],
    [{ tagged: extra, ...rest }, false, false],
    [{ tagged: { _tag: 'B', x: 5 }, maybe: { x: 5 }, ...rest }, true, true],
  ]
  for (const [state, hit, deep] of states) {
    for (const step of [live, loaded]) {
      const after = Result.getOrThrow(Transition.step(step, state, {}))
      expect(after.state).toMatchObject({ hit, deep })
    }
  }
})
