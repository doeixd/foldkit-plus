/**
 * Write-safety goal builders shared by `mutantEquivalence.ts` to prove that
 * differing write lists cannot refuse in `Writes` or `Written` (Rule 24).
 */
import { Option, Result, type Schema } from 'effect'
import { nodeOf } from './term.js'
import {
  afterWrites,
  heldRead,
  isDistinctSetExpr,
  isRecordWrite,
  type Write,
} from './abstract/readers.js'
import * as Expr from './expr.js'
import * as Node from './node.js'
import { keyDeclarationOfAst } from './ops/arrKeyed.js'
import { countOp } from './ops/arrOps.js'
import { andOp, notOp, orOp } from './ops/bool.js'
import { isOp } from './ops/eq.js'
import { lteOp } from './ops/ord.js'
import * as Path from './path.js'
import {
  copyFits,
  positionSegments,
  readName,
  recordFits,
  refuseUnfollowable,
  unionFits,
  unsupported,
  writePreconditionGoals,
  writtenFits,
  type Shape,
  heldAt,
} from './prove/readers.js'
import { sameChecks, sameOwnerChecks, sameVariantResult, sameWriteHoldsOpt } from './sameDuties.js'
import { areSame, bothSame } from './schemaSame.js'
import type { Accepts, Keeps, Owner, VariantWrite } from './transitionShape.js'
import type { WriteHolds } from './writeHolds.js'
import { compileHoldPlan } from './writeHoldsOf.js'

const call = (op: Node.Op, ...args: ReadonlyArray<Node.Node>): Node.Node => Node.Call({ op, args })
const lit = (value: unknown): Node.Node => Node.Lit({ value })

const isUnclearText = (s: string): boolean => Node.wellFormed(s) !== s || s.includes('\uFFFD')

const hasUnclearTextValue = (value: unknown): boolean => {
  if (typeof value === 'string') return isUnclearText(value)
  if (Array.isArray(value)) return value.some(hasUnclearTextValue)
  if (typeof value === 'object' && value !== null) {
    return Object.values(value).some(hasUnclearTextValue)
  }
  return false
}

/** Whether `node` contains a string literal with a lone UTF-16 surrogate or `U+FFFD`. */
export const hasUnclearText = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => hasUnclearTextValue(value),
    Path: () => false,
    Opaque: () => false,
    Call: ({ args }) => args.some(hasUnclearText),
    If: ({ cond, then, otherwise }) =>
      hasUnclearText(cond) || hasUnclearText(then) || hasUnclearText(otherwise),
    Match: ({ on, cases, otherwise }) =>
      hasUnclearText(on) ||
      cases.some(([, arm]) => hasUnclearText(arm)) ||
      Option.exists(otherwise, hasUnclearText),
    Rows: rows =>
      hasUnclearText(Node.rowsSource(rows.over)) || Node.rowsBody(rows).some(hasUnclearText),
  })

const sameValueStrict = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => sameValueStrict(v, b[i]))
  }
  if (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null) {
    if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false
    const ka = Object.keys(a)
    const kb = Object.keys(b)
    return (
      ka.length === kb.length &&
      ka.every(
        k =>
          Object.prototype.hasOwnProperty.call(b, k) &&
          sameValueStrict(Reflect.get(a, k), Reflect.get(b, k)),
      )
    )
  }
  return false
}

