import { Option } from 'effect'
import type { Solver } from 'z3-solver'
import * as Node from '../node.js'
import type { PathInfo, Shape } from './shape.js'
import {
  unsupported,
  type Term,
  type Z3,
  type ZArith,
  type ZBool,
  type ZExpr,
} from './lowerTypes.js'

/**
 * The state a lowering shares and the small readers over it: the absence flags, the text codes, the
 * declared variables and the checks that a term is a boolean or a number. `termContext` builds on it.
 */
export const baseContext = (z3: Z3, solver: Solver<'metakit'>, shape: Shape) => {
  const flagVars = new Map<string, ZBool>()
  const flagVar = (name: string): ZBool => {
    const known = flagVars.get(name)
    if (known !== undefined) return known
    const made = shape.absences.get(name)?.always === true ? z3.Bool.val(true) : z3.Bool.const(name)
    flagVars.set(name, made)
    return made
  }
  const anyOf = (flags: ReadonlyArray<string>): ZBool =>
    flags.length === 0 ? z3.Bool.val(false) : z3.Or(...flags.map(flagVar))

  const textCodes = new Map<string, number>()
  const codeTexts = new Map<number, string>()
  // One code per text as evaluation compares it: a lone surrogate is U+FFFD (`Node.textIdentity`).
  const codeOf = (raw: string): number => {
    const text = Node.wellFormed(raw)
    const known = textCodes.get(text)
    if (known !== undefined) return known
    const code = textCodes.size + 1
    textCodes.set(text, code)
    codeTexts.set(code, text)
    return code
  }

  const bool = (term: Term): ZBool => {
    if (z3.isBool(term.value) && term.kind !== 'num' && term.kind !== 'text') return term.value
    throw unsupported(`expected a boolean, got ${term.kind}`)
  }
  /**
   * The integer `term` is, for `reader`, which is read over integers alone. A
   * number whose Schema admits a fraction is a Float64 and is refused here, so
   * no reader asks again.
   */
  const number = (term: Term, reader: string): ZArith => {
    if (term.kind !== 'num' && term.kind !== 'null') {
      throw unsupported(`${reader} expected a number, got ${term.kind}`)
    }
    if (z3.isArith(term.value) && z3.isInt(term.value)) return term.value
    throw unsupported(`${reader} of a number that may hold a fraction`)
  }
  const expr = (value: unknown): ZExpr => {
    if (z3.isBool(value) || z3.isArith(value) || z3.isFP(value) || z3.isArray(value)) {
      return value as ZExpr
    }
    throw unsupported('a term of no solver sort')
  }
  /** Two values in one sort: a term of no known sort is a Real, and an integer beside it is read as one. */
  const aligned = (a: ZArith, b: ZArith): readonly [ZArith, ZArith] => {
    if (z3.isInt(a) && z3.isReal(b)) return [z3.ToReal(a), b]
    if (z3.isReal(a) && z3.isInt(b)) return [a, z3.ToReal(b)]
    return [a, b]
  }
  const never = z3.Bool.val(false)
  const present = (value: ZExpr, kind: Term['kind']): Term => ({
    value,
    isNull: never,
    refused: never,
    kind,
  })
  const decided = (term: Term): ZBool => z3.And(z3.Not(term.isNull), z3.Not(term.refused))
  const holds = (term: Term): ZBool => z3.And(decided(term), bool(term))
  const fails = (term: Term): ZBool => z3.And(decided(term), z3.Not(bool(term)))
  const anyRefused = (args: ReadonlyArray<Term>): ZBool => z3.Or(...args.map(arg => arg.refused))
  const anyNull = (args: ReadonlyArray<Term>): ZBool => z3.Or(...args.map(arg => arg.isNull))
  // A double holds every integer up to here; evaluation refuses an integer result past it.
  const safe = z3.Int.val(BigInt(Number.MAX_SAFE_INTEGER))
  const unsafe = (value: ZArith): ZBool => z3.Or(value.gt(safe), value.lt(safe.neg()))

  const vars = new Map<string, ZExpr>()
  const nanReads = new Set<string>()

  return {
    z3,
    solver,
    shape,
    flagVars,
    flagVar,
    anyOf,
    codeTexts,
    codeOf,
    bool,
    number,
    expr,
    aligned,
    never,
    present,
    holds,
    fails,
    anyRefused,
    anyNull,
    unsafe,
    vars,
    nanReads,
  }
}

