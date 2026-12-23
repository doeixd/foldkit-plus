/**
 * The specification step (`spec/step.ts`) agrees with the reference on every
 * small input: W12 item 78 (b), row 294 C. Every other agreement test holds a
 * reader to `Transition.step` and `Expr.evalResult`; this one holds those two,
 * by a second implementation written from `docs/semantics.md` that shares no
 * code with them.
 *
 * It is one more reader of item 74's rows for absence, read forms, refusal
 * order and a step's stages, over the same enumerators and scopes
 * (`METAKIT_SCOPE=nightly` runs the larger), and of the steps those rows have
 * none of (`support/stageSteps.ts`). A step's refusal is compared whole: its
 * stage, its place, the write that owes it, and the reason and operator of the
 * term it carries; only `detail`, prose for a person, is left out. A step that
 * changes nothing must give back the very state it was given.
 *
 * Where the document says a term is refused and does not say by what name, the
 * reference must refuse and what is unnamed is not compared; those runs are counted.
 * `pnpm mutate packages/metakit/test/spec-step.mutations.ts`.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Transition, type TransitionDef } from '@doeixd/metakit'
import { covers } from '../src/abstract/domain.js'
import { sameAnswer } from '../src/ops/sameAnswer.js'
import {
  agrees,
  answered,
  compare,
  expectAgreement,
  tally,
  type Answer,
  type Found,
  type Scope,
  type Tally,
} from './support/smallAgreement.js'
import {
  portableSteps,
  refusalSteps,
  smallSteps,
  smallValues,
  undeclaredKeySteps,
  type SmallStep,
} from './support/smallMachines.js'
import {
  portabilityFamilies,
  readFormFamilies,
  refusalFamilies,
  type Family,
} from './support/smallTerms.js'
import { evaluate, type Refused } from './spec/evaluate.js'
import { stageSteps, type Stepped } from './support/stageSteps.js'
import { isRecord, wellFormed } from './spec/held.js'
import { specStep, type SpecWhy } from './spec/step.js'

const scopes = {
  ci: { name: 'CI', schemaSize: 3, valueSize: 1 },
  nightly: { name: 'nightly', schemaSize: 4, valueSize: 2 },
} as const satisfies Record<string, Scope>
const scope: Scope = process.env['METAKIT_SCOPE'] === 'nightly' ? scopes.nightly : scopes.ci

const reader = 'specification'

/** What a sweep of the specification counts beside the tally: the stages the reference stopped at, and the names left unstated. */
interface Reached {
  readonly tally: Tally
  readonly stages: Set<string>
  readonly unstated: Map<string, number>
}
const reached = (): Reached => ({ tally: tally(), stages: new Set(), unstated: new Map() })

type ReferenceRefusal = { readonly reason: string; readonly at: string }

/** The refusal's name, or the reference's own where the document states none. */
const nameOf = (
  refused: Refused,
  reference: Option.Option<ReferenceRefusal>,
  result: Reached,
): string => {
  if (refused._tag === 'Named') return `${refused.reason} at ${refused.at}`
  const isUnplaced = refused._tag === 'Unplaced'
  const unstated = isUnplaced ? `where ${refused.reason} was refused` : refused.rule
  result.unstated.set(unstated, (result.unstated.get(unstated) ?? 0) + 1)
  return Option.match(reference, {
    onNone: () => unstated,
    onSome: ({ reason, at }) => `${isUnplaced ? refused.reason : reason} at ${at}`,
  })
}

/** A step's refusal as text: every part of it but the prose. */
const whyText = (
  why: Readonly<Record<string, unknown>>,
  refusal: Option.Option<string>,
): string => {
  const { _tag, at, origin, target, answer } = why
  return JSON.stringify(
    { _tag, at, origin, target, answer, refusal: Option.getOrNull(refusal) },
    (_, part: unknown) => (isRecord(part) ? Object.fromEntries(Object.entries(part).sort()) : part),
  )
}

const carriedBy = (why: Transition.Why): Option.Option<ReferenceRefusal> =>
  'refusal' in why ? Option.some(why.refusal) : Option.none()

