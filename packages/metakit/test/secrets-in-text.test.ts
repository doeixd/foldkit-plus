/**
 * No text MetaKit writes holds a declared secret, whatever holds the place it
 * is at: each kind of container in each other, two deep through everything
 * that writes a value, and three deep through the codecs under them. A write
 * refused aloud holds the promise too, and its error is searched as well.
 *
 * `pnpm mutate packages/metakit/test/secrets-in-text.mutations.ts`.
 */
import { Effect, Option, Redacted, Result, Schema, SchemaGetter } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Expr, Sets, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as History from '@doeixd/metakit/history'
import * as Journal from '@doeixd/metakit/journal'
import * as Kit from '@doeixd/metakit/kit'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'
import * as Temporal from '@doeixd/metakit/temporal'
import * as Tooling from '@doeixd/metakit/tooling'
import { encodeState, encodeWriteWire } from '../src/historyEntryEncode.js'
import { valuePrinter } from '../src/historyPretty.js'
import { HIDDEN } from '../src/historyEscape.js'
import { closedCodec, writtenBy } from '../src/historyHidden.js'
import { misplacedSecret } from '../src/historySecretsWritten.js'
import { keyedFromRows } from '../src/keyedList.js'
import { redactedJson } from '../src/redactedJson.js'
import { scrubValue } from '../src/valueScrub.js'

const SENTINEL = 'S3NTINEL'
const MARKER = 'metakit/Redacted'
const LIMITS = { maxBytes: 1_000_000, maxDepth: 200 } as const
const Red = Schema.Redacted(Schema.String)
const live = () => Redacted.make(SENTINEL)

/** A Schema and a value of it. */
interface Held {
  readonly schema: Schema.Top
  readonly value: unknown
}
type Container = (inner: Held) => Held

/** `inner` as the field `at` of a struct, which a keyed list can hold. */
const row = ({ schema, value }: Held): Held => ({
  schema: Schema.Struct({ id: Schema.String, at: schema }),
  value: { id: 'a', at: value },
})
let classes = 0
const containers: Readonly<Record<string, Container>> = {
  'keyed list': ({ schema, value }) => ({
    // cast: `row` made a struct with an `id`, which `Held` does not say
    schema: Arr.keyed(schema as Schema.Struct<{ id: typeof Schema.String }>, each => each.id),
    value: keyedFromRows({ keyField: 'id', whole: true }, [value]),
  }),
  array: ({ schema, value }) => ({ schema: Schema.Array(schema), value: [value] }),
  tuple: ({ schema, value }) => ({
    schema: Schema.Tuple([Schema.Int, schema]),
    value: [1, value],
  }),
  record: ({ schema, value }) => ({
    schema: Schema.Record(Schema.String, schema),
    value: { k: value },
  }),
  Option: ({ schema, value }) => ({ schema: Schema.Option(schema), value: Option.some(value) }),
  NullOr: ({ schema, value }) => ({ schema: Schema.NullOr(schema), value }),
  optionalKey: ({ schema, value }) => ({
    schema: Schema.Struct({ maybe: Schema.optionalKey(schema) }),
    value: { maybe: value },
  }),
  Map: ({ schema, value }) => ({
    schema: Schema.ReadonlyMap(Schema.String, schema),
    value: new Map([['k', value]]),
  }),
  ReadonlySet: ({ schema, value }) => ({
    schema: Schema.ReadonlySet(schema),
    value: new Set([value]),
  }),
  'Sets.of': ({ schema, value }) => ({ schema: Sets.of(schema), value: new Set([value]) }),
  class: ({ schema, value }) => {
    class Made extends Schema.Class<{ readonly field: unknown }>(`Made${classes++}`)({
      field: schema,
    }) {}
    return { schema: Made, value: new Made({ field: value }) }
  },
  Suspend: ({ schema, value }) => ({
    schema: Schema.suspend(() => schema as Schema.Codec<unknown>),
    value,
  }),
  union: ({ schema, value }) => ({ schema: Schema.Union([schema, Schema.Int]), value }),
}
const secrets: Readonly<Record<string, () => Held>> = {
  Option: () => ({
    schema: Schema.Struct({ id: Schema.String, pin: Schema.Option(Red) }),
    value: { id: 'a', pin: Option.some(live()) },
  }),
  NullOr: () => ({
    schema: Schema.Struct({ id: Schema.String, pin: Schema.NullOr(Red) }),
    value: { id: 'a', pin: live() },
  }),
  optionalKey: () => ({
    schema: Schema.Struct({ id: Schema.String, pin: Schema.optionalKey(Red) }),
    value: { id: 'a', pin: live() },
  }),
}

