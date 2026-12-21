import { Option, Result, type Schema, SchemaAST } from 'effect'
import { absenceOf } from '../absence.js'
import { sameAst } from '../migrationAst.js'
import * as Node from '../node.js'
import { evalNode } from '../ops/eval.js'
import { textChecksOf } from '../ops/textChecks.js'
import * as Path from '../path.js'
import { setListOf } from '../pathSchema.js'
import { isPlainObject } from '../plain.js'
import { rebuiltType } from '../schemaRebuild.js'
import type { Transition, TransitionEnv } from '../transition.js'
import type { WrittenStage } from '../transitionShape.js'
import { stepWith, Why } from '../transitionStep.js'
import * as Verdict from '../verdict.js'
import { effectOption } from '../loweredOption.js'
import {
  checkOfType,
  holdsOnlyDeclared,
  type Leaf,
  walk,
  WholeFailure,
  type WholeCheck,
} from '../wholeCheck.js'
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

const fallbackNumbers = (
  state: AbstractState,
  key: string,
  field: FieldInfo,
): ReadonlyArray<number> => {
  const id = state.varIndex.get(key)
  const interval = id === undefined ? field.interval : state.zone.intervalOf(id)
  const lo = field.isInt ? Math.ceil(interval.lo) : interval.lo
  const hi = field.isInt ? Math.floor(interval.hi) : interval.hi
  return [1, -1, 2, -2, 3, -3].filter(n => n >= lo && n <= hi)
}

const textSamples = (
  state: AbstractState,
  key: string,
  member: SchemaAST.AST | undefined,
): ReadonlyArray<unknown> => {
  const minLength =
    member !== undefined && SchemaAST.isString(member) ? textChecksOf(member).minLength : 0
  const base =
    minLength > 0 && minLength <= 64 ? ['a'.repeat(minLength), 'b'.repeat(minLength)] : ['', 'a']
  const raw = state.eqFacts.has(key) ? [state.eqFacts.get(key), ...base] : base
  const excluded = state.neqFacts.get(key)
  const deduped = [...new Set(raw)]
  return excluded === undefined
    ? deduped
    : deduped.filter(value => !excluded.has(Node.textIdentity(value)))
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
  if (field.kind === 'text') return textSamples(state, key, present[0])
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
    if (SchemaAST.isString(member)) return textSamples(state, key, member)
    if (SchemaAST.isNumber(member)) {
      const branch = new Map<string, FieldInfo>()
      collectFields(member, field.segments, branch)
      const info = branch.get(key)
      return info === undefined ? [] : numbers(state, key, info)
    }
    if (SchemaAST.isBoolean(member)) return [true, false]
    if (SchemaAST.isLiteral(member)) return [member.literal]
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
    const raw = samples(state, field, fields, key, present)
    const wrap = (values: ReadonlyArray<unknown>) => (forms.none ? values.map(Option.some) : values)
    const fieldType = segments.length > 0 ? rebuiltType(field.ast) : undefined
    const accept = (values: ReadonlyArray<unknown>) =>
      fieldType === undefined
        ? values
        : values.filter(value => Result.isSuccess(checkOfType(fieldType, value)))
    let filtered = accept(wrap(raw))
    if (filtered.length === 0 && field.kind === 'number') {
      filtered = accept(wrap(fallbackNumbers(state, key, field)))
    }
    choices.push(...filtered.slice(0, limit - choices.length))
  }
  return choices
}

/** A replayed counterexample, each value it holds named by its path, as the solver names a model's. */
export type Witness = Readonly<Record<string, unknown>>

/** `value` as a witness: a plain record named through its fields, any other value by its own path. */
const witnessOf = (value: unknown): Witness => {
  const named: Record<string, unknown> = {}
  const walk = (at: ReadonlyArray<string>, held: unknown): void => {
    const keys = isPlainObject(held) ? Object.keys(held) : []
    if (!isPlainObject(held) || keys.length === 0) {
      named[Path.format(at)] = held
      return
    }
    for (const key of keys) walk([...at, key], held[key])
  }
  walk([], value)
  return named
}

