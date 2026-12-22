/** The checks of a limit, budget or timeout a caller gives. */
import { isSafeInteger } from './platform.js'

// Every comparison with `NaN` or a text is false, so a bound given as one would be off with nothing said.
const refused = (name: string, wanted: string, value: number): never => {
  throw new Error(
    `[metakit] ${name} must be ${wanted} of 0 or more, or Infinity, got ${typeof value === 'number' ? value : `a ${typeof value}`}`,
  )
}

/** The count given for the option `name`: a whole number of 0 or more, or `Infinity` for no bound. Throws on anything else. */
export const givenBound = (name: string, value: number): number =>
  value === Infinity || (isSafeInteger(value) && value >= 0)
    ? value
    : refused(name, 'a whole number', value)

/** The milliseconds given for the option `name`: a number of 0 or more, or `Infinity` for no bound. Throws on anything else. */
export const givenMillis = (name: string, value: number): number =>
  typeof value === 'number' && value >= 0 ? value : refused(name, 'a number of milliseconds', value)