/** The containers no secret can be declared in: a set is read in the order of its members. */
const refusing = ['Sets.of']
const names = Object.keys(containers).filter(name => !refusing.includes(name))
const isSet = (name: string) => name === 'ReadonlySet'
const nested = (path: ReadonlyArray<string>, secret: string): Held =>
  path.reduceRight<Held>((held, name) => row(containers[name]!(held)), secrets[secret]!())

const run = <A, E>(program: Effect.Effect<A, E, Journal.JournalStore>): Promise<A> =>
  Effect.runPromise(Effect.provide(program, Journal.memoryStore))

/** What a text holds, or the whole of why there is none. */
const written = async (
  write: () => unknown,
): Promise<{ readonly ok: boolean; readonly text: string }> => {
  try {
    const got = await write()
    return { ok: true, text: typeof got === 'string' ? got : JSON.stringify(got) }
  } catch (error) {
    return { ok: false, text: `${String(error)} ${JSON.stringify(error)}` }
  }
}

/** Everything that writes a value of `schema`, by name. */
const writers = ({ schema, value }: Held): Readonly<Record<string, () => unknown>> => {
  const Place = schema as Schema.Codec<unknown>
  const Started = Schema.Struct({ n: Schema.Int, held: Place })
  const Counted = Schema.Struct({ n: Schema.Int })
  const Given = Schema.Struct({ held: Place })
  const none = Schema.Struct({})
  const start = { n: 0, held: value }
  const given = { held: value }
  const started = () =>
    Machine.make({
      state: Started,
      start,
      transitions: {
        Go: Transition.make({
          state: Started,
          input: none,
          apply: ({ state }) => [Transition.add(state.n, 1)],
        }),
      },
    })
  const commanded = () =>
    Machine.make({
      state: Counted,
      transitions: {
        Go: Transition.make({
          state: Counted,
          input: Given,
          supplied: { held: Place },
          apply: ({ state }) => [Transition.add(state.n, 1)],
        }),
      },
    })
  const telling = () =>
    Machine.make({
      state: Counted,
      transitions: {
        Go: Transition.make({
          state: Counted,
          input: Given,
          apply: () => [],
          emits: ({ input }) => [Transition.emit('Told', { held: input.held })],
        }),
      },
    })
  const setting = () =>
    Machine.make({
      state: Started,
      transitions: {
        Go: Transition.make({
          state: Started,
          input: Given,
          apply: ({ state, input }) => [Transition.set(state.held, input.held)],
        }),
      },
    })
  const recorded = (
    machine: History.AnyMachine,
    from: unknown,
    message: unknown,
    options: unknown,
  ) =>
    run(
      Effect.gen(function* () {
        const { recording } = yield* Effect.fromResult(
          Result.flatMap(History.recording(machine, from as never), begun =>
            History.record(begun, message as never, options as never),
          ),
        )
        return yield* History.encode(machine, yield* History.finish(recording))
      }),
    )
  const appended = (
    machine: History.AnyMachine,
    from: unknown,
    message: unknown,
    options: unknown,
  ) =>
    run(
      Effect.gen(function* () {
        const s = Journal.stream('s')
        yield* Journal.open(s, machine, from as never)
        yield* Journal.append(s, machine, message as never, options as never)
        return Journal.encode(yield* (yield* Journal.JournalStore).read(s))
      }),
    )
  const go = (input: unknown) => ({ _tag: 'Go', input })
  const observed = { kind: 'path', path: ['held'], value } as const
  const literal = () =>
    Transition.make({
      state: Started,
      input: none,
      apply: ({ state }) => [Transition.set(state.held, value as never)],
    })
  const guarded = () =>
    Transition.make({
      state: Started,
      input: Given,
      when: ({ state, input }) =>
        Bool.and(
          Expr.opaque({ name: 'one', reads: [state.held] }, () => false),
          Expr.opaque({ name: 'two', reads: [input.held] }, env => (env as never)['input']),
        ),
      apply: () => [],
    })
  const env = { state: Started, input: none, supplied: none }
  const definition = () => Machine.make({ state: Started, start, transitions: { Go: literal() } })
  return {
    'a history: start': () => recorded(started(), start, go({}), {}),
    'a history: command': () => recorded(commanded(), { n: 0 }, go(given), { supplied: given }),
    'a history: record': () => recorded(telling(), { n: 0 }, go(given), {}),
    'a history: write': () => recorded(setting(), start, go(given), {}),
    'a journal: start': () => appended(started(), start, go({}), {}),
    'a journal: command': () => appended(commanded(), { n: 0 }, go(given), { supplied: given }),
    'a journal: record': () => appended(telling(), { n: 0 }, go(given), {}),
    'a journal: write': () => appended(setting(), start, go(given), {}),
    'the write codec': () => encodeWriteWire(Started.ast, observed),
    'the printer': () => {
      const of = valuePrinter(Option.some(started()))
      const input = valuePrinter(Option.some(commanded())).input('Go', given)
      return [of.state(start), input, of.write(observed)]
    },
    'a scrubbed value': () => scrubValue(start, Option.some(Started)),
    'an explanation': () => Transition.explain(guarded(), { state: start, input: given } as never),
    'an artifact': () => run(Artifact.encodeExpr(Expr.lit(value as never) as never)),
    'a bundle': () =>
      run(Artifact.encodeTransitionBundle(literal() as never, { profile: Language.safeIntK3 })),
    'a bundled expression': () =>
      run(
        Artifact.encodeExprBundle(Expr.lit(value as never) as never, {
          env,
          profile: Language.safeIntK3,
        }),
      ),
    'a manifest': () =>
      run(
        Effect.map(
          Tooling.manifest([
            Tooling.Definition.machine(Kit.refs('test', { M: definition() }).M as never),
          ]),
          manifest => [...manifest.definitions],
        ),
      ),
    "Temporal's report": () =>
      run(
        Effect.map(
          Temporal.explore(started(), {
            from: [start as never],
            invariants: [() => Expr.lit(false)],
          }),
          result => Temporal.pretty(result, started()),
        ),
      ),
  }
}

