/**
 * What a definition from outside says that MetaKit writes in none, refused with
 * its place. A tag is looked up among a table's own keys: asked of the table
 * itself, `constructor` finds `Object`, which answers anything, and a tag nobody
 * knows is dropped unseen.
 */
import { Data, Result } from 'effect'
import { hasOwn } from './platform.js'

/** A place in a definition: `['bundle', 'nodes', 3, '_tag']`. */
export type DefinitionPlace = ReadonlyArray<string | number>

/** The definition holds at `at` what MetaKit writes in no definition; `detail` says what. */
export class MalformedDefinition extends Data.TaggedError('MalformedDefinition')<{
  readonly at: DefinitionPlace
  readonly detail: string
}> {
  override get message(): string {
    return `the definition is not one MetaKit writes: at ${this.at.join('.')}, ${this.detail}`
  }
}

/** The refusal of `tag` at `at`, where the definition says which `of` it is. */
export const unknownTag = (tag: unknown, of: string, at: DefinitionPlace): MalformedDefinition =>
  new MalformedDefinition({
    at,
    detail: `${typeof tag === 'string' ? JSON.stringify(tag) : `a value of type ${typeof tag}`} is no ${of} this version knows`,
  })

/** The entry of `table` that `tag` names, throwing `MalformedDefinition` where it is no key of the table's own. */
export const entryOf = <Table extends object>(
  table: Table,
  tag: unknown,
  of: string,
  at: DefinitionPlace,
): Table[keyof Table] => {
  // A tag that is no string is refused unread: as a key it would run the caller's `toString`.
  if (typeof tag !== 'string' || !hasOwn(table, tag)) throw unknownTag(tag, of, at)
  return table[tag as keyof Table]
}

/** What `read` gives, with a `MalformedDefinition` thrown inside it as its failure. */
export const refusingMalformed = <A, E>(
  read: () => Result.Result<A, E>,
): Result.Result<A, E | MalformedDefinition> => {
  try {
    return read()
  } catch (error) {
    if (error instanceof MalformedDefinition) return Result.fail(error)
    throw error
  }
}
