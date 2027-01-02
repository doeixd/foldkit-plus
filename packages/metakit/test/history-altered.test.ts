/**
 * A history altered at one value, of every kind a Schema of a history may
 * hold: `History.verify` says that it differs, or a reader refuses it by name.
 * It never says that the two agree, and never throws. The unaltered history of
 * each row agrees, so no row passes by comparing nothing.
 * `pnpm mutate packages/metakit/test/history-altered.mutations.ts`.
 */
import { BigDecimal, Duration, Effect, Option, Redacted, Result, Schema } from 'effect'
import { isDeepStrictEqual } from 'node:util'
import { describe, expect, it } from 'vitest'
import { Arr, Ord, Sets, Transition } from '@doeixd/metakit'
import * as Conformance from '@doeixd/metakit/conformance'
import * as History from '@doeixd/metakit/history'
import * as Machine from '@doeixd/metakit/machine'
import * as Operation from '@doeixd/metakit/operation'
import { liveDifference } from '../src/journalSame.js'
import { sameData } from '../src/sameData.js'

const LIMITS = { maxBytes: 100_000, maxDepth: 64 }
const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)

type Held = Schema.Codec<unknown, unknown>
/** A Schema and two values of it that are not one. */
type Kind = readonly [Held, one: unknown, two: unknown]
// cast: the kinds are of many types, and each is only stored and compared
const kind = <S extends Schema.Top>(schema: S, one: S['Type'], two: S['Type']): Kind => [
  schema as unknown as Held,
  one,
  two,
]

class Point extends Schema.Class<Point>('Point')({ x: Schema.Finite }) {}
const Row = Schema.Struct({ id: Schema.String, n: Schema.Finite })
const Rows = Arr.keyed(Row, row => row.id)
const Counts = Schema.ReadonlyMap(Schema.String, Schema.Finite)
const Maybe = Schema.Struct({ x: Schema.optional(Schema.Finite) })

const kinds: Readonly<Record<string, Kind>> = {
  'a number': kind(Schema.Finite, 1, 2),
  'the sign of zero': kind(Schema.Finite, 0, -0),
  'no number': kind(Schema.Number, NaN, Infinity),
  text: kind(Schema.String, 'a', 'b'),
  'a lone surrogate': kind(Schema.String, '\ud800', '\ud801'),
  'a bigint': kind(Schema.BigInt, 1n, 2n),
  null: kind(Schema.NullOr(Schema.Finite), null, 0),
  'a date': kind(Schema.Date, new Date(1), new Date(2)),
  'a URL': kind(Schema.URL, new URL('https://a.test/'), new URL('https://b.test/')),
  'a decimal': kind(
    Schema.BigDecimal,
    BigDecimal.fromStringUnsafe('1.5'),
    BigDecimal.fromStringUnsafe('1.6'),
  ),
  'an Option': kind(Schema.Option(Schema.Finite), Option.some(1), Option.some(2)),
  none: kind(Schema.Option(Schema.Finite), Option.none(), Option.some(0)),
  'a key holding undefined': kind(Maybe, { x: undefined }, {}),
  'a key of an open record': kind(Schema.Record(Schema.String, Schema.Finite), { a: 1 }, { b: 1 }),
  'a list': kind(Schema.Array(Schema.Finite), [1, 2], [1]),
  'a set': kind(Sets.of(Schema.Finite), new Set([1]), new Set([2])),
  'a map’s value': kind(Counts, new Map([['a', 1]]), new Map([['a', 2]])),
  'a map’s key': kind(Counts, new Map([['a', 1]]), new Map([['b', 1]])),
}

/** Each kind held in each of these. */
const holders: Readonly<Record<string, (each: Kind) => Kind>> = {
  alone: each => each,
  'in a record': ([schema, ...values]) => {
    const [one, two] = values.map(held => ({ held }))
    return kind(Schema.Struct({ held: schema }), one!, two!)
  },
  'in a list': ([schema, one, two]) => kind(Schema.Array(schema), [one, one], [one, two]),
  'in an Option': ([schema, one, two]) =>
    kind(Schema.Option(schema), Option.some(one), Option.some(two)),
  'under a map’s key': ([schema, one, two]) =>
    kind(Schema.ReadonlyMap(Schema.String, schema), new Map([['k', one]]), new Map([['k', two]])),
}

