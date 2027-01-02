/**
 * A part of a term this copy of MetaKit did not make (an operator copied by a
 * spread, one from a second installed copy) is refused in one sentence: its
 * name is the real one's and its functions need not be. No node is made of
 * one, and what no constructor gave is no node: no term or node holds it, and
 * a reader over nodes answers with the refusal, so none runs such a part.
 */
import { describedPath } from '../src/build.js'
import { Effect, Option, Predicate, Result, Schema, SchemaAST } from 'effect'
import { beforeEach, describe, expect, it } from 'vitest'
import * as Artifact from '../src/artifact.js'
import * as Build from '../src/build.js'
import * as Conformance from '../src/conformance.js'
import * as Fn from '../src/fn.js'
import { Path, Arr, Expr, Node, Num, Ord, Rec, Sets } from '../src/index.js'
import { madeAs } from '../src/made.js'
import * as Operation from '../src/operation.js'
import { Path as rawPath, type PathParts } from '../src/nodeTree.js'
import { NodeKey } from '../src/term.js'
import { labelled, mapNodes } from '../src/nodeWalks.js'
import { folds } from '../src/ops/folds.js'
import * as Front from '../src/passes/front.js'
import * as FrontDefinition from '../src/passes/frontDefinition.js'
import * as Pass from '../src/passes/pass.js'
import * as Pipeline from '../src/passes/pipeline.js'
import * as Relation from '../src/relation.js'
import * as Transition from '../src/transition.js'
import * as Verdict from '../src/verdict.js'

const { coreOps, wrap } = Build

const says = (part: string) =>
  `${part} this copy of MetaKit did not make: data that carries its mark, a copy of it, or one another copy of @doeixd/metakit made (is it installed or loaded twice?)`

let ran = 0
const run = () => {
  ran += 1
  return true
}
beforeEach(() => {
  ran = 0
})

const one = Node.Lit({ value: 1 })
const args = [one, Node.Lit({ value: 2 })]
const x = describedPath({ segments: ['x'], ast: Option.some(Schema.Int.ast) })
const less = coreOps['ord.lt']
const Plus = Operation.define({
  id: 'made.plus',
  args: [Schema.Int, Schema.Int],
  returns: Schema.Int,
  claims: { commutative: true, associative: true, identity: { value: 0, side: 'both' } },
})
const overList = {
  over: Node.RowsOver.List({ list: Node.Lit({ value: [1] }) }),
  where: Option.none(),
  value: Option.some(one),
  set: [],
  binder: Node.binder(),
}

/** A binder whose slot is read as another each time; the cast stands for code the checker does not see. */
const handBinder = {
  get slot() {
    run()
    return Symbol('element')
  },
} as never

/** What makes a node of each part a node can hold that MetaKit makes, and the sentence that refuses it. */
const unmade: ReadonlyArray<readonly [string, () => Node.Node, string]> = [
  [
    'a core operator',
    () => Node.Call({ op: { ...less, evaluate: run }, args }),
    says('the operator "ord.lt"'),
  ],
  [
    'a core operator over a read, which a law would decide',
    () => Node.Call({ op: { ...coreOps['eq.is'], evaluate: run }, args: [x, x] }),
    says('the operator "eq.is"'),
  ],
  [
    'a core operator over a read and null, which is null whatever the read holds',
    () => Node.Call({ op: { ...less, evaluate: run }, args: [x, Node.Lit({ value: null })] }),
    says('the operator "ord.lt"'),
  ],
  [
    'an operator that takes its argument nodes too',
    () => Node.Call({ op: Object.assign({ ...less }, { evaluateRows: run }), args }),
    says('the operator "ord.lt"'),
  ],
  [
    'an operator with a rule for what is partly known',
    () =>
      Node.Call({ op: { ...less, partial: () => Option.some({ value: run() }) }, args: [x, one] }),
    says('the operator "ord.lt"'),
  ],
  [
    'a custom operation',
    () => Node.Call({ op: { ...Plus.descriptor }, args }),
    says('the operator "made.plus@1"'),
  ],
  [
    'the operation of a reduce',
    () => Node.Rows({ ...overList, fold: folds.reduce, op: { ...Plus.descriptor } }),
    says('the operator "made.plus@1"'),
  ],
  [
    'a fold',
    () => Node.Rows({ ...overList, fold: { ...folds.sum, evaluate: run } }),
    says('the fold "sum"'),
  ],
  [
    'the binder of a fold',
    () => Node.Rows({ ...overList, fold: folds.sum, binder: handBinder }),
    says('a binder'),
  ],
  [
    'the binder a path names',
    () =>
      Node.Path({ segments: ['n'], ast: Option.none(), bound: { ...overList.binder } as never }),
    says('a binder'),
  ],
]

