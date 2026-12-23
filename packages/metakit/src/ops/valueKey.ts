/** Keys of equality classes for distinct values, groups, joins and counted values. */
import * as Node from '../node.js'
import { scalarKey, type KeyRefusals } from '../portable.js'
import { asJson, isFiniteNumber } from '../platform.js'
import { byCodePoint } from '../textOrder.js'

export type KeyPart = ReturnType<typeof scalarKey<never>>

// These operators screen the operand for equality first. Only the caller knows
// the operation and position to name if the result is not a scalar.
const screened: KeyRefusals<undefined> = {
  text: Node.wellFormed,
  nan: () => undefined,
  notScalar: () => undefined,
}

const expected = {
  'group key': 'a scalar group key',
  'join key': 'a scalar join key',
  'distinct value': 'a scalar, or a record or tuple of scalars',
  'a value': 'a string, number, or boolean',
}

/** A scalar is its own map key once normalized. Each operation decides what a null key means. */
export const valueKey = (
  raw: unknown,
  at: string,
  part: keyof typeof expected,
): KeyPart | Node.Refusal => {
  const key = scalarKey(raw, screened)
  if (typeof raw === 'number' && !isFiniteNumber(raw))
    return new Node.Refusal({ reason: 'non-finite', at, detail: `${part} is ${raw}` })
  return key === undefined ? Node.illTyped(at, expected[part], raw) : key
}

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
