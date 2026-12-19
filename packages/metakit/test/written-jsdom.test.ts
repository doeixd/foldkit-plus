// @vitest-environment jsdom
/**
 * Row 241: MetaKit loads under jsdom, whose globals are not the platform's
 * (its `URL` may give no accessor `href`): a copier the host lacks is lost
 * alone, never a throw at load, and a value only it would copy is refused
 * at its place, the cause named.
 */
import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Transition } from '@doeixd/metakit'

it('steps a state holding a Date and a URL', () => {
  const State = Schema.Struct({ at: Schema.Date, link: Schema.URL, n: Schema.Int })
  const SetN = Transition.make({
    state: State,
    input: Schema.Struct({ n: Schema.Int }),
    apply: ({ state, input }) => [Transition.set(state.n, input.n)],
  })
  const stepped = Transition.step(
    SetN,
    { at: new Date(5), link: new URL('https://a.example/'), n: 0 },
    { n: 1 },
  )
  const hasHref = typeof Object.getOwnPropertyDescriptor(URL.prototype, 'href')?.get === 'function'
  if (hasHref) {
    expect(Result.isSuccess(stepped) && stepped.success.state.at.getTime()).toBe(5)
  } else {
    expect(Result.isFailure(stepped) && stepped.failure.reason).toContain('href')
  }
})
