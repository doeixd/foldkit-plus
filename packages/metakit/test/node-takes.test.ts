/**
 * What each constructor of a node takes. Every part of every kind has a good
 * value here, and at every place inside it each value of a wrong kind is
 * put: the constructor refuses it by name, or holds its own frozen copy, in
 * which every node, operator, fold, binder and relation is one made here. No
 * method of a value it was given is called. The type of `good` asks for a row
 * for each part a node has.
 */
import { describedPath } from '../src/build.js'
import { Effect, Equal, Option, Schema, SchemaAST } from 'effect'
import { inspect } from 'node:util'
import { beforeEach, describe, expect, it } from 'vitest'
import * as Artifact from '../src/artifact.js'
import * as Build from '../src/build.js'
import { Expr, Node, Ord, Path } from '../src/index.js'
import { madeAs } from '../src/made.js'
import { labelled } from '../src/nodeWalks.js'
import * as Operation from '../src/operation.js'
import { folds } from '../src/ops/folds.js'
import * as Relation from '../src/relation.js'

const Row = Schema.Struct({ id: Schema.Int, board: Schema.Int })
const Board = Schema.Struct({ id: Schema.Int })
const cards = Relation.define({
  name: 'cards',
  from: Row,
  to: Board,
  by: card => card.board,
  key: board => board.id,
})
const Plus = Operation.define({
  id: 'takes.plus',
  args: [Schema.Int, Schema.Int],
  returns: Schema.Int,
  claims: { commutative: true, associative: true, identity: { value: 0, side: 'both' } },
})

const one = Node.Lit({ value: 1 })
const text = Node.Lit({ value: 'a' })
const read = describedPath({ segments: ['x'], ast: Option.some(Schema.Int.ast) })
const binder = Node.binder()
const { ast } = Schema.Int

type Constructors = Pick<typeof Node, 'Path' | 'Call' | 'If' | 'Match' | 'Opaque' | 'Rows'>
type Good = {
  readonly [Kind in Exclude<keyof Constructors, 'Path'>]: Required<
    Parameters<Constructors[Kind]>[0]
  >
} & { readonly Path: Required<Parameters<typeof describedPath>[0]> }

const rows = {
  where: Option.some(one),
  value: Option.some(one),
  set: [['id', one]],
  op: Plus.descriptor,
  binder,
  label: 'rows',
} as const

const good: Good = {
  Path: {
    segments: ['x', 'y'],
    ast: Option.some(ast),
    bound: binder,
    root: { at: ['x'], ast },
    forms: { positions: ['storage', 'exact', 'value'], terminal: 'declared' },
    label: 'path',
  },
  Call: { op: Build.coreOps['ord.lt'], args: [one, one], label: 'call' },
  If: { cond: one, then: one, otherwise: one, label: 'if' },
  Match: { on: text, cases: [['a', one]], otherwise: Option.some(one), label: 'match' },
  Opaque: {
    name: 'opaque',
    gives: Node.termResult,
    reads: Option.some([['x'], ['y', 'z']]),
    run: () => 1,
    label: 'opaque',
  },
  Rows: { ...rows, fold: folds.reduce, over: Node.RowsOver.List({ list: one }) },
}

/** A `Rows` node over related rows holds what no other does. */
const related = {
  _tag: 'Related',
  of: read,
  relation: cards,
} satisfies Required<Extract<Node.RowsOver, { readonly _tag: 'Related' }>>

const kinds: ReadonlyArray<readonly [string, (parts: never) => Node.Node, object]> = [
  ['Path', describedPath, good.Path],
  ['Call', Node.Call, good.Call],
  ['If', Node.If, good.If],
  ['Match', Node.Match, good.Match],
  ['Opaque', Node.Opaque, good.Opaque],
  ['Rows', Node.Rows, good.Rows],
  ['Rows over related rows', Node.Rows, { ...good.Rows, over: related }],
]

type Place = ReadonlyArray<string>
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null
/** What a value holds that a caller could have put there: nothing of a part made here, of an AST or of a function. */
const inside = (value: unknown): ReadonlyArray<string> => {
  if (!isRecord(value) || madeAs(value) !== undefined || SchemaAST.isAST(value)) return []
  if (Option.isOption(value)) return Option.isSome(value) ? ['value'] : []
  return Object.keys(value)
}
const partOf = (value: unknown, key: string): unknown => (isRecord(value) ? value[key] : undefined)