const refused = (detail: string) => ({ reason: 'unsupported', detail })

/** Every function of `@doeixd/metakit/build` that reads a node and answers for it, and its answer's refusal. */
const readers: Readonly<Record<string, (node: Node.Node) => unknown>> = {
  evalNode: node => Build.evalNode(node, {}),
  evaluateWith: node => Build.evaluateWith()(node, {}, 'term'),
  judgeNode: node =>
    Verdict.match<Node.Refusal, unknown>(Build.judgeNode(node, {}), {
      True: () => 'true',
      False: ({ witness }) => Option.getOrUndefined(witness),
      Unknown: () => 'unknown',
    }),
  settleNode: node =>
    Build.Settled.$match(Build.settleNode(node, {}), {
      Known: ({ value }) => value,
      Open: () => 'open',
    }),
  residualizeNode: node => Build.residualizeNode(node, {}),
}

const thrownBy = (run: () => unknown) => Effect.runSync(Effect.flip(Effect.try(run))).cause

describe.each(unmade)('%s MetaKit did not make', (_, make, detail) => {
  it('is in no node', () => {
    expect(thrownBy(make)).toMatchObject(refused(detail))
    expect(ran).toBe(0)
  })
})

describe('a binder MetaKit did not make', () => {
  it.each<readonly [string, () => unknown]>([
    ['held', () => Node.held({}, handBinder)],
    ['element', () => Node.element({}, handBinder)],
    ['withEach', () => Node.withEach({}, 1, handBinder)],
  ])('Node.%s reads no slot of it', (_, read) => {
    expect(thrownBy(read)).toMatchObject(refused(says('a binder')))
    expect(ran).toBe(0)
  })
})

/** No entry publishes the raw constructor, so every maker of a path rests on what it asks. */
describe('the raw constructor of a path', () => {
  const ast = Option.some(Schema.Int.ast)
  const plan = { positions: ['storage', 'storage'], terminal: 'declared' }
  const whole = { segments: ['n'], ast: Option.none() }
  // cast: each stands for code the checker does not see
  const made = (parts: unknown) => () => rawPath(parts as PathParts)

  it.each<readonly [string, object]>([
    ['segments shaped like a list', { segments: { 0: 'n', length: 1 } }],
    ['a segment that is no text', { segments: [{ toString: run }] }],
    ['segments with a hole', { segments: new Array(1) }],
    ['a copy of a Schema AST', { ast: Option.some({ ...Schema.Int.ast }) }],
    ['a Schema AST in no Option', { ast: Schema.Int.ast }],
    ['a copy of a binder', { bound: { ...overList.binder } }],
    ['a root of a copied Schema AST', { root: { ast: { ...Schema.Int.ast }, at: ['n'] } }],
    ['a root at no list', { root: { ast: Schema.Int.ast, at: 'n' } }],
    ['a read plan too short', { forms: { ...plan, positions: ['storage'] } }],
    ['a read plan of an unknown form', { forms: { ...plan, positions: ['storage', run] } }],
    ['a read plan of an unknown end', { forms: { ...plan, terminal: 'other' } }],
    [
      'a converting read of a Schema no reader made',
      { ast, forms: { ...plan, terminal: 'logical' } },
    ],
    ['a label that is no text', { label: { toString: run } }],
  ])('refuses %s', (_, part) => {
    expect(made(whole)()).toMatchObject({ _tag: 'Path', segments: ['n'] })
    expect(thrownBy(made({ ...whole, ...part }))).toSatisfy(Node.isRefusal)
    expect(ran).toBe(0)
  })

  it('reads each part once, so what it asked about is what it holds', () => {
    const asked: Record<string, number> = {}
    const honest: Record<string, unknown> = { ...whole, ast, label: 'first', forms: plan }
    const parts = new Proxy(honest, {
      get: (held, key) => {
        const name = String(key)
        asked[name] = (asked[name] ?? 0) + 1
        return asked[name] === 1 ? held[name] : run
      },
    })
    expect(made(parts)()).toMatchObject({ segments: ['n'], ast, label: 'first', forms: plan })
    expect(asked).toEqual({ segments: 1, ast: 1, bound: 1, root: 1, label: 1, forms: 1 })
    expect(ran).toBe(0)
  })
})

