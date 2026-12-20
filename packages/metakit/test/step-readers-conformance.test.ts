/**
 * Row 292 D (W12 item 73 (c)), plan rule 24: two readers that answer what a
 * step leaves are held to the reference. The compiled step (`Compile.transition`,
 * printed by `Compile.source` and imported as a page imports it, and
 * `Compile.machine`) is held to `Transition.step` and `Machine.dispatch`;
 * the loaded bundle (`Artifact.encodeLoadable` as a build writes it, and
 * `Artifact.decodeLoadable` as a page receives it, each loaded by
 * `Interpreter.load`) is held to `Transition.step`.
 *
 * They are asked of generated transitions and machines over generated state
 * Schemas (`support/generateTransitions.ts`), of transitions a bundle's slots
 * hold (`support/generateLoadable.ts`, every absence form of a place written a
 * null), and of the boundary shapes' steps (`support/proverBoundaryCases.ts`),
 * from states and inputs drawn by `valuesForSchema`, some the Schemas refuse.
 *
 * An answer is the state left and the records emitted, or the refusal's kind
 * and place. A reader that cannot lower or encode a definition declines it by
 * name (rule 33): counted, never a disagreement. A disagreement must be a
 * known one, keyed by the issue of its class, whose cases list exactly what
 * it covers; each known case must still be found, so the fix shows here. Each
 * shape a reader answered on is counted, and one drawn zero times fails.
 * `pnpm mutate packages/metakit/test/step-readers-conformance.mutations.ts`.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Effect, Option, Result, Schema } from 'effect'
import { afterAll, describe, expect, it } from 'vitest'
import { Transition } from '@doeixd/metakit'
import type { NoSupplied } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import { coreOps } from '@doeixd/metakit/build'
import * as Compile from '@doeixd/metakit/compile'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'
import { LowerUnsupportedError } from '@doeixd/metakit/pass'
import {
  constantWriteOf,
  generateMachines,
  generateTransitions,
  sameValue,
} from './support/generateTransitions.js'
import { generateLoadable } from './support/generateLoadable.js'
import { show } from './support/holdLaw.js'
import { boundaryCases, stepsOf, type BoundaryCase } from './support/proverBoundaryCases.js'
import {
  boundary,
  doesNotApply,
  shapeCounts,
  shapes,
  type BoundaryAnswers,
  type Shape,
} from './support/shapes.js'

const seed = 20261320
const transitions = 400
const constantTransitions = 200
const loadables = 300
const machines = 80
const boundaryDraws = 110

const profile = Language.safeIntK3
const operators = Object.values(coreOps)
const NoSuppliedSchema = Schema.Struct({})

/** What a step reader answered: the state left and the records emitted, a refusal, or a decline by name. */
type Answer =
  | { readonly kind: 'value'; readonly state: unknown; readonly emitted: unknown }
  | { readonly kind: 'refused'; readonly why: string }
  | { readonly kind: 'declined'; readonly why: string }

interface Why {
  readonly _tag: string
  readonly at?: unknown
  readonly refusal?: { readonly reason: string }
  readonly answer?: unknown
}

interface SegmentLike {
  readonly _tag: string
  readonly name?: unknown
  readonly index?: unknown
  readonly key?: unknown
}

/** A place as both readers give it, a step into a stored value at a time, whatever their key order. */
const placeOf = (at: unknown): unknown =>
  Array.isArray(at)
    ? at.map((segment: SegmentLike) => [
        segment._tag,
        String(segment.name ?? segment.index ?? show(segment.key)),
      ])
    : null

/** A refusal as both step readers name it: its kind, its place, a refused term's reason, a guard's answer. */
const whyOf = (why: Why): string =>
  JSON.stringify([why._tag, placeOf(why.at), why.refusal?.reason ?? null, why.answer ?? null])

const fromResult = (
  stepped: Result.Result<
    { readonly state: unknown; readonly emitted: unknown },
    { readonly why: Why }
  >,
): Answer =>
  Result.match(stepped, {
    onSuccess: ({ state, emitted }) => ({ kind: 'value', state, emitted }),
    onFailure: ({ why }) => ({ kind: 'refused', why: whyOf(why) }),
  })

const fromCompiled = (outcome: Compile.Outcome<unknown, unknown>): Answer =>
  outcome.ok
    ? { kind: 'value', state: outcome.state, emitted: outcome.emitted }
    : { kind: 'refused', why: whyOf(outcome.why) }

