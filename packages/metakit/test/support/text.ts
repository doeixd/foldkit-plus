/**
 * Whether `text` occurs in any string reachable from `value`: own keys (symbols and
 * non-enumerable ones too), array elements, and `Set` and `Map` members, which
 * `JSON.stringify` does not show. Functions are not entered.
 */
export const holdsText = (value: unknown, text: string): boolean => {
  const seen = new Set<object>()
  const visit = (current: unknown): boolean => {
    if (typeof current === 'string') return current.includes(text)
    if (current === null || typeof current !== 'object' || seen.has(current)) return false
    seen.add(current)
    if (current instanceof Set && [...current].some(visit)) return true
    if (current instanceof Map && [...current].some(([key, member]) => visit(key) || visit(member)))
      return true
    return Reflect.ownKeys(current).some(key => {
      if (typeof key === 'string' && key.includes(text)) return true
      const property = Reflect.getOwnPropertyDescriptor(current, key)
      return property !== undefined && 'value' in property && visit(property.value)
    })
  }
  return visit(value)
}
