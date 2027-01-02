import { Effect, Option, Result, Schema, SchemaAST } from 'effect'
import { nodeOf } from '../term.js'
import { fieldsComplete } from '../fieldNames.js'
import type { Slice } from '../abstract/check.js'
import {
  afterWrites,
  checkTransitionGaps,
  isDistinctSetExpr,
  isRecordWrite,
  membersWithin,
  nextAfter,
  observeTransitionStep,
  outside,
  parentNotNull,
  parentValueAt,
  project,
  readRecordWrite,
  replaceReads,
  takesAbsence,
  type RecordReader,
  type Unfollowable,
  type Write,
  heldRead,
} from '../abstract/readers.js'
import { absenceOf } from '../absence.js'
import { refusesWrite, refusesUnsaid } from '../absenceWrite.js'
import { mayHold, nullWriteOf, type NullWritePolicy } from '../mayHold.js'
import * as Expr from '../expr.js'
import * as Node from '../node.js'
import { heldAt, placeAt, storedAt } from './placeRead.js'
import { keyDeclarationOfAst } from '../ops/arrKeyed.js'
import { countOp } from '../ops/arrOps.js'
import { andOp, notOp, orOp } from '../ops/bool.js'
import { inOp, isOp } from '../ops/eq.js'
import { isAlwaysInteger } from '../ops/integerTerm.js'
import { kindOf } from '../ops/kind.js'
import { addOp } from '../ops/num.js'
import { coalesceOp, isNullOp } from '../ops/optOps.js'
import { gteOp, ltOp, lteOp } from '../ops/ord.js'
import { textChecksOf } from '../ops/textChecks.js'
import * as Path from '../path.js'
import { NothingStood } from '../placeBefore.js'
import type { ProveOptions } from '../prove.js'
import { membersDroppingChecks, membersOf } from '../absenceShape.js'
import { isInteger } from '../schemaAdmits.js'
import { rebuilt } from '../schemaRebuild.js'
import { formatPlace } from '../storedPath.js'
import * as Transition from '../transition.js'
import { Origin } from '../transitionStep.js'
import { variantChecks } from '../variantWrite.js'
import type { WriteHolds } from '../writeHoldRun.js'
import { HoldPlan } from '../writeHolds.js'
import { logicalFormOf } from '../logicalForm.js'
import { flatUnion } from '../schemaUnion.js'
import { storesExactly, takesExactly } from '../storesExactly.js'
import { holdPlanOf } from '../writeHoldsOf.js'
import * as Verdict from '../verdict.js'
import { makesFinite, nullUnsaid, unionFits, writtenFits } from './fits.js'
import { literalKind, writtenKind } from './fitsKinds.js'
import { explain, LowerUnsupportedError } from '../passes/error.js'
import * as Front from '../passes/front.js'
import { frontPipelines, fronted } from './frontPipelines.js'
import { readName, unsupported } from './lower.js'
import { nextAsState, rowByRow, rowsMeetTheirRules } from './patchRows.js'
import { positionSegments, shapeOf, type PathInfo, type Shape } from './shape.js'
import { snapshotProofRequest } from './evidence.js'
import { partitionFacts } from './facts.js'
import { refute, underFacts } from './refute.js'
import { beforeSolver, type Proof, type SolverUnavailableError } from './solve.js'
import { at, candidateOf, holdsOf, RefutationCause, type Replay } from './witness.js'
import { ownTransition } from '../transitionMade.js'

export { writtenFits } from './fits.js'

/** The prover's policy for a read it cannot follow after the writes: the proof is undecided. */
export const refuseUnfollowable: Unfollowable = (_, reason) => {
  throw unsupported(reason)
}

const call = (op: Node.Op, ...args: ReadonlyArray<Node.Node>): Node.Node => Node.Call({ op, args })
const lit = (value: unknown): Node.Node => Node.Lit({ value })

/** What a write of null does at `at`, a place of `ast`; no proof where its own check does not say. */
const nullWriteAt = (ast: SchemaAST.AST, at: ReadonlyArray<string>): NullWritePolicy => {
  const nullWrite = nullWriteOf(ast)
  if (nullWrite === 'unknown') throw nullUnsaid(at)
  return nullWrite
}

/**
 * Whether every value the leaf `source` takes, `target` takes: the same
 * Schema, or text whose checks are lengths and no NUL, the source's within the
 * target's. `textFits` cannot show the second, as it halves a maximum.
 */
const narrower = (source: PathInfo, target: PathInfo): boolean =>
  source.ast === target.ast ||
  (source.sort === 'text' &&
    target.sort === 'text' &&
    target.literals.length === 0 &&
    target.text.modelled &&
    source.text.minLength >= target.text.minLength &&
    source.text.maxLength <= target.text.maxLength &&
    (source.text.nulFree || !target.text.nulFree))

/**
 * What a struct at `root` (of `target`) copied whole from the path `value`
 * asks of each field under it, as goals, the root itself being
 * `writtenFits`': where the parent holds a value, the source's field holds
 * one unless the target's takes each way the source's holds none
 * (`takesAbsence`), and no proof is made where the target's own check does
 * not say (`nullUnsaid`); and a leaf of another Schema takes the source's leaf
 * wherever it holds a value, as a write of it would (`writtenFits`,
 * `unionFits`). A field the source lacks, a struct against a leaf, or an
 * `Option` against a field that stores none leaves the proof undecided; any
 * other value asks nothing here.
 */
