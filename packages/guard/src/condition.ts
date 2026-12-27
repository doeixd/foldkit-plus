/**
 * What an attachment's read rules come to for one principal, once its
 * principal guards are decided: a condition over the row, which an
 * interpreter runs (metakit's evaluator in memory, SQL in a binding).
 * Principal guards never reach it, so their bodies stay on the server that
 * decided them.
 *
 * Each rule of a list is a grant of its own, judged alone: it holds only where
 * it is true (`semantics.md`, "Predicates"), and a member or row is allowed
 * where one holds. A row guard's body is one metakit expression, so a refusal
 * inside it (text holding a NUL, NaN, a sum past the safe integer range, an
 * operator that throws) refuses that guard, and what `Guards.all` joins it to,
 * and takes nothing from a rule beside it. No part of a condition is negated,
 * so what does not hold never allows.
 */
import { Effect, Match, Option } from 'effect'
import {
  Expr,
  Held,
  Operators,
  Query,
  type AnyEntity,
  type EntityIdentity,
  type EntityRef,
  type ExprContext,
  type HeldRow,
  type HeldRows,
  type MemoryOperators,
} from 'foldkit-entity'
import { envOf, foreignOf, givenProblem, readingOf, type Reading } from 'foldkit-entity/lowering'
import { Node, Verdict } from '@doeixd/metakit'
import { residualizeNode, Settled, settleNode } from '@doeixd/metakit/build'
import {
  attached,
  defaultDeny,
  hidesRows,
  reachesOther,
  surfaceOf,
  type AnyRule,
  type Deny,
} from './attach.js'
import * as ConditionMembers from './conditionMembers.js'
import type { PrincipalGuard, RowGuard } from './index.js'
import type { StoredRow } from 'foldkit-remote-server'

export type Condition =
  | { readonly _tag: 'Always' }
  | { readonly _tag: 'Never' }
  /** A row guard, and what its `Expr.viewer` reads: the principal it was decided for. */
  | {
      readonly _tag: 'Row'
      readonly guard: RowGuard<any, AnyEntity>
      readonly context: ExprContext
    }
  /** The row its `one` relation points at is readable. */
  | { readonly _tag: 'Inherit'; readonly relation: string }
  | { readonly _tag: 'And'; readonly conditions: ReadonlyArray<Condition> }
  | { readonly _tag: 'Or'; readonly conditions: ReadonlyArray<Condition> }

/** Holds for every row. */
export const always: Condition = Object.freeze({ _tag: 'Always' })
/** Holds for no row. */
export const never: Condition = Object.freeze({ _tag: 'Never' })

/** A conjunction, with what it settles already folded away. */
export const and = (conditions: ReadonlyArray<Condition>): Condition => {
  const kept: Array<Condition> = []
  for (const condition of conditions) {
    if (condition._tag === 'Never') return never
    if (condition._tag !== 'Always') kept.push(condition)
  }
  if (kept.length === 0) return always
  if (kept.length === 1) return kept[0]!
  return Object.freeze({ _tag: 'And', conditions: Object.freeze(kept) })
}

/** A disjunction, with what it settles already folded away. */
export const or = (conditions: ReadonlyArray<Condition>): Condition => {
  const kept: Array<Condition> = []
  for (const condition of conditions) {
    if (condition._tag === 'Always') return always
    if (condition._tag !== 'Never') kept.push(condition)
  }
  if (kept.length === 0) return never
  if (kept.length === 1) return kept[0]!
  return Object.freeze({ _tag: 'Or', conditions: Object.freeze(kept) })
}

type RowCondition = Extract<Condition, { readonly _tag: 'Row' }>
/** One rule of a condition. */
type RuleCondition = RowCondition | Extract<Condition, { readonly _tag: 'Inherit' }>
type Row = Readonly<Record<string, unknown>>

const readings = new WeakMap<RowGuard<any, AnyEntity>, Reading>()

/**
 * What a row guard's body reads past its own nodes, read once.
 * `Guards.declare` asks it of each row guard, so a body no reader can hold
 * (two relations of one name) refuses where it is declared, not when a
 * request reads it.
 */
