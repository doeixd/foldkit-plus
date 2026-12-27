/**
 * What a write stores at a place of two alternatives does not depend on which
 * one stood there: a field both name, holding the same value, is still stored
 * as the alternative written declares it. The step and the compiled step agree.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { readTextOf } from '../src/readText.js'

const { Array: List, Int, Literal, NullOr, Struct, Union } = Schema

/** Each way a field may be held, with what stands there for a number and for nothing. */
const forms = {
  nullable: { schema: NullOr(Int), five: 5, none: null },
  option: { schema: Schema.Option(Int), five: Option.some(5), none: Option.none() },
  'null or option': {
    schema: Schema.OptionFromNullOr(Int),
    five: Option.some(5),
    none: Option.none(),
  },
  number: { schema: Int, five: 5, none: 0 },
} as const
const names = Object.keys(forms) as ReadonlyArray<keyof typeof forms>
const pairs = names.flatMap(from => names.map(to => [from, to] as const))

const written = (
  place: Schema.Top,
  stood: unknown,
  value: unknown,
): { readonly step: unknown; readonly page: unknown } => {
  const step: Transition.Transition<any, any, any, any> = Transition.make({
    state: Struct({ to: place }) as any,
    input: Struct({}),
    apply: ({ state }: any) => [Transition.set(state.to, value as never)],
  })
  const page = Compile.transition(step)({ to: stood } as never, {}, {})
  return {
    step: Result.match(Transition.step(step, { to: stood }, {}, {}), {
      onFailure: ({ why }) => why._tag,
      onSuccess: ({ state }) => state.to,
    }),
    page: page.ok ? (page.state as { readonly to: unknown }).to : page.why._tag,
  }
}

describe.each(pairs)('%s written over, %s written', (from, to) => {
  const other = forms[from]
  const own = forms[to]
  const places = {
    'told apart by a field': Union([
      Struct({ a: Int, v: other.schema }),
      Struct({ b: Int, v: own.schema }),
    ]),
    'told apart by a tag': Union([
      Struct({ _tag: Literal('A'), a: Int, v: other.schema }),
      Struct({ _tag: Literal('B'), b: Int, v: own.schema }),
    ]),
  }
  it.each(Object.entries(places))('%s', (told, place) => {
    const tagged = told === 'told apart by a tag'
    const a = tagged ? { _tag: 'A' } : {}
    const b = tagged ? { _tag: 'B' } : {}
    for (const [literal, held] of [
      [5, own.five],
      [to === 'number' ? 0 : null, own.none],
    ])
      for (const stood of [other.five, other.none]) {
        const { step, page } = written(place, { ...a, a: 1, v: stood }, { ...b, b: 1, v: literal })
        expect(step).toStrictEqual({ ...b, b: 1, v: held })
        expect(page).toStrictEqual(step)
      }
  })
})

describe('the text of how a place is read', () => {
  const X = Struct({ n: NullOr(Int) })
  it('is not one for a part named again and a part that holds itself', () => {
    interface Chain {
      readonly r: Chain | null
    }
    const Chain: Schema.Codec<Chain> = Struct({
      r: NullOr(Schema.suspend((): Schema.Codec<Chain> => Chain)),
    })
    const again = Struct({ a: X, b: Struct({ r: NullOr(X) }) })
    expect(readTextOf(Struct({ b: Chain, a: X }).ast)).not.toBe(readTextOf(again.ast))
  })
  it('is not one for a text and the two texts it spells', () => {
    const beside = (t: Schema.Top) => Union([Struct({ w: X }), Struct({ t, v: List(Int) })])
    expect(readTextOf(beside(Literal('a|string:b')).ast)).not.toBe(
      readTextOf(beside(Schema.Literals(['a', 'b'])).ast),
    )
  })
  it('is one for the same fields in another order', () => {
    expect(readTextOf(Struct({ b: List(X), a: X }).ast)).toBe(
      readTextOf(Struct({ a: X, b: List(X) }).ast),
    )
  })
})
