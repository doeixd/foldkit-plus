/**
 * The Tier 3 check of one step of a transition and of a function's result,
 * apart from `check.ts` (whose every export is public) so the prover can read
 * which facts of the state or result Schema it could not show.
 */
import { nodeOf } from '../term.js'
import type { AskedOptions } from '../optionReads.js'
import { Data, Option, Result, Schema, type SchemaAST } from 'effect'
import { membersOf } from '../absenceShape.js'
import { copiedFieldOf } from './fitsTypes.js'
import { recordMovement } from '../heldAlike.js'
import { inOption } from '../placeParts.js'
import { mayHold } from '../mayHold.js'
import { absenceOf, checkKindOfId, nullWriteOf } from '../build.js'
import * as Expr from '../expr.js'
import * as Node from '../node.js'
import { foreignCallsIn } from '../nodeReads.js'
import * as Path from '../path.js'
import type { Transition } from '../transition.js'
import { owedBeyond, owedReason } from '../transitionOwed.js'
import * as Verdict from '../verdict.js'
import {
  afterWrites,
  isDistinctSetExpr,
  isSetSchema,
  nextAfter,
  parentNotNull,
  parentValueAt,
  project,
  type Write,
} from './afterWrites.js'
import {
  collectFields,
  declaredAstAt,
  declaredRead,
  nanUpperBoundsOf,
  pathKey,
  takesAbsence,
  type FieldInfo,
} from './fields.js'
import { normalize, normalizeWritten } from './normalize.js'
import { isRecordWrite, readRecordWrite } from './recordFits.js'
import { replaceReads, type Unfollowable } from './replacedReads.js'
import { refusedBranches } from './refusedBranches.js'
import { abstractOf } from './rowOf.js'
import { storesExactly } from '../storesExactly.js'
import { AbstractState } from './state.js'
import { heldRead, kleeneAnd, proved, provedVacuously, refuted, undecided } from './support.js'
import type { Authentic } from '../made.js'

/** A read no checker can see into: part of a value the transition wrote as a whole. */
const unreadable = (segments: ReadonlyArray<string>): Node.Node =>
  Node.Opaque({
    name: `written:${Path.format(segments)}`,
    gives: Node.termResult,
    reads: Option.none(),
    run: () => null,
  })

/** `node` over the state the writes leave; a read it cannot follow is one no checker sees into. */
export const afterWritesRead = (
  node: Node.Node,
  state: SchemaAST.AST,
  writes: ReadonlyArray<Write>,
): Node.Node => afterWrites(node, state, writes, unreadable)

/** `node` with its reads of `next` made reads of the state the writes leave, as `afterWritesRead` makes them. */
export const nextAfterRead = (
  node: Node.Node,
  state: SchemaAST.AST,
  writes: ReadonlyArray<Write>,
): Node.Node => nextAfter(node, state, writes, unreadable)

const isKindUnread = (check: Expr.UnreadCheck): boolean =>
  Option.exists(check.id, id => Option.isSome(checkKindOfId(id)))

/** Whether `node` (possibly guarded by `null.isNull`) is a built-in upper bound on a field admitting `NaN`. */
const takeNanUpperRule = (node: Node.Node, nanUppers: Map<string, number>): boolean => {
  if (nanUppers.size === 0) return false
  const core =
    Node.$is('Call')(node) &&
    !Node.isForeign(node.op) &&
    node.op.id === 'bool.or' &&
    node.args.length === 2 &&
    Node.$is('Call')(node.args[0]!) &&
    !Node.isForeign(node.args[0]!.op) &&
    node.args[0]!.op.id === 'null.isNull'
      ? node.args[1]!
      : node
  if (
    !Node.$is('Call')(core) ||
    Node.isForeign(core.op) ||
    (core.op.id !== 'ord.lt' && core.op.id !== 'ord.lte') ||
    core.args.length !== 2 ||
    !Node.$is('Path')(core.args[0]!) ||
    core.args[0]!.bound !== undefined ||
    !Node.$is('Lit')(core.args[1]!) ||
    typeof core.args[1]!.value !== 'number'
  ) {
    return false
  }
  const key = `${Node.key(core.args[0]!)}:${core.op.id}:${core.args[1]!.value}`
  const remaining = nanUppers.get(key)
  if (remaining === undefined || remaining <= 0) return false
  nanUppers.set(key, remaining - 1)
  return true
}