const placesIn = (value: unknown, at: Place = []): ReadonlyArray<Place> =>
  inside(value).flatMap(key => [[...at, key], ...placesIn(partOf(value, key), [...at, key])])

/** `value` with `wrong` at `place`. */
const putAt = (value: unknown, place: Place, wrong: unknown): unknown => {
  const [key, ...rest] = place
  if (key === undefined) return wrong
  const part = putAt(partOf(value, key), rest, wrong)
  if (Option.isOption(value)) return Option.some(part)
  if (Array.isArray(value)) return value.map((held, at) => (`${at}` === key ? part : held))
  return isRecord(value) ? { ...value, [key]: part } : wrong
}

let called: Array<string> = []
beforeEach(() => {
  called = []
})
const spies = Object.fromEntries(
  ['forEach', 'map', 'every', 'some', 'slice', 'entries', 'flatMap', 'toString', 'pipe'].map(
    name => [
      name,
      () => {
        called.push(name)
        return []
      },
    ],
  ),
)
const iterating = {
  [Symbol.iterator]: () => {
    called.push('iterator')
    return [][Symbol.iterator]()
  },
}
/** The mark `Option.isOption` asks for, which any object can carry. */
const OptionId = '~effect/Option'
const forged = { _tag: 'Lit', value: 666 }
/** What an AST says of itself, as JSON can. */
const AstId = '~effect/Schema'
const spelled = { [AstId]: AstId, _tag: 'String', toString: 'x' }

/** A list as long as `parts` that holds nothing: the class of it says what an index read gives. */
const filledByPrototype = (...parts: ReadonlyArray<unknown>): ReadonlyArray<unknown> => {
  class Sparse extends Array<unknown> {}
  parts.forEach((part, at) => Object.defineProperty(Sparse.prototype, at, { value: part }))
  return new Sparse(parts.length)
}

/** What Effect's prototype alone does not make an Option: `Option.isOption` takes it for one, and `Option.map` for a Some. */
const underOption = (over: Option.Option<unknown>, value: unknown = one): unknown =>
  Object.create(over, { _tag: { value: 'Other' }, value: { value } })

/** A pair that holds its second item, and whose list gives the first. */
const withoutItsFirst = (): ReadonlyArray<unknown> =>
  Object.defineProperty(filledByPrototype('a', one), 1, { value: one, enumerable: true })

/** A pair that holds both items when it is asked, and whose list gives the second once the first is read. */
const losingItsSecond = (): ReadonlyArray<unknown> => {
  const pair = filledByPrototype('a', one)
  Object.defineProperty(pair, 1, { value: one, configurable: true })
  return Object.defineProperty(pair, 0, {
    get: () => {
      Reflect.deleteProperty(pair, 1)
      return 'a'
    },
  })
}

const looksLikeAList = (part: unknown) => ({ length: 1, 0: part, ...spies, ...iterating })