const pairs = names.flatMap(outer => names.map(inner => [outer, inner] as const))
/** What each writer shows in a secret's place; the rest take no such value at all. */
const SHOWS: Readonly<Record<string, string>> = {
  'a history: start': MARKER,
  'a history: command': MARKER,
  'a journal: start': '"held"',
  'a journal: command': MARKER,
  'the write codec': MARKER,
  'the printer': MARKER,
  'an explanation': '"place":["state","held"]',
  "Temporal's report": MARKER,
}

describe('a secret is in no text', () => {
  it.each(refusing)('%s takes no secret, and says so without it', async container => {
    for (const [kind, secret] of Object.entries(secrets)) {
      for (const held of [{ schema: Red, value: live() }, secret()]) {
        const { ok, text } = await written(() => containers[container]!(held))
        expect([ok, text], kind).toEqual([false, expect.stringContaining('none for a Redacted')])
        expect(text, kind).not.toContain(SENTINEL)
      }
    }
  })

  it.each(pairs)('under a %s of a %s', async (outer, inner) => {
    const inSet = isSet(outer) || isSet(inner)
    // A state that holds an instance of a class has no digest, so a history of one is refused.
    const inClass = outer === 'class' || inner === 'class'
    for (const secret of Object.keys(secrets)) {
      for (const [name, write] of Object.entries(writers(nested([outer, inner], secret)))) {
        const { ok, text } = await written(write)
        expect(text, `${name}, ${secret}`).not.toContain(SENTINEL)
        const shown = SHOWS[name]
        if (shown === undefined || inSet || (inClass && / start$/.test(name))) continue
        expect([ok, text], `${name}, ${secret}`).toEqual([true, expect.stringContaining(shown)])
      }
    }
  })

  const kinds = Object.keys(secrets)
  it.each(names)('three deep, under a %s', async outer => {
    for (const [at, [middle, inner]] of pairs.entries()) {
      // One way to hold the secret for each, in turn; two deep has all of them.
      const secret = kinds[at % kinds.length]!
      // A set of a raw kind, or of what holds a secret, is refused before anything is written.
      const refused = [outer, middle, inner].some(isSet)
      const { schema, value } = nested([outer, middle, inner], secret)
      const Whole = Schema.Struct({ held: schema })
      const texts = [
        await written(() => run(encodeState(Whole, { held: value }))),
        await written(() =>
          encodeWriteWire(Whole.ast, { kind: 'path', path: ['held'], value } as const),
        ),
      ]
      for (const { ok, text } of texts) {
        expect(text, `${middle}, ${inner}, ${secret}`).not.toContain(SENTINEL)
        if (!refused) expect([ok, text]).toEqual([true, expect.stringContaining(MARKER)])
      }
    }
  })

  const lists = (field: Schema.Top, value: unknown) => {
    const inner = containers['keyed list']!({
      schema: Schema.Struct({ id: Schema.String, field }),
      value: { id: 'a', field: value },
    })
    const { schema, value: held } = containers['keyed list']!(row(inner))
    return { State: Schema.Struct({ held: schema as Schema.Codec<unknown> }), start: { held } }
  }
  it('holds a value as the state does, not as its Schema is decoded from', async () => {
    const Loud = Schema.String.pipe(
      Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.transform(text => text.toUpperCase()),
        encode: SchemaGetter.transform(text => text.toLowerCase()),
      }),
    )
    const { State, start } = lists(Loud, 'A')
    const Both = Schema.Struct({ ...State.fields, top: Loud })
    const text = await run(encodeState(Both, { ...start, top: 'B' }))
    expect(text).toEqual({ held: [{ id: 'a', at: [{ id: 'a', field: 'A' }] }], top: 'B' })
  })

  it.each([
    [
      'a secret in the clear',
      Schema.Option(Red),
      Option.some(live()),
      '{"_id":"metakit/Redacted"}',
      `"${SENTINEL}"`,
    ],
    [
      'a number as the text it is decoded from',
      Schema.NumberFromString,
      5,
      '"field":5',
      '"field":"5"',
    ],
  ])('is not read back from a text that holds %s', async (_, field, value, now, before) => {
    const { State, start } = lists(field, value)
    const machine = Machine.make({ state: State, transitions: {} })
    const text = await run(
      Effect.flatMap(
        Effect.flatMap(Effect.fromResult(History.recording(machine, start)), History.finish),
        history => History.encode(machine, history),
      ),
    )
    expect(text).toContain(now)
    const old = text.replace(now, before)
    const read = await run(Effect.result(History.decode(machine, old, LIMITS)))
    expect(read).toMatchObject({ failure: { _tag: 'HistoryDecodeError', phase: 'schema' } })
    expect(String(read)).not.toContain(SENTINEL)
  })
})

