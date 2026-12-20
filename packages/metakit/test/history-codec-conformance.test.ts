/**
 * Row 292 D (W12 item 73 (c)), plan rule 24: the history codec (`History.encode`,
 * `History.decode`, `History.schema`) answers what a history held, and is held
 * two ways over histories recorded on generated machines
 * (`support/generateTransitions.ts`, states and inputs from `valuesForSchema`):
 *
 * - `decode(encode(h))` replays to the same outcomes as `h`: `History.verify`
 *   re-runs every entry of the decoded history on the reference and agrees
 *   with each outcome it holds, and the decoded history has `h`'s start and
 *   entries and encodes to the same text;
 * - a history whose start its state Schema refuses is refused at encode, by
 *   name, as `History.schema` refuses it.
 *
 * Each shape the machines drew is counted, and one drawn zero times fails.
 * `pnpm mutate packages/metakit/test/history-codec-conformance.mutations.ts`.
 */
import { Cause, Effect, Exit, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Num, Transition } from '@doeixd/metakit'
import * as History from '@doeixd/metakit/history'
import * as Machine from '@doeixd/metakit/machine'
import { valuesForSchema } from '../src/conformanceValues.js'
import { generateMachines, randomOf, sameValue } from './support/generateTransitions.js'
import { show } from './support/holdLaw.js'
import { shapeCounts, shapes, type Shape } from './support/shapes.js'

const seed = 20261322
const machines = 400
const sends = 6
const escapeHistories = 40

const BUDGET: History.VerifyBudget = { steps: 1_000, evaluations: 10_000 }
const DECODE: History.DecodeOptions = { maxBytes: 1_000_000, maxDepth: 64 }

/**
 * The shapes the generated machines draw. `nullOntoHeldKey` and `structCopy`
 * are left out: the machines' arms write at depth 0 or 1, where neither is
 * drawn, and the codec reads a write's value, never how the term made it.
 */
const machineShapes: ReadonlyArray<Shape> = [
  shapes.delimiterKey,
  shapes.controlText,
  shapes.pastSafeRange,
  shapes.untakenBranch,
  shapes.schemaRule,
]

/** Inputs a `Number` admits that JSON cannot spell, and a fraction an `Int` refuses. */
const awkward = [0.5, Number.NaN, Infinity, -Infinity, -0]

/**
 * Whether a recorded value holds a `metakit/` envelope: a recording holds a
 * non-finite number as one (`metakit/NonFinite`), and the wire escapes every
 * such envelope again (`metakit/Escape`, `historyEscape.ts`) for decoding to undo.
 */
const escaped = (value: unknown): boolean =>
  typeof value === 'object' &&
  value !== null &&
  ((typeof Reflect.get(value, '_id') === 'string' &&
    String(Reflect.get(value, '_id')).startsWith('metakit/')) ||
    Object.values(value).some(escaped))

/** Values a field of the generated states holds that some of its Schemas refuse. */
const refusing = { n0: [Number.NaN, 0.5, 11, -1, 1e200], t: ['', 'a\u0000b', 'abcd'] } as const

/** What the round trips found: counts, and each way a decoded history differed. */
const tally = () => ({
  answered: 0,
  declined: 0,
  entries: 0,
  refusedEntries: 0,
  /** Histories whose writes hold a number the wire escapes. */
  escapedWrites: 0,
  wrong: new Array<string>(),
})

/**
 * Records `messages` on `machine` from `start`, encodes the history, decodes
 * it, and holds the decoded one to the recorded one: `History.verify` agrees
 * with each outcome it can compare, and the start, the outcomes and the
 * encoding (as JSON) are the recorded ones. Whether it answered.
 */
