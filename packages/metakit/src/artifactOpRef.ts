/** An operator reference's name, read by the loader and by `requiredOperators` alike; imports no Schema. */
import type { PortableOpRef } from './artifactSchema.js'
import { entryOf, type DefinitionPlace } from './malformed.js'
import { foreignName } from './foreignNames.js'

const refNames: {
  readonly [Tag in PortableOpRef['_tag']]: (
    ref: Extract<PortableOpRef, { readonly _tag: Tag }>,
  ) => string
} = { Core: ({ id }) => id, Foreign: foreignName }

/** A core operator's id, a foreign one's `id@version`; throws `MalformedDefinition` for a reference, held at `at`, that is neither. */
// cast: `refNames` holds one reader per tag, each taking its own variant.
export const refName = (ref: PortableOpRef, at: DefinitionPlace): string =>
  (
    entryOf(refNames, ref._tag, 'operator reference', [...at, '_tag']) as (
      ref: PortableOpRef,
    ) => string
  )(ref)