/** Kinds a history has no form for: refused by name when one is made. */
const unheld: Readonly<Record<string, Kind>> = {
  'a duration': kind(Schema.Duration, Duration.millis(1), Duration.millis(2)),
  bytes: kind(Schema.Uint8Array, new Uint8Array([1]), new Uint8Array([2])),
  'a class': kind(Point, new Point({ x: 1 }), new Point({ x: 2 })),
}

/** Holders a kind has no place in, for the reason named. */
const refusedIn = (name: string, holder: string): Option.Option<RegExp> =>
  holder === 'in an Option' && ['null', 'none', 'an Option'].includes(name)
    ? Option.some(/is an Option of a value that may be null|is a nested Option/)
    : Option.none()
const rowsIn = (holder: string) =>
  Object.entries(kinds).filter(([name]) => Option.isNone(refusedIn(name, holder)))

/** A log writes a bigint nowhere, so no step of its rows stores one. */
const stores = (name: string) => name !== 'a bigint'

/**
 * What a step reads has no sign of zero, well-formed text, and null for a key
 * left out or holding undefined, at any depth. A map keeps its stored values.
 */
const readAlike: Readonly<Record<string, ReadonlyArray<string>>> = {
  'the sign of zero': ['alone', 'in an Option', 'in a record', 'in a list'],
  'a key holding undefined': ['alone', 'in an Option', 'in a record', 'in a list'],
  'a lone surrogate': ['alone', 'in an Option', 'in a record', 'in a list'],
}

/** One step, which stores its input where `writes` says so, and emits it beside what the state held. */
const machineOf = (held: Held, writes = true) => {
  const State = Schema.Struct({ n: Schema.Finite, held })
  return Machine.make({
    state: State,
    transitions: {
      Put: Transition.make({
        state: State,
        input: Schema.Struct({ to: held }),
        apply: ({ state, input }) => [
          Transition.add(state.n, 1),
          ...(writes ? [Transition.set(state.held, input.to)] : []),
        ],
        emits: ({ state, input }) => [Transition.emit('Put', { to: input.to, was: state.held })],
      }),
    },
  })
}

const recorded = (machine: ReturnType<typeof machineOf>, start: unknown, to: unknown) =>
  Effect.gen(function* () {
    const empty = yield* Effect.fromResult(History.recording(machine, { n: 0, held: start }))
    const put = History.record(empty, { _tag: 'Put', input: { to } })
    return yield* History.finish((yield* Effect.fromResult(put)).recording)
  })

/** Where a history holds a value of its own: each is altered alone. */
const places: Readonly<Record<string, (wire: any) => { at: any; key: string | number }>> = {
  'the start': wire => ({ at: wire.start, key: 'held' }),
  'an input': wire => ({ at: wire.entries[0].command.input, key: 'to' }),
  'a write': wire => ({
    at: wire.entries[0].outcome.writes.find((write: any) => write.path[0] === 'held') ?? {},
    key: 'value',
  }),
  'an emitted record': wire => ({ at: wire.entries[0].outcome.emitted[0], key: 'to' }),
}

/** What `verify` answers for `text`, in one word; a refusal to read it by its own name. */
const answerTo = (machine: ReturnType<typeof machineOf>, text: string) =>
  History.decode(machine, text, LIMITS).pipe(
    Effect.flatMap(history => History.verify(machine, history, History.runner)),
    Effect.match({
      onFailure: error => `refused: ${error._tag}`,
      onSuccess: ({ run: said }) => said._tag,
    }),
  )

/** What the step is run on where the altered value is one it answers from, and not an answer. */
const reruns: Readonly<
  Record<string, (one: unknown, two: unknown) => [start: unknown, to: unknown]>
> = {
  'the start': one => [one, one],
  'an input': (_one, two) => [two, two],
}
const answerOf = (machine: ReturnType<typeof machineOf>, held: unknown, to: unknown) => {
  const stepped = Transition.step(machine.transitions.Put, { n: 0, held }, { to })
  return Result.getOrThrow(stepped)
}

