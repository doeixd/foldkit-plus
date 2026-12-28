/**
 * The readers of a step, and how each is held to the reference: what
 * `step-readers-conformance.test.ts` and `step-readers-loaded.test.ts` ask,
 * two files so that they run at once.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Effect, Option, Result, Schema } from 'effect'
import { afterAll, expect } from 'vitest'
import { Transition } from '@doeixd/metakit'
import type { NoSupplied } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import { coreOps } from '@doeixd/metakit/build'
import * as Compile from '@doeixd/metakit/compile'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Language from '@doeixd/metakit/language'
import { LowerUnsupportedError } from '@doeixd/metakit/pass'
import { sameValue } from './generateTransitions.js'
import { show } from './holdLaw.js'

/** Where every generator starts. */
export const seed = 20261320

const profile = Language.safeIntK3
const operators = Object.values(coreOps)
export const NoSuppliedSchema = Schema.Struct({})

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

export const fromResult = (
  stepped: Result.Result<
    { readonly state: unknown; readonly emitted: unknown },
    { readonly why: Why }
  >,
): Answer =>
  Result.match(stepped, {
    onSuccess: ({ state, emitted }) => ({ kind: 'value', state, emitted }),
    onFailure: ({ why }) => ({ kind: 'refused', why: whyOf(why) }),
  })

export const fromCompiled = (outcome: Compile.Outcome<unknown, unknown>): Answer =>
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
export const attempt = <A>(make: () => A): Result.Result<A, string> => {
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
export const answered = (thunk: () => Answer): Answer => {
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
export type Reader = (typeof readers)[number]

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
export const getterStart: KnownCase = {
  name: 'a start holding a Some whose value is a getter: State against Unreadable',
  is: ({ want, got }) => refusedAs('State')(want) && refusedAs('Unreadable')(got),
}

const known: ReadonlyArray<Known> = [
  {
    // Class: recognising an Effect Option is answered several ways (rule 32): the
    // reference refuses a Some whose value is a getter as State (#919),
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
export const sweep = () => {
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
export const expectAgreement = (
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

// Its own folder for each test file: two run at once in one process.
const folder = mkdtempSync(join(import.meta.dirname, '..', '.step-readers-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))
let printedCount = 0

/** A printed step as a page imports it: a function of plain data. */
type PrintedStep = (
  state: unknown,
  input: unknown,
  supplied?: unknown,
) => Compile.Outcome<unknown, unknown>

/** `Compile.source` of `compiled`, written to a file and imported as a page imports it. */
export const printed = async (
  compiled: Parameters<typeof Compile.source>[0],
): Promise<PrintedStep> => {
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
export const stepsFor = async <S, I>(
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
  const page: typeof written.success = JSON.parse(JSON.stringify(written.success))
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
export const askTransition = async <S, I>(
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
