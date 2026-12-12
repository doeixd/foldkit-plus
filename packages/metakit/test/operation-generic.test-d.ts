import { Schema } from 'effect'
import { expectTypeOf } from 'vitest'
import { Path, type Expr } from '../src/index.js'
import * as Operation from '../src/operation.js'
import * as OperationSql from '../src/operationSql.js'

// Written inline, `over` keeps its own type parameter through `define`.
const larger = Operation.define({
  id: 'qty.larger',
  over: <S extends Schema.Codec<number> | Schema.Codec<string>>(of: S) => ({
    args: [of, of],
    returns: of,
    claims: { commutative: true, idempotent: true, associative: true },
  }),
})

// Two Schema parameters, a version, and a result built from them.
const pair = Operation.define({
  id: 'qty.pair',
  version: 2,
  over: <A extends Schema.Top, B extends Schema.Top>(first: A, second: B) => ({
    args: [first, second],
    returns: Schema.Struct({ first, second }),
  }),
})

const Qty = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))
const Env = Schema.Struct({ q: Qty, name: Schema.String, flag: Schema.Boolean })
const $ = Path.from(Env)

// An instantiation is an operation at the given Schemas.
expectTypeOf(larger(Qty)).toEqualTypeOf<
  Operation.Operation<
    'qty.larger',
    1,
    readonly [typeof Qty, typeof Qty],
    typeof Qty,
    'strict',
    { readonly commutative: true; readonly idempotent: true; readonly associative: true }
  >
>()
expectTypeOf(larger(Qty).descriptor.claims.commutative).toEqualTypeOf<true>()

// A call infers from the instantiation, with no annotation.
expectTypeOf(larger(Qty)($.q, 7)).toEqualTypeOf<Expr.Expr<typeof Env.Type, number>>()
expectTypeOf(larger(Qty)(1, 2)).toEqualTypeOf<Expr.Expr<unknown, number>>()
expectTypeOf(larger(Schema.String)($.name, 'z')).toEqualTypeOf<Expr.Expr<typeof Env.Type, string>>()
expectTypeOf(larger(Qty)($.q, null)).toEqualTypeOf<Expr.Expr<typeof Env.Type, number | null>>()

const qtyAndName = pair(Qty, Schema.String)
expectTypeOf(qtyAndName.descriptor.version).toEqualTypeOf<2>()
expectTypeOf(qtyAndName($.q, $.name)).toEqualTypeOf<
  Expr.Expr<typeof Env.Type, { readonly first: number; readonly second: string }>
>()

// One implementation and one lowering serve every instantiation, typed at the constraint.
const js = Operation.implementations(
  'js',
  Operation.implement(larger, (x, y) => {
    expectTypeOf(x).toEqualTypeOf<number | string>()
    return x > y ? x : y
  }),
)
expectTypeOf(js['qty.larger@1']).not.toBeNever()
OperationSql.lowering(larger, { sqlite: (a, b) => OperationSql.piece`max(${a}, ${b})` })

// An `invertible` claim states an operation and the descriptor stores its descriptor.
const add = Operation.define({ id: 'qty.add', args: [Qty, Qty], returns: Qty })
const sub = Operation.define({
  id: 'qty.sub',
  args: [Qty, Qty],
  returns: Qty,
  claims: { invertible: { inverse: add } },
})
expectTypeOf(sub.descriptor.claims.invertible.inverse).toExtend<(typeof add)['descriptor']>()
expectTypeOf(sub.descriptor.claims.invertible.inverse).not.toHaveProperty('descriptor')

// Negative cases: each mistake is an error on its own line.

// A text path where the instantiation takes a number.
// @ts-expect-error a text path is not a number
larger(Qty)($.q, $.name)

// A literal of the wrong type.
// @ts-expect-error 1 is not text
larger(Schema.String)('a', 1)

// A Schema the generic's own constraint refuses.
// @ts-expect-error a boolean Schema is neither a number's nor a text's
larger(Schema.Boolean)

// A third argument.
// @ts-expect-error pair's instantiation takes two arguments
pair(Qty, Schema.String)($.q, $.name, $.flag)

// A claim the generic signature cannot keep, stated once at the definition:
// the error is on `over`, whose result holds it.
Operation.define({
  id: 'qty.badPair',
  // @ts-expect-error commutative needs two arguments of one Schema and a result of that Schema
  over: <A extends Schema.Top, B extends Schema.Top>(first: A, second: B) => ({
    args: [first, second],
    returns: Schema.Struct({ first, second }),
    claims: { commutative: true },
  }),
})

// A claim value outside the generic's Schema.
Operation.define({
  id: 'qty.badIdentity',
  // @ts-expect-error 3 is not a value of every S
  over: <S extends Schema.Top>(of: S) => ({
    args: [of, of],
    returns: of,
    claims: { identity: { value: 3, side: 'both' } },
  }),
})

// Neither a fixed signature nor `over`.
// @ts-expect-error give args and returns, or over
Operation.define({ id: 'qty.none' })

// A core prefix in the id.
Operation.define({
  // @ts-expect-error core prefix "num." is rejected
  id: 'num.bad',
  over: <S extends Schema.Top>(of: S) => ({ args: [of], returns: of }),
})

// An implementation typed narrower than the constraint.
// @ts-expect-error the implementation must take text too
Operation.implement(larger, (x: number, y: number) => Math.max(x, y))
