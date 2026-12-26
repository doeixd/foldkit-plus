/**
 * W12 item 41 (f): `Interpreter.load` makes a `Transition` of a loadable
 * definition with the operators it is given and refuses any other by name;
 * a definition the build wrote and one decoded from a received bundle load
 * the same way and step as the transition they came from.
 * `pnpm mutate packages/metakit/test/interpreter-load.mutations.ts`.
 */
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Node, Num, Transition } from '@doeixd/metakit'
import { fromWire } from '../src/wireRead.js'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Language from '@doeixd/metakit/language'

const profile = Language.safeIntK3
const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)

const Counter = Schema.Struct({ count: Schema.Int, last: Schema.Int, status: Schema.String })
const By = Schema.Struct({ by: Schema.Int })
const Add = Transition.make({
  state: Counter,
  input: By,
  when: ({ state }) => Eq.is(state.status, 'open'),
  apply: ({ state, input }) => [
    Transition.set(state.count, Num.add(state.count, input.by)),
    Transition.set(state.last, input.by),
  ],
  emits: ({ state, input }) => [
    Transition.emit('Added', { to: Num.add(state.count, input.by) }, { when: Eq.is(input.by, 2) }),
  ],
})
const env = { state: Counter, input: By, supplied: Schema.Struct({}) }
const operators = [Eq.isOp, Num.addOp]

const states = [
  { count: 0, last: 0, status: 'open' },
  { count: 5, last: 1, status: 'closed' },
  { count: Number.MAX_SAFE_INTEGER, last: 0, status: 'open' },
]
const inputs = [{ by: 1 }, { by: 2 }, { by: 1.5 }]

/** The step's outcome as plain data: the next state and records, or why it refused. */
const outcome = (result: ReturnType<typeof Transition.step>) =>
  Result.match(result, {
    onSuccess: ({ state, emitted }) => ({ state, emitted }),
    onFailure: refused => ({ refused: refused.why._tag }),
  })

/** Every state and input stepped by `loaded` and by `Add`. */
const agreesWithAdd = (
  loaded: Transition.Transition<typeof Counter.Type, typeof By.Type, unknown, {}>,
) => {
  for (const state of states) {
    for (const input of inputs) {
      expect(outcome(Transition.step(loaded, state, input))).toEqual(
        outcome(Transition.step(Add, state, input)),
      )
    }
  }
}

describe('a definition the build wrote', () => {
  it('refuses non-scalar literals by position without reading their fields', async () => {
    const written = structuredClone(await run(Artifact.encodeLoadable(Add, { profile })))
    const index = written.bundle.nodes.findIndex(entry => entry._tag === 'Lit')
    const entry = written.bundle.nodes[index]!
    let reads = 0
    const accessor = {
      get field() {
        reads++
        return 1
      },
    }
    for (const value of [{ x: 1 }, [2], Expr.lit(1), new Date(0), accessor]) {
      Object.defineProperty(entry, 'value', { value })
      const loaded = Interpreter.load(written, operators)
      expect(Result.isFailure(loaded) && loaded.failure).toMatchObject({
        _tag: 'MalformedDefinition',
        at: ['bundle', 'nodes', index, 'value'],
      })
    }
    expect(reads).toBe(0)
  })

  it('loads with its operators and steps as the transition it came from', async () => {
    // As a build writes it into a module, and the page reads it back.
    const written = structuredClone(await run(Artifact.encodeLoadable(Add, { profile })))
    agreesWithAdd(Result.getOrThrow(Interpreter.load(written, operators)))
  })

  it('refuses, by name, an operator the load was not given', async () => {
    const written = await run(Artifact.encodeLoadable(Add, { profile }))
    expect(Interpreter.load(written, [Num.addOp])).toEqual(
      Result.fail(new Interpreter.MissingOperator({ op: 'eq.is' })),
    )
  })

  it.each([
    ['left out', () => undefined],
    ['one short', (forms: ReadonlyArray<string>) => forms.slice(1)],
    ['one too many', (forms: ReadonlyArray<string>) => [...forms, 'exact']],
    ['of an unknown word', (forms: ReadonlyArray<string>) => [...forms.slice(1), 'raw']],
    ['with a gap', (forms: ReadonlyArray<string>) => Array<string>(forms.length)],
  ])('refuses, by its path, a read whose forms are %s', async (_name, change) => {
    const written = await run(Artifact.encodeLoadable(Add, { profile }))
    const nodes = written.bundle.nodes.map(entry =>
      entry._tag === 'Path' && entry.segments.join('.') === 'state.count'
        ? { ...entry, forms: change(fromWire(entry.forms, entry.segments.length).positions) }
        : entry,
    )
    expect(nodes).not.toEqual(written.bundle.nodes)
    // cast: what a hand-edited module holds, where no compiler has read the words.
    const edited = { ...written, bundle: { ...written.bundle, nodes } } as typeof written
    const index = nodes.findIndex((entry, at) => entry !== written.bundle.nodes[at])
    const loaded = Interpreter.load(edited, operators)
    expect(Result.isFailure(loaded) && loaded.failure).toMatchObject({
      _tag: 'MalformedDefinition',
      at: ['bundle', 'nodes', index, 'forms'],
      detail: expect.stringMatching(/^a path needs a form for each of its 3 positions, one of /),
    })
  })

  it('lists exactly the operators its table calls, each once', async () => {
    const written = await run(Artifact.encodeLoadable(Add, { profile }))
    expect(Artifact.requiredOperators(written.bundle)).toEqual(['eq.is', 'num.add'])
  })

  it('is refused at build time where an input check has no plain-data form', async () => {
    // Identified, so the bundle's interface holds it, but no rule of a `Check` states it; the
    // step never reads `note`, so no slot refuses it first.
    const Even = Schema.Int.check(Schema.isMultipleOf(2))
    const Halve = Transition.make({
      state: Counter,
      input: Schema.Struct({ by: Schema.Int, note: Even }),
      apply: ({ state, input }) => [Transition.set(state.last, input.by)],
    })
    const error = await run(Effect.flip(Artifact.encodeLoadable(Halve, { profile })))
    expect(error).toMatchObject({
      _tag: 'BundleRefusedError',
      refusals: [{ at: 'input', reason: 'accepts' }],
    })
  })
})

