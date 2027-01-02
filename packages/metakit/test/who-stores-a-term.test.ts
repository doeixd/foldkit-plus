/**
 * Every way a value a term makes is stored at a place, asked of a place that declares nothing. A
 * record made by a Schema that holds an Option or a set would be stored there as the plain value, so
 * each refuses it by name where it is built; before, each stored the Option itself. A place that
 * declares the record holds it as declared. The census at the end names who builds such a write.
 */
import * as Path from '../src/path.js'
import { Option, Result, Schema } from 'effect'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import * as Arr from '@doeixd/metakit/arr'
import { labelled } from '@doeixd/metakit/build'
import * as Eq from '@doeixd/metakit/eq'
import * as Expr from '@doeixd/metakit/expr'
import * as Fn from '@doeixd/metakit/fn'
import * as History from '@doeixd/metakit/history'
import * as Kept from '@doeixd/metakit/kept'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'
import * as Operation from '@doeixd/metakit/operation'
import * as Rec from '@doeixd/metakit/rec'
import * as Sets from '@doeixd/metakit/sets'
import * as Transition from '@doeixd/metakit/transition'
import * as Node from '../src/node.js'
import { madeBy, noteMade } from '../src/madeBy.js'
import { mapNodes, twin } from '../src/nodeWalks.js'

// cast: a door is asked of a Schema chosen as the test runs, which no type of a builder follows
const T: any = Transition
const K: any = Kept
const Op: any = Operation
const A: any = Arr
const Struct: any = Schema.Struct

const Made: any = Struct({ o: Schema.Option(Schema.Int), s: Sets.of(Schema.Int) })
const held = () => ({ o: Option.some(1), s: new Set([2, 1]) })
/** The record every door is given: made of the parts of `from`, by a Schema that holds both. */
const make = (from: any): any => Rec.make(Made, { o: from.o, s: from.s } as any)
const got = (result: any): any => Result.getOrThrow(result)

/** The state a step leaves whose one write is `write`. */
const step = (extra: object, init: object, write: (state: any) => unknown, foreign?: unknown) => {
  const made: any = Transition.make({
    state: Struct({ src: Made, ...extra }),
    input: Struct({}),
    apply: ({ state }: any) => [write(state)],
  } as any)
  return got(T.step(made, { src: held(), ...init }, {}, {}, { foreign })).state
}
const answering = (args: ReadonlyArray<unknown>, returns: unknown, run: unknown) => {
  const op = Op.define({ id: 'test/door', version: 1, args, returns, nulls: 'strict' })
  return [op, Op.implementations('test', Op.implement(op, run))] as const
}
const rowOf = (at: unknown): any => Struct({ id: Schema.String, x: at })
const byId = (row: unknown): any => A.keyed(row, (each: any) => each.id)
const isA = (each: any): any => Eq.is(each.id, 'a')

/** The input or the supplied value an upcast gives an arm that declares `y` as `at`. */
const upcast = (at: unknown, part: 'input' | 'supplied'): any => {
  const State = Struct({ n: Schema.Int })
  const machine = (declared: object): any =>
    Machine.make({
      state: State,
      transitions: {
        Go: Transition.make({
          state: State,
          input: Struct({}),
          supplied: {},
          ...declared,
          apply: ({ state }: any) => [T.set(state.n, 1)],
        } as any),
      },
    } as any)
  const Sent = Struct({ y: at })
  const gives = (env: any) => Rec.make(Sent, { y: make(env.input.src) } as any)
  const moving = (Migration.machine as any)({
    from: machine({ input: Struct({ src: Made }) }),
    to: machine(part === 'input' ? { input: Sent } : { supplied: { y: at } }),
    state: Migration.make({
      from: State,
      to: State,
      transform: ({ from }: any) => Rec.make(State, { n: from.n }),
    } as any),
    commands: ({ from, to }: any) => [
      (Migration.upcast as any)(from.Go, to.Go, {
        input: part === 'input' ? gives : () => Rec.make(Struct({}), {}),
        ...(part === 'supplied' ? { supplied: gives } : {}),
      }),
    ],
  })
  const command = { _tag: 'Sent', arm: 'Go', input: { src: held() }, supplied: {} }
  return got((History.upcastCommand as any)(moving, { n: 0 }, command))[part].y
}

