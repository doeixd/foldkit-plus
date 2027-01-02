import * as Node from '../node.js'
import { heldAt } from './placeRead.js'
import * as Str from '../ops/str.js'
import type { BaseContext } from './lowerContext.js'
import {
  unsupported,
  type Kind,
  type Term,
  type ZArith,
  type ZBool,
  type ZExpr,
  type ZFP,
  type ZSet,
} from './lowerTypes.js'

/**
 * The reading of terms over a `baseContext`: literals, branches, the null and refusal rules of strict
 * and null-safe operators, comparison and arithmetic, and the length of text. The rows of
 * `lowerOps*` and the node walk in `lowerNode` are written over it.
 */
export const termContext = (base: BaseContext) => {
  const { z3, solver, shape, anyOf, codeOf, aligned, never, present, holds, fails } = base
  const { anyRefused, anyNull, number, expr, unsafe } = base

  /** Terms the solver holds only a free variable for: a model that sets one shows nothing. */
  const opaque = new Map<string, ZExpr>()
  const lengths = new Map<string, ZArith>()
  const measure = (prefix: string, node: Node.Node): ZArith => {
    // A path names the field whose length the Schema bounds and the witness
    // rebuilds. A computed list or string instead depends on every read.
    const identity =
      Node.$is('Path')(node) && node.bound === undefined ? Node.key(node) : Node.termKey(node)
    const key = `${prefix}:${identity}`
    const known = lengths.get(key)
    if (known !== undefined) return known
    const made = z3.Int.const(key)
    lengths.set(key, made)
    solver.add(made.ge(0))
    return made
  }

  const f64 = z3.Float.sort64()
  const rne = z3.FloatRM.RNE()
  const fpSafe = z3.Float.val(Number.MAX_SAFE_INTEGER, f64)
  const fpLiterals = new WeakMap<ZExpr, number>()

  const literal = (value: unknown): Term => {
    if (value === null || value === undefined) {
      return { value: z3.Int.val(0), isNull: z3.Bool.val(true), refused: never, kind: 'null' }
    }
    if (typeof value === 'boolean') return present(z3.Bool.val(value), 'bool')
    if (typeof value === 'number' && Number.isFinite(value)) {
      if (Number.isInteger(value)) return present(z3.Int.val(BigInt(value)), 'num')
      const fp = z3.Float.val(value, f64)
      fpLiterals.set(fp, value)
      return present(fp, 'num')
    }
    if (typeof value === 'string') return present(z3.Int.val(codeOf(value)), 'text')
    throw unsupported(`a literal of type ${Array.isArray(value) ? 'array' : typeof value}`)
  }

  const mergeKind = (a: Kind, b: Kind): Kind => {
    if (a === 'null') return b
    if (b === 'null' || a === b) return a
    throw unsupported(`mixed branch kinds ${a} and ${b}`)
  }
  /** The values of two branches in one sort; a null branch borrows the other's, which is never read. */
  const unsafeFp = (value: ZFP): ZBool => value.abs().gt(fpSafe)
  const fpInteger = (value: ZFP): ZBool => {
    // The exponent determines how many low significand bits are fractional.
    const bits = value.toIEEEBV()
    const exponent = bits.extract(62, 52)
    const fraction = bits.extract(51, 0)
    const shift = z3.BitVec.val(1075, exponent.size()).sub(exponent).zeroExt(41)
    const low = z3.BitVec.val(1, fraction.size()).shl(shift).sub(1)
    return z3.Or(
      value.isZero(),
      exponent.uge(1075),
      z3.And(exponent.uge(1023), fraction.and(low).eq(z3.BitVec.val(0, fraction.size()))),
    )
  }
  const toFp = (value: ZExpr): ZFP => {
    if (z3.isFP(value)) return value
    if (z3.isIntVal(value)) return z3.Float.val(Number(value.value()), f64)
    if (z3.isRealVal(value)) return z3.Float.val(value.asNumber(), f64)
    throw unsupported('mixed integer and floating-point arithmetic in the solver')
  }
  const fpPair = (a: ZExpr, b: ZExpr): readonly [ZFP, ZFP] => [toFp(a), toFp(b)]
  const isFpPair = (a: Term, b: Term): boolean => z3.isFP(a.value) || z3.isFP(b.value)

  const branches = (a: Term, b: Term): readonly [ZExpr, ZExpr] => {
    const left = a.kind === 'null' ? b.value : a.value
    const right = b.kind === 'null' ? a.value : b.value
    if (z3.isFP(left) || z3.isFP(right)) return fpPair(left, right)
    return z3.isArith(left) && z3.isArith(right) ? aligned(left, right) : [left, right]
  }
  /** `cond ? a : b`, where `cond` is not null. */
  const choose = (cond: ZBool, a: Term, b: Term): Term => {
    const kind = mergeKind(a.kind, b.kind)
    return {
      value: expr(z3.If(cond, ...branches(a, b))),
      isNull: z3.If(cond, a.isNull, b.isNull),
      refused: z3.If(cond, a.refused, b.refused),
      kind,
    }
  }
  /** `chosen` under a subject or condition that, null or refused, is the answer itself. */
  const under = (subject: Term, chosen: Term): Term => ({
    ...chosen,
    isNull: z3.And(z3.Not(subject.refused), z3.Or(subject.isNull, chosen.isNull)),
    refused: z3.Or(subject.refused, z3.And(z3.Not(subject.isNull), chosen.refused)),
  })

  /** Whether two terms, neither null, are one value. */
  const sameValue = (a: Term, b: Term): ZBool => {
    // Text is held as a code among the integers, where "a" could meet 1: it is
    // compared with text alone, and a term of no known sort is read as a number.
    const sorted = (kind: Kind) => (kind === 'other' ? 'num' : kind)
    if (a.kind !== 'null' && b.kind !== 'null' && sorted(a.kind) !== sorted(b.kind)) {
      throw unsupported(`eq.is of a ${a.kind} and a ${b.kind}`)
    }
    if (z3.isBool(a.value) && z3.isBool(b.value)) return a.value.eq(b.value)
    if (a.kind === 'set' && b.kind === 'set') {
      return (a.value as ZSet).eq(b.value as ZSet)
    }
    if (isFpPair(a, b)) {
      // A finite non-integer float literal can never equal an integer.
      if (
        (z3.isInt(a.value) && fpLiterals.has(b.value)) ||
        (z3.isInt(b.value) && fpLiterals.has(a.value))
      ) {
        return z3.Bool.val(false)
      }
      const [left, right] = fpPair(a.value, b.value)
      // IEEE-754 numeric equality (`fp.eq` on non-NaN floats): equates -0.0 and +0.0.
      return z3.And(left.le(right), left.ge(right))
    }
    if (z3.isArith(a.value) && z3.isArith(b.value)) {
      const [left, right] = aligned(a.value, b.value)
      return left.eq(right)
    }
    throw unsupported('eq.is of terms of two solver sorts')
  }
  const is = (a: Term, b: Term): ZBool =>
    z3.Or(z3.And(a.isNull, b.isNull), z3.And(z3.Not(a.isNull), z3.Not(b.isNull), sameValue(a, b)))

  /**
   * An operator that is null of a null operand. A refused operand comes
   * first, as in evaluation; `refuses` is the operator's own refusal of
   * operands that are all values.
   */
  const strict = (
    kind: Kind,
    args: ReadonlyArray<Term>,
    value: ZExpr,
    refuses: ZBool = never,
  ): Term => ({
    value,
    isNull: z3.And(z3.Not(anyRefused(args)), anyNull(args)),
    refused: z3.Or(anyRefused(args), z3.And(z3.Not(anyNull(args)), refuses)),
    kind,
  })
  /** An operator that answers of a null operand, and passes a refusal on. */
  const nullSafe = (args: ReadonlyArray<Term>, value: ZBool): Term => ({
    value,
    isNull: never,
    refused: anyRefused(args),
    kind: 'bool',
  })
  const compareIntToFloat = (intVal: ZArith, bound: number, op: '<' | '<=' | '>' | '>='): ZBool => {
    const lo = z3.Int.val(BigInt(Math.floor(bound)))
    const hi = z3.Int.val(BigInt(Math.ceil(bound)))
    return op === '<' || op === '<=' ? intVal.le(lo) : intVal.ge(hi)
  }
  const flipOp = (op: '<' | '<=' | '>' | '>='): '<' | '<=' | '>' | '>=' =>
    op === '<' ? '>' : op === '<=' ? '>=' : op === '>' ? '<' : '<='
  const compare =
    (
      op: '<' | '<=' | '>' | '>=',
      apply: (a: ZArith, b: ZArith) => ZBool,
      applyFp: (a: ZFP, b: ZFP) => ZBool,
    ) =>
    ([a, b]: ReadonlyArray<Term>): Term => {
      if (isFpPair(a!, b!)) {
        // Every finite non-integer IEEE-754 double has |c| < 2^52, so comparing it with an
        // exact integer is identical to comparing with floor(c) / ceil(c).
        if (z3.isInt(a!.value) && z3.isArith(a!.value) && fpLiterals.has(b!.value)) {
          return strict(
            'bool',
            [a!, b!],
            compareIntToFloat(a!.value, fpLiterals.get(b!.value)!, op),
          )
        }
        if (z3.isInt(b!.value) && z3.isArith(b!.value) && fpLiterals.has(a!.value)) {
          return strict(
            'bool',
            [a!, b!],
            compareIntToFloat(b!.value, fpLiterals.get(a!.value)!, flipOp(op)),
          )
        }
        const [x, y] = fpPair(a!.value, b!.value)
        return strict('bool', [a!, b!], applyFp(x, y))
      }
      return strict('bool', [a!, b!], apply(number(a!, 'a comparison'), number(b!, 'a comparison')))
    }
  // IEEE-754 arithmetic shares JavaScript's operand limit. An out-of-range
  // result is refused when it is an integer, whatever the operands were
  // (`ops/num.ts`): `MAX_SAFE_INTEGER * 1.5` is.
  const arithmetic =
    (apply: (a: ZArith, b: ZArith) => ZArith, applyFp: (a: ZFP, b: ZFP) => ZFP) =>
    ([a, b]: ReadonlyArray<Term>): Term => {
      if (isFpPair(a!, b!)) {
        const [x, y] = fpPair(a!.value, b!.value)
        const result = applyFp(x, y)
        // `notFinite` screens operands before null strictness (`ops/arith.ts`).
        const preNull = z3.Or(
          z3.And(z3.Not(a!.isNull), z3.Or(x.isNaN(), x.isInf())),
          z3.And(z3.Not(b!.isNull), z3.Or(y.isNaN(), y.isInf())),
        )
        const postNull = z3.Or(
          unsafeFp(x),
          unsafeFp(y),
          z3.And(unsafeFp(result), fpInteger(result)),
          result.isNaN(),
          result.isInf(),
        )
        const refused = z3.Or(
          anyRefused([a!, b!]),
          preNull,
          z3.And(z3.Not(anyNull([a!, b!])), postNull),
        )
        return {
          value: result,
          isNull: z3.And(z3.Not(refused), anyNull([a!, b!])),
          refused,
          kind: 'num',
        }
      }
      const [x, y] = [number(a!, 'arithmetic'), number(b!, 'arithmetic')]
      const result = apply(x, y)
      return strict('num', [a!, b!], result, z3.Or(unsafe(x), unsafe(y), unsafe(result)))
    }
  /** Kleene: a refusal first, which is not absorbed; then `settling` when either side is; then null; then the other value. */
  const kleene = (settling: boolean) => {
    const settles = settling ? holds : fails
    return (args: ReadonlyArray<Term>): Term => {
      const refused = anyRefused(args)
      const settled = z3.And(z3.Not(refused), z3.Or(...args.map(settles)))
      return {
        value: settling ? settled : z3.Not(settled),
        isNull: z3.And(z3.Not(settled), z3.Not(refused), anyNull(args)),
        refused,
        kind: 'bool',
      }
    }
  }
  const length = (node: Node.Node): ZArith => {
    if (Node.$is('Lit')(node) && typeof node.value === 'string') {
      return z3.Int.val(Str.codePointLength(node.value))
    }
    if (Node.$is('Call')(node)) {
      if (node.op.id === 'str.concat' && node.args.length === 2) {
        return length(node.args[0]!).add(length(node.args[1]!))
      }
      if (
        (node.op.id === 'str.lowerAscii' || node.op.id === 'str.upperAscii') &&
        node.args.length === 1
      ) {
        return length(node.args[0]!)
      }
      if (node.op.id === 'str.trim' && node.args.length === 1) {
        const m = measure('strLen', node)
        solver.add(m.le(length(node.args[0]!)))
        return m
      }
    }
    const m = measure('strLen', node)
    if (Node.$is('Path')(node)) {
      const info = heldAt(shape, node)
      if (info !== undefined && info.sort === 'text') {
        const guard = (constraint: ZBool): void => {
          solver.add(info.flags.length === 0 ? constraint : z3.Or(anyOf(info.flags), constraint))
        }
        // UTF-16 length bounds imply code-point length bounds: ceil(min/2) <= cpLen <= max.
        if (info.text.minLength > 0) guard(m.ge(Math.ceil(info.text.minLength / 2)))
        if (Number.isFinite(info.text.maxLength)) guard(m.le(info.text.maxLength))
      }
    }
    return m
  }

  return {
    ...base,
    opaque,
    lengths,
    measure,
    literal,
    mergeKind,
    rne,
    unsafeFp,
    branches,
    choose,
    under,
    sameValue,
    is,
    strict,
    nullSafe,
    compare,
    arithmetic,
    kleene,
    length,
  }
}

export type LowerCtx = ReturnType<typeof termContext>
