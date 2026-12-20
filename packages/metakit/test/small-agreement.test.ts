/**
 * W12 item 74, first slice (row 292 C): agreement on every small input for
 * the seam map's rows "absence and the hold of a written null" and "a step's
 * stages and their order".
 *
 * Every small machine (`support/smallMachines.ts`: each field kind, each
 * absence form and each pair of them, a field nested in a record in each form,
 * one union, one list, one record) is run from every start and input
 * `enumerateForSchema` gives up to the scope's size, admitted and not. Each
 * reader of the two rows answers, and its answer must be the reference's
 * (`Transition.step`), compared by the referee `sameAnswer` (W12 item 78 (c)),
 * or a refusal by the name its seam-map cell gives (`Why`, which the compiled
 * step and the loaded bundle consume). The readers:
 *
 * - `Compile.transition`, run in this process;
 * - the loaded bundle as a build writes it and as a page receives it as JSON;
 * - `Abstract.checkTransition` and `Prove.transition`: each `True` is replayed
 *   on every start and input in the domain of an answer (`covers`), where the
 *   reference must not refuse as `Invalid`;
 * - SQLite (`Sql.toUpdate`), on the machines whose place (`a`, or `p.a` in
 *   column `p_a`) holds a scalar: each row it leaves is the reference's state
 *   read as a column (every absence as NULL, `docs/semantics.md`, "No
 *   value"), or the start where the reference refuses.
 *
 * Beside them, two laws whose only reader is the reference and whose oracle
 * is `Schema.is` (W12 item 78 (a)): a committed state passes its Schema, from
 * every start, valid or not; and a start or an input its Schema refuses is
 * refused at its own stage.
 *
 * A value outside the domain of an answer is asserted refused by the
 * reference or excluded by `covers`, never silently compared. Every
 * disagreement is a known one keyed by its issue, each of whose cases must
 * still be found; the first unknown ones are printed, smallest first (the
 * enumerators' order is by size). The result says "complete within scope",
 * naming it. `METAKIT_SCOPE=nightly` runs the scope one size larger.
 * `pnpm mutate packages/metakit/test/small-agreement.mutations.ts`.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { Effect, Option, Result, Schema } from 'effect'
import { afterAll, describe, expect, it } from 'vitest'
import { Transition, Verdict } from '@doeixd/metakit'
import type { NoSupplied } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Artifact from '@doeixd/metakit/artifact'
import { coreOps } from '@doeixd/metakit/build'
import * as Compile from '@doeixd/metakit/compile'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Language from '@doeixd/metakit/language'
import { LowerUnsupportedError } from '@doeixd/metakit/pass'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'
import { covers } from '../src/abstract/replay.js'
import { plainLiteral } from '../src/compileHeld.js'
import { sameAnswer } from '../src/ops/sameAnswer.js'
import { show } from './support/holdLaw.js'
import { smallSteps, smallValues, type Scope, type SmallStep } from './support/smallMachines.js'

/** The scope CI runs on every push, and the one a size larger that runs nightly. */
const scopes = {
  ci: { name: 'CI', schemaSize: 3, valueSize: 1 },
  nightly: { name: 'nightly', schemaSize: 4, valueSize: 2 },
} as const satisfies Record<string, Scope>

const scope: Scope = process.env['METAKIT_SCOPE'] === 'nightly' ? scopes.nightly : scopes.ci
const profile = Language.safeIntK3
const operators = Object.values(coreOps)
const proveOptions: Prove.ProveOptions = { timeoutMs: 2_000 }

/** What a step reader answered: the state left and the records emitted, a refusal by name, or a decline. */
type Answer =
  | { readonly kind: 'value'; readonly state: unknown; readonly emitted: unknown }
  | { readonly kind: 'refused'; readonly why: string }
  | { readonly kind: 'declined'; readonly why: string }

interface WhyLike {
  readonly _tag: string
  readonly at?: unknown
  readonly stage?: unknown
  readonly refusal?: { readonly reason: string }
  readonly answer?: unknown
}

