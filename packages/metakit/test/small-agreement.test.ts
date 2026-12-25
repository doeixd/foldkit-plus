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
 * The same readers answer two more rows as steps (W12 item 74 (e)): refusal
 * and its order (`refusalSteps`: two writes, a guard and a write, a written
 * check beside a refused value) and numeric and text portability
 * (`portableSteps`: NaN, `-0`, the infinities, the safe-range ends, a NUL and
 * a lone surrogate in the start, the input, a written value and a guard).
 * Those rows as terms, with the read forms, are
 * `small-agreement-{read-forms,refusal,portability}.test.ts`.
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
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'
import { covers } from '../src/abstract/domain.js'
import { sameAnswer } from '../src/ops/sameAnswer.js'
import { show } from './support/holdLaw.js'
import { loadedBesideOwn, loadedBesideWider } from './support/loadedSteps.js'
import {
  answered,
  attempt,
  bump,
  compare,
  expectAgreement,
  tally,
  toHeldOptions,
  type Answer,
  type Floors,
  type Known,
  type Scope,
  type Tally,
} from './support/smallAgreement.js'
import {
  parsedReadSteps,
  portableSteps,
  refusalSteps,
  smallSteps,
  smallValues,
  undeclaredKeySteps,
  type SmallStep,
} from './support/smallMachines.js'

/** The scope CI runs on every push, and the one a size larger that runs nightly. */
const scopes = {
  ci: { name: 'CI', schemaSize: 3, valueSize: 1 },
  nightly: { name: 'nightly', schemaSize: 4, valueSize: 2 },
} as const satisfies Record<string, Scope>

const scope: Scope = process.env['METAKIT_SCOPE'] === 'nightly' ? scopes.nightly : scopes.ci
const profile = Language.safeIntK3
const operators = Object.values(coreOps)
const proveOptions: Prove.ProveOptions = { timeoutMs: 2_000 }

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
    onSuccess: ({ state, emitted }) => ({ kind: 'value', value: { state, emitted } }),
    onFailure: ({ why }) => ({ kind: 'refused', why: whyOf(why) }),
  })

const fromCompiled = (
  outcome:
    | { readonly ok: true; readonly state: unknown; readonly emitted: unknown }
    | { readonly ok: false; readonly why: WhyLike },
): Answer =>
  outcome.ok
    ? { kind: 'value', value: { state: outcome.state, emitted: outcome.emitted } }
    : { kind: 'refused', why: whyOf(outcome.why) }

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

const refusedAs =
  (tag: string) =>
  (answer: Answer): boolean =>
    answer.kind === 'refused' && answer.why.startsWith(`["${tag}"`)

/** The state a step's answer left, where it answered one. */
const stateOf = (answer: Answer): Option.Option<unknown> =>
  answer.kind === 'value' && typeof answer.value === 'object' && answer.value !== null
    ? Option.some(Reflect.get(answer.value, 'state'))
    : Option.none()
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
 * each start and input in that form (`toHeldOptions`) and answers in it.
 */
const heldAnswer = (answer: Answer): Answer =>
  answer.kind === 'value' ? { kind: 'value', value: toHeldOptions(answer.value) } : answer