export const copyFits = (
  target: Shape,
  root: PathInfo,
  value: Node.Node,
  shape: Shape,
): ReadonlyArray<Node.Node> => {
  if (!Node.$is('Path')(value)) return []
  const unlike = () =>
    unsupported(
      `a struct copied from "${Path.format(value.segments)}" whose fields are not the ones "${Path.format(root.segments)}" takes`,
    )
  // A symbol field has no solver path and an indexed record can be a token.
  // Either requires a proof about the whole member, including at the root.
  const wholeRecord = (info: PathInfo) =>
    membersDroppingChecks(info.ast).some(
      member => SchemaAST.isObjects(member) && !fieldsComplete(member),
    )
  const whole = wholeRecord(root)
  if (root.sort !== 'struct' && !whole) return []
  // An `Option` copied where none is stored, or the reverse, is the wrong value held or not.
  const origin = storedAt(shape, value)
  if (origin === undefined || origin.absent.none !== root.absent.none) throw unlike()
  if (whole) {
    if (!membersWithin(origin.ast, root.ast)) throw unlike()
    return []
  }
  const goals: Array<Node.Node> = []
  for (const info of target.paths.values()) {
    // A list's elements are the list's to answer for, below.
    if (
      info.segments.length <= root.segments.length ||
      !Path.isPrefix(root.segments, info.segments) ||
      info.element !== undefined
    ) {
      continue
    }
    const segments = [...value.segments, ...info.segments.slice(root.segments.length)]
    const source = shape.paths.get(Path.format(segments))
    const read = placeAt(shape, segments)
    if (
      source === undefined ||
      (source.sort === 'struct') !== (info.sort === 'struct') ||
      source.absent.none !== info.absent.none ||
      (source.held !== undefined) !== (info.held !== undefined) ||
      source.distinct !== info.distinct
    ) {
      throw unlike()
    }
    const isNull = call(isNullOp, read)
    if (!takesAbsence(info.takes, source.absent)) {
      if (info.nullWrite === 'unknown') throw nullUnsaid(info.segments)
      const parent = segments.slice(0, -1)
      const parentMayBeAbsent = (shape.paths.get(Path.format(parent))?.flags.length ?? 0) > 0
      goals.push(
        parentMayBeAbsent
          ? call(orOp, call(isNullOp, heldRead(parent)), call(notOp, isNull))
          : call(notOp, isNull),
      )
    }
    if (wholeRecord(info)) {
      if (!membersWithin(source.ast, info.ast)) throw unlike()
      continue
    }
    if (info.sort === 'struct' || narrower(source, info)) continue
    if (!membersDroppingChecks(info.ast).some(SchemaAST.isArrays)) {
      if (SchemaAST.isUnion(info.ast)) {
        if (info.literals.length > 0 && info.sort !== 'other') {
          const ok =
            source.ast === info.ast ||
            Option.exists(
              writtenKind(read, shape),
              kind =>
                (info.sort === 'text' && kind === 'text') ||
                (info.sort === 'bool' && kind === 'boolean') ||
                ((info.sort === 'int' || info.sort === 'real') && kind === 'number'),
            )
          if (!ok) throw unlike()
        }
      } else if (
        !(info.sort === 'int' && source.sort === 'real') &&
        !fitsScalarType(info.ast, read, shape)
      ) {
        throw unlike()
      }
    }
    // Where the source's leaf holds no value, the goal above has said whether the target's takes it.
    goals.push(
      ...writtenFits({ ...info, nullWrite: 'fits' }, read, shape),
      ...unionFits(info, read, shape).map(fit => call(orOp, isNull, fit)),
    )
  }
  return goals
}

/** Whether `field` is guaranteed to be an integer under its AST or `shape`. */
const isIntInShape = (field: Node.Node, shape: Shape): boolean =>
  isAlwaysInteger(field) || (Node.$is('Path')(field) && heldAt(shape, field)?.sort === 'int')

/** Whether `field` matches the scalar type of `ast` (with `rulesOf` emitted separately). */
const fitsScalarType = (ast: SchemaAST.AST, field: Node.Node, shape: Shape): boolean => {
  if (Node.$is('Path')(field) && storedAt(shape, field)?.ast === ast) return true
  return Option.exists(writtenKind(field, shape), kind => {
    if (SchemaAST.isLiteral(ast)) return Option.contains(literalKind(ast.literal), kind)
    if (kind === 'boolean') return SchemaAST.isBoolean(ast)
    if (kind === 'text') return SchemaAST.isString(ast) && textChecksOf(ast).modelled
    return SchemaAST.isNumber(ast) && (!isInteger(ast) || isIntInShape(field, shape))
  })
}

/** Whether `field` is known to evaluate to an array (or null/refusal). */
const isArrayExpr = (field: Node.Node, shape: Shape): boolean =>
  Node.$match(field, {
    Lit: ({ value }) => Array.isArray(value) || value === null || value === undefined,
    Path: path =>
      Option.exists(Option.fromUndefinedOr(heldAt(shape, path)), info =>
        membersDroppingChecks(info.ast).some(SchemaAST.isArrays),
      ),
    Call: ({ op }) =>
      !Node.isForeign(op) &&
      (op.id === 'arr.append' ||
        op.id === 'arr.include' ||
        op.id === 'arr.exclude' ||
        op.id === 'arr.move' ||
        op.id === 'arr.with' ||
        op.id === 'set.union' ||
        op.id === 'set.intersect' ||
        op.id === 'set.difference'),
    If: ({ then, otherwise }) => isArrayExpr(then, shape) && isArrayExpr(otherwise, shape),
    Match: ({ cases, otherwise }) =>
      cases.every(([, arm]) => isArrayExpr(arm, shape)) &&
      Option.match(otherwise, { onNone: () => true, onSome: arm => isArrayExpr(arm, shape) }),
    Opaque: () => false,
    Rows: ({ fold: { id } }) => id === 'keep' || id === 'patch',
  })

/** Substitute fields of a `rec.make` into a rule declared on its struct member. */
const substituteRecordRule = (
  rule: Node.Node,
  member: SchemaAST.AST,
  given: ReadonlyMap<string, Node.Node>,
  isTargetSet: (segments: ReadonlyArray<string>) => boolean,
  isSourceSet: (segments: ReadonlyArray<string>) => boolean,
): Node.Node =>
  replaceReads(rule, [], member, refuseUnfollowable, ({ segments }) => {
    const [name, ...rest] = segments
    if (name === undefined) {
      return Option.some(refuseUnfollowable(segments, 'a rule reads a record whole'))
    }
    const field = given.get(name)
    if (field === undefined) return Option.some(Node.Lit({ value: null }))
    const resolved = rest.length === 0 ? field : project(field, rest, refuseUnfollowable)
    for (let k = 1; k <= segments.length; k++) {
      const prefix = segments.slice(0, k)
      if (!isTargetSet(prefix)) continue
      const atPrefix =
        k === segments.length
          ? resolved
          : k === 1
            ? field
            : project(field, segments.slice(1, k), refuseUnfollowable)
      if (!isDistinctSetExpr(atPrefix, isSourceSet)) {
        return Option.some(
          refuseUnfollowable(
            segments,
            `a write to the set "${Path.format(prefix)}" deduplicates elements, so the post-write value is not substituted raw`,
          ),
        )
      }
    }
    return Option.some(resolved)
  })

/** Whether `ast` holds no value but text, a number, a boolean or a literal, each what a term gives as it is held. */
const holdsScalars = (ast: SchemaAST.AST): boolean =>
  flatUnion(ast).every(
    member =>
      !SchemaAST.isObjects(member) &&
      !SchemaAST.isArrays(member) &&
      !SchemaAST.isDeclaration(member),
  )

