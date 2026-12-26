/**
 * The checker compares the primitive literals of its facts (an `eq.is` fact,
 * a literal set, a `Match` arm, a written list's canonical order) by the
 * kernel's key, `textIdentity`, since a fact is a key in a map: two
 * primitives the kernel's `same` calls one value have one key, and two it
 * tells apart have two, so the checker keeps the kernel's equality.
 */
import { Option } from 'effect'
import { describe, expect, it } from 'vitest'
import { isDistinctSetExpr } from '../src/abstract/readers.js'
import { resolveMatchArm } from '../src/abstract/matches.js'
import * as Node from '../src/node.js'
import { refusedForEquality, same, textIdentity } from '../src/nodeText.js'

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
  it('is one key exactly where the kernel calls two values one', () => {
    const compared = primitives.filter(value => refusedForEquality('eq.is', value) === undefined)
    expect(compared).toHaveLength(primitives.length)
    for (const a of compared) {
      for (const b of compared) {
        expect(textIdentity(a) === textIdentity(b), `${String(a)} / ${String(b)}`).toBe(same(a, b))
      }
    }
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
