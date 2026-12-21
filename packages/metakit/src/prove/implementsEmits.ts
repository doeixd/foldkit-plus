/**
 * Obligation 4 of `Prove.implements`: emit contract compatibility.
 *
 * Pre-checks structural emit fields (missing required fields or excess fields
 * on closed structs lower to `Lit(false)` so reachable violations refute with a
 * replayed witness instead of `Unknown`), lowers declared emit schemas via
 * `recordFits`, and replays every witness against `Transition.step` across all
 * emitted records.
 */
import { Effect, Option, Result, Schema, SchemaAST } from 'effect'
import { absenceOf } from '../absence.js'
import type { Slice } from '../abstract/check.js'
import {
  isDistinctSetExpr,
  outside,
  parentNotNull,
  parentValueAt,
  type Write,
} from '../abstract/readers.js'
import * as Node from '../node.js'
import { keyDeclarationOfAst } from '../ops/arrKeyed.js'
import { countOp } from '../ops/arrOps.js'
import { andOp, notOp, orOp } from '../ops/bool.js'
import { inOp, isOp } from '../ops/eq.js'
import { isNullOp } from '../ops/optOps.js'
import { lteOp } from '../ops/ord.js'
import { makeOp } from '../ops/rec.js'
import { explain, LowerUnsupportedError } from '../passes/error.js'
import * as Front from '../passes/front.js'
import * as Path from '../path.js'
import type { ProveOptions } from '../prove.js'
import { rebuilt } from '../schemaRebuild.js'
import * as Transition from '../transition.js'
import type { EmitSchemaEntry } from '../transitionContract.js'
import type { EmitSpec } from '../transitionShape.js'
import { variantChecks } from '../variantWrite.js'
import * as Verdict from '../verdict.js'
import { frontPipelines, fronted } from './frontPipelines.js'
import { readName, unsupported } from './lower.js'
import { rowByRow, rowsMeetTheirRules } from './patchRows.js'
import { positionSegments, shapeOf, type Shape } from './shape.js'
import { refute } from './refute.js'
import type { Proof, SolverUnavailableError } from './solve.js'
import { recordFits, refuseUnfollowable } from './transition.js'
import { at } from './witness.js'

const call = (op: Node.Op, ...args: ReadonlyArray<Node.Node>): Node.Node => Node.Call({ op, args })
const lit = (value: unknown): Node.Node => Node.Lit({ value })

const unwrapSuspend = (ast: SchemaAST.AST): SchemaAST.AST => {
  let current = ast
  const seen = new Set<SchemaAST.AST>()
  while (SchemaAST.isSuspend(current)) {
    if (seen.has(current)) return current
    seen.add(current)
    current = current.thunk()
  }
  return current
}

const recordOf = (u: unknown): Option.Option<Readonly<Record<string, unknown>>> =>
  typeof u === 'object' && u !== null
    ? Option.some(u as Readonly<Record<string, unknown>>)
    : Option.none()

/** Whether `emitSpec` provides every field a declared struct requires, and, where it has no index signature, none it does not declare. */
const fitsStructure = (emitSpec: EmitSpec, declaredAst: SchemaAST.AST): boolean => {
  const ast = unwrapSuspend(declaredAst)
  if (!SchemaAST.isObjects(ast)) return true
  const provided = new Set(emitSpec.fields.map(([name]) => name))
  const declaredNames = new Set<string>()
  for (const prop of ast.propertySignatures) {
    if (typeof prop.name !== 'string') continue
    declaredNames.add(prop.name)
    if (prop.name === '_tag') continue
    if (!absenceOf(prop.type).forms.omitted && !provided.has(prop.name)) return false
  }
  return ast.indexSignatures.length > 0 || [...provided].every(name => declaredNames.has(name))
}

const buildEmitRecordNode = (emitSpec: EmitSpec): Node.Node => {
  const allEntries: ReadonlyArray<readonly [string, Node.Node]> = [
    ['_tag', lit(emitSpec.tag)],
    ...emitSpec.fields,
  ]
  const fieldSpecs = allEntries.map(([name]) => [name, false, false] as const)
  return call(makeOp, lit(fieldSpecs), ...allEntries.map(([, node]) => node))
}

