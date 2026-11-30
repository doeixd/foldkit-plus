/**
 * The Tier 3 check of one step of a transition and of a function's result,
 * apart from `check.ts` (whose every export is public) so the prover can read
 * which facts of the state or result Schema it could not show.
 */
import { Option, Result, Schema } from 'effect'
import * as Expr from '../expr.js'
import * as Node from '../node.js'
import { notOp } from '../ops/bool.js'
import { isNullOp } from '../ops/null.js'
import * as Path from '../path.js'
import type { Transition } from '../transition.js'
import * as Verdict from '../verdict.js'
import { afterWrites, type Write } from './afterWrites.js'
import { collectFields, pathKey, type FieldInfo } from './fields.js'
import { normalize } from './normalize.js'
import { AbstractState } from './state.js'
import { kleeneAnd, proved } from './support.js'

/** A read no checker can see into: part of a value the transition wrote as a whole. */
const unreadable = (segments: ReadonlyArray<string>): Node.Node =>
  Node.Opaque({
    name: `written:${Path.format(segments)}`,
    reads: Option.none(),
    run: () => null,
  })

/** `node` over the state the writes leave; a read it cannot follow is one no checker sees into. */
export const afterWritesRead = (node: Node.Node, writes: ReadonlyArray<Write>): Node.Node =>
  afterWrites(node, writes, unreadable)

/** The rules of `schema`, read under `under`. */
export const rulesUnder = (
  schema: Schema.Top,
  under: ReadonlyArray<string>,
): ReadonlyArray<Node.Node> => Expr.rulesOf(schema).map(rule => Node.prefix(rule.expr.node, under))

/**
 * `verdict`, except that a refutation by a state that left out an assumption
 * is `Unknown`: the counterexample may be one the dropped rule excludes. A
 * proof stays one, since it holds with fewer assumptions.
 */
export const unlessDropped = (state: AbstractState, verdict: Verdict.Verdict<never>) => {
  const [first] = state.dropped
  return first === undefined || !Verdict.isFalse(verdict)
    ? verdict
    : Verdict.Unknown(
        `refuted only without the rule it could not read: ${first.detail}`,
        Option.some(first),
      )
}

/**
 * What a step of `transition` from a state `stateSchema` admits lets the
 * checker assume: the rules of the state, the input and the supplied values,
 * the guard, `extra`, and that no written value was refused. `goals` are
 * collected into the state's terms. None where the assumptions contradict,
 * so no step is taken.
 */
export const stepState = <S extends Schema.Top, I, Emit, Sup>(
  stateSchema: S,
  transition: Transition<S['Type'], I, Emit, Sup>,
  extra: ReadonlyArray<Node.Node>,
  goals: (
    writes: ReadonlyArray<Write>,
    preInvariants: ReadonlyArray<Node.Node>,
  ) => ReadonlyArray<Node.Node>,
  reader?: Expr.ReaderOptions,
) => {
  const fields = new Map<string, FieldInfo>()
  collectFields(stateSchema.ast, ['state'], fields)
  const preInvariants = rulesUnder(stateSchema, ['state'])

  const otherInvariants: Array<Node.Node> = []
  const slices: ReadonlyArray<readonly [string, Option.Option<Schema.Top>]> = [
    ['input', transition.inputSchema],
    ['supplied', transition.suppliedSchema],
  ]
  for (const [slice, schema] of slices) {
    if (Option.isNone(schema)) continue
    collectFields(schema.value.ast, [slice], fields)
    otherInvariants.push(...rulesUnder(schema.value, [slice]))
  }

  const writes: ReadonlyArray<Write> = transition.writes.map(eq => ({
    target: eq.target,
    value: normalize(eq.value.node),
  }))
  const postGoals = goals(writes, preInvariants).map(normalize)
  // A write under a field that holds no value refuses the step, so a step
  // taken has a value at every proper prefix of every target.
  const parentsPresent = writes.flatMap(({ target }) =>
    target.slice(0, -1).flatMap((_, at) => {
      const segments = ['state', ...target.slice(0, at + 1)]
      return fields.get(pathKey(segments))?.nullable === true
        ? [
            Node.Call({
              op: notOp,
              args: [
                Node.Call({ op: isNullOp, args: [Node.Path({ segments, ast: Option.none() })] }),
              ],
            }),
          ]
        : []
    }),
  )
  const hypotheses = [
    ...preInvariants,
    ...otherInvariants,
    transition.when.node,
    ...parentsPresent,
    ...extra,
  ].map(normalize)
  const state = new AbstractState(
    [...hypotheses, ...postGoals, ...writes.map(write => write.value)],
    fields,
    undefined,
    reader,
  )
  for (const hypothesis of hypotheses) state.assume(hypothesis)
  // A write whose value is refused refuses the transition, so no state follows it.
  for (const write of writes) state.assumeEvaluated(write.value)
  return { state, fields, writes, postGoals, reachable: state.propagate() }
}

/** `Unknown` for a check no reader reads, on a whole the value is written within or over. */
const unreadGap = (
  state: AbstractState,
  check: Expr.UnreadCheck,
  root: ReadonlyArray<string>,
): Verdict.Verdict<never> =>
  state.gap(
    `the check "${check.describe}" on "${Path.format([...root, ...check.at])}" is one no reader can read, and a value is written within it`,
    check.describe,
  )

/**
 * Whether `value` is one the field at `written` takes, recording in
 * `state.gaps` each fact of the Schema no reader can show. `unread` are the
 * checks of the Schema whose root is `root`. A failure is the answer of the
 * whole check: the field has no Schema, or a struct is copied from a path
 * that may be null.
 */
