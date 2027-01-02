/** `version` is 1 when omitted (#713); a given one is kept and still checked. */
import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Node } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'
import * as Operation from '@doeixd/metakit/operation'

const Int = Schema.Int

describe('an operation version', () => {
  it('is 1 when omitted, for a defined and a derived operation', () => {
    const add = Operation.define({ id: 'int.add', args: [Int, Int], returns: Int })
    expect(add.descriptor.version).toBe(1)
    expect(Node.foreignName(add.descriptor)).toBe('int.add@1')
    const same = Operation.derived({
      id: 'int.same',
      definition: Fn.make({ n: Int }, ({ n }) => n).returns(Int),
      args: p => [p.n],
    })
    expect(same.descriptor.version).toBe(1)
    expect(same.implementation.key).toBe('int.same@1')
  })

  it('keeps a given version and refuses one that is not a positive integer', () => {
    expect(
      Operation.define({ id: 'int.add', version: 3, args: [Int, Int], returns: Int }).descriptor
        .version,
    ).toBe(3)
    expect(() =>
      Operation.define({ id: 'int.add', version: 0, args: [Int, Int], returns: Int }),
    ).toThrow(/the version of "int.add" is 0/)
  })
})
