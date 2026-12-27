/** A cascade is declared on a `one` relation, with the one action there is (#343). */
import { Schema } from 'effect'
import { expectTypeOf } from 'vitest'
import { Entity, Relation, type RelationSpec } from '../src/index.js'

const UserFields = Entity.define('User', Schema.Struct({ id: Schema.String }))

expectTypeOf(Relation.one(UserFields, { onDelete: 'cascade' })).toEqualTypeOf<
  RelationSpec<typeof UserFields, 'one', false>
>()
expectTypeOf(Relation.one(UserFields, { optional: true, onDelete: 'cascade' })).toEqualTypeOf<
  RelationSpec<typeof UserFields, 'one', true>
>()

expectTypeOf(
  Relation.one(UserFields, { onDelete: 'cascade', authorizedBy: 'parent' }),
).toEqualTypeOf<RelationSpec<typeof UserFields, 'one', false>>()

expectTypeOf(
  Relation.one(UserFields, { optional: true, onDelete: 'setNull', authorizedBy: 'parent' }),
).toEqualTypeOf<RelationSpec<typeof UserFields, 'one', true>>()

// @ts-expect-error a restricted delete changes no row, so there is nobody to let it
Relation.one(UserFields, { onDelete: 'restrict', authorizedBy: 'parent' })

// @ts-expect-error authorizedBy says who lets a delete change the row: this one changes none
Relation.one(UserFields, { authorizedBy: 'parent' })

// @ts-expect-error the parent or the child, no one else
Relation.one(UserFields, { onDelete: 'cascade', authorizedBy: 'anyone' })

// @ts-expect-error a link that is cleared is optional
Relation.one(UserFields, { onDelete: 'setNull' })

// @ts-expect-error a many is a view of the links from the other side, and declares nothing
Relation.many(UserFields, { onDelete: 'cascade' })
