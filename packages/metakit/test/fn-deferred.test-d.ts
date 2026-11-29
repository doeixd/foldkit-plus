import { Expr, Path, type Expression, type Node } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'
import { type Option, type Result, Schema } from 'effect'
import { expectTypeOf } from 'vitest'

const f = Fn.make({ a: Schema.Int, b: Schema.optionalKey(Schema.Int) }, ({ a }) => a)
const numbers = Path.from(Schema.Struct({ n: Schema.Int }))
const strings = Path.from(Schema.Struct({ s: Schema.String }))
expectTypeOf(f.deferred({ a: numbers.n, b: strings.s })).toEqualTypeOf<
  Result.Result<
    Expression<{ readonly n: number } & { readonly s: string }, number>,
    Fn.UnstatedGuard
  >
>()

const deferred: Fn.DeferredArgs<typeof f.params> = { a: numbers.n, b: Expr.lit(null) }
f.deferred(deferred)
// @ts-expect-error every parameter is named, including optional ones
f.deferred({ a: numbers.n })
// @ts-expect-error deferred arguments are expressions
f.deferred({ a: 1, b: strings.s })
declare const arbitrary: Record<string, Expression<never, unknown>>
// @ts-expect-error an arbitrary record does not establish every parameter name
f.deferred(arbitrary)

const cond = Expr.lit(true).node
const body = Expr.lit(2).node
const guarded = Fn.guard([{ cond, contract: 'probe: guard' }], body)
expectTypeOf(guarded).toEqualTypeOf<Node.Node>()
expectTypeOf(Fn.guardOf(guarded)).toEqualTypeOf<Option.Option<Fn.Guard>>()
expectTypeOf<Fn.Guard['body']>().toEqualTypeOf<Node.Node>()
// @ts-expect-error a guard condition names the contract
Fn.guard([{ cond }], body)
// @ts-expect-error guardOf reads a node, one layer below expressions
Fn.guardOf(Expr.lit(2))
// @ts-expect-error a recognized guard includes its body
const noBody: Fn.Guard = { cond, contract: 'probe: guard' }
void noBody

const error = new Fn.UnstatedGuard({ contract: 'fn: param a', check: 'effect/schema/isInt' })
expectTypeOf(error._tag).toEqualTypeOf<'UnstatedGuard'>()
expectTypeOf(error.contract).toEqualTypeOf<string>()
expectTypeOf(error.check).toEqualTypeOf<string>()
// @ts-expect-error the failure names both the contract and check
new Fn.UnstatedGuard({ contract: 'fn: param a' })

const projected = Fn.make({ p: Schema.Struct({ x: Schema.Int }) }, ({ p }) => p.x)
const row = Path.from(Schema.Struct({ q: Schema.Struct({ x: Schema.Int }) }))
expectTypeOf(projected.deferred({ p: row.q })).toEqualTypeOf<
  Result.Result<Expression<{ readonly q: { readonly x: number } }, number>, Fn.UnstatedGuard>
>()
// @ts-expect-error the projected field cannot replace its enclosing parameter
projected.deferred({ x: row.q.x })
