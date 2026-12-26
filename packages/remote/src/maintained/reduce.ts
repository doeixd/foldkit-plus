/**
 * Custom `reduce` fold kind for `foldkit-remote/maintained` (Phase 4 Part B, Bout 4.20).
 *
 * Folds a `@doeixd/metakit/operation` commutative monoid (`commutative`, `associative`,
 * `identity`) over maintained rows. Where `rewritePolicy` applies its
 * `commutative` and `associative` claims to the implementation given, an
 * insert combines in O(1); where it also applies `invertible` and the inverse
 * is present in `implementations`, deletes and replacements do too. Any change
 * a claim does not cover marks the value dirty, and a read folds the rows
 * again from the identity. With no policy every change does.
 */
import { Option } from 'effect'
import { Node, type Expr } from '@doeixd/metakit'
import { applyForeign, checkReaderOptions, reduceProperties } from '@doeixd/metakit/build'
import type { Top as OperationTop, OperationImplementations } from '@doeixd/metakit/operation'
import type { Keeper } from './deltas.js'

export interface ReduceDefinition<Row, V> {
  readonly _tag: 'Reduce'
  readonly op: OperationTop
  readonly pick: (row: Row) => V | null | undefined
  readonly implementations: OperationImplementations
  readonly rewritePolicy: Expr.ForeignRewritePolicy | undefined
}

/** What `reduce` reads the operation's claims under: `Expr.RewritePolicy.verified(evidence)` or `trusted`. */
export interface ReduceOptions {
  readonly rewritePolicy?: Expr.ForeignRewritePolicy
}

const opTag = (op: OperationTop): string => `${op.descriptor.id}@${op.descriptor.version}`

/**
 * Define a maintained fold over a custom `@doeixd/metakit/operation` commutative monoid.
 * Refuses at definition time if `op` does not claim `commutative: true`,
 * `associative: true`, and an `identity`, and a table or policy MetaKit did
 * not make.
 */
export const reduce = <Row, V>(
  op: OperationTop,
  pick: (row: Row) => V | null | undefined,
  implementations: OperationImplementations,
  options?: ReduceOptions,
): ReduceDefinition<Row, V> => {
  const table = checkReaderOptions({ implementations }, 'implementations')
  if (!table.ok) throw table.refusal
  const asked = checkReaderOptions(options)
  if (!asked.ok) throw asked.refusal
  if (op.descriptor.args.length !== 2) {
    throw new Error(
      `[metakit] Arr.reduce: "${opTag(op)}" takes ${op.descriptor.args.length} arguments, but reduce requires a binary operation.`,
    )
  }
  const { claims } = op.descriptor
  if (
    claims.commutative !== true ||
    claims.associative !== true ||
    claims.identity === undefined ||
    claims.identity.side !== 'both'
  ) {
    throw new Error(
      `[metakit] Arr.reduce: "${opTag(op)}" does not claim commutative and associative with an identity, so its answer over rows would depend on their order.`,
    )
  }
  const tag = opTag(op)
  if (table.implementations?.[tag] === undefined) {
    throw new Error(
      `[metakit] evaluate: no implementation of "${tag}" was given; pass Operation.implementations(…, Operation.implement(op, …)) to this reader.`,
    )
  }
  return Object.freeze({
    _tag: 'Reduce',
    op,
    pick,
    implementations: table.implementations,
    rewritePolicy: asked.rewritePolicy,
  })
}

/** Create an incremental `Keeper` for a `ReduceDefinition`. */
export const reduceKeeper = <Row, V>(definition: ReduceDefinition<Row, V>): Keeper<Row, V> => {
  const { op, pick, implementations, rewritePolicy } = definition
  const identity = op.descriptor.claims.identity!.value as V
  const forwardOp: Node.ForeignOp = op.descriptor
  const applyChecked = (targetOp: Node.ForeignOp, a: V, b: V): V => {
    const out = applyForeign(targetOp, [a, b], implementations)
    if (Node.isRefusal(out)) throw out
    return out as V
  }
  const combine = (a: V, b: V): V => applyChecked(forwardOp, a, b)

  // What the claims let a change do without a rescan, under the policy given.
  const properties = reduceProperties(forwardOp, { foreign: implementations, rewritePolicy })
  const reorders = properties.commutative !== undefined && properties.associative !== undefined

  const inverseRef =
    properties.invertible === undefined ? undefined : forwardOp.claims.invertible?.inverse
  const inverseOp: Node.ForeignOp | undefined =
    inverseRef === undefined
      ? undefined
      : inverseRef === 'self'
        ? forwardOp
        : implementations[`${inverseRef.id}@${inverseRef.version}`] !== undefined
          ? inverseRef
          : undefined
  const inverse =
    inverseOp === undefined ? undefined : (a: V, b: V): V => applyChecked(inverseOp, a, b)

  let current: V = identity
  let dirty = false

  const change = (next: () => V): void => {
    if (dirty) return
    try {
      current = next()
    } catch (error) {
      if (!Node.isRefusal(error) || error.reason !== 'unsafe-integer') throw error
      // A later row in the same read can cancel an intermediate overflow.
      dirty = true
    }
  }

  const add = (row: Row): void => {
    if (dirty) return
    const v = pick(row)
    if (v === null || v === undefined) return
    change(() => combine(current, v))
  }

  const remove = (row: Row): void => {
    if (dirty) return
    const v = pick(row)
    if (v === null || v === undefined) return
    if (inverse !== undefined) {
      change(() => inverse(current, v))
    } else {
      dirty = true
    }
  }

  const replace = (before: Row, after: Row): void => {
    if (dirty) return
    const bv = pick(before)
    const av = pick(after)
    if (Object.is(bv, av)) return
    if (bv === null || bv === undefined) {
      if (av !== null && av !== undefined) change(() => combine(current, av))
      return
    }
    if (inverse !== undefined) {
      change(() => {
        const without = inverse(current, bv)
        return av !== null && av !== undefined ? combine(without, av) : without
      })
    } else {
      dirty = true
    }
  }

  return {
    step: ({ before, after }) => {
      // A change folded in where it arrives, not where the rows hold it, needs the order not to matter.
      if (!reorders) {
        dirty = true
        return
      }
      if (Option.isNone(before)) {
        if (Option.isSome(after)) add(after.value)
      } else if (Option.isSome(after)) {
        replace(before.value, after.value)
      } else {
        remove(before.value)
      }
    },
    value: members => {
      if (dirty) {
        let acc = identity
        for (const [, row] of members()) {
          const v = pick(row)
          if (v !== null && v !== undefined) acc = combine(acc, v)
        }
        current = acc
        dirty = false
      }
      return current
    },
  }
}
