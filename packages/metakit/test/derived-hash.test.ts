/**
 * W4 step C3 (K17): a call to a derived operation holds that operation's
 * definition hash, so a changed body changes the hash of every caller.
 */
import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Path, Expr, Opt, Num, Ord } from '../src/index.js'
import * as Artifact from '../src/artifact.js'
import { wrap } from '../src/build.js'
import * as Fn from '../src/fn.js'
import * as Interpreter from '../src/interpreter.js'
import * as Kit from '../src/kit.js'
import { made } from '../src/made.js'
import * as Node from '../src/node.js'
import * as Operation from '../src/operation.js'
import * as Tooling from '../src/tooling.js'
import * as Transition from '../src/transition.js'
// The rule of `docs/semantics.md` ("Content hashes"), written again without the module.
import { recompute, rootHash } from './support/nodeHash.js'

const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(effect)
const failureOf = <A, E>(effect: Effect.Effect<A, E>): Promise<E> =>
  Effect.runPromise(Effect.flip(effect))

const INT = '{"_tag":"Number","checks":[{"id":"effect/schema/isInt","payload":null}]}'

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
    definition: Fn.make({ y: Schema.Int }, ({ y }) => Num.add(y, Opt.getOrElse(tax(y), 0))).returns(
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
    apply: ({ state }) => [Transition.set(state.n, Opt.getOrElse(tax(state.n), 0))],
  })
  const CounterRefs = Kit.refs('Counter', { bump })
  const index = await run(Tooling.makeIndex([Tooling.Definition.transition(CounterRefs.bump)]))
  const info = await run(index.definition(CounterRefs.bump))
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
    expect(Path.nodeOf(tight.definition.body)).toEqual(Path.nodeOf(loose.definition.body))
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
  const P = recompute(
    'metakit/expr@4',
    `{"_tag":"Path","forms":["storage","exact"],"read":${INT},"segments":["p"]}`,
  )
  const call = (id: string, calls: string, ...args: ReadonlyArray<string>) =>
    recompute(
      'metakit/expr@4',
      `{"_tag":"Call","args":[${args.map(arg => `"${arg}"`).join(',')}],"calls":"${calls}","op":{"_tag":"Foreign","id":"${id}","version":1}}`,
    )

  it('writes the operation hash, the call node that holds it, and the artifact that carries it', async () => {
    const tax = Operation.derived({
      id: 'test.double',
      version: 1,
      definition: Fn.make({ x: Schema.Int }, ({ x }) => Num.mul(x, 2)).returns(Schema.Int),
      args: p => [p.x],
    })
    const body = rootHash(await run(Artifact.encodeExpr(tax.definition.body)))
    const operation = recompute(
      'metakit/operation@2',
      `{"body":"${body}","nulls":"strict","obligations":[],"params":[["x",${INT}]],"result":${INT},"where":[]}`,
    )
    expect(await run(Artifact.operationFingerprint(tax))).toBe(operation)

    const caller = Expr.in(Row, ({ p }) => tax(p))
    expect(await run(Artifact.fingerprint(caller))).toBe(call('test.double', operation, P))
    // An artifact carries each path's interface and each call's meaning, so it has the expression's hash.
    expect(await run(Artifact.fingerprint(await run(Artifact.encodeExpr(caller))))).toBe(
      call('test.double', operation, P),
    )
  })

  // K38: a primitive's call holds the hash of its declared signature.
  it('writes a primitive call with its signature hash, whatever derived operations exist', async () => {
    const primitive = (arg: Schema.Top) =>
      Operation.define({ id: 'test.tax', version: 1, args: [arg], returns: Schema.Int })
    const scale = primitive(Schema.Int)
    const caller = Expr.in(Row, ({ p }) => scale(p))
    const signature = recompute('metakit/signature@1', `{"args":[${INT}],"result":${INT}}`)
    expect(await run(Artifact.fingerprint(caller))).toBe(call('test.tax', signature, P))
    taxOf({ rate: 7 })
    expect(await run(Artifact.fingerprint(caller))).toBe(call('test.tax', signature, P))
    const narrower = primitive(Small)
    expect(await run(Artifact.fingerprint(Expr.in(Row, ({ p }) => narrower(p))))).not.toBe(
      call('test.tax', signature, P),
    )
  })

  it('holds each callee hash in its own call node, so a nested call holds both', async () => {
    const tax = taxOf()
    const total = totalOf(tax)
    const [taxHash, totalHash] = [
      await run(Artifact.operationFingerprint(tax)),
      await run(Artifact.operationFingerprint(total)),
    ]
    const caller = Expr.in(Row, ({ p }) => total(tax(p)))
    expect(await run(Artifact.fingerprint(caller))).toBe(
      call('test.total', totalHash, call('test.tax', taxHash, P)),
    )
  })
})

describe('a definition that reaches itself', () => {
  // Recorded by hand: `Operation.derived` cannot name an operation before it exists.
  const loop: Node.ForeignOp = made<Node.ForeignOp>('op', {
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
  })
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