export const readingOfGuard = (guard: RowGuard<any, AnyEntity>): Reading => {
  const known = readings.get(guard)
  if (known !== undefined) return known
  const made = readingOf([guard.body])
  readings.set(guard, made)
  return made
}

/** One stored row as a holder of it alone: a key that was not read is not held, never null. */
const flatRow = (values: Row, owner: string): HeldRow => ({
  field: key =>
    Object.hasOwn(values, key) ? Held.of(values[key]) : Held.unheld(`${owner}.${key} was not read`),
  follow: relation => Held.unheld(`${relation.owner.name}.${relation.key} leads to another row`),
  pointing: relation => ({
    rows: [],
    missing: Option.some(`${relation.owner.name}.${relation.key} is read from other rows`),
  }),
})

/** What a row guard comes to over `row`: its value (null or a `Refusal` among them), or open. */
const settleGuard = (
  { guard, context }: RowCondition,
  row: HeldRow,
  over: {
    readonly input?: Row | undefined
    readonly rows?: HeldRows | undefined
    readonly operators: MemoryOperators
  },
): Settled => {
  const reading = readingOfGuard(guard)
  return settleNode(
    guard.body.node,
    envOf(reading, {
      row,
      owner: guard.entity.identity,
      input: over.input,
      context,
      rows: over.rows,
    }),
    foreignOf(reading, over.operators),
  )
}

/** A row guard over one stored row, its links held as ref keys, which the rule reads as ids. */
const settleStored = (
  each: RowCondition,
  row: StoredRow,
  input: Row,
  operators: MemoryOperators,
): Settled => {
  const { query } = each.guard
  const values = Object.fromEntries(
    Query.dependencies(query)
      .predicate.filter(({ key }) => row.has(key))
      .map(({ key }) => [key, row.get(key)]),
  )
  let read: Row
  try {
    read = Held.fromRefs(query, values)
  } catch {
    // A link that is no ref key: no reader can say what the rule makes of it.
    return Settled.Known({ value: Node.illTyped(each.guard.name, 'a ref key', values) })
  }
  return settleGuard(each, flatRow(read, each.guard.entity.name), { input, operators })
}

/**
 * `condition` with each rule left as `rule` says of it alone: `always` where it
 * holds, `never` where it does not, or itself where that is not known. It is
 * the one place a list of rules is judged, for every reader: `or` and `and`
 * say what the list then comes to.
 */
const judgedBy = (condition: Condition, rule: (each: RuleCondition) => Condition): Condition =>
  Match.valueTags(condition, {
    Always: each => each,
    Never: each => each,
    Row: rule,
    Inherit: rule,
    And: ({ conditions }) => and(conditions.map(each => judgedBy(each, rule))),
    Or: ({ conditions }) => or(conditions.map(each => judgedBy(each, rule))),
  })

/** What a row guard settled to makes of its rule: it holds only where it is true. */
const heldBy = (settled: Settled, open: Condition): Condition =>
  Settled.$match(settled, {
    Known: ({ value }) => (value === true ? always : never),
    Open: () => open,
  })

/**
 * Why `rule` cannot be asked for the principal with the fields `input`, for
 * the developer: it reads a field, or their id, that holds a value no two
 * readers agree on (`Expr.isUnportable`), and no statement can be written with
 * it (`givenProblem`).
 */
const inputProblem = ({ guard, context }: RowCondition, input: Row): Option.Option<string> =>
  Option.map(
    Option.orElse(givenProblem(guard.query, guard.query.where, input), () =>
      Option.exists(
        context.viewer,
        ({ entity, id }) => readingOfGuard(guard).viewers.has(entity) && Expr.isUnportable(id),
      )
        ? Option.some("the asker's id holds a NUL character, which `Expr.viewer` reads")
        : Option.none(),
    ),
    problem => `${guard.entity.name}'s ${guard.name} is refused: ${problem}`,
  )

/** A row nothing is known of: what a guard makes of the principal alone is read over it. */
const noRow: HeldRow = {
  field: key => Held.unheld(key),
  follow: ({ key }) => Held.unheld(key),
  pointing: ({ key }) => ({ rows: [], missing: Option.some(key) }),
}

