import { Result } from 'effect'
import type { Authentic } from './made.js'
import type { Refusal } from './nodeOps.js'
import type { ForeignImplementations } from './foreignImplementation.js'
import { type AskedOptions, checkReaderOptions, readForeignOption } from './optionReads.js'
import type { ReaderOptions } from './expr.js'
import { Refused, Why } from './transitionStep.js'

const refused = (refusal: Refusal): Result.Result<never, Refused> =>
  Result.fail(new Refused({ why: Why.Evaluation({ refusal }) }))

/**
 * The implementations a host's `options` give, read once; a getter in their
 * place, one inherited, and a table this copy did not make refuse the step by
 * name (`Evaluation`).
 */
export const stepForeign = (
  options: ReaderOptions | undefined,
): Result.Result<Authentic<ForeignImplementations> | undefined, Refused> => {
  const read = readForeignOption(options)
  return read.ok ? Result.succeed(read.value) : refused(read.refusal)
}

/** The same for one that hands a host's `options` on to a backend of the host's own, which may read the rewrite policy too. */
export const stepOptions = (
  options: ReaderOptions | undefined,
): Result.Result<AskedOptions, Refused> => {
  const asked = checkReaderOptions(options)
  return asked.ok ? Result.succeed(asked) : refused(asked.refusal)
}
