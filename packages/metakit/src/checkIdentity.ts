/**
 * What a check or a declaration is known by: the representation Effect gives
 * it, and the domain MetaKit marks it with. A leaf, so that a path, which a
 * page loads with any term, compares two checks as `checkSame.ts` does
 * without its walk of a check's rule.
 */
import { Option, type Schema, type SchemaAST } from 'effect'
import { DOMAIN_ANNOTATION_KEY } from './domain/annotation.js'
import { matches } from './platform.js'
import { sameData } from './sameData.js'
import { priorAt } from './stateCopyMarks.js'

export type Annotated = { readonly annotations?: Schema.Annotations.Annotations | undefined }

export const annotation = (of: Annotated, key: string): unknown => priorAt(of.annotations, key)

export interface Identity {
  readonly id: string
  readonly payload: unknown
  readonly schemas: ReadonlyArray<SchemaAST.AST>
}

/** What a check or a declaration is known by: its representation, never its `meta` or its `identifier`. */
export const identityOf = (of: Annotated): Option.Option<Identity> => {
  const held = annotation(of, 'representation')
  const id = priorAt(held, 'id')
  if (typeof id !== 'string') return Option.none()
  // cast: Effect writes `schemas` as a list of ASTs, and leaves it out where a check holds none
  const schemas = (priorAt(held, 'schemas') ?? []) as ReadonlyArray<SchemaAST.AST>
  return Option.some({ id, payload: priorAt(held, 'payload') ?? null, schemas })
}

/** Whether two identities are one, the Schemas each holds aside. */
export const sameNamed = (a: Identity, b: Identity): boolean =>
  a.id === b.id && sameData(a.payload, b.payload) && a.schemas.length === b.schemas.length

export const sameDomain = (a: Annotated, b: Annotated): boolean =>
  sameData(annotation(a, DOMAIN_ANNOTATION_KEY), annotation(b, DOMAIN_ANNOTATION_KEY))

const EFFECT_ID = /^effect\/schema\//

/** Whether it has the name of one of Effect's own. Anyone can write that name, so it says which question to ask next and proves nothing. */
export const namedByEffect = (of: Annotated): boolean =>
  Option.exists(identityOf(of), ({ id }) => matches(EFFECT_ID, id))
