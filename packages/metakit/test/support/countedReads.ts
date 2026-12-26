/**
 * Counting what a reader reads of a value without a getter, which a reader
 * that reads a caller's value once refuses unread: a proxy that records a
 * read of a key, by `get` or by its descriptor.
 */

/** `target` behind a proxy that adds to `reads` the path `names` gives each of its keys a reader reads. */
export const counted = <T extends object>(
  target: T,
  names: Readonly<Record<string, string>>,
  reads: Set<string>,
): T => {
  const mark = (key: PropertyKey): void => {
    if (typeof key === 'string' && Object.hasOwn(names, key)) reads.add(names[key]!)
  }
  return new Proxy(target, {
    get: (held, key, receiver) => (mark(key), Reflect.get(held, key, receiver)),
    getOwnPropertyDescriptor: (held, key) => (
      mark(key),
      Reflect.getOwnPropertyDescriptor(held, key)
    ),
  })
}
