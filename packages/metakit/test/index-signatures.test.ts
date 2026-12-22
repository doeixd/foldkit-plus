/**
 * Which of a record's index signatures a key falls under is one answer,
 * `signaturesOf`, and it is Effect's own: a record whose secrets are under its
 * second signature is read as one whose secrets are under its first (#939).
 */
import { Effect, Option, Redacted, Result, Schema, SchemaAST } from 'effect'
import { describe, expect, it } from 'vitest'
import * as History from '../src/history.js'
import { foreignLayer } from '../src/historyRunner.js'
import { signaturesOf } from '../src/indexSignatures.js'
import * as Journal from '../src/journal.js'
import * as Machine from '../src/machine.js'
import * as Operation from '../src/operation.js'
import * as Bool from '../src/ops/bool.js'
import * as Eq from '../src/ops/eq.js'
import { isRedactedTarget } from '../src/redactedFlow.js'
import * as Transition from '../src/transition.js'

const Secret = Schema.Option(Schema.Redacted(Schema.String))
const keyed = <const P extends string, V extends Schema.Top>(prefix: P, value: V) =>
  Schema.Record(Schema.TemplateLiteral([prefix, Schema.String]), value)
const note = keyed('note_', Schema.String)
const priv = keyed('priv_', Secret)
const wide = keyed('pr', Schema.Option(Schema.Redacted(Schema.NonEmptyString)))
const record = <const R extends ReadonlyArray<typeof note | typeof priv | typeof wide>>(rest: R) =>
  Schema.StructWithRest(Schema.Struct({}), rest)

type Vault = Schema.Codec<
  Readonly<Record<`priv_${string}`, Option.Option<Redacted.Redacted>>>,
  unknown
>

/** A record of notes and secrets, by the order its signatures are written in; in the last two a secret's key falls under both. */
const vaults: Readonly<Record<string, Vault>> = {
  'the secrets first': record([priv, note]),
  'the secrets second': record([note, priv]),
  'the narrower of two secret ones second': record([wide, priv]),
  'the narrower of two secret ones first': record([priv, wide]),
}
const held = (text: string) => ({ priv_a: Option.some(Redacted.make(text)) })

const LIMITS = { maxBytes: 100_000, maxDepth: 40 }

describe('the index signatures a key falls under', () => {
  it('are the ones Effect holds its value to', () => {
    const parameters = [
      Schema.String,
      Schema.TemplateLiteral(['a_', Schema.String]),
      Schema.TemplateLiteral(['a_', Schema.Number]),
      Schema.Union([Schema.TemplateLiteral(['b', Schema.String]), Schema.TemplateLiteral(['a_1'])]),
    ]
    const keys = ['a_1', 'a_x', 'b', 'c', '', '__proto__', 'constructor', '1']
    for (const one of parameters) {
      for (const other of parameters) {
        const { ast } = Schema.StructWithRest(Schema.Struct({}), [
          Schema.Record(one, Schema.Literal('one')),
          Schema.Record(other, Schema.Literal('other')),
        ])
        if (!SchemaAST.isObjects(ast)) throw new Error('expected a record')
        for (const key of keys) {
          const taken = signaturesOf(ast, key).map(({ type }) => type)
          const refuses = ast.indexSignatures.filter(({ parameter, type }) =>
            Result.isFailure(
              Schema.decodeUnknownResult(
                Schema.make<Schema.Codec<unknown>>(
                  new SchemaAST.Objects([], [new SchemaAST.IndexSignature(parameter, type)]),
                ),
              )({ [key]: 'neither' }),
            ),
          )
          expect(taken).toEqual(refuses.map(({ type }) => type))
        }
      }
    }
  })
})

