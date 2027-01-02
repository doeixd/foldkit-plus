import { Schema } from 'effect'
import { wrap } from '../../src/build.js'
import { made } from '../../src/made.js'
import * as Node from '../../src/node.js'

export const recursiveCall = (id: string) => {
  let reads = 0
  // Recorded by hand: `Operation.derived` cannot name an operation before it exists.
  const loop: Node.ForeignOp = made<Node.ForeignOp>('op', {
    _tag: 'Foreign',
    id,
    version: 1,
    returns: 'number',
    nulls: 'strict',
    claims: {},
    get definition(): Node.ForeignDefinition {
      // Without cycle detection the Effect keeps extending its chain until the worker runs out of memory.
      if (++reads > 16) throw new Error('Unbounded definition traversal')
      return {
        params: [],
        result: Schema.Int,
        where: [],
        obligations: [],
        body: Node.Call({ op: loop, args: [] }),
        ensures: [],
      }
    },
  })
  return wrap<never, number>(Node.Call({ op: loop, args: [] }))
}