const buildKeysDistinct = (writes: ReadonlyArray<Write>, shape: Shape): ReadonlyArray<Node.Node> =>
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

const buildStepGiven = (
  stateAst: SchemaAST.AST,
  writes: ReadonlyArray<Write>,
  shape: Shape,
  reqNode: Node.Node,
  whenNode: Node.Node,
): ReadonlyArray<Node.Node> => {
  const variants = writes.flatMap(({ target, value }) => {
    const walked = variantChecks(stateAst, target)
    if (Result.isFailure(walked)) {
      throw unsupported(`"${Path.format(target)}" ${walked.failure}`)
    }
    const tagOf = (atSegs: ReadonlyArray<string>, tag: string) =>
      Node.Path({ segments: ['state', ...atSegs, tag], ast: Option.none() })
    const guardNullable = (atSegs: ReadonlyArray<string>, check: Node.Node): Node.Node =>
      atSegs.length > 0 &&
      (shape.paths.get(Path.format(['state', ...atSegs]))?.flags.length ?? 0) > 0
        ? call(
            orOp,
            call(isNullOp, Node.Path({ segments: ['state', ...atSegs], ast: Option.none() })),
            check,
          )
        : check
    return [
      ...walked.success.checks.map(({ at: atSegs, tag, allowed }) =>
        guardNullable(atSegs, call(inOp, tagOf(atSegs, tag), lit(allowed))),
      ),
      ...Option.toArray(walked.success.tagWrite).map(({ at: atSegs, tag }) =>
        guardNullable(atSegs, call(isOp, tagOf(atSegs, tag), value)),
      ),
    ]
  })
  const parentsPresent = writes.flatMap(({ target }, writeIdx) => {
    const prior = writes.slice(0, writeIdx)
    return target.slice(0, -1).flatMap((_, idx): ReadonlyArray<Node.Node> => {
      const parentSegs = target.slice(0, idx + 1)
      const info = shape.paths.get(Path.format(['state', ...parentSegs]))
      if (info === undefined) return []
      if (absenceOf(info.ast).isOption) return [lit(false)]
      if (info.flags.length === 0) return []
      const value = parentValueAt(parentSegs, prior, refuseUnfollowable)
      return Option.toArray(parentNotNull(value))
    })
  })
  return [
    reqNode,
    whenNode,
    ...parentsPresent,
    ...variants,
    ...buildKeysDistinct(writes, shape),
    ...rowsMeetTheirRules(writes, shape),
  ]
}

interface EmitCheckContext<State, Input, Supplied> {
  readonly stateAst: SchemaAST.AST
  readonly contractSlices: ReadonlyArray<Slice>
  readonly reqFronted: Node.Node
  readonly declared: ReadonlyArray<EmitSchemaEntry>
  readonly transition: Transition.Transition<State, Input, unknown, Supplied, any>
  readonly options: ProveOptions | undefined
  readonly leftMs: () => number
  readonly budgetExhausted: () => Proof
  readonly noteTrue: (ev: Option.Option<Verdict.ProofEvidence>) => void
  readonly noteUnknown: (verdict: Proof) => void
}

