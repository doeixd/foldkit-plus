/**
 * What `Guards.declare` knows of a set that only `GuardPolicy.implement`
 * reads: the principal's schema, the viewer Entity and which guards are the
 * principal's. Kept beside the set rather than on it, so the set's members
 * stay its guards and the names it reserves.
 */
import type { Option, Schema } from 'effect'
import type { AnyEntity } from 'foldkit-entity'

export interface Declaration {
  readonly principal: Schema.Struct<Schema.Struct.Fields>
  readonly viewer: Option.Option<AnyEntity>
  /** The names of the set's principal guards: what `implement` must supply, and nothing else. */
  readonly principalGuards: ReadonlyArray<string>
}

const declarations = new WeakMap<object, Declaration>()

/** Records `set` as declared with `declaration`. */
export const record = <S extends object>(set: S, declaration: Declaration): S => {
  declarations.set(set, declaration)
  return set
}

/** The declaration of `set`; throws for an object `Guards.declare` did not return. */
export const declarationOf = (set: { readonly name: string }): Declaration => {
  const declaration = declarations.get(set)
  if (declaration === undefined)
    throw new Error(
      `[foldkit-guard] ${set.name}: implement takes the set Guards.declare returned, not a copy of it`,
    )
  return declaration
}
