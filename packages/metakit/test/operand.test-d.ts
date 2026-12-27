/**
 * An arm may say what it is stored as (`Path.Operand`), and that takes nothing from what is inferred
 * of it: an arm that is one of several literals is every one of them, with no annotation at the call.
 */
import { Schema } from 'effect'
import { Eq, Expr, Opt, Path } from '@doeixd/metakit'
import type { ValueOfInput } from '../src/ops/core.js'

type Same<A, B> = [A, B] extends [B, A] ? true : false
const same = <_ extends true>(): void => {}

const $ = Path.forSchema(
  Schema.Struct({
    n: Schema.Int,
    note: Schema.NullOr(Schema.String),
    at: Schema.Option(Schema.Int),
  }),
)
const cond = Eq.is($.n, 1)
declare const arm: 7 | 'seven'
declare const some: 'x' | null

const both = Expr.when(cond, { then: arm, else: arm })
same<Same<ValueOfInput<typeof both>, 7 | 'seven'>>()
// Arms of two kinds in one conditional are taken as they are.
Expr.when(cond, { then: arm, else: arm === 7 ? 'seven' : 7 })

const beside = Expr.when(cond, { then: some, else: $.note })
same<Same<ValueOfInput<typeof beside>, string | null>>()

const matched = Opt.match($.at, { onNone: () => arm, onSome: at => at })
same<Same<ValueOfInput<typeof matched>, number | 'seven'>>()
