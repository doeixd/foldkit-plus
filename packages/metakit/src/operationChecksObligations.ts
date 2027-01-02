/** The law obligations a Language, Machine, Transition or Expr owes for its custom operations. */
import { nodeOf } from './term.js'
import { Array as Arr, Option } from 'effect'
import type { Language } from './language.js'
import * as Node from './node.js'
import {
  implementationsMeta,
  type Top as OperationTop,
  type OperationImplementations,
} from './operation.js'
import type { SqlDialect } from './operationSql.js'
import type { Expr } from './path.js'
import * as Temporal from './temporal.js'
import { instantiationName } from './artifactCalls.js'
import { collectNodeOps } from './operationChecksDependencies.js'
import { ownTransition } from './transitionMade.js'
import type { Transition } from './transitionShape.js'

// any: a transition is invariant in its types, and its operations are read whatever they are
type AnyTransition = Transition<any, any, any, any, any>

const claimNamesOf = (claims: Node.ForeignClaims): ReadonlyArray<string> => {
  const names: Array<string> = []
  if (claims.identity !== undefined) names.push('identity')
  if (claims.absorbing !== undefined) names.push('absorbing')
  if (claims.idempotent === true) names.push('idempotent')
  if (claims.commutative === true) names.push('commutative')
  if (claims.associative !== undefined) names.push('associative')
  if (claims.invertible !== undefined) names.push('invertible')
  if (claims.retraction !== undefined) names.push('retraction')
  if (claims.monotone !== undefined) names.push('monotone')
  if (claims.total === true) names.push('total')
  return names
}

/**
 * Collect every law obligation reachable from a Language, Machine, Transition, Expr, or
 * list of Operations, for each `OperationImplementations` table (and optional SQL dialects).
 * Each instantiation of a generic operation owes its own claims, under a name
 * holding its signature, which only a check of an instantiation with that
 * signature discharges. Refuses a transition, or an arm of a machine, that this copy of MetaKit did not build.
 */
export const lawObligations = (
  from:
    | Pick<Language, 'operations'>
    | { readonly transitions: Readonly<Record<string, unknown>> }
    | AnyTransition
    | Expr<never, unknown>
    | ReadonlyArray<OperationTop>,
  tables: ReadonlyArray<OperationImplementations>,
  options?: { readonly dialects?: ReadonlyArray<SqlDialect> },
): ReadonlyArray<Temporal.WalkObligation> => {
  const ops = new Set<Node.ForeignOp>()
  const addOp = (op: Node.ForeignOp): void => {
    if (ops.has(op)) return
    ops.add(op)
    if (op.claims.invertible !== undefined && op.claims.invertible.inverse !== 'self') {
      addOp(op.claims.invertible.inverse)
    }
    if (op.claims.retraction !== undefined) addOp(op.claims.retraction.of)
  }
  const addTransition = (given: AnyTransition): void => {
    const t = ownTransition(given)
    collectNodeOps(nodeOf(t.when), ops)
    for (const w of t.writes) collectNodeOps(nodeOf(w.value), ops)
    for (const e of t.emits) {
      if (Option.isSome(e.when)) collectNodeOps(e.when.value, ops)
      for (const [, fieldNode] of e.fields) collectNodeOps(fieldNode, ops)
    }
  }

  const source = 'operations' in from ? from.operations : from
  if (Arr.isArray<typeof source>(source)) {
    for (const op of source) addOp(op.descriptor)
  } else if ('transitions' in source) {
    for (const t of Object.values(source.transitions)) {
      // cast: it is asked whether it is one before a part of it is read
      addTransition(t as AnyTransition)
    }
  } else if ('writes' in source) {
    addTransition(source)
  } else {
    collectNodeOps(nodeOf(source), ops)
  }

  // Keyed by name, so two builds of one Schema owe one set of laws.
  const named = new Map([...ops].map(op => [instantiationName(op), op] as const))
  const obligations: Array<Temporal.WalkObligation> = []
  for (const [name, op] of named) {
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
