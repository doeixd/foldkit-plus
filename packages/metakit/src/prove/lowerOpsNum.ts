import * as Node from '../node.js'
import { isOnZero, isRoundingMode, isShift } from '../ops/num.js'
import type { LowerCtx } from './lowerTerms.js'
import { rows, Unsupported, type ZArith } from './lowerTypes.js'
import { halfEven } from './mulScaled.js'

/** The solver's reading of scaled multiplication, division, remainder and the day arithmetic. */
export const numberRows = (ctx: LowerCtx) => {
  const { z3, never, number, strict, unsafe } = ctx

  return rows({
    // Exact over integers. A product past the safe range is refused before it is rounded, as evaluation does.
    'num.mulScaled': ([a, b], [, , places]) => {
      const [left, right] = [number(a!), number(b!)]
      if (!z3.isInt(left) || !z3.isInt(right)) {
        throw new Unsupported('num.mulScaled of an operand the solver does not read as an integer')
      }
      if (!Node.$is('Lit')(places!) || !isShift(places.value)) {
        throw new Unsupported('num.mulScaled of a shift that is not a literal number of places')
      }
      const shift = places.value
      const product = left.mul(right)
      // An operand past the safe range is refused though the product is safe (0 times it), as evaluation does.
      const operandUnsafe = z3.Or(unsafe(left), unsafe(right))
      if (shift <= 0) {
        const moved = product.mul(10 ** -shift)
        return strict('num', [a!, b!], moved, z3.Or(operandUnsafe, unsafe(moved)))
      }
      return strict(
        'num',
        [a!, b!],
        halfEven(z3, product, shift),
        z3.Or(operandUnsafe, unsafe(product)),
      )
    },
    'num.div': ([a, b], [, divisorNode, modeNode, onZeroNode]) => {
      const left = number(a!)
      const right = number(b!)
      if (!z3.isInt(left) || !z3.isInt(right)) {
        throw new Unsupported('num.div of an operand the solver does not read as an integer')
      }
      if (!Node.$is('Lit')(modeNode!) || !isRoundingMode(modeNode.value)) {
        throw new Unsupported('num.div requires a literal rounding mode')
      }
      if (!Node.$is('Lit')(onZeroNode!) || !isOnZero(onZeroNode.value)) {
        throw new Unsupported('num.div requires a literal onZero policy')
      }
      const mode = modeNode.value
      const onZero = onZeroNode.value
      const zero = z3.Int.val(0)
      const litDiv =
        Node.$is('Lit')(divisorNode!) &&
        typeof divisorNode.value === 'number' &&
        Number.isSafeInteger(divisorNode.value)
          ? divisorNode.value
          : undefined
      if (litDiv === 0) {
        const term = strict(
          'num',
          [a!, b!],
          zero,
          z3.Or(unsafe(left), onZero === 'refuse' ? z3.Bool.val(true) : never),
        )
        return onZero === 'null'
          ? { ...term, isNull: z3.Or(term.isNull, z3.Not(term.refused)) }
          : term
      }
      const isZero = litDiv !== undefined ? never : right.eq(zero)
      const num =
        litDiv !== undefined
          ? litDiv < 0
            ? left.neg()
            : left
          : z3.If(right.lt(zero), left.neg(), left)
      const den: ZArith | number =
        litDiv !== undefined ? Math.abs(litDiv) : z3.If(right.lt(zero), right.neg(), right)
      const qFloor = num.div(den)
      const r = num.mod(den)
      const twice = r.mul(2)
      const quotient =
        mode === 'floor'
          ? qFloor
          : mode === 'ceiling'
            ? z3.If(r.eq(zero), qFloor, qFloor.add(1))
            : mode === 'toward-zero'
              ? z3.If(z3.Or(r.eq(zero), num.ge(zero)), qFloor, qFloor.add(1))
              : mode === 'half-even'
                ? z3.If(
                    twice.gt(den),
                    qFloor.add(1),
                    z3.If(
                      twice.lt(den),
                      qFloor,
                      z3.If(qFloor.mod(2).eq(zero), qFloor, qFloor.add(1)),
                    ),
                  )
                : z3.If(
                    twice.gt(den),
                    qFloor.add(1),
                    z3.If(twice.lt(den), qFloor, z3.If(num.ge(zero), qFloor.add(1), qFloor)),
                  )
      const refusedDiv =
        litDiv !== undefined
          ? z3.Or(unsafe(left), unsafe(quotient))
          : z3.Or(
              unsafe(left),
              unsafe(right),
              z3.And(z3.Not(isZero), unsafe(quotient)),
              onZero === 'refuse' ? isZero : never,
            )
      const term = strict('num', [a!, b!], quotient, refusedDiv)
      return onZero === 'null' && litDiv === undefined
        ? { ...term, isNull: z3.Or(term.isNull, z3.And(z3.Not(term.refused), isZero)) }
        : term
    },
    'num.rem': ([a, b], [, divisorNode, onZeroNode]) => {
      const left = number(a!)
      const right = number(b!)
      if (!z3.isInt(left) || !z3.isInt(right)) {
        throw new Unsupported('num.rem of an operand the solver does not read as an integer')
      }
      const onZero =
        onZeroNode === undefined
          ? 'refuse'
          : Node.$is('Lit')(onZeroNode) && isOnZero(onZeroNode.value)
            ? onZeroNode.value
            : undefined
      if (onZero === undefined) {
        throw new Unsupported('num.rem requires a literal onZero policy')
      }
      const zero = z3.Int.val(0)
      const litDiv =
        Node.$is('Lit')(divisorNode!) &&
        typeof divisorNode.value === 'number' &&
        Number.isSafeInteger(divisorNode.value)
          ? divisorNode.value
          : undefined
      if (litDiv === 0) {
        const term = strict(
          'num',
          [a!, b!],
          zero,
          z3.Or(unsafe(left), onZero === 'refuse' ? z3.Bool.val(true) : never),
        )
        return onZero === 'null'
          ? { ...term, isNull: z3.Or(term.isNull, z3.Not(term.refused)) }
          : term
      }
      const isZero = litDiv !== undefined ? never : right.eq(zero)
      const den: ZArith | number =
        litDiv !== undefined ? Math.abs(litDiv) : z3.If(right.lt(zero), right.neg(), right)
      const r = left.mod(den)
      const remVal = z3.If(z3.Or(r.eq(zero), left.ge(zero)), r, r.sub(den))
      const refusedRem =
        litDiv !== undefined
          ? z3.Or(unsafe(left), unsafe(remVal))
          : z3.Or(
              unsafe(left),
              unsafe(right),
              z3.And(z3.Not(isZero), unsafe(remVal)),
              onZero === 'refuse' ? isZero : never,
            )
      const term = strict('num', [a!, b!], remVal, refusedRem)
      return onZero === 'null' && litDiv === undefined
        ? { ...term, isNull: z3.Or(term.isNull, z3.And(z3.Not(term.refused), isZero)) }
        : term
    },
    'time.addDays': ([a, b]) => {
      const [da, nb] = [number(a!), number(b!)]
      if (!z3.isInt(da) || !z3.isInt(nb)) {
        throw new Unsupported('time.addDays of an operand the solver does not read as an integer')
      }
      const sum = da.add(nb)
      return strict('num', [a!, b!], sum, z3.Or(unsafe(da), unsafe(nb), unsafe(sum)))
    },
    'time.daysBetween': ([a, b]) => {
      const [da, db] = [number(a!), number(b!)]
      if (!z3.isInt(da) || !z3.isInt(db)) {
        throw new Unsupported(
          'time.daysBetween of an operand the solver does not read as an integer',
        )
      }
      const diff = da.sub(db)
      return strict('num', [a!, b!], diff, z3.Or(unsafe(da), unsafe(db), unsafe(diff)))
    },
    'time.addMonths': () => {
      throw new Unsupported('time.addMonths')
    },
    'time.startOfMonth': () => {
      throw new Unsupported('time.startOfMonth')
    },
    'time.overlaps': ([s1, e1, s2, e2]) => {
      const [a, b, c, d] = [number(s1!), number(e1!), number(s2!), number(e2!)]
      if (!z3.isInt(a) || !z3.isInt(b) || !z3.isInt(c) || !z3.isInt(d)) {
        throw new Unsupported('time.overlaps of an operand the solver does not read as an integer')
      }
      const bad = z3.Or(unsafe(a), unsafe(b), unsafe(c), unsafe(d))
      return strict('bool', [s1!, e1!, s2!, e2!], z3.And(a.lt(d), c.lt(b)), bad)
    },
  })
}