/**
 * A printed step's answer. A page holds plain data (`Compile.Held`): its step
 * refuses an object it cannot copy as plain data (an Effect `Option`, a `Map`,
 * a class instance) by name at its `State` stage, which is its decline (rule
 * 33), not an answer about the step.
 */
const fromPrinted = (outcome: Compile.Outcome<unknown, unknown>): Answer =>
  !outcome.ok &&
  outcome.why._tag === 'Unreadable' &&
  outcome.why.stage === 'State' &&
  outcome.why.kind === 'an object of a kind no copy rebuilds'
    ? { kind: 'declined', why: outcome.why.kind }
    : fromCompiled(outcome)

/** A refusal MetaKit names by throwing: a lowering it has no code for, or an error it prefixes. */
const named = (error: unknown): Option.Option<string> => {
  const message = error instanceof Error ? error.message : String(error)
  return error instanceof LowerUnsupportedError || message.startsWith('[metakit')
    ? Option.some(message)
    : Option.none()
}

/** `make`'s value, or the name of the refusal it threw; anything else it throws is rethrown. */
const attempt = <A>(make: () => A): Result.Result<A, string> => {
  try {
    return Result.succeed(make())
  } catch (error) {
    return Option.match(named(error), {
      onNone: () => {
        throw error
      },
      onSome: Result.fail,
    })
  }
}

/** A reader's answer, a decline where it threw a named refusal, or a crash, which agrees with nothing. */
const answered = (thunk: () => Answer): Answer => {
  try {
    return thunk()
  } catch (error) {
    return Option.match(named(error), {
      onNone: () => ({ kind: 'refused', why: `crashed: ${String(error)}` }),
      onSome: why => ({ kind: 'declined', why }),
    })
  }
}

const agrees = (want: Answer, got: Answer): boolean => {
  if (got.kind === 'declined') return true
  if (want.kind === 'value' && got.kind === 'value')
    return sameValue(want.state, got.state) && sameValue(want.emitted, got.emitted)
  return want.kind === 'refused' && got.kind === 'refused' && want.why === got.why
}

/** The readers held here. */
const readers = [
  'Compile.transition',
  'Compile.machine',
  'loaded, written',
  'loaded, received',
] as const
type Reader = (typeof readers)[number]

/** One disagreement, as a line that replays. */
interface Found {
  readonly reader: Reader
  readonly where: string
  readonly state: unknown
  readonly input: unknown
  /** Whether the state Schema admits the state the step started from. */
  readonly admitted: boolean
  readonly want: Answer
  readonly got: Answer
}

/** A case of a known disagreement, told apart by where it started and what each side answered. */
interface KnownCase {
  readonly name: string
  readonly is: (found: Found) => boolean
}

/** A disagreement the code still gives, keyed by the issue of its class. */
interface Known {
  readonly issue: number
  readonly readers: ReadonlyArray<Reader>
  readonly cases: ReadonlyArray<KnownCase>
}

const refusedAs =
  (tag: string) =>
  (answer: Answer): boolean =>
    answer.kind === 'refused' && answer.why.startsWith(`["${tag}"`)

/** `#850`: a start holding a Some whose value is a getter. */
const getterStart: KnownCase = {
  name: 'a start holding a Some whose value is a getter: Invalid against Unreadable',
  is: ({ want, got }) => refusedAs('Invalid')(want) && refusedAs('Unreadable')(got),
}

const known: ReadonlyArray<Known> = [
  {
    // Class: recognising an Effect Option is answered several ways (rule 32): the
    // reference refuses a Some whose value is a getter as Invalid (a selection),
    // the compiled step's State stage as Unreadable.
    issue: 850,
    readers: ['Compile.transition'],
    cases: [getterStart],
  },
]

const knownCase = (found: Found): Option.Option<KnownCase> =>
  Option.fromUndefinedOr(
    known
      .filter(k => k.readers.includes(found.reader))
      .flatMap(k => k.cases)
      .find(c => c.is(found)),
  )

/** Collects every reader's answer against the reference, and how often each answered or declined. */
const sweep = () => {
  const found: Array<Found> = []
  const answers = new Map<Reader, number>()
  const declines = new Map<Reader, number>()
  const bump = (counts: Map<Reader, number>, reader: Reader) =>
    counts.set(reader, (counts.get(reader) ?? 0) + 1)
  return {
    found,
    answers,
    declines,
    /** Whether `reader` answered (agreeing or not); a disagreement is kept. */
    compare: (each: Found): boolean => {
      if (each.got.kind === 'declined') {
        bump(declines, each.reader)
        return false
      }
      bump(answers, each.reader)
      if (!agrees(each.want, each.got)) found.push(each)
      return true
    },
    /** A reader that declined a whole definition, by name. */
    declined: (reader: Reader) => bump(declines, reader),
  }
}