const fitsAt = (
  state: AbstractState,
  fields: ReadonlyMap<string, FieldInfo>,
  unread: ReadonlyArray<Expr.UnreadCheck>,
  root: ReadonlyArray<string>,
  written: ReadonlyArray<string>,
  value: Node.Node,
): Result.Result<Verdict.Verdict<never>, Verdict.Verdict<never>> => {
  const whole = fields.get(pathKey(written))
  if (whole === undefined) {
    return Result.fail(Verdict.Unknown(`no Schema for "${Path.format(written)}"`))
  }
  const inside = Array.from(fields.values()).filter(
    info =>
      info.kind !== 'struct' &&
      Path.isPrefix(written, info.segments) &&
      info.segments.length > written.length,
  )
  if (inside.length === 0 || !Node.$is('Path')(value)) {
    return Result.succeed(state.fits(value, whole))
  }
  // A struct written from a path: each field takes the field of the same name.
  if (!whole.nullable && !state.hasValue(value)) {
    return Result.fail(Verdict.Unknown(`"${Path.format(value.segments)}" may be null`))
  }
  let verdict: Verdict.Verdict<never> = proved('zone')
  for (const info of inside) {
    const part = Node.Path({
      segments: [...value.segments, ...info.segments.slice(written.length)],
      ast: Option.none(),
    })
    verdict = kleeneAnd(verdict, state.fits(part, info))
  }
  // Field by field leaves out a check on a struct at or under the target.
  for (const check of unread) {
    const at = [...root, ...check.at]
    if (Path.isPrefix(written, at) && fields.get(pathKey(at))?.kind === 'struct') {
      verdict = kleeneAnd(verdict, unreadGap(state, check, root))
    }
  }
  return Result.succeed(verdict)
}

/**
 * The first fact of `schema` that Tier 3 cannot show of `value` (a check it
 * cannot read, a union member, a finite number, an integer), where the
 * parameters `paramsSchema` admits and each of `given` hold: none where it
 * shows the value fits, refutes it, or no parameters reach it. `value` reads
 * the parameters under `params`. The solver reads a Schema no further, so
 * `Prove.fn` does not prove past one.
 */
export const resultGap = (
  paramsSchema: Schema.Top,
  given: ReadonlyArray<Node.Node>,
  value: Node.Node,
  schema: Schema.Top,
): Option.Option<Verdict.Verdict<never>> => {
  const fields = new Map<string, FieldInfo>()
  collectFields(paramsSchema.ast, ['params'], fields)
  collectFields(schema.ast, ['result'], fields)
  const hypotheses = [...rulesUnder(paramsSchema, ['params']), ...given].map(normalize)
  const result = normalize(value)
  const state = new AbstractState([...hypotheses, result], fields)
  for (const hypothesis of hypotheses) state.assume(hypothesis)
  // A refused result is the definedness goal's to find, so the fit is asked of one that is not.
  state.assumeEvaluated(result)
  if (!state.propagate()) return Option.none()
  const { unread } = Expr.rulesOfExact(schema)
  const firstGap = () => Option.fromUndefinedOr(state.gaps[0])
  return Result.match(fitsAt(state, fields, unread, ['result'], ['result'], result), {
    onFailure: Option.some,
    // A refutation is the solver's to find a witness of.
    onSuccess: verdict =>
      Verdict.match(verdict, { True: firstGap, False: () => Option.none(), Unknown: firstGap }),
  })
}

/**
 * The verdict of `checkTransition`, with each fact of the state Schema it
 * could not show (a check it cannot read on what a write changes, a union
 * member, a finite number): none where it is `True`. The prover reads a
 * Schema no further, so it does not prove past one. An `Unknown` names the
 * first of them where there is one.
 */
export const checkTransitionGaps = <S extends Schema.Top, I, Emit, Sup>(
  stateSchema: S,
  transition: Transition<S['Type'], I, Emit, Sup>,
  options?: Expr.ReaderOptions,
): {
  readonly verdict: Verdict.Verdict<never>
  readonly gaps: ReadonlyArray<Verdict.Verdict<never>>
} => {
  const { state, fields, writes, postGoals, reachable } = stepState(
    stateSchema,
    transition,
    [],
    (writes, preInvariants) => preInvariants.map(inv => afterWritesRead(inv, writes)),
    options,
  )
  const done = (verdict: Verdict.Verdict<never>) => {
    const [gap] = state.gaps
    return {
      verdict: gap !== undefined && Verdict.isUnknown(verdict) ? gap : verdict,
      gaps: state.gaps,
    }
  }
  if (!reachable) return done(proved('zone'))

  const { unread } = Expr.rulesOfExact(stateSchema)
  let overall: Verdict.Verdict<never> = proved('zone')
  for (const { target, value } of writes) {
    // A check on a whole above the write sees the written value among its parts.
    for (const check of unread) {
      if (check.at.length < target.length && Path.isPrefix(check.at, target)) {
        overall = kleeneAnd(overall, unreadGap(state, check, ['state']))
      }
    }
    const fit = fitsAt(state, fields, unread, ['state'], ['state', ...target], value)
    if (Result.isFailure(fit)) return done(fit.failure)
    overall = kleeneAnd(overall, fit.success)
    if (Verdict.isFalse(overall)) return done(unlessDropped(state, overall))
  }
  for (const goal of postGoals) {
    overall = kleeneAnd(overall, state.entails(goal))
    if (Verdict.isFalse(overall)) break
  }
  return done(unlessDropped(state, overall))
}
