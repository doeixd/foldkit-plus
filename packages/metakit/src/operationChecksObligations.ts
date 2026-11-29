/** The law obligations a Language, Machine, Transition or Expr owes for its custom operations. */
import { Option } from 'effect'
import type { Language } from './language.js'
import * as Node from './node.js'
import {
  implementationsMeta,
  type AnyOperation,
  type OperationImplementations,
} from './operation.js'
import type { SqlDialect } from './operationSql.js'
import type { Expr } from './path.js'
import * as Temporal from './temporal.js'
import { collectNodeOps } from './operationChecksDependencies.js'

const claimNamesOf = (claims: Node.ForeignClaims): ReadonlyArray<string> => {
  const names: Array<string> = []
  if (claims.identity !== undefined) names.push('identity')
  if (claims.absorbing !== undefined) names.push('absorbing')
  if (claims.idempotent === true) names.push('idempotent')
  if (claims.commutative === true) names.push('commutative')
  if (claims.associative !== undefined) names.push('associative')
  if (claims.invertible !== undefined) names.push('invertible')
  if (claims.monotone !== undefined) names.push('monotone')
  if (claims.total === true) names.push('total')
  return names
}

/**
 * Collect every law obligation reachable from a Language, Machine, Transition, Expr, or
 * list of Operations, for each `OperationImplementations` table (and optional SQL dialects).
 */
export const lawObligations = (
  from:
    | Pick<Language, 'operations'>
    | { readonly transitions: Readonly<Record<string, unknown>> }
    | {
        readonly when: Expr<never, boolean | null>
        readonly writes: ReadonlyArray<{ readonly value: Expr<never, unknown> }>
        readonly emits: ReadonlyArray<{
          readonly when?: Option.Option<Node.Node> | undefined
          readonly fields: ReadonlyArray<readonly [string, Node.Node]>
        }>
      }
    | Expr<never, unknown>
    | ReadonlyArray<AnyOperation>,
  tables: ReadonlyArray<OperationImplementations>,
  options?: { readonly dialects?: ReadonlyArray<SqlDialect> },
): ReadonlyArray<Temporal.WalkObligation> => {
  const ops = new Map<string, Node.ForeignOp>()
  const addOp = (op: Node.ForeignOp): void => {
    const key = Node.foreignName(op)
    if (ops.has(key)) return
    ops.set(key, op)
    if (op.claims.invertible !== undefined && op.claims.invertible.inverse !== 'self') {
      addOp(op.claims.invertible.inverse)
    }
  }
  const addTransition = (t: {
    readonly when: Expr<never, boolean | null>
    readonly writes: ReadonlyArray<{ readonly value: Expr<never, unknown> }>
    readonly emits: ReadonlyArray<{
      readonly when?: Option.Option<Node.Node> | undefined
      readonly fields: ReadonlyArray<readonly [string, Node.Node]>
    }>
  }): void => {
    collectNodeOps(t.when.node, ops)
    for (const w of t.writes) collectNodeOps(w.value.node, ops)
    for (const e of t.emits) {
      if (e.when !== undefined && Option.isSome(e.when)) collectNodeOps(e.when.value, ops)
      for (const [, fieldNode] of e.fields) collectNodeOps(fieldNode, ops)
    }
  }

  const source = 'operations' in from ? from.operations : from
  if (Array.isArray(source)) {
    for (const op of source) addOp(op.descriptor)
  } else if ('transitions' in source) {
    for (const t of Object.values(source.transitions)) {
      addTransition(
        t as {
          readonly when: Expr<never, boolean | null>
          readonly writes: ReadonlyArray<{ readonly value: Expr<never, unknown> }>
          readonly emits: ReadonlyArray<{
            readonly fields: ReadonlyArray<readonly [string, Node.Node]>
          }>
        },
      )
    }
  } else if ('writes' in source) {
    addTransition(source)
  } else {
    collectNodeOps((source as Expr<never, unknown>).node, ops)
  }

  const obligations: Array<Temporal.WalkObligation> = []
  for (const [name, op] of ops) {
    for (const claim of claimNamesOf(op.claims)) {
      for (const table of tables) {
        const { name: tableName } = implementationsMeta(table)
        obligations.push(
          Temporal.obligation({
            name: `law:${name}/${claim}/${tableName}`,
            over: [],
            shows: `${name} keeps its ${claim} claim in "${tableName}"`,
          }),
        )
      }
    }
    for (const dialect of options?.dialects ?? []) {
      obligations.push(
        Temporal.obligation({
          name: `law:${name}/parity/${dialect}`,
          over: [],
          shows: `${name} matches memory on ${dialect}`,
        }),
      )
    }
  }
  return obligations
}