/**
 * The rules of `schema`, read under `under`. Built-in upper-only numeric bounds
 * on non-finite numbers are omitted because Effect's `Order.Number` admits `NaN`
 * while `ord.lt` / `ord.lte` refuse it (the upper bound stays in `fieldsOf`).
 * Non-`Kind` unread checks come as opaque terms the state drops, so a refutation
 * without them is `Unknown`.
 */
export const rulesUnder = (schema: Schema.Top, under: Node.SliceAt): ReadonlyArray<Node.Node> => {
  const { rules, unread } = Expr.rulesOfExact(schema)
  const nanUppers = nanUpperBoundsOf(schema.ast, under)
  return [
    ...rules.flatMap(rule => {
      const prefixed = Node.inSlice(nodeOf(rule.expr), under)
      return takeNanUpperRule(prefixed, nanUppers) ? [] : [prefixed]
    }),
    ...unread
      .filter(check => !isKindUnread(check))
      .map(check =>
        Node.Opaque({
          name: `the rule at "${Path.format([...under, ...check.at])}" ${check.describe}`,
          gives: Node.termResult,
          reads: Option.none(),
          run: () => null,
        }),
      ),
  ]
}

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
  transition: Authentic<Transition<S['Type'], I, Emit, Sup>>,
  extra: ReadonlyArray<Node.Node>,
  goals: (
    writes: ReadonlyArray<Write>,
    preInvariants: ReadonlyArray<Node.Node>,
  ) => ReadonlyArray<Node.Node>,
  asked?: AskedOptions,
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

  const isSetPath = (segments: ReadonlyArray<string>): boolean => {
    const info = fields.get(pathKey(segments))
    return info !== undefined && isSetSchema(info.ast)
  }
  const writes: ReadonlyArray<Write> = transition.writes.map(eq => {
    const value = normalize(nodeOf(eq.value))
    const targetInfo = fields.get(pathKey(['state', ...eq.target]))
    const deduplicates =
      targetInfo !== undefined &&
      isSetSchema(targetInfo.ast) &&
      !isDistinctSetExpr(value, isSetPath)
    return deduplicates
      ? { target: eq.target, value, deduplicates: true, isSetPath }
      : { target: eq.target, value, isSetPath }
  })
  const writtenValues = new Set(writes.map(write => Node.termKey(write.value)))
  const postGoals = goals(writes, preInvariants).map(goal => normalizeWritten(goal, writtenValues))
  // Structural preconditions (`InsideOption`, `MissingParent`) for each write `i`,
  // read against the state left by writes `0..i-1`. Never hoisted globally across
  // earlier writes: record-then-narrow checks write `i` before narrowing by `i+1..`.
  const perWriteParents: ReadonlyArray<ReadonlyArray<Node.Node>> = writes.map(({ target }, index) =>
    target
      .slice(0, -1)
      .flatMap((_, at): ReadonlyArray<Node.Node> => {
        const parentSegs = target.slice(0, at + 1)
        const segments = ['state', ...parentSegs]
        const parent = fields.get(pathKey(segments))
        if (parent !== undefined && absenceOf(parent.ast).isOption) {
          return [Node.Lit({ value: false })]
        }
        if (parent?.nullable !== true) return []
        const value = parentValueAt(parentSegs, writes.slice(0, index), unreadable)
        return Option.toArray(parentNotNull(value))
      })
      .map(normalize),
  )
  const hypotheses = [
    ...preInvariants.filter(inv => !Node.$is('Opaque')(inv)),
    ...otherInvariants.filter(inv => !Node.$is('Opaque')(inv)),
    nodeOf(transition.when),
    ...extra,
    ...preInvariants.filter(Node.$is('Opaque')),
    ...otherInvariants.filter(Node.$is('Opaque')),
  ].map(normalize)
  const state = new AbstractState(
    [...hypotheses, ...perWriteParents.flat(), ...postGoals, ...writes.map(write => write.value)],
    fields,
    undefined,
    asked,
    writtenValues,
  )
  for (const hypothesis of hypotheses) state.assume(hypothesis)
  // A write whose value is refused refuses the transition, so no state follows it.
  for (const write of writes) state.assumeEvaluated(write.value)
  return { state, fields, writes, perWriteParents, postGoals, reachable: state.propagate() }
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
    return Result.fail(
      undecided('unsupported', `no Schema for "${Path.format(written)}"`, Path.format(written)),
    )
  }
  // `fits` reads no rule that holds only of the parsed value (`isProjectedRead`), at or under the target.
  let parsedOnly: Verdict.Verdict<never> = proved('zone')
  for (const check of unread) {
    if (Expr.isProjectedRead(check) && Path.isPrefix(written, [...root, ...check.at])) {
      parsedOnly = kleeneAnd(parsedOnly, unreadGap(state, check, root))
    }
  }
  const allFields = Array.from(fields.values())
  const hasChild = (parent: FieldInfo): boolean =>
    allFields.some(
      child =>
        child.segments.length > parent.segments.length &&
        Path.isPrefix(parent.segments, child.segments),
    )
  const inside = allFields.filter(
    info =>
      (info.kind !== 'struct' || !hasChild(info)) &&
      Path.isPrefix(written, info.segments) &&
      info.segments.length > written.length,
  )
  // A read that gives another value than the one its place holds is asked of whole.
  if (
    whole.kind !== 'struct' ||
    inside.length === 0 ||
    !Node.$is('Path')(value) ||
    !state.reads.of(value).kept
  ) {
    return Result.succeed(kleeneAnd(state.fits(value, whole), parsedOnly))
  }
  // A struct written from a path: each field takes the field of the same name.
  if (nullWriteOf(whole.ast) !== 'fits' && !state.hasValue(value)) {
    return Result.fail(
      undecided(
        'refused',
        `"${Path.format(value.segments)}" may be null`,
        Path.format(value.segments),
      ),
    )
  }
  let verdict: Verdict.Verdict<never> = proved('zone')
  for (const info of inside) {
    const from = [...value.segments, ...info.segments.slice(written.length)]
    const part = heldRead(from, declaredAstAt(fields, from))
    verdict = kleeneAnd(verdict, state.fits(part, info))
  }
  // A value rebuilt from its logical read has already had its absences checked as null.
  // Otherwise a whole copy can keep the stored form even when only a variant declares it.
  const rebuilt = Option.exists(
    declaredAstAt(fields, value.segments),
    ast => recordMovement(inOption(ast), whole.ast) === 'read',
  )
  for (const info of fields.values()) {
    if (info.segments.length <= written.length || !Path.isPrefix(written, info.segments)) continue
    const from = [...value.segments, ...info.segments.slice(written.length)]
    const source = copiedFieldOf(fields, from)
    if (source === undefined) {
      verdict = kleeneAnd(
        verdict,
        state.gap(`"${Path.format(from)}" is not declared in every member`, Path.format(from)),
      )
    }
    if (source !== undefined && !takesAbsence(info.takes, source.absent)) {
      if (rebuilt && info.takes.null) continue
      verdict = kleeneAnd(
        verdict,
        undecided(
          'imprecise',
          `"${Path.format(source.segments)}" may hold no value in a way "${Path.format(info.segments)}" does not take`,
          Path.format(info.segments),
        ),
      )
    }
  }
  // Field by field leaves out a check on a struct at or under the target.
  for (const check of unread) {
    const at = [...root, ...check.at]
    if (
      !Expr.isProjectedRead(check) &&
      Path.isPrefix(written, at) &&
      fields.get(pathKey(at))?.kind === 'struct'
    ) {
      verdict = kleeneAnd(verdict, unreadGap(state, check, root))
    }
  }
  return Result.succeed(kleeneAnd(verdict, parsedOnly))
}

