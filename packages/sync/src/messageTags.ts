import { Option, Predicate } from 'effect'

/** Reads the tag off a Foldkit Message constructor without constructing one. */
export const messageTag = (constructor: unknown): string | undefined => {
  const literal = (constructor as { fields?: { _tag?: { ast?: { literal?: unknown } } } }).fields
    ?._tag?.ast?.literal
  return typeof literal === 'string' ? literal : undefined
}

/** A Message's tag. The application's union is generic here, so its `_tag` is read, not typed. */
export const tagOf = (message: unknown): Option.Option<string> =>
  Predicate.hasProperty(message, '_tag') && typeof message._tag === 'string'
    ? Option.some(message._tag)
    : Option.none()
