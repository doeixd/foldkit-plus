import { Option, Result, Schema, SchemaAST } from 'effect'
import { absenceOf } from '../absence.js'
import { evalNode } from '../ops/eval.js'
import type * as Node from '../node.js'
import type { Transition, TransitionEnv } from '../transition.js'
import type { WrittenStage } from '../transitionShape.js'
import { stepWith, Why } from '../transitionStep.js'
import * as Verdict from '../verdict.js'
import { pathKey, type FieldInfo } from './fields.js'
import type { AbstractState } from './state.js'

const limit = 64
const omitted = Symbol()

const numbers = (state: AbstractState, key: string, field: FieldInfo): ReadonlyArray<number> => {
  const id = state.varIndex.get(key)
  const interval = id === undefined ? field.interval : state.zone.intervalOf(id)
  const lo = field.isInt ? Math.ceil(interval.lo) : interval.lo
  const hi = field.isInt ? Math.floor(interval.hi) : interval.hi
  if (lo > hi) return []
  const middle =
    Number.isFinite(lo) && Number.isFinite(hi) ? lo / 2 + hi / 2 : Math.max(lo, Math.min(0, hi))
  const points = [lo, hi, field.isInt ? Math.round(middle) : middle]
  // Small integer ranges can contain a solution missed by all three interval samples.
  if (field.isInt && hi - lo <= 16) {
    for (let offset = 1; offset < hi - lo; offset++) points.push(lo + offset)
  }
  return [...new Set(points.filter(Number.isFinite))]
}

function* combinations(choices: ReadonlyArray<ReadonlyArray<unknown>>) {
  if (choices.some(each => each.length === 0)) return
  const indexes = choices.map(() => 0)
  for (let count = 0; count < limit; count++) {
    yield choices.map((each, index) => each[indexes[index]!])
    let index = indexes.length - 1
    while (index >= 0 && indexes[index]! + 1 === choices[index]!.length) {
      indexes[index--] = 0
    }
    if (index < 0) return
    indexes[index] = indexes[index]! + 1
  }
}

/** Build only shapes the checker can read. The Schema still decides admission. */
const candidates = (
  state: AbstractState,
  segments: ReadonlyArray<string>,
): Option.Option<ReadonlyArray<unknown>> => {
  const key = pathKey(segments)
  const field = state.fields.get(key)
  if (field === undefined) return Option.none()
  const { present, forms } = absenceOf(field.ast)
  const head = present[0]
  let values: ReadonlyArray<unknown> = []
  if (Option.isSome(field.literals)) {
    values = field.literals.value
  } else if (field.kind === 'number') {
    values = numbers(state, key, field)
  } else if (field.kind === 'struct' && head !== undefined && SchemaAST.isObjects(head)) {
    if (head.indexSignatures.length > 0) return Option.none()
    const keys: Array<string> = []
    const choices: Array<ReadonlyArray<unknown>> = []
    for (const { name } of head.propertySignatures) {
      if (typeof name !== 'string') return Option.none()
      const child = candidates(state, [...segments, name])
      if (Option.isNone(child)) return Option.none()
      keys.push(name)
      choices.push(child.value)
    }
    values = Array.from(combinations(choices), row =>
      Object.fromEntries(
        keys.flatMap((name, index) => (row[index] === omitted ? [] : [[name, row[index]]])),
      ),
    )
  } else if (
    present.length > 0 &&
    !(present.length === 1 && head !== undefined && SchemaAST.isVoid(head))
  ) {
    return Option.none()
  }
  const choices: Array<unknown> = []
  if (forms.omitted) choices.push(omitted)
  if (forms.null) choices.push(null)
  if (forms.undefined || (head !== undefined && SchemaAST.isVoid(head))) choices.push(undefined)
  if (forms.none) {
    choices.push(Option.none(), ...values.slice(0, limit - 1).map(Option.some))
  } else {
    choices.push(...values.slice(0, limit))
  }
  return Option.some(choices.slice(0, limit))
}

