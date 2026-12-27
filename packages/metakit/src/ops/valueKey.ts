/** The text of composite keys exposed to downstream stages of a kept pipeline. */
import * as Node from '../node.js'
import { valueKey, type KeyPart } from '../logicalDomain.js'
import { asJson } from '../platform.js'
import { SAME_TEXT, wellFormed } from '../portable.js'
import { byCodePoint } from '../textOrder.js'

/** Each field is already a key. Serialize primitives only, so no container supplies its own toJSON. */
export const tupleText = (parts: ReadonlyArray<KeyPart>): string =>
  '[' + parts.map(part => asJson(part)).join(',') + ']'

/** A distinct pipeline exposes the shape of its output keys to downstream stages. */
export const distinctText = (value: KeyPart | KeyPart[]): string =>
  Array.isArray(value) ? 't:' + tupleText(value) : 's:' + asJson(value)

/** Names are compared as they read (well-formed). Identity and the first refusal both follow canonical order, even for a record displayed in another order. */
export const recordKey = (value: Readonly<Record<string, unknown>>, at: string) => {
  const parts = new Map<string, KeyPart>()
  const entries: string[] = []
  const names = Object.keys(value).map(name => [wellFormed(name), name] as const)
  for (const [name, held] of names.sort(([a], [b]) => byCodePoint(a, b))) {
    if (parts.has(name)) return new Node.Refusal({ reason: 'unsupported', at, detail: SAME_TEXT })
    const part = valueKey(value[held], at, 'distinct value')
    if (Node.isRefusal(part)) return part
    parts.set(name, part)
    entries.push(tupleText([name, part]))
  }
  return { parts, text: 'r:[' + entries.join(',') + ']' }
}
