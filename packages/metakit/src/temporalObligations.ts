/** What a machine's rules need of a store, and the walk obligations its transitions owe (`@doeixd/metakit/temporal`). */
import { Option } from 'effect'
import type { Aggregate } from './aggregates.js'
import * as Expr from './expr.js'
import { ofState, readPaths, writePaths } from './footprint.js'
import type { Machine } from './machine.js'
import * as Path from './path.js'
import type { Requirement } from './store.js'
import * as Transition from './transition.js'
import type * as Verdict from './verdict.js'

type Tagged = Pick<Aggregate<unknown>, '_tag'>

/**
 * The capability each declared rule needs, by the rule's key.
 *
 * - An aggregate (`Rows.sum`, `Rows.count`, …) reads every row under one
 *   parent, so two writers that each read a value admitting them can together
 *   break a rule over it: it needs `parent-serialized`.
 * - A transition that reads the state it writes, or writes a state whose
 *   Schema carries rules, needs `row-atomic`: its proof assumes the state the
 *   guard read is the state the writes land on. A transition that writes
 *   nothing needs nothing.
 *
 * Throws for a key declared as both a transition and an aggregate.
 */
export const requirements = <
  State = never,
  Transitions extends Readonly<Record<string, unknown>> = {},
  Aggregates extends Readonly<Record<string, Tagged>> = {},
>(declared: {
  readonly machine?: Machine<State, Transitions>
  readonly aggregates?: Aggregates
}): ReadonlyArray<Requirement<(keyof Transitions & string) | (keyof Aggregates & string)>> => {
  type Rule = (keyof Transitions & string) | (keyof Aggregates & string)
  const out: Array<Requirement<Rule>> = []
  const machine = declared.machine
  if (machine !== undefined) {
    const exact = Expr.rulesOfExact(machine.stateSchema)
    // A rule read as unread because it holds only of the parsed value is still one a write can break.
    const ruled = exact.rules.length > 0 || exact.unread.some(Expr.isProjectedRead)
    for (const [tag, { reads, writes }] of Object.entries(footprintsOf(machine))) {
      if (writes.length === 0) continue
      const readsState = Option.match(reads, { onNone: () => true, onSome: r => r.length > 0 })
      if (!readsState && !ruled) continue
      out.push({
        rule: tag as Rule,
        needs: 'row-atomic',
        because: readsState
          ? 'it writes from the state it read'
          : "it writes a state whose Schema's rules it must keep",
      })
    }
  }
  for (const key of Object.keys(declared.aggregates ?? {})) {
    if (machine !== undefined && Object.hasOwn(machine.transitions, key)) {
      throw new Error(
        `[metakit] Temporal.requirements: "${key}" names both a transition and an aggregate`,
      )
    }
    out.push({
      rule: key as Rule,
      needs: 'parent-serialized',
      because: 'it reads every row under one parent',
    })
  }
  return out
}

/**
 * Something to show by running steps in several orders: `detail` says what,
 * `over` names the Messages or transitions whose order is in question.
 */
export interface WalkObligation<Name extends string = string, Over extends string = string>
  extends Verdict.Obligation {
  readonly kind: 'walk'
  readonly name: Name
  readonly over: ReadonlyArray<Over>
  /** Require a sample of each order of the two named transition occurrences. */
  readonly eitherOrder?: true
}

/** A walk obligation a check of your own emits. */
export const obligation = <const Name extends string, const Over extends string>(declared: {
  readonly name: Name
  readonly shows: string
  readonly over: ReadonlyArray<Over>
}): WalkObligation<Name, Over> => ({
  kind: 'walk',
  name: declared.name,
  detail: declared.shows,
  over: declared.over,
})

type Paths = ReadonlyArray<ReadonlyArray<string>>

interface Footprint {
  readonly reads: Option.Option<Paths>
  readonly writes: Paths
}

/** Each transition's reads of the state and its writes, from the state. */
const footprintsOf = <State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
): Readonly<Record<string, Footprint>> =>
  Object.fromEntries(
    Object.entries(machine.transitions).map(([tag, transition]) => {
      const { reads, writes } = ofState(
        Transition.footprint(transition as Transition.Transition<State, unknown, unknown>),
      )
      return [tag, { reads: readPaths(reads), writes: writePaths(writes) }]
    }),
  )

/** Whether one path is the other or lies inside it (respecting `*` wildcards). */
const overlaps = (left: ReadonlyArray<string>, right: ReadonlyArray<string>): boolean =>
  Path.meets(left, right)

/** Whether what `writer` writes is something `other` reads or writes. */
const disturbs = (writer: Footprint, other: Footprint): boolean =>
  writer.writes.some(
    written =>
      other.writes.some(path => overlaps(written, path)) ||
      Option.match(other.reads, {
        onNone: () => true,
        onSome: reads => reads.some(path => overlaps(written, path)),
      }),
  )

// JSON Pointer's escapes (`~` as `~0`, `/` as `~1`) keep plain tags readable
// and the slash between two tags unambiguous.
type Escape<S extends string> = S extends `${infer Head}~${infer Tail}`
  ? `${Escape<Head>}~0${Escape<Tail>}`
  : S extends `${infer Head}/${infer Tail}`
    ? `${Head}~1${Escape<Tail>}`
    : S

/** The name of the ordered pair of two tags: each escaped, joined by a slash. */
export type PairName<Tag extends string> = `${Escape<Tag>}/${Escape<Tag>}`

const escape = <S extends string>(tag: S) =>
  // cast: the replacements are the ones `Escape` spells
  tag.replaceAll('~', '~0').replaceAll('/', '~1') as Escape<S>

export const pairName = <Tag extends string>(first: Tag, second: Tag): PairName<Tag> =>
  `${escape(first)}/${escape(second)}`

/**
 * One walk obligation for each pair of `machine`'s transitions whose order
 * matters: one writes what the other reads or writes (a transition that writes
 * pairs with itself). Each step is proved alone, so every order keeps the
 * state's rules; what no step proves is that answers arriving in another order
 * than the steps were sent leave the same state. Transitions that touch
 * disjoint state commute and get none.
 *
 * The name joins the two tags with a slash, writing `~` in a tag as `~0` and
 * `/` as `~1`; `over` holds the tags as they are.
 */
export const obligations = <State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
): ReadonlyArray<
  WalkObligation<PairName<keyof Transitions & string>, keyof Transitions & string>
> => {
  type Tag = keyof Transitions & string
  const prints = Object.entries(footprintsOf(machine)) as ReadonlyArray<readonly [Tag, Footprint]>
  return prints.flatMap(([first, a], at) =>
    prints
      .slice(at)
      .filter(([, b]) => disturbs(a, b) || disturbs(b, a))
      .map(([second]) => ({
        kind: 'walk' as const,
        name: pairName(first, second),
        detail: `answers to ${first} and ${second} arriving in either order leave the state their sending order leaves`,
        over: [first, second],
        eitherOrder: true as const,
      })),
  )
}
