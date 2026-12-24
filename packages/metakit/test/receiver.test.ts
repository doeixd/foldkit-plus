import { Option, SchemaAST, Schema as S } from 'effect'
import { expect, it } from 'vitest'
import { Expr, Path, Node, Arr, Sets } from '../src/index.js'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import { keyedInfoOf } from '../src/collectionOrigin.js'
import { receiverOf } from '../src/receiver.js'
import { reading } from '../src/copyWalk.js'
import { copyRead } from '../src/readOnce.js'
import { applyHoldPlan, describeHoldPlan, HoldPlan } from '../src/writeHolds.js'
import { hydrateHoldPlan } from '../src/writeHoldsCodec.js'
import { NothingStood } from '../src/placeBefore.js'
import { printableHoldPlan } from '../src/passes/held.js'
import { writePlanOf } from '../src/writeHoldsOf.js'
import { KEYED_ANNOTATION_KEY, SET_ANNOTATION_KEY, setInfoOf } from '../src/pathSchemaLists.js'

const Mark = S.TaggedStruct('Some', { value: S.Int })
const Child = S.Struct({ v: S.Option(Mark) })
const row = { v: Option.some(Mark.make({ value: 1 })) }
const asChild = receiverOf(Child.ast)

it('holds a projected marker beneath a genuine Option and preserves a held marker', () => {
  const projected = Expr.evaluate(Path.of<typeof Child.Type>(), row)
  for (const input of [projected, row]) {
    const held = asChild(input)
    expect(held).toEqual(row)
    expect(S.is(Child)(held)).toBe(true)
    expect(Object.isFrozen(held)).toBe(true)
  }
})
it('preserves nested extras when holding absence and writes optional keys by declaration', () => {
  const Item = S.Struct({
    n: S.Option(S.Int),
    a: S.optionalKey(S.Int),
    b: S.UndefinedOr(S.Int),
    c: S.NullOr(S.Int),
    d: S.optionalKey(S.Unknown),
    e: S.Void,
  })
  const Params = S.Struct({ rows: S.Array(Item) })
  const raw = { rows: [{ n: 7, a: null, b: null, c: null, d: null, e: null, extra: 'kept' }] }
  const held = receiverOf(Params.ast)(raw)
  expect(held).toStrictEqual({
    rows: [{ n: Option.some(7), b: undefined, c: null, d: null, e: undefined, extra: 'kept' }],
  })
  expect(S.is(Params)(held)).toBe(true)
  expect(raw.rows[0]?.n).toBe(7)
})
it('never probes a declaration or check when planning or holding', () => {
  let calls = 0
  const custom = S.declare((value): value is string => {
    calls++
    return typeof value === 'string'
  })
  const Person = S.Struct({
    name: custom,
    n: S.Option(S.Int),
    score: S.NullOr(S.Int).check(
      S.makeFilter(() => {
        calls++
        return true
      }),
    ),
  })
  const receive = receiverOf(Person.ast)
  expect(calls).toBe(0)
  const out = receive({ name: 'a', n: 2, score: null })
  expect(calls).toBe(0)
  expect(S.is(Person)(out)).toBe(true)
  expect(calls).toBe(2)
})
it('uses the same descriptors as a prior lazy read, even through aliases and repeated preparation', () => {
  const counts = new Map<string, number>()
  const watch = <A extends object>(tag: string, obj: A) =>
    new Proxy(obj, {
      ownKeys(t) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1)
        return Reflect.ownKeys(t)
      },
      getOwnPropertyDescriptor(t, k) {
        const key = tag + String(k)
        counts.set(key, (counts.get(key) ?? 0) + 1)
        return Reflect.getOwnPropertyDescriptor(t, k)
      },
      get(t, k) {
        throw new Error('property get ' + String(k))
      },
    })
  const val = watch('row', { v: watch('some', Option.some(Mark.make({ value: 1 }))) })
  const rows = watch('array', [val, val])
  const reads = reading()
  const receive = receiverOf(S.Array(Child).ast)
  expect(copyRead(rows, reads)).toBe(rows)
  expect(receive(rows, reads)).toEqual([row, row])
  expect(receive(rows, reads)).toEqual([row, row])
  expect(counts.get('rowv')).toBe(1)
  expect([...counts.values()].every(n => n === 1)).toBe(true)
})
it('refuses accessors, holes, cycles, traps and class impostors', () => {
  let calls = 0
  const cyclic: Record<string, object> = {}
  cyclic.self = cyclic
  class Fake {
    v = Option.none()
  }
  for (const value of [
    {
      get v() {
        calls++
        return null
      },
    },
    new Array(2),
    cyclic,
    new Proxy(
      {},
      {
        ownKeys() {
          throw 0
        },
      },
    ),
    new Fake(),
  ]) {
    expect(Node.isRefusal(asChild(value))).toBe(true)
  }
  expect(calls).toBe(0)
})
it('holds sets and keyed lists and isolates mutable input', () => {
  const Item = S.Struct({ id: S.Int, n: S.Option(S.Int) })
  const Stage = S.Struct({ a: Sets.of(S.Int), b: Arr.keyed(Item, item => item.id) })
  const make = receiverOf(Stage.ast)
  const a = new Set([1, 2])
  const out = make({ a, b: [{ id: 1, n: 1 }] })
  expect(S.is(Stage)(out)).toBe(true)
  if (S.is(Stage)(out)) expect(out.a).not.toBe(a)
  expect(
    Node.isRefusal(
      make({
        a,
        b: [
          { id: 1, n: 1 },
          { id: 1, n: 2 },
        ],
      }),
    ),
  ).toBe(true)
})

