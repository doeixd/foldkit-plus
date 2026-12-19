import { Option, Result, type Schema, SchemaAST } from 'effect'
import { absenceOf } from '../absence.js'
import * as Node from '../node.js'
import { evalNode } from '../ops/eval.js'
import { setListOf } from '../pathSchema.js'
import { rebuiltType } from '../schemaRebuild.js'
import type { Transition, TransitionEnv } from '../transition.js'
import type { WrittenStage } from '../transitionShape.js'
import { stepWith, Why } from '../transitionStep.js'
import * as Verdict from '../verdict.js'
import { checkOfType, type WholeCheck } from '../wholeCheck.js'
import { collectFields, pathKey, type FieldInfo } from './fields.js'
import { literalsLeft } from './matches.js'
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

const records = (
  state: AbstractState,
  segments: ReadonlyArray<string>,
  member: SchemaAST.Objects,
  fields: ReadonlyMap<string, FieldInfo>,
) => {
  if (member.indexSignatures.length > 0) return []
  const keys: Array<string> = []
  const choices: Array<ReadonlyArray<unknown>> = []
  for (const { name } of member.propertySignatures) {
    if (typeof name !== 'string') return []
    keys.push(name)
    choices.push(candidates(state, [...segments, name], fields))
  }
  return Array.from(combinations(choices), row =>
    Object.fromEntries(
      keys.flatMap((name, index) => (row[index] === omitted ? [] : [[name, row[index]]])),
    ),
  )
}

const samples = (
  state: AbstractState,
  field: FieldInfo,
  fields: ReadonlyMap<string, FieldInfo>,
  key: string,
  present: ReadonlyArray<SchemaAST.AST>,
): ReadonlyArray<unknown> => {
  if (field.kind === 'text') {
    return state.eqFacts.has(key) ? [state.eqFacts.get(key), '', 'a'] : ['', 'a']
  }
  if (state.eqFacts.has(key)) return [state.eqFacts.get(key)]
  const literals = Option.orElse(literalsLeft(state, key), () => field.literals)
  if (Option.isSome(literals)) return literals.value
  if (field.kind === 'number') return numbers(state, key, field)
  const groups = present.map((member): ReadonlyArray<unknown> => {
    if (SchemaAST.isObjects(member)) {
      if (present.length === 1) return records(state, field.segments, member, fields)
      const branch = new Map<string, FieldInfo>()
      collectFields(member, field.segments, branch)
      return records(state, field.segments, member, branch)
    }
    if (SchemaAST.isArrays(member) && member.elements.length === 0) return [[]]
    if (Option.isSome(setListOf(member))) return [new Set()]
    return []
  })
  if (groups.length <= 1) return groups[0] ?? []

  // One large member must leave room for the first candidate of the other members.
  const values: Array<unknown> = []
  for (let index = 0; values.length < limit; index++) {
    const count = values.length
    for (const group of groups) {
      if (index < group.length) values.push(group[index])
      if (values.length === limit) return values
    }
    if (values.length === count) break
  }
  return values
}

/** Build a bounded sample of shapes. The whole check still decides admission. */
const candidates = (
  state: AbstractState,
  segments: ReadonlyArray<string>,
  fields: ReadonlyMap<string, FieldInfo> = state.fields,
): ReadonlyArray<unknown> => {
  const key = pathKey(segments)
  const field = fields.get(key)
  if (field === undefined) return []
  const { present, forms } = absenceOf(field.ast)
  const isNull = state.nullFacts.get(key)
  const choices: Array<unknown> = []
  if (isNull !== false) {
    if (forms.omitted) choices.push(omitted)
    if (forms.null) choices.push(null)
    if (forms.undefined || present.some(SchemaAST.isVoid)) choices.push(undefined)
    if (forms.none) choices.push(Option.none())
  }
  if (isNull !== true) {
    const values = samples(state, field, fields, key, present).slice(0, limit - choices.length)
    choices.push(...(forms.none ? values.map(Option.some) : values))
  }
  return choices
}

export const replayFalse = (
  verdict: Verdict.Verdict<never>,
  replay: () => boolean,
): Verdict.Verdict<never> => {
  if (!Verdict.isFalse(verdict) || replay()) return verdict
  const detail =
    'the checker refuted over its approximation and replayed no admitted counterexample'
  return Verdict.Unknown(detail, Option.some({ kind: 'unreplayed', detail }))
}

const checkSchema = (schema: Schema.Top): WholeCheck => {
  const type = rebuiltType(schema.ast)
  return value => checkOfType(type, value)
}