/** Whether every unbound path in `node` is declared in `fields`. */
const allPathsKnown = (node: Node.Node, fields: ReadonlyMap<string, FieldInfo>): boolean =>
  Node.$match(node, {
    Lit: () => true,
    Path: path => path.bound !== undefined || declaredRead(fields, path) !== undefined,
    Opaque: () => false,
    Rows: rows =>
      allPathsKnown(Node.rowsSource(rows.over), fields) &&
      Node.rowsBody(rows).every(part => allPathsKnown(part, fields)),
    Call: ({ args }) => args.every(arg => allPathsKnown(arg, fields)),
    If: ({ cond, then, otherwise }) =>
      [cond, then, otherwise].every(part => allPathsKnown(part, fields)),
    Match: ({ on, cases, otherwise }) =>
      [on, ...cases.map(([, arm]) => arm), ...Option.toArray(otherwise)].every(part =>
        allPathsKnown(part, fields),
      ),
  })

/** Substitute fields of a `rec.make` into a rule declared on its struct member. */
const substituteRecordRule = (
  rule: Node.Node,
  member: SchemaAST.AST,
  given: ReadonlyMap<string, Node.Node>,
  unfollowable: Unfollowable,
  isTargetSet: (segments: ReadonlyArray<string>) => boolean,
  isSourceSet: (segments: ReadonlyArray<string>) => boolean,
): Node.Node =>
  replaceReads(rule, [], member, unfollowable, ({ segments }) => {
    const [name, ...rest] = segments
    if (name === undefined) {
      return Option.some(unfollowable(segments, 'a rule reads a record whole'))
    }
    const field = given.get(name)
    if (field === undefined) return Option.some(Node.Lit({ value: null }))
    const resolved = rest.length === 0 ? field : project(field, rest, unfollowable)
    for (let k = 1; k <= segments.length; k++) {
      const prefix = segments.slice(0, k)
      if (!isTargetSet(prefix)) continue
      const atPrefix =
        k === segments.length
          ? resolved
          : k === 1
            ? field
            : project(field, segments.slice(1, k), unfollowable)
      if (!isDistinctSetExpr(atPrefix, isSourceSet)) {
        return Option.some(
          unfollowable(
            segments,
            `a write to the set "${Path.format(prefix)}" deduplicates elements, so the post-write value is not substituted raw`,
          ),
        )
      }
    }
    return Option.some(resolved)
  })

