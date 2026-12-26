import * as Node from '../node.js'
import type { LowerCtx } from './lowerTerms.js'
import { rows, unsupported } from './lowerTypes.js'

/** A candidate list written as a literal, as SQL's `in` takes one. */
const candidatesOf = (id: string, list: Node.Node): ReadonlyArray<unknown> => {
  if (!Node.$is('Lit')(list) || !Array.isArray(list.value)) {
    throw unsupported(`${id} of candidates that are not a literal array`)
  }
  return list.value
}

/** The solver's reading of the logic, equality, null, order and basic arithmetic primitives. */
export const coreRows = (ctx: LowerCtx) => {
  const { z3, never, expr, bool, number, strict, nullSafe, compare, arithmetic, kleene } = ctx
  const { literal, is, sameValue, branches, mergeKind, unsafe, unsafeFp, rne } = ctx

  return rows({
    'bool.and': kleene(false),
    'bool.or': kleene(true),
    'bool.not': ([a]) => strict('bool', [a!], z3.Not(bool(a!))),
    'eq.is': ([a, b]) => nullSafe([a!, b!], is(a!, b!)),
    'eq.in': ([needle], [, list]) => {
      const candidates = candidatesOf('eq.in', list!)
      return nullSafe(
        [needle!],
        candidates.length === 0
          ? never
          : z3.Or(...candidates.map(candidate => is(needle!, literal(candidate)))),
      )
    },
    'eq.equals': ([a, b]) => strict('bool', [a!, b!], sameValue(a!, b!)),
    'eq.among': ([needle], [, list]) => {
      const candidates = candidatesOf('eq.among', list!)
      // No candidate is false whatever the value, null included; only a refusal comes first.
      if (candidates.length === 0) return nullSafe([needle!], never)
      const present = candidates.filter(item => item !== null && item !== undefined)
      const matches = z3.Or(never, ...present.map(item => sameValue(needle!, literal(item))))
      const term = strict('bool', [needle!], matches)
      // No match against a null candidate is null, not false.
      return present.length < candidates.length
        ? { ...term, isNull: z3.Or(term.isNull, z3.And(z3.Not(term.refused), z3.Not(matches))) }
        : term
    },
    'null.isNull': ([a]) => nullSafe([a!], a!.isNull),
    // `b` is read only where `a` is null, so its refusal reaches no other answer.
    'null.coalesce': ([a, b]) => ({
      value: expr(z3.If(a!.isNull, ...branches(b!, a!))),
      isNull: z3.And(z3.Not(a!.refused), a!.isNull, b!.isNull),
      refused: z3.Or(a!.refused, z3.And(a!.isNull, b!.refused)),
      kind: mergeKind(a!.kind, b!.kind),
    }),
    'ord.lt': compare(
      '<',
      (a, b) => a.lt(b),
      (a, b) => a.lt(b),
    ),
    'ord.lte': compare(
      '<=',
      (a, b) => a.le(b),
      (a, b) => a.le(b),
    ),
    'ord.gt': compare(
      '>',
      (a, b) => a.gt(b),
      (a, b) => a.gt(b),
    ),
    'ord.gte': compare(
      '>=',
      (a, b) => a.ge(b),
      (a, b) => a.ge(b),
    ),
    'num.add': arithmetic(
      (a, b) => a.add(b),
      (a, b) => a.add(rne, b),
    ),
    'num.sub': arithmetic(
      (a, b) => a.sub(b),
      (a, b) => a.sub(rne, b),
    ),
    'num.mul': arithmetic(
      (a, b) => a.mul(b),
      (a, b) => a.mul(rne, b),
    ),
    'num.neg': ([a]) => {
      if (z3.isFP(a!.value)) {
        const result = a!.value.neg()
        return strict('num', [a!], result, z3.Or(unsafeFp(result), result.isNaN(), result.isInf()))
      }
      const result = number(a!, 'num.neg').neg()
      return strict('num', [a!], result, unsafe(result))
    },
  })
}