/** Asks every reader of `small` from every start and input of the scope, against the reference. */
const ask = async (result: Tally, small: SmallStep): Promise<void> =>
  small.use(async (transition, typed) => {
    result.steps++
    const { owed } = typed
    const isAdmitted = (value: unknown): boolean =>
      Schema.is(typed.state)(value) && (owed === undefined || Schema.is(owed.state)(value))
    const isInputAdmitted = (value: unknown): boolean =>
      Schema.is(typed.input)(value) && (owed === undefined || Schema.is(owed.input)(value))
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
      const page: typeof written.success = JSON.parse(JSON.stringify(written.success))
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
        const at = { state, input }
        const lawFound = (got: Answer) =>
          result.found.push({
            reader: 'reference laws',
            label: small.label,
            at,
            admitted,
            want,
            got,
          })
        // Laws whose oracle is `Schema.is`: what a step commits passes its Schema; a start or input it refuses is refused at its stage.
        bump(result.answers, 'reference laws')
        if (Option.exists(stateOf(want), committed => !isAdmitted(committed)))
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
          (toHeldOptions(state) === state || inDomain(state)) &&
          (toHeldOptions(input) === input || inputInDomain(input))
        if (Result.isSuccess(compiled) && !pageHolds) bump(result.declines, 'Compile.transition')
        if (Result.isSuccess(compiled) && pageHolds)
          compare(result, {
            reader: 'Compile.transition',
            label: small.label,
            at,
            admitted,
            want: heldAnswer(want),
            got: answered(() =>
              fromCompiled(compiled.success(toHeldOptions(state), toHeldOptions(input))),
            ),
          })
        for (const [reader, made] of loaded)
          if (Result.isSuccess(made))
            compare(result, {
              reader,
              label: small.label,
              at,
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
        // From a start in the domain the state after is in it too: refused as Invalid, or one
        // `covers` refuses (a key the Schema does not declare, #915), breaks the True.
        if (refusedAs('Invalid')(want) || Option.exists(stateOf(want), after => !inDomain(after)))
          result.found.push({
            reader,
            label: small.label,
            at: { state, input },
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
    if (!small.sqlite) return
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
      // Read as a bigint, so an integer past the safe range is given back, not thrown;
      // one a number holds exactly is that number.
      const select = lite.prepare(`SELECT "${name}" FROM t ORDER BY id`)
      select.setReadBigInts(true)
      const after = select.all().map(row => {
        const held = row[name]
        return typeof held === 'bigint' && BigInt(Number(held)) === held
          ? { [name]: Number(held) }
          : row
      })
      rows.forEach(({ state }, id) => {
        bump(result.answers, 'SQLite')
        const want = fromStep(Transition.step(transition, state, input))
        const expected = columnOf(fieldOf(Option.getOrElse(stateOf(want), () => state)))
        const got = after[id]?.[name]
        if (!sameAnswer(expected, got))
          result.found.push({
            reader: 'SQLite',
            label: small.label,
            at: { state, input },
            admitted: true,
            want: { kind: 'value', value: expected },
            got: { kind: 'value', value: got },
          })
      })
    }
  })

/** The disagreements the code still gives, keyed by the issue of their class. */
const known: ReadonlyArray<Known> = []

const sweep = async (
  row: string,
  steps: ReadonlyArray<SmallStep>,
  rowReaders: ReadonlyArray<Reader>,
  /** The row's own known disagreements: a case of another row's cannot reproduce here. */
  rowKnown: ReadonlyArray<Known>,
  floors: Floors = {},
): Promise<void> => {
  const started = performance.now()
  const result = tally()
  for (const small of steps) await ask(result, small)
  expectAgreement(row, scope, result, performance.now() - started, rowKnown, rowReaders, floors)
}

/** What the loaded readers and the compiled step give, a little under what the CI scope draws. */
const loadedFloors = (floors: Readonly<Record<string, number>>): Floors => ({
  'loaded, written': floors,
  'loaded, received': floors,
})

describe('every reader of a step agrees with the reference on every small input', () => {
  it(`absence and the step's stages, within scope ${scope.name}`, async () => {
    await sweep("absence and the step's stages", smallSteps(scope.schemaSize), readers, known, {
      'Compile.transition': { value: 4700 },
      ...loadedFloors({ value: 3000 }),
    })
  }, 600_000)

  // Fixed machines, the same in both scopes: their starts and inputs grow with the scope.
  it(`refusal and its order, as steps, within scope ${scope.name}`, async () => {
    await sweep(
      'refusal and its order, as steps',
      refusalSteps(),
      readers.filter(reader => reader !== 'SQLite'),
      [],
      // The row is about refusals: each kind of them, not the steps taken.
      {
        'Compile.transition': {
          'refused Input': 630,
          'refused State': 245,
          'refused Evaluation unsafe-integer': 5,
          'refused Guard': 26,
          'refused GuardRefused unsafe-integer': 2,
          'refused Invalid': 5,
        },
        ...loadedFloors({
          'refused Input': 500,
          'refused State': 180,
          'refused Evaluation unsafe-integer': 4,
          'refused Guard': 26,
          'refused GuardRefused unsafe-integer': 2,
        }),
      },
    )
  }, 600_000)

  it(`numeric and text portability, as steps, within scope ${scope.name}`, async () => {
    await sweep('numeric and text portability, as steps', portableSteps(), readers, [], {
      'Compile.transition': { value: 365 },
      ...loadedFloors({ value: 105 }),
    })
  }, 600_000)

  // The readers that run the step without its Schema at hand decline a rule of this kind by name.
  it(`a rule read at a key two declarations take, as steps, within scope ${scope.name}`, async () => {
    await sweep(
      'a rule read at a key two declarations take, as steps',
      parsedReadSteps(),
      ['Abstract.checkTransition', 'Prove.transition', 'reference laws'],
      [],
    )
  }, 600_000)

  it(`a loaded definition beside its own Schemas, within scope ${scope.name}`, async () => {
    const steps = [...smallSteps(scope.schemaSize - 1), ...refusalSteps(), ...portableSteps()]
    await sweep(
      'a loaded definition beside its own Schemas',
      await loadedBesideOwn(steps),
      readers,
      [],
    )
  }, 600_000)

  // What the definition owes beyond the live Schemas is read by the step and the compiled step
  // alone: every other reader declines by name.
  it(`a loaded definition beside a wider Schema, within scope ${scope.name}`, async () => {
    await sweep(
      'a loaded definition beside a wider Schema',
      await loadedBesideWider(),
      ['Compile.transition', 'reference laws'],
      [],
    )
  }, 600_000)

  // A bundle writes scalars only, and SQL no struct whole: they decline these by name. No known
  // disagreement of the absence row can reproduce over these machines.
  it(`a value wider than its place, as steps, within scope ${scope.name}`, async () => {
    await sweep(
      'a value wider than its place, as steps',
      undeclaredKeySteps(),
      ['Compile.transition', 'Abstract.checkTransition', 'Prove.transition', 'reference laws'],
      [],
      { 'Compile.transition': { value: 298 } },
    )
  }, 600_000)
})
