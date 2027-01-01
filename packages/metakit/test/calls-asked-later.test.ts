/**
 * What an operation is given is refused, where its argument would hold another value than the term
 * says, by what makes or stores a value (`ops/passedOn.ts`). A page of the operation entry alone holds
 * none of that, so the call is built there unasked, and whatever takes the term to run it asks: each
 * is loaded here after the call, in modules of its own.
 */
import { Schema } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const Some = Schema.Struct({ x: Schema.Option(Schema.NullOr(Schema.Int)) })
const Row = Schema.Struct({ id: Schema.String, n: Schema.Int })
const says = 'test/takes@1: the value given is stored by another Schema'

/** A call whose argument is the answer of another, which gives a some of null its place cannot tell. */
const callOf = async (): Promise<any> => {
  const Operation: any = await import('../src/operationDefine.js')
  const gives = Operation.define({
    id: 'test/gives',
    version: 1,
    args: [Schema.Int],
    returns: Some,
  })
  const takes = Operation.define({
    id: 'test/takes',
    version: 1,
    args: [Schema.Unknown],
    returns: Schema.Boolean,
  })
  return () => takes(gives(1))
}

/** Each builder of what runs a term, given the call. */
const takers: Readonly<Record<string, (call: unknown) => Promise<unknown>>> = {
  'the guard of a step': async call => {
    const Transition: any = await import('../src/transitionMake.js')
    return Transition.make({ state: Row, input: Row, when: () => call, apply: () => [] })
  },
  'the value of a write': async call => {
    const Transition: any = await import('../src/transitionMake.js')
    const State = Schema.Struct({ b: Schema.Boolean })
    return Transition.make({
      state: State,
      input: Row,
      apply: ({ state }: any) => [Transition.set(state.b, call)],
    })
  },
  'the body of a function': async call => {
    const Fn: any = await import('../src/fn.js')
    return Fn.make({ n: Schema.Int }, () => call)
  },
  'the predicate of a kept filter': async call => {
    const Kept: any = await import('../src/keptMake.js')
    return Kept.filter(Row, () => call)
  },
  'the guard of a migration': async call => {
    const Migration: any = await import('../src/migrationMake.js')
    return Migration.make({
      from: Row,
      to: Row,
      when: () => call,
      transform: ({ from }: any) => from,
    })
  },
}

beforeEach(() => {
  vi.resetModules()
})

describe('an operation whose argument would lose what the term says', () => {
  it('is built where nothing makes or stores a value', async () => {
    const term = (await callOf())()
    const Path = await import('../src/path.js')
    expect(Path.nodeOf(term)._tag).toBe('Call')
  })
  it('is refused at the call once a record was made', async () => {
    const Rec: any = await import('../src/ops/rec.js')
    Rec.make(Row, { id: 'a', n: 1 })
    expect(await callOf()).toThrow(says)
  })
  it('is refused whichever was loaded first, before anything stores what it answers', async () => {
    const call = await callOf()
    const early = call()
    const Rec: any = await import('../src/ops/rec.js')
    Rec.make(Row, { id: 'a', n: 1 })
    // The call let pass above is a term and no value: nothing was run and nothing stored in between.
    // Whatever would store its answer takes the term first, and refuses it as the call is refused now.
    expect(call).toThrow(says)
    for (const takes of Object.values(takers)) await expect(takes(early)).rejects.toThrow(says)
  })
  it.each(Object.entries(takers))('is refused by what takes it: %s', async (_, takes) => {
    const call = (await callOf())()
    await expect(takes(call)).rejects.toThrow(says)
  })
})
