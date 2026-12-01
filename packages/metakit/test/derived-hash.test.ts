/**
 * W4 step C3 (K17): a call to a derived operation holds that operation's
 * definition hash, so a changed body changes the hash of every caller.
 */
import { createHash } from 'node:crypto'
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Null, Num, Ord, type Expression } from '../src/index.js'
import * as Artifact from '../src/artifact.js'
import { wrap } from '../src/build.js'
import * as Fn from '../src/fn.js'
import * as Interpreter from '../src/interpreter.js'
import * as Node from '../src/node.js'
import * as Operation from '../src/operation.js'
import * as Tooling from '../src/tooling.js'
import * as Transition from '../src/transition.js'

const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(effect)
const failureOf = <A, E>(effect: Effect.Effect<A, E>): Promise<E> =>
  Effect.runPromise(Effect.flip(effect))

// The rule of `docs/semantics.md` ("Content hashes"), written again without the module.
const recompute = (tag: string, canonicalPayload: string): string =>
  `sha256:${createHash('sha256')
    .update(`[${JSON.stringify(tag)},${canonicalPayload}]`, 'utf8')
    .digest('hex')}`
const INT = '{"_tag":"Number","checks":[{"id":"effect/schema/isInt","payload":null}]}'
const tree = async (expr: Expression<never, unknown>) =>
  Result.getOrThrow(Artifact.canonicalJson(await run(Artifact.encodeExpr(expr))))

const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))

const taxOf = (
  options: {
    readonly version?: 1 | 2
    readonly param?: Schema.Int
    readonly nulls?: 'strict' | 'own'
    readonly floor?: number
    readonly rate?: number
  } = {},
) => {
  const definition = Fn.params({ x: options.param ?? Schema.Int })
    .where(({ x }) => Ord.gte(x, options.floor ?? 0))
    .returns(Schema.Int)
    .body(({ x }) => Num.mul(x, options.rate ?? 2))
  return Operation.derived({
    id: 'test.tax',
    version: options.version ?? 1,
    definition,
    args: p => [p.x],
    nulls: options.nulls ?? 'strict',
  })
}
type Tax = ReturnType<typeof taxOf>

const totalOf = (tax: Tax) =>
  Operation.derived({
    id: 'test.total',
    version: 1,
    definition: Fn.make({ y: Schema.Int }, ({ y }) => Num.add(y, Null.coalesce(tax(y), 0))).returns(
      Schema.Int,
    ),
    args: p => [p.y],
  })

const Row = { p: Schema.Int }
const Counter = Schema.Struct({ n: Schema.Int })

/** The fingerprint of each kind of caller of `tax`: an expression, one through `test.total`, a transition. */
const callers = async (tax: Tax) => {
  const total = totalOf(tax)
  const bump = Transition.make({
    state: Counter,
    input: Schema.Struct({}),
    when: ({ state }) => Ord.lt(state.n, 9),
    apply: ({ state }) => [Transition.set(state.n, Null.coalesce(tax(state.n), 0))],
  })
  const index = await run(Tooling.makeIndex([Tooling.Definition.transition('Counter.bump', bump)]))
  const info = await run(index.definition('Counter.bump'))
  return {
    direct: await run(Artifact.fingerprint(Expr.in(Row, ({ p }) => tax(p)))),
    throughTotal: await run(Artifact.fingerprint(Expr.in(Row, ({ p }) => total(p)))),
    total: await run(Artifact.operationFingerprint(total)),
    transition: Option.getOrThrow(info.fingerprint),
  }
}

/** Whether each caller's hash differs between `a` and `b`. */
const changed = async (a: Tax, b: Tax) => {
  const [before, after] = [await callers(a), await callers(b)]
  return {
    direct: before.direct !== after.direct,
    throughTotal: before.throughTotal !== after.throughTotal,
    total: before.total !== after.total,
    transition: before.transition !== after.transition,
  }
}
const all = { direct: true, throughTotal: true, total: true, transition: true }