/**
 * `verdict`, its `False` carrying the counterexample `replay` finds; `Unknown`
 * where the checker refuted over its approximation and replays none.
 */
export const replayFalse = (
  verdict: Verdict.Verdict<never>,
  replay: () => Option.Option<unknown>,
): Verdict.Verdict<Witness> => {
  if (!Verdict.isFalse(verdict)) return verdict
  return Option.match(replay(), {
    onSome: found => Verdict.False(Option.some(witnessOf(found))),
    onNone: () => {
      const detail =
        'the checker refuted over its approximation and replayed no admitted counterexample'
      return Verdict.Unknown(detail, Option.some({ kind: 'unreplayed', detail }))
    },
  })
}

/**
 * `False` carrying the counterexample `replay` finds, or `verdict` unchanged
 * where none replays: unlike `replayFalse`, a candidate refutation (such as a
 * conditional write with a reachable breaking branch under a refusable
 * condition) stays its original `Unknown` when no witness is found.
 */
export const replayCandidate = (
  verdict: Verdict.Verdict<never>,
  replay: () => Option.Option<unknown>,
): Verdict.Verdict<Witness> => {
  const found = replay()
  return Option.isSome(found) ? Verdict.False(Option.some(witnessOf(found.value))) : verdict
}

/**
 * The domain of every answer the checker and the provers give, as `schema`'s
 * whole check: a value `Schema.is` admits that is plain data in its declared
 * form, with no accessor, no cycle, no hole in a list, no Effect `Option`
 * where the Schema declares none, and no key the Schema does not declare.
 * Evaluation refuses the first four by name; an undeclared key is not part
 * of the declared form, though evaluation reads it (equality compares it).
 * A `True` is claimed of no value outside it, and a witness is one inside it.
 */
const domainCheck = (schema: Schema.Top): WholeCheck => {
  const type = rebuiltType(schema.ast)
  return value => {
    const checked = checkOfType(type, value)
    return Result.isSuccess(checked) && !declaredForm(type, checked.success)
      ? Result.fail(WholeFailure.Invalid({ at: [] }))
      : checked
  }
}

/** Whether `copy`, which the whole check of `type` passed, holds no undeclared key and no undeclared Effect `Option`. */
const declaredForm = (type: SchemaAST.AST, copy: unknown): boolean =>
  holdsOnlyDeclared(type, copy) && Result.isSuccess(walk(type, copy, noUndeclaredOption))

/**
 * Whether `value`, a copy the whole check made (plain data), is or holds an
 * Effect `Option` at any depth, known by the recogniser the `'value'` read
 * refuses one by (`heldAt`).
 */
const holdsAnOption = (value: unknown): boolean => {
  if (typeof value !== 'object' || value === null) return false
  if (effectOption(value) !== undefined) return true
  if (Array.isArray(value)) return value.some(holdsAnOption)
  return isPlainObject(value) && Object.values(value).some(holdsAnOption)
}

/** A place the walk does not go into (`Unknown`, `Any`, `object`) declares no Option, so holds none. */
const noUndeclaredOption: Leaf = value =>
  holdsAnOption(value) ? Result.fail(WholeFailure.Invalid({ at: [] })) : Result.void

/**
 * Whether `value` is one a reader's answer covers: admitted by `Schema.is`
 * and plain data in its declared form, with no accessor, no cycle, no hole
 * in a list, no Effect `Option` where `schema` declares none, and no key it
 * does not declare. A checker's `True` holds of every such value, and the
 * counterexample its `False` carries is one.
 */
export const covers = <S extends Schema.Top>(schema: S) => {
  const check = domainCheck(schema)
  return (value: unknown): value is S['Type'] => Result.isSuccess(check(value))
}

