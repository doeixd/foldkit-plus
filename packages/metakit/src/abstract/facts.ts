/**
 * What `AbstractState` records: the facts an assumption, a refutation or a
 * written value adds. Each is a function with `this` typed as the state,
 * called through the method of the same name on the class.
 */
import { Match, Option } from 'effect'
import * as Node from '../node.js'
import { SAFE } from './interval.js'
import { abstractOf } from './rowOf.js'
import type { AbstractState } from './state.js'
import { noCandidate } from './support.js'
import { notNaN } from './values.js'

/** Record that `node` evaluates to true. */
export function assume(this: AbstractState, node: Node.Node): void {
  Node.$match(node, {
    Lit: ({ value }) => {
      if (value !== true) this.markBottom()
    },
    Path: path => {
      const pk = Node.key(path)
      if (this.eqFacts.get(pk) === false) this.markBottom()
      else this.eqFacts.set(pk, true)
      this.markValued(path)
    },
    Call: call => settle.call(this, call, true),
    If: () => this.drop('unsupported', 'if'),
    Match: () => this.drop('unsupported', 'match'),
    Opaque: ({ name }) => this.drop('opaque', name),
    Rows: ({ fold: { id: fold } }) => this.drop('unsupported', `rows.${fold}`),
  })
}

/** Record that `node` evaluates to false. */
export function refute(this: AbstractState, node: Node.Node): void {
  Node.$match(node, {
    Lit: ({ value }) => {
      if (value !== false) this.markBottom()
    },
    Path: path => {
      const pk = Node.key(path)
      if (this.eqFacts.get(pk) === true) this.markBottom()
      else this.eqFacts.set(pk, false)
      this.markValued(path)
    },
    Call: call => settle.call(this, call, false),
    If: () => this.drop('unsupported', 'if'),
    Match: () => this.drop('unsupported', 'match'),
    Opaque: ({ name }) => this.drop('opaque', name),
    Rows: ({ fold: { id: fold } }) => this.drop('unsupported', `rows.${fold}`),
  })
}

/** A call with a truth value was evaluated: a strict one over operands that all have values. */
function settle(this: AbstractState, call: Node.Call, truth: boolean): void {
  Match.valueTags(abstractOf(call.op, this), {
    Term: () => this.drop('unsupported', call.op.id),
    // A value of `null.coalesce` that is true says nothing this state holds.
    Value: () => this.drop('unsupported', call.op.id),
    Predicate: row => {
      markPortable.call(this, call)
      if (call.op.nulls === 'strict') markOperands.call(this, call)
      if (truth) row.assume(call.args, this)
      else row.refute(call.args, this)
    },
  })
}

/** Record that `node` evaluates to a value, and so does every operand a strict operator passed through. */
export function markValued(this: AbstractState, node: Node.Node): void {
  const key = Node.key(node)
  if (this.valued.has(key)) return
  this.valued.add(key)
  Node.$match(node, {
    Lit: ({ value }) => {
      if (value === null || value === undefined || Node.isRefusal(value)) this.markBottom()
    },
    Path: () => {
      if (this.nullFacts.get(key) === true) this.markBottom()
      else this.nullFacts.set(key, false)
    },
    Call: call => {
      markPortable.call(this, call)
      if (call.op.nulls !== 'strict') return
      markOperands.call(this, call)
      keepInRange.call(this, call)
    },
    If: ({ cond }) => this.markValued(cond),
    Match: () => {},
    Opaque: () => {},
    Rows: () => {},
  })
}

/**
 * Record that `node` is not null. For a path that is all it says: the
 * number there may still be NaN, which only a comparison rules out. An
 * operator's result that is not null is a value.
 */
export function markNotNull(this: AbstractState, node: Node.Node): void {
  Node.$match(node, {
    Lit: ({ value }) => {
      if (value === null || value === undefined) this.markBottom()
    },
    Path: path => {
      const pk = Node.key(path)
      if (this.nullFacts.get(pk) === true) this.markBottom()
      else this.nullFacts.set(pk, false)
    },
    Call: call => {
      if (
        !Node.isForeign(call.op) &&
        (call.op.id === 'rec.get' || call.op.id === 'arr.at' || call.op.id === 'null.coalesce') &&
        !notNaN.call(this, call)
      ) {
        return
      }
      this.markValued(call)
    },
    If: () => {},
    Match: () => {},
    Opaque: () => {},
    Rows: () => {},
  })
}

/**
 * Record that `node` was evaluated without a refusal, as a written value
 * is: a strict operator was refused if an operand was. The value may still
 * be null.
 */
export function assumeEvaluated(this: AbstractState, node: Node.Node): void {
  if (Node.$is('If')(node)) {
    this.assumeEvaluated(node.cond)
    return
  }
  if (Node.$is('Match')(node)) {
    this.assumeEvaluated(node.on)
    return
  }
  if (!Node.$is('Call')(node)) return
  markPortable.call(this, node)
  if (node.op.nulls !== 'strict') return
  for (const arg of node.args) this.assumeEvaluated(arg)
  this.unrefused.add(Node.key(node))
  if (node.args.every(arg => this.hasValue(arg))) keepInRange.call(this, node)
}

/**
 * Record what a strict call that was not null says of its operands: each
 * has a value (a core operation refuses NaN where it takes a number), or,
 * of a foreign one, which may take NaN, each is not null.
 */
function markOperands(this: AbstractState, call: Node.Call): void {
  for (const arg of call.args) {
    if (Node.isForeign(call.op)) this.markNotNull(arg)
    else this.markValued(arg)
  }
}

/**
 * Record that an operation refusing text with a NUL took `args` without
 * refusing; it refuses one before null. `eq.among` of no candidate reads
 * no operand, so it says nothing.
 */
function markPortable(this: AbstractState, call: Node.Call): void {
  if (!abstractOf(call.op, this).unportable) return
  if (call.op.id === 'eq.among' && noCandidate(call.args[1])) return
  for (const arg of call.args) this.portableKeys.add(Node.key(arg))
}

/** An integer arithmetic term that was not refused, over operands with values, is a safe integer. */
function keepInRange(this: AbstractState, call: Node.Call): void {
  const id = this.varOf(call)
  if (Option.isNone(id) || !this.intVars.has(id.value)) return
  Match.valueTags(abstractOf(call.op, this), {
    Predicate: () => {},
    Value: () => {},
    Term: ({ refuses }) => {
      if (refuses) this.bound(id.value, SAFE)
    },
  })
}
