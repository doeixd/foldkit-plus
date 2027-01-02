import { Effect, Result, Schema } from 'effect'
import { integer, sqliteTable } from 'drizzle-orm/sqlite-core'
import { describe, expect, it } from 'vitest'
import { Expr, Node, Num, Ord, Path, Transition, Verdict } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Drizzle from '../src/index.js'
import { Front, Normalize, Pass, Pipeline } from '@doeixd/metakit/kit'
import * as Machine from '@doeixd/metakit/machine'
import * as Operation from '@doeixd/metakit/operation'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'
import * as SqlStored from '@doeixd/metakit/sql/stored'
import * as Artifact from '@doeixd/metakit/artifact'
import { drizzleQuery } from './support/drizzleQuery.js'

const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))
const twice = Operation.define({ id: 'test.twice', version: 1, args: [Small], returns: Schema.Int })

/** `twice` of a literal its Schema takes, written as the literal it computes. */
const foldTwice = Pass.rewrite({
  id: 'test.foldTwice',
  version: 1,
  rewrite: Front.bottomUp(node =>
    Node.$is('Call')(node) &&
    node.op === twice.descriptor &&
    node.args[0] !== undefined &&
    Node.$is('Lit')(node.args[0]) &&
    Schema.is(Small)(node.args[0].value)
      ? Node.Lit({ value: node.args[0].value * 2 })
      : node,
  ),
})
const front = Front.standard.pipe(Pipeline.after(Normalize.pass, foldTwice))

const Row = Schema.Struct({ n: Small, k: Small })
const $ = Path.from(Row)
const rule = Ord.gte($.n, twice(3))

describe('Front.bottomUp', () => {
  const seen: Array<Node.Node> = []
  const count = Front.bottomUp(node => {
    seen.push(node)
    return node
  })

  it('gives back the same term where the rule changes nothing, asking each shared node once', () => {
    const shared = Num.add($.n, 1)
    const term = Path.nodeOf(Num.mul(shared, shared))
    expect(count(term)).toBe(term)
    const sharedNode = Path.nodeOf(shared)
    expect(seen.filter(node => node === sharedNode)).toHaveLength(1)
  })

  it('rewrites children first, so a rule sees what it folded below', () => {
    expect(Front.run(front, Path.nodeOf(twice(twice(4))))).toEqual(Node.Lit({ value: 16 }))
  })

  it('keeps the label of the node it replaced', () => {
    const labelled = Transition.label(Ord.gte($.n, twice(3)), 'enough')
    expect(Front.run(front, Path.nodeOf(labelled)).label).toBe('enough')
  })
})