it('declines hand-built selectors without invoking them', () => {
  const Row = S.Struct({ id: S.Int })
  const selector = Key.by((row: { id: Key.SelectedField<'id', number> }) => [row.id] as const)
  let calls = 0
  const hand: typeof selector = {
    'Key.by': ast => {
      const made = selector['Key.by'](ast)
      return {
        ...made,
        rowKey: row => {
          calls++
          return made.rowKey(row)
        },
      }
    },
  }
  const Rows = Arr.keyed(Row, hand)
  expect(() => receiverOf(Rows.ast)).toThrow('untrusted keyed selector')
  expect(calls).toBe(0)
})
it('rejects partial lists, even below an extra', () => {
  const Rows = Arr.keyed(S.Struct({ id: S.Int }), r => r.id)
  const part = Keyed.partial(Rows, [{ id: 1 }])
  expect(Node.isRefusal(receiverOf(Rows.ast)(part))).toBe(true)
  expect(Node.isRefusal(asChild({ ...row, part }))).toBe(true)
})

interface Tree {
  readonly value: Option.Option<number>
  readonly child?: Tree
}
const Tree: S.Schema<Tree> = S.Struct({
  value: S.Option(S.Int),
  child: S.optionalKey(S.suspend(() => Tree)),
})
it('reconstructs each level and uses the edge-specific absence', () => {
  const receive = receiverOf(Tree.ast)
  const raw = { value: 1, child: { value: null, child: { value: 3, extra: 4, child: null } } }
  const held = receive(raw)
  expect(held).toEqual({
    value: Option.some(1),
    child: { value: Option.none(), child: { value: Option.some(3), extra: 4 } },
  })
  expect(S.is(Tree)(held)).toBe(true)
  expect(receive(held)).toEqual(held)
  const cycle = { value: 1, child: {} }
  cycle.child = cycle
  expect(Node.isRefusal(receive(cycle))).toBe(true)
})
it('reconstructs mutual recursion through lists', () => {
  interface Folder {
    readonly files: ReadonlyArray<FileItem>
  }
  interface FileItem {
    readonly mark: Option.Option<number>
    readonly folder: Folder
  }
  const Folder: S.Schema<Folder> = S.Struct({ files: S.Array(S.suspend(() => FileItem)) })
  const FileItem: S.Schema<FileItem> = S.Struct({ mark: S.Option(S.Int), folder: Folder })
  const input = { files: [{ mark: 7, folder: { files: [{ mark: 8, folder: { files: [] } }] } }] }
  const held = receiverOf(Folder.ast)(input)
  expect(held).toEqual({
    files: [
      {
        mark: Option.some(7),
        folder: { files: [{ mark: Option.some(8), folder: { files: [] } }] },
      },
    ],
  })
  expect(S.is(Folder)(held)).toBe(true)
})
it('keeps references private and out of writer descriptors', () => {
  const recursive = HoldPlan.Recur({ target: Tree.ast })
  expect(Node.isRefusal(applyHoldPlan({}, recursive, NothingStood))).toBe(true)
  expect(() =>
    printableHoldPlan(
      recursive,
      detail => {
        throw new Error(detail)
      },
      [],
    ),
  ).toThrow('recursive receiver')
  expect(() => describeHoldPlan(recursive)).toThrow('local to its receiver')
  expect(Option.isNone(hydrateHoldPlan({ _tag: 'Recur', target: 0 }, new Map()))).toBe(true)
  const ordinary = Option.getOrThrow(writePlanOf(Tree.ast, []))
  expect(JSON.stringify(describeHoldPlan(ordinary.plan))).not.toContain('Recur')
  expect(ordinary.writeHolds.hold({ value: 1, extra: 2 }, NothingStood)).toEqual({
    value: Option.some(1),
  })
})
it('ties a recursive tagged union to its own declaration', () => {
  type Chain =
    | { readonly _tag: 'Link'; readonly next: Chain; readonly n: Option.Option<number> }
    | { readonly _tag: 'End' }
  const Chain: S.Schema<Chain> = S.Union([
    S.TaggedStruct('Link', { next: S.suspend(() => Chain), n: S.Option(S.Int) }),
    S.TaggedStruct('End', {}),
  ])
  const input = { _tag: 'Link', n: 1, next: { _tag: 'Link', n: 2, next: { _tag: 'End' } } }
  const held = receiverOf(Chain.ast)(input)
  expect(held).toEqual({
    _tag: 'Link',
    n: Option.some(1),
    next: { _tag: 'Link', n: Option.some(2), next: { _tag: 'End' } },
  })
  expect(S.is(Chain)(held)).toBe(true)
})
it('refuses a union that would recur on the same value', () => {
  const loop: S.Schema<number> = S.Union([S.Int, S.suspend(() => loop)])
  const held = receiverOf(loop.ast)(1)
  expect(Node.isRefusal(held) && held.detail).toContain('non-productive')
})