/** The first row a pipeline of a map and a filter gives. */
const piped = (row: unknown, next: unknown): any => {
  const Source = Struct({ id: Schema.String, src: Made })
  const map = K.map(Source, ($: any) => Rec.make(row as any, { id: $.id, x: make($.src) } as any))
  const view =
    next === undefined ? K.pipe(byId(Source), map) : K.pipe(byId(Source), map, K.filter(next, isA))
  const outcome = K.evaluatePipeline(view, [['a', { id: 'a', src: held() }]])
  if (outcome._tag !== 'Value') throw new Error(`refused: ${JSON.stringify(outcome)}`)
  const [first] = outcome.value
  return (Array.isArray(first) ? first[1] : first).x
}

/** What each door stores of the record at a place declared as `at`. */
const doors: Readonly<Record<string, (at: any, first: unknown) => unknown>> = {
  'a declared emit': at => {
    const contract = T.contract({ state: Struct({ src: Made }), input: Struct({}) }).emits(
      Schema.TaggedStruct('Sent', { x: at }),
    )
    const send = contract.implement({
      apply: () => [],
      emits: ({ state }: { state: { src: unknown } }) => [T.emit('Sent', { x: make(state.src) })],
    })
    return got(T.step(send, { src: held() }, {})).emitted[0].x
  },
  'Transition.set': (at, x) => step({ x: at }, { x }, s => T.set(s.x, make(s.src))).x,
  'Transition.set of a field of a record': (at, x) =>
    step({ r: Struct({ x: at }) }, { r: { x } }, s =>
      T.set(s.r, Rec.make(Struct({ x: at }), { x: make(s.src) } as any)),
    ).r.x,
  'Transition.append': at =>
    step({ xs: Schema.Array(at) }, { xs: [] }, s => T.append(s.xs, make(s.src))).xs[0],
  'Transition.insert': at =>
    step({ xs: byId(rowOf(at)) }, { xs: Keyed.make(byId(rowOf(at)), []) }, s =>
      T.insert(s.xs, { id: 'a', x: make(s.src) }),
    ).xs.toArray()[0].x,
  'Transition.patch': (at, x) =>
    step({ xs: byId(rowOf(at)) }, { xs: Keyed.make(byId(rowOf(at)), [{ id: 'a', x }]) }, s =>
      T.patch(s.xs, 'a', () => ({ x: make(s.src) })),
    ).xs.toArray()[0].x,
  'Transition.patchWhere': (at, x) =>
    step({ xs: Schema.Array(rowOf(at)) }, { xs: [{ id: 'a', x }] }, s =>
      T.patchWhere(s.xs, isA, () => ({ x: make(s.src) })),
    ).xs[0].x,
  'Transition.setAt': (at, x) =>
    step({ xs: Schema.Array(at) }, { xs: [x] }, s => T.setAt(s.xs, 0, make(s.src))).xs[0],
  'Transition.setAt of a tuple, at an index computed': (at, x) =>
    step({ xs: Schema.Tuple([at, at]), i: Schema.Int }, { xs: [x, x], i: 1 }, s =>
      T.setAt(s.xs, s.i, make(s.src)),
    ).xs[1],
  'Transition.replace': at => {
    const On = Struct({ _tag: Schema.Literal('On'), x: at })
    const Off = Struct({ _tag: Schema.Literal('Off') })
    return step({ u: Schema.Union([On, Off]) }, { u: { _tag: 'Off' } }, s =>
      T.replace(s.u, On, { x: make(s.src) }),
    ).u.x
  },
  'Transition.combine': (at, x) => {
    const [op, foreign] = answering([at, at], at, (_: unknown, last: unknown) => last)
    return step({ x: at }, { x }, s => T.combine(s.x, op, make(s.src)), foreign).x
  },
  'an element Arr.with writes': (at, x) =>
    step({ xs: Schema.Array(at) }, { xs: [x] }, s => T.set(s.xs, A.with(s.xs, 0, make(s.src))))
      .xs[0],
  'an element picked by Arr.at': (at, x) =>
    step({ x: at }, { x }, s => T.set(s.x, A.at(A.make(Schema.Array(Made), [make(s.src)]), 0))).x,
  'a value Arr.find gives': (at, x) =>
    step({ x: at, ys: Schema.Array(Made) }, { x, ys: [held()] }, s =>
      T.set(
        s.x,
        A.find(s.ys, () => true, make),
      ),
    ).x,
  'a value Arr.the gives': (at, x) =>
    step({ x: at, ys: Schema.Array(Made) }, { x, ys: [held()] }, s =>
      T.set(
        s.x,
        A.the(s.ys, make, () => true),
      ),
    ).x,
  'a field picked by Rec.get': (at, x) =>
    step({ x: at }, { x }, s =>
      T.set(
        s.x,
        (Rec.get as any)(Rec.make(Struct({ m: Made }), { m: make(s.src) } as any), (r: any) => r.m),
      ),
    ).x,
  'Migration.make': at => {
    const From = Struct({ src: Made })
    const To = Struct({ x: at })
    const move = (Migration.make as any)({
      from: From,
      to: To,
      transform: ({ from }: any) => Rec.make(To, { x: make(from.src) } as any),
    })
    return got((Migration.run as any)(move, { src: held() })).x
  },
  'Migration.upcast, the input': at => upcast(at, 'input'),
  'Migration.upcast, a supplied value': at => upcast(at, 'supplied'),
  'Fn.returns': at =>
    got(
      Fn.runChecked((Fn.make as any)({ b: Made }, ({ b }: any) => make(b)).returns(at), {
        b: held(),
      } as never),
    ),
  "an operation's argument": at => {
    let given: unknown
    const [op, foreign] = answering([at], Schema.Boolean, (value: unknown) => {
      given = value
      return true
    })
    step({ x: Schema.Boolean }, { x: false }, s => T.set(s.x, op(make(s.src))), foreign)
    return given
  },
  'the row of a last Kept.map': at => piped(rowOf(at), undefined),
  'the row a Kept.distinct gives the next stage': at => {
    const Source = Struct({ id: Schema.String, src: Made })
    const Next = Struct({ x: at })
    const view = K.pipe(
      byId(Source),
      K.distinct(Source, ($: any) => Rec.make(Struct({ x: Made }), { x: make($.src) } as any)),
      K.filter(Next, () => true),
    )
    const outcome = K.evaluatePipeline(view, [['a', { id: 'a', src: held() }]])
    if (outcome._tag !== 'Value') throw new Error(`refused: ${JSON.stringify(outcome)}`)
    return outcome.value[0]
  },
  'the row a Kept.map gives the next stage': at => piped(rowOf(Made), rowOf(at)),
}