/**
 * What a field of a record emitted owes beside what a write of it owes. Nothing turns the value
 * into the form its Schema stores: the record holds what the term gives. Where that is not what
 * the Schema holds (`logicalFormOf`: a key left out, an `undefined`, an `Option`, a set), a scalar
 * fits by not being null, and of anything else no goal is known.
 */
const emittedFits = (
  place: SchemaAST.AST,
  at: ReadonlyArray<string>,
  field: Node.Node,
  shape: Shape,
): ReadonlyArray<Node.Node> => {
  // A record or a literal in it is asked field by field, or whole, by `recordFits`.
  if (logicalFormOf(place) === place || Node.$is('Lit')(field) || isRecordWrite(field, at))
    return []
  if (!holdsScalars(place)) {
    throw unsupported(
      `"${Path.format(at)}" of a record emitted, which its Schema holds in another form`,
    )
  }
  return takesExactly(place, null) ? [] : nonNullGoal(field, shape)
}

/**
 * What a record write at `target` (`isRecordWrite`), whose field's Schema is
 * `held`, asks, as one goal: each record's fields fit the member it is a
 * value of, as a write of each field would (`writtenFits`, `unionFits`,
 * `copyFits`, type/finiteness checks, and `Expr.rulesOf` on `member`), the
 * key present so null fits only a field that takes it; a conditional asks
 * the goal of the branch it takes. A check on a variant or wrapper no rule
 * states, or a record of no member, leaves the proof undecided. A record
 * `isStored` in the form its Schema holds, where a null may leave no key; one
 * emitted holds what the terms give, and fits as it is (`emittedFits`).
 */
export const recordFits = (
  held: SchemaAST.AST,
  target: ReadonlyArray<string>,
  value: Node.Node,
  shape: Shape,
  rootPrefix: ReadonlyArray<string> = ['state'],
  destination: RecordReader<Node.Node>['destination'] = 'write',
): Node.Node => {
  const isStored = destination !== 'emitted'
  if (membersOf(held).checks.length > 0) {
    throw unsupported(`a check on "${Path.format(target)}" written whole`)
  }
  const takesWhole = isStored ? storesExactly : takesExactly
  const acceptsNull = isStored ? nullWriteAt(held, target) === 'fits' : takesExactly(held, null)
  return readRecordWrite(held, target, value, {
    record: (member, given) => {
      const memberSchema = rebuilt(Schema.make<Schema.Top>(member))
      const { rules, unread } = Expr.rulesOfExact(memberSchema)
      if (unread.some(check => check.at.length === 0)) {
        throw unsupported(`a check on a variant of "${Path.format(target)}" written whole`)
      }
      const own = shapeOf([[[...rootPrefix, ...target], memberSchema]])
      const placeOf = (name: string) =>
        member.propertySignatures.find(own => own.name === name)?.type
      const emitted = isStored
        ? []
        : given.flatMap(([name, field]) => {
            const place = placeOf(name)
            return place === undefined ? [] : emittedFits(place, [...target, name], field, shape)
          })
      const goals = given.flatMap(([name, field]) => {
        const at = [...target, name]
        const info = own.paths.get(Path.format([...rootPrefix, ...at]))
        if (info === undefined) {
          throw unsupported(
            `a write to "${Path.format(at)}", whose Schema the solver does not read`,
          )
        }
        const place = placeOf(name) ?? info.ast
        if (isRecordWrite(field, at))
          return [recordFits(place, at, field, shape, rootPrefix, destination)]
        const fieldUnread = unread.filter(check => check.at[0] === name)
        if (Node.$is('Lit')(field)) {
          if (!isStored) return [lit(takesExactly(place, field.value ?? null))]
          if ((field.value ?? null) === null) return [lit(nullWriteAt(place, at) === 'fits')]
          if (info.held === undefined) return [lit(storesExactly(info.ast, field.value))]
          return writtenFits(info, field, shape)
        }
        if (info.sort === 'struct') {
          if (fieldUnread.length > 0 || !Node.$is('Path')(field)) {
            throw unsupported(`a write to "${Path.format(at)}" no goal says, written whole`)
          }
          return [...writtenFits(info, field, shape), ...copyFits(own, info, field, shape)]
        }
        if (membersDroppingChecks(info.ast).some(SchemaAST.isArrays)) {
          if (!isArrayExpr(field, shape)) {
            throw unsupported(`a non-array write to "${Path.format(at)}" written whole`)
          }
          return writtenFits(info, field, shape)
        }
        if (SchemaAST.isUnion(info.ast)) {
          if (info.literals.length > 0 && info.sort !== 'other') {
            if (fieldUnread.length > 0) {
              throw unsupported(`a check on "${Path.format(at)}" no goal says, written whole`)
            }
            const ok =
              (Node.$is('Path')(field) && storedAt(shape, field)?.ast === info.ast) ||
              Option.exists(
                writtenKind(field, shape),
                kind =>
                  (info.sort === 'text' && kind === 'text') ||
                  (info.sort === 'bool' && kind === 'boolean') ||
                  ((info.sort === 'int' || info.sort === 'real') && kind === 'number'),
              )
            if (!ok) {
              throw unsupported(`a write to "${Path.format(at)}" of incompatible type`)
            }
            return writtenFits(info, field, shape)
          }
          return [...writtenFits(info, field, shape), ...unionFits(info, field, shape)]
        }
        const saidUnread = (check: Expr.UnreadCheck) =>
          check.at.length === 1 && (info.sort === 'text' || Option.exists(check.id, makesFinite))
        if (!fieldUnread.every(saidUnread) || !fitsScalarType(info.ast, field, shape)) {
          throw unsupported(`a write to "${Path.format(at)}" no goal says, written whole`)
        }
        return writtenFits(info, field, shape)
      })
      const givenMap = new Map(given)
      const isTargetSet = (segs: ReadonlyArray<string>): boolean =>
        own.paths.get(Path.format([...rootPrefix, ...target, ...segs]))?.distinct === true
      const isSourceSet = (segs: ReadonlyArray<string>): boolean =>
        shape.paths.get(Path.format(segs))?.distinct === true
      const ruleGoals = rules.map(rule =>
        substituteRecordRule(nodeOf(rule.expr), member, givenMap, isTargetSet, isSourceSet),
      )
      const allGoals = [...emitted, ...goals, ...ruleGoals]
      return allGoals.length === 0
        ? lit(true)
        : allGoals.reduce((all, goal) => call(andOp, all, goal))
    },
    ...keptGoals(shape, acceptsNull, destination),
    literal: each => lit(takesWhole(held, each)),
    stray: () => {
      throw unsupported(`a record of no member of "${Path.format(target)}" is written`)
    },
    branch: ({ cond }, then, otherwise) => {
      const body = Node.If({ cond, then, otherwise })
      return acceptsNull ? call(orOp, call(isNullOp, cond), body) : body
    },
    match: ({ on, cases }, arms, otherwise) => {
      const body = Node.Match({
        on,
        cases: cases.map(([label], index) => [label, arms[index]!] as const),
        otherwise,
      })
      return acceptsNull && Option.isNone(otherwise) ? call(orOp, call(isNullOp, on), body) : body
    },
  })
}