const forged = says('a node')
const call = Node.Call({ op: less, args })

/** Nodes no constructor gave; each cast stands for code the checker does not see. */
const copies: ReadonlyArray<readonly [string, Node.Node]> = [
  ['a copy of a node', { ...call } as unknown as Node.Node],
  [
    'a copy of a node round an operator of its own',
    { ...call, op: { ...less, evaluate: run } } as unknown as Node.Node,
  ],
  ['a node written by hand', { _tag: 'Lit', value: true } as unknown as Node.Node],
  ['a node that inherits from one', Object.create(call) as Node.Node],
  ['a structured clone of a node', structuredClone<Node.Node>(one)],
  ['a proxy of a node', new Proxy<Node.Node>(call, {})],
  [
    "a frozen object of a node's prototype and properties",
    Object.freeze(
      Object.create(Object.getPrototypeOf(call), Object.getOwnPropertyDescriptors(call)),
    ) as Node.Node,
  ],
  ['a copy of a node under the node itself', Object.setPrototypeOf({ ...call }, call) as Node.Node],
]

describe.each(copies)('%s', (_, node) => {
  it.each<[string, () => unknown]>([
    ['term', () => wrap(node)],
    ['call', () => Node.Call({ op: less, args: [one, node] })],
    ['condition', () => Node.If({ cond: node, then: one, otherwise: one })],
    ['branch', () => Node.If({ cond: one, then: node, otherwise: one })],
    ['other branch', () => Node.If({ cond: one, then: one, otherwise: node })],
    ['choice', () => Node.Match({ on: node, cases: [], otherwise: Option.some(one) })],
    ['case', () => Node.Match({ on: x, cases: [['a', node]], otherwise: Option.none() })],
    ['last case', () => Node.Match({ on: x, cases: [], otherwise: Option.some(node) })],
    [
      'list a fold reads',
      () => Node.Rows({ ...overList, fold: folds.sum, over: Node.RowsOver.List({ list: node }) }),
    ],
    ['test of a fold', () => Node.Rows({ ...overList, fold: folds.sum, where: Option.some(node) })],
    [
      'value of a fold',
      () => Node.Rows({ ...overList, fold: folds.sum, value: Option.some(node) }),
    ],
    ['write of a fold', () => Node.Rows({ ...overList, fold: folds.patch, set: [['a', node]] })],
    ['labelled node', () => labelled(node, 'a')],
    ['rewritten call', () => mapNodes(call, () => node)],
    [
      'rewritten condition',
      () => mapNodes(Node.If({ cond: one, then: one, otherwise: one }), () => node),
    ],
    [
      'rewritten case',
      () =>
        mapNodes(Node.Match({ on: x, cases: [['a', one]], otherwise: Option.none() }), held =>
          held === one ? node : held,
        ),
    ],
    [
      'rewritten list of a fold',
      () =>
        Node.mapRows(
          Node.Rows({ ...overList, fold: folds.sum }),
          () => node,
          held => held,
        ),
    ],
    [
      'rewritten fold',
      () =>
        Node.mapRows(
          Node.Rows({ ...overList, fold: folds.sum }),
          held => held,
          () => node,
        ),
    ],
  ])('is in no %s', (_place, make) => {
    expect(thrownBy(make)).toMatchObject(refused(forged))
    expect(ran).toBe(0)
  })

  it('has no key', () => {
    expect(() => Node.key(node)).toThrow(forged)
  })

  it.each(Object.entries(readers))('is refused by %s', (_name, read) => {
    const answer = read(node)
    expect(
      Node.$is('Lit')(answer as Node.Node) ? (answer as Node.Lit).value : answer,
    ).toMatchObject(refused(forged))
    expect(ran).toBe(0)
  })
})

