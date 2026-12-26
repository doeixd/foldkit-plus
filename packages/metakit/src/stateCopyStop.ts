/**
 * Why a copy (`stateCopy.ts`) could not be made, known by a private brand,
 * never `instanceof`. It imports only the platform's functions.
 */
import { prepend } from './platform.js'

let stopBrand!: (value: unknown) => boolean // state: set once by the class's static block

/**
 * Why a copy could not be made, `at` the place below the value copied:
 * `kind` names a value no copy can rebuild; undefined where the place holds
 * an accessor or a property that is not data, which the check refuses as
 * not a value of its Schema. `missing` says the place is a hole in a list,
 * which a reader of a part takes for one not known yet, and every other
 * reader refuses as it does the rest.
 */
export class Stop<S> {
  readonly #stop = true
  constructor(
    public at: ReadonlyArray<S>,
    readonly kind: string | undefined,
    readonly missing = false,
  ) {}

  /** The same refusal one `segment` further from the place copied (none: the same place). */
  under(segment: S | undefined): this {
    if (segment !== undefined) this.at = prepend(segment, this.at)
    return this
  }

  static {
    stopBrand = (value): value is Stop<unknown> =>
      typeof value === 'object' && value !== null && #stop in value
  }
}

/** Whether `value` is a `Stop`, of the place type `S` its copy names places by. */
export const isStop = <S>(value: unknown): value is Stop<S> => stopBrand(value)
