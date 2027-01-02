/**
 * Row 252 (#769): a Schema's hash does not read the order its fields were
 * declared in (row 215), so neither does the place a refusal reports. Where a
 * struct fails at several fields, every side reports the least, by name in
 * code-unit order: two structs that differ only in field order report the
 * same place, as they share one hash.
 */
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Compile from '@doeixd/metakit/compile'
import * as Machine from '@doeixd/metakit/machine'
import { Segment } from '../src/storedPath.js'
import { checkData, checkerOf } from '../src/wholeCheck.js'

const Int = Schema.Int

/** The place `why` names, as field names and positions; the whole `why` where it names none. */
const placeOf = (why: unknown): unknown => {
  const at = (why as { readonly at?: ReadonlyArray<Segment> }).at
  return at === undefined
    ? why
    : at.map(segment =>
        Segment.$match(segment, {
          Field: ({ name }) => String(name),
          Index: ({ index }) => index,
          Key: ({ key }) => `[${String(key)}]`,
        }),
      )
}

/** The place every side reports for the state `given` after a step that writes `n`, and the field `Machine.make` names for it as a start. */
const sides = async (
  State: Schema.Codec<{ readonly n: number }>,
  given: object,
): Promise<ReadonlyArray<unknown>> => {
  const Touch = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.n, 1)],
  })
  const machine = Machine.make({ state: State, transitions: { Touch } })
  const sent = { _tag: 'Touch', input: {} } as const
  const why = (result: unknown): unknown => {
    const answer = result as
      | { readonly ok: boolean; readonly why?: unknown }
      | Result.Result<unknown, { readonly why: unknown } | WholeFailureLike>
    if ('ok' in answer) return answer.ok ? 'passed' : placeOf(answer.why)
    if (Result.isSuccess(answer)) return 'passed'
    const failure = answer.failure
    return placeOf('why' in failure ? failure.why : failure)
  }
  const started = (): unknown => {
    try {
      Machine.make({ state: State, transitions: { Touch }, start: given as never })
      return 'passed'
    } catch (error) {
      // `… is not a state of the machine: <path>: <message>`
      return /machine: ([^:]+):/.exec(String(error))?.[1]
    }
  }
  return [
    why(Transition.step(Touch, given as never, {})),
    why(Compile.transition(Touch)(given as never, {})),
    why(Machine.dispatch(machine, given as never, sent)),
    why(Compile.machine(machine)(given as never, sent)),
    why(checkerOf(State)(given)),
    started(),
  ]
}

type WholeFailureLike = { readonly _tag: string; readonly at?: ReadonlyArray<Segment> }

describe('#769: the reported place does not follow declaration order', () => {
  const ZA = Schema.Struct({ z: Int, a: Int, n: Int })
  const AZ = Schema.Struct({ a: Int, z: Int, n: Int })

  it('two structs with the same fields in another order share one hash', async () => {
    const hash = (schema: Schema.Top) => Effect.runPromise(Artifact.schemaFingerprint(schema))
    expect(await hash(ZA)).toBe(await hash(AZ))
  })

  it.each([
    ['both invalid', { z: 'x', a: 'x', n: 0 }, ['a'], 'a'],
    ['both missing', { n: 0 }, ['a'], 'a'],
    ['z missing, a invalid', { a: 'x', n: 0 }, ['a'], 'a'],
    ['only z invalid', { z: 'x', a: 1, n: 0 }, ['z'], 'z'],
  ])(
    '%s: every side reports the least field for z,a and a,z alike',
    async (_, given, at, named) => {
      const expected = [...Array.from({ length: 5 }, () => at), named]
      expect(await sides(ZA, given)).toEqual(expected)
      expect(await sides(AZ, given)).toEqual(expected)
    },
  )

  it('the least place below the least field, at every level', async () => {
    const Inner = (first: 'q' | 'b') =>
      first === 'q' ? Schema.Struct({ q: Int, b: Int }) : Schema.Struct({ b: Int, q: Int })
    const given = { z: { q: 'x', b: 'x' }, a: { q: 'x', b: 'x' }, n: 0 }
    const expected = [...Array.from({ length: 5 }, () => ['a', 'b']), 'a.b']
    for (const inner of ['q', 'b'] as const) {
      expect(
        await sides(Schema.Struct({ z: Inner(inner), a: Inner(inner), n: Int }), given),
      ).toEqual(expected)
      expect(
        await sides(Schema.Struct({ a: Inner(inner), z: Inner(inner), n: Int }), given),
      ).toEqual(expected)
    }
  })

  it("a list's places keep their order: the first failing position, by number", async () => {
    const State = Schema.Struct({ list: Schema.Array(Int), n: Int })
    const list: Array<unknown> = Array.from({ length: 11 }, (_, at) => at)
    list[2] = 'x'
    list[10] = 'y'
    const expected = [...Array.from({ length: 5 }, () => ['list', 2]), 'list.2']
    expect(await sides(State, { list, n: 0 })).toEqual(expected)
  })

  it("decoded form: the oracle's walk reports the least field that is not plain data", () => {
    const hidden = () => Object.defineProperty({}, 'x', { value: 1 })
    const Point = Schema.Struct({ x: Int })
    const given = { z: hidden(), a: hidden() }
    for (const State of [
      Schema.Struct({ z: Point, a: Point }),
      Schema.Struct({ a: Point, z: Point }),
    ]) {
      expect(Schema.is(State)(given)).toBe(true)
      const checked = checkData(Schema.toType(State).ast, given)
      expect(Result.isFailure(checked) && placeOf(checked.failure)).toEqual(['a', 'x'])
    }
  })
})
