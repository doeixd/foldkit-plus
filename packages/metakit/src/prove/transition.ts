import { Effect, Option, Result, Schema, SchemaAST } from 'effect'
import type { Slice } from '../abstract/check.js'
import {
  afterWrites,
  checkTransitionGaps,
  hasWrapperChecks,
  isDistinctSetExpr,
  isRecordWrite,
  project,
  readRecordWrite,
  takesAbsence,
  type Unfollowable,
  type Write,
} from '../abstract/readers.js'
import { absenceOf } from '../absence.js'
import * as Expr from '../expr.js'
import * as Node from '../node.js'
import { keyDeclarationOfAst } from '../ops/arrKeyed.js'
import { countOp } from '../ops/arrOps.js'
import { andOp, notOp, orOp } from '../ops/bool.js'
import { inOp, isOp } from '../ops/eq.js'
import { isAlwaysInteger } from '../ops/integerTerm.js'
import { addOp } from '../ops/num.js'
import { coalesceOp, isNullOp } from '../ops/optOps.js'
import { lteOp } from '../ops/ord.js'
import { textChecksOf } from '../ops/textChecks.js'
import * as Path from '../path.js'
import type { ProveOptions } from '../prove.js'
import { isInteger, present as presentMembers } from '../schemaAdmits.js'
import { rebuilt } from '../schemaRebuild.js'
import * as Transition from '../transition.js'
import { takesExactly, variantChecks } from '../variantWrite.js'
import * as Verdict from '../verdict.js'
import { makesFinite, unionFits, writtenFits } from './fits.js'
import { literalKind, writtenKind } from './fitsKinds.js'
import { explain, LowerUnsupportedError } from '../passes/error.js'
import * as Front from '../passes/front.js'
import { frontPipelines, fronted } from './frontPipelines.js'
import { readName, unsupported } from './lower.js'
import { nextAsState, rowByRow, rowsMeetTheirRules } from './patchRows.js'
import { positionSegments, shapeOf, type PathInfo, type Shape } from './shape.js'
import { partitionFacts } from './facts.js'
import { refute, underFacts } from './refute.js'
import { beforeSolver, type Proof, type SolverUnavailableError } from './solve.js'
import { at, candidateOf, holdsOf, type Replay } from './witness.js'

export { writtenFits } from './fits.js'

/** The prover's policy for a read it cannot follow after the writes: the proof is undecided. */
export const refuseUnfollowable: Unfollowable = (_, reason) => {
  throw unsupported(reason)
}