/**
 * Per-write structural preconditions (`Variant`, `InsideOption`, `MissingParent`)
 * for `write` given the preceding writes `prior`: `Variant` reads the pre-step
 * state (`before`), while `InsideOption` and `MissingParent` read the state left
 * by `prior` (`parentValueAt`). Shared by `Prove.transition`, `Prove.implements`,
 * and `mutantEquivalenceGoals`.
 */
export const writePreconditionGoals = (
  stateAst: SchemaAST.AST,
  write: Write,
  prior: ReadonlyArray<Write>,
  shape: Shape,
): ReadonlyArray<Node.Node> => {
  const walked = variantChecks(stateAst, write.target)
  if (Result.isFailure(walked)) {
    throw unsupported(`"${Path.format(write.target)}" ${walked.failure}`)
  }
  const tagOf = (atSegs: ReadonlyArray<string>, tag: string) => heldRead(['state', ...atSegs, tag])
  const guardNullable = (atSegs: ReadonlyArray<string>, check: Node.Node): Node.Node =>
    atSegs.length > 0 && (shape.paths.get(Path.format(['state', ...atSegs]))?.flags.length ?? 0) > 0
      ? call(orOp, call(isNullOp, heldRead(['state', ...atSegs])), check)
      : check
  const variant = [
    ...walked.success.checks.map(({ at: atSegs, tag, allowed }) =>
      guardNullable(atSegs, call(inOp, tagOf(atSegs, tag), lit(allowed))),
    ),
    ...Option.toArray(walked.success.tagWrite).map(({ at: atSegs, tag }) =>
      guardNullable(atSegs, call(isOp, tagOf(atSegs, tag), write.value)),
    ),
  ]
  const parents = write.target.slice(0, -1).flatMap((_, atIdx): ReadonlyArray<Node.Node> => {
    const parentSegs = write.target.slice(0, atIdx + 1)
    const info = shape.paths.get(Path.format(['state', ...parentSegs]))
    if (info === undefined) return []
    if (absenceOf(info.ast).isOption) return [lit(false)]
    if (info.flags.length === 0) return []
    const value = parentValueAt(parentSegs, prior, refuseUnfollowable)
    return Option.toArray(parentNotNull(value))
  })
  return [...variant, ...parents]
}

export const proveTransition = <State, Input, Emit, Supplied>(
  stateSchema: Schema.Codec<State, unknown, unknown, unknown>,
  given: Transition.Transition<State, Input, Emit, Supplied>,
  rawOptions: ProveOptions | undefined,
): Effect.Effect<
  { readonly verdict: Proof; readonly replay: Option.Option<Replay> },
  SolverUnavailableError
> => {
  const options = snapshotProofRequest(rawOptions)
  // Tier 3 runs when the proof does, within its `timeoutMs`, and the solver has what is left.
  return Effect.suspend(() => {
    // cast: the front's transition keeps the types of the one it was given (`Compile.Front.transition`)
    const tr = fronted(
      frontPipelines(options?.front ?? Front.standard).transition,
      given,
    ) as typeof given
    const slices: Array<Slice> = [[['state'], stateSchema]]
    if (Option.isSome(tr.inputSchema)) slices.push([['input'], tr.inputSchema.value])
    // A supplied value is any its Schema admits: the proof holds for every time and id.
    if (Option.isSome(tr.suppliedSchema)) slices.push([['supplied'], tr.suppliedSchema.value])
    const ensuresOpt = tr.ensures
    const synchronous = (verdict: Proof) =>
      Effect.succeed({ verdict, replay: Option.none<Replay>() })
    const { assumedNodes } = partitionFacts(options?.facts)
    const checked = beforeSolver(options, () =>
      checkTransitionGaps(stateSchema, ownTransition(tr), assumedNodes),
    )
    if (Result.isFailure(checked)) return synchronous(checked.failure)
    const { value: tier3, spentMs } = checked.success
    if (Option.isNone(ensuresOpt) && Verdict.isTrue(tier3.verdict)) {
      return Effect.map(
        underFacts(tier3.verdict, slices, [nodeOf(tr.when)], options, spentMs),
        verdict => ({ verdict, replay: Option.none<Replay>() }),
      )
    }
    // What Tier 3 could not show of the state Schema the solver reads no better: its `True` would prove past it.
    const [gap] = tier3.gaps
    if (gap !== undefined && !Verdict.isFalse(tier3.verdict)) return synchronous(gap)
    const solved = solveTransition(stateSchema, tr, slices, tier3.refused, options, spentMs)
    if (gap === undefined) return solved
    return Effect.map(solved, found =>
      Verdict.isTrue(found.verdict) ? { verdict: gap, replay: Option.none() } : found,
    )
  })
}

/**
 * The goal that `refused`, a term true where a value takes a case Tier 3
 * refutes (`AbstractState.refusedCases`), never holds. A null condition takes
 * no case, so null counts as not taken.
 */
export const neverTaken = (refused: Node.Node): Node.Node =>
  call(notOp, call(coalesceOp, refused, lit(false)))

/** That `node` is not refused: it is null, or it is not. */
export const scalarDefined = (node: Node.Node): Node.Node => {
  const isNull = call(isNullOp, node)
  return call(orOp, isNull, call(notOp, isNull))
}

const conjoin = (nodes: ReadonlyArray<Node.Node>): Node.Node =>
  nodes.length === 0 ? lit(true) : nodes.reduce((all, each) => call(andOp, all, each))

const isTrueLit = (node: Node.Node): boolean => Node.$is('Lit')(node) && node.value === true
const isFalseLit = (node: Node.Node): boolean => Node.$is('Lit')(node) && node.value !== true

const noForms = { null: false, undefined: false, omitted: false, none: false }