/** A place as a step names it: its segments, whatever their key order. */
const placeOf = (at: unknown): unknown =>
  Array.isArray(at)
    ? at.map(
        (segment: { readonly _tag: string; readonly name?: unknown; readonly index?: unknown }) => [
          segment._tag,
          String(segment.name ?? segment.index),
        ],
      )
    : null

/** A refusal as the step's readers name it (`Why`): its kind, its place, its stage, a refused term's reason, a guard's answer. */
const whyOf = (why: WhyLike): string =>
  JSON.stringify([
    why._tag,
    placeOf(why.at),
    why.stage ?? null,
    why.refusal?.reason ?? null,
    why.answer ?? null,
  ])

const fromStep = (
  stepped: Result.Result<
    { readonly state: unknown; readonly emitted: unknown },
    { readonly why: WhyLike }
  >,
): Answer =>
  Result.match(stepped, {
    onSuccess: ({ state, emitted }) => ({ kind: 'value', state, emitted }),
    onFailure: ({ why }) => ({ kind: 'refused', why: whyOf(why) }),
  })

const fromCompiled = (
  outcome:
    | { readonly ok: true; readonly state: unknown; readonly emitted: unknown }
    | { readonly ok: false; readonly why: WhyLike },
): Answer =>
  outcome.ok
    ? { kind: 'value', state: outcome.state, emitted: outcome.emitted }
    : { kind: 'refused', why: whyOf(outcome.why) }