/**
 * The refusal `node` comes to whatever is not known of it: no operation absorbs
 * an operand's refusal, `and`, `or` and `isNull` included, so one that only
 * operations stand over is the whole's. One asked of each row of a list may never
 * be reached, and is left to the reader that has the rows.
 */
const surelyRefused = (node: Node.Node): Option.Option<Node.Refusal> => {
  // Not by recursion: a long conjunction can exceed the call stack.
  const pending = [node]
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (Node.$is('Lit')(each) && Node.isRefusal(each.value)) return Option.some(each.value)
    if (Node.$is('Call')(each)) pending.push(...each.args)
  }
  return Option.none()
}

/** Why `rule` is refused for every row, from the principal alone: a sum of two fields of theirs too large to add, say. */
const refusedAlone = (
  rule: RowCondition,
  input: Row,
  operators: MemoryOperators,
): Option.Option<string> => {
  const { guard, context } = rule
  const reading = readingOfGuard(guard)
  const env = envOf(reading, { row: noRow, owner: guard.entity.identity, input, context })
  return Option.map(
    surelyRefused(residualizeNode(guard.body.node, env, foreignOf(reading, operators))),
    // Never the detail: it may quote the principal's values.
    ({ reason, at }) =>
      `${guard.entity.name}'s ${guard.name} is refused: ${at} has no answer for what the asker gives it (${reason})`,
  )
}

/**
 * `condition` as it may be asked for the principal with the fields `input`,
 * and why each rule left out of it was: it reads a field no reader can be given,
 * or what it makes of the principal alone is refused. Such a rule holds for no
 * row, so it is `never` here, once, before any reader sees it: no statement is
 * written with it, and the rules beside it stand.
 */
export const askable = (
  condition: Condition,
  input: Row,
  operators: MemoryOperators,
): { readonly condition: Condition; readonly problems: ReadonlyArray<string> } => {
  const problems: Array<string> = []
  return {
    condition: judgedBy(condition, rule => {
      const problem = Match.valueTags(rule, {
        Row: each =>
          Option.orElse(inputProblem(each, input), () => refusedAlone(each, input, operators)),
        Inherit: () => Option.none<string>(),
      })
      if (Option.isNone(problem)) return rule
      problems.push(problem.value)
      return never
    }),
    problems,
  }
}

// A namespace, not an object, so a page keeps only the members it reads (rule 29).
// Exported under the type's name; `export * as` makes the type's references to
// itself a name the declaration emitter refuses.
export { ConditionMembers as Condition }

/**
 * Whether a row as stored meets `condition`, its row guards read with
 * `input` (the principal's, from `G.inputOf`). `inherit` answers whether the
 * row a relation points at is readable, which only the caller can look up.
 * `operators` runs the guards' primitive operators: the policy's.
 *
 * Each rule holds only where it is true. A row guard the row's own values make
 * metakit refuse (text holding a NUL, NaN, a sum past the safe integer
 * range, an operator that throws or that `operators` lacks) does not hold, and
 * takes nothing from a rule beside it: what a write supplies can deny a rule,
 * never end the request. Neither does a guard one row cannot judge (a path to
 * another row).
 */
export const holds = (
  condition: Condition,
  row: StoredRow,
  input: Readonly<Record<string, unknown>>,
  inherit: (relation: string) => boolean,
  operators: MemoryOperators,
): boolean =>
  judgedBy(
    condition,
    Match.valueTags({
      Row: each => heldBy(settleStored(each, row, input, operators), never),
      Inherit: ({ relation }) => (inherit(relation) ? always : never),
    }),
  ) === always

/**
 * `condition` decided over one row as far as one row can: each row guard
 * over the row alone judged, an inherited Read refused, as a writer refuses
 * one, and each row guard that reads another row (a path, an exists) kept
 * for a statement to judge. `Always` or `Never` when the row alone decides
 * it.
 */
export const residual = (
  condition: Condition,
  stored: StoredRow,
  input: Readonly<Record<string, unknown>>,
  operators: MemoryOperators,
): Condition =>
  judgedBy(
    condition,
    Match.valueTags({
      Row: each =>
        reachesOther(each.guard)
          ? each
          : heldBy(settleStored(each, stored, input, operators), never),
      Inherit: () => never,
    }),
  )

