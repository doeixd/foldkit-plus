import { Effect, Option, Result, Schema, SchemaAST } from 'effect'
import type { Slice } from '../abstract/check.js'
import {
  afterWrites,
  checkTransitionGaps,
  isRecordWrite,
  readRecordWrite,
  takesAbsence,
  type Unfollowable,
  type Write,
} from '../abstract/readers.js'
import * as Expr from '../expr.js'
import * as Node from '../node.js'
import { keyDeclarationOfAst } from '../ops/arrKeyed.js'
import { countOp } from '../ops/arrOps.js'
import { andOp, notOp, orOp } from '../ops/bool.js'
import { inOp, isOp } from '../ops/eq.js'
import { coalesceOp, isNullOp } from '../ops/optOps.js'
import { lteOp } from '../ops/ord.js'
import * as Path from '../path.js'
import type { ProveOptions } from '../prove.js'
import * as Transition from '../transition.js'
import { takesExactly, variantChecks } from '../variantWrite.js'
import * as Verdict from '../verdict.js'
import { saysEveryCheck, unionFits, writtenFits } from './fits.js'
import { Unsupported } from './lower.js'
import { nextAsState, rowByRow, rowsMeetTheirRules } from './patchRows.js'
import { positionSegments, shapeOf, type PathInfo, type Shape } from './shape.js'
import { beforeSolver, refute, type Proof, type SolverUnavailableError } from './solve.js'
import { at, holdsOf, type Replay } from './witness.js'

export { writtenFits } from './fits.js'

/** The prover's policy for a read it cannot follow after the writes: the proof is undecided. */
export const refuseUnfollowable: Unfollowable = (_, reason) => {
  throw new Unsupported(reason)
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
    new Unsupported(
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
      source.absent.none !== info.absent.none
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
    // Where the source's leaf holds no value, the goal above has said whether the target's takes it.
    goals.push(
      ...writtenFits({ ...info, nullWrite: 'fits' }, read, shape),
      ...unionFits(info, read, shape).map(fit => call(orOp, isNull, fit)),
    )
  }
  return goals
}

/**
 * Whether the goals of a field written whole say every check its Schema
 * makes: a number's bounds and integer (`writtenFits`), text's lengths
 * (`textFits` refuses what it does not model), a list's (`listFits`
 * likewise), and no check on a union, an `Option` or a struct around them.
 * No rule of the state reads a check inside a union's variant, so the
 * checker's gaps do not hold it back.
 */
const saysChecksOf = (ast: SchemaAST.AST): boolean => {
  const inner = Path.optionInner(ast)
  if (Option.isSome(inner)) return (ast.checks ?? []).length === 0 && saysChecksOf(inner.value)
  if (SchemaAST.isNumber(ast)) return saysEveryCheck(ast, ast.checks ?? [])
  if (SchemaAST.isString(ast) || SchemaAST.isArrays(ast)) return true
  if (SchemaAST.isUnion(ast))
    return (ast.checks ?? []).length === 0 && ast.types.every(saysChecksOf)
  return (ast.checks ?? []).length === 0
}

/**
 * What a record write at `target` (`isRecordWrite`), whose field's Schema is
 * `held`, asks, as one goal: each record's fields fit the member it is a
 * value of, as a write of each field would (`writtenFits`, `unionFits`), the
 * key present so null fits only a field that takes it; a conditional asks
 * the goal of the branch it takes. A check on a variant no rule states, or a
 * record of no member, leaves the proof undecided.
 */
