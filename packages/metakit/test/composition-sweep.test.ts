/**
 * Every door that composes, every way to compute the first part, every way to
 * read it: the composition answers as its parts run one after the other, or is
 * refused. The refusals are counted by their reason, so that one more, or one
 * no longer needed, is seen.
 */
import { Arr, Expr, Node, Opt, Rec } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'
import * as Migration from '@doeixd/metakit/migration'
import * as Policy from '@doeixd/metakit/policy'
import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { seeded } from './support/holdLawCases.js'
import { answer, type Kind, kinds, reads } from './support/readKinds.js'

type Term = Expr.Expr<any, any>
type Run = (a: unknown) => unknown
const { Unknown, Struct } = Schema
const Computed = Struct({ c: Unknown })

const within = (term: Term, slice: string): Term => Expr.fromNode(Node.inSlice(term.node, [slice]))
const moving = (from: any, to: any, transform: Term): any =>
  Migration.make({ from, to, transform: () => within(transform, 'from') })
const migrated = (migration: any, value: unknown): any =>
  Result.getOrThrow(Migration.run(migration, value))
const record = (schema: any, fields: any): Term => Rec.make(schema, fields)

/** Ways to compute a value from the read `a` of one: none where the kind has no such term. */
const firsts: Readonly<Record<string, (a: any, kind: Kind) => Term>> = {
  read: a => a,
  branch: a => Expr.when(Opt.isSome(a), { then: a, else: a }),
  coalesce: a => Opt.getOrElse(a, a),
  keep: a => Arr.keep(a, () => Expr.fromNode(Node.Lit({ value: true }))),
  record: (a, { field }) => {
    const { fields }: any = field
    return record(field, Object.fromEntries(Object.keys(fields).map(key => [key, a[key]])))
  },
  literal: (_, { values }) => Expr.fromNode(Node.Lit({ value: values.at(-1) })),
}
const asked: Readonly<Record<string, (read: Term) => Term>> = {
  whole: read => read,
  isNone: read => Opt.isNone(read),
}

interface Compared {
  /** Puts the first part where the second reads it: refused, or run over a value of `a`. */
  readonly compose: () => Run
  /** What the parts give, one run after the other, for each value. */
  readonly parts: ReadonlyArray<string>
}
const over = (term: Term) => Fn.make({ b: Unknown }, () => term)

/** The doors over one first part: what does not depend on the second is made once. */
const doorsOver = ({ field, values }: Kind, first: Term) => {
  const Middle = Struct({ b: field })
  const encoded = new Map(values.map(a => [a, Schema.encodeUnknownSync(field)(a)]))
  const called =
    (fn: any): Run =>
    a =>
      Fn.run(fn, { a: encoded.get(a) })
  const firstFn = Fn.make({ a: field }, () => first)
  const one = moving(Struct({ a: field }), Middle, record(Middle, { b: first }))
  const written: any = { b: within(first, 'row') }
  const given = values.map(a => Result.try(() => ({ b: Expr.eval(first, { a }) })))
  const stored = values.map(a => Result.try(() => migrated(one, { a })))
  return (second: Term): Record<string, Compared> => {
    const two = moving(Middle, Computed, record(Computed, { c: second }))
    const each = (held: typeof given, run: Run) =>
      held.map(value => answer(() => run(Result.getOrThrow(value))))
    const inTurn = each(given, value => Expr.eval(second, value))
    const put = over(second)
    return {
      'Fn.compose': { compose: () => called(Fn.compose(firstFn, put)), parts: inTurn },
      'Fn.contramap': {
        compose: () => called(Fn.contramap(put, { a: field }, () => ({ b: first }))),
        parts: inTurn,
      },
      'f.bare': {
        compose: () => {
          const term: Term = put.bare({ b: first })
          return a => Expr.eval(term, { a })
        },
        parts: inTurn,
      },
      'Migration.compose': {
        compose: () => {
          const both = Migration.compose(one, two)
          return a => migrated(both, { a })
        },
        parts: each(stored, value => migrated(two, value)),
      },
      'Policy.substituteNext': {
        compose: () => {
          const term: any = Policy.substituteNext(within(second, 'next'), written)
          return a => Expr.eval(term, { row: { a } })
        },
        parts: each(stored, value => Expr.eval(second, value)),
      },
    }
  }
}

