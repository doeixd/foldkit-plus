import { Effect, Option, Result, Schema, SchemaAST } from 'effect'
import type { Slice } from '../abstract/check.js'
import {
  afterWrites,
  checkTransitionGaps,
  type Unfollowable,
  type Write,
} from '../abstract/readers.js'
import * as Expr from '../expr.js'
import * as Node from '../node.js'
import { notOp, orOp } from '../ops/bool.js'
import { inOp } from '../ops/eq.js'
import { coalesceOp, isNullOp } from '../ops/null.js'
import { isPortableRead } from '../ops/kind.js'
import type { TextChecks } from '../ops/textChecks.js'
import { gtOp, gteOp, ltOp, lteOp } from '../ops/ord.js'
import { lenOp } from '../ops/str.js'
import * as Path from '../path.js'
import type { ProveOptions } from '../prove.js'
import * as Transition from '../transition.js'
import * as Verdict from '../verdict.js'
import { readName, Unsupported } from './lower.js'
import { shapeOf, type PathInfo, type Shape } from './shape.js'
import { refute, type Proof, type SolverUnavailableError } from './solve.js'
import { at, holdsOf, type Replay } from './witness.js'

/** The prover's policy for a read it cannot follow after the writes: the proof is undecided. */
export const refuseUnfollowable: Unfollowable = (_, reason) => {
  throw new Unsupported(reason)
}

const call = (op: Node.Op, ...args: ReadonlyArray<Node.Node>): Node.Node => Node.Call({ op, args })
const lit = (value: unknown): Node.Node => Node.Lit({ value })

/**
 * What the checks on a text field ask of a written value, as goals: its
 * length, by `str.len`, which counts characters where a Schema counts UTF-16
 * units (one or two a character), so a maximum `m` is shown of `m / 2`
 * characters. A check no goal says (a pattern), or no NUL where the value
 * may hold one, leaves the proof undecided.
 */
const textFits = (checks: TextChecks, value: Node.Node): ReadonlyArray<Node.Node> => {
  if (!checks.modelled) throw new Unsupported('a check on text the solver does not model')
  const made = Node.$is('Call')(value) && value.op.returns === 'text'
  if (checks.nulFree && !made && !isPortableRead(value)) {
    throw new Unsupported('text that may hold a NUL written to a field that refuses one')
  }
  const length = call(lenOp, value)
  return [
    ...(checks.minLength > 0 ? [call(gteOp, length, lit(checks.minLength))] : []),
    ...(Number.isFinite(checks.maxLength)
      ? [call(lteOp, length, lit(Math.floor(checks.maxLength / 2)))]
      : []),
  ]
}

/**
 * What the state Schema asks of a written field beyond its rules: a field
 * that may not be null is not, and a bound or a set of literals declared
 * inside `NullOr` or `optional` (which no rule reads) holds of what is written.
 */
export const writtenFits = (
  info: PathInfo,
  value: Node.Node,
  shape: Shape,
): ReadonlyArray<Node.Node> => {
  const isNull = call(isNullOp, value)
  const bound = (op: Node.Op, limit: Option.Option<number>): ReadonlyArray<Node.Node> =>
    Option.match(limit, { onNone: () => [], onSome: at => [call(op, value, lit(at))] })
  const fits = [
    ...bound(gteOp, info.min),
    ...bound(lteOp, info.max),
    ...bound(gtOp, info.exclusiveMin),
    ...bound(ltOp, info.exclusiveMax),
    ...(info.sort === 'text' ? textFits(info.text, value) : []),
    ...(info.literals.length > 0 && info.sort !== 'other'
      ? [call(inOp, value, lit(info.literals))]
      : []),
  ]
  if (info.flags.length > 0) return fits.map(fit => call(orOp, isNull, fit))
  return mayBeNull(value, shape) ? [call(notOp, isNull), ...fits] : fits
}

/**
 * Refuses a write into a union field the solver cannot show fits: it models
 * a union as a token, so no goal says which member a written value is (a
 * number written into `Union(Int, String)` may be a fraction). A literal the
 * union admits, or a copy of a field of the same Schema, fits.
 */
const unionWrite = (info: PathInfo, value: Node.Node, shape: Shape): void => {
  if (!SchemaAST.isUnion(info.ast)) return
  const fits = Node.$match(value, {
    Lit: ({ value: written }) => Schema.is(Schema.make(info.ast))(written),
    Path: path => shape.paths.get(readName(path))?.ast === info.ast,
    Call: () => false,
    If: () => false,
    Match: () => false,
    Opaque: () => false,
    Rows: () => false,
  })
  if (!fits) {
    throw new Unsupported(
      `a write into the union "${Path.format(info.segments)}", whose members the solver does not tell apart`,
    )
  }
}

/** Whether `node` can be null, read off its form: an operator is null only of a null operand. */
const mayBeNull = (node: Node.Node, shape: Shape): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => value === null || value === undefined,
    Path: path =>
      Option.match(Option.fromUndefinedOr(shape.paths.get(readName(path))), {
        onNone: () => true,
        onSome: info => info.flags.length > 0,
      }),
    Call: ({ op, args }) => {
      if (Node.isForeign(op)) return true
      if (op.id === 'null.coalesce') return args.every(arg => mayBeNull(arg, shape))
      if (op.id === 'eq.among') {
        const candidates = args[1]
        const hasNullCandidate =
          candidates !== undefined &&
          Node.$is('Lit')(candidates) &&
          Array.isArray(candidates.value) &&
          candidates.value.some(item => item === null || item === undefined)
        return hasNullCandidate || mayBeNull(args[0]!, shape)
      }
      return (
        (op.nulls === 'strict' || op.id === 'bool.and' || op.id === 'bool.or') &&
        args.some(arg => mayBeNull(arg, shape))
      )
    },
    If: ({ cond, then, otherwise }) => [cond, then, otherwise].some(part => mayBeNull(part, shape)),
    Match: () => true,
    Opaque: () => true,
    Rows: () => true,
  })