/** The door that takes no Option wherever it goes. */
const takesNone = 'the row a Kept.distinct gives the next stage'

describe('a record that holds an Option and a set, made by a term', () => {
  it.each(Object.entries(doors))('is refused at a place that declares nothing: %s', (_, stores) => {
    expect(() => stores(Schema.Unknown, 0)).toThrow(
      /\[metakit\] .*declares "o" of it an Option, and the place it goes to declares nothing there/,
    )
  })
  const holding = Object.entries(doors).filter(([door]) => door !== takesNone)
  it('is refused by a distinct wherever it goes, since it compares scalars', () => {
    expect(() => doors[takesNone]!(Made, 0)).toThrow('expected a scalar')
  })
  it.each(holding)('is held where its place declares it: %s', (_, stores) => {
    expect(stores(Made, { o: Option.none(), s: new Set() })).toStrictEqual(held())
  })
  it('gives the field of its own read alone, which is no part of it', () => {
    const { x } = step({ x: Schema.Unknown }, { x: 0 }, s =>
      T.set(
        s.x,
        (Rec.get as any)(make(s.src), (r: any) => r.o),
      ),
    )
    expect(x).toBe(1)
  })
})

describe('a record made again by a rewrite', () => {
  const rewrites: Readonly<Record<string, (node: Node.Node) => Node.Node>> = {
    'under a label': node => labelled(node, 'answer'),
    'as another node': twin,
    'with another field': node =>
      mapNodes(node, each => (Node.$is('Path')(each) ? Node.Lit({ value: null }) : each)),
  }
  it.each(Object.entries(rewrites))('is still what its Schema made: %s', (_, by) => {
    expect(() =>
      step({ x: Schema.Unknown }, { x: 0 }, s =>
        T.set(s.x, Expr.fromNode(by(Path.nodeOf(make(s.src))))),
      ),
    ).toThrow('declares nothing there')
  })
  it('is still what its Schema made where a rewrite gives another plain term for it', () => {
    const plain = Path.nodeOf(Expr.opaque({}, () => held()))
    noteMade(plain, Made.ast)
    const moved = Node.rewriteReads(
      read => read,
      () => Path.nodeOf(Expr.opaque({}, () => held())) as Node.Opaque,
    )(plain)
    expect(moved).not.toBe(plain)
    expect(madeBy(moved)).toBe(Made.ast)
  })
})

