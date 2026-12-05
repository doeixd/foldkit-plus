/**
 * Shared contract guard built from existing kernel nodes (`Match`, `If`,
 * `null.coalesce`): refuses `unmatched` naming the violated contract whenever
 * a guard condition evaluates to `false` or `null`, and lowers to a SQL `CASE`
 * with no `ELSE` so failed guards yield `NULL`.
 */
import { Option } from 'effect'
import * as Node from './node.js'
import { coalesceOp } from './ops/optOps.js'

/** One condition guarding an expression, paired with the contract label named in its refusal. */
export interface GuardCondition {
  readonly cond: Node.Node
  readonly contract: string
}

/** A single contract guard recognised by its node shape. */
export interface Guard {
  readonly cond: Node.Node
  readonly contract: string
  readonly body: Node.Node
}

const successLabel = (contract: string): string => (contract === 'ok' ? 'pass' : 'ok')

/**
 * Wrap `body` in nested fallback-free `Match` guards for each condition in
 * order. A condition evaluating to `false` or `null` refuses `unmatched` with
 * `contract` in its detail; a refused condition propagates its refusal.
 */
export const guard = (conditions: ReadonlyArray<GuardCondition>, body: Node.Node): Node.Node =>
  conditions.reduceRight<Node.Node>((acc, { cond, contract }) => {
    const pass = successLabel(contract)
    return Node.Match({
      on: Node.If({
        cond: Node.Call({ op: coalesceOp, args: [cond, Node.Lit({ value: false })] }),
        then: Node.Lit({ value: pass }),
        otherwise: Node.Lit({ value: contract }),
      }),
      cases: [[pass, acc]],
      otherwise: Option.none(),
    })
  }, body)

/** Recognise a contract guard by its shape, including one built by hand. */
export const guardOf = (node: Node.Node): Option.Option<Guard> => {
  if (!Node.$is('Match')(node) || Option.isSome(node.otherwise) || node.cases.length !== 1) {
    return Option.none()
  }
  const [label, body] = node.cases[0]!
  if (!Node.$is('If')(node.on)) return Option.none()
  const { cond: ifCond, then, otherwise } = node.on
  if (
    !Node.$is('Lit')(then) ||
    then.value !== label ||
    !Node.$is('Lit')(otherwise) ||
    typeof otherwise.value !== 'string' ||
    successLabel(otherwise.value) !== label
  ) {
    return Option.none()
  }
  if (
    !Node.$is('Call')(ifCond) ||
    Node.isForeign(ifCond.op) ||
    ifCond.op.id !== 'null.coalesce' ||
    ifCond.args.length !== 2
  ) {
    return Option.none()
  }
  const fallback = ifCond.args[1]!
  if (!Node.$is('Lit')(fallback) || fallback.value !== false) return Option.none()
  return Option.some({ cond: ifCond.args[0]!, contract: otherwise.value, body })
}
