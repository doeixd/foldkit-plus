/**
 * The readers that asked "are these two values equal?" with code of their own
 * now ask the kernel's equality through its public referee (`sameAnswer`), #893.
 * Each row is a pair the kernel equates and identity does not (`-0` and `0`, a
 * lone surrogate and U+FFFD, two scales of one decimal, an `Option` holding
 * either zero), read through the site that compares it.
 *
 * Mutations: `pnpm mutate packages/metakit/test/equality-copies.mutations.ts`.
 */
import { BigDecimal, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Path, Sets, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import { answersAgree } from '../src/hostBatch.js'
import { CandidateFact, synthesizeCandidates } from '../src/temporalDiagnoseFacts.js'

const LONE = 'a\uD800'
const REPLACED = 'a�'

describe('equality asked of the kernel (#893)', () => {
  describe('Machine.compose: a parent may reset a child to its start', () => {
    const Child = Schema.Struct({ count: Schema.Number, label: Schema.String })
    const ChildMachine = Machine.make({
      state: Child,
      start: { count: 0, label: REPLACED },
      transitions: {
        Inc: Transition.make({
          state: Child,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.add(state.count, 1)],
        }),
      },
    })
    const Parent = Schema.Struct({ child: Child })
    const composeWriting = (written: typeof Child.Type) =>
      Machine.compose({
        state: Parent,
        transitions: {
          Reset: Transition.make({
            state: Parent,
            input: Schema.Struct({}),
            apply: ({ state }) => [Transition.set(state.child, written)],
          }),
        },
        children: { C: Machine.lift(Path.from(Parent).child, ChildMachine) },
      })

    it.each([
      ['-0 for 0', { count: -0, label: REPLACED }],
      ['a lone surrogate for U+FFFD', { count: 0, label: LONE }],
    ])('accepts a write equal to the start but for %s', (_, written) => {
      expect(() => composeWriting(written)).not.toThrow()
    })

    it('still refuses a write that is not the start', () => {
      expect(() => composeWriting({ count: 1, label: REPLACED })).toThrow(
        /only that child's own transitions write/,
      )
    })
  })

  describe('Temporal.diagnose: a candidate fact must fail on the state before', () => {
    const State = Schema.Struct({ name: Schema.String })
    const opts = { maxObservedValues: 4, maxObservedPairs: 4, maxPathDepth: 2, maxFields: 4 }
    const observed = (reached: ReadonlyArray<string>, before: string) =>
      synthesizeCandidates(
        State,
        reached.map(name => ({ name })),
        { name: before },
        opts,
      ).filter(CandidateFact.$is('ObservedValues'))

    it('proposes no fact the state before already satisfies', () => {
      // The language reads the lone surrogate as U+FFFD, so `name in {LONE}` holds on the
      // state before: a candidate that does not exclude it explains nothing.
      const holds = Expr.evalResult(Eq.oneOf(Path.from(State).name, [LONE]), {
        name: REPLACED,
      })
      expect(Result.isSuccess(holds) && holds.success).toBe(true)
      expect(observed([LONE], REPLACED)).toEqual([])
    })

    it('lists a value once when two reached states hold it in two spellings', () => {
      const [fact] = observed([LONE, REPLACED], 'b')
      expect(fact?.values).toHaveLength(1)
    })
  })

  describe("a host batch agrees with the reference by the referee's equality", () => {
    const agree = (expected: unknown, actual: unknown) =>
      answersAgree({ _tag: 'Value', value: expected }, { _tag: 'Value', value: actual })

    it.each([
      ['-0 and 0', -0, 0],
      ['a lone surrogate and U+FFFD', LONE, REPLACED],
      ['two scales of one decimal', BigDecimal.make(100n, 2), BigDecimal.make(1n, 0)],
      ['an Option holding either zero', Option.some(-0), Option.some(0)],
    ])('agrees on %s', (_, expected, actual) => {
      expect(agree(expected, actual)).toBe(true)
    })

    it.each([
      ['two numbers', 1, 2],
      ['a set and its list', new Set([1]), [1]],
    ])('disagrees on %s', (_, expected, actual) => {
      expect(agree(expected, actual)).toBe(false)
    })
  })

  // A set write keeps the held set when it is the set the write stores: a stored question
  // (`sameStored`), not the language's equality, so a member a reader cannot tell from the
  // held one but a store keeps apart is written, never dropped.
  describe('a set write keeps the held set only when it stores the same set', () => {
    const Tags = Sets.of(Schema.String)
    const Points = Sets.of(Schema.Struct({ n: Schema.Number }))
    const TagState = Schema.Struct({ tags: Tags })
    const PointState = Schema.Struct({ points: Points })
    type Point = { readonly n: number }
    // The declaration's own write, which `Path.set` takes for a path carrying no Schema.
    const declared = (set: Schema.Top, held: unknown, written: unknown): unknown =>
      Reflect.get(
        Object(
          Option.getOrThrow(Path.setListOf(set.ast)).write(['at'], { at: held }, written, false),
        ),
        'at',
      )

    // Each door that writes a declared set: the writer's plan (`Path.set`, `Transition.step`,
    // a loaded artifact's plan) and the declaration's own write.
    const doors = {
      'the writer plan': {
        tags: (held: ReadonlySet<string>, written: ReadonlyArray<string>): unknown =>
          Path.set(Path.from(TagState).tags, { tags: held }, written).tags,
        points: (held: ReadonlySet<Point>, written: ReadonlyArray<Point>): unknown =>
          Path.set(Path.from(PointState).points, { points: held }, written).points,
      },
      'the declaration': {
        tags: (held: ReadonlySet<string>, written: ReadonlyArray<string>) =>
          declared(Tags, held, written),
        points: (held: ReadonlySet<Point>, written: ReadonlyArray<Point>) =>
          declared(Points, held, written),
      },
    }

    describe.each(Object.entries(doors))('through %s', (_, door) => {
      it('keeps the held set for its members in another order', () => {
        const held = new Set(['a', 'b'])
        expect(door.tags(held, ['b', 'a'])).toBe(held)
      })

      it('keeps the held set for an equal record member', () => {
        const held = new Set([{ n: 1 }])
        expect(door.points(held, [{ n: 1 }])).toBe(held)
      })

      it('writes a lone surrogate replaced by U+FFFD', () => {
        expect(door.tags(new Set([LONE]), [REPLACED])).toEqual(new Set([REPLACED]))
      })

      it('writes 0 over a held -0 inside a member', () => {
        const stored = door.points(new Set([{ n: -0 }]), [{ n: 0 }])
        expect(stored).toBeInstanceOf(Set)
        const [member] = stored instanceof Set ? [...stored] : []
        expect(Object.is(Reflect.get(Object(member), 'n'), 0)).toBe(true)
      })

      it('writes a set with one member fewer', () => {
        expect(door.tags(new Set(['a', 'b']), ['a'])).toEqual(new Set(['a']))
      })
    })
  })
})