/** Whether two nodes with equal `Node.termKey` also have strictly `Object.is`-identical literals (distinguishing nested `-0` from `+0`). */
export const sameLitsStrict = (a: Node.Node, b: Node.Node): boolean =>
  Node.$match(a, {
    Lit: ({ value }) => Node.$is('Lit')(b) && sameValueStrict(value, b.value),
    Path: () => Node.$is('Path')(b),
    Opaque: () => Node.$is('Opaque')(b),
    Call: ({ args }) =>
      Node.$is('Call')(b) &&
      args.length === b.args.length &&
      args.every((arg, i) => sameLitsStrict(arg, b.args[i]!)),
    If: ({ cond, then, otherwise }) =>
      Node.$is('If')(b) &&
      sameLitsStrict(cond, b.cond) &&
      sameLitsStrict(then, b.then) &&
      sameLitsStrict(otherwise, b.otherwise),
    Match: ({ on, cases, otherwise }) =>
      Node.$is('Match')(b) &&
      sameLitsStrict(on, b.on) &&
      cases.length === b.cases.length &&
      cases.every(([, arm], i) => sameLitsStrict(arm, b.cases[i]![1])) &&
      Option.match(otherwise, {
        onNone: () => Option.isNone(b.otherwise),
        onSome: arm => Option.isSome(b.otherwise) && sameLitsStrict(arm, b.otherwise.value),
      }),
    Rows: rows => {
      if (!Node.$is('Rows')(b)) return false
      const ba = Node.rowsBody(rows)
      const bb = Node.rowsBody(b)
      return (
        sameLitsStrict(Node.rowsSource(rows.over), Node.rowsSource(b.over)) &&
        ba.length === bb.length &&
        ba.every((n, i) => sameLitsStrict(n, bb[i]!))
      )
    },
  })

const sameOptRef = <A>(a: Option.Option<A>, b: Option.Option<A>): boolean =>
  Option.match(a, {
    onNone: () => Option.isNone(b),
    onSome: va => Option.isSome(b) && va === b.value,
  })

const sameRecordedAdmission = (a: Keeps['recorded'], b: Keeps['recorded']): boolean => {
  if (a === b) return true
  const sameVal = (va: Keeps['recorded']['input'], vb: Keeps['recorded']['input']): boolean =>
    Option.match(va, {
      onNone: () => Option.isNone(vb),
      onSome: ea =>
        Option.isSome(vb) &&
        sameChecks(ea.accepts, vb.value.accepts) &&
        sameOptRef(ea.keeps, vb.value.keeps),
    })
  const sameState = Option.match(a.state, {
    onNone: () => Option.isNone(b.state),
    onSome: sa =>
      Option.isSome(b.state) &&
      sa.written === b.state.value.written &&
      sameOwnerChecks(sa.owners, b.state.value.owners),
  })
  return sameVal(a.input, b.input) && sameVal(a.supplied, b.supplied) && sameState
}

interface TransitionObligations {
  readonly stateSchema: Option.Option<Schema.Top>
  readonly inputSchema: Option.Option<Schema.Top>
  readonly suppliedSchema: Option.Option<Schema.Top>
  readonly carried: ReadonlyArray<Owner>
  readonly accepts: Accepts
  readonly keeps: Keeps
  readonly writes: ReadonlyArray<{
    readonly target: ReadonlyArray<string>
    readonly variant: Result.Result<VariantWrite, string>
    readonly holds?: WriteHolds | undefined
    readonly optionHold?: WriteHolds | undefined
  }>
}

/**
 * Whether two transitions enforce identical executable admission, state, owner,
 * recorded-check, variant, and write-hold obligations. Returns `false` whenever
 * equality cannot be established (so equivalence declines to `Unknown`).
 */