export type BaseContext = ReturnType<typeof baseContext>

/** A variable of `solver` for every path of the shape, bounded by what its Schema says. */
export const declareVariables = ({
  z3,
  solver,
  shape,
  anyOf,
  flagVar,
  codeOf,
  unsafe,
  vars,
}: BaseContext): void => {
  const declare = (name: string, info: PathInfo): ZExpr => {
    const guard = (constraint: ZBool): void => {
      solver.add(info.flags.length === 0 ? constraint : z3.Or(anyOf(info.flags), constraint))
    }
    if (info.sort === 'bool') {
      const made = z3.Bool.const(name)
      if (info.literals.length === 1) guard(made.eq(z3.Bool.val(info.literals[0] === true)))
      return made
    }
    if (info.sort === 'text') {
      const made = z3.Int.const(name)
      if (info.literals.length > 0) {
        guard(z3.Or(...info.literals.map(literal => made.eq(codeOf(String(literal))))))
      }
      return made
    }
    if (info.sort === 'real') {
      const f64 = z3.Float.sort64()
      const made = z3.Float.const(name, f64)
      // `nanReads` blocks Unsat whenever `info.nan` is true, so Float variables stay non-NaN here.
      guard(z3.Not(made.isNaN()))
      if (info.finite) guard(z3.Not(made.isInf()))
      if (Option.isSome(info.min)) guard(made.ge(z3.Float.val(info.min.value, f64)))
      if (Option.isSome(info.max)) guard(made.le(z3.Float.val(info.max.value, f64)))
      if (Option.isSome(info.exclusiveMin)) {
        guard(made.gt(z3.Float.val(info.exclusiveMin.value, f64)))
      }
      if (Option.isSome(info.exclusiveMax)) {
        guard(made.lt(z3.Float.val(info.exclusiveMax.value, f64)))
      }
      if (info.literals.length > 0) {
        guard(
          z3.Or(
            ...info.literals.map(lit => {
              const v = z3.Float.val(Number(lit), f64)
              return z3.And(made.le(v), made.ge(v))
            }),
          ),
        )
      }
      return made
    }
    if (info.sort === 'int') {
      const made = z3.Int.const(name)
      // z3 takes an integer past the safe range only as a bigint: a number there fails its assertion.
      const val = (value: number): ZArith => z3.Int.val(BigInt(value))
      // `Schema.Int` accepts only a safe integer; a literal Schema accepts its literals, whatever they are.
      if (info.literals.length === 0) guard(z3.Not(unsafe(made)))
      if (Option.isSome(info.min) && Number.isFinite(info.min.value)) {
        guard(made.ge(val(Math.ceil(info.min.value))))
      }
      if (Option.isSome(info.max) && Number.isFinite(info.max.value)) {
        guard(made.le(val(Math.floor(info.max.value))))
      }
      if (Option.isSome(info.exclusiveMin) && Number.isFinite(info.exclusiveMin.value)) {
        guard(made.ge(val(Math.floor(info.exclusiveMin.value) + 1)))
      }
      if (Option.isSome(info.exclusiveMax) && Number.isFinite(info.exclusiveMax.value)) {
        guard(made.le(val(Math.ceil(info.exclusiveMax.value) - 1)))
      }
      if (info.literals.length > 0) {
        guard(z3.Or(...info.literals.map(literal => made.eq(val(Number(literal))))))
      }
      return made
    }
    // A struct, an array, a union: a token that equals itself and nothing known.
    return z3.Real.const(name)
  }
  for (const [name, info] of shape.paths) vars.set(name, declare(name, info))
  // A field of some variants holds no value exactly where the union holds another.
  for (const { flag, tag, tags, above } of shape.variants) {
    const held = vars.get(tag)!
    const owned = z3.Or(...tags.map(each => held.eq(codeOf(each))))
    solver.add(z3.Or(anyOf(above), flagVar(flag).eq(z3.Not(owned))))
  }
}