const fromSpec = (
  stepped: ReturnType<typeof specStep>,
  reference: Option.Option<ReferenceRefusal>,
  result: Reached,
): Answer =>
  Result.match(stepped, {
    onSuccess: value => ({ kind: 'value', value }),
    onFailure: (why: SpecWhy) => ({
      kind: 'refused',
      why: whyText(
        why,
        'refusal' in why ? Option.some(nameOf(why.refusal, reference, result)) : Option.none(),
      ),
    }),
  })

/** Asks the specification of `transition` from every start, input and supplied value given. */
const askStep = <State, Input, Emit, Supplied>(
  result: Reached,
  label: string,
  transition: TransitionDef<State, Input, Emit, Supplied>,
  drawn: {
    readonly schemas: {
      readonly state: Schema.Top
      readonly input: Schema.Top
      readonly supplied: Schema.Top
    }
    readonly states: ReadonlyArray<State>
    readonly inputs: ReadonlyArray<Input>
    readonly supplied: ReadonlyArray<Supplied>
    readonly step: (state: State, input: Input, supplied: Supplied) => Stepped<State, Emit>
  },
): void => {
  result.tally.steps++
  const coversState = covers(drawn.schemas.state)
  const coversInput = covers(drawn.schemas.input)
  const coversSupplied = covers(drawn.schemas.supplied)
  for (const state of drawn.states)
    for (const input of drawn.inputs)
      for (const supplied of drawn.supplied) {
        result.tally.runs++
        const reference = drawn.step(state, input, supplied)
        const refusal = Option.flatMap(Result.getFailure(reference), ({ why }) => carriedBy(why))
        result.stages.add(
          Result.match(reference, {
            onSuccess: after => (after.state === state ? 'unchanged' : 'committed'),
            onFailure: ({ why }) => why._tag,
          }),
        )
        const want: Answer = Result.match(reference, {
          onSuccess: after => ({
            kind: 'value',
            value: { ...after, isUnchanged: after.state === state },
          }),
          onFailure: ({ why }) => ({
            kind: 'refused',
            why: whyText(
              why,
              Option.map(refusal, ({ reason, at }) => `${reason} at ${at}`),
            ),
          }),
        })
        compare(result.tally, {
          reader,
          label,
          at: { state, input, supplied },
          admitted: coversState(state) && coversInput(input) && coversSupplied(supplied),
          want,
          got: answered(() =>
            fromSpec(specStep(transition, state, input, supplied), refusal, result),
          ),
        })
      }
}

/** Each step of item 74's rows, from every start and input its Schemas give and refuse. */
const askSmall = (result: Reached, steps: ReadonlyArray<SmallStep>): void =>
  steps.forEach(small =>
    small.use((transition, typed) =>
      askStep(result, small.label, transition, {
        schemas: { state: typed.state, input: typed.input, supplied: Schema.Struct({}) },
        states: smallValues(typed.state, scope.valueSize).filter(typed.isState),
        inputs: smallValues(typed.input, scope.valueSize).filter(typed.isInput),
        supplied: [{}],
        step: (state, input) => Transition.step(transition, state, input),
      }),
    ),
  )

const askStages = (result: Reached): void =>
  stageSteps.forEach(({ label, use }) =>
    use((transition, { state, input, supplied, step }) =>
      askStep(result, label, transition, {
        schemas: { state: state.schema, input: input.schema, supplied: supplied.schema },
        states: smallValues(state.schema, scope.valueSize).filter(state.is),
        inputs: smallValues(input.schema, scope.valueSize).filter(input.is),
        supplied: smallValues(supplied.schema, scope.valueSize).filter(supplied.is),
        step,
      }),
    ),
  )

