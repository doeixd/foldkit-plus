/** Prints the frames a workspace package calls this file from (`scripts/test/example.test.ts`). */
import { Expr, Num } from '@doeixd/metakit'
import { Schema } from 'effect'

const Row = Schema.Struct({ n: Schema.Int })

Expr.in({ row: Row, params: Schema.Struct({}) }, ({ row }) => {
  console.log(new Error('from').stack)
  return Num.gte(row.n, 0)
})
