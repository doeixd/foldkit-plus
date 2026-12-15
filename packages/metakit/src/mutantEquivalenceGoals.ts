/**
 * Write-safety goal builders shared by `mutantEquivalence.ts` to prove that
 * differing write lists cannot refuse in `Writes` or `Written` (Rule 24).
 */
import { Option, Result, type Schema } from 'effect'
import { afterWrites, isRecordWrite, type Write } from './abstract/readers.js'
import * as Expr from './expr.js'
import * as Node from './node.js'
import { keyDeclarationOfAst } from './ops/arrKeyed.js'
import { countOp } from './ops/arrOps.js'
import { andOp, notOp, orOp } from './ops/bool.js'
import { inOp, isOp } from './ops/eq.js'
import { isNullOp } from './ops/optOps.js'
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
  writtenFits,
  type Shape,
} from './prove/readers.js'
import { variantChecks } from './variantWrite.js'

const call = (op: Node.Op, ...args: ReadonlyArray<Node.Node>): Node.Node => Node.Call({ op, args })
const lit = (value: unknown): Node.Node => Node.Lit({ value })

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
  const goals: Array<Node.Node> = []
  for (const { target, value } of writes) {
    const walked = variantChecks(stateSchema.ast, target)
    if (Result.isFailure(walked)) throw unsupported(`"${Path.format(target)}" ${walked.failure}`)
    const tagOf = (prefix: ReadonlyArray<string>, tag: string) =>
      Node.Path({ segments: ['state', ...prefix, tag], ast: Option.none() })
    for (const { at: prefix, tag, allowed } of walked.success.checks) {
      goals.push(call(inOp, tagOf(prefix, tag), lit(allowed)))
    }
    if (Option.isSome(walked.success.tagWrite)) {
      const { at: prefix, tag } = walked.success.tagWrite.value
      goals.push(call(isOp, tagOf(prefix, tag), value))
    }
  }
  for (const { target } of writes) {
    for (let i = 0; i < target.length - 1; i++) {
      const segments = ['state', ...target.slice(0, i + 1)]
      if ((shape.paths.get(Path.format(segments))?.flags.length ?? 0) > 0) {
        goals.push(call(notOp, call(isNullOp, Node.Path({ segments, ast: Option.none() }))))
      }
    }
  }
  for (const { target, value } of writes) {
    const list = shape.paths.get(Path.format(['state', ...target]))
    const keyed = list?.held === undefined ? Option.none() : Path.keyedListOf(list.held)
    if (
      list !== undefined &&
      list.positions !== undefined &&
      Option.isSome(keyed) &&
      Node.$is('Call')(value) &&
      value.op.id === 'arr.append' &&
      value.args.length === 2 &&
      Node.$is('Path')(value.args[0]!) &&
      readName(value.args[0]!) === Path.format(list.segments) &&
      Node.$is('Path')(value.args[1]!)
    ) {
      const row = value.args[1]
      const fields = keyDeclarationOfAst(list.held!)?.structured?.fields ?? [keyed.value.field]
      const readKey = (segments: ReadonlyArray<string>, field: string) =>
        Node.Path({ segments: [...segments, field], ast: Option.none() })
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
            call(
              lteOp,
              call(countOp, Node.Path({ segments: list.segments, ast: Option.none() })),
              lit(index),
            ),
            call(notOp, matches),
          ),
        )
      }
    }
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
  const stateRules = Expr.refinementsOf(stateSchema).map(rule => Node.prefix(rule.node, ['state']))
  const carriedRules = carried.flatMap(owner =>
    Expr.refinementsOf(owner.schema).map(rule => Node.prefix(rule.node, ['state', ...owner.at])),
  )
  for (const rule of [...stateRules, ...carriedRules]) {
    goals.push(afterWrites(rule, writes, refuseUnfollowable))
  }
  return goals
}