const call = (op: Node.Op, ...args: ReadonlyArray<Node.Node>): Node.Node => Node.Call({ op, args })
const lit = (value: unknown): Node.Node => Node.Lit({ value })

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
 * (`takesAbsence`); and a leaf of another Schema takes the source's leaf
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
  if (root.sort !== 'struct' || !Node.$is('Path')(value)) return []
  const unlike = () =>
    unsupported(
      `a struct copied from "${Path.format(value.segments)}" whose fields are not the ones "${Path.format(root.segments)}" takes`,
    )
  // An `Option` copied where none is stored, or the reverse, is the wrong value held or not.
  if (shape.paths.get(Path.format(value.segments))?.absent.none !== root.absent.none) throw unlike()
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
    const read = Node.Path({ segments, ast: Option.none() })
    const source = shape.paths.get(Path.format(segments))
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
    if (!takesAbsence(info.absent, source.absent)) {
      const parent = segments.slice(0, -1)
      const parentMayBeAbsent = (shape.paths.get(Path.format(parent))?.flags.length ?? 0) > 0
      goals.push(
        parentMayBeAbsent
          ? call(
              orOp,
              call(isNullOp, Node.Path({ segments: parent, ast: Option.none() })),
              call(notOp, isNull),
            )
          : call(notOp, isNull),
      )
    }
    if (info.sort === 'struct' || narrower(source, info)) continue
    if (!presentMembers(info.ast).some(SchemaAST.isArrays)) {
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
  isAlwaysInteger(field) ||
  (Node.$is('Path')(field) && shape.paths.get(readName(field))?.sort === 'int')

/** Whether `field` matches the scalar type of `ast` (with `rulesOf` emitted separately). */
const fitsScalarType = (ast: SchemaAST.AST, field: Node.Node, shape: Shape): boolean => {
  if (Node.$is('Path')(field) && shape.paths.get(readName(field))?.ast === ast) return true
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
      Option.exists(Option.fromUndefinedOr(shape.paths.get(readName(path))), info =>
        presentMembers(info.ast).some(SchemaAST.isArrays),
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
  given: ReadonlyMap<string, Node.Node>,
  isTargetSet: (segments: ReadonlyArray<string>) => boolean,
  isSourceSet: (segments: ReadonlyArray<string>) => boolean,
): Node.Node =>
  Node.substitutePaths(rule, segments => {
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

/**
 * What a record write at `target` (`isRecordWrite`), whose field's Schema is
 * `held`, asks, as one goal: each record's fields fit the member it is a
 * value of, as a write of each field would (`writtenFits`, `unionFits`,
 * `copyFits`, type/finiteness checks, and `Expr.rulesOf` on `member`), the
 * key present so null fits only a field that takes it; a conditional asks
 * the goal of the branch it takes. A check on a variant or wrapper no rule
 * states, or a record of no member, leaves the proof undecided.
 */
export const recordFits = (
  held: SchemaAST.AST,
  target: ReadonlyArray<string>,
  value: Node.Node,
  shape: Shape,
  rootPrefix: ReadonlyArray<string> = ['state'],
): Node.Node => {
  if (hasWrapperChecks(held)) {
    throw unsupported(`a check on "${Path.format(target)}" written whole`)
  }
  const acceptsNull = absenceOf(held).nullWrite === 'fits'
  return readRecordWrite(held, target, value, {
    record: (member, given, specs) => {
      const memberSchema = rebuilt(Schema.make<Schema.Top>(member))
      const { rules, unread } = Expr.rulesOfExact(memberSchema)
      if (unread.some(check => check.at.length === 0)) {
        throw unsupported(`a check on a variant of "${Path.format(target)}" written whole`)
      }
      const own = shapeOf([[[...rootPrefix, ...target], memberSchema]])
      const specByName = new Map(specs.map(s => [s.name, s] as const))
      const goals = given.flatMap(([name, field]) => {
        const at = [...target, name]
        const info = own.paths.get(Path.format([...rootPrefix, ...at]))
        if (info === undefined) {
          throw unsupported(
            `a write to "${Path.format(at)}", whose Schema the solver does not read`,
          )
        }
        const spec = specByName.get(name)
        if (spec?.option === true && !absenceOf(info.ast).isOption) {
          throw unsupported(
            `"${Path.format(at)}" is built as an Option, which the target Schema does not take`,
          )
        }
        if (isRecordWrite(field, at)) return [recordFits(info.ast, at, field, shape, rootPrefix)]
        const fieldUnread = unread.filter(check => check.at[0] === name)
        const present: PathInfo = {
          ...info,
          nullWrite:
            spec?.omitNull === true && absenceOf(info.ast).forms.omitted
              ? 'fits'
              : info.nullWrite === 'whereAbsent'
                ? 'refused'
                : info.nullWrite,
        }
        if (Node.$is('Lit')(field)) {
          if ((field.value ?? null) === null) return [lit(present.nullWrite === 'fits')]
          if (present.held === undefined) return [lit(takesExactly(info.ast, field.value))]
          return writtenFits(present, field, shape)
        }
        if (present.sort === 'struct') {
          if (fieldUnread.length > 0 || !Node.$is('Path')(field)) {
            throw unsupported(`a write to "${Path.format(at)}" no goal says, written whole`)
          }
          return [...writtenFits(present, field, shape), ...copyFits(own, present, field, shape)]
        }
        if (presentMembers(info.ast).some(SchemaAST.isArrays)) {
          if (!isArrayExpr(field, shape)) {
            throw unsupported(`a non-array write to "${Path.format(at)}" written whole`)
          }
          return writtenFits(present, field, shape)
        }
        if (SchemaAST.isUnion(info.ast)) {
          if (present.literals.length > 0 && present.sort !== 'other') {
            if (fieldUnread.length > 0) {
              throw unsupported(`a check on "${Path.format(at)}" no goal says, written whole`)
            }
            const ok =
              (Node.$is('Path')(field) && shape.paths.get(readName(field))?.ast === info.ast) ||
              Option.exists(
                writtenKind(field, shape),
                kind =>
                  (present.sort === 'text' && kind === 'text') ||
                  (present.sort === 'bool' && kind === 'boolean') ||
                  ((present.sort === 'int' || present.sort === 'real') && kind === 'number'),
              )
            if (!ok) {
              throw unsupported(`a write to "${Path.format(at)}" of incompatible type`)
            }
            return writtenFits(present, field, shape)
          }
          return [...writtenFits(present, field, shape), ...unionFits(present, field, shape)]
        }
        const saidUnread = (check: Expr.UnreadCheck) =>
          check.at.length === 1 && (present.sort === 'text' || Option.exists(check.id, makesFinite))
        if (!fieldUnread.every(saidUnread) || !fitsScalarType(info.ast, field, shape)) {
          throw unsupported(`a write to "${Path.format(at)}" no goal says, written whole`)
        }
        return writtenFits(present, field, shape)
      })
      const givenMap = new Map(given)
      const isTargetSet = (segs: ReadonlyArray<string>): boolean =>
        own.paths.get(Path.format([...rootPrefix, ...target, ...segs]))?.distinct === true
      const isSourceSet = (segs: ReadonlyArray<string>): boolean =>
        shape.paths.get(Path.format(segs))?.distinct === true
      const ruleGoals = rules.map(rule =>
        substituteRecordRule(rule.expr.node, givenMap, isTargetSet, isSourceSet),
      )
      const allGoals = [...goals, ...ruleGoals]
      return allGoals.length === 0
        ? lit(true)
        : allGoals.reduce((all, goal) => call(andOp, all, goal))
    },
    whole: literal =>
      lit(Option.match(literal, { onNone: () => true, onSome: each => takesExactly(held, each) })),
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

export const proveTransition = <State, Input, Emit, Supplied>(
  stateSchema: Schema.Codec<State, unknown, unknown, unknown>,
  given: Transition.Transition<State, Input, Emit, Supplied>,
  options: ProveOptions | undefined,
): Effect.Effect<
  { readonly verdict: Proof; readonly replay: Option.Option<Replay> },
  SolverUnavailableError
> =>
  // Tier 3 runs when the proof does, within its `timeoutMs`, and the solver has what is left.
  Effect.suspend(() => {
    // cast: the front's transition keeps the types of the one it was given (`Front.transition`)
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
      checkTransitionGaps(stateSchema, tr, { assume: assumedNodes }),
    )
    if (Result.isFailure(checked)) return synchronous(checked.failure)
    const { value: tier3, spentMs } = checked.success
    if (Option.isNone(ensuresOpt) && Verdict.isTrue(tier3.verdict)) {
      return Effect.map(
        underFacts(tier3.verdict, slices, [tr.when.node], options, spentMs),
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
  spentMs: number,
): Effect.Effect<
  { readonly verdict: Proof; readonly replay: Option.Option<Replay> },
  SolverUnavailableError
> => {
  const ensuresOpt = tr.ensures
  const rules = Expr.refinementsOf(stateSchema).map(rule => Node.prefix(rule.node, ['state']))
  const plain = shapeOf(slices)
  const isSetPath = (segments: ReadonlyArray<string>): boolean =>
    plain.paths.get(Path.format(segments))?.distinct === true
  const writes: ReadonlyArray<Write> = tr.writes.map(write => {
    const value = write.value.node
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
      .map(({ value }) => Node.key(value)),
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
      .map(({ value }) => Node.key(value)),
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
                writtenPatches.has(Node.key(arg)) &&
                Node.$is('Rows')(arg) &&
                arg.fold.id === 'patch' &&
                Node.RowsOver.$is('List')(arg.over)
              ) {
                return call(countOp, arg.over.list)
              }
              if (
                writtenAppends.has(Node.key(arg)) &&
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
    tr.when.node,
    ...rules,
    ...refused,
    ...Option.toArray(Option.map(ensuresOpt, ({ node }) => nextAsState(node))),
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
  // A write a union's variant does not declare, or a tag written alone to another variant,
  // refuses the step, which is no counterexample.
  const variantsHeld = (): ReadonlyArray<Node.Node> =>
    writes.flatMap(({ target, value }) => {
      const walked = variantChecks(stateSchema.ast, target)
      if (Result.isFailure(walked)) {
        throw unsupported(`"${Path.format(target)}" ${walked.failure}`)
      }
      const tagOf = (at: ReadonlyArray<string>, tag: string) =>
        Node.Path({ segments: ['state', ...at, tag], ast: Option.none() })
      return [
        ...walked.success.checks.map(({ at, tag, allowed }) =>
          call(inOp, tagOf(at, tag), lit(allowed)),
        ),
        ...Option.toArray(walked.success.tagWrite).map(({ at, tag }) =>
          call(isOp, tagOf(at, tag), value),
        ),
      ]
    })

  // An append of a row whose key a held row has is refused by the step (`duplicate-key`), which is
  // no counterexample: the row's key is none a held row's is.
  const keysDistinct = (): ReadonlyArray<Node.Node> =>
    writes.flatMap(({ target, value }) => {
      const list = shape.paths.get(Path.format(['state', ...target]))
      const keyed = list?.held === undefined ? Option.none() : Path.keyedListOf(list.held)
      if (
        list === undefined ||
        list.positions === undefined ||
        Option.isNone(keyed) ||
        !Node.$is('Call')(value) ||
        value.op.id !== 'arr.append' ||
        value.args.length !== 2 ||
        !Node.$is('Path')(value.args[0]!) ||
        readName(value.args[0]!) !== Path.format(list.segments) ||
        !Node.$is('Path')(value.args[1]!)
      ) {
        return []
      }
      const row = value.args[1]
      const fields = keyDeclarationOfAst(list.held!)?.structured?.fields ?? [keyed.value.field]
      const readKey = (segments: ReadonlyArray<string>, field: string) =>
        Node.Path({ segments: [...segments, field], ast: Option.none() })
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
          call(
            lteOp,
            call(countOp, Node.Path({ segments: list.segments, ast: Option.none() })),
            lit(index),
          ),
          call(notOp, matches(index)),
        ),
      )
    })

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
  let variants: ReadonlyArray<Node.Node>
  try {
    variants = variantsHeld()
    goals = [
      ...rules.map(rule => countWrittenPatches(afterWrites(rule, writes, refuseUnfollowable))),
      ...fits(),
      ...refused.map(neverTaken),
      ...(Option.isSome(ensuresOpt)
        ? [countWrittenPatches(substituteNext(ensuresOpt.value.node))]
        : []),
    ]
  } catch (error) {
    if (!(error instanceof LowerUnsupportedError)) throw error
    const detail = explain(error)
    return Effect.succeed({
      verdict: Verdict.Unknown(detail, Option.some({ kind: 'unsupported', detail })),
      replay: Option.none(),
    })
  }

  // A write under a parent that holds no value refuses the step, which is no counterexample.
  const parentsPresent = writes.flatMap(({ target }) =>
    target.slice(0, -1).flatMap((_, at) => {
      const segments = ['state', ...target.slice(0, at + 1)]
      return (shape.paths.get(Path.format(segments))?.flags.length ?? 0) > 0
        ? [call(notOp, call(isNullOp, Node.Path({ segments, ast: Option.none() })))]
        : []
    }),
  )

  let replayed = Option.none<Replay>()
  return Effect.map(
    refute(
      slices,
      [
        tr.when.node,
        ...parentsPresent,
        ...variants,
        ...keysDistinct(),
        ...rowsMeetTheirRules(writes, shape),
      ],
      goals,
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
        if (Result.isFailure(stepped)) {
          // The step refuses the state its writes would leave: that state is the counterexample.
          if (stepped.failure.why._tag !== 'Invalid') return false
          replayed = Option.some({ before, input, after: candidateOf(tr, before, input, supplied) })
          return true
        }
        const schemaOk = Schema.is(stateSchema)(stepped.success)
        const ensuresOk = Option.match(ensuresOpt, {
          onNone: () => true,
          onSome: e => holdsOf(e.node, { state: before, input, supplied, next: stepped.success }),
        })
        if (schemaOk && ensuresOk) return false
        replayed = Option.some({ before, input, after: stepped.success })
        return true
      },
      spentMs,
      [...perRow],
    ),
    ({ verdict }) => ({ verdict, replay: replayed }),
  )
}
