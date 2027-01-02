/**
 * W12 item 19, fixture four: a shared DAG. One term, a sum, is built once and
 * used in three places of a predicate; a doubling chain uses each level twice;
 * and a term that refuses unless a branch is inactive is shared by two
 * branches. Each is held against the same term built as a tree, where every
 * use is a fresh copy: no reader may answer differently for sharing, the
 * artifact codec writes each distinct node once, and no reader may evaluate a
 * shared term the branch it sits in did not take (a hoisted `risky` would
 * refuse rows the reference answers).
 */
import { Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Node, Num, Ord, Path } from '@doeixd/metakit'
import * as Sql from '@doeixd/metakit/sql'
import {
  asSqlValue,
  codecRoundTrip,
  contradictions,
  expectJsAgrees,
  inMemoryAgreement,
  jsReader,
  proofs,
  reference,
  rowOf,
  sqlWorld,
  type Dialect,
  type SqlWorld,
} from './support/crossReaders.js'

const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))
const Env = Schema.Struct({ a: Small, b: Small })
type Env = typeof Env.Type

/** Each term built twice: with `shared` a subterm is built once and every use is that node, without it a fresh copy. */
const build = (shared: boolean) => {
  const reuse = <T>(make: () => T): (() => T) => {
    if (!shared) return make
    const once = make()
    return () => once
  }
  const dag = Expr.in(Env.fields, ({ a, b }) => {
    const total = reuse(() => Num.add(a, b))
    return Bool.and(Ord.gt(total(), 0), Ord.lt(Num.mul(total(), total()), 100))
  })
  const value = Expr.in(Env.fields, ({ a, b }) => {
    const total = reuse(() => Num.add(a, b))
    return Num.add(Num.mul(total(), total()), total())
  })
  // Each level used twice: 2^8 uses of `a` as a tree, nine nodes as a DAG.
  const chain = Expr.in(Env.fields, ({ a }) => {
    const level = (depth: number): Expr.ExprInput<Env, number | null> => {
      if (depth === 0) return a
      const below = reuse(() => level(depth - 1))
      return Num.add(below(), below())
    }
    return level(8)
  })
  // `risky` refuses unless `a` is 0, and each `when` takes it only where `a` is.
  const lazy = Expr.in(Env.fields, ({ a, b }) => {
    const risky = reuse(() => Num.sub(Num.add(a, Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER))
    return Num.add(
      Expr.when(Eq.is(a, 0), { then: risky(), else: Num.add(b, 1) }),
      Expr.when(Ord.gt(a, 0), { then: Num.add(b, 1), else: risky() }),
    )
  })
  return { dag, value, chain, lazy }
}
const shared = build(true)
const tree = build(false)
/** One term by name, as the readers take it: any answer. */
const at = (built: typeof shared, name: keyof typeof shared): Expr.Expr<Env, unknown> => built[name]
const names = Object.keys(shared) as ReadonlyArray<keyof typeof shared>

const samples: ReadonlyArray<Env> = [
  { a: 0, b: 0 },
  { a: 0, b: 3 },
  { a: 1, b: 0 },
  { a: 3, b: 4 },
  { a: 5, b: 5 },
  { a: 1000, b: 1000 },
  // From the wire: past the safe integers, where the sum is refused.
  // cast: a number the Schema's bounds do not admit
  { a: Number.MAX_SAFE_INTEGER, b: 1 } as never,
]

const results = {
  dag: Schema.Boolean,
  value: Schema.Number,
  chain: Schema.Number,
  lazy: Schema.Number,
}

/** How many places of `root` hold the very node `target`. */
const uses = (root: Node.Node, target: Node.Node): number =>
  (root === target ? 1 : 0) +
  (Node.$is('Call')(root)
    ? root.args.reduce((sum, arg) => sum + uses(arg, target), 0)
    : Node.$is('If')(root)
      ? uses(root.cond, target) + uses(root.then, target) + uses(root.otherwise, target)
      : 0)

/** The first operand of the first comparison of `dag`: its `a + b`. */
const total = (dag: Expr.Expr<Env, unknown>): Node.Node => {
  const conjunction = Path.nodeOf(dag)
  if (!Node.$is('Call')(conjunction)) throw new Error('dag is a conjunction')
  const comparison = conjunction.args[0]!
  if (!Node.$is('Call')(comparison)) throw new Error('dag opens with a comparison')
  return comparison.args[0]!
}

describe('a shared term is one node used in several places', () => {
  it('the shared build holds one node three times, the tree three nodes once each', () => {
    expect(uses(Path.nodeOf(shared.dag), total(shared.dag))).toBe(3)
    expect(uses(Path.nodeOf(tree.dag), total(tree.dag))).toBe(1)
  })
})

describe('a shared term is answered as the same term built as a tree', () => {
  it.each(names)('%s: the reference is unmoved by sharing, and tells the samples apart', name => {
    const answers = samples.map(sample => reference(at(shared, name), sample))
    expect(answers).toEqual(samples.map(sample => reference(at(tree, name), sample)))
    expect(new Set(answers.map(answer => JSON.stringify(answer))).size).toBeGreaterThan(2)
  })

  it('a branch that is not taken is not evaluated: `risky` refuses wherever a > 0, and no row is refused', () => {
    const answers = samples.map(sample => reference(shared.lazy, sample))
    expect(answers.some(Node.isRefusal)).toBe(false)
    expect(answers).toEqual([0, 0, 2, 10, 12, 2002, 4])
  })

  it.each(names)('%s: prepared and partial evaluation', async name => {
    await inMemoryAgreement(at(shared, name), samples)
  })

  it.each(names)('%s: JavaScript, which does not hoist what a branch holds', name => {
    const compiled = jsReader(at(shared, name))
    if (Result.isFailure(compiled)) throw compiled.failure
    expectJsAgrees(at(shared, name), compiled.success, samples)
  })
})

describe('a shared term on SQL', () => {
  let world: SqlWorld
  beforeAll(async () => {
    world = await sqlWorld(
      { a: 'int', b: 'int' },
      samples.map(sample => rowOf(sample)),
    )
  }, 60_000)
  afterAll(() => world.close())

  const dialects: ReadonlyArray<Dialect> = ['postgres', 'sqlite']
  const columns = { rowPrefix: Path.root() }

  it.each(dialects)(
    'lowers to the text the tree lowers to, and answers as the reference, on %s',
    async dialect => {
      for (const name of names.filter(name => name !== 'dag')) {
        const lowered = Sql.toValue(at(shared, name), { dialect, ...columns })
        if (Result.isFailure(lowered)) throw lowered.failure
        const twin = Sql.toValue(at(tree, name), { dialect, ...columns })
        if (Result.isFailure(twin)) throw twin.failure
        expect(lowered.success, name).toEqual(twin.success)
        expect(await world.values(dialect, lowered.success), name).toEqual(
          samples.map(sample => asSqlValue(reference(at(shared, name), sample))),
        )
      }
    },
  )

  it.each(dialects)('keeps the rows of a shared predicate, on %s', async dialect => {
    const lowered = Sql.toWhere(shared.dag, { dialect, ...columns })
    if (Result.isFailure(lowered)) throw lowered.failure
    const kept = samples.flatMap((sample, index) =>
      reference(shared.dag, sample) === true ? [`r${String(index).padStart(3, '0')}`] : [],
    )
    expect(kept.length).toBeGreaterThan(0)
    expect(kept.length).toBeLessThan(samples.length)
    expect(await world.keeps(dialect, lowered.success)).toEqual(kept)
  })
})

describe('a shared term under the abstract checker and the solver', () => {
  const $ = Path.forSchema(Env)
  const sum = Num.add($.a, $.b)
  const goals = {
    // 2t >= t for t >= 0: true of every value of the Schema.
    doubled: Ord.gte(Num.add(sum, sum), sum),
    // False wherever t > 0.
    shrunk: Ord.lt(Num.add(sum, sum), sum),
  }

  it.each(Object.keys(goals) as ReadonlyArray<keyof typeof goals>)(
    '%s: no verdict contradicts the reference',
    async name => {
      const { abstract, z3 } = await proofs(Env, goals[name])
      const named = samples.slice(0, 6)
      expect(contradictions(Env, abstract, goals[name], named)).toEqual([])
      expect(contradictions(Env, z3, goals[name], named)).toEqual([])
      expect([abstract._tag, z3._tag]).toEqual(
        name === 'doubled' ? ['True', 'True'] : ['False', 'False'],
      )
    },
  )
})

describe('a shared term through the codec', () => {
  it.each(names)('%s: the fingerprint, the printing and the answers survive', async name => {
    await codecRoundTrip(at(shared, name), { env: Env.fields, result: results[name] }, samples)
  })

  it.each(names)(
    '%s: sharing leaves the fingerprint and the table as the tree has them',
    async name => {
      const decode = { env: Env.fields, result: results[name] }
      const one = await codecRoundTrip(at(shared, name), decode, samples)
      const other = await codecRoundTrip(at(tree, name), decode, samples)
      expect(one).toEqual(other)
    },
  )

  it('writes the doubling chain, 255 uses of a read, as nine nodes', async () => {
    const { nodes } = await codecRoundTrip(
      shared.chain,
      { env: Env.fields, result: Schema.Number },
      samples,
    )
    expect(nodes).toBe(9)
    expect(reference(shared.chain, { a: 3, b: 0 })).toBe(3 * 256)
  })
})
