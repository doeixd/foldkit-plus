/**
 * Prover for declarative migrations (`Prove.migration`, `Prove.roundTrip`,
 * `Prove.machineMigration`).
 *
 * Uses recursive `wellDefinedGoals` (never wrapping `rec.make` in `isNull`),
 * root-prefixed `recordFits` checking struct-level `Expr.rulesOfExact`,
 * `rebuilt(...)` slices, Tier 3 `resultFit` gap-safety, and replay of every
 * Z3 counterexample through `Migration.run`.
 */
import { Effect, Option, Result, Schema, SchemaAST } from 'effect'
import { nodeOf } from '../term.js'
import type { Slice } from '../abstract/check.js'
import {
  declaredUnder,
  heldRead,
  isRecordWrite,
  replaceReads,
  ResultFit,
  resultFit,
} from '../abstract/readers.js'
import { absenceOf } from '../build.js'
import * as Expr from '../expr.js'
import { substituteRoot } from '../migrationAst.js'
import { run as runMigration } from '../migrationRun.js'
import { MigrationRefused, type Migration, type ReversibleMigration } from '../migrationTypes.js'
import * as Node from '../node.js'
import { andOp, orOp } from '../ops/bool.js'
import { isOp } from '../ops/eq.js'
import { coalesceOp, isNullOp } from '../ops/optOps.js'
import { recordFields } from '../ops/rec.js'
import { explain, LowerUnsupportedError } from '../passes/error.js'
import * as Path from '../path.js'
import { withoutSlice } from '../readPlan.js'
import { keyedListOf, setListOf } from '../pathSchema.js'
import type { ProveOptions } from '../prove.js'
import { isRedactedLeafAst } from '../redactedFlow.js'
import { breaksClaim } from '../refusalClaims.js'
import { rebuilt } from '../schemaRebuild.js'
import * as Verdict from '../verdict.js'
import { mapOf, representationOf } from '../wholeCheckForms.js'
import { classFields } from '../classFields.js'
import { unionFits, writtenFits } from './fits.js'
import { snapshotProofRequest } from './evidence.js'
import { unsupported } from './lower.js'
import { shapeOf, type Shape } from './shape.js'
import { refute } from './refute.js'
import type { Proof, SolverUnavailableError } from './solve.js'
import {
  copyFits,
  neverTaken,
  recordFits,
  refuseUnfollowable,
  scalarDefined,
} from './transition.js'
import { at, holdsOf } from './witness.js'

const call = (op: Node.Op, ...args: ReadonlyArray<Node.Node>): Node.Node => Node.Call({ op, args })
const lit = (value: unknown): Node.Node => Node.Lit({ value })

const conjoin = (nodes: ReadonlyArray<Node.Node>): Node.Node =>
  nodes.length === 0 ? lit(true) : nodes.reduce((acc, next) => call(andOp, acc, next))

/**
 * Recursive well-definedness goals for `node`: recurses into `rec.make` field
 * expressions and `If`/`Match` branches (guarding branches by their conditions),
 * emitting `isNull(e) || !isNull(e)` only on scalar/path/call/rows leaves.
 */
export const wellDefinedGoals = (node: Node.Node): ReadonlyArray<Node.Node> => {
  const fields = recordFields(node)
  if (Option.isSome(fields)) {
    return fields.value.flatMap(([, fieldNode]) => wellDefinedGoals(fieldNode))
  }
  return Node.$match(node, {
    Lit: () => [],
    If: ({ cond, then, otherwise }) => [
      scalarDefined(cond),
      ...wellDefinedGoals(then).map(g =>
        Node.If({
          cond: call(coalesceOp, cond, lit(false)),
          then: g,
          otherwise: lit(true),
        }),
      ),
      ...wellDefinedGoals(otherwise).map(g =>
        Node.If({
          cond: call(coalesceOp, cond, lit(true)),
          then: lit(true),
          otherwise: g,
        }),
      ),
    ],
    Match: ({ on, cases, otherwise }) => [
      scalarDefined(on),
      Node.Match({
        on,
        cases: cases.map(([label, arm]) => [label, conjoin(wellDefinedGoals(arm))] as const),
        otherwise: Option.some(
          Option.match(otherwise, {
            onNone: () => lit(true),
            onSome: arm => conjoin(wellDefinedGoals(arm)),
          }),
        ),
      }),
    ],
    Path: () => [],
    Call: () => [scalarDefined(node)],
    Opaque: () => [scalarDefined(node)],
    Rows: () => [scalarDefined(node)],
  })
}