const roundTrip = async <M extends History.AnyMachine>(
  found: ReturnType<typeof tally>,
  machine: M,
  start: History.StateOf<M>,
  messages: ReadonlyArray<unknown>,
  where: string,
): Promise<boolean> => {
  const opened = History.recording(machine, start)
  if (Result.isFailure(opened)) {
    found.wrong.push(`${where}: recording refused ${show(opened.failure)}`)
    return false
  }
  let recording = opened.success
  let refused = 0
  for (const message of messages) {
    const stepped = History.record(recording, message)
    if (Result.isFailure(stepped)) {
      found.wrong.push(`${where}: record refused ${show(stepped.failure)}`)
      return false
    }
    recording = stepped.success.recording
    if (Result.isFailure(stepped.success.result)) refused++
  }
  const finished = await Effect.runPromise(Effect.result(History.finish(recording)))
  // A Schema check with no representation identity is no hashable history: a decline by name.
  if (Result.isFailure(finished)) {
    expect(finished.failure).toMatchObject({ _tag: 'HistoryEncodeError', phase: 'hash' })
    found.declined++
    return false
  }
  const recorded = finished.success
  const json = await Effect.runPromise(History.encode(machine, recorded))
  const decoded = await Effect.runPromise(History.decode(machine, json, DECODE))
  const verified = await Effect.runPromise(
    History.verify(machine, decoded, History.runner, { budget: BUDGET }),
  )
  // A recorded history has no hash of its own (`History.hash` refuses one): it is its
  // encoding, read as JSON, whose key order says nothing.
  const again = await Effect.runPromise(History.encode(machine, decoded))
  found.answered++
  found.entries += decoded.entries.length
  found.refusedEntries += refused
  // A write's value goes through the escape (`decodeWriteWire`); an emitted record through its Schema.
  const written = recorded.entries.map(({ outcome }) =>
    outcome._tag === 'Admitted'
      ? outcome.writes.map(write => ('value' in write ? write.value : null))
      : [],
  )
  if (escaped(written)) found.escapedWrites++
  // An entry refused at its input (`Rejected`) has no outcome to compare: verify skips it.
  const agreed =
    verified.run._tag === 'Agreed' ||
    (verified.run._tag === 'Partial' &&
      verified.run.skipped.redacted === 0 &&
      verified.run.skipped.tainted === 0 &&
      verified.run.compared + verified.run.skipped.rejected === decoded.entries.length)
  if (!agreed) found.wrong.push(`${where}: verify ${show(verified.run)}`)
  if (!sameValue(JSON.parse(again), JSON.parse(json)))
    found.wrong.push(`${where}: encoded ${json} became ${again}`)
  if (!sameValue(decoded.start, recorded.start))
    found.wrong.push(`${where}: start ${show(recorded.start)} became ${show(decoded.start)}`)
  // Verify and the encoding both read values through the wire; the outcomes themselves must match.
  const sent = recorded.entries.map(entry => entry.outcome)
  const back = decoded._tag === 'Recorded' ? decoded.entries.map(entry => entry.outcome) : []
  if (decoded._tag !== 'Recorded' || !sameValue(back, sent))
    found.wrong.push(`${where}: ${decoded._tag} outcomes ${show(sent)} became ${show(back)}`)
  return true
}

/**
 * A machine whose writes carry what a `Number` admits and JSON cannot spell
 * (NaN, the infinities, -0), which the generated machines' hashable Schemas
 * rarely write: the codec escapes each on the wire (`historyEscape.ts`).
 */
const Reading = Schema.Struct({ n: Schema.Number, m: Schema.NullOr(Schema.Number) })
const Escapes = Machine.make({
  state: Reading,
  transitions: {
    Set: Transition.make({
      state: Reading,
      input: Schema.Struct({ i: Schema.Number }),
      apply: ({ state, input }) => [
        Transition.set(state.n, input.i),
        Transition.set(state.m, state.n),
      ],
    }),
    Negate: Transition.make({
      state: Reading,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.n, Num.neg(state.n))],
    }),
  },
})