const invalid = (check: WholeCheck, value: unknown): boolean => {
  const checked = check(value)
  return Result.isFailure(checked) && checked.failure._tag === 'Invalid'
}

/**
 * Whether a value a replay gave (a step's state after, an emitted record, a
 * migrated value) is outside `schema`'s domain for certain: refused as
 * `Invalid`, not by a check that could not finish. Such a value is a
 * counterexample to a claim that the result is one of `schema`'s.
 */
export const outside = (schema: Schema.Top) => {
  const check = domainCheck(schema)
  return (value: unknown): boolean => invalid(check, value)
}

const admits = (check: Option.Option<WholeCheck>, value: unknown): boolean =>
  !Option.exists(check, test => Result.isFailure(test(value)))

/** The ids of the custom operations `node` calls that `foreign` holds no implementation of. */
const unheld = (node: Node.Node, foreign: AbstractState['foreign']): ReadonlySet<string> => {
  const ids = new Set<string>()
  const visit = (each: Node.Node): void =>
    Node.$match(each, {
      Lit: () => {},
      Path: () => {},
      Opaque: () => {},
      Rows: rows => Node.rowsBody(rows).forEach(visit),
      If: ({ cond, then, otherwise }) => [cond, then, otherwise].forEach(visit),
      Match: ({ on, cases, otherwise }) =>
        [on, ...cases.map(([, arm]) => arm), ...Option.toArray(otherwise)].forEach(visit),
      Call: ({ op, args }) => {
        if (Node.isForeign(op) && !Object.hasOwn(foreign, Node.foreignName(op))) ids.add(op.id)
        args.forEach(visit)
      },
    })
  visit(node)
  return ids
}

/**
 * Whether `goal` is not true at a value of the domain: false, null or
 * refused, whatever the refusal, but one for an operation this host holds no
 * implementation of, which says nothing of the value.
 */
const doesNotHold = (state: AbstractState, goal: Node.Node) => {
  const hostLacks = unheld(goal, state.foreign)
  return (value: unknown): boolean =>
    value !== true &&
    !(Node.isRefusal(value) && value.reason === 'unsupported' && hostLacks.has(value.at))
}

export const invariantCounterexample = (
  state: AbstractState,
  schema: Schema.Top,
  assume: ReadonlyArray<Node.Node>,
  goal: Node.Node,
): Option.Option<unknown> => {
  const check = domainCheck(schema)
  const fails = doesNotHold(state, goal)
  for (const value of candidates(state, [])) {
    if (
      Result.isSuccess(check(value)) &&
      assume.every(node => evalNode(node, value, state.foreign) === true) &&
      fails(evalNode(goal, value, state.foreign))
    )
      return Option.some(value)
  }
  return Option.none()
}

/** The first step environment of the domain `refutes` holds of. */
const stepCounterexample = <S, I, Emit, Sup>(
  state: AbstractState,
  schema: Schema.Top,
  transition: Transition<S, I, Emit, Sup>,
  refutes: (env: TransitionEnv<unknown, unknown, unknown>, check: WholeCheck) => boolean,
): Option.Option<TransitionEnv<unknown, unknown, unknown>> => {
  const check = domainCheck(schema)
  const bound = Option.filter(transition.stateSchema, bound => bound !== schema)
  const boundCheck = Option.map(bound, domainCheck)
  const keeps = transition.keeps
  for (const [value, input, supplied] of combinations([
    candidates(state, ['state']),
    Option.isSome(transition.inputSchema) ? candidates(state, ['input']) : [{}],
    Option.isSome(transition.suppliedSchema) ? candidates(state, ['supplied']) : [{}],
  ])) {
    const env = { state: value, input, supplied }
    if (
      Result.isSuccess(check(value)) &&
      admits(boundCheck, value) &&
      admits(keeps.input, input) &&
      admits(keeps.supplied, supplied) &&
      refutes(env, check)
    )
      return Option.some(env)
  }
  return Option.none()
}

