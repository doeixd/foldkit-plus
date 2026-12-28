import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Compile from '../src/compile.js'
import * as Machine from '../src/machine.js'
import * as Transition from '../src/transition.js'
import { decodeWire, rebuildHeld } from '../src/transitionObserveSchema.js'

const testTag = 'security-dispatch-observed'

describe('Medium 1.1: dispatched refuses missing, null, boolean, symbol, and object _tag', () => {
  const State = Schema.Struct({ x: Schema.Int })
  const Input = Schema.Struct({ n: Schema.Int })
  const step = () =>
    Transition.make({
      state: State,
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.x, input.n)],
    })

  const machine = Machine.make({
    state: State,
    transitions: {
      undefined: step(),
      null: step(),
      '1': step(),
      true: step(),
      ok: step(),
    },
  })
  const compiled = Compile.machine(machine)

  it('refuses missing, undefined, null, and boolean _tag values instead of coercing them', () => {
    const start = { x: 0 }
    const badMessages: ReadonlyArray<unknown> = [
      { input: { n: 1 } },
      { _tag: undefined, input: { n: 1 } },
      { _tag: null, input: { n: 1 } },
      { _tag: true, input: { n: 1 } },
      { _tag: false, input: { n: 1 } },
      { _tag: {}, input: { n: 1 } },
      { _tag: Symbol('ok'), input: { n: 1 } },
    ]
    for (const message of badMessages) {
      const direct = Machine.dispatch(machine, start, message as never)
      expect(Result.isFailure(direct), `${testTag}: dispatch ${String(message)}`).toBe(true)
      if (Result.isFailure(direct)) {
        expect(direct.failure.why).toEqual(Transition.Why.UnknownMessage({ tag: '' }))
      }

      const client = Machine.dispatchClient(machine, start, message as never)
      expect(Result.isFailure(client), `${testTag}: dispatchClient ${String(message)}`).toBe(true)
      if (Result.isFailure(client)) {
        expect(client.failure.why).toEqual(Transition.Why.UnknownMessage({ tag: '' }))
      }

      const lowered = compiled(start, message as never)
      expect(lowered).toEqual({ ok: false, why: { _tag: 'UnknownMessage', tag: '' } })
    }
  })

  it('still dispatches legitimate string tags including "1" and "undefined"', () => {
    const start = { x: 0 }
    for (const tag of ['ok', '1', 'undefined', 'null', 'true'] as const) {
      const msg = { _tag: tag, input: { n: 7 } }
      const direct = Machine.dispatch(machine, start, msg)
      expect(Result.isSuccess(direct)).toBe(true)
      if (Result.isSuccess(direct)) expect(direct.success.state).toEqual({ x: 7 })

      const client = Machine.dispatchClient(machine, start, msg)
      expect(Result.isSuccess(client)).toBe(true)
      if (Result.isSuccess(client)) expect(client.success.state).toEqual({ x: 7 })

      const lowered = compiled(start, msg)
      expect(lowered.ok).toBe(true)
      if (lowered.ok) expect(lowered.state).toEqual({ x: 7 })
    }
  })
})

