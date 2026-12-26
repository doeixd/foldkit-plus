/**
 * A key is compared by its value, an `Option`'s opened. Whether a read of the
 * key's field gives that value, asked by the pin of a test (`keyedPin.ts`), by a
 * key put into a region's test (`keyedRegion.ts`) and by one region's equality
 * put into another's (`keyEqualities.ts`).
 */
import { Option, type SchemaAST } from 'effect'
import { formOf } from './pathSchema.js'
import type { ReadPlan } from './readPlan.js'

/** Whether `read` gives the key's value: one that may leave an Option closed, or refuse it, does not. */
export const givesKey = ({ positions }: ReadPlan, ast: Option.Option<SchemaAST.AST>): boolean => {
  const end = positions.at(-1)
  return end === 'storage' || end === 'option' || Option.exists(ast, key => formOf(key) === 'exact')
}