/** What belongs in no part of any node: each is refused wherever it is put. */
const foreign: Readonly<Record<string, () => unknown>> = {
  'an object that looks like a list of a node': () => looksLikeAList(one),
  'an object that looks like a list of text': () => looksLikeAList('x'),
  'an object that looks like a pair': () => ({ length: 2, 0: 'a', 1: one, ...spies, ...iterating }),
  'an iterable': () => iterating,
  'a list of a forged node': () => [forged],
  'a list of a pair of a forged node': () => [['a', forged]],
  'a list with a hole': () => filledByPrototype('a'),
  'a list with a hole for a node': () => filledByPrototype(one),
  'a pair with holes': () => filledByPrototype('a', one),
  'a list of a pair with holes': () => [filledByPrototype('a', one)],
  'a pair and one part more': () => ['a', one, 'more'],
  'a list of a pair and one part more': () => [['a', one, 'more']],
  'a proxy of a list of a forged node': () => new Proxy([forged], {}),
  'a list of a forged node with methods of its own': () =>
    Object.assign([forged], spies, iterating),
  'an Option of a forged node': () => Option.some(forged),
  'an Option of an object that looks like a list': () => Option.some(looksLikeAList(['x'])),
  'an object marked as an Option of a forged node': () => ({
    [OptionId]: OptionId,
    _tag: 'Some',
    value: forged,
    ...spies,
  }),
  'an Option of no known tag': () => ({ [OptionId]: OptionId, _tag: 'Other', value: one }),
  'an object under a Some of Effect, of no known tag': () => underOption(Option.some(one)),
  'an object under a None of Effect, of no known tag': () => underOption(Option.none()),
  'a pair whose first place is a hole': () => withoutItsFirst(),
  'a list of a pair whose first place is a hole': () => [withoutItsFirst()],
  'a pair whose first item takes the second away': () => losingItsSecond(),
  'a list of a pair whose first item takes the second away': () => [losingItsSecond()],
  'an object with the tag of an Option': () => ({ _tag: 'Some', value: one }),
  'rows of no known source': () => ({ _tag: 'Other', list: one }),
  'rows whose source is named as a method of every object': () => ({
    _tag: 'constructor',
    list: one,
  }),
  'rows whose source prints as one': () => ({
    _tag: {
      toString: () => {
        called.push('toString')
        return 'List'
      },
    },
    list: one,
  }),
  'a forged node': () => forged,
  'a copy of a node': () => ({ ...one }),
  'a copy of an operator': () => ({ ...Build.coreOps['ord.lt'] }),
  'a copy of a relation': () => ({ ...cards }),
  'an object whose names are objects': () => ({ id: spies, version: spies, _tag: 'Foreign' }),
  'an operation whose version is an object': () => ({ id: 'a', version: spies, _tag: 'Foreign' }),
  'data that spells the key of an AST': () => spelled,
  'an Option of data that spells the key of an AST': () => Option.some(spelled),
  'an object over data that spells the key of an AST': () => Object.create(spelled),
  'a copy of an AST': () => ({ ...ast }),
  'an Option of a copy of an AST': () => Option.some({ ...ast }),
  'an Option of a Schema': () => Option.some(Schema.Int),
  'a record of nothing': () => ({}),
  null: () => null,
  'a number': () => 1,
}

/** A list whose own methods, and its iterator, are not a list's. */
const withMethods = (items: ReadonlyArray<unknown>) => Object.assign([...items], spies, iterating)
const marked = (value: unknown) => ({ [OptionId]: OptionId, _tag: 'Some', value, ...spies })

/** What belongs in some part and not in others: refused, or held as a copy of ours. */
const elsewhere: Readonly<Record<string, () => unknown>> = {
  'an empty list with methods of its own': () => withMethods([]),
  'a list of a node with methods of its own': () => withMethods([one]),
  'a list of text with methods of its own': () => withMethods(['x']),
  'a list of pairs with methods of their own': () => withMethods([withMethods(['a', one])]),
  'a proxy of a list of a node': () => new Proxy(withMethods([one]), {}),
  'a proxy of a list of text': () => new Proxy(withMethods(['x']), {}),
  'an object marked as an Option of a node': () => marked(one),
  'an object marked as an Option of lists of text': () => marked(withMethods([withMethods(['x'])])),
  'a text of no kind': () => 'other',
  'a function': () => () => 1,
  'a Schema, which is a function too': () => Schema.Int,
  undefined: () => undefined,
}

/** What is wrong with what a node holds, by place: a part made elsewhere, one that can change, or a list or an option that is not a plain one. */
const faults = (value: unknown, at: string): ReadonlyArray<string> => {
  if (!isRecord(value) || SchemaAST.isAST(value)) return []
  const kind = madeAs(value)
  if (kind !== undefined && kind !== 'node') return []
  const own = Array.isArray(value)
    ? Object.getPrototypeOf(value) === Array.prototype &&
      Reflect.ownKeys(value).length === value.length + 1
    : Option.isOption(value)
      ? Option.isSome(value)
        ? Object.getPrototypeOf(value) === Object.getPrototypeOf(Option.some(1))
        : Object.is(value, Option.none())
      : Object.getPrototypeOf(value) === Object.prototype
  return [
    ...(own ? [] : [`${at} is not a copy of ours`]),
    ...(Object.isFrozen(value) ? [] : [`${at} can change`]),
    ...(value['_tag'] === 'Lit' && kind !== 'node' ? [`${at} is a forged node`] : []),
    ...Object.keys(value).flatMap(key => faults(value[key], `${at}.${key}`)),
  ]
}