/** Asks the specification of every term of `families` at every environment of their scope. */
const askTerms = (result: Reached, families: ReadonlyArray<Family>): void => {
  for (const { env: schema, label, terms, valueSize } of families) {
    const isAdmitted = Schema.is(schema)
    const envs = smallValues(schema, valueSize).filter(isRecord)
    for (const term of terms) {
      result.tally.steps++
      const expr = Expr.fromNode<unknown, unknown>(term.node)
      for (const env of envs) {
        result.tally.runs++
        const admitted = isAdmitted(env)
        const reference = Expr.evalResult(expr, env)
        const refusal = Result.getFailure(reference)
        const specified = evaluate(term.node, schema, env)
        // Outside the Schema the document speaks only of an `Option` a read meets.
        if (!admitted && !(Result.isFailure(specified) && specified.failure._tag === 'Unstated')) {
          result.tally.excluded++
          continue
        }
        compare(result.tally, {
          reader,
          label: `${label} ${term.label}`,
          at: env,
          admitted,
          want: Result.match(reference, {
            onSuccess: value => ({ kind: 'value', value }),
            onFailure: ({ reason, at }) => ({ kind: 'refused', why: `${reason} at ${at}` }),
          }),
          got: Result.match(specified, {
            onSuccess: (value): Answer => ({ kind: 'value', value }),
            onFailure: refused => ({ kind: 'refused', why: nameOf(refused, refusal, result) }),
          }),
        })
      }
    }
  }
}

/**
 * A class of disagreement still open: the document decides it and the reference
 * does otherwise. A wrong specification or document is fixed and never listed.
 * Each must still be found, so its fix takes it off here.
 */
interface Open {
  readonly name: string
  /** What closes it. */
  readonly tracked: string
  /** The sentence of `semantics.md` it turns on. */
  readonly rule: string
  readonly is: (found: Found) => boolean
}

const optionAtExact: Open = {
  name: 'an Effect Option at a place whose Schema admits none is read, not refused, outside the Schema',
  tracked: 'row 296, step 3: the read plan reaches every depth',
  rule: '§1, "What a reader\'s answer covers": evaluation refuses it by name where a read meets it; §5: at an "exact" read as at a "value" one',
  is: found => !found.admitted && found.want.kind === 'value' && found.got.kind === 'refused',
}

/** The referee takes text with a lone surrogate for its replacement, so a difference shows only in a key. */
const nestedSurrogate: Open = {
  name: 'a read by a declared Schema leaves a lone surrogate inside a list or record',
  tracked: 'row 296, step 3: the read plan reaches every depth',
  rule: '§1, "Text normalization": a read gives each lone surrogate as U+FFFD, in a value and in a record\'s key, at every depth',
  is: ({ want, got }) =>
    want.kind === 'value' &&
    got.kind === 'value' &&
    JSON.stringify(want.value)?.replace(/\\ud[89a-f][\da-f]{2}/g, '\uFFFD') ===
      JSON.stringify(got.value),
}

/** Whether `value` holds a lone surrogate, in a value or in a record's key. */
const holdsHalf = (value: unknown): boolean => wellFormed(value) !== value

const isSameValue = (left: unknown, right: unknown): boolean =>
  agrees({ kind: 'value', value: left }, { kind: 'value', value: right })

/**
 * The same fault met by a step. The start or the input holds a lone surrogate,
 * and only that may differ: what is stored is equal once it is replaced, and
 * the emits are equal. Whether the step changed anything is equal too, with one
 * allowance that follows from the fault: `a := a` over a start that holds the
 * surrogate gives the start itself back, so the reference says nothing changed,
 * and the specification, which replaced the text, says something did.
 */
const storedSurrogate: Open = {
  name: 'a step stores a lone surrogate it read inside a list or record',
  tracked: 'row 304, step C: a lone surrogate reads as U+FFFD at every depth',
  rule: nestedSurrogate.rule,
  is: ({ at, want, got }) => {
    if (want.kind !== 'value' || got.kind !== 'value') return false
    const [stored, specified] = [want.value, got.value]
    if (!isRecord(at) || !isRecord(stored) || !isRecord(specified)) return false
    const isGivenBack =
      stored['isUnchanged'] === true &&
      specified['isUnchanged'] === false &&
      holdsHalf(at['state']) &&
      Object.is(stored['state'], at['state'])
    return (
      (holdsHalf(at['state']) || holdsHalf(at['input'])) &&
      isSameValue(wellFormed(stored['state']), specified['state']) &&
      isSameValue(stored['emitted'], specified['emitted']) &&
      (stored['isUnchanged'] === specified['isUnchanged'] || isGivenBack)
    )
  },
}

/** The field a small step writes, as the start holds it. */
const heldAtField = ({ at }: Found): unknown => {
  const state = isRecord(at) ? at['state'] : undefined
  if (!isRecord(state)) return undefined
  const parent = state['p']
  return isRecord(parent) ? parent['a'] : state['a']
}