describe('a definition received from elsewhere', () => {
  it('is decoded and checked, then loads and steps the same way', async () => {
    const sent = JSON.parse(
      JSON.stringify(await run(Artifact.encodeTransitionBundle(Add, { profile }))),
    )
    const received = await run(Artifact.decodeLoadable(sent, { env, profile }))
    agreesWithAdd(Result.getOrThrow(Interpreter.load(received, operators)))
  })
})

const Phase = Schema.Union([
  Schema.TaggedStruct('Closed', {}),
  Schema.TaggedStruct('Editing', { draft: Schema.String }),
])
const Doc = Schema.Struct({ phase: Phase, inner: Schema.NullOr(Schema.Struct({ n: Schema.Int })) })
const Text = Schema.Struct({ text: Schema.String })
const Reopen = Transition.make({
  state: Doc,
  input: Text,
  apply: ({ state }) => [Transition.set(state.phase._tag, 'Editing')],
})
const BumpInner = Transition.make({
  state: Doc,
  input: Text,
  apply: ({ state }) => [Transition.set(state.inner.n, Num.add(state.inner.n, 1))],
})
const docs: ReadonlyArray<typeof Doc.Type> = [
  { phase: { _tag: 'Closed' }, inner: null },
  { phase: { _tag: 'Editing', draft: 'x' }, inner: { n: 1 } },
]

describe('what a write requires of the state', () => {
  it.each([
    { name: 'a tag written alone keeps the tag', transition: Reopen },
    { name: 'a record above the target holds a value', transition: BumpInner },
  ])('$name, loaded, refuses where the transition does', async ({ transition }) => {
    const written = structuredClone(await run(Artifact.encodeLoadable(transition, { profile })))
    const loaded = Result.getOrThrow(Interpreter.load(written, [Num.addOp]))
    for (const doc of docs) {
      expect(outcome(Transition.step(loaded, doc, { text: 't' }))).toEqual(
        outcome(Transition.step(transition, doc, { text: 't' })),
      )
    }
    expect(docs.map(doc => outcome(Transition.step(loaded, doc, { text: 't' })))).toContainEqual({
      refused: 'Unwritable',
    })
  })
})

/**
 * Row 290 (#880): a loaded step refuses what the reference refuses. Each case
 * is a place of one form written a null from the input, stepped from a start
 * that holds a value, one that holds none, and one its Schema refuses, by the
 * definition as the build writes it and as a page receives it.
 */