describe.each(kinds)('a %s node', (_, make, parts) => {
  // cast: a value of a wrong kind is what this test hands a constructor
  const construct = (given: unknown): Node.Node => make(given as never)

  it('holds a frozen copy of what is good', () => {
    const node = construct(parts)
    expect(madeAs(node)).toBe('node')
    expect(faults(node, 'node')).toEqual([])
    expect(Object.keys(node).sort()).toEqual([...Object.keys(parts), '_tag'].sort())
  })

  it.each(placesIn(parts).map(place => [place.join('.'), place] as const))(
    'refuses at %s what does not belong there, or holds its own copy',
    (_name, place) => {
      // The names of terminals and position forms are disjoint.
      if (place[0] === 'forms' && (place[1] === 'terminal' || place.length === 3)) {
        const { positions, terminal } = read.forms
        const other = place[1] === 'terminal' ? positions[0] : terminal
        expect(() => construct(putAt(parts, place, other))).toThrow(/a read plan/)
      }
      const found = Object.entries({ ...foreign, ...elsewhere }).flatMap(([name, wrong]) => {
        called = []
        const given = putAt(parts, place, wrong())
        const answer = Effect.runSync(
          Effect.result(Effect.try({ try: () => construct(given), catch: thrown => thrown })),
        )
        const wrongly =
          answer._tag === 'Success'
            ? [
                ...faults(answer.success, 'node'),
                ...(Object.hasOwn(foreign, name) ? ['was held'] : []),
              ]
            : Node.isRefusal(answer.failure)
              ? []
              : [`threw ${String(answer.failure)}`]
        return [...wrongly, ...called.map(method => `called ${method}`)].map(
          fault => `${name}: ${fault}`,
        )
      })
      expect(found).toEqual([])
    },
  )
})

describe.each(kinds)('a part left out of a %s node', (_, make, parts) => {
  it.each(Object.keys(parts))('is answered as an undefined %s is', key => {
    const { [key]: _left, ...rest } = parts as Readonly<Record<string, unknown>>
    const answer = (given: unknown) =>
      Effect.runSync(
        Effect.match(Effect.try({ try: () => make(given as never), catch: thrown => thrown }), {
          onSuccess: () => 'held',
          onFailure: thrown => (Node.isRefusal(thrown) ? thrown.detail : 'no refusal'),
        }),
      )
    expect(answer(rest)).toBe(answer({ ...parts, [key]: undefined }))
  })
})

describe('the AST of a second installed copy of Effect', () => {
  it('is read as one of this copy', () => {
    // A second copy has classes of its own, built alike: each prototype rebuilt.
    const second = (held: object | null): object | null =>
      held === null || held === Object.prototype
        ? held
        : Object.create(second(Object.getPrototypeOf(held)), Object.getOwnPropertyDescriptors(held))
    const theirs = second(ast) as typeof ast // cast: rebuilt from the descriptors of one
    expect(Object.getPrototypeOf(theirs)).not.toBe(Object.getPrototypeOf(ast))
    expect(describedPath({ segments: ['x'], ast: Option.some(theirs) }).ast).toEqual(
      Option.some(theirs),
    )
  })
})

describe('a Path node', () => {
  const formed = (forms: ReadonlyArray<Node.HeldRead>) => () =>
    Node.Path({
      segments: ['x', 'y'],
      ast: Option.none(),
      forms: { positions: forms, terminal: 'declared' },
    })

  it('holds a form for the environment and one for each segment, and no other number', () => {
    expect(formed(['storage', 'exact', 'value'])().forms.positions).toHaveLength(3)
    expect(formed(['exact'])).toThrow(/one form more than it has segments/)
    expect(formed(['storage', 'exact', 'value', 'value'])).toThrow(/one form more/)
  })
})

