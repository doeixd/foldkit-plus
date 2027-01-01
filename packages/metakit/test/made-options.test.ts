/**
 * A table of implementations or a rewrite policy this copy of MetaKit did not
 * make is refused in one sentence by every reader that takes one, and none runs
 * a function it holds. A reader that took such a table for an empty one would
 * answer for a table nobody gave it.
 */
import { Option, Result, Schema } from 'effect'
import { beforeEach, describe, expect, it } from 'vitest'
import * as Build from '../src/build.js'
import { Arr, Expr, Node, Path, Transition } from '../src/index.js'
import * as Interpreter from '../src/interpreter.js'
import * as Language from '../src/language.js'
import * as Operation from '../src/operation.js'
import * as Pairs from '../src/pairs.js'
import * as Verdict from '../src/verdict.js'

const says = (part: string) =>
  `${part} this copy of MetaKit did not make: data that carries its mark, a copy of it, or one another copy of @doeixd/metakit made (is it installed or loaded twice?)`
const noTable = says('the table of implementations')
const noPolicy = says('the rewrite policy')

let ran = 0
const run = () => {
  ran += 1
  return Option.some({ value: true })
}
beforeEach(() => {
  ran = 0
})

const Larger = Operation.define({
  id: 'given.larger',
  args: [Schema.Int, Schema.Int],
  returns: Schema.Int,
  claims: { commutative: true, associative: true, identity: { value: 0, side: 'both' } },
})
const table = Operation.implementations(
  'made',
  Operation.implement(Larger, (a, b) => {
    ran += 1
    return Math.max(a, b)
  }),
)
const State = Schema.Struct({ n: Schema.Int, all: Schema.Array(Schema.Int) })
const $ = Path.from(State)
const state = { n: 1, all: [1, 2] }
const term = Larger($.n, 2)
const reduced = Arr.reduce($.all, Larger, each => each)

const { trusted } = Expr.RewritePolicy
const policy: Expr.ForeignRewritePolicy = {
  ...trusted,
  applies: () => run() !== undefined,
  rewrite: run,
  callCannotRefuse: () => run() !== undefined,
}

const refusalOf = (answer: unknown): unknown =>
  Node.$is('Lit')(answer as Node.Node) ? (answer as Node.Lit).value : answer

/** Every function of `@doeixd/metakit/build` that reads a node with a table, and the refusal it answers. */
const withTable: Readonly<
  Record<string, (node: Node.Node, foreign: Node.ForeignImplementations) => unknown>
> = {
  evalNode: (node, foreign) => Build.evalNode(node, state, foreign),
  evaluateWith: (node, foreign) => Build.evaluateWith(foreign)(node, state, 'term'),
  judgeNode: (node, foreign) => judged(node, foreign),
  settleNode: (node, foreign) => settled(node, foreign),
  residualizeNode: (node, foreign) => Build.residualizeNode(node, state, foreign),
}

const judged = (
  node: Node.Node,
  foreign?: Node.ForeignImplementations,
  rewritePolicy?: Expr.ForeignRewritePolicy,
) =>
  Verdict.match<Node.Refusal, unknown>(Build.judgeNode(node, state, foreign, rewritePolicy), {
    True: () => 'true',
    False: ({ witness }) => Option.getOrUndefined(witness),
    Unknown: () => 'unknown',
  })

const settled = (
  node: Node.Node,
  foreign?: Node.ForeignImplementations,
  rewritePolicy?: Expr.ForeignRewritePolicy,
) =>
  Build.Settled.$match(Build.settleNode(node, state, foreign, rewritePolicy), {
    Known: ({ value }) => value,
    Open: () => 'open',
  })

