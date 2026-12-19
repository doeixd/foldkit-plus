/**
 * Effect's `Option` prototypes, read off public values, which a reader that
 * imports Effect hands the Effect-free copy (`readOnce.ts`): evaluation's
 * environment guide (`ops/eval.ts`) and a compiled step's host stages
 * (`compileStep.ts`).
 */
import { Option } from 'effect'
import type { EffectOptions } from './readOnce.js'

export const effectOptions: EffectOptions = {
  someProto: Object.getPrototypeOf(Option.some(0)),
  noneProto: Object.getPrototypeOf(Option.none()),
}
