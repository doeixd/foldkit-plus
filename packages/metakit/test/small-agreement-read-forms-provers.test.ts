/** The provers' part of the read-forms sweep (`support/readFormsSweep.ts`). */
import { Schema } from 'effect'
import { expect, it } from 'vitest'
import { shapeOf } from '../src/prove/shape.js'
import { sweepReadForms } from './support/readFormsSweep.js'

sweepReadForms('provers')

// A solver timeout can hide the loss of a possible witness from the sweep.
it.each([
  { field: Schema.Option(Schema.Int), form: 'none' },
  { field: Schema.NullOr(Schema.Int), form: 'null' },
  { field: Schema.UndefinedOr(Schema.Int), form: 'undefined' },
  { field: Schema.optionalKey(Schema.Int), form: 'omit' },
])('reserves a $form witness only for the field that admits absence', ({ field, form }) => {
  const row = Schema.Struct({ required: Schema.Int, a: field })
  const shape = shapeOf([[[], row]])
  expect([...shape.absences.values()]).toEqual([{ segments: ['a'], as: form, always: false }])
})