describe('a history altered at one value', () => {
  for (const [holder, hold] of Object.entries(holders)) {
    const isProjected = (name: string) => readAlike[name]?.includes(holder) ?? false
    const asks = async (name: string, each: Kind) => {
      const [schema, one, two] = hold(each)
      const machine = machineOf(schema, stores(name))
      const textOf = (start: unknown, to: unknown) =>
        run(
          Effect.flatMap(recorded(machine, start, to), history => History.encode(machine, history)),
        )
      const [text, other] = [await textOf(two, one), await textOf(one, two)]
      expect(await run(answerTo(machine, text))).toBe('Agreed')
      expect(await run(answerTo(machine, other))).toBe('Agreed')
      const projected = isProjected(name)
      let alike = false
      for (const [place, find] of Object.entries(places)) {
        const [altered, from] = [JSON.parse(text), JSON.parse(other)]
        if (place === 'a write' && !stores(name)) continue
        const [to, source] = [find(altered), find(from)]
        const sameWire = isDeepStrictEqual(to.at[to.key], source.at[source.key])
        if (name === 'a lone surrogate') {
          // The two inputs remain distinct on the wire. Only the answers
          // record the projection made when the step read the input.
          expect(sameWire, place).toBe(projected && !(place in reruns))
        }
        if (sameWire) {
          // One stored form of two values is no place to tell them apart.
          expect(Object.keys(readAlike)).toContain(name)
          continue
        }
        to.at[to.key] = source.at[source.key]
        const answer = await run(answerTo(machine, JSON.stringify(altered)))
        const same =
          place in reruns &&
          isDeepStrictEqual(
            answerOf(machine, ...reruns[place]!(one, two)),
            answerOf(machine, two, one),
          )
        alike ||= same
        if (place === 'a write' && answer !== 'Differs') {
          expect([name, answer]).toEqual(['the sign of zero', 'refused: HistoryDecodeError'])
        } else {
          expect([place, answer]).toEqual([place, same ? 'Agreed' : 'Differs'])
        }
      }
      expect(alike).toBe(projected)
    }
    const rows = rowsIn(holder)
    it.each(rows.filter(([name]) => !isProjected(name)))(`says so of %s ${holder}`, asks)
    const alikeRows = rows.filter(([name]) => isProjected(name))
    if (alikeRows.length > 0)
      it.each(alikeRows)(
        `says so of %s ${holder}, but for what a step emits, since a record holds what a term reads`,
        asks,
      )
  }

  it.each(Object.entries(unheld))('is refused by name where it holds %s', async (_name, each) => {
    for (const hold of Object.values(holders)) {
      const [schema, one, two] = hold(each)
      const refused = await run(Effect.flip(recorded(machineOf(schema), one, two)))
      expect(refused._tag).toMatch(/^(HistorySchemaError|HistoryEncodeError)$/)
    }
  })

  it('is refused by name where a step stores a bigint', async () => {
    for (const hold of Object.values(holders)) {
      const [schema, one, two] = hold(kinds['a bigint']!)
      const refused = await run(Effect.flip(recorded(machineOf(schema), one, two)))
      expect(refused).toMatchObject({ _tag: 'UnrecordableError', reason: 'unencodable' })
    }
  })

  it('is refused by name where a kind has no place in a holder', async () => {
    let refusals = 0
    for (const [holder, hold] of Object.entries(holders)) {
      for (const [name, each] of Object.entries(kinds)) {
        const reason = refusedIn(name, holder)
        if (Option.isNone(reason)) continue
        refusals++
        const [schema, one, two] = hold(each)
        const refused = await run(
          Effect.flip(
            Effect.flatMap(Effect.try({ try: () => machineOf(schema), catch: String }), machine =>
              recorded(machine, one, two),
            ),
          ),
        )
        expect(String(refused)).toMatch(reason.value)
      }
    }
    expect(refusals).toBe(3)
  })
})

/** The library's runner, but for what it answers: `change` is given each answer. */
const answering = (change: (answer: any) => any): History.Runner => ({
  ...History.runner,
  prepare: (...given) =>
    Effect.map(History.runner.prepare(...given), prepared => ({
      ...prepared,
      step: (...sent) => Effect.map(prepared.step(...sent), change),
    })),
})

