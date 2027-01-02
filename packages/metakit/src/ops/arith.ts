/**
 * The four arithmetic operations (`num.add`, `num.sub`, `num.mul`, `num.neg`)
 * as ops, apart from `num.ts` so that `divRem.ts` can scale by `num.mul`
 * while `num.ts` re-exports `divRem.ts`.
 */
import { coreOp, screensNaN } from './coreOp.js'
import * as Node from '../node.js'
import { notFinite } from './nonFinite.js'

const MAX = Number.MAX_SAFE_INTEGER

const arithmetic =
  (id: Node.CoreOpId, compute: (a: number, b: number) => number) =>
  (args: ReadonlyArray<unknown>): unknown => {
    const other = args.find(arg => typeof arg !== 'number')
    if (other !== undefined) return Node.illTyped(id, 'a number', other)
    // Every double past ±(2^53−1) is an integer a double may already have rounded.
    const unsafe = (args as ReadonlyArray<number>).find(arg => Math.abs(arg) > MAX)
    if (unsafe !== undefined) {
      return new Node.Refusal({
        reason: 'unsafe-integer',
        at: id,
        detail: `the operand ${unsafe} is past ±(2^53−1)`,
      })
    }
    // Operands within ±(2^53−1) give a finite result: the largest product is about 8e31.
    const result = compute(args[0] as number, args[1] as number)
    if (Number.isInteger(result) && !Number.isSafeInteger(result)) {
      return new Node.Refusal({
        reason: 'unsafe-integer',
        at: id,
        detail: `the result of ${args.join(', ')} is past ±(2^53−1)`,
      })
    }
    // -0 is a double's accident, not an integer SQL can hold.
    return result === 0 ? 0 : result
  }

export const addOp: Node.Op<'num.add'> = /* @__PURE__ */ coreOp({
  id: 'num.add',
  returns: 'number',
  nulls: 'strict',
  givesNull: 'ifAnyOperand',
  screens: screensNaN,
  refuses: /* @__PURE__ */ notFinite('num.add'),
  evaluate: /* @__PURE__ */ arithmetic('num.add', (a, b) => a + b),
  // The ways of writing (`ops/ways.ts`) and the folds `sum` and `count` derive from this row.
  properties: {
    identity: { value: 0, side: 'both' },
    commutative: true,
    associative: { over: 'integers', unlessRefused: true },
    invertible: { inverse: 'num.sub', over: 'integers' },
    monotone: ['up', 'up'],
  },
})

export const subOp: Node.Op<'num.sub'> = /* @__PURE__ */ coreOp({
  id: 'num.sub',
  returns: 'number',
  nulls: 'strict',
  givesNull: 'ifAnyOperand',
  screens: screensNaN,
  refuses: /* @__PURE__ */ notFinite('num.sub'),
  evaluate: /* @__PURE__ */ arithmetic('num.sub', (a, b) => a - b),
  // No `x - x -> 0`: over a null `x` it is null.
  properties: { identity: { value: 0, side: 'right' }, monotone: ['up', 'down'] },
})

export const mulOp: Node.Op<'num.mul'> = /* @__PURE__ */ coreOp({
  id: 'num.mul',
  returns: 'number',
  nulls: 'strict',
  givesNull: 'ifAnyOperand',
  screens: screensNaN,
  refuses: /* @__PURE__ */ notFinite('num.mul'),
  evaluate: /* @__PURE__ */ arithmetic('num.mul', (a, b) => a * b),
  // No `x * 0 -> 0`: over a null `x` it is null.
  properties: { identity: { value: 1, side: 'both' } },
})

export const negOp: Node.Op<'num.neg'> = /* @__PURE__ */ coreOp({
  id: 'num.neg',
  returns: 'number',
  nulls: 'strict',
  givesNull: 'ifAnyOperand',
  screens: screensNaN,
  refuses: /* @__PURE__ */ notFinite('num.neg'),
  evaluate: /* @__PURE__ */ arithmetic('num.neg', a => -a),
  properties: { involution: true, monotone: ['down'] },
})