describe('the history codec gives back what it was given', () => {
  it(`decode(encode(h)) replays to h's outcomes (seed ${seed}, ${machines} machines, ${sends} sends each)`, async () => {
    const drawn = shapeCounts(machineShapes)
    const { pick, random } = randomOf(seed)
    const found = tally()
    for (const m of generateMachines(seed, machines, undefined, { emits: true })) {
      const start = m.states[0]
      if (start === undefined) continue
      const messages = Array.from({ length: sends }, () => {
        const arm = pick(m.arms)
        // Now and then a fraction an `Int` refuses, or a number JSON cannot spell.
        return { _tag: arm.tag, input: random() < 0.8 ? pick(arm.inputs) : { i: pick(awkward) } }
      })
      if (await roundTrip(found, m.machine, start, messages, `#${m.index}\n${m.label}`))
        drawn.drew(...m.shapes)
    }
    const numbers = valuesForSchema(Schema.Number, { seed, count: 40 }).values
    for (let at = 0; at < escapeHistories; at++) {
      const messages = Array.from({ length: sends }, () =>
        random() < 0.3
          ? { _tag: 'Negate', input: {} }
          : { _tag: 'Set', input: { i: random() < 0.5 ? pick(awkward) : pick(numbers) } },
      )
      await roundTrip(found, Escapes, { n: 0, m: null }, messages, `Escapes #${at}`)
    }
    const { wrong, ...counts } = found
    if (process.env['MEASURE_SHAPES'])
      console.log('HISTORY', JSON.stringify(counts), drawn.report())
    expect(wrong.slice(0, 3), `${wrong.length} wrong`).toEqual([])
    // Most generated state Schemas carry a filter with no identity, which no history hashes.
    expect(counts.answered).toBeGreaterThan(60 + escapeHistories)
    expect(counts.entries).toBe(counts.answered * sends)
    expect(counts.refusedEntries).toBeGreaterThan(0)
    expect(counts.refusedEntries).toBeLessThan(counts.entries)
    expect(counts.escapedWrites).toBeGreaterThan(escapeHistories / 2)
    expect(drawn.missing(), show(drawn.report())).toEqual([])
  }, 300_000)

  it(`refuses at encode, by name, a start its state Schema refuses (seed ${seed}, ${machines} machines)`, async () => {
    const answers = { refused: 0, died: 0, schemaDied: 0 }
    const wrong: Array<string> = []
    for (const m of generateMachines(seed, machines)) {
      const start = m.states[0]
      if (start === undefined) continue
      const admits = Schema.is(m.stateSchema)
      const broken = [
        ...refusing.n0.map(n0 => ({ ...start, n0 })),
        ...refusing.t.map(t => ({ ...start, t })),
      ].find(state => !admits(state))
      if (broken === undefined) continue
      const where = `#${m.index} from ${show(broken)}`
      const authored = History.author(m.machine, broken).done()
      // `History.schema` is the codec's Schema: it refuses the history with an issue, or (#905) dies.
      const bySchema = Schema.encodeUnknownExit(History.schema(m.machine))(authored)
      if (Exit.isSuccess(bySchema)) wrong.push(`${where}: History.schema encoded it`)
      else if (Cause.hasDies(bySchema.cause)) answers.schemaDied++
      const exit = await Effect.runPromiseExit(History.encode(m.machine, authored))
      if (Exit.isSuccess(exit)) wrong.push(`${where}: History.encode encoded it`)
      else if (Option.isSome(Cause.findErrorOption(exit.cause))) answers.refused++
      else answers.died++
    }
    if (process.env['MEASURE_SHAPES']) console.log('REFUSED STARTS', JSON.stringify(answers))
    expect(wrong.slice(0, 3), `${wrong.length} wrong`).toEqual([])
    // #905: the encoder and `History.schema` die where they should refuse by name. Each count
    // is every case drawn; the fix turns them into refusals, and this into `refused`.
    expect(
      answers.died,
      '#905 no longer reproduces: assert every broken start is refused by name',
    ).toBeGreaterThan(0)
    expect(answers.schemaDied, '#905: History.schema').toBeGreaterThan(0)
    expect(answers.refused + answers.died).toBeGreaterThan(machines / 4)
  }, 300_000)
})