const replayStep = <S, I, Emit, Sup>(
  state: Pick<AbstractState, 'foreign'>,
  transition: Transition<S, I, Emit, Sup>,
  candidate: TransitionEnv<unknown, unknown, unknown>,
) => {
  // cast: admitted by the transition's own checks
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
  let valueRefused = false
  const result = stepWith(
    (node, at) => {
      const value = evalNode(node, at, state.foreign)
      if (Node.isRefusal(value)) valueRefused = true
      return value
    },
    watched,
    env.state,
    env.input,
    env.supplied,
  )
  return { result, invalidOutput, valueRefused }
}

type InvalidWhy = Extract<Why, { readonly _tag: 'Invalid' }>

/** Discriminated concrete replay outcome of a transition step against `schema`. */
export type ObservedStep =
  | { readonly kind: 'ok' | 'outside-schema'; readonly next: unknown }
  | {
      readonly kind: 'written-schema' | 'carried-owner'
      readonly candidate: unknown
      readonly why: InvalidWhy
    }
  | { readonly kind: 'write-hold' | 'bound-write-hold' | 'eval-refusal'; readonly why: InvalidWhy }
  | { readonly kind: 'other-refusal'; readonly why: Why }

/** Shared concrete transition replay observer for `Abstract` and `Prove`. */
export const observeTransitionStep = <S, I, Emit, Sup>(
  schema: Schema.Top,
  transition: Transition<S, I, Emit, Sup>,
  env: TransitionEnv<unknown, unknown, unknown>,
  state: Pick<AbstractState, 'foreign'> = { foreign: {} },
  check: WholeCheck = domainCheck(schema),
): ObservedStep => {
  const { result, invalidOutput, valueRefused } = replayStep(state, transition, env)
  if (Result.isSuccess(result)) {
    const next = result.success.state
    return invalid(check, next) ? { kind: 'outside-schema', next } : { kind: 'ok', next }
  }
  const { why } = result.failure
  if (!Why.$is('Invalid')(why)) return { kind: 'other-refusal', why }
  if (Option.isSome(invalidOutput)) {
    return invalid(check, invalidOutput.value)
      ? { kind: 'written-schema', candidate: invalidOutput.value, why }
      : { kind: 'carried-owner', candidate: invalidOutput.value, why }
  }
  const isOwnHold = (): boolean => {
    return Option.isSome(invalidOutput)
      ? false
      : Why.$is('Invalid')(result.failure.why) &&
          Option.exists(transition.stateSchema, bound => bound === schema) &&
          !valueRefused
  }
  if (isOwnHold()) return { kind: 'write-hold', why }
  if (valueRefused) return { kind: 'eval-refusal', why }
  return Option.exists(transition.stateSchema, b => b !== schema && sameAst(b.ast, schema.ast))
    ? { kind: 'write-hold', why }
    : { kind: 'bound-write-hold', why }
}

export const transitionCounterexample = <S, I, Emit, Sup>(
  state: AbstractState,
  schema: Schema.Top,
  transition: Transition<S, I, Emit, Sup>,
): Option.Option<unknown> =>
  stepCounterexample(state, schema, transition, (env, check) => {
    const { kind } = observeTransitionStep(schema, transition, env, state, check)
    return kind === 'outside-schema' || kind === 'written-schema' || kind === 'write-hold'
  })

export const goalCounterexample = <S, I, Emit, Sup>(
  state: AbstractState,
  schema: Schema.Top,
  transition: Transition<S, I, Emit, Sup>,
  assume: ReadonlyArray<Node.Node>,
  goal: Node.Node,
): Option.Option<unknown> => {
  const fails = doesNotHold(state, goal)
  return stepCounterexample(state, schema, transition, env => {
    if (!assume.every(node => evalNode(node, env, state.foreign) === true)) return false
    const { result } = replayStep(state, transition, env)
    return (
      Result.isSuccess(result) &&
      fails(evalNode(goal, { ...env, next: result.success.state }, state.foreign))
    )
  })
}