/** Whether `fit` is left open because the value may be refused. */
const mayBeRefused = (fit: Verdict.Verdict<never>): boolean =>
  Verdict.isUnknown(fit) && Option.exists(fit.obligation, ({ kind }) => kind === 'refused')

/**
 * Whether a record write at `target` (`isRecordWrite`), whose field's Schema
 * is `held`, is a value it takes. States where a part of it is refused go into
 * `breaking`: each record's fields against the member it
 * is a value of, as a write of each field would be, the key present. A
 * conditional's branches each fit, or the answer is `Unknown`: a branch that
 * does not fit may never be taken.
 */
const recordFits = (
  state: AbstractState,
  held: SchemaAST.AST,
  target: ReadonlyArray<string>,
  value: Node.Node,
  breaking: Array<AbstractState>,
): Verdict.Verdict<never> => {
  if (membersOf(held).checks.length > 0) {
    return state.gap(
      `a check on "${Path.format(target)}" is one no reader can read, and it is written whole`,
      `a check on "${Path.format(target)}"`,
    )
  }
  const nullWrite = nullWriteOf(held)
  const acceptsNull = nullWrite === 'fits'
  const unless = (reason: string, ...parts: ReadonlyArray<Verdict.Verdict<never>>) =>
    parts.every(Verdict.isTrue) ? proved('zone') : undecided('imprecise', reason)
  return readRecordWrite(held, target, value, {
    record: (member, given) => {
      if ((member.checks ?? []).length > 0) {
        return state.gap(
          `a check on a variant of "${Path.format(target)}" is one no reader can read, and the variant is written whole`,
          'a check on a variant',
        )
      }
      const own = new Map<string, FieldInfo>()
      collectFields(member, ['state', ...target], own)
      let verdict: Verdict.Verdict<never> = proved('zone')
      for (const [name, field] of given) {
        const at = [...target, name]
        const info = own.get(pathKey(['state', ...at]))
        if (info === undefined) {
          return undecided('unsupported', `no Schema for "${Path.format(at)}"`, Path.format(at))
        }
        // The write is given null, not a key left out: it stores one where the field takes one, or leaves the key out.
        const present: FieldInfo = {
          ...info,
          optional: false,
          nullable:
            info.absent.null ||
            info.absent.undefined ||
            info.absent.none ||
            mayHold(info.ast).absentWrite === 'omit',
        }
        if (isRecordWrite(field, at)) {
          verdict = kleeneAnd(verdict, recordFits(state, info.ast, at, field, breaking))
          continue
        }
        // Only drop gaps caused by Tier 3 not holding fields of a union's variants (`field` reads
        // an unknown path); a type, finiteness, or unread-check gap on known paths stands.
        const recorded = state.gaps.length
        const fit = state.fits(field, present)
        verdict = kleeneAnd(verdict, fit)
        if (mayBeRefused(fit)) breaking.push(...refusedBranches(state, field, present))
        if (!allPathsKnown(field, state.fields)) state.gaps.splice(recorded)
      }
      const givenMap = new Map(given)
      const isTargetSet = (segs: ReadonlyArray<string>): boolean => {
        const info = own.get(pathKey(['state', ...target, ...segs]))
        return info !== undefined && isSetSchema(info.ast)
      }
      const isSourceSet = (segs: ReadonlyArray<string>): boolean => {
        const info = state.fields.get(pathKey(segs))
        return info !== undefined && isSetSchema(info.ast)
      }
      for (const rule of Expr.rulesOf(Schema.make<Schema.Top>(member))) {
        const substituted = normalize(
          substituteRecordRule(
            nodeOf(rule.expr),
            member,
            givenMap,
            unreadable,
            isTargetSet,
            isSourceSet,
          ),
        )
        verdict = kleeneAnd(verdict, state.entails(substituted))
      }
      return verdict
    },
    destination: 'write',
    stateOf: path =>
      state.reads.of(path).kept ? declaredAstAt(state.fields, ['state']) : Option.none(),
    kept: (path, mayMiss) =>
      !mayMiss || acceptsNull || state.hasValue(path) ? proved('zone') : state.unvalued(path),
    literal: each => {
      if (each === null && nullWrite === 'unknown') {
        return undecided(
          'unsupported',
          `whether "${Path.format(target)}" takes a null, which its own check does not say`,
          Path.format(target),
        )
      }
      return storesExactly(held, each) ? proved('concrete') : refuted()
    },
    stray: () =>
      undecided(
        'imprecise',
        `a record of no member of "${Path.format(target)}" is written`,
        Path.format(target),
      ),
    branch: ({ cond }, then, otherwise) => {
      const neverNull =
        Node.$is('Call')(cond) &&
        !Node.isForeign(cond.op) &&
        (() => {
          const row = abstractOf(cond.op, state)
          return row._tag === 'Predicate' && row.neverNull
        })()
      return !acceptsNull && !neverNull && !state.hasValue(cond)
        ? state.unvalued(cond)
        : unless('a branch of the value written whole may not fit, if it is taken', then, otherwise)
    },
    match: ({ on, otherwise: matchOtherwise }, arms, otherwise) =>
      !acceptsNull && Option.isNone(matchOtherwise) && !state.hasValue(on)
        ? state.unvalued(on)
        : unless(
            'an arm of the value written whole may not fit, if it is taken',
            ...arms,
            ...Option.toArray(otherwise),
          ),
  })
}