/** The prover's policy for a read that a value put in its place cannot answer: the proof is undecided. */
export const unread = (why: string): never => {
  throw unsupported(why)
}

/** `node` with each read under `root`, a value of `schema`, read off `value`. */
const readOff = (
  node: Node.Node,
  root: ReadonlyArray<string>,
  schema: Schema.Top,
  value: Node.Node,
): Node.Node =>
  replaceReads(node, root, schema.ast, refuseUnfollowable, ({ segments }) => {
    const rest = segments.slice(root.length)
    const read = heldRead(
      ['__root', ...rest],
      Option.fromUndefinedOr(declaredUnder(schema.ast, rest)),
    )
    return Option.some(substituteRoot(read, '__root', value, unread))
  })

/** The proof of a claim the prover could not state, which `error` says; any other error is a fault. */
const undecided = (error: unknown): Effect.Effect<Proof> => {
  if (!(error instanceof LowerUnsupportedError)) throw error
  const detail = explain(error)
  return Effect.succeed(Verdict.Unknown(detail, Option.some({ kind: 'unsupported', detail })))
}

export const fitGoalsForTarget = (
  targetSchema: Schema.Top,
  valueNode: Node.Node,
  shape: Shape,
  rootPrefix: ReadonlyArray<string>,
): ReadonlyArray<Node.Node> => {
  if (isRecordWrite(valueNode, [])) {
    return [recordFits(targetSchema.ast, [], valueNode, shape, rootPrefix)]
  }
  const target = shapeOf([[rootPrefix, targetSchema]])
  const info = target.paths.get(Path.format(rootPrefix))
  const fitParts =
    info === undefined
      ? []
      : (() => {
          if (info.isOption === true) {
            throw unsupported('target Schema expecting an Option without rec.make')
          }
          if (info.distinct === true) {
            throw unsupported('target Schema expecting a ReadonlySet')
          }
          return [
            ...writtenFits(info, valueNode, shape),
            ...unionFits(info, valueNode, shape),
            ...copyFits(target, info, valueNode, shape),
          ]
        })()
  const refinements = Expr.refinementsOf(targetSchema).map(rule =>
    readOff(nodeOf(rule), [], targetSchema, valueNode),
  )
  return [...fitParts, ...refinements]
}

const stripParamsPrefix = (node: Node.Node): Node.Node =>
  Node.mapPaths(node, path =>
    path.segments[0] === 'params'
      ? Node.Path({
          segments: path.segments.slice(1),
          ast: path.ast,
          forms: withoutSlice(path.forms),
        })
      : path,
  )

const runWithOptionalSupplied = <From, To, Supplied>(
  m: Migration<From, To, Supplied>,
  from: From,
  supplied: Supplied,
): Result.Result<To, MigrationRefused> =>
  Option.isSome(m.suppliedSchema)
    ? (runMigration as (m: unknown, f: unknown, s: unknown) => Result.Result<To, MigrationRefused>)(
        m,
        from,
        supplied,
      )
    : (runMigration as (m: unknown, f: unknown) => Result.Result<To, MigrationRefused>)(m, from)

/**
 * Prove that `m` preserves `m.toSchema`, never refuses on any value admitted by
 * `m.fromSchema` (and `m.suppliedSchema`) where `m.when` holds, and satisfies
 * `m.ensures` (when present).
 *
 * Every `False` verdict carries a counterexample replayed through `Migration.run`.
 */