/** `Always` and `Never` as what one row decided; none where a statement must judge the rest. */
export const decided = (condition: Condition): Option.Option<boolean> =>
  Match.valueTags(condition, {
    Always: () => Option.some(true),
    Never: () => Option.some(false),
    Row: () => Option.none(),
    Inherit: () => Option.none(),
    And: () => Option.none(),
    Or: () => Option.none(),
  })

/**
 * `row` as its holder may take it: a client was sent what it may see, where a
 * link to a row hidden from it reads as null and a hidden row as none, and a
 * rule is judged over what is stored. So where the Entity a link leads to, or
 * the one a row points from, may hide rows, nothing there is not known to be
 * nothing. Known are the guards this page has loaded: a link to an Entity it
 * holds bare, or hidden by a `visible` of the server's own, is taken as shown,
 * and the server decides.
 */
const asShown = (row: HeldRow, entity: EntityIdentity<string>): HeldRow => {
  const hidden = (what: string) => `${what} may be a row hidden from this reader`
  return {
    field: key => {
      const read = row.field(key)
      return Held.match(read, {
        onUnheld: () => read,
        onHeld: value =>
          (value === null || value === undefined) &&
          Option.exists(Held.linkOf(entity, key), link => hidesRows(link.target().identity))
            ? Held.unheld(hidden(`${entity.name}.${key}`))
            : read,
      })
    },
    follow: relation => shownRow(row.follow(relation), relation.target().identity),
    pointing: (relation, pinned) => {
      const { rows, missing } = row.pointing(relation, pinned)
      return {
        rows: rows.map(each => asShown(each, relation.owner)),
        missing: Option.orElse(missing, () =>
          hidesRows(relation.owner)
            ? Option.some(hidden(`one pointing through ${relation.owner.name}.${relation.key}`))
            : Option.none(),
        ),
      }
    },
  }
}

/** A row looked up, as its holder may take it: none only where none can be hidden. */
const shownRow = (
  found: Held<Option.Option<HeldRow>>,
  entity: EntityIdentity<string>,
): Held<Option.Option<HeldRow>> =>
  Held.match(found, {
    onUnheld: reason => Held.unheld<Option.Option<HeldRow>>(reason),
    onHeld: Option.match({
      onNone: () =>
        hidesRows(entity)
          ? Held.unheld<Option.Option<HeldRow>>(
              `a row of ${entity.name} may be hidden from this reader`,
            )
          : Held.of(Option.none<HeldRow>()),
      onSome: row => Held.of(Option.some(asShown(row, entity))),
    }),
  })

/** A client's rows, each as it may take it. */
const rowsShown = (rows: HeldRows): HeldRows => ({
  row: (entity, id) => Option.map(rows.row(entity, id), row => asShown(row, entity.identity)),
  rows: entity => rows.rows(entity).map(row => asShown(row, entity.identity)),
  find: (entity, id) => shownRow(rows.find(entity, id), entity.identity),
})

/**
 * Whether a row a client holds meets `condition`, as metakit judges it:
 * `True` or `False` only where what the client cannot know cannot change
 * the answer, `Unknown` otherwise. A client cannot know a row guard over
 * the principal's fields, which it is not given, an inherited Read, a rule
 * over a row or field the holder lacks, or an operator only the server
 * runs, nor whether a link shown as null, to an Entity whose rows may be
 * hidden from it by a guard this page has loaded, is none (`asShown`). A row guard reads the holder's rows (`rows`) where it follows a path
 * from the viewer. A guard known to refuse does not hold, as in every
 * reader: where no rule holds and one was refused, `False` carries the refusal.
 */
export const judge = (
  condition: Condition,
  row: HeldRow,
  rows: HeldRows,
): Verdict.Verdict<Node.Refusal> => {
  let refusal: Option.Option<Node.Refusal> = Option.none()
  const left = judgedBy(
    condition,
    Match.valueTags({
      Row: each => {
        if (readsPrincipal(each.guard)) return each
        const settled = settleGuard(each, asShown(row, each.guard.entity.identity), {
          rows: rowsShown(rows),
          operators: Operators.kernel,
        })
        const value = Settled.$is('Known')(settled) ? settled.value : undefined
        if (Node.isRefusal(value)) refusal = Option.orElseSome(refusal, () => value)
        return heldBy(settled, each)
      },
      Inherit: each => each,
    }),
  )
  return Option.match(decided(left), {
    onNone: () => Verdict.Unknown('the client cannot judge it'),
    onSome: held => (held ? Verdict.True() : Verdict.False(refusal)),
  })
}

