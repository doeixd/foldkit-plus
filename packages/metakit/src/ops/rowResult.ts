/** Evaluation can name a refusal without loading any of the fold implementations. */
import { Data } from 'effect'
import type * as Node from '../node.js'

/** The elements a `Rows` node folds, read from its source, or the value it gives without them. */
export type Elements = Data.TaggedEnum<{
  Held: { readonly elements: ReadonlyArray<unknown>; readonly whole: boolean }
  Value: { readonly value: unknown }
  Absent: {}
}>

export const Elements = /* @__PURE__ */ Data.taggedEnum<Elements>()

/** Where a refusal of `rows` is said to arise. */
export const at = (rows: Node.Rows): string => `rows.${rows.fold.id}`