describe('a codec that misses a secret', () => {
  // Written by Effect's own codecs, as one no secret was seen in would be.
  const written = (schema: Schema.Top, value: unknown) =>
    Result.merge(writtenBy(closedCodec(schema.ast, schema.ast, false), value))

  it('is refused by the place of it, and never shows it', () => {
    const Plain = Schema.Struct({ rows: Schema.Array(Schema.Option(Red)), name: Schema.String })
    const refused = written(Plain, { rows: [Option.none(), Option.some(live())], name: 'n' })
    expect(refused).toBe('a secret would not be hidden at rows.1.value')
    expect(written(Plain, { rows: [Option.none()], name: 'n' })).toEqual({
      rows: [{ _tag: 'None' }],
      name: 'n',
    })
  })

  it('names no key that is data', () => {
    const Held = Schema.Struct({
      by: Schema.Record(Schema.String, Schema.Array(Schema.Option(Red))),
    })
    for (const key of ['anna@example.org', '4711', 'by']) {
      expect(written(Held, { by: { [key]: [Option.some(live())] } })).toBe(
        'a secret would not be hidden at by.*.0.value',
      )
    }
  })

  const place = (value: unknown, wire: unknown) =>
    misplacedSecret(value, wire, Schema.Struct({ at: Schema.Unknown, pin: Schema.Unknown }).ast)

  it.each(names)('is found in a %s', name => {
    const { value } = containers[name]!(secrets['NullOr']!())
    for (const wire of [undefined, SENTINEL, {}, [], [[]], { _tag: 'Some' }]) {
      expect(Option.isSome(place({ at: value }, { at: wire }))).toBe(true)
    }
    expect(place({ at: live() }, { at: HIDDEN })).toEqual(Option.none())
  })

  it('is found where another place hides one more', () => {
    expect(place({ at: live(), pin: null }, { at: 'x', pin: HIDDEN })).toEqual(Option.some('at'))
    expect(place({ pin: null }, { pin: HIDDEN })).toEqual(Option.some('pin'))
    expect(place({ at: 1 }, { at: 1, pin: HIDDEN })).toEqual(Option.some('pin'))
    expect(place([live(), 1], [1, HIDDEN])).toEqual(Option.some('0'))
    const entries = new Map<string, unknown>([
      ['b', { at: live() }],
      ['a', { pin: 1 }],
    ])
    const wire = (b: unknown, a: unknown) => [
      ['a', a],
      ['b', b],
    ]
    expect(place(entries, wire({ at: HIDDEN }, { pin: 1 }))).toEqual(Option.none())
    expect(place(entries, wire({ at: 'x' }, { pin: HIDDEN }))).toEqual(Option.some('*'))
  })

  it('ends on a value that holds itself', () => {
    const value: Record<string, unknown> = { pin: 1 }
    value['self'] = value
    expect(place(value, undefined)).toEqual(Option.none())
    value['at'] = live()
    expect(place(value, undefined)).toEqual(Option.some('at'))
  })
})