export const migration = <From, To, Supplied>(
  m: Migration<From, To, Supplied>,
  rawOptions?: ProveOptions,
): Effect.Effect<Proof, SolverUnavailableError> => {
  const options = snapshotProofRequest(rawOptions)
  return Effect.suspend(() => {
    const fromRebuilt = rebuilt(m.fromSchema)
    const toRebuilt = rebuilt(m.toSchema)
    const suppliedRebuilt = Option.map(m.suppliedSchema, rebuilt)

    const slices: Array<Slice> = [[['from'], fromRebuilt]]
    if (Option.isSome(suppliedRebuilt)) slices.push([['supplied'], suppliedRebuilt.value])
    const shape = shapeOf(slices)

    let gap: Verdict.Verdict<never> | undefined
    let refutation: Verdict.Verdict<never> | undefined
    const neverRefused: Array<Node.Node> = []

    const transform = nodeOf(m.transform)
    const when = nodeOf(m.when)
    if (!isRecordWrite(transform, [])) {
      const paramsFields: Record<string, Schema.Top> = { from: fromRebuilt }
      if (Option.isSome(suppliedRebuilt)) paramsFields['supplied'] = suppliedRebuilt.value
      const paramsSchema = Schema.Struct(paramsFields)
      const fit = resultFit(
        paramsSchema,
        [Node.inSlice(when, ['params'])],
        Node.inSlice(transform, ['params']),
        toRebuilt,
      )
      ResultFit.$match(fit, {
        Gap: ({ verdict }) => {
          gap = verdict
        },
        Refuted: ({ verdict, refused }) => {
          refutation = verdict
          if (Option.isSome(refused)) {
            neverRefused.push(neverTaken(stripParamsPrefix(refused.value)))
          }
        },
        Solve: ({ refused }) => {
          if (Option.isSome(refused)) {
            neverRefused.push(neverTaken(stripParamsPrefix(refused.value)))
          }
        },
      })
      if (refutation === undefined && gap !== undefined) return Effect.succeed(gap)
    }

    let goals: ReadonlyArray<Node.Node>
    try {
      const fitGoals = fitGoalsForTarget(toRebuilt, transform, shape, ['to'])
      const ensuresGoals = Option.isSome(m.ensures)
        ? [readOff(nodeOf(m.ensures.value), ['to'], toRebuilt, transform)]
        : []
      goals = [...wellDefinedGoals(transform), ...fitGoals, ...neverRefused, ...ensuresGoals]
    } catch (error) {
      return undecided(error)
    }

    return Effect.map(
      refute(slices, [when], goals, options, env => {
        const fromVal = at(env, ['from']) as From
        const supVal = (at(env, ['supplied']) ?? {}) as Supplied
        const ran = runWithOptionalSupplied(m, fromVal, supVal)
        if (Result.isFailure(ran)) {
          return breaksClaim('MigrationNeverRefuses', ran.failure.why)
        }
        if (Option.isSome(m.ensures)) {
          return !holdsOf(nodeOf(m.ensures.value), {
            from: fromVal,
            supplied: supVal,
            to: ran.success,
          })
        }
        return false
      }),
      ({ verdict }) => (gap !== undefined && Verdict.isTrue(verdict) ? gap : verdict),
    )
  })
}

/** Result of `Prove.roundTrip`. */
export interface RoundTripReport {
  readonly ok: boolean
  readonly up: Proof
  readonly down: Proof
  readonly roundTrip: Proof
  readonly reverseRoundTrip: Option.Option<Proof>
}

const absentFormCount = (ast: SchemaAST.AST): number => {
  const abs = absenceOf(ast)
  return (
    (abs.forms.omitted ? 1 : 0) +
    (abs.declaresNull ? 1 : 0) +
    (abs.declaresUndefined ? 1 : 0) +
    (abs.isOption ? 1 : 0)
  )
}

