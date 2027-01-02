/**
 * A goal's read of the state after a step (`next.x`) is read by the checker
 * and the prover as a read of the state (`state.x`): the rewritten read keeps
 * how each position is read (rule 37), as a prefixed or lifted read does.
 */
import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Path } from '@doeixd/metakit'
import { rerooted } from '../src/abstract/readers.js'

describe("a goal's next read rerooted at the state", () => {
  it('keeps the forms of each position and names the state', () => {
    const S = Schema.Struct({
      o: Schema.Option(Schema.Int),
      x: Schema.Struct({}),
      n: Schema.Struct({ v: Schema.Int }),
    })
    const $ = Path.forEnv({ state: S, input: Schema.Struct({}), next: S })
    for (const read of [Path.nodeOf($.next.o), Path.nodeOf($.next.x), Path.nodeOf($.next.n.v)]) {
      expect(read.forms.terminal).toBe('declared')
      const moved = rerooted(read, 'state')
      expect(moved.segments).toEqual(['state', ...read.segments.slice(1)])
      expect(moved.forms).toEqual(read.forms)
    }
  })
})