export const sameTransitionSchemas = (
  t1: TransitionObligations,
  t2: TransitionObligations,
): boolean => {
  if (
    !bothSame(t1.stateSchema, t2.stateSchema) ||
    !bothSame(t1.inputSchema, t2.inputSchema) ||
    !bothSame(t1.suppliedSchema, t2.suppliedSchema) ||
    !sameChecks(t1.accepts.input, t2.accepts.input) ||
    !sameChecks(t1.accepts.supplied, t2.accepts.supplied) ||
    Option.isSome(t1.keeps.input) !== Option.isSome(t2.keeps.input) ||
    Option.isSome(t1.keeps.supplied) !== Option.isSome(t2.keeps.supplied) ||
    Option.isSome(t1.keeps.written) !== Option.isSome(t2.keeps.written) ||
    !sameOwnerChecks(t1.keeps.owners, t2.keeps.owners) ||
    !sameRecordedAdmission(t1.keeps.recorded, t2.keeps.recorded) ||
    t1.carried.length !== t2.carried.length ||
    !t1.carried.every(
      (oa, i) =>
        Path.format(oa.at) === Path.format(t2.carried[i]!.at) &&
        areSame(oa.schema.ast, t2.carried[i]!.schema.ast),
    )
  ) {
    return false
  }
  // Schema-less live `keeps` closures cannot be compared structurally: require identical reference.
  if (
    Option.isNone(t1.inputSchema) &&
    Option.isNone(t1.keeps.recorded.input) &&
    !sameOptRef(t1.keeps.input, t2.keeps.input)
  ) {
    return false
  }
  if (
    Option.isNone(t1.suppliedSchema) &&
    Option.isNone(t1.keeps.recorded.supplied) &&
    !sameOptRef(t1.keeps.supplied, t2.keeps.supplied)
  ) {
    return false
  }
  if (
    Option.isNone(t1.stateSchema) &&
    t1.carried.length === 0 &&
    Option.isNone(t1.keeps.recorded.state) &&
    !sameOptRef(t1.keeps.written, t2.keeps.written)
  ) {
    return false
  }
  const t2Writes = new Map(t2.writes.map(w => [Path.format(w.target), w] as const))
  for (const w1 of t1.writes) {
    const w2 = t2Writes.get(Path.format(w1.target))
    if (w2 === undefined) continue
    if (
      !sameVariantResult(w1.variant, w2.variant) ||
      !sameWriteHoldsOpt(w1.holds, w2.holds) ||
      !sameWriteHoldsOpt(w1.optionHold, w2.optionHold)
    ) {
      return false
    }
  }
  return true
}

/**
 * Why differing write lists cannot be proved safe using `stateSchema` alone, or
 * none when `t1`'s state obligations match `stateSchema` with no extra recorded checks.
 */
export const differingWritesStateProblem = (
  stateSchema: Schema.Top,
  t1: Pick<TransitionObligations, 'stateSchema' | 'keeps'>,
): Option.Option<string> => {
  if (Option.isSome(t1.stateSchema) && !areSame(t1.stateSchema.value.ast, stateSchema.ast)) {
    return Option.some(
      'transition state Schema differs from the external state Schema across differing write lists',
    )
  }
  if (
    Option.isSome(t1.keeps.recorded.state) ||
    (Option.isNone(t1.stateSchema) && Option.isSome(t1.keeps.written))
  ) {
    return Option.some(
      'recorded state checks cannot be proved equivalent across differing write lists',
    )
  }
  return Option.none()
}

/**
 * Why differing write lists are not proved where one writes a value that holds an `Option`,
 * or none when no write does.
 *
 * Costs an answer for a write straight into an `Option`, which the solver refuted in each
 * pair tried without this. No false proof was found without it.
 *
 * A value that also holds a keyed list or a set is let through, so that one left as it is
 * keeps its answer: `recordFits` (`prove/transition.ts`) refuses a field built as an `Option`,
 * and the lowering refuses a literal that holds one (`literal`, `prove/lowerTerms.ts`), so
 * `Option.some(null)`, which reads as null as `Option.none()` does, is not taken for it.
 */
export const differingWritesOptionProblem = (
  stateSchema: Schema.Top,
  writes: ReadonlyArray<{ readonly target: ReadonlyArray<string> }>,
): Option.Option<string> =>
  writes.some(w =>
    Option.exists(compileHoldPlan(stateSchema.ast, w.target), held => !held.hasKeyedOrSet),
  )
    ? Option.some(
        'a write of a value that holds an Option cannot be proved equivalent across differing write lists',
      )
    : Option.none()

