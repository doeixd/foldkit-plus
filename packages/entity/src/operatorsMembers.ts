/** The members of `Operators`. */
export {
  checked,
  describe,
  describeTable,
  implement,
  implementHandlingNulls,
  memory,
  merge,
  override,
} from './operators.js'
/**
 * A table implementing nothing: every memory interpreter's default. Like
 * every table it runs the kernel's own operators (`Text.startsWith`,
 * `Expr.add`, `Expr.sub`), which are metakit's operations, and refuses an
 * implementation of one.
 */
export { kernelOperators as kernel } from './memoryTable.js'