describe('the readers of nodes', () => {
  it('are all asked above', () => {
    // What answers for no value: the paths a node reads, and what gives a node or throws.
    const answersNothing = ['readsOfNode', 'toNode', 'ownNode', 'scalarNode']
    const named = Object.keys(Build).filter(name => /Node$|^evaluateWith$/.test(name))
    expect(named.filter(name => !answersNothing.includes(name)).sort()).toEqual(
      Object.keys(readers).sort(),
    )
  })

  it('that apply an operator refuse one MetaKit did not make', () => {
    const called = Object.assign({ ...less }, { evaluateRows: run })
    const table = Operation.implementations(
      'made',
      Operation.implement(Plus, () => Number(run())),
    )
    for (const op of [called, { ...less, evaluate: run }])
      expect(Build.applyCallOp(op, [1, 2], args)).toMatchObject(
        refused(says('the operator "ord.lt"')),
      )
    expect(Build.applyForeign({ ...Plus.descriptor }, [1, 2], table)).toMatchObject(
      refused(says('the operator "made.plus@1"')),
    )
    expect(ran).toBe(0)
  })
})

describe('a copied operator', () => {
  it('is refused by the conformance check, whose readers would all agree by refusing it', () => {
    expect(() => Conformance.checkOpSoundness({ ...less })).toThrow(
      `[metakit] checkOpSoundness: ${says('the operator "ord.lt"')}`,
    )
  })
})

describe('what MetaKit made', () => {
  it('of an operation, holds the arguments that were checked, whatever the list says of itself', () => {
    const given = Object.assign([Schema.Int], { slice: run, map: run, [Symbol.iterator]: run })
    const { descriptor } = Operation.define({
      id: 'made.once',
      args: given,
      returns: Schema.Int,
    })
    expect(ran).toBe(0)
    expect(descriptor.args).toEqual([Schema.Int])
    expect(descriptor.checkArgs).toHaveLength(1)
    expect(Object.isFrozen(descriptor.args)).toBe(true)
  })

  it('is every operator its modules publish', () => {
    // Read from the modules, so an operator nobody listed here is asked too.
    const modules = import.meta.glob<Record<string, unknown>>('../src/ops/*.ts', { eager: true })
    const published = Object.entries(modules).flatMap(([file, module]) =>
      Object.entries(module)
        .filter(([, part]) => Predicate.isObject(part) && 'evaluate' in part && 'nulls' in part)
        .map(([name, op]) => ({ name: `${file} ${name}`, op })),
    )
    const all = [...published, ...Object.entries(coreOps).map(([name, op]) => ({ name, op }))]
    expect(all.filter(({ op }) => madeAs(op) !== 'op').map(({ name }) => name)).toEqual([])
    expect(new Set(published.map(({ op }) => op))).toEqual(new Set(Object.values(coreOps)))
  })

  it('cannot be changed afterwards', () => {
    for (const op of Object.values(coreOps)) expect(Object.isFrozen(op)).toBe(true)
    const { descriptor } = Plus
    for (const level of [descriptor, descriptor.args, descriptor.checkArgs, descriptor.checkResult])
      expect(Object.isFrozen(level)).toBe(true)
  })

  it('cannot be changed in any part of a definition it carries', () => {
    const { definition } = Operation.derived({
      id: 'made.next',
      definition: Fn.make({ a: Schema.Int }, ({ a }) => Num.add(a, 1))
        .where(({ a }) => Ord.gt(a, 0))
        .returns(Schema.Int)
        .ensures(({ result }) => Ord.gt(result, 0)),
      args: p => [p.a],
    }).descriptor
    const open: Array<string> = []
    const seen = new Set<unknown>()
    const walk = (part: unknown, at: string): void => {
      // What Effect made (a Schema, its AST) is not the operation's to freeze.
      if (typeof part !== 'object' || part === null || SchemaAST.isAST(part) || seen.has(part))
        return
      seen.add(part)
      if (!Object.isFrozen(part)) open.push(at)
      for (const [key, held] of Object.entries(part)) walk(held, `${at}.${key}`)
    }
    walk(definition, 'definition')
    expect(open).toEqual([])
    expect(seen.size).toBeGreaterThan(10)
  })

  it('keeps its key and its artifact', async () => {
    const term = wrap<unknown, unknown>(Node.Call({ op: less, args }))
    expect(Node.key(Path.nodeOf(term))).toBe('ord.lt(number:1,number:2)')
    await expect(Effect.runPromise(Artifact.encodeExpr(term))).resolves.toBeDefined()
  })
})