describe('a runner that answers another value', () => {
  const says = async (name: string, each: Kind, change: (answer: any) => any) => {
    const machine = machineOf(each[0], stores(name))
    const history = await run(recorded(machine, each[2], each[1]))
    const { run: said } = await run(History.verify(machine, history, answering(change)))
    return said
  }

  it('reports a known difference even when the admitted state is unreadable', async () => {
    const machine = machineOf(kind(Schema.Finite, 1, 2)[0])
    const start = { n: 0, held: 2 }
    const input = { to: 1 }
    const exact = await run(recorded(machine, start.held, input.to))
    const authored = History.author(machine, start)
      .send(
        machine.transitions.Put,
        input,
        History.Expect.admitted({ emitted: answerOf(machine, start.held, input.to).emitted }),
      )
      .done()
    const refused = History.author(machine, start)
      .send(machine.transitions.Put, input, History.Expect.refused('Input'))
      .done()
    const unread = answering(answer => ({ ...answer, next: null }))
    const other = answering(answer => ({ ...answer, next: null, emitted: [] }))
    for (const history of [exact, authored]) {
      expect(History.passed(await run(History.verify(machine, history, History.runner)))).toBe(true)
      expect((await run(History.verify(machine, history, unread))).run).toEqual({
        _tag: 'Incomparable',
        entry: 0,
        fields: [{ _tag: 'State', place: [] }],
      })
      expect((await run(History.verify(machine, history, other))).run).toEqual({
        _tag: 'Differs',
        entry: 0,
        fields: [{ _tag: 'Emitted', index: 0 }],
      })
    }
    expect((await run(History.verify(machine, refused, unread))).run).toEqual({
      _tag: 'Differs',
      entry: 0,
      fields: [{ _tag: 'OutcomeKind', expected: 'Refused', actual: 'Admitted' }],
    })
  })

  for (const [holder, hold] of Object.entries(holders)) {
    it.each(rowsIn(holder))(`differs from the history in %s ${holder}`, async (name, each) => {
      const same = (answer: unknown) => answer
      const emits = (answer: any) => ({
        ...answer,
        emitted: [{ ...answer.emitted[0], to: row[2] }],
      })
      const reaches = (answer: any) => ({
        ...answer,
        // Where the step stores nothing, the state holds the other value already.
        next: { ...answer.next, held: row[stores(name) ? 2 : 1] },
      })
      const row = hold(each)
      expect(await says(name, row, same)).toHaveProperty('_tag', 'Agreed')
      expect(await says(name, row, emits)).toMatchObject({
        _tag: 'Differs',
        fields: [{ _tag: 'Emitted', index: 0 }],
      })
      expect(await says(name, row, reaches)).toMatchObject({
        _tag: 'Differs',
        fields: [{ _tag: 'State', place: ['held'] }],
      })
    })
  }

  it('differs in a secret, which the answer does not show', async () => {
    const State = Schema.Struct({
      n: Schema.Finite,
      held: Schema.Option(Schema.Redacted(Schema.String)),
      by: Schema.ReadonlyMap(Schema.String, Schema.Option(Schema.Redacted(Schema.String))),
    })
    const Go = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.add(state.n, 1)],
    })
    const machine = Machine.make({ state: State, transitions: { Go } })
    const secret = (text: string) => Option.some(Redacted.make(text))
    const start = { n: 0, held: secret('FIRST'), by: new Map([['k', secret('FIRST')]]) }
    const empty = Result.getOrThrow(History.recording(machine, start))
    const history = await run(
      History.finish(Result.getOrThrow(History.record(empty, { _tag: 'Go', input: {} })).recording),
    )
    const verdict = async (next: object) =>
      (
        await run(
          History.verify(
            machine,
            history,
            answering(answer => ({ ...answer, next: { ...answer.next, ...next } })),
          ),
        )
      ).run
    // A secret built anew is the one it was built from.
    expect(await verdict({ held: secret('FIRST') })).toHaveProperty('_tag', 'Agreed')
    for (const next of [{ held: secret('SECOND') }, { by: new Map([['k', secret('SECOND')]]) }]) {
      const said = await verdict(next)
      expect(said).toMatchObject({ _tag: 'Differs', fields: [{ place: Object.keys(next) }] })
      const whole = {
        identity: { _tag: 'Pinned' as const },
        run: said,
        verified: Result.fail({ _tag: 'NotPassed' as const }),
      }
      for (const shown of [JSON.stringify(said), History.pretty(whole)]) {
        expect(shown).toContain(Object.keys(next)[0])
        expect(shown).not.toMatch(/FIRST|SECOND|sha256/)
      }
    }
  })
})