/** Build `Write` descriptors with `deduplicates: true` on non-distinct writes to `Sets.of` targets. */
export const toDeduplicatingWrites = (
  writes: ReadonlyArray<{
    readonly target: ReadonlyArray<string>
    readonly value: Path.Expr<never, unknown>
  }>,
  shape: Shape,
): ReadonlyArray<Write> => {
  const isSetPath = (segments: ReadonlyArray<string>): boolean =>
    shape.paths.get(Path.format(segments))?.distinct === true
  return writes.map(w => {
    const value = nodeOf(w.value)
    const deduplicates = isSetPath(['state', ...w.target]) && !isDistinctSetExpr(value, isSetPath)
    return deduplicates
      ? { target: w.target, value, deduplicates: true }
      : { target: w.target, value }
  })
}

/**
 * Goals asserting that `writes` never refuse in `Writes` or `Written`
 * (`variantsHeld`, `parentsPresent`, `keysDistinct`, `fits`, state rules, and
 * `carried` owner rules).
 */
export const writeSafetyGoals = (
  stateSchema: Schema.Codec<unknown, unknown, unknown, unknown>,
  carried: ReadonlyArray<{ readonly schema: Schema.Top; readonly at: ReadonlyArray<string> }>,
  writes: ReadonlyArray<Write>,
  shape: Shape,
): ReadonlyArray<Node.Node> => {
  if (carried.length > 0) {
    throw unsupported('carried owners cannot be proved equivalent across differing write lists')
  }
  const goals: Array<Node.Node> = []
  for (let i = 0; i < writes.length; i++) {
    goals.push(...writePreconditionGoals(stateSchema.ast, writes[i]!, writes.slice(0, i), shape))
  }
  for (const { target, value } of writes) {
    const list = shape.paths.get(Path.format(['state', ...target]))
    const keyed = list?.held === undefined ? Option.none() : Path.keyedListOf(list.held)
    if (Option.isNone(keyed) || list === undefined) continue
    if (Node.$is('Path')(value) && readName(value) === Path.format(list.segments)) continue
    if (Node.$is('Lit')(value)) continue
    if (
      list.positions !== undefined &&
      Node.$is('Call')(value) &&
      value.op.id === 'arr.append' &&
      value.args.length === 2 &&
      Node.$is('Path')(value.args[0]!) &&
      readName(value.args[0]!) === Path.format(list.segments) &&
      Node.$is('Path')(value.args[1]!)
    ) {
      const row = value.args[1]
      if (heldAt(shape, row) === undefined) {
        throw unsupported(`the key of "${Path.format(row.segments)}", read as its Schema does not`)
      }
      const fields = keyDeclarationOfAst(list.held!)?.structured?.fields ?? [keyed.value.field]
      const readKey = (segments: ReadonlyArray<string>, field: string) =>
        heldRead([...segments, field])
      for (let index = 0; index < list.positions.max; index++) {
        const matches = fields
          .map(field =>
            call(
              isOp,
              readKey(positionSegments(list.segments, index), field),
              readKey(row.segments, field),
            ),
          )
          .reduce((acc, part) => call(andOp, acc, part))
        goals.push(
          call(
            orOp,
            call(lteOp, call(countOp, heldRead(list.segments)), lit(index)),
            call(notOp, matches),
          ),
        )
      }
      continue
    }
    throw unsupported(`keyed list write to "${Path.format(target)}" cannot be proved key-distinct`)
  }
  for (const write of writes) {
    const named = Path.format(['state', ...write.target])
    const info = shape.paths.get(named)
    if (info === undefined) {
      throw unsupported(`a write to "${named}", whose Schema the solver does not read`)
    }
    if (isRecordWrite(write.value, write.target)) {
      goals.push(recordFits(info.ast, write.target, write.value, shape))
    } else {
      goals.push(
        ...writtenFits(info, write.value, shape),
        ...unionFits(info, write.value, shape),
        ...copyFits(shape, info, write.value, shape),
      )
    }
  }
  const stateRules = Expr.refinementsOf(stateSchema).map(rule =>
    Node.inSlice(nodeOf(rule), ['state']),
  )
  for (const rule of stateRules) {
    goals.push(afterWrites(rule, stateSchema.ast, writes, refuseUnfollowable))
  }
  return goals
}