it('no name of a field carries code, so a literal that does is refused', () => {
  const key = Symbol.for('metakit/Rec.keyedHold')
  const fields = Object.defineProperty(['tags'], key, { value: { hold: run } })
  expect(() => Node.Lit({ value: fields })).toThrow('a literal must be data')
  expect(() => Node.Lit({ value: { [key]: true, nested: [run] } })).toThrow(
    'a literal must be data',
  )
  expect(ran).toBe(0)
})

describe('what is read of an operation’s spec', () => {
  it('is read once, so what is checked is what is held', () => {
    const reads: Array<PropertyKey> = []
    const counted = <A extends object>(spec: A): A =>
      new Proxy(spec, {
        get: (target, key, receiver) => {
          reads.push(key)
          return Reflect.get(target, key, receiver)
        },
      })
    Operation.define(
      counted({
        id: 'made.flip',
        version: 2,
        args: [Schema.Number],
        returns: Schema.Number,
        nulls: 'strict',
        claims: {},
      } as const),
    )
    expect(reads.sort()).toEqual(['args', 'claims', 'id', 'nulls', 'returns', 'version'])

    reads.length = 0
    const same = Operation.define(
      counted({
        id: 'made.same',
        version: 2,
        nulls: 'strict',
        over: <A extends Schema.Top>(of: A) => ({ args: [of], returns: of }),
      } as const),
    )
    same(Schema.Int)
    same(Schema.String)
    expect(reads.sort()).toEqual(['id', 'nulls', 'over', 'version'])

    reads.length = 0
    Operation.derived(
      counted({
        id: 'made.next',
        definition: Fn.make({ a: Schema.Int }, ({ a }) => Num.add(a, 1)).returns(Schema.Int),
        args: (p: { readonly a: Expr.Expr<never, number> }) => [p.a] as const,
        foreign: Operation.implementations('none'),
      }) as never,
    )
    expect(reads.length).toBe(new Set(reads).size)
    // Its `foreign` is an option, read by its descriptor: `option-takers.test.ts` counts it.
    expect(reads).toContain('definition')
  })

  it('names no operation MetaKit did not make in a claim', () => {
    // cast: a copy of an operation is a type error
    const copied = { descriptor: { ...Plus.descriptor } } as never
    const spec = { id: 'made.undone', args: [Schema.Int], returns: Schema.Int } as const
    const refusal = says('the operator "made.plus@1"')
    expect(() =>
      Operation.define({
        ...spec,
        args: [Schema.Int, Schema.Int],
        claims: { invertible: { inverse: copied } },
      }),
    ).toThrow(refusal)
    expect(() => Operation.define({ ...spec, claims: { retraction: { of: copied } } })).toThrow(
      refusal,
    )
  })
})

describe('a fold whose terms are each given again', () => {
  it('is one MetaKit made', () => {
    const node = Path.nodeOf(Arr.sum(Expr.lit([1]), each => each))
    if (!Node.$is('Rows')(node)) throw new Error('a sum is a fold')
    const same = (part: Node.Node) => part
    expect(Node.mapRows(node, same, same)).toMatchObject({ _tag: 'Rows' })
    // cast: a copy of a node is a type error
    expect(() => Node.mapRows({ ...node } as Node.Rows, same, same)).toThrow(says('a node'))
  })
})

