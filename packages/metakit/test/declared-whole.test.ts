/**
 * A value of a kind a Schema declares and a term has no parts for (a
 * `Redacted`, bytes, a URL, a Map) is given as it is held, at every depth, and
 * a step stores it as it stood. A secret is in no text on the way: not of the
 * value, nor of a refusal.
 */
import { Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { inspect } from 'node:util'
import { Eq, Expr, Path, Transition } from '@doeixd/metakit'

class Own {
  constructor(readonly n: number) {}
}
const secret = 'hunter2'
const kinds = [
  ['a Redacted', Schema.Redacted(Schema.String), Redacted.make(secret), true],
  [
    'a Redacted with a label',
    Schema.Redacted(Schema.String),
    Redacted.make(secret, { label: 'pw' }),
    true,
  ],
  ['bytes', Schema.Uint8Array, new Uint8Array([1, 2]), true],
  ['a URL', Schema.URL, new URL('http://a/b'), true],
  ['a Map', Schema.ReadonlyMap(Schema.String, Schema.Int), new Map([['a', 1]]), true],
  ['a File', Schema.File, new File(['a'], 'a'), false],
  ['an instance', Schema.instanceOf(Own), new Own(1), false],
  ['a Redacted no Schema declares', Schema.Unknown, Redacted.make(secret), true],
  [
    'a Redacted beside text',
    Schema.Union([Schema.String, Schema.Redacted(Schema.String)]),
    Redacted.make(secret),
    true,
  ],
] as const satisfies ReadonlyArray<readonly [string, Schema.Top, unknown, boolean]>

describe.each(kinds)('%s', (_, kind, value, stored) => {
  const State = Schema.Struct({
    a: kind,
    b: kind,
    in: Schema.Struct({ t: kind, n: Schema.Int }),
    some: Schema.Option(kind),
    list: Schema.Array(kind),
  })
  const at = Path.from(State)
  const state = {
    a: value,
    b: value,
    in: { t: value, n: 1 },
    some: Option.some(value),
    list: [value],
  }
  const of = (term: Expr.Expr<typeof State.Type, unknown>) =>
    Result.getOrThrow(Expr.evalResult(term, state as typeof State.Type))

  it('is given as it is held, at every depth', () => {
    expect(of(at.a)).toBe(value)
    expect(of(at.some)).toBe(value)
    expect(of(at.in)).toEqual({ t: value, n: 1 })
    expect((of(at.in) as { t: unknown }).t).toBe(value)
    expect((of(at.list) as ReadonlyArray<unknown>)[0]).toBe(value)
  })

  it.runIf(stored)('is stored by a step that carries it', () => {
    const step = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state: s }) => [Transition.set(s.in.n, 2)],
    })
    const ran = Transition.run(step, state as typeof State.Type, {}, {})
    expect(Result.getOrThrow(ran).in).toEqual({ t: value, n: 2 })
  })

  it('has no secret in a text of a term over it, or of what refuses it', () => {
    const wrong = Expr.evalResult(Eq.is(at.in, at.a as never), state as typeof State.Type)
    const texts = [wrong, Expr.evalResult(at.in, state as typeof State.Type)]
      .flatMap(each => [inspect(each, { depth: 12 }), JSON.stringify(each)])
      .concat(Expr.show(at.in))
    for (const text of texts) expect(text).not.toContain(secret)
  })
})
