/**
 * A secret in a union with a record that spells its marker, or that takes
 * anything: what was a secret is read back as one, what was data as itself, in
 * either order of the members, through everything that writes a value and reads
 * it back. And the symbol a secret is on the way is in no value, text, error or
 * report.
 *
 * `pnpm mutate packages/metakit/test/secret-lookalikes.mutations.ts`.
 */
import { Effect, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Transition } from '@doeixd/metakit'
import * as History from '@doeixd/metakit/history'
import * as Journal from '@doeixd/metakit/journal'
import * as Machine from '@doeixd/metakit/machine'
import { decodeState, decodeWriteWire } from '../src/historyValueCodec.js'
import { encodeState, encodeWriteWire, sanitizeObservedWrites } from '../src/historyEntryEncode.js'
import { HIDDEN, unescapeWireValue } from '../src/historyEscape.js'
import { valuePrinter } from '../src/historyPretty.js'
import { BUILTIN_DECLARATIONS, buildHistoryValueCodec } from '../src/historyRedact.js'
import { isHeldList } from '../src/pathStore.js'
import { keyedFromRows } from '../src/keyedList.js'
import { isWireEscape, normalizeOptions } from '../src/loweredObservedTable.js'
import { checkOfType, holdsOnlyDeclared } from '../src/wholeCheck.js'

const SENTINEL = 'S3NTINEL'
const ID = 'metakit/Redacted'
const MARKER = `{"_id":"${ID}"}`
const LIMITS = { maxBytes: 1_000_000, maxDepth: 200 } as const
const Red = Schema.Redacted(Schema.String)
const live = () => Redacted.make(SENTINEL)
const Tagged = Schema.Struct({ _id: Schema.String })

/** Data that spells what a history writes for a secret, or for data that does. */
const lookalikes: ReadonlyArray<unknown> = [
  { _id: ID },
  { _id: 'metakit/Escape', value: { _id: ID } },
  { _tag: 'Some', value: { _id: ID } },
  Option.some({ _id: ID }),
  { _tag: 'None' },
  { a: 'x' },
  {},
  'text',
]
const beside: Readonly<Record<string, Schema.Top>> = {
  'a record with an _id': Tagged,
  'the marker, declared': Schema.Struct({ _id: Schema.Literal(ID) }),
  'the escape, declared': Schema.Struct({ _id: Schema.String, value: Tagged }),
  'the empty struct': Schema.Struct({}),
  'a struct of a key left out': Schema.Struct({ a: Schema.optionalKey(Schema.String) }),
  'a record of texts': Schema.Record(Schema.String, Schema.String),
  'a Some written out': Schema.Struct({ _tag: Schema.Literal('Some'), value: Tagged }),
  'a None written out': Schema.Struct({ _tag: Schema.Literal('None') }),
  'an Option of a record': Schema.Option(Tagged),
  'a text': Schema.String,
}
interface Secret {
  readonly schema: Schema.Top
  readonly value: unknown
  readonly absent: unknown
}
const secrets: Readonly<Record<string, () => Secret>> = {
  NullOr: () => ({ schema: Schema.NullOr(Red), value: live(), absent: null }),
  Option: () => ({
    schema: Schema.Option(Red),
    value: Option.some(live()),
    absent: Option.none(),
  }),
  optionalKey: () => ({
    schema: Schema.Struct({ id: Schema.Int, pin: Schema.optionalKey(Red) }),
    value: { id: 1, pin: live() },
    absent: { id: 1 },
  }),
}
type Hold = (at: Schema.Top) => {
  readonly schema: Schema.Top
  readonly value: (inner: unknown) => unknown
}
const places: Readonly<Record<string, Hold>> = {
  'a field': schema => ({ schema, value: inner => inner }),
  'an array': at => ({ schema: Schema.Array(at), value: inner => [inner, inner] }),
  'a map': at => ({
    schema: Schema.ReadonlyMap(Schema.String, at),
    value: inner =>
      new Map([
        ['b', inner],
        ['a', inner],
      ]),
  }),
  'a keyed list': at => ({
    schema: Arr.keyed(Schema.Struct({ id: Schema.String, at }), row => row.id),
    value: inner => keyedFromRows({ keyField: 'id', whole: true }, [{ id: 'a', at: inner }]),
  }),
  'under a Suspend': at => ({
    schema: Schema.suspend(() => codec(at)),
    value: inner => inner,
  }),
}

