/**
 * A record that spells the key Effect knows its own values by (`~effect/Option`)
 * is plain data under a Schema that admits it, to every reader. So a reader's
 * answer must not depend on how the key is spelled: each is asked about the
 * record and about its twin, the same record under a key Effect does not know,
 * and must answer them alike. `effect-values.test.ts` holds the one place that
 * tells a value Effect made; this file holds the readers to it.
 *
 * Mutations: `pnpm mutate packages/metakit/test/effect-look-alike.mutations.ts`.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Opt, Path, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Compile from '@doeixd/metakit/compile'
import * as History from '@doeixd/metakit/history'
import * as Machine from '@doeixd/metakit/machine'
import * as Policy from '@doeixd/metakit/policy'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'
import { snapshotPayloadOnce } from '../src/historyBudget.js'
import { sameInMemoryRedacted } from '../src/historyWitness.js'
import { canonicalStateKey } from '../src/temporalExploreTypes.js'
import { simpleKey } from '../src/temporalInputDraw.js'

/** A kind of Effect's whose key JSON spells, and the text beside the key. */
const spellings = {
  'a None': { kind: 'Option', rest: { _tag: 'None' } },
  'a Some': { kind: 'Option', rest: { _tag: 'Some', value: 'admin' } },
  'a secret': { kind: 'Redacted', rest: { label: 'x' } },
} as const

/** The Schemas that admit such a record: one that names its keys, and the two a client fills. */
const leaves = {
  'a Struct that names the key': (key: string, rest: object) =>
    Schema.Struct(
      Object.fromEntries([key, ...Object.keys(rest)].map(name => [name, Schema.String])),
    ),
  'Record(String, String)': () => Schema.Record(Schema.String, Schema.String),
  Unknown: () => Schema.Unknown,
}

const REAL = '~effect/'
const TWIN = '~other/'
const encoded = (value: unknown): string =>
  JSON.stringify(value, (_, held) =>
    Option.isOption(held) && !Object.hasOwn(Object(held), `${REAL}Option`)
      ? { option: Option.getOrElse(held, () => 'none') }
      : typeof held === 'bigint'
        ? `${held}n`
        : held,
  ) ?? 'undefined'
/** What a reader answered, or how it refused, with the key's two spellings read as one. */
const answer = async (ask: () => unknown): Promise<string> => {
  let said: string
  try {
    said = encoded(await ask())
  } catch (error) {
    said = `throws ${String(error)} ${encoded(error)}`
  }
  return said.replaceAll(TWIN, REAL)
}
const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(effect)

