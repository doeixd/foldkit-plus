/** Whether a value is a plain object: one made by `{}` or `Object.create(null)`, not an array, class instance or the like. */
export const isPlainObject = (value: unknown): value is Readonly<Record<string, unknown>> => {
  if (value === null || typeof value !== 'object') return false
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}