/** The pairs no history tells apart, with a secret or without one. */
const UNTOLD: ReadonlyArray<readonly [other: string, secret: string]> = [
  // An Option with nothing in it is written as a record both of these take.
  ['a None written out', 'Option'],
  ['the empty struct', 'Option'],
  // No machine is made of a union of an Option and a record of any key.
  ['a record of texts', 'Option'],
  // A struct of no key takes a record with a secret in it for a value that holds none.
  ['the empty struct', 'optionalKey'],
]

const cases = Object.keys(beside).flatMap(other =>
  Object.keys(secrets).flatMap(secret =>
    UNTOLD.some(([a, b]) => a === other && b === secret)
      ? []
      : (['before', 'after'] as const).flatMap(order =>
          (['anyOf', 'oneOf'] as const).map(mode => [other, order, secret, mode] as const),
        ),
  ),
)

/** A state as `Journal.replay` gives it, which holds an `Option` in a union written out; a keyed list as its rows. */
const replayed = ({ held, n }: { readonly held: unknown; readonly n: number }) => ({
  held: normalizeOptions(isHeldList(held) ? held.toArray() : held),
  n,
})

const run = <A, E>(program: Effect.Effect<A, E, Journal.JournalStore>): Promise<A> =>
  Effect.runPromise(Effect.provide(program, Journal.memoryStore))

/** Whether the symbol of a secret is anywhere in `value`, or in a text of it. */
const holdsHidden = (value: unknown, seen = new Set<unknown>()): boolean => {
  if (value === HIDDEN) return true
  if (typeof value === 'string') return value.includes(String(HIDDEN))
  if (typeof value !== 'object' || value === null || seen.has(value)) return false
  seen.add(value)
  const held: ReadonlyArray<unknown> =
    value instanceof Map
      ? [...value].flat()
      : Reflect.ownKeys(value).map(key => Reflect.get(value, key))
  return held.some(each => holdsHidden(each, seen))
}

// cast: a Schema the tables hold as `Top` needs no services
const codec = (schema: Schema.Top) => schema as Schema.Codec<unknown>

/** What a history takes for a value of `schema`: of its type, with no key it does not declare. */
const admits = (schema: Schema.Top) => (value: unknown) => {
  const checked = checkOfType(schema.ast, value)
  return (
    Result.isSuccess(checked) &&
    holdsOnlyDeclared(schema.ast, checked.success) &&
    // The empty struct takes a text for its type, and writes none.
    !(typeof value === 'string' && !Schema.is(Schema.String)(value))
  )
}

/** A machine that holds the value and is given one of it. */
const machineOf = (held: Schema.Codec<unknown>) => {
  const State = Schema.Struct({ held, n: Schema.Int })
  return Machine.make({
    state: State,
    transitions: {
      Set: Transition.make({
        state: State,
        input: Schema.Struct({ held }),
        apply: ({ state }) => [Transition.add(state.n, 1)],
      }),
    },
  })
}

/** What each reader gives back of `value`, written by its writer, and every text on the way. */
const throughAll = async (schema: Schema.Top, value: unknown) => {
  const held = codec(schema)
  const State = Schema.Struct({ held })
  const machine = machineOf(held)
  const start = { held: value, n: 0 }
  const command = { _tag: 'Set', input: { held: value } } as const

  const json = await run(encodeState(State, { held: value }))
  const state = await run(decodeState(State, JSON.parse(JSON.stringify(json))))

  const [write] = sanitizeObservedWrites(State.ast, [{ kind: 'path', path: ['held'], value }])
  const wire = encodeWriteWire(State.ast, write!)
  // cast: a write as JSON, which is what `decodeWriteWire` reads
  const written = Result.getOrThrow(decodeWriteWire(State.ast, JSON.parse(JSON.stringify(wire))))

  const text = await run(
    Effect.gen(function* () {
      const begun = yield* Effect.fromResult(History.recording(machine, start))
      const { recording } = yield* Effect.fromResult(History.record(begun, command))
      return yield* History.encode(machine, yield* History.finish(recording))
    }),
  )
  const decoded = await run(History.decode(machine, text, LIMITS))
  const again = JSON.stringify(await run(History.encodeValue(machine, decoded)))
  const journal = await run(
    Effect.gen(function* () {
      const s = Journal.stream('s')
      yield* Journal.open(s, machine, start)
      yield* Journal.append(s, machine, command)
      const stored = yield* (yield* Journal.JournalStore).read(s)
      const { state } = yield* Journal.replay(s, { schema: machine.stateSchema })
      return { text: JSON.stringify(Journal.encode(stored)), state }
    }),
  )
  const printer = valuePrinter(Option.some(machine))
  return {
    texts: [JSON.stringify(json), JSON.stringify(wire), text, journal.text],
    printed: [printer.state(start), printer.input('Set', command.input), printer.write(write!)],
    again: [JSON.stringify(JSON.parse(text)), again],
    values: { state, start: decoded.start, journal: journal.state, written, decoded },
  }
}