const line = ({ reader, where, state, input, want, got }: Found): string =>
  `${reader} | ${where} | from ${show({ state, input })} | want ${show(want)} | got ${show(got)}`

/** What each reader answered and declined, and the disagreements by kind, for the inventory. */
const measure = (result: ReturnType<typeof sweep>): void => {
  if (!process.env['MEASURE_SHAPES']) return
  const kinds = new Map<string, number>()
  const examples = new Map<string, Found>()
  for (const each of result.found) {
    const side = (a: Answer) => (a.kind === 'refused' ? a.why : a.kind)
    const key = `${each.reader} | ${Option.match(knownCase(each), { onNone: () => 'UNKNOWN', onSome: c => c.name })} | want ${side(each.want)} | got ${side(each.got)}`
    kinds.set(key, (kinds.get(key) ?? 0) + 1)
    if (!examples.has(key)) examples.set(key, each)
  }
  for (const [key, each] of examples)
    if (key.includes('UNKNOWN')) console.log('EXAMPLE', line(each))
  console.log('ANSWERS', JSON.stringify(Object.fromEntries(result.answers)))
  console.log('DECLINES', JSON.stringify(Object.fromEntries(result.declines)))
  console.log('KINDS\n' + [...kinds].map(([k, n]) => `${n} × ${k}`).join('\n'))
}

/**
 * Every disagreement is a known case, each reader asked answered, and each
 * known case this sweep draws (`expected`, by the issue keying it) is still found.
 */
const expectAgreement = (
  result: ReturnType<typeof sweep>,
  asked: ReadonlyArray<Reader>,
  expected: ReadonlyArray<KnownCase>,
) => {
  measure(result)
  const unknown = result.found.filter(each => Option.isNone(knownCase(each)))
  expect(unknown.slice(0, 3).map(line), `${unknown.length} disagreements`).toEqual([])
  for (const c of expected) {
    const issue = known.find(k => k.cases.includes(c))?.issue
    expect(
      result.found.some(each => Option.contains(knownCase(each), c)),
      `#${issue} "${c.name}" no longer reproduces: the fix landed, so drop the case`,
    ).toBe(true)
  }
  for (const reader of asked) expect(result.answers.get(reader) ?? 0, reader).toBeGreaterThan(0)
}

/** A step a reader runs, or the name of why it declined the definition. */
type StepOf<S, I> = Result.Result<(state: S, input: I) => Answer, string>

const folder = join(import.meta.dirname, `.step-readers-${process.pid}`)
mkdirSync(folder, { recursive: true })
afterAll(() => rmSync(folder, { recursive: true, force: true }))
let printedCount = 0

/** A printed step as a page imports it: a function of plain data. */
type PrintedStep = (state: unknown, input: unknown) => Compile.Outcome<unknown, unknown>

/** `Compile.source` of `compiled`, written to a file and imported as a page imports it. */
const printed = async (compiled: Parameters<typeof Compile.source>[0]): Promise<PrintedStep> => {
  const file = join(folder, `step${printedCount++}.mjs`)
  writeFileSync(file, Compile.source(compiled))
  const module: { readonly default: PrintedStep } = await import(pathToFileURL(file).href)
  return module.default
}

/** A Schema whose values are of type `S`, as `Transition.make` and `decodeLoadable` both take it. */
type SchemaOf<S> = Schema.Top & { readonly Type: S }

/**
 * `transition` as each reader runs it: lowered and printed as a page imports
 * it, loaded as a build writes it, and loaded as a page receives it.
 */
const stepsFor = async <S, I>(
  transition: Transition.Transition<S, I, never, NoSupplied>,
  env: { readonly state: SchemaOf<S>; readonly input: SchemaOf<I> },
): Promise<ReadonlyArray<readonly [Reader, StepOf<S, I>]>> => {
  const lowered = attempt(() => Compile.transition(transition))
  const compiled: StepOf<S, I> = Result.isFailure(lowered)
    ? Result.fail(lowered.failure)
    : Result.succeed(
        (
          step => (state: S, input: I) =>
            fromPrinted(step(state, input))
        )(await printed(lowered.success)),
      )
  const written = await Effect.runPromise(
    Effect.result(Artifact.encodeLoadable(transition, { profile })),
  )
  if (Result.isFailure(written)) {
    const why = Result.fail(written.failure._tag)
    return [
      ['Compile.transition', compiled],
      ['loaded, written', why],
      ['loaded, received', why],
    ]
  }
  // As a build writes it into a module and a page reads it back.
  const page = structuredClone(written.success)
  // As a page receives the bundle from elsewhere, as JSON.
  const received = await Effect.runPromise(
    Artifact.decodeLoadable(JSON.parse(JSON.stringify(page.bundle)), {
      env: { state: env.state, input: env.input, supplied: NoSuppliedSchema },
      profile,
    }),
  )
  const loaded = (definition: Interpreter.Loadable<S, I, unknown, NoSupplied>): StepOf<S, I> => {
    const made = Result.getOrThrow(Interpreter.load(definition, operators))
    return Result.succeed((state, input) => fromResult(Transition.step(made, state, input)))
  }
  return [
    ['Compile.transition', compiled],
    ['loaded, written', loaded(page)],
    ['loaded, received', loaded(received)],
  ]
}

