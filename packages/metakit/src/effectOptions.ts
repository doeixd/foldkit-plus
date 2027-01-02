/**
 * Effect's `Option` prototypes, read off public values, which a compiled
 * step's host stages (`compileStep.ts`) hand the Effect-free copy
 * (`loweredCopy.ts`).
 */
import { Option } from 'effect'
import type { EffectOptions } from './loweredCopy.js'

export const effectOptions: EffectOptions = {
  someProto: Object.getPrototypeOf(Option.some(0)),
  noneProto: Object.getPrototypeOf(Option.none()),
}