/**
 * Every module that asks for the plan a term is stored by, and the doors above that stand for it; or,
 * with none, why it stores nothing a term of an author makes. It finds a plan by the name of the
 * function that gives one, so it does not see a plan handed on under another name, nor one the
 * lowering prints (`compileMigration.ts` is here for its own call; a page of a step has none).
 */
const plans: Readonly<Record<string, ReadonlyArray<string> | string>> = {
  'bundleSlots.ts': 'what a null stores, for a reader of an artifact',
  'compileMigration.ts': ['Migration.make'],
  'fnRun.ts': ['Fn.returns'],
  'keptReceive.ts': [
    'the row of a last Kept.map',
    'the row a Kept.map gives the next stage',
    takesNone,
  ],
  'migrationCarried.ts': ['Migration.make', 'Migration.upcast, the input'],
  'migrationMachine.ts': ['Migration.upcast, the input', 'Migration.upcast, a supplied value'],
  'migrationMake.ts': ['Migration.make'],
  'path.ts': 'puts a value of the host at a path, which no term gave',
  'prove/transition.ts': 'the prover, of a transition its builder asked already',
  'receiver.ts': 'a value a caller sends, which no term gave',
  'sameDuties.ts': 'what a null stores, of two versions of one transition',
  'sqlStatements.ts': ['Transition.set', 'Transition.append'],
  'storesExactly.ts': 'whether a value is stored as it is, for the prover',
  'transitionAssemble.ts': Object.keys(doors).filter(name => name.startsWith('Transition.')),
  'transitionDestination.ts': ['a declared emit'],
}

it('is every module that asks for the plan a term is stored by', () => {
  const src = join(import.meta.dirname, '../src')
  const asks =
    /\b(?:writePlanOf|holdPlanOf|destinationPlanOf|resultPlanOf|receiverPlanOf|nullPlanOf)\(/
  const found = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .map(file => file.replaceAll('\\', '/'))
    .filter(file => file.endsWith('.ts') && file !== 'writeHoldsOf.ts')
    .filter(file =>
      asks.test(readFileSync(join(src, file), 'utf8').replace(/^ *(?:\*|\/\/).*$/gm, '')),
    )
  expect(found.sort()).toEqual(Object.keys(plans).sort())
  const named = Object.values(plans).flatMap(by => (typeof by === 'string' ? [] : by))
  expect(named.filter(name => !(name in doors))).toEqual([])
})