it('declines checked indices without testing a sample or an actual key', () => {
  let called = 0
  const keys = S.String.check(
    S.makeFilter(() => {
      called++
      return true
    }),
  )
  const receive = receiverOf(S.Record(keys, S.Option(S.Int)).ast)
  const held = receive({ a: 1 })
  expect(Node.isRefusal(held) && held.detail).toContain('non-structural key')
  expect(called).toBe(0)
})
it('preserves registered Key.by collection plans after projection', () => {
  const Item = S.Struct({ id: S.Int, n: S.Option(S.Int) })
  const Rows = Arr.keyed(
    Item,
    Key.by(r => [r.id] as const),
  )
  for (const ast of [Rows.ast, SchemaAST.toType(Rows.ast)]) {
    const held = receiverOf(ast)([{ id: 1, n: 4 }])
    expect(S.is(Rows)(held)).toBe(true)
    if (!S.is(Rows)(held)) throw Error('expected a held keyed list')
    expect(Array.from(held)).toEqual([{ id: 1, n: Option.some(4) }])
  }
})
it('keeps an unregistered parser opaque even when it copies genuine annotations', () => {
  const Row = S.Struct({ id: S.Int })
  let calls = 0
  for (const [schema, key, info] of [
    [Arr.keyed(Row, r => r.id), KEYED_ANNOTATION_KEY, keyedInfoOf],
    [Sets.of(Row), SET_ANNOTATION_KEY, setInfoOf],
  ] as const) {
    const ast = schema.ast
    if (!SchemaAST.isDeclaration(ast)) throw Error('expected a collection')
    const run = (): never => {
      calls++
      throw Error('parser')
    }
    const foreign = new SchemaAST.Declaration(ast.typeParameters, run, { [key]: info(ast) })
    if (key === SET_ANNOTATION_KEY) {
      const raw = new SchemaAST.Declaration(ast.typeParameters, run, ast.annotations)
      expect(() => receiverOf(raw)).toThrow('Schema.ReadonlySet: use Sets.of')
    }
    expect(receiverOf(foreign)([{ id: 1 }])).toStrictEqual([{ id: 1 }])
  }
  expect(calls).toBe(0)
})
it('rejects a registered parser with a replaced collection descriptor without opening the replacement', () => {
  const Row = S.Struct({ id: S.Int })
  let calls = 0
  const touch = (): never => {
    calls++
    throw Error('access to replacement')
  }
  const fake = new Proxy({}, { get: touch, has: touch, getOwnPropertyDescriptor: touch })
  for (const [schema, key, name] of [
    [Arr.keyed(Row, r => r.id), KEYED_ANNOTATION_KEY, 'Arr.keyed'],
    [Sets.of(Row), SET_ANNOTATION_KEY, 'Sets.of'],
  ] as const) {
    const replacement = schema.annotate({ [key]: fake })
    expect(() => receiverOf(replacement.ast)).toThrow(name)
  }
  expect(calls).toBe(0)
})
it('does not allow a prior read to lend functions or mutable aliases', () => {
  const receive = receiverOf(S.Unknown.ast)
  const date = new Date(1)
  const reads = reading()
  expect(Node.isRefusal(receive({ method: () => 1 }, reads))).toBe(true)
  const first = receive({ date }, reads)
  date.setTime(2)
  expect(first).toStrictEqual({ date: new Date(1) })
})