/** Minimal `PathInfo` used to reuse `writtenFits`'s `mayBeNull` + `guardNull` check without duplicating it. */
const nullRefusedProbe: PathInfo = {
  segments: [],
  sort: 'other',
  ast: Schema.Number.ast,
  declared: Schema.Number.ast,
  flags: [],
  nullWrite: 'refused',
  absent: noForms,
  takes: noForms,
  literals: [],
  min: Option.none(),
  max: Option.none(),
  exclusiveMin: Option.none(),
  exclusiveMax: Option.none(),
  nan: false,
  finite: false,
  text: { minLength: 0, maxLength: Infinity, nulFree: false, modelled: true },
}

/** `[not(isNull(value))]` only when `value` may actually evaluate to null under `shape`. */
const nonNullGoal = (value: Node.Node, shape: Shape): ReadonlyArray<Node.Node> =>
  writtenFits(nullRefusedProbe, value, shape)

const keptGoals = (
  shape: Shape,
  acceptsNull: boolean,
  destination: RecordReader<Node.Node>['destination'] = 'write',
): Pick<RecordReader<Node.Node>, 'destination' | 'stateOf' | 'kept'> => ({
  destination,
  stateOf: path =>
    storedAt(shape, path) === undefined
      ? Option.none()
      : Option.fromUndefinedOr(shape.paths.get(Path.format(['state']))?.declared),
  kept: (path, mayMiss) =>
    !mayMiss || acceptsNull ? lit(true) : conjoin(nonNullGoal(path, shape)),
})

const concatGiven = (
  base: ReadonlyArray<Node.Node>,
  extra: ReadonlyArray<Node.Node>,
): ReadonlyArray<Node.Node> => (extra.length === 0 ? base : [...base, ...extra])

// Run the destination's plan for a whole literal. A nested null refuses
// during Hold, while a failed refinement is owed only at Written.
const literalHoldGoal = (
  held: SchemaAST.AST,
  value: unknown,
  destination?: WriteHolds,
): Node.Node => {
  const plan = destination ?? Option.getOrUndefined(holdPlanOf(held, []))
  if (plan === undefined) return lit(true)
  if (HoldPlan.$is('ByVariant')(plan.held)) {
    throw unsupported('a literal whose hold depends on the enclosing variant')
  }
  const stored = plan.hold(value, NothingStood)
  return lit(!Node.isRefusal(stored) || !(refusesWrite(stored) || refusesUnsaid(stored)))
}

const unlessTrue = (goal: Node.Node): ReadonlyArray<Node.Node> => (isTrueLit(goal) ? [] : [goal])

const holdBranches = (
  acceptsNull: boolean,
  shape: Shape,
): Pick<RecordReader<Node.Node>, 'branch' | 'match'> => ({
  branch: ({ cond }, then, otherwise) => {
    if (
      isTrueLit(then) &&
      isTrueLit(otherwise) &&
      (acceptsNull || nonNullGoal(cond, shape).length === 0)
    ) {
      return lit(true)
    }
    const body = Node.If({ cond, then, otherwise })
    return acceptsNull ? call(orOp, call(isNullOp, cond), body) : body
  },
  match: ({ on, cases }, arms, otherwise) => {
    if (
      arms.every(isTrueLit) &&
      Option.match(otherwise, { onNone: () => true, onSome: isTrueLit }) &&
      (acceptsNull || Option.isSome(otherwise) || nonNullGoal(on, shape).length === 0)
    ) {
      return lit(true)
    }
    const body = Node.Match({
      on,
      cases: cases.map(([label], index) => [label, arms[index]!] as const),
      otherwise,
    })
    return acceptsNull && Option.isNone(otherwise) ? call(orOp, call(isNullOp, on), body) : body
  },
})

const holdRecordGoals = (
  held: SchemaAST.AST,
  target: ReadonlyArray<string>,
  value: Node.Node,
  shape: Shape,
  destination?: WriteHolds,
): Node.Node => {
  const acceptsNull = nullWriteAt(held, target) === 'fits'
  return readRecordWrite(held, target, value, {
    record: (member, given) => {
      const memberSchema = rebuilt(Schema.make<Schema.Top>(member))
      const own = shapeOf([[['state', ...target], memberSchema]])
      const fields = new Map(member.propertySignatures.map(p => [p.name, p.type]))
      const goals = given.flatMap(([name, field]) => {
        const atSegs = [...target, name]
        const info = own.paths.get(Path.format(['state', ...atSegs]))
        const receiver = fields.get(name)
        if (info === undefined || receiver === undefined) {
          throw unsupported(
            `a write to "${Path.format(atSegs)}", whose Schema the solver does not read`,
          )
        }
        // A null given to a key that may be left out leaves it out.
        const omits = mayHold(receiver).absentWrite === 'omit'
        if (omits && Node.$is('Lit')(field) && field.value === null) return []
        const checks = holdWriteGoals(own, info, atSegs, field, shape)
        return omits && checks.length > 0
          ? [call(orOp, call(isNullOp, field), conjoin(checks))]
          : checks
      })
      return conjoin(goals)
    },
    ...keptGoals(shape, acceptsNull),
    literal: each => literalHoldGoal(held, each, destination),
    stray: () => {
      throw unsupported('a record constructor with no matching destination member')
    },
    ...holdBranches(acceptsNull, shape),
  })
}

/** Whether a list holds no null element of `ast`: one it refuses, or one a key left out would stand for. */
const elementRefusesNull = (ast: SchemaAST.AST): boolean =>
  nullWriteAt(ast, []) === 'refused' || mayHold(ast).absentWrite === 'omit'

const holdElementGoals = (
  elementAst: SchemaAST.AST,
  element: Node.Node,
  shape: Shape,
): ReadonlyArray<Node.Node> => {
  if (Node.$is('Lit')(element) && element.value !== null) {
    return unlessTrue(literalHoldGoal(elementAst, element.value))
  }
  if (isRecordWrite(element, [])) {
    return unlessTrue(holdRecordGoals(elementAst, [], element, shape))
  }
  let source: PathInfo | undefined
  if (Node.$is('Path')(element)) source = storedAt(shape, element)
  // A copied row can carry a null in a required child. A choice between
  // a copy and a constructor owes the same checks on the arm it takes.
  if (
    (source?.sort === 'struct' && source.ast !== elementAst) ||
    Node.$is('If')(element) ||
    Node.$is('Match')(element)
  ) {
    const row = shapeOf([[[], Schema.make(elementAst)]])
    const root = row.paths.get(Path.format([]))
    if (root?.sort === 'struct') return holdWriteGoals(row, root, [], element, shape)
  }
  return elementRefusesNull(elementAst) ? nonNullGoal(element, shape) : []
}

