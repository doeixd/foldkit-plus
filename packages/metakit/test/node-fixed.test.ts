import { Effect, Equal, Option, Schema, SchemaAST } from 'effect'
import { describe, expect, test } from 'vitest'
import * as Artifact from '../src/artifact.js'
import { describedPath, wrap } from '../src/build.js'
import { Arr, Bool, Eq, Expr, Node, Num, Ord, patchFold, Path } from '../src/index.js'
import { labelled, mapNodes } from '../src/nodeWalks.js'
import * as Operation from '../src/operation.js'
import * as Relation from '../src/relation.js'
import * as Transition from '../src/transition.js'

const State = Schema.Struct({
  n: Schema.Int,
  xs: Schema.Array(Schema.Int),
  kind: Schema.Literals(['a', 'b']),
})
const $ = Path.from(State)
const state: typeof State.Type = { n: 1, xs: [1, 2], kind: 'a' }

const fingerprint = (term: Parameters<typeof Artifact.fingerprint>[0]) =>
  Effect.runPromise(Artifact.fingerprint(term))

/**
 * Every object a node holds, its operator, its fold and its relation included.
 * Not a Schema (of a relation, of a custom operation), nor the AST a path
 * holds: Effect made it and the caller may hold it too. Nor a function.
 */
const partsOf = (node: Node.Node): ReadonlyArray<object> => {
  const out: Array<object> = []
  const visit = (value: unknown): void => {
    if (
      typeof value !== 'object' ||
      value === null ||
      SchemaAST.isAST(value) ||
      Schema.isSchema(value) ||
      out.includes(value)
    )
      return
    out.push(value)
    for (const key of Reflect.ownKeys(value)) visit(Reflect.get(value, key))
  }
  visit(node)
  return out
}