describe('a call holds the definition hash of the derived operation it calls (K17)', () => {
  it('changes the hash of every caller, direct and through another derived operation, when the body changes', async () => {
    expect(await changed(taxOf(), taxOf({ rate: 3 }))).toEqual(all)
  })

  it('gives one body built twice one hash, and every caller one hash', async () => {
    expect(await run(Artifact.operationFingerprint(taxOf()))).toBe(
      await run(Artifact.operationFingerprint(taxOf())),
    )
    expect(await callers(taxOf())).toEqual(await callers(taxOf()))
  })

  it.each([
    ['a parameter interface', { param: Small }],
    ['the null rule', { nulls: 'own' }],
    ['a where clause', { floor: 1 }],
  ] as const)('changes the operation hash and every caller when %s changes', async (_, change) => {
    expect(await run(Artifact.operationFingerprint(taxOf(change)))).not.toBe(
      await run(Artifact.operationFingerprint(taxOf())),
    )
    expect(await changed(taxOf(), taxOf(change))).toEqual(all)
  })

  it('changes the operation hash when only an intermediate check of a composed function changes', async () => {
    const double = Fn.make({ x: Schema.Int }, ({ x }) => Num.mul(x, 2)).returns(Schema.Int)
    const composed = (param: Schema.Int) => {
      const definition = Fn.compose(
        double,
        Fn.make({ y: param }, ({ y }) => Num.add(y, 1)).returns(Schema.Int),
      )
      return Operation.derived({ id: 'test.composed', version: 1, definition, args: p => [p.x] })
    }
    const [loose, tight] = [composed(Schema.Int), composed(Small)]
    // The two differ only in the check of `double`'s result against the second function's parameter.
    expect(tight.definition.body.node).toEqual(loose.definition.body.node)
    expect(tight.definition.whereClauses).toEqual(loose.definition.whereClauses)
    expect(await run(Artifact.operationFingerprint(tight))).not.toBe(
      await run(Artifact.operationFingerprint(loose)),
    )
  })

  it('changes a caller when only the version moves, and keeps the operation hash, which names nothing', async () => {
    expect(await run(Artifact.operationFingerprint(taxOf({ version: 2 })))).toBe(
      await run(Artifact.operationFingerprint(taxOf())),
    )
    expect((await changed(taxOf(), taxOf({ version: 2 }))).direct).toBe(true)
  })
})

describe('the hash a consumer outside the repository recomputes (docs/semantics.md)', () => {
  it('writes the operation hash and the call that holds it, and an encoded call as a leaf', async () => {
    const tax = Operation.derived({
      id: 'test.double',
      version: 1,
      definition: Fn.make({ x: Schema.Int }, ({ x }) => Num.mul(x, 2)).returns(Schema.Int),
      args: p => [p.x],
    })
    const body = await tree(tax.definition.body)
    const operation = recompute(
      'metakit/operation@1',
      `{"body":{"artifact":${body},"calls":[],"reads":[${INT}]},"nulls":"strict","obligations":[],"params":[["x",${INT}]],"result":${INT},"where":[]}`,
    )
    expect(await run(Artifact.operationFingerprint(tax))).toBe(operation)

    const caller = Expr.in(Row, ({ p }) => tax(p))
    const callerTree = await tree(caller)
    expect(await run(Artifact.fingerprint(caller))).toBe(
      recompute(
        'metakit/expr@3',
        `{"artifact":${callerTree},"calls":["${operation}"],"reads":[${INT}]}`,
      ),
    )
    expect(await run(Artifact.fingerprint(await run(Artifact.encodeExpr(caller))))).toBe(
      recompute('metakit/expr@3', `{"artifact":${callerTree},"calls":[null],"reads":[null]}`),
    )
  })

  it('writes a primitive call as a named leaf, whatever derived operations exist', async () => {
    const scale = Operation.define({
      id: 'test.tax',
      version: 1,
      args: [Schema.Int],
      returns: Schema.Int,
    })
    const caller = Expr.in(Row, ({ p }) => scale(p))
    const expected = recompute(
      'metakit/expr@3',
      `{"artifact":${await tree(caller)},"calls":[null],"reads":[${INT}]}`,
    )
    expect(await run(Artifact.fingerprint(caller))).toBe(expected)
    taxOf({ rate: 7 })
    expect(await run(Artifact.fingerprint(caller))).toBe(expected)
  })

  it("lists calls in the order their operation appears in the canonical text: a call's args before its op", async () => {
    const tax = taxOf()
    const total = totalOf(tax)
    const [taxHash, totalHash] = [
      await run(Artifact.operationFingerprint(tax)),
      await run(Artifact.operationFingerprint(total)),
    ]
    const caller = Expr.in(Row, ({ p }) => total(tax(p)))
    expect(await run(Artifact.fingerprint(caller))).toBe(
      recompute(
        'metakit/expr@3',
        `{"artifact":${await tree(caller)},"calls":["${taxHash}","${totalHash}"],"reads":[${INT}]}`,
      ),
    )
  })
})

describe('a definition that reaches itself', () => {
  // Built by hand: `Operation.derived` cannot name an operation before it exists.
  const loop: Node.ForeignOp = {
    _tag: 'Foreign',
    id: 'test.loop',
    version: 1,
    returns: 'number',
    nulls: 'strict',
    claims: {},
    get definition(): Node.ForeignDefinition {
      return {
        params: [],
        result: Schema.Int,
        where: [],
        obligations: [],
        body: Node.Call({ op: loop, args: [] }),
        ensures: [],
      }
    },
  }
  const caller = wrap<never, number>(Node.Call({ op: loop, args: [] }))

  it('is a typed Unhashable naming the cycle, never a stack overflow', async () => {
    expect(await failureOf(Artifact.fingerprint(caller))).toMatchObject({
      _tag: 'Unhashable',
      reason: 'cycle',
      detail: 'a definition calls itself: test.loop@1 -> test.loop@1',
    })
  })

  it('reads as no hash in a prepared plan', async () => {
    const plan = await run(Interpreter.prepare(caller))
    expect(Option.isNone(plan.fingerprint)).toBe(true)
  })
})