describe('an answer that cannot be looked into', () => {
  class Kept {}
  /** What an operation of the caller's own may answer, each built afresh. */
  const answers: Readonly<Record<string, () => unknown>> = {
    bytes: () => new Uint8Array([1]),
    'an array buffer': () => new ArrayBuffer(1),
    'a pattern': () => /a/,
    'a function': () => () => 1,
    'an object of its own class': () => new Kept(),
    'a getter': () => Object.defineProperty({}, 'x', { get: () => 1, enumerable: true }),
    'a cycle': () => {
      const loop: Record<string, unknown> = {}
      loop.a = loop
      loop.b = loop
      return loop
    },
  }
  const State = Schema.Struct({ n: Schema.Finite })
  const make = Operation.define({
    id: 'app/make',
    version: 1,
    args: [Schema.Finite],
    returns: Schema.Unknown,
  })
  const Go = Transition.make({
    state: State,
    input: Schema.Struct({}),
    // Of its mutants, one that asks for more than 0 answers this history as the step does.
    when: ({ state }) => Ord.gte(state.n, 0),
    apply: ({ state }) => [Transition.add(state.n, 1)],
    emits: ({ state }) => [
      Transition.emit('First', { v: make(state.n) }),
      Transition.emit('Second', { n: state.n }),
    ],
  })
  const machine = Machine.make({ state: State, transitions: { Go } })
  const historyOf = (answer: () => unknown) => {
    const foreign = Operation.implementations('app', Operation.implement(make, answer))
    const layer = History.foreignLayer(foreign)
    const empty = Result.getOrThrow(History.recording(machine, { n: 5 }))
    const put = Result.getOrThrow(History.record(empty, { _tag: 'Go', input: {} }, { foreign }))
    return { layer, made: History.finish(put.recording) }
  }

  /** Those an operation may answer with, and a history then cannot compare. */
  const landing = [
    'bytes, in a record',
    'an array buffer, in a record',
    'a pattern, in a record',
    'a function, in a record',
    'an object of its own class, in a record',
  ]
  const nested = Object.entries(answers).map(
    ([name, answer]) => [`${name}, in a record`, () => ({ held: answer() })] as const,
  )
  it.each([...Object.entries(answers), ...nested])(
    'is said to be so of %s',
    async (name, answer) => {
      const { layer, made } = historyOf(answer)
      const history = await run(made)
      const honest = await run(
        Effect.provide(History.verify(machine, history, History.runner), layer),
      )
      if (!landing.includes(name)) {
        // An evaluator takes no such answer of an operation, so the step is refused.
        expect(honest.run).toMatchObject({
          _tag: 'Agreed',
          reached: { admitted: 0, refused: { Evaluation: 1 } },
        })
        return
      }
      expect(honest.run).toEqual({
        _tag: 'Incomparable',
        entry: 0,
        fields: [{ _tag: 'Emitted', index: 0 }],
      })
      expect(History.passed(honest)).toBe(false)
      expect(honest.verified).toEqual(Result.fail({ _tag: 'NotPassed' }))
      expect(History.pretty(honest)).toContain('record (1) cannot be compared')
      // A difference in the same step is said before it.
      const other = answering(given => ({
        ...given,
        emitted: [given.emitted[0], { _tag: 'Second', n: 9 }],
      }))
      const differs = await run(Effect.provide(History.verify(machine, history, other), layer))
      expect(differs.run).toEqual({
        _tag: 'Differs',
        entry: 0,
        fields: [{ _tag: 'Emitted', index: 1 }],
      })
    },
  )

  it('leaves a mutant neither killed nor survived', async () => {
    const { layer, made } = historyOf(() => ({ held: /a/ }))
    const report = await run(
      Effect.provide(
        Conformance.checkMachineMutants(machine, {
          histories: [{ label: 'loop', history: await run(made) }],
        }),
        layer,
      ),
    )
    const stopped = report.entries.filter(({ status }) => status._tag === 'Incomparable')
    expect(stopped.length).toBeGreaterThan(0)
    expect(report.summary.incomparable).toBe(stopped.length)
    expect(report.summary.survived).toBe(0)
    expect(report.format()).toContain('INCOMPARABLE (history #0 "loop" @ 0)')
    expect(report.baseline.warnings.join()).toContain('cannot be compared on original')
  })
})

describe('sameData', () => {
  it('says that two values are the same only where no difference is found', () => {
    const values = Object.values(holders).flatMap(hold =>
      Object.values({ ...kinds, ...unheld }).flatMap(each => hold(each).slice(1)),
    )
    let same = 0
    for (const a of values) {
      for (const b of values) {
        if (!sameData(a, b)) continue
        same++
        expect(liveDifference(a, b, { secrets: { withheld: () => {} }, unread: 'passed' })).toEqual(
          Option.none(),
        )
      }
    }
    expect(same).toBeGreaterThan(values.length)
  })
})
