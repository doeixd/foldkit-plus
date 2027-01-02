/**
 * The Schemas a definition keeps: one of a transition's own, and the one an
 * operation was given, its AST held in place. Asked when a definition is made
 * and never in a step, so it is apart from `schemaFreeze.ts`, which a step's
 * page holds.
 */
import { Schema, type SchemaAST } from 'effect'
import { found } from './effectValue.js'
import type { SliceAt } from './node.js'
import type { FactSource } from './ops/factSource.js'
import { define, facts, freeze } from './platform.js'
import { frozen } from './schemaFreeze.js'

const owned = /*#__PURE__*/ facts<SchemaAST.AST, Schema.Top>() // state: the Schema a transition holds of an AST, one for each; dies with the AST

// Only named Schema slices with no further hypotheses can justify reuse
// after a step. A narrowed view has the same receipt but a different domain.
export const schemaRoots = /* @__PURE__ */ facts<
  FactSource<never>,
  ReadonlyArray<readonly [SliceAt, Schema.Top]>
>() // state: eligibility for replay lives only as long as the original source

/**
 * The Schema a transition holds of `schema`: one of its own over the AST read
 * here, once, both frozen, since every transition of that AST holds it. A
 * program may put another AST on the Schema it wrote; what the transition
 * was built with, and every reader of it reads, stays the same. It has the
 * types of `schema` and none of its fields or statics.
 */
export const ownSchema = <T, E, RD, RE>(
  schema: Schema.Codec<T, E, RD, RE>,
): Schema.Codec<T, E, RD, RE> => {
  const { ast } = frozen({ ast: schema.ast })
  const known = owned.get(ast)
  // cast: a Schema of the same AST has the types of the one given
  if (known !== undefined) return known as Schema.Codec<T, E, RD, RE>
  const own = Schema.make<Schema.Codec<T, E, RD, RE>>(ast)
  // Effect writes each of these on the Schema the first time it is read, which a frozen one cannot take.
  void [own.make, own.makeEffect, own.makeOption]
  // A Schema is a function, whose own `prototype` every transition of the AST would share. cast: Effect's types name none.
  freeze((own as unknown as { readonly prototype: object }).prototype)
  owned.set(ast, freeze(own))
  return own
}

/**
 * `schema` itself, its AST frozen and kept: a transition that calls the operation is as fixed as its own
 * Schemas are. The Schema stays the program's, with its fields and statics, and only its `ast` is held in place.
 * A class reads its own through a getter it inherits, which a class made of it must still inherit.
 */
export const settled = <S extends Schema.Top>(schema: S): S => {
  frozen(schema)
  const at = found(schema, 'ast')
  if (at !== undefined)
    define(schema, 'ast', {
      ...at,
      configurable: false,
      ...('value' in at ? { writable: false } : {}),
    })
  return schema
}