/** No answer covers such a start, so neither side is wrong: the reference writes into the `Option` held. */
const optionAtUnknown: Open = {
  name: 'a write over an Effect Option held at a place typed Unknown is stored in an Option',
  tracked: 'W12 item 80',
  rule: '§1, "What a reader\'s answer covers": no Effect Option at any depth of a place typed Unknown',
  is: found =>
    found.label.includes('Unknown') &&
    Option.isOption(heldAtField(found)) &&
    found.want.kind === 'value' &&
    found.got.kind === 'value',
}

/** Asks a row, whose every disagreement is of a class in `open`, each of which is still found. */
const sweep = (row: string, open: ReadonlyArray<Open>, ask: (result: Reached) => void): Reached => {
  const started = performance.now()
  const result = reached()
  ask(result)
  console.log(
    `stages reached: ${[...result.stages].sort().join(', ')}; refusals the document leaves unnamed: ${JSON.stringify([...result.unstated])}`,
  )
  const { found } = result.tally
  for (const each of open)
    expect(found.some(each.is), `"${each.name}" no longer reproduces: drop it`).toBe(true)
  const unknown = found.filter(each => !open.some(({ is }) => is(each)))
  console.log(
    open.map(each => `${found.filter(each.is).length} x ${each.name} (${each.tracked})`).join('\n'),
  )
  expectAgreement(
    row,
    scope,
    { ...result.tally, found: unknown },
    performance.now() - started,
    [],
    [reader],
  )
  return result
}

/**
 * A sweep of steps, each class of its disagreements named in one of two closed
 * lists: `covered`, where an answer covers the start and the input (`covers`),
 * and `outside`, where none does. A class in one says nothing of the other's
 * cases, and one no case is found of fails in either.
 */
const sweepSteps = (
  row: string,
  open: { readonly covered: ReadonlyArray<Open>; readonly outside: ReadonlyArray<Open> },
  ask: (result: Reached) => void,
): Reached => {
  const within = (isCovered: boolean, classes: ReadonlyArray<Open>): ReadonlyArray<Open> =>
    classes.map(each => ({
      ...each,
      name: `${each.name}, ${isCovered ? 'covered' : 'outside every answer'}`,
      is: found => found.admitted === isCovered && each.is(found),
    }))
  return sweep(row, [...within(true, open.covered), ...within(false, open.outside)], ask)
}

describe('the reference agrees with the specification step on every small input', () => {
  it(`absence, a written value and the step's stages, within scope ${scope.name}`, () => {
    const open = { covered: [storedSurrogate], outside: [storedSurrogate, optionAtUnknown] }
    sweepSteps("absence and the step's stages, against the specification", open, result =>
      askSmall(result, [
        ...smallSteps(scope.schemaSize),
        ...refusalSteps(),
        ...portableSteps(),
        ...undeclaredKeySteps(),
      ]),
    )
  }, 600_000)

  it(`the stages those steps have none of, within scope ${scope.name}`, () => {
    const { stages } = sweepSteps(
      'supplied values, emits, variants and carried Schemas, against the specification',
      { covered: [], outside: [] },
      askStages,
    )
    // Every outcome §6 names for plain data, so no stage agrees by never being asked.
    expect([...stages].sort()).toEqual([
      'Evaluation',
      'Guard',
      'GuardRefused',
      'Input',
      'Invalid',
      'State',
      'Supplied',
      'Unwritable',
      'committed',
      'unchanged',
    ])
  }, 600_000)

  it.each([
    [
      'read forms',
      [nestedSurrogate, optionAtExact],
      () => readFormFamilies(scope.schemaSize, scope.valueSize),
    ],
    [
      'refusal and its order',
      [optionAtExact],
      () => refusalFamilies(scope.schemaSize, scope.valueSize),
    ],
    ['numeric and text portability', [optionAtExact], () => portabilityFamilies(scope.valueSize)],
  ] as const)(
    `%s, as terms, within scope ${scope.name}`,
    (row, open, families) => {
      sweep(`${row}, as terms, against the specification`, open, result =>
        askTerms(result, families()),
      )
    },
    600_000,
  )
})