/** Where the value written at `written` takes a case its field refuses (`AbstractState.refusedCases`). */
const refusedAt = (
  state: AbstractState,
  fields: ReadonlyMap<string, FieldInfo>,
  written: ReadonlyArray<string>,
  value: Node.Node,
): Option.Option<Node.Node> =>
  Option.flatMap(Option.fromUndefinedOr(fields.get(pathKey(written))), whole =>
    state.refusedCases(value, whole),
  )

/** What Tier 3 decided of a result against its Schema, and so what is left to the solver. */
export type ResultFit = Data.TaggedEnum<{
  /** A fact of the Schema it cannot show (a check it cannot read, a union member, a finite number, an integer). */
  Gap: { readonly verdict: Verdict.Verdict<never> }
  /** Every result is refused: the solver is asked only for a witness, one that takes a case of `refused`. */
  Refuted: { readonly verdict: Verdict.Verdict<never>; readonly refused: Option.Option<Node.Node> }
  /** The solver decides, and must show `refused` (where the result takes a refused case) never holds. */
  Solve: { readonly refused: Option.Option<Node.Node> }
}>
export const ResultFit = Data.taggedEnum<ResultFit>()

/**
 * Tier 3's fit of `value` to `schema`, where the parameters `paramsSchema`
 * admits and each of `given` hold. `value` reads the parameters under
 * `params`. The solver reads a Schema no further, so `Prove.fn` does not
 * prove past a gap, and it keeps a refutation.
 */