describe('Medium 1.2: applyObserved schema validation, no blind Option revival, and traversal guards', () => {
  const StringState = Schema.Struct({ msg: Schema.String })
  const PositiveState = Schema.Struct({ n: Schema.Int.check(Schema.isGreaterThan(0)) })

  it('validates the resulting state against options.schema and rejects mismatched types and sentinels', () => {
    const wNan = JSON.parse(
      '{"kind":"path","path":["msg"],"value":{"_id":"metakit/NonFinite","value":"NaN"}}',
    ) as Machine.ObservedWrite
    const wUndef = JSON.parse(
      '{"kind":"path","path":["msg"],"value":{"_id":"metakit/Undefined"}}',
    ) as Machine.ObservedWrite
    const wWrongType: Machine.ObservedWrite = { kind: 'path', path: ['msg'], value: 42 }
    const wOpt = JSON.parse(
      '{"kind":"path","path":["msg"],"value":{"_id":"Option","_tag":"None"}}',
    ) as Machine.ObservedWrite

    expect(() => Machine.applyObserved({ msg: 'hello' }, [wNan], { schema: StringState })).toThrow(
      /state fails schema/,
    )
    expect(() =>
      Machine.applyObserved({ msg: 'hello' }, [wUndef], { schema: StringState }),
    ).toThrow(/state fails schema/)
    expect(() =>
      Machine.applyObserved({ msg: 'hello' }, [wWrongType], { schema: StringState }),
    ).toThrow(/state fails schema/)
    expect(() => Machine.applyObserved({ msg: 'hello' }, [wOpt], { schema: StringState })).toThrow(
      /state fails schema/,
    )
    expect(() =>
      Machine.applyObserved({ n: 1 }, [{ kind: 'path', path: ['n'], value: 0 }], {
        schema: PositiveState,
      }),
    ).toThrow(/state fails schema/)

    expect(
      Machine.applyObserved({ msg: 'hello' }, [{ kind: 'path', path: ['msg'], value: 'world' }], {
        schema: StringState,
      }),
    ).toEqual({ msg: 'world' })
  })

  it('does not blindly revive untrusted { _id: "Option" } objects without schema or prior Option guidance', () => {
    const wNone = JSON.parse(
      '{"kind":"path","path":["msg"],"value":{"_id":"Option","_tag":"None"}}',
    ) as Machine.ObservedWrite
    const wSome = JSON.parse(
      '{"kind":"path","path":["msg"],"value":{"_id":"Option","_tag":"Some","value":"x"}}',
    ) as Machine.ObservedWrite

    const resNone = Machine.applyObserved({ msg: 'hello' as unknown }, [wNone])
    expect(Option.isOption(resNone.msg)).toBe(false)
    expect(resNone.msg).toEqual({ _id: 'Option', _tag: 'None' })

    const resSome = Machine.applyObserved({ msg: 'hello' as unknown }, [wSome])
    expect(Option.isOption(resSome.msg)).toBe(false)
    expect(resSome.msg).toEqual({ _id: 'Option', _tag: 'Some', value: 'x' })

    const wNested = JSON.parse(
      '{"kind":"path","path":["box"],"value":{"a":1,"extra":{"_id":"Option","_tag":"None"}}}',
    ) as Machine.ObservedWrite
    const resNested = Machine.applyObserved({ box: { a: 0 } as Record<string, unknown> }, [wNested])
    expect(Option.isOption(resNested.box.extra)).toBe(false)
    expect(resNested.box.extra).toEqual({ _id: 'Option', _tag: 'None' })

    // When prior IS an Option or schema declares Option, revival still works.
    const OptState = Schema.Struct({ opt: Schema.Option(Schema.String) })
    const withPrior = Machine.applyObserved({ opt: Option.some('a') }, [
      { kind: 'path', path: ['opt'], value: { _id: 'Option', _tag: 'None' } },
    ])
    expect(Option.isOption(withPrior.opt) && Option.isNone(withPrior.opt)).toBe(true)

    const withSchema = Machine.applyObserved(
      { opt: Option.none() as Option.Option<string> },
      [{ kind: 'path', path: ['opt'], value: { _id: 'Option', _tag: 'Some', value: 'b' } }],
      { schema: OptState },
    )
    expect(Option.isOption(withSchema.opt) && Option.isSome(withSchema.opt)).toBe(true)
    if (Option.isSome(withSchema.opt)) expect(withSchema.opt.value).toBe('b')
  })

  it('guards against cyclic and overly deep in-memory objects while allowing shared DAGs', () => {
    const cyc: Record<string, unknown> = { a: 1 }
    cyc.self = cyc
    const cycWrite: Machine.ObservedWrite = { kind: 'path', path: ['box'], value: cyc }
    expect(() => Machine.applyObserved({ box: {} as unknown }, [cycWrite])).toThrow(/cyclic/)
    expect(() =>
      Machine.applyObserved({ box: {} as unknown }, [cycWrite], { plan: undefined }),
    ).toThrow(/cyclic/)

    let deep: Record<string, unknown> = { leaf: 1 }
    for (let i = 0; i < 140; i++) deep = { next: deep }
    const deepWrite: Machine.ObservedWrite = { kind: 'path', path: ['box'], value: deep }
    expect(() => Machine.applyObserved({ box: {} as unknown }, [deepWrite])).toThrow(
      /maximum traversal depth/,
    )
    expect(() =>
      Machine.applyObserved({ box: {} as unknown }, [deepWrite], { plan: undefined }),
    ).toThrow(/maximum traversal depth/)

    // rebuildHeld also guards cycles and excessive depth directly.
    const priorCyc: Record<string, unknown> = { a: 1 }
    priorCyc.self = priorCyc
    expect(() => rebuildHeld(priorCyc, cyc)).toThrow(/cyclic/)
    expect(() => rebuildHeld(deep, deep)).toThrow(/maximum traversal depth/)

    // Non-cyclic shared references (DAG) succeed cleanly.
    const shared = { x: 1 }
    const dag = { left: shared, right: shared }
    expect(decodeWire(dag)).toEqual(dag)
    const dagWrite: Machine.ObservedWrite = { kind: 'path', path: ['box'], value: dag }
    expect(Machine.applyObserved({ box: {} as unknown }, [dagWrite])).toEqual({ box: dag })
    expect(Machine.applyObserved({ box: {} as unknown }, [dagWrite], { plan: undefined })).toEqual({
      box: dag,
    })
  })
})