const buildDefaultEquivalence = (
  rawAst: SchemaAST.AST,
  path: ReadonlyArray<string>,
): Result.Result<Node.Node, string> => {
  const ast = SchemaAST.isSuspend(rawAst) ? rawAst.thunk() : rawAst
  const place = path.length === 0 ? '<root>' : path.join('.')
  if (absentFormCount(ast) > 1) {
    return Result.fail(
      `default round-trip equality declines "${place}" because it declares multiple absent forms; supply an explicit equivalence predicate`,
    )
  }
  if (
    isRedactedLeafAst(ast) ||
    Option.isSome(keyedListOf(ast)) ||
    Option.isSome(setListOf(ast)) ||
    Option.isSome(mapOf(ast)) ||
    Option.isSome(classFields(ast))
  ) {
    return Result.fail(
      `default round-trip equality declines "${place}" (Redacted/Keyed/Set/Map/Class); supply an explicit equivalence predicate`,
    )
  }
  if (SchemaAST.isDeclaration(ast) && Option.isNone(Path.optionInner(ast))) {
    const rep = representationOf(ast)
    return Result.fail(
      `default round-trip equality declines declaration "${rep ?? 'anonymous'}" at "${place}"`,
    )
  }
  const abs = absenceOf(ast)
  const nullable = abs.forms.omitted || abs.declaresNull || abs.declaresUndefined || abs.isOption
  const inner = abs.present.length === 1 ? abs.present[0]! : ast
  if (SchemaAST.isObjects(inner)) {
    const parts: Array<Node.Node> = []
    for (const prop of inner.propertySignatures) {
      if (typeof prop.name !== 'string') continue
      const sub = buildDefaultEquivalence(prop.type, [...path, prop.name])
      if (Result.isFailure(sub)) return sub
      parts.push(sub.success)
    }
    const eqFields = conjoin(parts)
    if (!nullable) return Result.succeed(eqFields)
    const beforeP = heldRead(['before', ...path])
    const afterP = heldRead(['after', ...path])
    return Result.succeed(
      call(orOp, call(andOp, call(isNullOp, beforeP), call(isNullOp, afterP)), eqFields),
    )
  }
  if (SchemaAST.isArrays(inner)) {
    return Result.fail(
      `default round-trip equality declines array field "${place}"; supply an explicit equivalence predicate`,
    )
  }
  const beforeP = heldRead(['before', ...path])
  const afterP = heldRead(['after', ...path])
  const eq = call(isOp, beforeP, afterP)
  return Result.succeed(
    nullable ? call(orOp, call(andOp, call(isNullOp, beforeP), call(isNullOp, afterP)), eq) : eq,
  )
}

export const renameRoot = (node: Node.Node, fromRoot: string, toRoot: string): Node.Node =>
  Node.mapPaths(node, path =>
    path.segments[0] === fromRoot
      ? Node.Path({
          segments: [toRoot, ...path.segments.slice(1)],
          ast: path.ast,
          forms: path.forms,
        })
      : path,
  )