export const resultFit = (
  paramsSchema: Schema.Top,
  given: ReadonlyArray<Node.Node>,
  value: Node.Node,
  schema: Schema.Top,
): ResultFit => {
  const fields = new Map<string, FieldInfo>()
  collectFields(paramsSchema.ast, ['params'], fields)
  collectFields(schema.ast, ['result'], fields)
  const hypotheses = [...rulesUnder(paramsSchema, ['params']), ...given].map(normalize)
  const result = normalize(value)
  const state = new AbstractState([...hypotheses, result], fields)
  for (const hypothesis of hypotheses) state.assume(hypothesis)
  // A refused result is the definedness goal's to find, so the fit is asked of one that is not.
  state.assumeEvaluated(result)
  if (!state.propagate()) return ResultFit.Solve({ refused: Option.none() })
  const { unread } = Expr.rulesOfExact(schema)
  const solve = () =>
    Option.match(Option.fromUndefinedOr(state.gaps[0]), {
      onSome: verdict => ResultFit.Gap({ verdict }),
      onNone: () => ResultFit.Solve({ refused: refusedAt(state, fields, ['result'], result) }),
    })
  return Result.match(fitsAt(state, fields, unread, ['result'], ['result'], result), {
    onFailure: verdict => ResultFit.Gap({ verdict }),
    onSuccess: verdict =>
      Verdict.match(verdict, {
        True: solve,
        Unknown: solve,
        False: () => {
          const kept = unlessDropped(state, verdict)
          return Verdict.isFalse(kept)
            ? ResultFit.Refuted({
                verdict: kept,
                refused: refusedAt(state, fields, ['result'], result),
              })
            : solve()
        },
      }),
  })
}

/**
 * Each custom operation `guard` calls whose claims the reader may not read
 * (`RewritePolicy.applies` of its `monotone` claim, the one the checker
 * reads): to the checker such a call is a term it knows nothing of, so a
 * bound the guard puts through it does not reach the goal.
 */
const unreadCalls = (guard: Node.Node, asked: AskedOptions | undefined) => [
  ...new Set(
    foreignCallsIn(guard)
      .filter(
        op => !Expr.RewritePolicy.applies(asked?.rewritePolicy, op, 'monotone', asked?.foreign),
      )
      .map(Node.foreignName),
  ),
]

/**
 * An `Unknown` that names each custom operation the guard calls and the
 * checker cannot read, since that call is a likely reason no bound reached
 * the goal: the prover names its operation, and a reader choosing between
 * them should see it here too.
 */
const namingUnreadGuardCalls = (
  verdict: Verdict.Verdict<never>,
  guard: Node.Node,
  asked: AskedOptions | undefined,
): Verdict.Verdict<never> => {
  if (!Verdict.isUnknown(verdict)) return verdict
  const names = unreadCalls(guard, asked)
  if (names.length === 0) return verdict
  const listed = names.map(name => `"${name}"`).join(', ')
  return Verdict.Unknown(
    `${verdict.reason}; the guard calls the custom operation${names.length > 1 ? 's' : ''} ${listed}, which the checker reads as a term it knows nothing of`,
    verdict.obligation,
  )
}

/**
 * The abstract verdict before replay, with each fact of the state Schema it
 * could not show (a check it cannot read on what a write changes, a union
 * member, a finite number): none where it is `True`. The prover reads a
 * Schema no further, so it does not prove past one. An `Unknown` names the
 * first of them where there is one. `refused` are the terms, over the state
 * before the step, true where a write takes a case its field refuses
 * (`AbstractState.refusedCases`): the prover must show each never holds.
 * `assume` are facts over the step's environment the checker holds as well
 * (the prover's `Prove.assume`): where they contradict the rest, the `True`
 * is vacuous.
 */