const holdListGoals = (
  ast: SchemaAST.AST,
  { op, args }: Node.Call,
  shape: Shape,
  sourceGoals: (source: Node.Node) => ReadonlyArray<Node.Node>,
): ReadonlyArray<Node.Node> => {
  const [list] = membersDroppingChecks(ast)
  if (list === undefined || !SchemaAST.isArrays(list)) return []
  if (Node.isForeign(op)) return []
  // Include inserts only non-null scalars. A null argument leaves the source intact.
  if (op.id === 'arr.move' || op.id === 'arr.exclude' || op.id === 'arr.include') {
    return args[0] === undefined ? [] : sourceGoals(args[0])
  }
  if (op.id === 'arr.with') {
    const [base, index, element] = args
    if (
      base === undefined ||
      index === undefined ||
      element === undefined ||
      list.rest.length > 1
    ) {
      return []
    }
    const named: ReadonlyArray<readonly [SchemaAST.AST, Node.Node]> = [
      ...list.elements.map((position, idx) => [position, call(isOp, index, lit(idx))] as const),
      ...list.rest.map(
        rest =>
          [
            rest,
            call(
              coalesceOp,
              call(
                andOp,
                call(gteOp, index, lit(list.elements.length)),
                call(ltOp, index, call(countOp, base)),
              ),
              lit(false),
            ),
          ] as const,
      ),
    ]
    return [
      ...sourceGoals(base),
      ...named.flatMap(([position, names]) =>
        holdElementGoals(position, element, shape).map(goal =>
          call(orOp, call(notOp, names), goal),
        ),
      ),
    ]
  }
  if (op.id === 'arr.append' && args[0] !== undefined && args[1] !== undefined) {
    const rest = list.rest[0]
    return [
      ...sourceGoals(args[0]),
      ...(rest === undefined ? [] : holdElementGoals(rest, args[1], shape)),
    ]
  }
  return []
}

/** Goals asserting that a write's `Hold` cannot refuse with `invalidWrite` (`Why.Invalid`). */
const holdWriteGoals = (
  targetShape: Shape,
  info: PathInfo,
  target: ReadonlyArray<string>,
  value: Node.Node,
  shape: Shape,
  destination?: WriteHolds,
): ReadonlyArray<Node.Node> => {
  if (isRecordWrite(value, target)) {
    return unlessTrue(holdRecordGoals(info.ast, target, value, shape, destination))
  }
  if (Node.$is('Lit')(value) && value.value !== null && typeof value.value === 'object') {
    return unlessTrue(literalHoldGoal(info.held ?? info.ast, value.value, destination))
  }
  // A choice beneath a list operation owes the same destination holds as a direct write.
  const sourceGoals = (node: Node.Node) =>
    holdWriteGoals(targetShape, info, target, node, shape, destination)
  if (Node.$is('If')(value) || Node.$is('Match')(value)) {
    const arm = (node: Node.Node) => conjoin(sourceGoals(node))
    const reader = holdBranches(info.nullWrite === 'fits', shape)
    if (Node.$is('If')(value)) {
      return unlessTrue(reader.branch(value, arm(value.then), arm(value.otherwise)))
    }
    return unlessTrue(
      reader.match(
        value,
        value.cases.map(([, each]) => arm(each)),
        Option.map(value.otherwise, arm),
      ),
    )
  }
  const goals: Array<Node.Node> = []
  if (info.nullWrite === 'refused') {
    goals.push(...nonNullGoal(value, shape))
  }
  if (info.sort === 'struct' && Node.$is('Path')(value)) {
    if (storedAt(shape, value) !== shape.paths.get(readName(value))) {
      throw unsupported(`what "${Path.format(value.segments)}", read with no Schema, holds`)
    }
    for (const sub of targetShape.paths.values()) {
      if (
        sub.segments.length <= info.segments.length ||
        !Path.isPrefix(info.segments, sub.segments) ||
        sub.element !== undefined ||
        sub.nullWrite !== 'refused'
      ) {
        continue
      }
      const srcSegs = [...value.segments, ...sub.segments.slice(info.segments.length)]
      const source = shape.paths.get(Path.format(srcSegs))
      // A field its own variant leaves out is no null held: the copy leaves it out as well.
      if (source === undefined || takesAbsence(sub.takes, source.absent)) continue
      const read = heldRead(srcSegs)
      const parent = srcSegs.slice(0, -1)
      const parentMayBeAbsent = (shape.paths.get(Path.format(parent))?.flags.length ?? 0) > 0
      goals.push(
        parentMayBeAbsent
          ? call(orOp, call(isNullOp, heldRead(parent)), call(notOp, call(isNullOp, read)))
          : call(notOp, call(isNullOp, read)),
      )
    }
  } else if (Node.$is('Call')(value) && membersDroppingChecks(info.ast).some(SchemaAST.isArrays)) {
    goals.push(...holdListGoals(info.ast, value, shape, sourceGoals))
  }
  return goals
}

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
  spentMs: number,
): Effect.Effect<
  { readonly verdict: Proof; readonly replay: Option.Option<Replay> },
  SolverUnavailableError