describe.each(Object.entries(vaults))('a record with %s', (_, Vault) => {
  const State = Schema.Struct({ n: Schema.Int, vault: Vault })
  const Input = Schema.Struct({ vault: Vault })
  const known = Operation.define({
    id: 'test.signatures.known',
    version: 1,
    args: [Vault],
    returns: Schema.Boolean,
  })
  const foreign = Operation.implementations(
    'test.signatures',
    Operation.implement(known, ({ priv_a }) =>
      Option.exists(priv_a ?? Option.none(), each => Redacted.value(each) === 'good'),
    ),
  )
  const identities = { 'test.signatures.known@1': Option.some('k1') }

  it('holds a start whose secret a guard reads, so no verify compares the step', () => {
    const Asking = Machine.make({
      state: State,
      transitions: {
        Ask: Transition.make({
          state: State,
          input: Schema.Struct({}),
          when: ({ state }) => known(state.vault),
          apply: ({ state }) => [Transition.set(state.n, 1)],
        }),
      },
    })
    const options = { foreign, foreignIdentities: identities }
    const started = Result.getOrThrow(History.recording(Asking, { n: 0, vault: held('bad') }))
    const { recording } = Result.getOrThrow(
      History.record(started, { _tag: 'Ask', input: {} }, options),
    )
    const live = Effect.runSync(History.finish(recording, options))
    const text = Effect.runSync(History.encode(Asking, live))
    const decoded = Effect.runSync(History.decode(Asking, text, LIMITS))
    // What was written while the secret's key was read under another signature.
    const marker = JSON.stringify({ _id: 'metakit/Redacted' })
    expect(text).toContain(marker)
    const before = text.replaceAll(marker, `{"_id":"metakit/Escape","value":${marker}}`)
    expect(Effect.runSync(History.decode(Asking, before, LIMITS))).toEqual(decoded)
    const report = Effect.runSync(
      History.verify(Asking, decoded, History.runner).pipe(
        Effect.provide(foreignLayer(foreign, identities)),
      ),
    )
    expect(History.passed(report)).toBe(false)
  })

  it('gives up a key that falls under a signature, and no other', async () => {
    const Idle = Machine.make({
      state: State,
      transitions: { Stay: Transition.make({ state: State, input: Input, apply: () => [] }) },
    })
    const s = Journal.stream('deleted')
    const deleted = (key: string) =>
      Journal.install(s, Idle, Journal.authority('ops'), [{ kind: 'delete', path: ['vault', key] }])
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* Journal.open(s, Idle, { n: 0, vault: held('SENTINEL') })
        expect(yield* Effect.flip(deleted('other'))).toMatchObject({
          _tag: 'JournalInstallError',
          reason: 'invalid-write-place',
        })
        yield* deleted('priv_a')
        expect((yield* Journal.replay(s, { schema: State })).state).toEqual({ n: 0, vault: {} })
      }).pipe(Effect.provide(Journal.memoryStore)),
    )
  })

  it('is kept by a journal with its secrets absent', async () => {
    const Kept = Machine.make({
      state: State,
      transitions: {
        Put: Transition.make({
          state: State,
          input: Input,
          // No write: applying one restores the forms of the whole state, by one plan for all keys (below).
          apply: () => [],
        }),
      },
    })
    const s = Journal.stream('vault')
    const text = await Effect.runPromise(
      Effect.gen(function* () {
        yield* Journal.open(s, Kept, { n: 0, vault: held('SENTINEL-1') })
        yield* Journal.append(s, Kept, { _tag: 'Put', input: { vault: held('SENTINEL-2') } })
        expect((yield* Journal.replay(s, { schema: State })).state).toEqual({
          n: 0,
          vault: { priv_a: Option.none() },
        })
        const store = yield* Journal.JournalStore
        return Journal.encode(yield* store.read(s))
      }).pipe(Effect.provide(Journal.memoryStore)),
    )
    expect(text).not.toContain('SENTINEL')
  })

  const neverCalled: History.Host = {
    name: 'test-signatures',
    fidelity: 'full',
    target: Option.none(),
    run: () => Effect.die('a host was given a machine that declares a secret'),
  }

  it('may be written a secret at the key of one, and at no other', () => {
    expect(isRedactedTarget(State.ast, ['vault', 'priv_a'])).toBe(true)
    expect(isRedactedTarget(State.ast, ['vault', 'note_a'])).toBe(false)
  })

  const guards = {
    'compares the same secret': [Eq.is, 'x'],
    'compares another secret': [Eq.is, 'y'],
    'wants another secret': [(a, b) => Bool.not(Eq.is(a, b)), 'y'],
    'knows the secret': [a => known(a), 'good'],
    'does not know the secret': [a => known(a), 'bad'],
    'wants one it does not know': [a => Bool.not(known(a)), 'bad'],
  } satisfies Record<string, readonly [(a: never, b: never) => unknown, string]>

  it.each(Object.entries(guards))(
    'is a step no verify compares, where a guard %s',
    (__, [guard, given]) => {
      const Guarded = Machine.make({
        state: State,
        transitions: {
          Put: Transition.make({
            state: State,
            input: Input,
            // cast: the table holds guards over two records of one Schema
            when: ({ state, input }) => (guard as typeof Eq.is)(input.vault, state.vault),
            apply: ({ state }) => [Transition.set(state.n, 1)],
          }),
        },
      })
      const options = { foreign, foreignIdentities: identities }
      const started = Result.getOrThrow(History.recording(Guarded, { n: 0, vault: held('x') }))
      const { recording } = Result.getOrThrow(
        History.record(started, { _tag: 'Put', input: { vault: held(given) } }, options),
      )
      const live = Effect.runSync(History.finish(recording, options))
      const text = Effect.runSync(History.encode(Guarded, live))
      const decoded = Effect.runSync(History.decode(Guarded, text, LIMITS))
      for (const history of [live, decoded]) {
        const report = Effect.runSync(
          History.verify(Guarded, history, History.runner).pipe(
            Effect.provide(foreignLayer(foreign, identities)),
          ),
        )
        expect(report.run).toMatchObject({ _tag: 'Partial', compared: 0 })
        expect(History.passed(report)).toBe(false)
        const elsewhere = Effect.runSync(
          History.verify(Guarded, history, History.fromHost(neverCalled)),
        )
        expect(elsewhere.run._tag).toBe('Unsupported')
      }
    },
  )
})

