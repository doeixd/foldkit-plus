/**
 * The checker compares the primitive literals of its facts (an `eq.is` fact,
 * a literal set, a `Match` arm, a written list's canonical order) by the
 * key of their reads. A Schema literal can still hold a lone surrogate
 * where the corresponding term sees U+FFFD.
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import { isDistinctSetExpr } from '../src/abstract/readers.js'
import { resolveMatchArm } from '../src/abstract/matches.js'
import * as Node from '../src/node.js'
import { readHeld, refusedForEquality, same, textIdentity } from '../src/nodeText.js'
import { refusedInvalid } from './support/refusedInvalid.js'

const primitives: ReadonlyArray<unknown> = [
  null,
  true,
  false,
  0,
  -0,
  1,
  1.5,
  -1,
  Infinity,
  -Infinity,
  Number.MAX_SAFE_INTEGER,
  '',
  'a',
  'A',
  '\uD800',
  '�',
  'a\uD800',
  'a�',
  '\uDC00\uD800',
  '1',
  'true',
  'null',
]

describe("the checker's key for a primitive literal", () => {
  it('is one key exactly where the kernel calls the two reads equal', () => {
    const compared = primitives.map(stored => ({
      key: textIdentity(stored),
      read: readHeld(stored),
    }))
    for (const a of compared) {
      expect(refusedForEquality('eq.is', a.read)).toBeUndefined()
      for (const b of compared) {
        expect(a.key === b.key, `${String(a.read)} / ${String(b.read)}`).toBe(same(a.read, b.read))
      }
    }
  })

  it('does not prove a bad write unreachable when a stored surrogate satisfies the guard', () => {
    const State = Schema.Struct({
      t: Schema.Literals(['\uD800', 'b']),
      n: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    })
    const write = Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: ({ state }) => Eq.is('\uFFFD', state.t),
      apply: ({ state }) => [Transition.set(state.n, -1)],
    })
    expect(refusedInvalid(Transition.step(write, State.make({ t: '\uD800', n: 0 }), {}))).toBe(true)
    expect(Verdict.isUnknown(Abstract.checkTransition(State, write))).toBe(true)
  })

  it('takes no literal list holding two values the kernel calls one as distinct', () => {
    const distinct = (value: ReadonlyArray<unknown>) =>
      isDistinctSetExpr(Node.Lit({ value }), () => false)
    expect(distinct([-1, 0, 1])).toBe(true)
    expect(distinct([-0, 0])).toBe(false)
    expect(distinct(['\uD800', '�'])).toBe(false)
  })

  it('takes a Match arm for a lone surrogate as the text the kernel reads', () => {
    const match = Node.Match({
      on: Node.Lit({ value: null }),
      cases: [['\uD800', Node.Lit({ value: 1 })]],
      otherwise: Option.none(),
    })
    expect(resolveMatchArm(match, '�')).toEqual(Option.some(Node.Lit({ value: 1 })))
  })
})