const proveOneWayRoundTrip = <From, To, S1, S2>(
  first: Migration<From, To, S1>,
  second: Migration<To, From, S2>,
  equivalence: Option.Option<
    Expr.Expr<{ readonly before: From; readonly after: From }, boolean | null>
  >,
  options: ProveOptions | undefined,
): Effect.Effect<Proof, SolverUnavailableError> =>
  Effect.suspend(() => {
    const fromRebuilt = rebuilt(first.fromSchema)
    const eqResult: Result.Result<Node.Node, string> = Option.match(equivalence, {
      onSome: e => Result.succeed(nodeOf(e)),
      onNone: () => buildDefaultEquivalence(fromRebuilt.ast, []),
    })
    if (Result.isFailure(eqResult)) {
      return Effect.succeed<Proof>(
        Verdict.Unknown(
          eqResult.failure,
          Option.some({ kind: 'unsupported', detail: eqResult.failure }),
        ),
      )
    }
    const eqNode = eqResult.success

    const slices: Array<Slice> = [[['from'], fromRebuilt]]
    const sup1Rebuilt = Option.map(first.suppliedSchema, rebuilt)
    const sup2Rebuilt = Option.map(second.suppliedSchema, rebuilt)
    if (Option.isSome(sup1Rebuilt)) slices.push([['suppliedUp'], sup1Rebuilt.value])
    if (Option.isSome(sup2Rebuilt)) slices.push([['suppliedDown'], sup2Rebuilt.value])

    const firstWhen = renameRoot(nodeOf(first.when), 'supplied', 'suppliedUp')
    const firstTransform = renameRoot(nodeOf(first.transform), 'supplied', 'suppliedUp')
    const secondWhenRaw = renameRoot(nodeOf(second.when), 'supplied', 'suppliedDown')
    const secondTransformRaw = renameRoot(nodeOf(second.transform), 'supplied', 'suppliedDown')

    let goals: ReadonlyArray<Node.Node>
    try {
      const secondWhen = substituteRoot(
        secondWhenRaw,
        'from',
        firstTransform,
        unread,
        first.toSchema.ast,
      )
      const afterNode = substituteRoot(
        secondTransformRaw,
        'from',
        firstTransform,
        unread,
        first.toSchema.ast,
      )
      const eqWithBefore = renameRoot(eqNode, 'before', 'from')
      goals = [
        secondWhen,
        ...wellDefinedGoals(firstTransform),
        ...wellDefinedGoals(afterNode),
        substituteRoot(eqWithBefore, 'after', afterNode, unread, second.toSchema.ast),
      ]
    } catch (error) {
      return undecided(error)
    }

    return Effect.map(
      refute(slices, [firstWhen], goals, options, env => {
        const fromVal = at(env, ['from']) as From
        const sup1Val = (at(env, ['suppliedUp']) ?? {}) as S1
        const sup2Val = (at(env, ['suppliedDown']) ?? {}) as S2
        const migrated = runWithOptionalSupplied(first, fromVal, sup1Val)
        if (Result.isFailure(migrated)) return false
        const rolledBack = runWithOptionalSupplied(second, migrated.success, sup2Val)
        if (Result.isFailure(rolledBack)) return true
        return !holdsOf(eqNode, { before: fromVal, after: rolledBack.success })
      }),
      ({ verdict }) => verdict,
    )
  })

/**
 * Prove that `rev` (`up` and `down`) preserves target Schemas and satisfies
 * `down(up(from)) ~= from` (and `up(down(to)) ~= to` when `bidirectional: true`).
 *
 * When `rev.equivalence` is omitted, uses per-field MetaKit `Eq.is` and
 * declines multi-absent forms or `Keyed`/`Set`/`Redacted`/`Map`/`Class` fields.
 */
export const roundTrip = <From, To, SupUp, SupDown>(
  rev: ReversibleMigration<From, To, SupUp, SupDown>,
  options?: ProveOptions & { readonly bidirectional?: boolean },
): Effect.Effect<RoundTripReport, SolverUnavailableError> =>
  Effect.gen(function* () {
    const up = yield* migration(rev.up, options)
    const down = yield* migration(rev.down, options)
    const rt = yield* proveOneWayRoundTrip(rev.up, rev.down, rev.equivalence, options)
    const reverseRoundTrip =
      options?.bidirectional === true
        ? Option.some(yield* proveOneWayRoundTrip(rev.down, rev.up, Option.none(), options))
        : Option.none<Proof>()
    const ok =
      Verdict.isTrue(up) &&
      Verdict.isTrue(down) &&
      Verdict.isTrue(rt) &&
      Option.match(reverseRoundTrip, { onNone: () => true, onSome: Verdict.isTrue })
    return { ok, up, down, roundTrip: rt, reverseRoundTrip }
  })