describe('a term does not change after it is made, so what a reader remembers of it stays true', () => {
  test('a list given as a literal is the caller’s to change, and the term keeps what it was given', async () => {
    const list = [{ at: [1] }]
    const term = Expr.lit(list)
    const before = await fingerprint(term)
    list[0]!.at.push(2)
    list.push({ at: [] })
    expect(Expr.evaluate(term, {})).toEqual([{ at: [1] }])
    expect(await fingerprint(term)).toBe(before)
    expect(await fingerprint(Expr.lit(list))).not.toBe(before)
  })

  test('an answer read off a literal is frozen, so changing it cannot change the term', () => {
    const term = Expr.lit([[1]])
    const answer = Expr.evaluate(term, {})
    expect(() => Array.prototype.push.call(answer, [2])).toThrow(TypeError)
    expect(() => Array.prototype.push.call(answer?.[0], 2)).toThrow(TypeError)
    expect(Expr.evaluate(term, {})).toEqual([[1]])
  })

  test('what is checked of a literal is what it holds: a value that answers well only the second time is refused', () => {
    let asked = 0
    const late = new Proxy(
      { a: 1 },
      {
        getOwnPropertyDescriptor: (target, key) => {
          const found = Reflect.getOwnPropertyDescriptor(target, key)
          return found && { ...found, value: asked++ === 0 ? undefined : 1 }
        },
      },
    )
    expect(() => Expr.lit(late)).toThrow('a literal must be')
  })

  test.each([
    ['one place', (part: object) => [part]],
    ['many places of one list', (part: object) => Array.from({ length: 40 }, () => part)],
    ['places at different depths', (part: object) => [part, { a: part }, [[{ b: [part] }]]]],
    [
      'a list held twice that holds it twice',
      (part: object) => {
        const pair = [part, part]
        return [pair, pair]
      },
    ],
  ])('a part a literal holds at %s is read once and stays one object', (_, hold) => {
    let asked = 0
    const part = new Proxy(
      { a: 1 },
      {
        getOwnPropertyDescriptor: (target, key) => {
          asked++
          return Reflect.getOwnPropertyDescriptor(target, key)
        },
      },
    )
    const held = new Set<unknown>()
    const visit = (value: unknown): void => {
      if (typeof value !== 'object' || value === null) return
      if (Object.hasOwn(value, 'a') && Reflect.get(value, 'a') === 1) held.add(value)
      else Object.values(value).forEach(visit)
    }
    const node = Path.nodeOf(wrap(Node.Lit({ value: hold(part) })))
    if (Node.$is('Lit')(node)) visit(node.value)
    const reads = asked
    wrap(Node.Lit({ value: [part] }))
    // As often as where it is held once.
    expect(reads).toBe(asked - reads)
    expect(held.size).toBe(1)
    expect(held.has(part)).toBe(false)
  })

  test('a path’s node is fixed when the path is made, before any term holds it', () => {
    // A path of its own: one a term already holds was fixed with the term.
    const { n } = Path.from(Schema.Struct({ n: Schema.Int }))
    expect(Object.isFrozen(Path.nodeOf(n))).toBe(true)
  })

  test('a literal is read once: a value that answers twice is held as it first answered', () => {
    let asked = 0
    const twice = new Proxy(
      { a: 0 },
      {
        getOwnPropertyDescriptor: (target, key) => {
          const found = Reflect.getOwnPropertyDescriptor(target, key)
          return found && { ...found, value: ++asked }
        },
      },
    )
    const term = Expr.lit(twice)
    expect([Expr.evaluate(term, {}), Expr.evaluate(term, {})]).toEqual([{ a: 1 }, { a: 1 }])
  })

  test('a literal one of whose fields cannot be read is refused', () => {
    const hostile = new Proxy(
      { a: 0, b: 0 },
      {
        getOwnPropertyDescriptor: (target, key) => {
          if (key === 'b') throw new Error('no reading')
          return Reflect.getOwnPropertyDescriptor(target, key)
        },
      },
    )
    expect(() => Expr.lit(hostile)).toThrow('a literal must be data that can be read once')
  })

  test.each<[string, unknown, string]>([
    ['a date', new Date(0), 'must be a number, boolean, string, null'],
    ['a function', () => 1, 'must be a number, boolean, string, null'],
    ['a field named by a symbol', { [Symbol('s')]: 1 }, 'a literal must'],
  ])('a literal a caller writes does not hold %s, at any depth', (_, value, says) => {
    for (const held of [value, [value], { a: value }])
      expect(() => Expr.lit(held as never)).toThrow(says)
  })

  test('an operator over scalars takes no list, record or copy of a term', () => {
    for (const held of [[1], { a: 1 }, undefined])
      expect(() => Num.add($.n, held as never)).toThrow('a literal here must be a number')
    expect(() => Num.add($.n, { ...Expr.lit(1) } as never)).toThrow('did not make')
  })

  test('a value no copy reads is refused by `Expr.lit` and by `wrap`', () => {
    const run = () => 1
    const held = [run]
    for (const value of [
      held,
      {
        get a() {
          return 1
        },
      },
      Array(1),
    ])
      expect(() => Expr.lit(value as never)).toThrow('[metakit] a literal must be')
    expect(() => wrap(Node.Lit({ value: held }))).toThrow('read once and copied')
  })

  test('a date a hand-built literal holds is named by its identity, so no answer speaks of its time', async () => {
    const date = new Date(0)
    const term = wrap(Node.Lit({ value: [date] }))
    expect(Node.key(Path.nodeOf(term))).not.toBe(
      Node.key(Path.nodeOf(wrap(Node.Lit({ value: [new Date(0)] })))),
    )
    await expect(fingerprint(term)).rejects.toThrow()
  })

  test('terms specialized from one state are equal, a date in it included', () => {
    const from = Path.from(Schema.Struct({ at: Schema.Date }))
    const held = { at: new Date(0) }
    const specialized = (given: typeof held) => Expr.specialize(from.at, given).expr
    expect(Equal.equals(specialized(held), specialized(held))).toBe(true)
    expect(Equal.equals(specialized(held), specialized({ at: new Date(0) }))).toBe(false)
  })

  // Known entry (W12 item 80): once evaluation hands out a copy, this fails and the entry goes.
  test('evaluation gives out the very date a specialized term holds', () => {
    const from = Path.from(Schema.Struct({ at: Schema.Date }))
    const held = { at: new Date(0) }
    const { expr } = Expr.specialize(from.at, held)
    expect(Expr.evaluate(expr, held)).toBe(held.at)
  })

  test('a list a literal holds is held by the next as it is, not copied again', () => {
    const held = Expr.evaluate(Expr.lit([{ a: 1 }]), {})
    expect(Expr.evaluate(wrap(Node.Lit({ value: held })), {})).toBe(held)
  })

  test('a term specialized from a state does not follow the state', () => {
    const held = { n: 1, xs: [1, 2], kind: 'a' as const }
    const { expr } = Expr.specialize($.xs, held)
    held.xs.push(3)
    expect(Expr.evaluate(expr, held)).toEqual([1, 2])
  })

  test('a list a node was made of stays the caller’s to change, and the node keeps what it was given', () => {
    const args: Array<Node.Node> = [Path.nodeOf($.n), Node.Lit({ value: 1 })]
    const term = wrap(Node.Call({ op: Num.addOp, args }))
    args[1] = Node.Lit({ value: 100 })
    expect(Expr.evaluate(term, state)).toBe(2)
  })

  const nested = (depth: number): Node.Node => {
    let node: Node.Node = Node.Lit({ value: 1 })
    for (let i = 0; i < depth; i++) node = Node.Call({ op: Num.negOp, args: [node] })
    return node
  }

  test('a tree of any depth is made with no stack of its own', () => {
    expect(Object.isFrozen(Path.nodeOf(wrap(nested(200_000))))).toBe(true)
  })

  test('a node cannot come to hold itself', () => {
    const args: Array<Node.Node> = []
    const call = Node.Call({ op: Num.negOp, args })
    args.push(call)
    expect(call.args).toEqual([])
  })

  test('a label is given to a node of its own, which cannot be changed either', () => {
    const term = Ord.gt($.n, 0)
    const named = Transition.label(term, 'positive')
    expect(Path.nodeOf(named).label).toBe('positive')
    expect(Path.nodeOf(term).label).toBeUndefined()
    expect(partsOf(Path.nodeOf(named)).filter(part => !Object.isFrozen(part))).toEqual([])
    // Held by another node, as only a node MetaKit made is.
    expect(Expr.evaluate(Bool.not(named), state)).toBe(false)
  })

  test('a term larger than any fingerprint takes is made and evaluated', () => {
    const above = Expr.all(...Array.from({ length: 3_000 }, (_, i) => Ord.gt($.n, -i)))
    expect(Expr.evaluate(above, { n: 1 } as never)).toBe(true)
    expect(Expr.evaluate(above, { n: 0 } as never)).toBe(false)
  })

  const uncopied: Array<[string, () => unknown]> = [
    ['a hole', () => [1, , 3]],
    [
      'a list that holds itself',
      () => {
        const list: Array<unknown> = []
        list.push(list)
        return list
      },
    ],
    [
      'an accessor',
      () => ({
        get a() {
          return 1
        },
      }),
    ],
    ['a frozen list round a list with a hole', () => Object.freeze([[1, , 3]])],
    [
      'a list that names its positions something else',
      () =>
        new Proxy([1], {
          ownKeys: () => ['a', 'length'],
          getOwnPropertyDescriptor: (target, key) =>
            Reflect.getOwnPropertyDescriptor(target, key === 'a' ? 0 : key),
        }),
    ],
    ['a list with a property of its own', () => Object.assign([1], { a: 2 })],
    ['a list of a class of its own', () => new (class extends Array<number> {})()],
    [
      'a hidden property',
      () => Object.defineProperty({ a: 1 }, 'b', { value: 2, enumerable: false }),
    ],
    [
      'a list nested past the stack',
      () => {
        let list: unknown = 1
        for (let i = 0; i < 100_000; i++) list = [list]
        return list
      },
    ],
  ]
  test.each(uncopied)(
    'a hand-built literal of %s is refused: it could change after',
    (_, value) => {
      expect(() => Node.Lit({ value: value() })).toThrow(/read once and copied|contain itself/)
      expect(() => Expr.lit(value() as never)).toThrow('[metakit] a literal')
    },
  )

  test('a literal nests to a stated depth', () => {
    const nest = (depth: number): unknown => {
      let list: unknown = 1
      for (let i = 0; i < depth; i++) list = [list]
      return list
    }
    expect(() => Expr.lit(nest(128) as never)).not.toThrow()
    expect(() => Expr.lit(nest(129) as never)).toThrow('more than 128 deep')
    // A part held at two places counts at the deeper one, whichever is read first.
    const part = nest(100)
    const deeper = (levels: number): unknown => (levels === 0 ? part : [deeper(levels - 1)])
    expect(() => Expr.lit([part, deeper(27)] as never)).not.toThrow()
    expect(() => Expr.lit([part, deeper(28)] as never)).toThrow('more than 128 deep')
  })

  /** Nodes given what they hold by hand. */
  const Team = Schema.Struct({ id: Schema.String })
  const Member = Schema.Struct({ team: Schema.String })
  const members = Relation.define({
    name: 'members',
    from: Member,
    to: Team,
    by: member => member.team,
    key: team => team.id,
  })
  const Twice = Operation.define({ id: 'fixed.twice', args: [Schema.Int], returns: Schema.Int })
  const binder = Node.binder()
  const byHand = {
    rooted: describedPath({
      segments: ['b'],
      ast: Option.none(),
      root: { ast: Schema.Unknown.ast, at: ['a'] },
    }),
    held: Node.Path({
      segments: ['b'],
      ast: Option.none(),
      bound: Node.binder(),
    }),
    last: Node.Match({
      on: Path.nodeOf($.kind),
      cases: [],
      otherwise: Option.some(Node.Lit({ value: 1 })),
    }),
    opaque: Node.Opaque({
      name: 'o',
      reads: Option.some([['n']]),
      run: () => 1,
      gives: Node.termResult,
    }),
    setting: Node.Rows({
      fold: patchFold,
      over: Node.RowsOver.List({ list: Path.nodeOf($.xs) }),
      where: Option.some(Node.Lit({ value: true })),
      value: Option.none(),
      set: [['n', Node.Lit({ value: 1 })]],
      binder,
    }),
  }
  const moved = (node: Node.Node): Node.Node =>
    Node.$is('Lit')(node) ? Node.Lit({ value: node.value }) : labelled(node, 'moved')

  test('a read moved under a prefix keeps its label', () => {
    const read = Path.nodeOf(
      Transition.label(Path.from(Schema.Struct({ ok: Schema.Boolean })).ok, 'ready'),
    )
    expect(Node.prefix(read, ['row'], ['exact', 'exact'])).toMatchObject({
      segments: ['row', 'ok'],
      label: 'ready',
    })
  })

  test('a rewrite that changes no node gives back the node, and one that does keeps its label', () => {
    const term = Path.nodeOf(Transition.label(Ord.gt($.n, 0), 'positive'))
    expect(mapNodes(term, node => node)).toBe(term)
    const other = mapNodes(term, moved)
    expect(other).not.toBe(term)
    expect([other.label, Node.key(other)]).toEqual(['positive', Node.key(term)])
  })

  test.each<[string, Node.Node]>([
    ['a path', Path.nodeOf($.n)],
    ['a call and a literal', Path.nodeOf(Eq.is($.xs, [1, 2]))],
    ['a choice', Path.nodeOf(Expr.when(Ord.gt($.n, 0), { then: 1, else: 2 }))],
    ['a match', Path.nodeOf(Expr.match($.kind, { a: 1, b: 2 }))],
    ['an opaque body', Path.nodeOf(Expr.opaque({ name: 'o', reads: [$.n] }, () => 1))],
    ['a fold over a list', Path.nodeOf(Arr.any($.xs, x => Ord.gt(x, 1)))],
    [
      'a fold over related rows',
      Path.nodeOf(Relation.count(Path.from(Schema.Struct({ team: Team })).team, members)),
    ],
    ['a call of a custom operation', Path.nodeOf(Twice($.n))],
    ['an opaque body’s places written by hand', byHand.opaque],
    ['a fold that sets a field', byHand.setting],
    ['a path with its root', byHand.rooted],
    ['a path to a set in an element', byHand.held],
    ['a choice of one last case', byHand.last],
    ...Object.entries({
      call: Path.nodeOf(Num.add($.n, 1)),
      setting: byHand.setting,
      match: Path.nodeOf(Expr.match($.kind, { a: 1, b: 2 })),
      when: Path.nodeOf(Expr.when(Ord.gt($.n, 0), { then: 1, else: 2 })),
    }).map(([name, node]): [string, Node.Node] => [`${name}, rewritten,`, mapNodes(node, moved)]),
  ])('%s is frozen at every level', (_, node) => {
    const parts = partsOf(node)
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.filter(part => !Object.isFrozen(part))).toEqual([])
  })
})