export const checkTransitionGaps = <S extends Schema.Top, I, Emit, Sup>(
  stateSchema: S,
  transition: Authentic<Transition<S['Type'], I, Emit, Sup>>,
  assume: ReadonlyArray<Node.Node> = [],
  asked?: AskedOptions,
): {
  readonly verdict: Verdict.Verdict<never>
  readonly state: AbstractState
  readonly gaps: ReadonlyArray<Verdict.Verdict<never>>
  readonly refused: ReadonlyArray<Node.Node>
  readonly breakingBranches: ReadonlyArray<AbstractState>
} => {
  const { state, fields, writes, perWriteParents, postGoals, reachable } = stepState(
    stateSchema,
    transition,
    assume,
    (writes, preInvariants) =>
      preInvariants
        .filter(inv => !Node.$is('Opaque')(inv))
        .map(inv => afterWritesRead(inv, stateSchema.ast, writes)),
    asked,
  )
  const refused: Array<Node.Node> = []
  const breakingBranches: Array<AbstractState> = []
  const done = (overall: Verdict.Verdict<never>) => {
    const verdict = unlessDropped(state, overall)
    // Replay checks the dropped assumptions on the actual step. Without a
    // witness, the original obligation still explains why the check is open.
    if (Verdict.isFalse(overall) && Verdict.isUnknown(verdict)) breakingBranches.push(state)
    const [gap] = state.gaps
    return {
      verdict:
        gap !== undefined && Verdict.isUnknown(verdict)
          ? gap
          : namingUnreadGuardCalls(verdict, nodeOf(transition.when), asked),
      state,
      gaps: state.gaps,
      refused,
      breakingBranches: gap === undefined ? breakingBranches : [],
    }
  }
  if (!reachable) return done(provedVacuously('zone'))

  const { unread } = Expr.rulesOfExact(stateSchema)
  // A step refuses a state its recorded checks do, and stores a null as they say, which no rule here reads.
  // The state's alone is asked: why is in `transitionOwed.ts`.
  let overall = Option.match(owedBeyond(transition, ['state']), {
    onNone: () => proved('zone'),
    onSome: part => state.gap(owedReason(part), 'recorded admission'),
  })
  let reachedAll = true
  for (let index = 0; index < writes.length; index++) {
    // Record-then-narrow: write `index`'s own `InsideOption`/`MissingParent` runs
    // before its `Hold`, and never constrains earlier writes `0..index-1`.
    const parents = perWriteParents[index]!
    if (parents.length > 0) {
      for (const parent of parents) state.assume(parent)
      if (!state.propagate()) {
        reachedAll = false
        break
      }
    }
    const { target, value } = writes[index]!
    // A check on a whole above the write sees the written value among its parts.
    for (const check of unread) {
      if (check.at.length < target.length && Path.isPrefix(check.at, target)) {
        overall = kleeneAnd(overall, unreadGap(state, check, ['state']))
      }
    }
    const written = ['state', ...target]
    const whole = fields.get(pathKey(written))
    if (whole !== undefined && isRecordWrite(value, target)) {
      overall = kleeneAnd(overall, recordFits(state, whole.ast, target, value, breakingBranches))
      if (Verdict.isFalse(overall)) return done(overall)
      continue
    }
    const fit = fitsAt(state, fields, unread, ['state'], written, value)
    if (Result.isFailure(fit)) return done(fit.failure)
    // A refutation too: one `unlessDropped` turns into `Unknown` leaves the solver to decide.
    if (!Verdict.isTrue(fit.success)) {
      refused.push(...Option.toArray(refusedAt(state, fields, written, value)))
      if (mayBeRefused(fit.success) && whole !== undefined) {
        breakingBranches.push(...refusedBranches(state, value, whole))
      }
    }
    overall = kleeneAnd(overall, fit.success)
    if (Verdict.isFalse(overall)) return done(overall)
  }
  if (!reachedAll) {
    return done(Verdict.isTrue(overall) ? provedVacuously('zone') : overall)
  }
  for (const goal of postGoals) {
    overall = kleeneAnd(overall, state.entails(goal))
    if (Verdict.isFalse(overall)) break
  }
  return done(overall)
}
