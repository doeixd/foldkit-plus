/** The members of `Derived`: members an interpreter computes rather than stores. */
import { Option, Schema } from 'effect'
import type { OneRelation } from './expr/operand.js'
import {
  Derivation,
  type AnyEntity,
  type DerivedSpec,
  type EntityRelation,
  type Forbids,
  type Predict,
} from './index.js'

/** A count: never negative, never a fraction. */
const CountSchema = /* @__PURE__ */ Schema.Number.check(
  /* @__PURE__ */ Schema.isInt(),
  /* @__PURE__ */ Schema.isGreaterThanOrEqualTo(0),
)

/** The id of the row an exists found, as every Remote id is held: text, or none. */
const WitnessSchema = /* @__PURE__ */ Schema.OptionFromNullOr(Schema.String)

type OwnerName<R> = R extends EntityRelation<infer Name, any, any, any, any> ? Name : never

/**
 * A member only an interpreter can compute, of type `schema`: it supplies the
 * value. `predict` says how a client foresees it for a row it writes (Guard's
 * `may`); without it the row reads as missing the member until the answer.
 * `forbids` says which write to the row its value refuses (Guard's `may`
 * again), so a client holding it refuses that write where it is made.
 */
export const make = <S extends Schema.Constraint>(
  schema: S,
  options: {
    readonly predict?: Predict | undefined
    readonly forbids?: Forbids | undefined
  } = {},
): DerivedSpec<S, Extract<Derivation, { readonly _tag: 'Supplied' }>> => ({
  schema,
  derives: Derivation.Supplied({
    predict: Option.fromUndefinedOr(options.predict),
    forbids: Option.fromUndefinedOr(options.forbids),
  }),
})

/**
 * How many rows point at this one through `relation`, a `one` relation of
 * the counted Entity: `likeCount: Derived.count(Like.relations.post)` on
 * Post. Added after `Entity.relate`, which makes the relation. A server
 * compiles it from the relation's storage, and a client predicts it from
 * the rows a pending write inserts, deletes or points elsewhere.
 */
export const count = <R extends EntityRelation<string, string, AnyEntity, 'one', boolean>>(
  relation: R,
): DerivedSpec<typeof CountSchema, { readonly _tag: 'Count'; readonly relation: R }> => ({
  schema: CountSchema,
  derives: Derivation.Count({ relation }) as { readonly _tag: 'Count'; readonly relation: R },
})

/**
 * Whether a row points at this one through `relation` and at whoever reads
 * it through `viewer`, another `one` relation of the same pointing Entity:
 * `liked: Derived.exists(Like.relations.post, { viewer: Like.relations.user })`
 * on Post. Its value is that row's id as the store holds it, or none, so the
 * reader can take it back (`Write.delete` by that id). It depends on who
 * reads it: a server answers it for the principal it reads as, and a client
 * predicts it for the viewer it is told of.
 */
export const exists = <
  R extends OneRelation,
  V extends EntityRelation<OwnerName<R>, string, AnyEntity, 'one', boolean>,
>(
  relation: R,
  options: { readonly viewer: V },
): DerivedSpec<
  typeof WitnessSchema,
  { readonly _tag: 'Exists'; readonly relation: R; readonly viewer: V }
> => ({
  schema: WitnessSchema,
  derives: Derivation.Exists({ relation, viewer: options.viewer }) as {
    readonly _tag: 'Exists'
    readonly relation: R
    readonly viewer: V
  },
})