/** Verify Obligation 4 (emit contract compatibility). Returns `Option.some(verdict)` on short-circuit (`False` or timeout). */
export const verifyEmits = <State, Input, Supplied>(
  ctx: EmitCheckContext<State, Input, Supplied>,
): Effect.Effect<Option.Option<Proof>, SolverUnavailableError> =>
  Effect.gen(function* () {
    const {
      stateAst,
      contractSlices,
      reqFronted,
      declared,
      transition,
      options,
      leftMs,
      budgetExhausted,
      noteTrue,
      noteUnknown,
    } = ctx
    if (transition.emits.length === 0) return Option.none()

    const declaredByTag = new Map(declared.map(e => [e.tag, rebuilt(e.schema)] as const))
    const declaredTags = new Set(declaredByTag.keys())

    // cast: Front.transition preserves the transition's type parameters
    const frontedTr = fronted(
      frontPipelines(options?.front ?? Front.standard).transition,
      transition,
    ) as typeof transition
    const plain = shapeOf(contractSlices)
    const isSetPath = (segments: ReadonlyArray<string>): boolean =>
      plain.paths.get(Path.format(segments))?.distinct === true
    const writes: ReadonlyArray<Write> = frontedTr.writes.map(write => {
      const value = write.value.node
      const deduplicates =
        isSetPath(['state', ...write.target]) && !isDistinctSetExpr(value, isSetPath)
      return deduplicates
        ? { target: write.target, value, deduplicates: true }
        : { target: write.target, value }
    })
    const perRow = rowByRow(plain, writes, [
      reqFronted,
      frontedTr.when.node,
      ...frontedTr.emits.flatMap(e => [
        ...Option.toArray(e.when),
        ...e.fields.map(([, node]) => node),
      ]),
    ])
    const shape = perRow.size === 0 ? plain : shapeOf(contractSlices, perRow)

    let stepGiven: ReadonlyArray<Node.Node>
    try {
      stepGiven = buildStepGiven(stateAst, writes, shape, reqFronted, frontedTr.when.node)
    } catch (error) {
      if (!(error instanceof LowerUnsupportedError)) throw error
      const detail = explain(error)
      noteUnknown(Verdict.Unknown(detail, Option.some({ kind: 'unsupported', detail })))
      return Option.none()
    }

    for (const emitSpec of frontedTr.emits) {
      const left = leftMs()
      if (left <= 0) return Option.some(budgetExhausted())
      const emitGiven = Option.isSome(emitSpec.when)
        ? [...stepGiven, emitSpec.when.value]
        : stepGiven
      const declaredSchema = declaredByTag.get(emitSpec.tag)

      if (declaredSchema === undefined) {
        const { verdict } = yield* refute(
          contractSlices,
          emitGiven,
          [lit(false)],
          { ...options, timeoutMs: left },
          env => {
            const before = at(env, ['state']) as State
            const input = at(env, ['input']) as Input
            const supplied = (at(env, ['supplied']) ?? {}) as Supplied
            const stepped = Transition.step(
              transition as Transition.Transition<State, Input, unknown, unknown>,
              before,
              input,
              supplied,
            )
            return (
              Result.isSuccess(stepped) &&
              stepped.success.emitted.some(e =>
                Option.exists(recordOf(e), rec => !declaredTags.has(String(rec['_tag']))),
              )
            )
          },
          0,
          [...perRow],
        )
        if (Verdict.isFalse(verdict)) return Option.some(verdict)
        if (Verdict.isTrue(verdict)) noteTrue(verdict.evidence)
        else noteUnknown(verdict)
        continue
      }

      let goal: Node.Node
      if (!fitsStructure(emitSpec, declaredSchema.ast)) {
        goal = lit(false)
      } else {
        try {
          goal = recordFits(declaredSchema.ast, [], buildEmitRecordNode(emitSpec), shape)
        } catch (error) {
          if (!(error instanceof LowerUnsupportedError)) throw error
          const detail = explain(error)
          noteUnknown(Verdict.Unknown(detail, Option.some({ kind: 'unsupported', detail })))
          continue
        }
      }

      const leavesDomain = outside(declaredSchema)
      const { verdict } = yield* refute(
        contractSlices,
        emitGiven,
        [goal],
        { ...options, timeoutMs: left },
        env => {
          const before = at(env, ['state']) as State
          const input = at(env, ['input']) as Input
          const supplied = (at(env, ['supplied']) ?? {}) as Supplied
          const stepped = Transition.step(
            transition as Transition.Transition<State, Input, unknown, unknown>,
            before,
            input,
            supplied,
          )
          if (Result.isFailure(stepped)) return false
          return stepped.success.emitted.some(e =>
            Option.exists(recordOf(e), rec => {
              // tag-check: open — emitted records carry an open user-declared string _tag
              if (rec['_tag'] !== emitSpec.tag) return false
              return leavesDomain(rec)
            }),
          )
        },
        0,
        [...perRow],
      )
      if (Verdict.isFalse(verdict)) return Option.some(verdict)
      if (Verdict.isTrue(verdict)) noteTrue(verdict.evidence)
      else noteUnknown(verdict)
    }

    return Option.none()
  })