const invalid = (check: WholeCheck, value: unknown): boolean => {
  const checked = check(value)
  return Result.isFailure(checked) && checked.failure._tag === 'Invalid'
}

const admits = (check: Option.Option<WholeCheck>, value: unknown): boolean =>
  !Option.exists(check, test => Result.isFailure(test(value)))

const doesNotHold = (value: unknown): boolean =>
  value !== true && !(Node.isRefusal(value) && value.reason === 'unsupported')

export const invariantCounterexample = (
  state: AbstractState,
  schema: Schema.Top,
  assume: ReadonlyArray<Node.Node>,
  goal: Node.Node,
): boolean => {
  const check = checkSchema(schema)
  return candidates(state, []).some(
    value =>
      Result.isSuccess(check(value)) &&
      assume.every(node => evalNode(node, value, state.foreign) === true) &&
      doesNotHold(evalNode(goal, value, state.foreign)),
  )
}

const stepCounterexample = <S, I, Emit, Sup>(
  state: AbstractState,
  schema: Schema.Top,
  transition: Transition<S, I, Emit, Sup>,
  refutes: (env: TransitionEnv<unknown, unknown, unknown>, check: WholeCheck) => boolean,
): boolean => {
  const check = checkSchema(schema)
  const bound = Option.filter(transition.stateSchema, bound => bound !== schema)
  const boundCheck = Option.map(bound, checkSchema)
  const keeps = transition.keeps
  for (const [value, input, supplied] of combinations([
    candidates(state, ['state']),
    Option.isSome(transition.inputSchema) ? candidates(state, ['input']) : [{}],
    Option.isSome(transition.suppliedSchema) ? candidates(state, ['supplied']) : [{}],
  ])) {
    if (
      Result.isSuccess(check(value)) &&
      admits(boundCheck, value) &&
      admits(keeps.input, input) &&
      admits(keeps.supplied, supplied) &&
      refutes({ state: value, input, supplied }, check)
    )
      return true
  }
  return false
}

/**
 * The reference step from `env`, and the state that reached the step's own
 * output check where that check refused it as `Invalid`. Only this step's
 * output check is watched: a step run inside one of its values refuses
 * before the output is checked.
 */
const replayStep = <S, I, Emit, Sup>(
  state: AbstractState,
  transition: Transition<S, I, Emit, Sup>,
  candidate: { readonly state: unknown; readonly input: unknown; readonly supplied: unknown },
) => {
  // cast: the candidate was admitted by the transition's own state, input and supplied checks (`stepCounterexample`)
  const env = candidate as TransitionEnv<S, I, Sup>
  let invalidOutput = Option.none<unknown>()
  const watched = Option.match(transition.keeps.written, {
    onNone: () => transition,
    onSome: (written): Transition<S, I, Emit, Sup> => ({
      ...transition,
      keeps: {
        ...transition.keeps,
        written: Option.some<WrittenStage>({
          ...written,
          check: (before, candidate, writes, given) => {
            const checked = written.check(before, candidate, writes, given)
            if (Result.isFailure(checked) && Why.$is('Invalid')(checked.failure.why)) {
              invalidOutput = Option.some(candidate)
            }
            return checked
          },
        }),
      },
    }),
  })
  const result = stepWith(
    (node, at) => evalNode(node, at, state.foreign),
    watched,
    env.state,
    env.input,
    env.supplied,
  )
  return { result, invalidOutput }
}

export const transitionCounterexample = <S, I, Emit, Sup>(
  state: AbstractState,
  schema: Schema.Top,
  transition: Transition<S, I, Emit, Sup>,
): boolean =>
  stepCounterexample(state, schema, transition, (env, check) => {
    const { result, invalidOutput } = replayStep(state, transition, env)
    return Result.isSuccess(result)
      ? invalid(check, result.success.state)
      : Option.exists(invalidOutput, candidate => invalid(check, candidate))
  })

export const goalCounterexample = <S, I, Emit, Sup>(
  state: AbstractState,
  schema: Schema.Top,
  transition: Transition<S, I, Emit, Sup>,
  assume: ReadonlyArray<Node.Node>,
  goal: Node.Node,
): boolean =>
  stepCounterexample(state, schema, transition, env => {
    if (!assume.every(node => evalNode(node, env, state.foreign) === true)) return false
    const { result } = replayStep(state, transition, env)
    return (
      Result.isSuccess(result) &&
      doesNotHold(evalNode(goal, { ...env, next: result.success.state }, state.foreign))
    )
  })
