/** `Data.output` is typed by the mutation it is asked of, with no annotation at the call. */
import { Option, Schema } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import { Surface } from 'foldkit-surface'
import { expectTypeOf } from 'vitest'
import { Entity, Mutation, Remote } from '../src/index.js'

const Page = Entity.make('Page', Schema.Struct({ id: Schema.String }))
const Save = Mutation.make('Save', {
  Input: { page: Schema.String },
  Output: { version: Schema.String, at: Schema.DateFromString },
})
const App = Surface.application({
  Model: Schema.Struct({ remote: Remote.Model, version: Schema.String }),
  Message: defineMessageUnion({ ...Remote.messages }),
})
const Data = Remote.make({ model: App.model.remote, entities: [Page], mutations: [Save] })
declare const model: typeof App.Model.Type

const { requestId } = Data.mutate(model, Save, { page: 'a' })
const output = Data.output(model, requestId, Save)
expectTypeOf(output).toEqualTypeOf<Option.Option<{ readonly version: string; readonly at: Date }>>()
// Into a Model field, and by its key.
expectTypeOf({
  ...model,
  version: Option.match(output, { onNone: () => model.version, onSome: ({ version }) => version }),
}).toExtend<typeof model>()
// @ts-expect-error a key the Output does not have
Option.map(output, ({ revision }) => revision)