describe('a literal', () => {
  it('is known by its fields only where they say all it holds', () => {
    const fields = { rows: [1] }
    const noted = { ...fields, [Symbol('a note')]: true }
    for (const within of [(value: unknown) => value, (value: unknown) => [{ deep: value }]]) {
      const keyOf = (value: unknown) => Node.key(Node.Lit({ value: within(value) }))
      expect(keyOf({ ...fields })).toBe(keyOf(fields))
      expect(keyOf(noted)).not.toBe(keyOf(fields))
      // By what it holds: a copy is the same literal, and another symbol of the same name another one.
      expect(keyOf({ ...noted })).toBe(keyOf(noted))
      expect(keyOf({ ...fields, [Symbol('a note')]: true })).not.toBe(keyOf(noted))
      const [note] = Object.getOwnPropertySymbols(noted)
      expect(keyOf({ ...fields, [note!]: false })).not.toBe(keyOf(noted))
    }
    expect(() => Expr.lit(noted as never)).toThrow(/a literal must be/)
  })

  it('holds a row with its related rows as they were, and writes to the row change nothing', () => {
    const related: Array<typeof Row.Type> = [{ id: 2, board: 1 }]
    const row = Relation.withRows({ id: 1 }, cards, related)
    const term = Build.wrap<never, typeof Board.Type>(Node.Lit({ value: row }))
    const any = (given: Expr.Expr<never, typeof Board.Type>) =>
      Relation.any(given, cards, card => Ord.gt(card.id, 1))
    expect(Expr.evaluate(any(term), {} as never)).toBe(true)
    related.length = 0
    Object.assign(row, { id: 9 })
    expect(Expr.evaluate(any(term), {} as never)).toBe(true)
    expect(Expr.evaluate(term, {} as never)).toMatchObject({ id: 1 })
  })

  it('holds the related rows of its related rows the same way', () => {
    const Note = Schema.Struct({ id: Schema.Int, card: Schema.Int })
    const notes = Relation.define({
      name: 'notes',
      from: Note,
      to: Row,
      by: n => n.card,
      key: r => r.id,
    })
    const noted: Array<typeof Note.Type> = [{ id: 7, card: 2 }]
    const card = Relation.withRows({ id: 2, board: 1 }, notes, noted)
    const value = Relation.withRows({ id: 1 }, cards, [card])
    const board = Build.wrap<never, typeof Board.Type>(Node.Lit({ value }))
    const any = Relation.any(board, cards, each => Relation.any(each, notes, n => Ord.gt(n.id, 6)))
    expect(Expr.evaluate(any, {} as never)).toBe(true)
    noted.length = 0
    expect(Expr.evaluate(any, {} as never)).toBe(true)

    const reached = new Set<object>()
    const reach = (value: unknown): void => {
      if (typeof value !== 'object' || value === null || reached.has(value)) return
      reached.add(value)
      Reflect.ownKeys(value).forEach(key => reach(Reflect.get(value, key)))
    }
    const literal = Path.nodeOf(board)
    if (!Node.$is('Lit')(literal)) throw Error('expected a literal')
    reach(literal.value)
    // A row, what it holds under a relation and the list there, twice, and the last row.
    expect(reached.size).toBe(7)
    expect([...reached].every(Object.isFrozen)).toBe(true)
  })

  it('of a row with its related rows is another term than the row alone', () => {
    const literal = (value: object) => Build.wrap<never, unknown>(Node.Lit({ value }))
    const row = { id: 1 }
    const card = { id: 2, board: 1 }
    const held = [
      row,
      Relation.withRows(row, cards, [card]),
      Relation.withRows(row, cards, []),
      { ...Relation.withRows(row, cards, [card]) },
    ]
    const terms = held.map(literal)
    // Two rows alike with related rows alike are one term.
    expect(new Set(terms.map(term => Node.key(Path.nodeOf(term)))).size).toBe(3)
    expect(Equal.equals(terms[1], terms[3])).toBe(true)
    const written = (term: Expr.Expr<never, unknown>) =>
      Effect.runSync(
        Effect.match(Artifact.encodeExpr(term), {
          onSuccess: () => 'written',
          onFailure: error => /carries related rows/.exec(JSON.stringify(error))?.[0],
        }),
      )
    const refused = 'carries related rows'
    const answers = ['written', refused, refused, refused]
    expect(terms.map(written)).toEqual(answers)
    expect(held.map(row => written(literal({ row })))).toEqual(answers)
  })
})

