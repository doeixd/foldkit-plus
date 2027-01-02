import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Path } from '../src/index.js'
import * as Node from '../src/node.js'
import { UNDECLARED_OPTION } from '../src/portable.js'

const expectRefusal = (
  result: Result.Result<unknown, Node.Refusal>,
  reason: Node.Refusal['reason'],
) => {
  expect(Result.isFailure(result)).toBe(true)
  if (Result.isFailure(result)) {
    expect(result.failure.reason).toBe(reason)
  }
}

const expectValue = (result: Result.Result<unknown, Node.Refusal>, expected: unknown) => {
  expect(Result.isSuccess(result)).toBe(true)
  if (Result.isSuccess(result)) {
    expect(result.success).toBe(expected)
  }
}

describe('record equality refusal and normalization', () => {
  const Pair = Schema.Struct({
    left: Schema.Unknown,
    right: Schema.Unknown,
  })
  const $ = Path.forSchema(Pair)

  const ops = [
    ['Eq.is', Eq.is($.left, $.right)],
    ['Eq.equals', Eq.equals($.left, $.right)],
  ] as const

  for (const [label, expr] of ops) {
    describe(label, () => {
      it('refuses records holding NaN (identical ref, distinct equal, distinct unequal, nested, in arrays)', () => {
        const nanRec = { x: Number.NaN }
        const nanNested = { inner: { x: Number.NaN } }
        const nanArr = [{ x: Number.NaN }]
        const cases: ReadonlyArray<readonly [unknown, unknown]> = [
          [nanRec, nanRec],
          [{ x: Number.NaN }, { x: Number.NaN }],
          [{ x: Number.NaN }, { x: 1 }],
          [{ x: 1 }, { x: Number.NaN }],
          [nanNested, nanNested],
          [{ inner: { x: Number.NaN } }, { inner: { x: 0 } }],
          [nanArr, nanArr],
          [[{ x: Number.NaN }], [{ x: 1 }]],
          [{ items: [1, Number.NaN] }, { items: [1, 2] }],
        ]
        for (const [left, right] of cases) {
          expectRefusal(Expr.evalResult(expr, { left, right }), 'non-finite')
        }
      })

      it('refuses records holding NUL (identical ref, distinct, nested, in arrays)', () => {
        const nulRec = { s: 'a\u0000' }
        const nulNested = { inner: { s: 'a\u0000' } }
        const nulArr = [{ s: 'a\u0000' }]
        const cases: ReadonlyArray<readonly [unknown, unknown]> = [
          [nulRec, nulRec],
          [{ s: 'a\u0000' }, { s: 'a\u0000' }],
          [{ s: 'a\u0000' }, { s: 'a' }],
          [{ s: 'a' }, { s: 'a\u0000' }],
          [nulNested, nulNested],
          [{ inner: { s: 'a\u0000' } }, { inner: { s: 'a' } }],
          [nulArr, nulArr],
          [[{ s: 'a\u0000' }], [{ s: 'a' }]],
          [{ items: ['ok', 'a\u0000'] }, { items: ['ok', 'a'] }],
        ]
        for (const [left, right] of cases) {
          expectRefusal(Expr.evalResult(expr, { left, right }), 'unportable')
        }
      })

      it('normalizes lone surrogates inside records and nested structures', () => {
        const cases: ReadonlyArray<readonly [unknown, unknown]> = [
          [{ s: '\uD800' }, { s: '\uFFFD' }],
          [{ inner: { s: '\uD800' } }, { inner: { s: '\uFFFD' } }],
          [[{ s: '\uD800' }], [{ s: '\uFFFD' }]],
          [{ items: ['\uD800', 'ok'] }, { items: ['\uFFFD', 'ok'] }],
        ]
        for (const [left, right] of cases) {
          expectValue(Expr.evalResult(expr, { left, right }), true)
        }
      })

      it('screens and normalizes what a declared Option holds, and refuses one no Schema declares', () => {
        const some = Option.some
        const Scalar = Schema.Union([Schema.Number, Schema.String])
        const Held = Schema.Struct({ x: Schema.Option(Scalar) })
        const cases = [
          [some(Number.NaN), some(Number.NaN), 'non-finite'],
          [some(Number.NaN), some(1), 'non-finite'],
          [some('a\u0000b'), some('a\u0000b'), 'unportable'],
          [some('a\u0000b'), some('ab'), 'unportable'],
          [some('\uD800'), some('\uFFFD'), undefined],
        ] as const
        for (const [x, y, refused] of cases) {
          const both = Path.forSchema(Schema.Struct({ left: Held, right: Held }))
          const env = { left: { x }, right: { x: y } }
          const declared = Expr.evalResult(
            label === 'Eq.is' ? Eq.is(both.left, both.right) : Eq.equals(both.left, both.right),
            env,
          )
          if (refused === undefined) expectValue(declared, true)
          else expectRefusal(declared, refused)
          // Under `Unknown` nothing says what an Option means, whatever it holds.
          const undeclared = Expr.evalResult(expr, env)
          expectRefusal(undeclared, 'unsupported')
          expect(Result.isFailure(undeclared) && undeclared.failure.detail).toBe(UNDECLARED_OPTION)
        }
      })

      it('treats -0 and 0 as equal inside records and nested structures', () => {
        const cases: ReadonlyArray<readonly [unknown, unknown]> = [
          [{ n: -0 }, { n: 0 }],
          [{ inner: { n: -0 } }, { inner: { n: 0 } }],
          [[{ n: -0 }], [{ n: 0 }]],
        ]
        for (const [left, right] of cases) {
          expectValue(Expr.evalResult(expr, { left, right }), true)
        }
      })

      it('compares normal equal and unequal records structurally', () => {
        expectValue(
          Expr.evalResult(expr, { left: { a: 1, b: 'x' }, right: { a: 1, b: 'x' } }),
          true,
        )
        expectValue(
          Expr.evalResult(expr, { left: { a: 1, b: 'x' }, right: { b: 'x', a: 1 } }),
          true,
        )
        expectValue(
          Expr.evalResult(expr, {
            left: { inner: { a: [1, 'two'] } },
            right: { inner: { a: [1, 'two'] } },
          }),
          true,
        )
        expectValue(
          Expr.evalResult(expr, { left: { a: 1, b: 'x' }, right: { a: 1, b: 'y' } }),
          false,
        )
        expectValue(Expr.evalResult(expr, { left: { a: 1 }, right: { a: 1, b: 2 } }), false)
        expectValue(Expr.evalResult(expr, { left: { a: 1 }, right: { b: 1 } }), false)
        expectValue(Expr.evalResult(expr, { left: { a: undefined }, right: {} }), false)
      })
    })
  }

  describe('Node.refusedForEquality', () => {
    it('refuses plain objects holding NaN or NUL', () => {
      expect(Node.refusedForEquality('eq.is', { x: Number.NaN })?.reason).toBe('non-finite')
      expect(Node.refusedForEquality('eq.is', { inner: { x: Number.NaN } })?.reason).toBe(
        'non-finite',
      )
      expect(Node.refusedForEquality('eq.is', { s: 'a\u0000' })?.reason).toBe('unportable')
      expect(Node.refusedForEquality('eq.is', { inner: { s: 'a\u0000' } })?.reason).toBe(
        'unportable',
      )
      const nullProto = Object.assign(Object.create(null) as Record<string, unknown>, {
        s: 'a\u0000',
      })
      expect(Node.refusedForEquality('eq.is', nullProto)?.reason).toBe('unportable')
      expect(Node.refusedForEquality('eq.is', { a: 1, b: 'ok' })).toBeUndefined()
    })

    it('refuses a cyclic plain object or array, by name, without walking it again (#867)', () => {
      const held = { reason: 'unsupported', detail: 'a value that holds itself' }
      const cleanCycle: Record<string, unknown> = { a: 1 }
      cleanCycle.self = cleanCycle
      expect(Node.refusedForEquality('eq.is', cleanCycle)).toMatchObject(held)

      // A part the screen reaches before the cycle decides: here the NaN, then the NUL.
      const nanCycle: Record<string, unknown> = { a: 1, bad: Number.NaN }
      nanCycle.self = nanCycle
      expect(Node.refusedForEquality('eq.is', nanCycle)?.reason).toBe('non-finite')

      const nulCycle: Record<string, unknown> = { a: 1, bad: 'a\u0000' }
      nulCycle.self = nulCycle
      expect(Node.refusedForEquality('eq.is', nulCycle)?.reason).toBe('unportable')

      const arrayCycle: Array<unknown> = [1]
      arrayCycle.push(arrayCycle)
      expect(Node.refusedForEquality('eq.is', arrayCycle)).toMatchObject(held)
    })

    it('screens a part shared many times once, in linear time', () => {
      let reads = 0
      let node: Record<string, unknown> = new Proxy(
        { s: 'ok' },
        {
          get(target, key, receiver) {
            // Fail at the second visit, before a missing memo walks all 2^40 paths.
            if (key === 's' && ++reads > 1) throw new Error('screened a shared leaf twice')
            return Reflect.get(target, key, receiver)
          },
        },
      )
      for (let i = 0; i < 40; i++) node = { left: node, right: node }
      expect(Node.refusedForEquality('eq.is', node)).toBeUndefined()
      expect(reads).toBe(1)
    })
  })

  describe('Node.textIdentity', () => {
    it('returns clean plain objects and arrays unchanged by reference', () => {
      const rec = { a: 1, b: 'ok', c: [1, 'two'] }
      expect(Node.textIdentity(rec)).toBe(rec)
    })

    it('normalizes shared non-cyclic sub-objects and null-prototype objects', () => {
      const shared = { s: '\uD800' }
      const dag = { a: shared, b: shared }
      expect(Node.textIdentity(dag)).toEqual({ a: { s: '\uFFFD' }, b: { s: '\uFFFD' } })

      const nullProto = Object.assign(Object.create(null) as Record<string, unknown>, {
        s: '\uD800',
      })
      const normalized = Node.textIdentity(nullProto) as Record<string, unknown>
      expect(Object.getPrototypeOf(normalized)).toBeNull()
      expect(normalized.s).toBe('\uFFFD')
    })

    it('handles cyclic plain objects and arrays without stack overflow', () => {
      const recCycle: Record<string, unknown> = { s: '\uD800' }
      recCycle.self = recCycle
      const out = Node.textIdentity(recCycle) as Record<string, unknown>
      expect(out.s).toBe('\uFFFD')

      const arrCycle: Array<unknown> = ['\uD800']
      arrCycle.push(arrCycle)
      const outArr = Node.textIdentity(arrCycle) as Array<unknown>
      expect(outArr[0]).toBe('\uFFFD')
    })

    it('memoizes deep shared DAGs in linear time', () => {
      let node: Record<string, unknown> = { s: '\uD800' }
      for (let i = 0; i < 40; i++) {
        node = { left: node, right: node }
      }
      const out = Node.textIdentity(node) as Record<string, unknown>
      // Compare identities before the assertion so a failure never prints all 2^40 paths.
      expect(Object.is(out.left, out.right)).toBe(true)
      let leaf = out
      for (let i = 0; i < 40; i++) {
        leaf = leaf.left as Record<string, unknown>
      }
      expect(leaf.s).toBe('\uFFFD')
    })
  })
})