export const replayFalse = (
  verdict: Verdict.Verdict<never>,
  replay: () => boolean,
): Verdict.Verdict<never> => {
  if (!Verdict.isFalse(verdict)) return verdict
  try {
    if (replay()) return verdict
  } catch {
    // A Schema check or opaque term can throw while the reference runs.
  }
  const detail =
    'the checker refuted over its approximation and replayed no admitted counterexample'
  return Verdict.Unknown(detail, Option.some({ kind: 'unreplayed', detail }))
}

export const invariantCounterexample = (
  state: AbstractState,
  schema: Schema.Top,
  goal: Node.Node,
): boolean => {
  const values = candidates(state, [])
  if (Option.isNone(values)) return false
  const admitted = Schema.is(schema)
  return values.value.some(
    value => admitted(value) && evalNode(goal, value, state.foreign) === false,
  )
}

const stepCounterexample = <S, I, Emit, Sup>(
  state: AbstractState,
  schema: Schema.Top,
  transition: Transition<S, I, Emit, Sup>,
  refutes: (env: TransitionEnv<S, I, Sup>) => boolean,
): boolean => {
  if (
    Option.isNone(transition.stateSchema) ||
    Option.isNone(transition.inputSchema) ||
    Option.isNone(transition.suppliedSchema)
  )
    return false
  const before = candidates(state, ['state'])
  const input = candidates(state, ['input'])
  const supplied = candidates(state, ['supplied'])
  if (Option.isNone(before) || Option.isNone(input) || Option.isNone(supplied)) return false
  const admitted = Schema.is(schema)
  const boundState = Schema.is(transition.stateSchema.value)
  const acceptsInput = Schema.is(transition.inputSchema.value)
  const acceptsSupplied = Schema.is(transition.suppliedSchema.value)
  for (const [value, inputValue, suppliedValue] of combinations([
    before.value,
    input.value,
    supplied.value,
  ])) {
    if (
      admitted(value) &&
      boundState(value) &&
      acceptsInput(inputValue) &&
      acceptsSupplied(suppliedValue) &&
      refutes({ state: value, input: inputValue, supplied: suppliedValue })
    )
      return true
  }
  return false
}

export const transitionCounterexample = <S, I, Emit, Sup>(
  state: AbstractState,
  schema: Schema.Top,
  transition: Transition<S, I, Emit, Sup>,
): boolean => {
  const { written } = transition.keeps
  if (Option.isNone(written)) return false
  const admitted = Schema.is(schema)
  return stepCounterexample(state, schema, transition, env => {
    let invalidOutput = false
    const checked = {
      ...transition,
      keeps: {
        ...transition.keeps,
        written: Option.some<WrittenStage>({
          ...written.value,
          check: (before, candidate, writes, given) => {
            const result = written.value.check(before, candidate, writes, given)
            invalidOutput =
              Result.isFailure(result) &&
              Why.$is('Invalid')(result.failure.why) &&
              !admitted(candidate)
            return result
          },
        }),
      },
    }
    // An Invalid from evaluating a nested step does not identify this step's output.
    stepWith(
      (node, env) => evalNode(node, env, state.foreign),
      checked,
      env.state,
      env.input,
      env.supplied,
    )
    return invalidOutput
  })
}

export const goalCounterexample = <S, I, Emit, Sup>(
  state: AbstractState,
  schema: Schema.Top,
  transition: Transition<S, I, Emit, Sup>,
  assume: ReadonlyArray<Node.Node>,
  goal: Node.Node,
): boolean =>
  stepCounterexample(state, schema, transition, env => {
    if (!assume.every(node => evalNode(node, env, state.foreign) === true)) return false
    const result = stepWith(
      (node, env) => evalNode(node, env, state.foreign),
      transition,
      env.state,
      env.input,
      env.supplied,
    )
    return (
      Result.isSuccess(result) &&
      evalNode(goal, { ...env, next: result.success.state }, state.foreign) !== true
    )
  })