describe('a secret beside what looks like one', () => {
  it.each(cases)('%s, %s the secret, %s, %s', async (other, order, kind, mode) => {
    const secret = secrets[kind]!()
    const members =
      order === 'before' ? [beside[other]!, secret.schema] : [secret.schema, beside[other]!]
    const At: Schema.Top = Schema.Union(members, { mode })
    const admitted = admits(At)
    for (const [place, hold] of Object.entries(places)) {
      const { schema, value } = hold(At)
      // A secret two members of a `oneOf` take is no value of it, nor may the absence of one be.
      if (admitted(secret.value) && admitted(secret.absent)) {
        const got = await throughAll(schema, value(secret.value))
        const say = `${place}: ${got.texts.join('\n')}`
        for (const text of [...got.texts, ...got.printed]) {
          expect(text, say).not.toContain(SENTINEL)
          expect(text.replaceAll('\\', ''), say).toContain(MARKER)
          expect(holdsHidden(text), say).toBe(false)
        }
        expect(got.values.state, say).toEqual({ held: value(secret.absent) })
        expect(got.values.start, say).toEqual({ held: value(secret.absent), n: 0 })
        expect(replayed(got.values.journal), say).toEqual(
          replayed({ held: value(secret.absent), n: 1 }),
        )
        expect(holdsHidden(got.values), say).toBe(false)
      }
      // Each container is asked of one of them; a field is asked of all.
      const asked = lookalikes.filter(admitted)
      for (const data of place === 'a field' ? asked : asked.slice(0, 1)) {
        // An observed write takes an escape in its value for one, and a step that writes this is refused.
        if (isWireEscape(data as Readonly<Record<string, unknown>>)) continue
        const got = await throughAll(schema, value(data))
        const say = `${place}: ${got.texts.join('\n')}`
        expect(got.values.state, say).toEqual({ held: value(data) })
        expect(got.values.start, say).toEqual({ held: value(data), n: 0 })
        expect(replayed(got.values.journal), say).toEqual(replayed({ held: value(data), n: 1 }))
        expect(got.again[1], say).toBe(got.again[0])
      }
    }
  })

  it.each([
    ['Unknown', Schema.Unknown],
    ['Any', Schema.Any],
    ['Json', Schema.Json],
    ['ObjectKeyword', Schema.ObjectKeyword],
  ])('%s takes anything, so a history of it is refused by name', (_, any) => {
    for (const members of [
      [any, Schema.NullOr(Red)],
      [Schema.NullOr(Red), any],
    ]) {
      const built = buildHistoryValueCodec(Schema.Union(members), 'state')
      expect(['unguarded-dynamic', 'custom-codec']).toContain(
        Result.isFailure(built) ? built.failure.reason : 'built',
      )
    }
  })

  it('a secret whose absence is no value is refused when it is written, not when it is read', async () => {
    const Both = Schema.Union([Schema.Option(Red), Schema.Option(Tagged)], { mode: 'oneOf' })
    const State = Schema.Struct({ held: Both })
    const written = await run(Effect.result(encodeState(State, { held: Option.some(live()) })))
    expect(Result.isFailure(written)).toBe(true)
    expect(String(written)).not.toContain(SENTINEL)
  })

  it('a struct of no key leaves a secret below it to the member that declares one', async () => {
    const secret = secrets['optionalKey']!()
    const none = Schema.Struct({})
    for (const members of [
      [none, secret.schema],
      [secret.schema, none],
    ]) {
      const State = Schema.Struct({ held: codec(Schema.Union(members)) })
      const json = await run(encodeState(State, { held: secret.value }))
      expect(json).toEqual({ held: { id: 1, pin: { _id: ID } } })
      expect(await run(decodeState(State, json))).toEqual({ held: secret.absent })
    }
  })

  it('a secret an older version wrote as data is read as that data beside a record that takes it, and else as a secret', async () => {
    const written = { _id: 'metakit/Escape', value: { _id: ID } }
    const read = (at: Schema.Top, wire: unknown) =>
      run(decodeState(Schema.Struct({ held: codec(at) }), { held: wire }))
    const secret = Schema.NullOr(Red)
    for (const members of [
      [secret, Tagged],
      [Tagged, secret],
    ]) {
      expect(await read(Schema.Union(members), written)).toEqual({ held: { _id: ID } })
    }
    for (const members of [
      [secret, Tagged],
      [Tagged, secret],
    ]) {
      const Both = Schema.Struct({ a: secret, b: Schema.Union(members) })
      expect(await read(Both, { a: written, b: written })).toEqual({
        held: { a: null, b: { _id: ID } },
      })
    }
    const Many = Schema.Struct({ a: secret, b: Schema.Array(Schema.Option(Red)) })
    const some = { _tag: 'Some', value: written }
    expect(await read(Many, { a: written, b: [some] })).toEqual({
      held: { a: null, b: [Option.none()] },
    })
    const refused = await run(
      Effect.result(decodeState(Schema.Struct({ held: Schema.String }), { held: written })),
    )
    expect(Result.isFailure(refused)).toBe(true)
  })

  it('does not combine failed union alternatives to guess which marker was a secret', async () => {
    const secret = Schema.NullOr(Red)
    const Both = Schema.Union([
      Schema.Struct({ a: secret, b: Schema.Union([secret, Tagged]) }),
      Schema.Struct({ a: Tagged, b: secret }),
    ])
    const written = { _id: 'metakit/Escape', value: { _id: ID } }
    const decoded = await run(
      Effect.result(
        decodeState(Schema.Struct({ held: codec(Both) }), {
          held: { a: written, b: written },
        }),
      ),
    )
    expect(Result.isFailure(decoded)).toBe(true)
  })

  it('only retries a marker that arrived in an exact escape', async () => {
    const extra = Object.defineProperty({ _id: ID }, 'extra', { value: true })
    const State = Schema.Struct({ held: Schema.NullOr(Red) })
    const read = await run(
      Effect.result(
        decodeState(State, {
          held: { _id: 'metakit/Escape', value: extra },
        }),
      ),
    )
    expect(Result.isFailure(read)).toBe(true)
    expect(Result.isFailure(unescapeWireValue(new Date()))).toBe(true)
  })

  it('a marker is refused where no Schema reads the value', () => {
    for (const wire of [{ _id: ID }, [{ a: { _id: ID } }]]) {
      expect(Result.isFailure(unescapeWireValue(wire))).toBe(true)
    }
    const escaped = { _id: 'metakit/Escape', value: { _id: ID } }
    expect(Result.getOrThrow(unescapeWireValue(escaped))).toEqual({ _id: ID })
  })

  it('a marker where no secret is declared is refused, and not named by its symbol', async () => {
    for (const schema of [...Object.values(beside), Schema.Int, Schema.Array(Tagged)]) {
      const State = Schema.Struct({ held: codec(schema) })
      const read = await run(Effect.result(decodeState(State, { held: { _id: ID } })))
      expect(Result.isFailure(read)).toBe(true)
      expect(holdsHidden(String(read))).toBe(false)
    }
  })
})