/** Asks each reader of `transition` from each run, against `Transition.step`; true for each reader that answered once. */
const askTransition = async <S, I>(
  result: ReturnType<typeof sweep>,
  g: {
    readonly transition: Transition.Transition<S, I, never, NoSupplied>
    readonly stateSchema: Schema.Codec<S>
    readonly inputSchema: Schema.Codec<I>
    readonly label: string
    readonly runs: ReadonlyArray<readonly [S, I]>
  },
): Promise<ReadonlyArray<Reader>> => {
  const admits = Schema.is(g.stateSchema)
  const answering: Array<Reader> = []
  for (const [reader, step] of await stepsFor(g.transition, {
    state: g.stateSchema,
    input: g.inputSchema,
  })) {
    if (Result.isFailure(step)) {
      result.declined(reader)
      continue
    }
    let any = false
    for (const [state, input] of g.runs) {
      const asked = result.compare({
        reader,
        where: g.label,
        state,
        input,
        admitted: admits(state),
        want: fromResult(Transition.step(g.transition, state, input)),
        got: answered(() => step.success(state, input)),
      })
      any = asked || any
    }
    if (any) answering.push(reader)
  }
  return answering
}

const transitionShapes: ReadonlyArray<Shape> = [
  shapes.delimiterKey,
  shapes.controlText,
  shapes.pastSafeRange,
  shapes.untakenBranch,
  shapes.schemaRule,
  shapes.nullOntoHeldKey,
  shapes.structCopy,
]

/**
 * The shapes the bundle profile's transitions draw. `pastSafeRange` and
 * `structCopy` are left out: a bundle refuses a literal past the safe range
 * and a record read whole, so a transition holding either is declined.
 */
const loadableShapes: ReadonlyArray<Shape> = [
  shapes.delimiterKey,
  shapes.controlText,
  shapes.untakenBranch,
  shapes.schemaRule,
  shapes.nullOntoHeldKey,
]

/**
 * The shapes the generated machines draw. Their arms write at depth 0 or 1,
 * where `nullOntoHeldKey` is not drawn, and the lowering declines a whole
 * record copied (`structCopy`) as a check with no plain form; the transitions
 * above draw both, and `Compile.machine` lowers each arm as they are lowered.
 */
const machineShapes: ReadonlyArray<Shape> = [
  shapes.delimiterKey,
  shapes.controlText,
  shapes.pastSafeRange,
  shapes.untakenBranch,
  shapes.schemaRule,
]

/**
 * The boundary shapes the compiled step meets. The loaded readers are asked
 * the same steps, but a bundle's slots hold no `Schema.Any`, `Unknown`,
 * Option, set or keyed list, so the profile declines nearly every family;
 * their shapes are drawn by `generateLoadable`.
 */
const compiledBoundary: BoundaryAnswers = {
  undeclaredShape: shapes.undeclaredShape,
  extraKeys: shapes.extraKeys,
  absentAncestor: doesNotApply(
    "every state of the family holds an Effect Option (`co`), which a page's plain-data step declines by name; the null and absent ancestors are drawn by `generateLoadable`'s `o`",
  ),
  partialKeyedUnderOption: doesNotApply(
    'a step is run on a whole state, never a list known in part',
  ),
  collectionForm: doesNotApply(
    "a page holds a keyed list as its table and no `Set` (`Compile.Held`): the family's `Keyed` and `Set` forms are declined by name",
  ),
  awkwardInRecord: shapes.awkwardInRecord,
  twinSchemas: shapes.twinSchemas,
  foldReadsOwnList: shapes.foldReadsOwnList,
  transportedFact: doesNotApply(
    "the family's state holds a `Schema.declare`, which the lowering declines by name, so every draw is declined",
  ),
  refusalOrder: doesNotApply('the boundary steps write one counter, so no row refuses twice'),
  optionExtraKey: shapes.optionExtraKey,
  plainOption: doesNotApply(
    'a page holds the plain Option form only (`Compile.Held`); the family pairs it with an Effect Option, which is declined by name',
  ),
  opaqueEquality: shapes.opaqueEquality,
  changingGetter: doesNotApply(
    'the boundary families hold no getter whose reads differ; a step copies its state once (`stateCopy`)',
  ),
}