describe('a table MetaKit did not make', () => {
  const copy = { ...table }

  it.each(Object.entries(withTable))('is refused by %s, whatever the term holds', (_, read) => {
    for (const node of [Path.nodeOf(term), Path.nodeOf(reduced), Node.Lit({ value: 1 })])
      expect(refusalOf(read(node, copy))).toMatchObject({ reason: 'unsupported', detail: noTable })
    expect(ran).toBe(0)
  })

  it('is refused by what checks a language, whether or not it has operations', () => {
    const none = Language.make({})
    expect(() => Language.complete(none, copy)).toThrow(noTable)
    expect(() => Language.complete(Language.make({ size: { Larger } }), copy)).toThrow(noTable)
    for (const each of [Expr.lit(1), term])
      expect(() => Language.readiness(each, { _tag: 'js', foreign: copy })).toThrow(noTable)
  })

  it('is refused by a backend, given an allowlist or none', () => {
    expect(() => Interpreter.makeMemoryBackend({ foreign: copy })).toThrow(noTable)
    expect(() =>
      Interpreter.makeMemoryBackend({ foreign: copy, allowlist: [Larger.descriptor] }),
    ).toThrow(noTable)
  })
})

describe('a rewrite policy MetaKit did not make', () => {
  it('is refused by every reader over nodes that takes one, and none of its functions run', () => {
    const answers = [
      judged(Path.nodeOf(term), table, policy),
      settled(Path.nodeOf(term), table, policy),
      refusalOf(Build.residualizeNode(Path.nodeOf(term), {}, table, policy)),
    ]
    for (const answer of answers)
      expect(answer).toMatchObject({ reason: 'unsupported', detail: noPolicy })
    expect(ran).toBe(0)
  })
})

describe('what a made table gives out', () => {
  it('is a copy: a change of it changes no table', () => {
    for (const of of [table, Operation.implementations('none')]) {
      const { entries } = Operation.implementationsMeta(of)
      const before = entries.size
      ;(entries as Map<string, unknown>).set('given.other@1', {})
      expect(Operation.implementationsMeta(of).entries.size).toBe(before)
    }
  })
})

describe('Operation.restrict', () => {
  const first = <S extends Schema.Codec<number> | Schema.Codec<string>>(of: S) =>
    Operation.define({ id: 'given.first', args: [of, of], returns: of })
  const [ofInt, ofText] = [first(Schema.Int), first(Schema.String)]
  const firsts = Operation.implementations(
    'firsts',
    Operation.implement(ofInt, x => x),
  )

  it('keeps an operation listed beside another of its id and version, in either order', () => {
    for (const listed of [
      [ofInt, ofText],
      [ofText, ofInt],
    ])
      expect(Object.keys(Operation.restrict(firsts, listed))).toEqual(['given.first@1'])
    expect(Object.keys(Operation.restrict(firsts, [ofText]))).toEqual([])
  })
})

describe('whether two transitions commute', () => {
  const add = Transition.make({
    state: State,
    input: Schema.Struct({ by: Schema.Int }),
    apply: ({ state: s, input }) => [Transition.combine(s.n, Larger, input.by)],
  })

  it('is asked under options read once, and never through a getter', () => {
    const reads: Array<string> = []
    const options = new Proxy(
      { foreign: table, rewritePolicy: trusted },
      {
        getOwnPropertyDescriptor: (target, key) => {
          reads.push(String(key))
          return Reflect.getOwnPropertyDescriptor(target, key)
        },
        get: (_, key) => {
          throw new Error(`read ${String(key)}`)
        },
      },
    )
    for (const ask of [
      () => Pairs.commutes(add, add, options),
      () => Pairs.idempotent(add, options),
    ]) {
      reads.length = 0
      ask()
      expect(reads).toEqual(['foreign', 'rewritePolicy'])
    }
  })

  it('is not decided under a table or a policy MetaKit did not make', () => {
    for (const [options, detail] of [
      [{ foreign: { ...table }, rewritePolicy: trusted }, noTable],
      [{ foreign: table, rewritePolicy: policy }, noPolicy],
    ] as const) {
      expect(Pairs.commutes(add, add, options)).toMatchObject({ reason: detail })
      expect(Pairs.idempotent(add, options)).toMatchObject({ reason: detail })
    }
    expect(ran).toBe(0)
  })
})