export const proveTransition = <State, Input, Emit, Supplied>(
  stateSchema: Schema.Codec<State, unknown, unknown, unknown>,
  tr: Transition.Transition<State, Input, Emit, Supplied>,
  options: ProveOptions | undefined,
): Effect.Effect<
  { readonly verdict: Proof; readonly replay: Option.Option<Replay> },
  SolverUnavailableError
> => {
  const slices: Array<Slice> = [[['state'], stateSchema]]
  if (Option.isSome(tr.inputSchema)) slices.push([['input'], tr.inputSchema.value])
  // A supplied value is any its Schema admits: the proof holds for every time and id.
  if (Option.isSome(tr.suppliedSchema)) slices.push([['supplied'], tr.suppliedSchema.value])
  const ensuresOpt = tr.ensures
  const tier3 = checkTransitionGaps(stateSchema, tr)
  const synchronous = (verdict: Proof) => Effect.succeed({ verdict, replay: Option.none<Replay>() })
  if (Option.isNone(ensuresOpt) && Verdict.isTrue(tier3.verdict)) return synchronous(tier3.verdict)
  // What Tier 3 could not show of the state Schema the solver reads no better: its `True` would prove past it.
  const [gap] = tier3.gaps
  if (gap !== undefined && !Verdict.isFalse(tier3.verdict)) return synchronous(gap)
  const solved = solveTransition(stateSchema, tr, slices, tier3.refused, options)
  if (!Verdict.isFalse(tier3.verdict)) return solved
  // A decided `False` stands; the solver is asked only for a witness of it.
  return solved.pipe(
    Effect.map(found =>
      Verdict.isFalse(found.verdict) ? found : { ...found, verdict: tier3.verdict },
    ),
    Effect.catchTag('SolverUnavailableError', () => synchronous(tier3.verdict)),
  )
}

/**
 * The goal that `refused`, a term true where a value takes a case Tier 3
 * refutes (`AbstractState.refusedCases`), never holds. A null condition takes
 * no case, so null counts as not taken.
 */
export const neverTaken = (refused: Node.Node): Node.Node =>
  call(notOp, call(coalesceOp, refused, lit(false)))

/**
 * The solver's verdict on `tr`, Tier 3 aside: every rule and written field,
 * and `ensures`, after the writes, and that no write takes a case of
 * `refused` (the solver would prove the refused value fits).
 */
const solveTransition = <State, Input, Emit, Supplied>(
  stateSchema: Schema.Codec<State, unknown, unknown, unknown>,
  tr: Transition.Transition<State, Input, Emit, Supplied>,
  slices: ReadonlyArray<Slice>,
  refused: ReadonlyArray<Node.Node>,
  options: ProveOptions | undefined,
): Effect.Effect<
  { readonly verdict: Proof; readonly replay: Option.Option<Replay> },
  SolverUnavailableError
> => {
  const ensuresOpt = tr.ensures
  const shape = shapeOf(slices)
  const rules = Expr.refinementsOf(stateSchema).map(rule => Node.prefix(rule.node, ['state']))
  const writes: ReadonlyArray<Write> = tr.writes.map(write => ({
    target: write.target,
    value: write.value.node,
  }))
  const fits = (): ReadonlyArray<Node.Node> =>
    writes.flatMap(write =>
      Option.match(
        Option.fromUndefinedOr(shape.paths.get(Path.format(['state', ...write.target]))),
        {
          onNone: () => [],
          onSome: info => {
            unionWrite(info, write.value, shape)
            return writtenFits(info, write.value, shape)
          },
        },
      ),
    )

  const substituteNext = (node: Node.Node): Node.Node =>
    Node.substitutePaths(node, segments => {
      if (segments[0] !== 'next') return Option.none()
      return Option.some(
        afterWrites(
          Node.Path({ segments: ['state', ...segments.slice(1)], ast: Option.none() }),
          writes,
          refuseUnfollowable,
        ),
      )
    })

  let goals: ReadonlyArray<Node.Node>
  try {
    goals = [
      ...rules.map(rule => afterWrites(rule, writes, refuseUnfollowable)),
      ...fits(),
      ...refused.map(neverTaken),
      ...(Option.isSome(ensuresOpt) ? [substituteNext(ensuresOpt.value.node)] : []),
    ]
  } catch (error) {
    if (!(error instanceof Unsupported)) throw error
    return Effect.succeed({
      verdict: Verdict.Unknown(
        error.message,
        Option.some({ kind: 'unsupported', detail: error.message }),
      ),
      replay: Option.none(),
    })
  }

  let replayed = Option.none<Replay>()
  return Effect.map(
    refute(slices, [tr.when.node], goals, options, env => {
      const before = at(env, ['state']) as State
      const input = at(env, ['input']) as Input
      const supplied = (at(env, ['supplied']) ?? {}) as Supplied
      const stepped = Transition.run(
        tr as Transition.Transition<State, Input, Emit, unknown>,
        before,
        input,
        supplied,
      )
      if (Result.isFailure(stepped)) return false
      const schemaOk = Schema.is(stateSchema)(stepped.success)
      const ensuresOk = Option.match(ensuresOpt, {
        onNone: () => true,
        onSome: e => holdsOf(e.node, { state: before, input, supplied, next: stepped.success }),
      })
      if (schemaOk && ensuresOk) return false
      replayed = Option.some({ before, input, after: stepped.success })
      return true
    }),
    ({ verdict }) => ({ verdict, replay: replayed }),
  )
}
