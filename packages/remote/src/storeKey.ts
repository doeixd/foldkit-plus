/**
 * How a row is named in the store and on the wire: `Entity:id`, with the
 * entity name escaped. Every module that builds, scans or splits such a key
 * goes through here, so none of them reads a raw `${name}:`.
 */
export type EntityKey = string

/** Separates a relation field from its page window in the store. */
export const RELATION_ALIAS = '@'

export interface RefParts {
  readonly entity: string
  readonly id: string
}

/**
 * The separator keeps an untrusted id from colliding with a prototype key. An
 * entity name is escaped first, so its own `:` cannot be read as that
 * separator and two entities cannot share a key (#454); a name without one
 * leaves the key as it was. Every key of the entity starts with this prefix.
 */
export const entityKeyPrefix = (entity: string): string =>
  entity.includes('%') || entity.includes(':')
    ? `${entity.replaceAll('%', '%25').replaceAll(':', '%3A')}:`
    : `${entity}:`

/** The store key and wire ref for one row. Only the entity is escaped. */
export const entityKey = (entity: string, id: string): EntityKey => entityKeyPrefix(entity) + id

/** Split at the first colon, undoing escapes in reverse order so a literal %3A survives. */
export const refParts = (encoded: EntityKey): RefParts => {
  const separator = encoded.indexOf(':')
  if (separator === -1) return { entity: encoded, id: '' }
  const name = encoded.slice(0, separator)
  return {
    entity: name.includes('%') ? name.replaceAll('%3A', ':').replaceAll('%25', '%') : name,
    id: encoded.slice(separator + 1),
  }
}