const recordFits = (
  held: SchemaAST.AST,
  target: ReadonlyArray<string>,
  value: Node.Node,
  shape: Shape,
): Node.Node =>
  readRecordWrite(held, target, value, {
    record: (member, given) => {
      if ((member.checks ?? []).length > 0) {
        throw new Unsupported(`a check on a variant of "${Path.format(target)}" written whole`)
      }
      const own = shapeOf([[['state', ...target], Schema.make(member)]])
      const goals = given.flatMap(([name, field]) => {
        const at = [...target, name]
        const info = own.paths.get(Path.format(['state', ...at]))
        if (info === undefined) {
          throw new Unsupported(
            `a write to "${Path.format(at)}", whose Schema the solver does not read`,
          )
        }
        if (isRecordWrite(field, at)) return [recordFits(info.ast, at, field, shape)]
        if (!saysChecksOf(info.ast)) {
          throw new Unsupported(`a check on "${Path.format(at)}" no goal says, written whole`)
        }
        const present: PathInfo = {
          ...info,
          nullWrite: info.nullWrite === 'whereAbsent' ? 'refused' : info.nullWrite,
        }
        return [...writtenFits(present, field, shape), ...unionFits(present, field, shape)]
      })
      return goals.length === 0 ? lit(true) : goals.reduce((all, goal) => call(andOp, all, goal))
    },
    whole: literal =>
      lit(Option.match(literal, { onNone: () => true, onSome: each => takesExactly(held, each) })),
    stray: () => {
      throw new Unsupported(`a record of no member of "${Path.format(target)}" is written`)
    },
    branch: ({ cond }, then, otherwise) => Node.If({ cond, then, otherwise }),
    match: ({ on, cases }, arms, otherwise) =>
      Node.Match({
        on,
        cases: cases.map(([label], index) => [label, arms[index]!] as const),
        otherwise,
      }),
  })

export const proveTransition = <State, Input, Emit, Supplied>(
  stateSchema: Schema.Codec<State, unknown, unknown, unknown>,
  tr: Transition.Transition<State, Input, Emit, Supplied>,
  options: ProveOptions | undefined,
): Effect.Effect<
  { readonly verdict: Proof; readonly replay: Option.Option<Replay> },
  SolverUnavailableError
> =>
  // Tier 3 runs when the proof does, within its `timeoutMs`, and the solver has what is left.
  Effect.suspend(() => {
    const slices: Array<Slice> = [[['state'], stateSchema]]
    if (Option.isSome(tr.inputSchema)) slices.push([['input'], tr.inputSchema.value])
    // A supplied value is any its Schema admits: the proof holds for every time and id.
    if (Option.isSome(tr.suppliedSchema)) slices.push([['supplied'], tr.suppliedSchema.value])
    const ensuresOpt = tr.ensures
    const synchronous = (verdict: Proof) =>
      Effect.succeed({ verdict, replay: Option.none<Replay>() })
    const checked = beforeSolver(options, () => checkTransitionGaps(stateSchema, tr))
    if (Result.isFailure(checked)) return synchronous(checked.failure)
    const { value: tier3, spentMs } = checked.success
    if (Option.isNone(ensuresOpt) && Verdict.isTrue(tier3.verdict)) {
      return synchronous(tier3.verdict)
    }
    // What Tier 3 could not show of the state Schema the solver reads no better: its `True` would prove past it.
    const [gap] = tier3.gaps
    if (gap !== undefined && !Verdict.isFalse(tier3.verdict)) return synchronous(gap)
    const solved = solveTransition(stateSchema, tr, slices, tier3.refused, options, spentMs)
    if (!Verdict.isFalse(tier3.verdict)) return solved
    // A decided `False` stands; the solver is asked only for a witness of it.
    return solved.pipe(
      Effect.map(found =>
        Verdict.isFalse(found.verdict) ? found : { ...found, verdict: tier3.verdict },
      ),
      Effect.catchTag('SolverUnavailableError', () => synchronous(tier3.verdict)),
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
  const writes: ReadonlyArray<Write> = tr.writes.map(write => ({
    target: write.target,
    value: write.value.node,
  }))
  const plain = shapeOf(slices)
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
        throw new Unsupported(`a write to "${named}", whose Schema the solver does not read`)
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
        throw new Unsupported(`"${Path.format(target)}" ${walked.failure}`)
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
        if (Result.isFailure(stepped)) return false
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