describe('a term handed to a front', () => {
  it('is one MetaKit made', () => {
    // cast: a term written by hand is a type error
    const hand = { node: Node.Lit({ value: -0 }) } as never
    expect(() => Front.expr(Front.standard, hand)).toThrow('did not make')
  })
})

describe('a transition is made of terms MetaKit made, and none of them changes after', () => {
  const setPositive = Transition.make({
    state: Schema.Struct({ n: Schema.Int }),
    input: Schema.Struct({ v: Schema.Int }),
    when: ({ input }) => Num.gt(input.v, 0),
    apply: ({ state, input }) => [Transition.set(state.n, input.v)],
    emits: ({ input }) => [Transition.emit('Set', { to: input.v }, { when: Num.gt(input.v, 1) })],
    ensures: ({ next }) => Num.gt(next.n, 0),
  })
  const guard = Path.nodeOf(setPositive.when)
  const stepsBelowZero = () => Result.isSuccess(Transition.step(setPositive, { n: 0 }, { v: -5 }))
  // cast: a term written by hand is a type error
  const hand = { node: { _tag: 'Lit', value: true } } as never

  it.each<[string, () => void]>([
    ['a literal of its guard', () => Object.assign(Reflect.get(guard, 'args')[1], { value: -100 })],
    ['an argument of its guard', () => Object.assign(Reflect.get(guard, 'args'), { 1: one })],
    [
      'the Schema a path in a write was read by',
      () =>
        Object.assign(Reflect.get(Path.nodeOf(setPositive.writes[0]!.value), 'ast'), {
          value: Schema.Any.ast,
        }),
    ],
    ['the node of its guard', () => Object.assign(setPositive.when, { [NodeKey]: one })],
  ])('assigning %s throws, and the step refuses what it refused', (_, assign) => {
    expect(assign).toThrow(TypeError)
    expect(stepsBelowZero()).toBe(false)
  })

  it('a front whose rewrite gives a node written by hand is refused, so none can be changed later', () => {
    const swapped = Pipeline.start(
      Pass.rewrite({
        id: 'test/hand',
        version: 1,
        // cast: a rewrite that gives what no constructor made
        rewrite: (node: Node.Node) =>
          node === guard ? (hand as { readonly node: Node.Node }).node : node,
      }),
    )
    expect(() => FrontDefinition.transition(swapped, setPositive)).toThrow(says('a node'))
  })

  const [write] = setPositive.writes
  const [emitted] = setPositive.emits
  // cast: a copy of a node is a type error
  const copied = { ...one } as Node.Lit
  it.each<[string, Partial<typeof setPositive>]>([
    ['guard', { when: hand }],
    ['write', { writes: [{ ...write!, value: hand }] }],
    ['postcondition', { ensures: Option.some(hand) }],
    ['emitted field', { emits: [{ ...emitted!, fields: [['to', copied]] }] }],
    ['condition of an emit', { emits: [{ ...emitted!, when: Option.some(copied) }] }],
  ])('Transition.assemble refuses a %s written by hand', (_, part) => {
    expect(() => Transition.assemble({ ...setPositive })).not.toThrow()
    expect(() => Transition.assemble({ ...setPositive, ...part })).toThrow('did not make')
  })
})

describe('a relation MetaKit did not make', () => {
  const Team = Schema.Struct({ id: Schema.String })
  const members = Relation.define({
    name: 'members',
    from: Schema.Struct({ team: Schema.String }),
    to: Team,
    by: member => member.team,
    key: team => team.id,
  })

  it('cannot be changed once a term holds it: its rows are found by its slot at each read', () => {
    expect(() => Object.assign(members, { slot: Symbol('other') })).toThrow(TypeError)
    expect(() => Array.prototype.push.call(members.by, 'other')).toThrow(TypeError)
  })

  it.each<[string, object]>([
    ['a copy', { ...members }],
    ['one written by hand', { name: 'members', slot: members.slot }],
  ])('is refused where a fold is made: %s', (_, relation) => {
    const over = Node.RowsOver.Related({
      of: one,
      relation: relation as Node.RelationRef, // cast: what no caller with types can hand it
    })
    expect(() => Node.Rows({ ...overList, fold: folds.count, over })).toThrow(
      says('the relation "members"'),
    )
  })
})
