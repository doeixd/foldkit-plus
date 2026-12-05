/** An operator reference's name, read by the loader and by `requiredOperators` alike; imports no Schema. */
import type { PortableOpRef } from './artifactSchema.js'
import { foreignName } from './nodeOps.js'

const refNames: {
  readonly [Tag in PortableOpRef['_tag']]: (
    ref: Extract<PortableOpRef, { readonly _tag: Tag }>,
  ) => string
} = { Core: ({ id }) => id, Foreign: foreignName }

/** A core operator's id, a foreign one's `id@version`. */
// cast: `refNames` holds one reader per tag, each taking its own variant.
export const refName = (ref: PortableOpRef): string =>
  (refNames[ref._tag] as (ref: PortableOpRef) => string)(ref)