describe('the compiled step and the loaded bundle agree with the reference step', () => {
  it(`on generated transitions (seed ${seed}, ${transitions} + ${constantTransitions} whose writes are constants)`, async () => {
    const result = sweep()
    const drawn = shapeCounts(transitionShapes)
    for (const g of [
      ...generateTransitions(seed, transitions),
      ...generateTransitions(seed + 1, constantTransitions, constantWriteOf),
    ]) {
      const answering = await askTransition(result, g)
      if (answering.includes('Compile.transition')) drawn.drew(...g.shapes)
    }
    expectAgreement(result, ['Compile.transition'], [])
    expect(drawn.missing(), show(drawn.report())).toEqual([])
  }, 300_000)

  it(`on transitions a bundle holds, every absence form written a null (seed ${seed}, ${loadables})`, async () => {
    const result = sweep()
    const drawn = new Map<Reader, ReturnType<typeof shapeCounts>>(
      (['Compile.transition', 'loaded, written', 'loaded, received'] as const).map(reader => [
        reader,
        shapeCounts(loadableShapes),
      ]),
    )
    for (const g of generateLoadable(seed, loadables)) {
      for (const reader of await askTransition(result, g)) drawn.get(reader)?.drew(...g.shapes)
    }
    expectAgreement(result, ['Compile.transition', 'loaded, written', 'loaded, received'], [])
    for (const [reader, counts] of drawn) {
      expect(counts.missing(), `${reader}: ${show(counts.report())}`).toEqual([])
    }
  }, 300_000)

  it(`on generated machines, Compile.machine against Machine.dispatch (seed ${seed}, ${machines})`, async () => {
    const result = sweep()
    const drawn = shapeCounts(machineShapes)
    for (const m of generateMachines(seed, machines, undefined, { emits: true })) {
      const compiled = attempt(() => Compile.machine(m.machine))
      if (Result.isFailure(compiled)) {
        result.declined('Compile.machine')
        continue
      }
      const admits = Schema.is(m.stateSchema)
      let any = false
      for (const state of m.states) {
        for (const arm of m.arms) {
          for (const input of arm.inputs.slice(0, 4)) {
            const message = { _tag: arm.tag, input }
            const asked = result.compare({
              reader: 'Compile.machine',
              where: m.label,
              state,
              input: message,
              admitted: admits(state),
              want: fromResult(Machine.dispatch(m.machine, state, message)),
              got: answered(() => fromCompiled(compiled.success(state, message))),
            })
            any = asked || any
          }
        }
      }
      if (any) drawn.drew(...m.shapes)
    }
    expectAgreement(result, ['Compile.machine'], [])
    expect(drawn.missing(), show(drawn.report())).toEqual([])
  }, 300_000)

  it(`on the boundary shapes' steps, from every state a case holds (seed ${seed}, ${boundaryDraws} draws)`, async () => {
    const result = sweep()
    const drawn = shapeCounts(boundary(compiledBoundary))
    const ask = async <T extends { readonly k: number }>(c: BoundaryCase<T>) => {
      const held = [...c.states, ...c.outside]
      for (const [name, step] of Object.entries(stepsOf(c, c.goal))) {
        const label = `${c.family} ${name}`
        for (const [reader, run] of await stepsFor(step, {
          state: c.schema,
          input: NoSuppliedSchema,
        })) {
          if (Result.isFailure(run)) {
            result.declined(reader)
            continue
          }
          for (const { state, shapes: holds } of held) {
            const asked = result.compare({
              reader,
              where: label,
              state,
              input: {},
              admitted: Schema.is(c.schema)(state),
              want: fromResult(Transition.step(step, state, {})),
              got: answered(() => run.success(state, {})),
            })
            if (asked && reader === 'Compile.transition') drawn.drew(...holds)
          }
        }
      }
    }
    for (const open of boundaryCases(seed, boundaryDraws)) await open(ask)
    expectAgreement(result, ['Compile.transition'], [getterStart])
    expect(drawn.missing(), show(drawn.report())).toEqual([])
  }, 300_000)
})