describe('a loaded step answers as the transition it came from (row 290)', () => {
  const NullableInt = Schema.Struct({ o: Schema.NullOr(Schema.Int) })
  /** A step's answer with the place of its refusal: what the reference and a loaded step must agree on. */
  const answer = (result: ReturnType<typeof Transition.step>) =>
    Result.match(result, {
      onSuccess: ({ state }) => ({ state }),
      onFailure: ({ why }) => ({ why: why._tag, at: 'at' in why ? why.at : undefined }),
    })
  const loadedBoth = async <S extends Schema.Top>(
    state: S,
    transition: Transition.Transition<S['Type'], typeof NullableInt.Type, never, {}>,
  ) => {
    const written = structuredClone(await run(Artifact.encodeLoadable(transition, { profile })))
    const received = await run(
      Artifact.decodeLoadable(JSON.parse(JSON.stringify(written.bundle)), {
        env: { state, input: NullableInt, supplied: Schema.Struct({}) },
        profile,
      }),
    )
    return [written, received].map(each => Result.getOrThrow(Interpreter.load(each, [])))
  }

  /** Each start stepped by `transition` and by both loaded forms of it: all three give `want`. */
  const agree = async <S extends Schema.Top>(
    state: S,
    transition: Transition.Transition<S['Type'], typeof NullableInt.Type, never, {}>,
    starts: ReadonlyArray<S['Type']>,
    want: ReadonlyArray<unknown>,
  ) => {
    const reference = starts.map(start => answer(Transition.step(transition, start, { o: null })))
    // Strict: a key left out and a key holding `undefined` are two states.
    expect(reference).toStrictEqual(want)
    for (const loaded of await loadedBoth(state, transition)) {
      expect(
        starts.map(start => answer(Transition.step(loaded, start, { o: null }))),
      ).toStrictEqual(want)
    }
  }
  const field = (name: string) => [{ _tag: 'Field', name }]

  it('writing null at a place of Int refuses at the write', async () => {
    const Holding = Schema.Struct({ n: Schema.Int, o: Schema.Int })
    // Only a term built from a node, which claims its type, writes a null onto an `Int`.
    const SetO = Transition.make({
      state: Holding,
      input: NullableInt,
      apply: ({ state }) => [
        Transition.set(state.o, Expr.fromNode<unknown, number>(Node.Lit({ value: null }))),
      ],
    })
    await agree(Holding, SetO, [{ n: 0, o: 1 }], [{ why: 'Invalid', at: field('o') }])
  })

  it('writing null at a place of UndefinedOr stores undefined', async () => {
    const Holding = Schema.Struct({ n: Schema.Int, o: Schema.UndefinedOr(Schema.Int) })
    const SetO = Transition.make({
      state: Holding,
      input: NullableInt,
      apply: ({ state, input }) => [Transition.set(state.o, input.o)],
    })
    await agree(Holding, SetO, [{ n: 0, o: 1 }], [{ state: { n: 0, o: undefined } }])
  })

  it('writing null at a place of optionalKey leaves the key out', async () => {
    const Holding = Schema.Struct({ n: Schema.Int, o: Schema.optionalKey(Schema.Int) })
    const SetO = Transition.make({
      state: Holding,
      input: NullableInt,
      apply: ({ state, input }) => [Transition.set(state.o, input.o)],
    })
    await agree(
      Holding,
      SetO,
      [{ n: 0, o: 1 }, { n: 0 }],
      [{ state: { n: 0 } }, { state: { n: 0 } }],
    )
  })

  it('writing null at a place of optional leaves the key out, and keeps an undefined held', async () => {
    const Holding = Schema.Struct({ n: Schema.Int, o: Schema.optional(Schema.Int) })
    const SetO = Transition.make({
      state: Holding,
      input: NullableInt,
      apply: ({ state, input }) => [Transition.set(state.o, input.o)],
    })
    await agree(
      Holding,
      SetO,
      [{ n: 0, o: 1 }, { n: 0 }, { n: 0, o: undefined }],
      [{ state: { n: 0 } }, { state: { n: 0 } }, { state: { n: 0, o: undefined } }],
    )
  })

  it('refuses as State a start its Schema refuses, and as Invalid a next state it refuses', async () => {
    const Limited = Schema.Struct({ n: Schema.Int, t: Schema.Literals(['a', 'b']) })
    // A term built from a node claims its type: here a literal the Schema does not admit.
    const SetT = Transition.make({
      state: Limited,
      input: NullableInt,
      apply: ({ state }) => [
        Transition.set(state.t, Expr.fromNode<unknown, 'a' | 'b'>(Node.Lit({ value: 'c' }))),
      ],
    })
    // A write of what the place holds changes nothing; the start is still checked.
    const KeepN = Transition.make({
      state: Limited,
      input: NullableInt,
      apply: ({ state }) => [Transition.set(state.n, state.n)],
    })
    await agree(Limited, SetT, [{ n: 0, t: 'a' }], [{ why: 'Invalid', at: field('t') }])
    await agree(
      Limited,
      KeepN,
      [
        { n: 1.5, t: 'a' },
        { n: 1, t: 'a' },
      ],
      [{ why: 'State', at: field('n') }, { state: { n: 1, t: 'a' } }],
    )
  })

  it('is refused on receipt where the state Schema has a check with no plain-data form', async () => {
    // On a field the step never reads, so no slot refuses it first.
    const Even = Schema.Struct({ n: Schema.Int, m: Schema.Int.check(Schema.isMultipleOf(2)) })
    const Keep = Transition.make({
      state: Even,
      input: NullableInt,
      apply: ({ state }) => [Transition.set(state.n, state.n)],
    })
    const expected = { _tag: 'BundleRefusedError', refusals: [{ at: 'state', reason: 'accepts' }] }
    expect(await run(Effect.flip(Artifact.encodeLoadable(Keep, { profile })))).toMatchObject(
      expected,
    )
    const sent = JSON.parse(
      JSON.stringify(await run(Artifact.encodeTransitionBundle(Keep, { profile }))),
    )
    expect(
      await run(
        Effect.flip(
          Artifact.decodeLoadable(sent, {
            env: { state: Even, input: NullableInt, supplied: Schema.Struct({}) },
            profile,
          }),
        ),
      ),
    ).toMatchObject(expected)
  })
})
