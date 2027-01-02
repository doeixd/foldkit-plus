import { Schema } from 'effect'
import { expectTypeOf, test } from 'vitest'
import * as Operation from '../src/operation.js'

const show = Operation.define({ id: 'fmt.show', args: [Schema.Int], returns: Schema.String })
const flag = Operation.define({ id: 'fmt.flag', args: [Schema.Int], returns: Schema.Boolean })

test('a retraction names, by value, a unary operation from its result back to its argument', () => {
  const read = Operation.define({
    id: 'fmt.read',
    args: [Schema.String],
    returns: Schema.Int,
    claims: { retraction: { of: show } },
  })
  expectTypeOf(read.descriptor.claims.retraction.of).toEqualTypeOf(show.descriptor)
})

test('a retraction of an operation of another signature is an error on the claim', () => {
  Operation.define({
    id: 'fmt.unflag',
    args: [Schema.String],
    returns: Schema.Int,
    // @ts-expect-error `flag` gives a boolean, not this operation's argument (text)
    claims: { retraction: { of: flag } },
  })
})

test('a retraction on an operation of two arguments is an error on the claim', () => {
  Operation.define({
    id: 'fmt.both',
    args: [Schema.String, Schema.String],
    returns: Schema.Int,
    // @ts-expect-error retraction needs one argument
    claims: { retraction: { of: show } },
  })
})
