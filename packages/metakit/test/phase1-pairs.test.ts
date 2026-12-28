// Only mutations of commutation and of the sweep itself need all 3,136 pairs.
import { Result, Schema } from 'effect'
import { describe, expect } from 'vitest'
import { Transition, Verdict } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Pairs from '@doeixd/metakit/pairs'
import { inParts } from './support/inParts.js'

const None = Schema.Struct({})

/** mulberry32: the states are the same on every run. */
const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

describe('every list-write pair Pairs.commutes calls commuting gives one outcome in either order', () => {
  const Todo = Schema.Struct({ id: Text.schema, title: Schema.String })
  const State = Schema.Struct({
    tags: Schema.Array(Schema.String),
    mixed: Schema.Array(Schema.Union([Schema.Finite, Schema.String])),
    todos: Schema.Array(Todo),
  })
  type State = typeof State.Type
  type AnyTransition = Transition.Transition<State, {}, never>

  const texts = ['\ud800', '�', 'a', '', '1', '0', 'a\u0000', '\u0000']
  const numbers = [1, 0, -0, 0.5]
  const scalars: ReadonlyArray<number | string> = [...texts, ...numbers]

  const entries: ReadonlyArray<readonly [string, AnyTransition]> = [
    ...texts.flatMap(text => [
      [
        `include tags ${JSON.stringify(text)}`,
        Transition.make({
          state: State,
          input: None,
          apply: ({ state }) => [Transition.include(state.tags, text)],
        }),
      ] as const,
      [
        `exclude tags ${JSON.stringify(text)}`,
        Transition.make({
          state: State,
          input: None,
          apply: ({ state }) => [Transition.exclude(state.tags, text)],
        }),
      ] as const,
      [
        `remove todo ${JSON.stringify(text)}`,
        Transition.make({
          state: State,
          input: None,
          apply: ({ state }) => [Transition.remove(state.todos, text)],
        }),
      ] as const,
      [
        `patch todo ${JSON.stringify(text)}`,
        Transition.make({
          state: State,
          input: None,
          apply: ({ state }) => [Transition.patch(state.todos, text, () => ({ title: text }))],
        }),
      ] as const,
    ]),
    ...scalars.flatMap(scalar => [
      [
        `include mixed ${String(scalar)}`,
        Transition.make({
          state: State,
          input: None,
          apply: ({ state }) => [Transition.include(state.mixed, scalar)],
        }),
      ] as const,
      [
        `exclude mixed ${String(scalar)}`,
        Transition.make({
          state: State,
          input: None,
          apply: ({ state }) => [Transition.exclude(state.mixed, scalar)],
        }),
      ] as const,
    ]),
  ]

  const states: ReadonlyArray<State> = (() => {
    const random = seeded(41)
    const pick = <A>(pool: ReadonlyArray<A>): A => pool[Math.floor(random() * pool.length)]!
    const portable = texts.filter(text => !text.includes('\u0000'))
    // Sets as includes leave them: sorted by code point, one kind each. A lone
    // surrogate one held before includes stored well-formed text sorts as U+FFFD.
    const tagSets: ReadonlyArray<ReadonlyArray<string>> = [
      [],
      [''],
      ['1'],
      ['0', 'a'],
      ['�'],
      ['a', '\ud800'],
      ['', '1', 'a', '�'],
    ]
    const mixedSets: ReadonlyArray<ReadonlyArray<number | string>> = [
      ...tagSets,
      [0],
      [0.5],
      [0, 0.5, 1],
    ]
    return Array.from({ length: 30 }, () => ({
      tags: pick(tagSets),
      mixed: pick(mixedSets),
      todos: Array.from({ length: pick([0, 1, 2]) }, () => ({
        id: pick(portable),
        title: pick(portable),
      })),
    }))
  })()

  const shown = (outcome: Result.Result<State, Transition.Refused>): string =>
    Result.match(outcome, {
      onFailure: () => 'refused',
      onSuccess: state =>
        JSON.stringify(state, (_, value) => (Object.is(value, -0) ? '-0' : value)),
    })

  const then = (state: State, first: AnyTransition, second: AnyTransition) =>
    shown(
      Result.flatMap(Transition.run(first, state, {}), next => Transition.run(second, next, {})),
    )

  inParts({
    name: 'calls some pairs of each way commuting, and runs both orders of each',
    // A minute alone for all of them.
    timeout: 60_000,
    parts: 5,
    count: 56 * 56,
    cases: () => entries.flatMap(a => entries.map(b => [a, b] as const)),
    sweep: part => {
      /** The first of each pair called commuting. */
      const commuting: Array<string> = []
      const parted = new Set<string>()
      for (const [[nameA, a], [nameB, b]] of part) {
        if (!Verdict.isTrue(Pairs.commutes(a, b))) continue
        commuting.push(nameA)
        for (const state of states) {
          if (then(state, a, b) !== then(state, b, a)) parted.add(`${nameA} then ${nameB}`)
        }
      }
      return { commuting, parted: [...parted] }
    },
    whole: found => {
      const commuting = found.flatMap(part => part.commuting)
      for (const way of ['include tags', 'exclude mixed', 'remove todo', 'patch todo']) {
        expect(commuting.some(name => name.startsWith(way))).toBe(true)
      }
      expect(found.flatMap(part => part.parted)).toEqual([])
    },
  })
})
