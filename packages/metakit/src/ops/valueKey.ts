/** The text of composite keys exposed to downstream stages of a kept pipeline. */
import * as Node from '../node.js'
import { valueKey, type KeyPart } from '../logicalDomain.js'
import { asJson } from '../platform.js'
import { byCodePoint } from '../textOrder.js'

/** Each field is already a key. Serialize primitives only, so no container supplies its own toJSON. */
export const tupleText = (parts: ReadonlyArray<KeyPart>): string =>
  '[' + parts.map(part => asJson(part)).join(',') + ']'

/** A distinct pipeline exposes the shape of its output keys to downstream stages. */
export const distinctText = (value: KeyPart | KeyPart[]): string =>
  Array.isArray(value) ? 't:' + tupleText(value) : 's:' + asJson(value)

/** Identity and the first refusal both follow canonical order, even for a record displayed in another order. */
export const recordKey = (value: Readonly<Record<string, unknown>>, at: string) => {
  const parts = new Map<string, KeyPart>()
  const entries: string[] = []
  for (const name of Object.keys(value).sort(byCodePoint)) {
    const part = valueKey(value[name], at, 'distinct value')
    if (Node.isRefusal(part)) return part
    parts.set(name, part)
    entries.push(tupleText([name, part]))
  }
  return { parts, text: 'r:[' + entries.join(',') + ']' }
}