describe('a front with a language’s own rewrite', () => {
  it('runs it after Normalize, and names it in the front’s identity', () => {
    expect(Pipeline.identity(front)).toBe('metakit.normalize@1->test.foldTwice@1')
    expect(Front.run(front, Path.nodeOf(twice(3)))).toEqual(Node.Lit({ value: 6 }))
    expect(() => Front.standard.pipe(Pipeline.after(foldTwice, foldTwice))).toThrow(
      /does not hold the anchor pass 'test\.foldTwice@1'/,
    )
  })

  it('Compile lowers what it refuses without the front: an expression, a transition, a machine', () => {
    expect(() => Compile.expr(rule)).toThrow(/test\.twice/)
    const compiled = Compile.expr(rule, { front })
    expect(compiled({ n: 6, k: 0 })).toEqual({ ok: true, value: true })
    expect(compiled({ n: 5, k: 0 })).toEqual({ ok: true, value: false })

    const Bump = Transition.make({
      state: Row,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.n, twice(3))],
    })
    expect(() => Compile.transition(Bump)).toThrow(/test\.twice/)
    const step = Compile.transition(Bump, { front })
    expect(step({ n: 0, k: 0 }, {})).toMatchObject({ ok: true, state: { n: 6, k: 0 } })
    const machine = Machine.make({ state: Row, transitions: { Bump } })
    for (const compile of [Compile.machine, Compile.machineClient]) {
      expect(() => compile(machine)).toThrow(/test\.twice/)
      expect(
        compile(machine, { front })({ n: 0, k: 0 }, { _tag: 'Bump', input: {} }),
      ).toMatchObject({ ok: true, state: { n: 6 } })
    }
  })

  it('SQL lowers the rewritten term, after specializing what it knows', () => {
    const options = { dialect: 'sqlite' as const, rowPrefix: Path.root() }
    expect(Result.isFailure(Sql.toWhere(rule, options))).toBe(true)
    expect(Sql.toWhere(rule, { ...options, front })).toEqual(
      Result.succeed({ text: '("n" >= CAST(? AS INTEGER))', params: [6] }),
    )
    expect(Result.getOrThrow(Sql.toValue(twice(3), { ...options, front })).params).toEqual([6])
    // A parameter given in `env` is specialized first, so the rewrite folds what it left.
    const Env = Schema.Struct({ row: Schema.Struct({ n: Small }), k: Small })
    const known = Ord.gte(Path.from(Env).row.n, twice(Path.from(Env).k))
    expect(
      Result.getOrThrow(Sql.toWhere(known, { dialect: 'sqlite', env: { k: 4 }, front })),
    ).toEqual({ text: '("n" >= CAST(? AS INTEGER))', params: [8] })
    const table = sqliteTable('rows', { n: integer('n'), k: integer('k') })
    expect(Result.isFailure(Drizzle.toWhere(rule, table, options))).toBe(true)
    expect(Result.isSuccess(Drizzle.toWhere(rule, table, { ...options, front }))).toBe(true)
  })

  it('SQL’s UPDATE folds a write once it knows the input', () => {
    const Set = Transition.make({
      state: Row,
      input: Schema.Struct({ k: Small }),
      apply: ({ state, input }) => [Transition.set(state.n, twice(input.k))],
    })
    expect(Result.isFailure(Sql.toUpdate('rows', Set, { k: 4 }, { dialect: 'sqlite' }))).toBe(true)
    const update = Result.getOrThrow(
      Sql.toUpdate('rows', Set, { k: 4 }, { dialect: 'sqlite', front }),
    )
    expect(update.params).toContain(8)
    const table = sqliteTable('rows', { n: integer('n'), k: integer('k') })
    expect(Result.isFailure(Drizzle.toUpdate(Set, { k: 4 }, table, { dialect: 'sqlite' }))).toBe(
      true,
    )
    expect(
      Result.isSuccess(Drizzle.toUpdate(Set, { k: 4 }, table, { dialect: 'sqlite', front })),
    ).toBe(true)
  })

  it('SQL’s UPDATE runs a rewrite that reads the input by its place, in text and through Drizzle', () => {
    // `n + k` as `k + n`: once the input is known, `k` is a value and no place to match.
    const inputFirst = Pass.rewrite({
      id: 'test.inputFirst',
      version: 1,
      rewrite: Front.bottomUp(node => {
        if (!Node.$is('Call')(node)) return node
        const [left, right] = node.args
        return left !== undefined &&
          right !== undefined &&
          Node.$is('Path')(right) &&
          right.segments[0] === 'input'
          ? Node.Call({ op: node.op, args: [right, left] })
          : node
      }),
    })
    const options = {
      dialect: 'sqlite' as const,
      front: Front.standard.pipe(Pipeline.after(Normalize.pass, inputFirst)),
    }
    const Add = Transition.make({
      state: Row,
      input: Schema.Struct({ k: Small }),
      apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.k))],
    })
    const turned = '(CAST(? AS INTEGER) + "n")'
    expect(Result.getOrThrow(Sql.toUpdate('rows', Add, { k: 4 }, options)).text).toContain(turned)
    const table = sqliteTable('rows', { n: integer('n'), k: integer('k') })
    const { set } = Result.getOrThrow(Drizzle.toUpdate(Add, { k: 4 }, table, options))
    const [written] = Object.values(set).map(each => drizzleQuery('sqlite', each).text)
    expect(written?.replaceAll('"rows".', '')).toContain(turned)
  })

  it('stored SQL keeps a statement lowered with the front apart from one lowered without', async () => {
    const program = Effect.gen(function* () {
      const options = { dialect: 'sqlite' as const, rowPrefix: Path.root() }
      const first = yield* SqlStored.toWhere(rule, { ...options, front })
      const again = yield* SqlStored.toWhere(rule, { ...options, front })
      const other = yield* Effect.result(SqlStored.toWhere(rule, options))
      return { first, again, other }
    })
    const { first, again, other } = await Effect.runPromise(
      Effect.provide(program, Artifact.EvidenceStore.layerMemory),
    )
    expect(first).toMatchObject({
      sql: { text: '("n" >= CAST(? AS INTEGER))', params: [6] },
      reused: false,
    })
    expect(again.reused).toBe(true)
    expect(Result.isFailure(other)).toBe(true)
  })

  it('the prover proves the rewritten goal and transition', async () => {
    const goal = Ord.lte(twice(3), 6)
    const proofs = await Effect.runPromise(
      Effect.all([
        Prove.invariant(Row, goal),
        Prove.invariant(Row, goal, { front }),
        Prove.transition(
          Row,
          Transition.make({
            state: Row,
            input: Schema.Struct({}),
            apply: ({ state }) => [Transition.set(state.n, twice(50))],
          }),
          { front },
        ),
      ]),
    )
    expect(proofs.map(proof => Verdict.isTrue(proof))).toEqual([false, true, true])
  })

  it('every lowering of the term agrees with evaluating the term it was given', () => {
    const compiled = Compile.expr(rule, { front })
    for (const n of [0, 5, 6, 7, 100]) {
      const env = { n, k: 0 }
      const reference = Expr.evalResult(rule, env, {
        foreign: Operation.implementations(
          't',
          Operation.implement(twice, x => x * 2),
        ),
      })
      expect(compiled(env)).toEqual({ ok: true, value: Result.getOrThrow(reference) })
    }
  })
})