/** What answers `first` once, and `later` ever after. */
const answers = <A>(first: A, later: A): (() => A) => {
  let asked = 0
  return () => (asked++ === 0 ? first : later)
}

describe('a node holds what was checked, where what it was given answers twice', () => {
  const one = Node.Lit({ value: 1 })
  const two = Node.Lit({ value: 2 })
  // cast: a node written by hand is a type error
  const forged = { ...one, value: 3 } as Node.Lit
  /** A list of `first` and `rest`, whose first place answers `later` the next time it is read. */
  const listOf = <A>(first: A, later: A, ...rest: ReadonlyArray<A>): ReadonlyArray<A> =>
    Object.defineProperty([first, ...rest], 0, { get: answers(first, later), enumerable: true })
  const optionOf = <A>(first: A, later: A): Option.Option<A> => {
    const next = answers(first, later)
    return new Proxy(Option.some(first), {
      getOwnPropertyDescriptor: (held, key) =>
        key === 'value'
          ? { value: next(), configurable: true, enumerable: true, writable: true }
          : Reflect.getOwnPropertyDescriptor(held, key),
      get: (held, key) => (key === 'value' ? next() : Reflect.get(held, key)),
    })
  }
  const row = Node.binder()
  const rowsOf = (parts: Partial<Node.Rows>) =>
    Node.Rows({
      fold: patchFold,
      over: Node.RowsOver.List({ list: Path.nodeOf($.xs) }),
      where: Option.none(),
      value: Option.none(),
      set: [],
      binder: row,
      ...parts,
    })
  const pair = (first: Node.Node, later: Node.Node): readonly [string, Node.Node] =>
    // cast: the pair as it is typed, its second place read twice
    Object.defineProperty(['a', first], 1, {
      get: answers(first, later),
      enumerable: true,
    }) as never

  test.each<[string, () => Node.Node]>([
    ['a call', () => Node.Call({ op: Num.addOp, args: listOf<Node.Node>(one, forged) })],
    [
      'the cases of a match',
      () => Node.Match({ on: one, cases: [pair(one, forged)], otherwise: Option.none() }),
    ],
    [
      'the last case of a match',
      () => Node.Match({ on: one, cases: [], otherwise: optionOf<Node.Node>(one, forged) }),
    ],
    ['the test of a fold', () => rowsOf({ where: optionOf<Node.Node>(one, forged) })],
    ['the value of a fold', () => rowsOf({ value: optionOf<Node.Node>(one, forged) })],
    ['what a fold sets', () => rowsOf({ set: [pair(one, forged)] })],
    [
      'the list of a fold',
      () =>
        rowsOf({
          over: Object.defineProperty(Node.RowsOver.List({ list: one }), 'list', {
            get: answers<Node.Node>(one, forged),
          }),
        }),
    ],
  ])('%s', (_, make) => {
    const found: Array<unknown> = []
    const made = make()
    const seen = (node: Node.Node): Node.Node => {
      found.push(node)
      return node
    }
    mapNodes(made, seen)
    mapNodes(made, seen)
    expect(found).toContain(one)
    expect(found).not.toContain(forged)
  })

  test('the segments of a path, and how it reads each', () => {
    const forms = listOf<'storage' | 'option'>('storage', 'option', 'storage')
    const path = Node.Path({
      segments: listOf('n', 'name'),
      ast: Option.none(),
      forms: { positions: forms, terminal: 'declared' },
    })
    expect([path.segments[0], path.segments[0]]).toEqual(['n', 'n'])
    expect([path.forms.positions[0], path.forms.positions[0]]).toEqual(['storage', 'storage'])
  })

  test('what a rewrite gives for a node is asked for once', () => {
    const match = Node.Match({ on: one, cases: [['a', one]], otherwise: Option.some(one) })
    let asked = 0
    const rewritten = mapNodes(match, () => (asked++ < 3 ? two : forged))
    expect(rewritten).toMatchObject({ on: two, cases: [['a', two]], otherwise: Option.some(two) })

    const asks: Array<Node.Node> = []
    const fold = rowsOf({ where: Option.some(one) })
    mapNodes(fold, held => {
      asks.push(held)
      return two
    })
    expect(asks).toEqual([Path.nodeOf($.xs), one])
  })
})
