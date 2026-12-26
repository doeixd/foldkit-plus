/**
 * The keys a struct declares, as a hold plan carries them: behind a lookup,
 * since freezing a `Set` leaves `add` working and a sealed transition
 * (`sealWrite` in `transitionRecorded.ts`) is frozen to its leaves.
 */

/** The own keys a struct declares: asked one at a time as a `Set` answers, and named in order. */
export interface DeclaredKeys {
  readonly has: (key: PropertyKey) => boolean
  /** Those with a portable form, for a printed or wire plan: a symbol has none, and `Compile` refuses a Schema that declares one. */
  readonly names: ReadonlyArray<string>
  /** The rest, which only a comparison of two plans in one program reads. */
  readonly symbols: ReadonlyArray<symbol>
}

export const declaredKeys = (keys: Iterable<PropertyKey>): DeclaredKeys => {
  const all = new Set(keys)
  return {
    has: key => all.has(key),
    names: [...all].filter((key): key is string => typeof key === 'string'),
    symbols: [...all].filter((key): key is symbol => typeof key === 'symbol'),
  }
}