/** Everything asked of `leaf` holding `value`, each reader by name. */
const readersOf = (leaf: Schema.Codec<unknown>, value: unknown) => {
  const Row = Schema.Struct({ n: Schema.Int, a: leaf, b: leaf })
  const row = { n: 1, a: value, b: value }
  const $ = Path.forSchema(Row)
  const terms: ReadonlyArray<Expr.Expr<typeof row, unknown>> = [
    Opt.isNone($.a),
    Opt.isSome($.a),
    Eq.is($.a, null),
    Eq.is($.a, $.b),
    Expr.when(Opt.isSome($.a), { then: 7, else: 9 }),
  ]
  const over = Expr.in({ row: Row }, ({ row: at }) => Opt.isNone(at.a))
  const policy = Policy.make({
    row: Row,
    principal: Schema.Struct({ id: Schema.Int }),
    rules: ({ row: at }) => ({ Read: Opt.isSome(at.a), Hide: Opt.isNone(at.a) }),
  })
  const Copy = Transition.make({
    state: Row,
    input: Schema.Struct({ given: leaf }),
    when: ({ state }) => Opt.isSome(state.a),
    apply: ({ state, input }) => [
      Transition.set(state.b, input.given),
      Transition.set(state.n, Expr.when(Opt.isNone(state.a), { then: 7, else: 9 })),
    ],
  })
  const start = { ...row, b: value }
  const machine = Machine.make({ state: Row, transitions: { Copy } })
  const message = { _tag: 'Copy' as const, input: { given: value } }
  const recorded = () => {
    const opened = Result.getOrThrow(History.recording(machine, start))
    return Result.getOrThrow(History.record(opened, message)).recording
  }

  return {
    evaluate: () => terms.map(term => Expr.evaluate(term, row)),
    'read whole': () => Expr.evaluate($.a, row),
    'Compile.expr': () => [...terms.map(term => Compile.expr(term)(row)), Compile.expr($.a)(row)],
    'Policy.allow': () => {
      const env = { row, principal: { id: 1 } }
      return [
        Policy.allow(policy, policy.rules.Read, env),
        Policy.allow(policy, policy.rules.Hide, env),
      ]
    },
    'Expr.partial': () => Expr.residualize(over, { row }),
    'Transition.can': () => Transition.can(Copy, { state: start, input: { given: value } }),
    'Transition.step': () =>
      Result.getOrThrow(Transition.step(Copy, start, { given: value })).state,
    'Compile.transition': () => Compile.transition(Copy)(start, { given: value }),
    'Machine.dispatch': () => Result.getOrThrow(Machine.dispatch(machine, start, message)).state,
    'an artifact': async () => {
      const wire = await run(Artifact.encodeExpr(over))
      const back = await run(
        Artifact.decodeExpr(JSON.parse(JSON.stringify(wire)), {
          env: { row: Row },
          result: Schema.Boolean,
        }),
      )
      return Expr.evaluate(back, { row })
    },
    'Sql.toUpdate': () =>
      Sql.toUpdate('t', Copy, { given: value }, { whereId: { field: at => at.n, value: 1 } }),
    'Sql.toUpdate for SQLite': () =>
      Sql.toUpdate(
        't',
        Copy,
        { given: value },
        { dialect: 'sqlite', whereId: { field: at => at.n, value: 1 } },
      ),
    'a history': async () => {
      const history = await run(History.finish(recorded()))
      const text = await run(History.encode(machine, history))
      const back = await run(History.decode(machine, text, { maxBytes: 100_000, maxDepth: 64 }))
      const verified = await run(
        History.verify(machine, back, History.runner, { budget: { steps: 10, evaluations: 100 } }),
      )
      return [
        JSON.parse(text).start,
        back.start,
        back._tag === 'Recorded' ? back.entries.map(entry => entry.outcome) : back._tag,
        verified.run,
      ]
    },
    'a snapshot of a payload': () => snapshotPayloadOnce(value),
    'a state key': () => canonicalStateKey(value, new Map()),
    'an input key': () => simpleKey(value, new Map()),
    'a comparison of redacted records': () => [
      sameInMemoryRedacted(value, value),
      sameInMemoryRedacted(value, Option.none()),
      sameInMemoryRedacted(value, null),
    ],
  }
}

/**
 * The readers that answer nothing about a leaf of this Schema: they refuse the
 * twin in the same words. A page has no plain check of an open record, SQL
 * writes no place it cannot type, and a history cannot look for secrets in `Unknown`.
 */
const declines: Readonly<Record<string, ReadonlyArray<string>>> = {
  'Record(String, String)': ['Compile.transition', 'Sql.toUpdate', 'Sql.toUpdate for SQLite'],
  Unknown: ['Sql.toUpdate', 'Sql.toUpdate for SQLite', 'a history'],
}

describe.each(Object.entries(leaves))('under %s', (leafName, leafOf) => {
  describe.each(Object.entries(spellings))('a record that spells %s', (_, { kind, rest }) => {
    const spelled = (prefix: string): unknown =>
      JSON.parse(JSON.stringify({ [`${prefix}${kind}`]: 'x', ...rest }))
    const readers = readersOf(leafOf(`${REAL}${kind}`, rest), spelled(REAL))
    const twins = readersOf(leafOf(`${TWIN}${kind}`, rest), spelled(TWIN))

    it.each(Object.keys(readers))('is the record it is to %s', async name => {
      const reader = name as keyof typeof readers
      const twin = await answer(twins[reader])
      expect(await answer(readers[reader])).toBe(twin)
      expect(/^throws|"_tag":"Failure"|"ok":false/.test(twin)).toBe(
        (declines[leafName] ?? []).includes(name),
      )
    })
  })

  it('is proved present only where evaluation finds it so', async () => {
    const { kind, rest } = spellings['a None']
    const Row = Schema.Struct({ a: leafOf(`${REAL}${kind}`, rest) })
    const present = Expr.in({ row: Row }, ({ row }) => Opt.isSome(row.a))
    const verdict = await run(Prove.invariant(Schema.Struct({ row: Row }), present))
    const value = JSON.parse(JSON.stringify({ [`${REAL}${kind}`]: 'x', ...rest }))
    // The prover says nothing of a place whose Schema says nothing.
    expect(verdict._tag).toBe(leafName === 'Unknown' ? 'Unknown' : 'True')
    expect(Expr.evaluate(present, { row: { a: value } })).toBe(true)
  })
})