/** Why a composition was refused, without the names in it. */
const reasonOf = (message: string): string =>
  message
    .replace(/^.*?(?:the read of "[^"]*" |parameter "[^"]*": )/, '')
    .replace(/[.;] (?:Read|pass) .*$/s, '')
    .replace(/"[^"]*"/, 'a field')
/** What to write in its place, which every refusal says. */
const repair = /Read "[^"]+" through a Schema \(`Path\.from`\)|pass a Path or literal/

/** Eight kinds of value of the eighteen, drawn: all of them would run past ten seconds. */
const random = seeded(20261225)
const drawn = Object.entries(kinds)
  .map(each => ({ each, order: random() }))
  .sort((left, right) => left.order - right.order)
  .slice(0, 8)
  .map(({ each }) => each)

it('answers as its parts do, or refuses for a reason that is counted', { timeout: 60_000 }, () => {
  const wrong: Array<string> = []
  const refused: Record<string, Record<string, number>> = {}
  let answered = 0
  for (const [name, kind] of drawn)
    for (const [how, compute] of Object.entries(firsts)) {
      const made = Result.try(() => compute(reads[0]!.at(kind.field, [], 'a'), kind))
      if (Result.isFailure(made)) continue
      const doors = doorsOver(kind, made.success)
      for (const read of reads)
        for (const inside of [[], ...(kind.inside ?? [])])
          for (const [asks, ask] of Object.entries(asked)) {
            const compared = doors(ask(read.at(kind.field, inside)))
            for (const [door, { compose, parts: expected }] of Object.entries(compared)) {
              const at = `${door}: ${name}, ${how}, ${read.name} of ${inside.join('.')}, ${asks}`
              const composed = Result.try(compose)
              if (Result.isFailure(composed)) {
                // Parts that refuse every value leave nothing to answer.
                if (expected.every(each => each === 'refused')) continue
                const { message }: any = composed.failure
                expect(message).toMatch(repair)
                const reason = `${read.name === 'typed' ? 'typed: ' : ''}${reasonOf(message)}`
                const counted = (refused[reason] ??= {})
                counted[door] = (counted[door] ?? 0) + 1
                continue
              }
              kind.values.forEach((a, index) => {
                const given = answer(() => composed.success(a))
                if (given === expected[index]) answered++
                else if (given !== 'refused') wrong.push(`${at}: ${given}, not ${expected[index]}`)
              })
            }
          }
    }
  expect(wrong).toEqual([])
  expect(answered).toBeGreaterThan(4_000)
  expect(refused).toMatchInlineSnapshot(`
    {
      "cannot project a field off a computed value": {
        "Fn.compose": 82,
        "Fn.contramap": 82,
        "f.bare": 82,
      },
      "cannot project a field off a fold": {
        "Fn.compose": 18,
        "Fn.contramap": 18,
        "f.bare": 18,
      },
      "converts a part of what is computed, and no Schema says what that gives": {
        "Migration.compose": 36,
        "Policy.substituteNext": 36,
      },
      "converts what is computed, and no Schema says what that gives": {
        "Fn.compose": 60,
        "Fn.contramap": 60,
        "Migration.compose": 60,
        "Policy.substituteNext": 36,
        "f.bare": 60,
      },
      "takes a field as it is held, and the record being built holds it in an Option": {
        "Fn.compose": 4,
        "Fn.contramap": 4,
        "Migration.compose": 24,
        "Policy.substituteNext": 4,
        "f.bare": 4,
      },
      "takes a part of what is computed as it is held, which no Schema says": {
        "Migration.compose": 12,
        "Policy.substituteNext": 12,
      },
      "takes a written value as it is held, which the write does not say": {
        "Policy.substituteNext": 300,
      },
      "typed: cannot project a field off a computed value": {
        "Fn.compose": 10,
        "Fn.contramap": 10,
        "f.bare": 10,
      },
      "typed: cannot project a field off a fold": {
        "Fn.compose": 2,
        "Fn.contramap": 2,
        "f.bare": 2,
      },
    }
  `)
})