/**
 * `condition` with every row guard that reads one of `unset`, and every
 * relation of them it follows, refused: a field a create leaves unset
 * matches no guard, `isNull` and `isNotNull` alike, since the create never
 * said what it holds.
 */
export const unsetting = (condition: Condition, unset: ReadonlySet<string>): Condition =>
  judgedBy(condition, each => (members(each).some(member => unset.has(member)) ? never : each))

/**
 * Whether what `condition` says of `row` would tell its reader that a link they
 * are shown as none leads to a row hidden from them: it reads one that could be
 * either. Alike of a link that is none, or its absence would tell.
 */
export const tellsOfHidden = (condition: Condition, row: StoredRow): boolean =>
  members(condition).some(member => row.unsure(member))

/** `rule` without its `explain`: refused, it says that and no more. */
export const unexplained = <Rule extends { readonly deny: Deny }>(rule: Rule): Rule => ({
  ...rule,
  deny: { _tag: 'Forbidden' },
})

/**
 * How a rule that refuses `row` says so: without its `explain` where it read a
 * link its writer is shown as none and could be a hidden row's, since the
 * sentence would say what of the row they may not see decided it.
 */
export const saying = (
  rule: { readonly condition: Condition; readonly deny: Deny },
  row: StoredRow,
): Deny => (tellsOfHidden(rule.condition, row) ? unexplained(rule) : rule).deny

/** The members a condition reads: its row guards' fields, and each relation it follows. */
export const members = (condition: Condition): ReadonlyArray<string> => {
  const read = (each: Condition): ReadonlyArray<string> =>
    Match.valueTags(each, {
      Always: () => [],
      Never: () => [],
      Row: ({ guard }) => Query.dependencies(guard.query).predicate.map(field => field.key),
      Inherit: ({ relation }) => [relation],
      And: ({ conditions }) => conditions.flatMap(read),
      Or: ({ conditions }) => conditions.flatMap(read),
    })
  return [...new Set(read(condition))]
}

/** A member's read rule for one principal: the condition, and what a refusal shows. */
export interface MemberRead {
  readonly member: string
  readonly condition: Condition
  readonly deny: Deny
}

/**
 * Whether a row guard reads the principal's fields. A visitor has none, so
 * passes no guard that does; one over the row alone (`publishedAt` is set)
 * holds for a visitor as for anyone.
 */
export const readsPrincipal = (guard: RowGuard<any, AnyEntity>): boolean =>
  Query.dependencies(guard.query).inputs.length > 0

/** Every principal guard the rules name, each once. */
const principalGuardsIn = (rules: ReadonlyArray<AnyRule>): ReadonlyArray<PrincipalGuard<any>> => {
  const found = new Map<string, PrincipalGuard<any>>()
  const visit = (rule: AnyRule): void =>
    Match.valueTags(rule, {
      PrincipalGuard: guard => void found.set(guard.name, guard),
      RowGuard: () => {},
      All: ({ rules }) => rules.forEach(visit),
      Inherit: () => {},
    })
  rules.forEach(visit)
  return [...found.values()]
}

/**
 * Turns `rules` into a condition for one principal. Each principal guard is
 * decided once, however many rules name it; a visitor passes no row guard
 * that reads the principal.
 */
const conditionsFor = <R>(
  rules: ReadonlyArray<AnyRule>,
  decide: (guard: PrincipalGuard<any>) => Effect.Effect<boolean, never, R>,
  visitor: boolean,
  context: ExprContext,
): Effect.Effect<(rules: ReadonlyArray<AnyRule>, join: typeof and) => Condition, never, R> =>
  Effect.map(
    Effect.forEach(principalGuardsIn(rules), guard =>
      Effect.map(decide(guard), allowed => [guard.name, allowed] as const),
    ),
    decisions => {
      const allowed = new Map(decisions)
      const conditionOf = (rule: AnyRule): Condition =>
        Match.valueTags(rule, {
          PrincipalGuard: ({ name }) => (allowed.get(name) === true ? always : never),
          RowGuard: guard =>
            visitor && readsPrincipal(guard)
              ? never
              : Object.freeze({ _tag: 'Row' as const, guard, context }),
          All: ({ rules }) => and(rules.map(conditionOf)),
          Inherit: ({ relation }) => Object.freeze({ _tag: 'Inherit' as const, relation }),
        })
      return (rules, join) => join(rules.map(conditionOf))
    },
  )