describe('a maker of paths', () => {
  const State = Schema.Struct({ at: Schema.Struct({ x: Schema.Int }) })
  const $ = Path.from(State)
  const forgedPath = { ...$.at, node: Path.nodeOf($.at), segments: ['at'], ast: Path.astOf($.at) }

  it.each<readonly [string, (path: Path.Path<unknown, never>) => unknown]>([
    ['Path.child', path => Path.child(path, 'x', ast)],
    ['Path.compose, outside', path => Path.compose(path, $.at.x as never)],
    ['Path.compose, inside', path => Path.compose($.at as never, path)],
    ['Path.reroot', path => Path.reroot(path, Option.none())],
    ['Path.get', path => Path.get(path, { at: { x: 1 } })],
    ['Path.set', path => Path.set(path, { at: { x: 1 } }, { x: 2 } as never)],
  ])('%s takes a path made here, and no other object nor another term', (_, use) => {
    // cast: each is what no caller with types can hand it
    expect(() => use($.at as never)).not.toThrow()
    expect(() => use(forgedPath as never)).toThrow(/a path this copy of MetaKit did not make/)
    expect(() => use(Expr.lit(1) as never)).toThrow(/a path this copy of MetaKit did not make/)
  })

  it.each<readonly [string, (given: Option.Option<SchemaAST.AST>) => unknown]>([
    ['Path.make', given => Path.make(['x'], given)],
    ['Path.root', given => Path.root(given)],
    ['Path.field', given => Path.field<typeof State.Type, 'at'>('at', given)],
    ['Path.accessor', given => Path.accessor(['x'], given)],
    ['Path.reroot', given => Path.reroot($.at, given)],
  ])(
    '%s takes an Option of Effect, whose value it reads once and runs no getter for',
    (_, make) => {
      for (const tag of ['Some', 'None']) {
        expect(() => make({ ...marked(ast), _tag: tag } as never)).toThrow(
          /ast: expected an Option/,
        )
      }
      for (const over of [Option.some(ast), Option.none()]) {
        expect(() => make(underOption(over, ast) as never)).toThrow(/ast: expected an Option/)
      }
      let reads = 0
      const next = () => [ast, Schema.String.ast][reads++]
      for (const key of ['_tag', 'value']) {
        const behind = Object.create(Option.some(ast), { [key]: { get: next } })
        expect(() => make(behind)).toThrow(/ast: expected an Option/)
      }
      expect(reads).toBe(0)
      const turning = new Proxy(Option.some(ast), {
        getOwnPropertyDescriptor: (held, key) =>
          key === 'value'
            ? { value: next(), configurable: true, enumerable: true, writable: true }
            : Reflect.getOwnPropertyDescriptor(held, key),
      })
      expect(inspect(make(turning), { depth: 8 })).toBe(
        inspect(make(Option.some(ast)), { depth: 8 }),
      )
      expect(reads).toBe(1)
    },
  )

  it('Path.child asks whether it was given an AST before it reads one', () => {
    let reads = 0
    const forgedAst = Object.create(spelled, { _tag: { get: () => (reads++, 'String') } })
    expect(() => Path.child($.at, 'x', forgedAst)).toThrow(/ast: expected a Schema AST/)
    expect(reads).toBe(0)
  })

  it('no object says of itself that it lies under an Option', () => {
    const mark = Symbol.for('metakit/Path.underOption')
    expect(Path.underOption({ [mark]: true })).toBe(false)
    const Held = Schema.Struct({ held: Schema.Option(Schema.Struct({ x: Schema.Int })) })
    expect(Path.underOption(Path.from(Held).held.x)).toBe(true)
  })

  const makers: ReadonlyArray<
    readonly [string, (segments: ReadonlyArray<string>) => Path.Path<unknown, unknown>]
  > = [
    ['Path.make', segments => Path.make(segments, Option.some(ast))],
    ['Path.accessor', segments => Path.accessor(segments, Option.some(ast))],
  ]
  it.each(makers)('%s reads the segments once, by index', (_, make) => {
    let reads = 0
    const turning = new Proxy(withMethods(['x']), {
      get: (list, key) => (key === '0' ? ['x', 'y'][reads++] : Reflect.get(list, key)),
    }) as ReadonlyArray<string> // cast: a list of text whose methods are not a list's
    const path = make(turning)
    const node = Path.nodeOf(path)
    expect([Path.segmentsOf(path), node.segments, node.forms]).toEqual([
      ['x'],
      ['x'],
      { positions: ['storage', 'exact'], terminal: 'declared' },
    ])
    expect([reads, called]).toEqual([1, []])
    expect(() => make({ ...spies, ...iterating, length: 1, 0: 'x' } as never)).toThrow(/a list/)
  })
})

describe('what a rewrite puts in a node', () => {
  it('is taken as a constructor takes it', () => {
    expect(() => labelled(one, spies as never)).toThrow(/expected text/)
    expect(called).toEqual([])
  })
})