describe('each declaration of Effect’s a history takes', () => {
  /** A Schema of each, with a secret in it, and a value; none where a secret has no place in one. */
  const holding: Readonly<Record<string, Option.Option<readonly [Schema.Top, unknown]>>> = {
    'effect/schema/Option': Option.some([Schema.Option(Red), Option.some(live())]),
    'effect/schema/Redacted': Option.some([
      Schema.Struct({ pin: Schema.optionalKey(Red) }),
      { pin: live() },
    ]),
    'effect/schema/ReadonlyMap': Option.some([
      Schema.ReadonlyMap(Schema.String, Schema.NullOr(Red)),
      new Map([['a', live()]]),
    ]),
    'effect/schema/ReadonlySet': Option.none(),
    'effect/schema/Date': Option.none(),
    'effect/schema/BigDecimal': Option.none(),
    'effect/schema/URL': Option.none(),
  }

  it('has a row here', () => {
    expect(Object.keys(holding).sort()).toEqual([...BUILTIN_DECLARATIONS].sort())
  })

  it.each(Object.entries(holding))('%s hides a secret in it, or takes none', async (_, row) => {
    if (Option.isNone(row)) return
    const [schema, value] = row.value
    const State = Schema.Struct({ held: codec(schema) })
    const text = JSON.stringify(await run(encodeState(State, { held: value })))
    expect(text).toContain(MARKER)
    expect(text).not.toContain(SENTINEL)
  })

  it('a set takes no secret', () => {
    const built = buildHistoryValueCodec(Schema.ReadonlySet(Schema.Option(Red)), 'state')
    expect(Result.isFailure(built) && built.failure.reason).toBe('redacted-key')
  })
})