> => {
  const ensuresOpt = tr.ensures
  const rules = Expr.refinementsOf(stateSchema).map(rule => Node.inSlice(nodeOf(rule), ['state']))
  const plain = shapeOf(slices)
  const isSetPath = (segments: ReadonlyArray<string>): boolean =>
    plain.paths.get(Path.format(segments))?.distinct === true
  const writes: ReadonlyArray<Write> = tr.writes.map(write => {
    const value = nodeOf(write.value)
    const deduplicates =
      isSetPath(['state', ...write.target]) && !isDistinctSetExpr(value, isSetPath)
    return deduplicates
      ? { target: write.target, value, deduplicates: true, isSetPath }
      : { target: write.target, value, isSetPath }
  })
  const writtenPatches = new Set(
    writes
      .filter(
        ({ value, deduplicates }) =>
          deduplicates !== true &&
          Node.$is('Rows')(value) &&
          value.fold.id === 'patch' &&
          Node.RowsOver.$is('List')(value.over),
      )
      .map(({ value }) => Node.termKey(value)),
  )
  const writtenAppends = new Set(
    writes
      .filter(
        ({ value, deduplicates }) =>
          deduplicates !== true &&
          Node.$is('Call')(value) &&
          value.op.id === 'arr.append' &&
          value.args.length === 2,
      )
      .map(({ value }) => Node.termKey(value)),
  )
  // A top-level transition patch or append that refuses aborts the step, so after writes its count
  // is its list's (or its list's plus one).
  const countWrittenPatches = (node: Node.Node): Node.Node =>
    writtenPatches.size === 0 && writtenAppends.size === 0
      ? node
      : Node.$match(node, {
          Lit: lit => lit,
          Path: path => path,
          Opaque: opaque => opaque,
          Call: ({ op, args }) => {
            const inner = args.map(countWrittenPatches)
            const [arg] = inner
            if (
              !Node.isForeign(op) &&
              op.id === 'arr.count' &&
              inner.length === 1 &&
              arg !== undefined
            ) {
              if (
                writtenPatches.has(Node.termKey(arg)) &&
                Node.$is('Rows')(arg) &&
                arg.fold.id === 'patch' &&
                Node.RowsOver.$is('List')(arg.over)
              ) {
                return call(countOp, arg.over.list)
              }
              if (
                writtenAppends.has(Node.termKey(arg)) &&
                Node.$is('Call')(arg) &&
                arg.op.id === 'arr.append' &&
                arg.args.length === 2
              ) {
                return call(addOp, call(countOp, arg.args[0]!), lit(1))
              }
            }
            return Node.Call({ op, args: inner })
          },
          If: ({ cond, then, otherwise }) =>
            Node.If({
              cond: countWrittenPatches(cond),
              then: countWrittenPatches(then),
              otherwise: countWrittenPatches(otherwise),
            }),
          Match: ({ on, cases, otherwise }) =>
            Node.Match({
              on: countWrittenPatches(on),
              cases: cases.map(([label, arm]) => [label, countWrittenPatches(arm)] as const),
              otherwise: Option.map(otherwise, countWrittenPatches),
            }),
          Rows: rows => Node.mapRows(rows, countWrittenPatches, countWrittenPatches),
        })
  const perRow = rowByRow(plain, writes, [
    nodeOf(tr.when),
    ...rules,
    ...refused,
    ...Option.toArray(Option.map(ensuresOpt, e => nextAsState(nodeOf(e)))),
  ])
  const shape = perRow.size === 0 ? plain : shapeOf(slices, perRow)
  const fits = (): ReadonlyArray<Node.Node> =>
    writes.flatMap(write => {
      const named = Path.format(['state', ...write.target])
      const info = shape.paths.get(named)
      // No goal would say what the Schema asks of a field the solver does not read.
      if (info === undefined) {
        throw unsupported(`a write to "${named}", whose Schema the solver does not read`)
      }
      if (isRecordWrite(write.value, write.target)) {
        return [recordFits(info.ast, write.target, write.value, shape)]
      }
      return [
        ...writtenFits(info, write.value, shape),
        ...unionFits(info, write.value, shape),
        ...copyFits(shape, info, write.value, shape),
      ]
    })
  const writePreconditions = (write: Write, index: number): ReadonlyArray<Node.Node> =>
    writePreconditionGoals(stateSchema.ast, write, writes.slice(0, index), shape)

  // Only a strict hold on the same selector establishes uniqueness. A union's
  // other arm can store a list without ever running the keyed plan.
  const keysDistinct = ({ target, value }: Write, index: number): ReadonlyArray<Node.Node> => {
    const list = shape.paths.get(Path.format(['state', ...target]))
    if (
      list?.held === undefined ||
      list.positions === undefined ||
      !Node.$is('Call')(value) ||
      Node.isForeign(value.op) ||
      value.op.id !== 'arr.append' ||
      value.args.length !== 2 ||
      !Node.$is('Path')(value.args[0]!) ||
      readName(value.args[0]!) !== Path.format(list.segments) ||
      !Node.$is('Path')(value.args[1]!)
    ) {
      return []
    }
    const write = tr.writes[index]!
    let plan = (write.holds ?? write.optionHold)?.held
    while (plan !== undefined && (HoldPlan.$is('Absence')(plan) || HoldPlan.$is('Option')(plan))) {
      if (HoldPlan.$is('Option')(plan) && plan.onlyIfOption === true) return []
      plan = Option.getOrUndefined(plan.inner)
    }
    const declaration = keyDeclarationOfAst(list.held)
    if (
      plan === undefined ||
      !HoldPlan.$is('Keyed')(plan) ||
      plan.fallbackOnIllTyped === true ||
      declaration === undefined ||
      plan.field !== declaration.field ||
      plan.structuredRef !== declaration.structured
    )
      return []
    const row = value.args[1]
    // Not known to be the rows' own key as the solver holds it, so nothing is said of it.
    if (heldAt(shape, row) === undefined) return []
    const fields = declaration.structured?.fields ?? [declaration.field]
    const readKey = (segments: ReadonlyArray<string>, field: string) =>
      heldRead([...segments, field])
    const matches = (index: number): Node.Node =>
      fields
        .map(field =>
          call(
            isOp,
            readKey(positionSegments(list.segments, index), field),
            readKey(row.segments, field),
          ),
        )
        .reduce((all, part) => call(andOp, all, part))
    return Array.from({ length: list.positions.max }, (_, index) =>
      call(
        orOp,
        call(lteOp, call(countOp, heldRead(list.segments)), lit(index)),
        call(notOp, matches(index)),
      ),
    )
  }

  const substituteNext = (node: Node.Node): Node.Node =>
    nextAfter(node, stateSchema.ast, writes, refuseUnfollowable)

  let reachAll: ReadonlyArray<Node.Node>
  const earlyStages: Array<{
    readonly pre: ReadonlyArray<Node.Node>
    readonly goals: ReadonlyArray<Node.Node>
  }> = []
  const unsupportedGoal = (error: unknown) => {
    if (!(error instanceof LowerUnsupportedError)) throw error
    const detail = explain(error)
    return Verdict.Unknown(detail, Option.some({ kind: 'unsupported', detail }))
  }
  try {
    // Variant and parent checks precede this Hold. A duplicate refusal comes
    // after holding the rows, so only subsequent writes and Written may use it.
    const reachSoFar: Array<Node.Node> = []
    for (let i = 0; i < writes.length; i++) {
      const write = writes[i]!
      const pre = writePreconditions(write, i)
      reachSoFar.push(...pre)
      if (pre.some(isFalseLit)) break
      const named = Path.format(['state', ...write.target])
      const info = shape.paths.get(named)
      if (info === undefined) {
        throw unsupported(`a write to "${named}", whose Schema the solver does not read`)
      }
      const destination = tr.writes[i]!
      const holdGoals = holdWriteGoals(
        shape,
        info,
        write.target,
        write.value,
        shape,
        destination.holds ?? destination.optionHold,
      )
      if (holdGoals.length > 0) {
        earlyStages.push({ pre: [...reachSoFar], goals: holdGoals })
      }
      reachSoFar.push(...keysDistinct(write, i))
    }
    reachAll = reachSoFar
  } catch (error) {
    return Effect.succeed({ verdict: unsupportedGoal(error), replay: Option.none() })
  }

  let replayed = Option.none<Replay>()
  const leavesDomain = outside(stateSchema)
  const withGiven = (additionalGiven: ReadonlyArray<Node.Node>): ReadonlyArray<Node.Node> =>
    concatGiven([nodeOf(tr.when), ...rowsMeetTheirRules(writes, shape)], additionalGiven)
  const ask = (
    additionalGiven: ReadonlyArray<Node.Node>,
    stageGoals: ReadonlyArray<Node.Node>,
    elapsed: number,
  ) =>
    refute(
      slices,
      withGiven(additionalGiven),
      stageGoals,
      options,
      env => {
        const before = at(env, ['state']) as State
        const input = at(env, ['input']) as Input
        const supplied = (at(env, ['supplied']) ?? {}) as Supplied
        const stepped = Transition.run(
          tr as Transition.Transition<State, Input, Emit, unknown>,
          before,
          input,
          supplied,
        )
        const suppliedOpt = Transition.declaresSupplied(tr) ? Option.some(supplied) : Option.none()
        if (Result.isFailure(stepped)) {
          // The shared replay says what kind of refusal it is, so one that breaks no claim, an evaluation's
          // or a carried owner's is never taken for a counterexample to the state's Schema.
          const observed = observeTransitionStep(stateSchema, tr, {
            state: before,
            input,
            supplied,
          })
          if (observed.kind === 'written-schema') {
            replayed = Option.some({
              before,
              input,
              supplied: suppliedOpt,
              after: Option.some(observed.candidate),
              cause: RefutationCause.WrittenSchema({ place: formatPlace(observed.why.at) }),
            })
            return true
          }
          if (observed.kind === 'write-hold') {
            const target = Origin.$is('Write')(observed.why.origin)
              ? Option.some(observed.why.origin.target)
              : Option.none()
            replayed = Option.some({
              before,
              input,
              supplied: suppliedOpt,
              after: candidateOf(tr, before, input, supplied),
              cause: RefutationCause.WriteHold({
                place: formatPlace(observed.why.at),
                target,
              }),
            })
            return true
          }
          return false
        }
        const schemaOk = !leavesDomain(stepped.success)
        const ensuresOk = Option.match(ensuresOpt, {
          onNone: () => true,
          onSome: e =>
            holdsOf(nodeOf(e), { state: before, input, supplied, next: stepped.success }),
        })
        if (schemaOk && ensuresOk) return false
        replayed = Option.some({
          before,
          input,
          supplied: suppliedOpt,
          after: Option.some(stepped.success),
          cause: !schemaOk
            ? RefutationCause.OutsideSchema()
            : RefutationCause.Ensures({
                expression: Option.match(ensuresOpt, {
                  onNone: () => '',
                  onSome: Expr.show,
                }),
              }),
        })
        return true
      },
      elapsed,
      [...perRow],
    )
  // An unsupported Written goal cannot erase an earlier Hold counterexample.
  const askWritten = (elapsed: number): ReturnType<typeof ask> => {
    try {
      const goals = [
        ...rules.map(rule =>
          countWrittenPatches(afterWrites(rule, stateSchema.ast, writes, refuseUnfollowable)),
        ),
        ...fits(),
        ...refused.map(neverTaken),
        ...(Option.isSome(ensuresOpt)
          ? [countWrittenPatches(substituteNext(nodeOf(ensuresOpt.value)))]
          : []),
      ]
      // A step that goes through has evaluated each write's value, whole: `n + 1` it wrote is a safe integer.
      // What a patch writes to a row, or one arm gives, may not have been evaluated, and is not assumed.
      const evaluated = writes.flatMap(({ value }) =>
        !Node.$is('Path')(value) && Option.isSome(kindOf(value)) ? [scalarDefined(value)] : [],
      )
      return ask([...reachAll, ...evaluated], goals, elapsed)
    } catch (error) {
      return Effect.succeed({ verdict: unsupportedGoal(error), env: Option.none() })
    }
  }
  const reachAllImpossible = reachAll.some(isFalseLit)
  const vacuousTrue = (elapsed: number) =>
    Effect.map(
      underFacts(
        Verdict.True(Option.some({ ...Verdict.Proved('z3'), vacuous: true })),
        slices,
        withGiven(reachAll),
        options,
        elapsed,
        [...perRow],
      ),
      verdict => ({ verdict, replay: Option.none<Replay>() }),
    )
  if (earlyStages.length === 0) {
    if (reachAllImpossible) return vacuousTrue(spentMs)
    return Effect.map(askWritten(spentMs), ({ verdict }) => ({
      verdict,
      replay: replayed,
    }))
  }
  return Effect.gen(function* () {
    const startedAt = Date.now()
    let firstUnknown: Option.Option<Proof> = Option.none()
    let lastTrue: Option.Option<Proof> = Option.none()
    for (const stage of earlyStages) {
      const { verdict } = yield* ask(stage.pre, stage.goals, spentMs + (Date.now() - startedAt))
      if (Verdict.isFalse(verdict)) return { verdict, replay: replayed }
      if (Verdict.isTrue(verdict)) lastTrue = Option.some(verdict)
      else if (Option.isNone(firstUnknown)) firstUnknown = Option.some(verdict)
    }
    if (!reachAllImpossible) {
      const { verdict } = yield* askWritten(spentMs + (Date.now() - startedAt))
      if (Verdict.isFalse(verdict)) return { verdict, replay: replayed }
      if (Verdict.isTrue(verdict)) lastTrue = Option.some(verdict)
      else if (Option.isNone(firstUnknown)) firstUnknown = Option.some(verdict)
    }
    if (Option.isSome(firstUnknown)) return { verdict: firstUnknown.value, replay: Option.none() }
    if (reachAllImpossible) return yield* vacuousTrue(spentMs + (Date.now() - startedAt))
    return {
      verdict: Option.getOrElse(lastTrue, () => Verdict.True(Option.some(Verdict.Proved('z3')))),
      replay: Option.none(),
    }
  })
}