/** A row's rule for one interaction and principal: the condition, and what a refusal shows. */
export interface RowRule {
  readonly condition: Condition
  readonly deny: Deny
}

/**
 * How a Policy decides one interaction, given the set's principal guards as
 * decided for it.
 */
export const deciding = <R>(
  decide: (guard: PrincipalGuard<any>) => Effect.Effect<boolean, never, R>,
  visitor: boolean,
  interaction: string,
  context: ExprContext,
) => ({
  /** Who may do it to which rows of `entity`: `always`, then the row's rules for it. */
  row: (entity: AnyEntity): Effect.Effect<RowRule, never, R> =>
    Option.match(attached(entity), {
      onNone: () =>
        Effect.succeed({ condition: always, deny: defaultDeny(rowTarget(interaction)) }),
      onSome: attachment => {
        const target = rowTarget(interaction)
        const row = surfaceOf(attachment, target)
        const rules = Option.match(row, {
          onNone: (): ReadonlyArray<AnyRule> => [],
          onSome: ({ rules }) => rules,
        })
        // An interaction left without rules falls to the set's default.
        const unguarded = attachment.unguarded === 'allow' ? always : never
        return Effect.map(
          conditionsFor([...attachment.always, ...rules], decide, visitor, context),
          condition => ({
            condition: and([
              condition(attachment.always, and),
              Option.isSome(row) ? condition(rules, or) : unguarded,
            ]),
            deny: Option.getOrElse(
              Option.flatMap(row, ({ deny }) => deny),
              () => defaultDeny(target),
            ),
          }),
        )
      },
    }),

  /**
   * The rule of each of `members` that has one for this interaction. One
   * without follows its row. A relation key's Read is its relation's, decided
   * over the parent row as a member's is.
   */
  members: (
    entity: AnyEntity,
    members: ReadonlyArray<string>,
  ): Effect.Effect<ReadonlyArray<MemberRead>, never, R> =>
    Option.match(attached(entity), {
      onNone: () => Effect.succeed([]),
      onSome: attachment => {
        const surfaces = members.flatMap(member => {
          const target = Object.hasOwn(entity.relations, member)
            ? ({ _tag: 'Relation', relation: member, interaction } as const)
            : ({ _tag: 'Member', member, interaction } as const)
          return Option.match(surfaceOf(attachment, target), {
            onNone: () => [],
            onSome: ({ rules, deny }) => [
              { member, rules, deny: Option.getOrElse(deny, () => defaultDeny(target)) },
            ],
          })
        })
        return Effect.map(
          conditionsFor(
            surfaces.flatMap(({ rules }) => rules),
            decide,
            visitor,
            context,
          ),
          condition =>
            surfaces.map(({ member, rules, deny }) => ({
              member,
              condition: condition(rules, or),
              deny,
            })),
        )
      },
    }),

  /** A relation's rule for this interaction (`Link`, `Unlink`), when it has one. */
  relation: (
    entity: AnyEntity,
    relation: string,
  ): Effect.Effect<Option.Option<RowRule>, never, R> => {
    const target = { _tag: 'Relation', relation, interaction } as const
    return Option.match(
      Option.flatMap(attached(entity), attachment => surfaceOf(attachment, target)),
      {
        onNone: () => Effect.succeed(Option.none()),
        onSome: ({ rules, deny }) =>
          Effect.map(conditionsFor(rules, decide, visitor, context), condition =>
            Option.some({
              condition: condition(rules, or),
              deny: Option.getOrElse(deny, () => defaultDeny(target)),
            }),
          ),
      },
    )
  },
})

const rowTarget = (interaction: string) => ({ _tag: 'Row', interaction }) as const
