/**
 * Write-safety goal builders shared by `mutantEquivalence.ts` to prove that
 * differing write lists cannot refuse in `Writes` or `Written` (Rule 24).
 */
import { Option, Result, type Schema } from 'effect'
import { afterWrites, isDistinctSetExpr, isRecordWrite, type Write } from './abstract/readers.js'
import * as Expr from './expr.js'
import { sameAst } from './migrationAst.js'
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
import type { Keeps, Owner } from './transitionShape.js'
import { variantChecks } from './variantWrite.js'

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

/** Whether two nodes with equal `Node.key` also have strictly `Object.is`-identical literals (distinguishing nested `-0` from `+0`). */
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

const sameSchemaOpt = (a: Option.Option<Schema.Top>, b: Option.Option<Schema.Top>): boolean =>
  Option.match(a, {
    onNone: () => Option.isNone(b),
    onSome: sa => Option.isSome(b) && sameAst(sa.ast, b.value.ast),
  })

/** Whether two transitions enforce identical `inputSchema`, `suppliedSchema`, `keeps` presence, and `carried` owners. */
export const sameTransitionSchemas = (
  t1: {
    readonly inputSchema: Option.Option<Schema.Top>
    readonly suppliedSchema: Option.Option<Schema.Top>
    readonly carried: ReadonlyArray<Owner>
    readonly keeps: Keeps
  },
  t2: {
    readonly inputSchema: Option.Option<Schema.Top>
    readonly suppliedSchema: Option.Option<Schema.Top>
    readonly carried: ReadonlyArray<Owner>
    readonly keeps: Keeps
  },
): boolean =>
  sameSchemaOpt(t1.inputSchema, t2.inputSchema) &&
  sameSchemaOpt(t1.suppliedSchema, t2.suppliedSchema) &&
  Option.isSome(t1.keeps.input) === Option.isSome(t2.keeps.input) &&
  Option.isSome(t1.keeps.supplied) === Option.isSome(t2.keeps.supplied) &&
  Option.isSome(t1.keeps.written) === Option.isSome(t2.keeps.written) &&
  t1.carried.length === t2.carried.length &&
  t1.carried.every(
    (oa, i) =>
      Path.format(oa.at) === Path.format(t2.carried[i]!.at) &&
      sameAst(oa.schema.ast, t2.carried[i]!.schema.ast),
  )

/** Build `Write` descriptors with `deduplicates: true` on non-distinct writes to `Sets.of` targets. */
export const toDeduplicatingWrites = (
  writes: ReadonlyArray<{
    readonly target: ReadonlyArray<string>
    readonly value: { readonly node: Node.Node }
  }>,
  shape: Shape,
): ReadonlyArray<Write> => {
  const isSetPath = (segments: ReadonlyArray<string>): boolean =>
    shape.paths.get(Path.format(segments))?.distinct === true
  return writes.map(w => {
    const value = w.value.node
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
  const stateRules = Expr.refinementsOf(stateSchema).map(rule => Node.prefix(rule.node, ['state']))
  for (const rule of stateRules) {
    goals.push(afterWrites(rule, writes, refuseUnfollowable))
  }
  return goals
}