/** A refusal MetaKit names by throwing: a lowering it has no code for, or an error it prefixes. */
const named = (error: unknown): Option.Option<string> => {
  const message = error instanceof Error ? error.message : String(error)
  return error instanceof LowerUnsupportedError || message.startsWith('[metakit')
    ? Option.some(message)
    : Option.none()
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

/** Two answers the referee calls one: values `sameAnswer` equates, or refusals by one name. */
const agrees = (want: Answer, got: Answer): boolean => {
  if (want.kind === 'value' && got.kind === 'value')
    return sameAnswer(want.state, got.state) && sameAnswer(want.emitted, got.emitted)
  return want.kind === 'refused' && got.kind === 'refused' && want.why === got.why
}

const readers = [
  'Compile.transition',
  'loaded, written',
  'loaded, received',
  'Abstract.checkTransition',
  'Prove.transition',
  'SQLite',
  'reference laws',
] as const
type Reader = (typeof readers)[number]

/** One disagreement, as a line that replays. */
interface Found {
  readonly reader: Reader
  readonly step: string
  readonly state: unknown
  readonly input: unknown
  /** Whether the state Schema admits the start. */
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
  /**
   * Whether each case must still be found, so the fix shows here. `#880`'s
   * need not: its fix (row 290) is being built in the shared tree, and the
   * cases it is held to are `step-readers-conformance.test.ts`'s.
   */
  readonly reproduces: boolean
}

const refusedAs =
  (tag: string) =>
  (answer: Answer): boolean =>
    answer.kind === 'refused' && answer.why.startsWith(`["${tag}"`)

/** Whether `got` holds `want` but for a null where `want` holds none (a key left out, or undefined). */
const nullForAbsence = (want: unknown, got: unknown): boolean => {
  if (got === null && want === undefined) return true
  if (typeof want !== 'object' || want === null || typeof got !== 'object' || got === null)
    return sameAnswer(want, got)
  if (Array.isArray(want) || Array.isArray(got) || Option.isOption(want) || Option.isOption(got))
    return sameAnswer(want, got)
  const keys = new Set([...Object.keys(want), ...Object.keys(got)])
  return [...keys].every(key => nullForAbsence(Reflect.get(want, key), Reflect.get(got, key)))
}

/** `#880`: from an admitted state, a loaded step commits a write the reference refuses as `Invalid`. */
const loadedCommitsInvalid: KnownCase = {
  name: 'from an admitted state, commits a write the reference refuses as Invalid',
  is: ({ admitted, want, got }) => admitted && refusedAs('Invalid')(want) && got.kind === 'value',
}
/** `#880`: a loaded step stores a written null where the reference keeps the place absent. */
const loadedStoresNull: KnownCase = {
  name: 'from an admitted state, stores a written null where the reference keeps the place absent',
  is: ({ admitted, want, got }) =>
    admitted &&
    want.kind === 'value' &&
    got.kind === 'value' &&
    nullForAbsence(want.state, got.state),
}
/** `#880`: a loaded step makes no `State` check of its start. */
const loadedSkipsStart: KnownCase = {
  name: 'from a state its Schema refuses, answers other than the State refusal the reference gives',
  is: ({ admitted, want, got }) =>
    !admitted && refusedAs('State')(want) && !refusedAs('State')(got),
}

/** A SQLite row, from an admitted start, left as it started where the reference commits another value. */
const sqlLeavesUnwritten: KnownCase = {
  name: 'from an admitted state, leaves the row unwritten where the reference commits',
  is: ({ admitted, state, want, got }) =>
    admitted &&
    want.kind === 'value' &&
    got.kind === 'value' &&
    sameAnswer(got.state, columnOf(fieldOf(state))),
}

const known: ReadonlyArray<Known> = [
  {
    // Class: a loaded step answers a write's absence step and the step's start and
    // result checks on its own (row 290): it carries neither the write's `Absence`
    // descriptor nor the state's check.
    issue: 880,
    readers: ['loaded, written', 'loaded, received'],
    cases: [loadedCommitsInvalid, loadedStoresNull, loadedSkipsStart],
    reproduces: false,
  },
  {
    // Class: SQL's `Written` screen judges the term a write gives against its
    // place's check, not the value the write's hold stores (`heldAbsence`,
    // `holdOptionAst`): a null onto a key that may be left out and a value into
    // an `Option` under another absence form fit as the reference holds them,
    // and SQL refuses the row, leaving it unwritten.
    issue: 909,
    readers: ['SQLite'],
    cases: [sqlLeavesUnwritten],
    reproduces: true,
  },
]

const knownCase = (found: Found): Option.Option<KnownCase> =>
  Option.fromUndefinedOr(
    known
      .filter(k => k.readers.includes(found.reader))
      .flatMap(k => k.cases)
      .find(c => c.is(found)),
  )

/** What a sweep found and counted. */
interface Tally {
  readonly found: Array<Found>
  /** Cases each reader answered (agreeing or not). */
  readonly answers: Map<Reader, number>
  /** Definitions or cases each reader declined by name (rule 33). */
  readonly declines: Map<Reader, number>
  /** Runs outside the domain of an answer the reference did not refuse, which no reader is held to. */
  excluded: number
  /** Starts and inputs no caller can pass, being of no type the step takes. */
  untyped: number
  steps: number
  runs: number
}

const tally = (): Tally => ({
  found: [],
  answers: new Map(),
  declines: new Map(),
  excluded: 0,
  untyped: 0,
  steps: 0,
  runs: 0,
})

const bump = (counts: Map<Reader, number>, reader: Reader, by = 1) =>
  counts.set(reader, (counts.get(reader) ?? 0) + by)

const compare = (result: Tally, each: Found): void => {
  if (each.got.kind === 'declined') {
    bump(result.declines, each.reader)
    return
  }
  bump(result.answers, each.reader)
  if (!agrees(each.want, each.got)) result.found.push(each)
}

const line = ({ reader, step, state, input, want, got }: Found): string =>
  `${reader} | ${step} | from ${show({ state, input })} | want ${show(want)} | got ${show(got)}`

/** A value as a SQLite column holds it: every absence as NULL, an Option by what it holds, a boolean as 0 or 1. */
const columnOf = (value: unknown): unknown => {
  if (value === undefined || value === null) return null
  if (Option.isOption(value)) return Option.match(value, { onNone: () => null, onSome: columnOf })
  if (typeof value === 'boolean') return value ? 1 : 0
  return value
}

/** Whether node:sqlite binds and reads `value` back as it is: a column a field of this kind is held in. */
const sqliteHolds = (value: unknown): value is SQLInputValue =>
  value === null ||
  (typeof value === 'number' && Number.isFinite(value)) ||
  (typeof value === 'string' && !value.includes('\u0000'))

/** What `key` of `value` holds, reading through an `Option`; nothing under a value that holds none. */
const under = (value: unknown, key: string): unknown => {
  const held = Option.isOption(value) ? Option.getOrUndefined(value) : value
  return typeof held === 'object' && held !== null ? Reflect.get(held, key) : undefined
}

/** The place a small step writes, `a` or `p.a`, read from a state: the one column its table holds. */
const fieldOf = (state: unknown): unknown =>
  typeof state === 'object' && state !== null && 'p' in state
    ? under(under(state, 'p'), 'a')
    : under(state, 'a')

const lite = new DatabaseSync(':memory:')
const folder = join(import.meta.dirname, `.small-agreement-${process.pid}`)
mkdirSync(folder, { recursive: true })
afterAll(() => {
  lite.close()
  rmSync(folder, { recursive: true, force: true })
})

/** A printed step as a page imports it: a function of plain data. */
type PrintedStep = (state: unknown, input: unknown) => Compile.Outcome<unknown, unknown>
let printedCount = 0

/** `Compile.source` of `compiled`, written to a file and imported as a page imports it. */
const printed = async (compiled: Parameters<typeof Compile.source>[0]): Promise<PrintedStep> => {
  const file = join(folder, `step${printedCount++}.mjs`)
  writeFileSync(file, Compile.source(compiled))
  const module: { readonly default: PrintedStep } = await import(pathToFileURL(file).href)
  return module.default
}

/**
 * The reference's answer as a page holds it. A page holds plain data
 * (`Compile.Held`, an `Option` as its plain tagged record), so it is handed
 * each start and input in that form (`plainLiteral`) and answers in it.
 */
const heldAnswer = (answer: Answer): Answer =>
  answer.kind === 'value'
    ? { kind: 'value', state: plainLiteral(answer.state), emitted: plainLiteral(answer.emitted) }
    : answer

/** The kinds a SQLite column holds as a scalar; a list and a record are JSON, which this slice does not read back. */
const sqliteKinds = new Set(['Int', 'String', 'Boolean', 'Union(Int, String)'])

/** Asks every reader of `small` from every start and input of the scope, against the reference. */
const ask = async (result: Tally, small: SmallStep): Promise<void> =>
  small.use(async (transition, typed) => {
    result.steps++
    const isAdmitted = Schema.is(typed.state)
    const isInputAdmitted = Schema.is(typed.input)
    const inDomain = covers(typed.state)
    const inputInDomain = covers(typed.input)
    const starts = smallValues(typed.state, scope.valueSize).filter(typed.isState)
    const inputs = smallValues(typed.input, scope.valueSize).filter(typed.isInput)
    result.untyped +=
      smallValues(typed.state, scope.valueSize).length -
      starts.length +
      smallValues(typed.input, scope.valueSize).length -
      inputs.length

    // The readers that run the step.
    const lowered = attempt(() => Compile.transition(transition))
    const compiled: Result.Result<PrintedStep, string> = Result.isFailure(lowered)
      ? Result.fail(lowered.failure)
      : Result.succeed(await printed(lowered.success))
    const written = await Effect.runPromise(
      Effect.result(Artifact.encodeLoadable(transition, { profile })),
    )
    type Run = (state: (typeof starts)[number], input: (typeof inputs)[number]) => Answer
    const loadedOf = (
      definition: Interpreter.Loadable<
        (typeof starts)[number],
        (typeof inputs)[number],
        unknown,
        NoSupplied
      >,
    ): Result.Result<Run, string> =>
      Result.match(Interpreter.load(definition, operators), {
        onFailure: missing => Result.fail(missing._tag),
        onSuccess: made =>
          Result.succeed((state, input) => fromStep(Transition.step(made, state, input))),
      })
    const loaded: Array<readonly [Reader, Result.Result<Run, string>]> = []
    if (Result.isFailure(written)) {
      loaded.push(['loaded, written', Result.fail(written.failure._tag)])
      loaded.push(['loaded, received', Result.fail(written.failure._tag)])
    } else {
      const page = structuredClone(written.success)
      const received = await Effect.runPromise(
        Effect.result(
          Artifact.decodeLoadable(JSON.parse(JSON.stringify(page.bundle)), {
            env: { state: typed.state, input: typed.input, supplied: Schema.Struct({}) },
            profile,
          }),
        ),
      )
      loaded.push(['loaded, written', loadedOf(page)])
      loaded.push([
        'loaded, received',
        Result.isFailure(received)
          ? Result.fail(received.failure._tag)
          : loadedOf(received.success),
      ])
    }
    if (Result.isFailure(compiled)) bump(result.declines, 'Compile.transition')
    for (const [reader, made] of loaded) if (Result.isFailure(made)) bump(result.declines, reader)

    // Each run, against the reference.
    const covered: Array<readonly [(typeof starts)[number], (typeof inputs)[number]]> = []
    for (const state of starts) {
      for (const input of inputs) {
        result.runs++
        const want = fromStep(Transition.step(transition, state, input))
        const admitted = isAdmitted(state)
        const lawFound = (got: Answer) =>
          result.found.push({
            reader: 'reference laws',
            step: small.label,
            state,
            input,
            admitted,
            want,
            got,
          })
        // Laws whose oracle is `Schema.is`: what a step commits passes its Schema; a start or input it refuses is refused at its stage.
        bump(result.answers, 'reference laws')
        if (want.kind === 'value' && !isAdmitted(want.state))
          lawFound({ kind: 'refused', why: 'a committed state its Schema refuses' })
        if (!isInputAdmitted(input) && !refusedAs('Input')(want))
          lawFound({ kind: 'refused', why: 'an input its Schema refuses, not refused as Input' })
        else if (isInputAdmitted(input) && !admitted && !refusedAs('State')(want))
          lawFound({ kind: 'refused', why: 'a start its Schema refuses, not refused as State' })

        const claimed = inDomain(state) && inputInDomain(input)
        if (!claimed && want.kind === 'value') {
          // Outside the domain of an answer and not refused: no reader is held to it.
          result.excluded++
          continue
        }
        if (claimed) covered.push([state, input])
        // A page holds an `Option` only where its Schema declares one: elsewhere the
        // plain form of an Effect `Option` is another value (a record with `_tag`).
        const pageHolds =
          (plainLiteral(state) === state || inDomain(state)) &&
          (plainLiteral(input) === input || inputInDomain(input))
        if (Result.isSuccess(compiled) && !pageHolds) bump(result.declines, 'Compile.transition')
        if (Result.isSuccess(compiled) && pageHolds)
          compare(result, {
            reader: 'Compile.transition',
            step: small.label,
            state,
            input,
            admitted,
            want: heldAnswer(want),
            got: answered(() =>
              fromCompiled(compiled.success(plainLiteral(state), plainLiteral(input))),
            ),
          })
        for (const [reader, made] of loaded)
          if (Result.isSuccess(made))
            compare(result, {
              reader,
              step: small.label,
              state,
              input,
              admitted,
              want,
              got: answered(() => made.success(state, input)),
            })
      }
    }

    // The provers: each True is replayed on every run in the domain of an answer.
    const replayTrue = (reader: Reader, verdict: Verdict.Verdict) => {
      if (!Verdict.isTrue(verdict)) {
        bump(result.declines, reader)
        return
      }
      for (const [state, input] of covered) {
        bump(result.answers, reader)
        const want = fromStep(Transition.step(transition, state, input))
        if (refusedAs('Invalid')(want))
          result.found.push({
            reader,
            step: small.label,
            state,
            input,
            admitted: true,
            want,
            got: { kind: 'refused', why: 'True: every step keeps the state in its Schema' },
          })
      }
    }
    replayTrue('Abstract.checkTransition', Abstract.checkTransition(typed.state, transition))
    replayTrue(
      'Prove.transition',
      await Effect.runPromise(Prove.transition(typed.state, transition, proveOptions)),
    )

    // SQLite: one row per start a column holds, one UPDATE per input. The place is
    // the table's one column, named as SQL names a path (`a`, `p_a`).
    if (!sqliteKinds.has(small.field.kind)) return
    const name = small.nested ? 'p_a' : 'a'
    const rows = covered
      .map(([state]) => state)
      .filter((state, at, all) => all.indexOf(state) === at)
      .flatMap(state => {
        const column = columnOf(fieldOf(state))
        return sqliteHolds(column) ? [{ state, column }] : []
      })
    const sqlInputs = covered
      .map(([, input]) => input)
      .filter((input, at, all) => all.indexOf(input) === at)
    for (const input of sqlInputs) {
      const lowered = Sql.toUpdate('t', transition, input, { dialect: 'sqlite' })
      if (Result.isFailure(lowered)) {
        bump(result.declines, 'SQLite')
        continue
      }
      const params = lowered.success.params
      if (!params.every(sqliteHolds))
        throw new Error(
          `${small.label}: an UPDATE binds a parameter node:sqlite cannot: ${show(params)}`,
        )
      lite.exec('DROP TABLE IF EXISTS t')
      lite.exec(`CREATE TABLE t (id INTEGER PRIMARY KEY, "${name}" ANY)`)
      const insert = lite.prepare('INSERT INTO t VALUES (?, ?)')
      rows.forEach(({ column }, id) => insert.run(id, column))
      lite.prepare(lowered.success.text).run(...params)
      const after = lite.prepare(`SELECT "${name}" FROM t ORDER BY id`).all()
      rows.forEach(({ state }, id) => {
        bump(result.answers, 'SQLite')
        const want = fromStep(Transition.step(transition, state, input))
        const expected = columnOf(fieldOf(want.kind === 'value' ? want.state : state))
        const got = after[id]?.[name]
        if (!sameAnswer(expected, got))
          result.found.push({
            reader: 'SQLite',
            step: small.label,
            state,
            input,
            admitted: true,
            want: { kind: 'value', state: expected, emitted: [] },
            got: { kind: 'value', state: got, emitted: [] },
          })
      })
    }
  })

/** What a sweep counted, for the report and for the scope's record. */
const report = (result: Tally, ms: number): string =>
  [
    `complete within scope ${scope.name} (state Schemas up to size ${scope.schemaSize}, starts and inputs up to size ${scope.valueSize}): ${result.steps} steps, ${result.runs} runs, ${Math.round(ms)} ms`,
    `answered ${JSON.stringify(Object.fromEntries(result.answers))}`,
    `declined ${JSON.stringify(Object.fromEntries(result.declines))}`,
    `outside the domain and not refused (excluded): ${result.excluded}; of no type the step takes: ${result.untyped}`,
  ].join('\n')

describe('every reader of absence and the step agrees with the reference on every small input', () => {
  it(`within scope ${scope.name}`, async () => {
    const started = performance.now()
    const result = tally()
    for (const small of smallSteps(scope.schemaSize)) await ask(result, small)
    const ms = performance.now() - started
    console.log(report(result, ms))
    if (process.env['MEASURE_SMALL']) {
      const kinds = new Map<string, { first: Found; count: number; steps: Set<string> }>()
      const side = (answer: Answer) => (answer.kind === 'refused' ? answer.why : answer.kind)
      for (const each of result.found) {
        const key = `${each.reader} | ${Option.match(knownCase(each), { onNone: () => 'UNKNOWN', onSome: c => c.name })} | want ${side(each.want)} | got ${side(each.got)}`
        const seen = kinds.get(key)
        if (seen === undefined)
          kinds.set(key, { first: each, count: 1, steps: new Set([each.step]) })
        else {
          seen.count++
          seen.steps.add(each.step)
        }
      }
      for (const [key, { first, count, steps }] of kinds)
        console.log(`${count} x ${key}\n   ${line(first)}\n   steps: ${[...steps].join(' ; ')}`)
    }
    const unknown = result.found.filter(each => Option.isNone(knownCase(each)))
    expect(unknown.slice(0, 3).map(line), `${unknown.length} disagreements`).toEqual([])
    for (const k of known.filter(each => each.reproduces))
      for (const c of k.cases)
        expect(
          result.found.some(each => Option.contains(knownCase(each), c)),
          `#${k.issue} "${c.name}" no longer reproduces: the fix landed, so drop the case`,
        ).toBe(true)
    for (const reader of readers)
      expect(result.answers.get(reader) ?? 0, `${reader} answered nothing`).toBeGreaterThan(0)
  }, 600_000)
})