describe('a number JSON has no text for', () => {
  it.each([
    ['first', [keyed('num_', Schema.Number), note]],
    ['second', [note, keyed('num_', Schema.Number)]],
  ] as const)('is read back under the signature written %s', (_, rest) => {
    const State = Schema.Struct({ held: Schema.StructWithRest(Schema.Struct({}), rest) })
    const Stay = Transition.make({ state: State, input: Schema.Struct({}), apply: () => [] })
    const Still = Machine.make({ state: State, transitions: { Stay } })
    const start = { held: { note_a: 'NaN', num_a: Number.NaN, num_b: -0 } }
    const started = Result.getOrThrow(History.recording(Still, start))
    const { recording } = Result.getOrThrow(History.record(started, { _tag: 'Stay', input: {} }))
    const text = Effect.runSync(History.encode(Still, Effect.runSync(History.finish(recording))))
    expect(Effect.runSync(History.decode(Still, text, LIMITS)).start).toEqual(start)
  })
})

/** One plan of forms is made for all keys (`indexRestType`, `writeHoldsShape.ts`). Each goes red once it is chosen by key (#939). */
describe('the form a value is held in, under one of two signatures', () => {
  const State = Schema.Struct({
    n: Schema.Int,
    held: Schema.StructWithRest(Schema.Struct({}), [
      keyed('option_', Schema.Option(Schema.Int)),
      keyed('null_', Schema.NullOr(Schema.Int)),
      note,
    ]),
  })

  it.fails('is kept where a step writes the record whole', () => {
    const Put = Transition.make({
      state: State,
      input: State,
      apply: ({ state, input }) => [Transition.set(state.held, input.held)],
    })
    const given = { n: 0, held: { null_a: null } }
    expect(Transition.step(Put, { n: 0, held: {} }, given)).toMatchObject({ _tag: 'Success' })
  })

  it.fails('is the one a journal replays after a write elsewhere in the state', async () => {
    const Count = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.n, 1)],
    })
    const Counted = Machine.make({ state: State, transitions: { Count } })
    const s = Journal.stream('forms')
    const { state } = await Effect.runPromise(
      Effect.gen(function* () {
        yield* Journal.open(s, Counted, { n: 0, held: { option_a: Option.some(1) } })
        yield* Journal.append(s, Counted, { _tag: 'Count', input: {} })
        return yield* Journal.replay(s, { schema: State })
      }).pipe(Effect.provide(Journal.memoryStore)),
    )
    expect(Schema.is(State)(state)).toBe(true)
  })
})
