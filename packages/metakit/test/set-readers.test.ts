/**
 * A page carries the order of a set's members only where a value may hold a
 * set. The printer asks that of the Schemas a step checks first
 * (`compileSets.ts`), and a reader handed no order refuses a set: it never
 * answers of one, nor takes it for a record or a list.
 */
import { DateTime, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Path, Arr, Eq, Expr, Node, Rec, Sets, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Lowered from '@doeixd/metakit/lowered'
import * as Key from '../src/key.js'
import { appendOp } from '../src/ops/arrOps.js'
import { wrap } from '../src/ops/core.js'
import { mayBeSet, mayContainSet } from '../src/passes/heldAsts.js'

const Row = Schema.Struct({ id: Schema.Int })
const Loose = Schema.Struct({ note: Schema.optionalKey(Schema.String) })
interface Tree {
  readonly under: ReadonlyArray<Tree>
}
const Tree: Schema.Codec<Tree> = Schema.Struct({
  under: Schema.Array(Schema.suspend((): Schema.Codec<Tree> => Tree)),
})
class Point extends Schema.Class<Point>('Point')({ x: Schema.Int }) {}

/**
 * Each Schema, whether a value of it may be a `Set`, and whether one may
 * contain a `Set`.
 *
 * Every struct may contain one, whatever it declares. Effect's check passes a
 * key the struct does not declare, the value keeps it, and equality compares
 * it: `{ id: 1, more: new Set([1]) }` is a value of `{ id: Int }`. So a struct
 * of scalars still answers yes in the second column. Narrowing that to the
 * declared fields makes a page refuse what evaluation answers.
 */
const asked: ReadonlyArray<
  readonly [name: string, schema: Schema.Top, be: boolean, hold: boolean]
> = [
  ['Int', Schema.Int, false, false],
  ['Int with a check and a brand', Schema.Int.pipe(Schema.brand('n')), false, false],
  ['String', Schema.String, false, false],
  ['Boolean', Schema.Boolean, false, false],
  ['BigInt', Schema.BigInt, false, false],
  ['Null', Schema.Null, false, false],
  ['Literals', Schema.Literals(['a', 1]), false, false],
  ['a union of scalars', Schema.Union([Schema.Int, Schema.String]), false, false],
  ['NullOr Int', Schema.NullOr(Schema.Int), false, false],
  ['a list of Int', Schema.Array(Schema.Int), false, false],
  ['a pair of scalars', Schema.Tuple([Schema.Int, Schema.String]), false, false],
  ['an Option of Int', Schema.Option(Schema.Int), false, false],
  ['a suspended Int', Schema.suspend(() => Schema.Int), false, false],
  ['a struct', Row, false, true],
  ['a list of structs', Schema.Array(Row), false, true],
  ['a keyed list', Arr.keyed(Row, row => row.id), false, true],
  ['an Option of a struct', Schema.Option(Row), false, true],
  ['a struct that holds itself', Tree, false, true],
  ['a list of Unknown', Schema.Array(Schema.Unknown), false, true],
  ['a list of sets', Schema.Array(Sets.of(Schema.Int)), false, true],
  // Effect's check of these passes a `Set`, and a step refuses it: the steps below hold that.
  ['a struct of no fields', Schema.Struct({}), false, true],
  ['a struct of optional fields', Loose, false, true],
  ['a struct of a field every Set has', Schema.Struct({ size: Schema.Int }), false, true],
  ['a record', Schema.Record(Schema.String, Schema.Int), false, true],
  // Its check passes any value.
  ['Void', Schema.Void, true, true],
  ['Unknown', Schema.Unknown, true, true],
  ['Any', Schema.Any, true, true],
  ['ObjectKeyword', Schema.ObjectKeyword, true, true],
  ['NullOr Unknown', Schema.NullOr(Schema.Unknown), true, true],
  ['an Option of Unknown', Schema.Option(Schema.Unknown), true, true],
  ['a declared set', Sets.of(Schema.Int), true, true],
  ['an Option of a set', Schema.Option(Sets.of(Schema.Int)), true, true],
  ['a ReadonlySet nobody declared by Sets.of', Schema.ReadonlySet(Schema.Int), true, true],
  ['a class', Point, true, true],
  ['a DateTime, a declaration not looked into', Schema.DateTimeUtc, true, true],
]

describe('what a Schema admits of sets', () => {
  it.each(asked)('%s', (_, schema, be, hold) => {
    expect(mayBeSet([schema.ast])).toBe(be)
    expect(mayContainSet([schema.ast])).toBe(hold)
  })

  it('is yes of a place no Schema is known for', () => {
    expect(mayBeSet([])).toBe(true)
    expect(mayContainSet([])).toBe(true)
  })
})

/** A step that says of two values of one Schema whether they are one. */
const comparing = <A>(schema: Schema.Codec<A>) => {
  const State = Schema.Struct({ a: schema, b: schema, last: Schema.String })
  return Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [
      Transition.set(state.last, Expr.when(Eq.is(state.a, state.b), { then: 'one', else: 'two' })),
    ],
  })
}
const named = (source: string): boolean => /\bsets\b/.test(source)
const page =
  <A>(schema: Schema.Codec<A>) =>
  () =>
    Compile.source(Compile.transition(comparing(schema)))

describe('a printed step names `sets` only where a value it reads may hold one', () => {
  it.each([
    ['numbers', page(Schema.Int), false],
    ['text', page(Schema.String), false],
    ['lists of numbers', page(Schema.Array(Schema.Int)), false],
    ['Options of text', page(Schema.Option(Schema.String)), false],
    ['structs', page(Row), true],
    ['Unknown', page(Schema.Unknown), true],
  ] as const)('%s', (_, source, is) => {
    expect(named(source())).toBe(is)
  })

  it('a read asks whether the value is a set, not what it holds', () => {
    const State = Schema.Struct({ rows: Schema.Array(Row), kept: Schema.Unknown })
    const insert = Transition.make({
      state: State,
      input: Row,
      apply: ({ state, input }) => [Transition.insert(state.rows, input)],
    })
    const copy = Transition.make({
      state: State,
      input: Schema.Struct({ given: Schema.Unknown }),
      apply: ({ state, input }) => [Transition.set(state.kept, input.given)],
    })
    expect(named(Compile.source(Compile.transition(insert)))).toBe(false)
    expect(named(Compile.source(Compile.transition(copy)))).toBe(true)
    const given = { given: new Set([2, 1]) }
    const got = Compile.transition(copy)({ rows: [], kept: 0 }, given)
    const want = Transition.step(copy, { rows: [], kept: 0 }, given)
    expect(got.ok ? got.state : got.why).toEqual(Result.getOrThrow(want).state)
  })

  it('and an expression always, whose environment nothing checked', () => {
    const count = Expr.in({ n: Schema.Int }, ({ n }) => Eq.is(n, 1))
    expect(named(Compile.source(Compile.expr(count)))).toBe(true)
  })
})

const one = () => new Set([1, 2])
const other = () => new Set([2, 1])
const third = () => new Set([3])

/** Values a caller may pass where the Schema says otherwise, or says nothing. */
const wrong: ReadonlyArray<readonly [name: string, a: () => unknown, b: () => unknown]> = [
  ['two orders of one set', one, other],
  ['two sets', one, third],
  ['a set and its list', one, () => [1, 2]],
  ['a set and a number', one, () => 1],
  ['a set and an empty record', () => new Set(), () => ({})],
  ['sets in lists', () => [one()], () => [other()]],
  ['sets in a key', () => ({ id: 1, more: one() }), () => ({ id: 1, more: other() })],
  ['unequal sets in a key', () => ({ id: 1, more: one() }), () => ({ id: 1, more: third() })],
  [
    'sets two keys down',
    () => ({ id: 1, more: { of: [one()] } }),
    () => ({ id: 1, more: { of: [other()] } }),
  ],
  [
    'a set of one time',
    () => new Set([DateTime.makeUnsafe(5)]),
    () => new Set([DateTime.makeUnsafe(5)]),
  ],
  ['a set in a Some', () => Option.some(one()), () => Option.some(other())],
]

describe('a step given a set answers on the page as it does in evaluation', () => {
  const steps: ReadonlyArray<readonly [string, ReturnType<typeof comparing<unknown>>]> = [
    ['Int', comparing<unknown>(Schema.Int)],
    ['a list of Int', comparing<unknown>(Schema.Array(Schema.Int))],
    ['a struct', comparing<unknown>(Row)],
    ['a list of structs', comparing<unknown>(Schema.Array(Row))],
    ['Unknown', comparing<unknown>(Schema.Unknown)],
  ]
  const answers: Array<string> = []
  it.each(steps)('declared as %s', (name, step) => {
    const run = Compile.transition(step)
    for (const [what, a, b] of wrong) {
      const state = () => ({ a: a(), b: b(), last: '' })
      const got = run(state(), {})
      const want = Transition.step(step, state(), {})
      const said = got.ok ? got.state.last : `refused ${got.why._tag}`
      const meant = Result.match(want, {
        onFailure: refused => `refused ${refused.why._tag}`,
        onSuccess: ({ state: next }) => next.last,
      })
      expect(said, `${name}: ${what}`).toBe(meant)
      answers.push(`${name}: ${said}`)
    }
  })

  it('refusing as the state it is where the Schema is closed, and answering both ways where it is not', () => {
    const said = [...new Set(answers)]
    expect(said).toContain('Int: refused State')
    expect(said).toContain('a list of Int: refused State')
    expect(said).toContain('a struct: one')
    // A set in a field the struct does not declare is no part of what is compared.
    expect(said).not.toContain('a struct: two')
    expect(said).toContain('Unknown: one')
    expect(said).toContain('Unknown: two')
    expect(said).not.toContain('Int: one')
  })
})

describe('a set given where Effect alone would pass it for a struct', () => {
  it.each<readonly [string, Schema.Codec<any>]>([
    ['a struct of no fields', Schema.Struct({})],
    ['a struct of optional fields', Loose],
    ['a struct of a field every Set has', Schema.Struct({ size: Schema.Int })],
    ['a struct whose field the set was given', Row],
  ])('%s: the step refuses it, on the page too', (_, schema) => {
    const copy = Transition.make({
      state: Schema.Struct({ from: schema, kept: Schema.Unknown }),
      input: Schema.Struct({ given: schema }),
      apply: ({ state }) => [Transition.set(state.kept, state.from)],
    })
    const given = Object.assign(other(), { id: 1 })
    for (const set of [other(), given]) {
      for (const [state, input, tag] of [
        [{ from: set, kept: 0 }, { given: { id: 1, size: 1 } }, 'State'],
        [{ from: { id: 1, size: 1 }, kept: 0 }, { given: set }, 'Input'],
      ] as const) {
        const got = Compile.transition(copy)(state, input)
        const want = Transition.step(copy, state, input)
        expect(got.ok ? 'answered' : got.why._tag).toBe(tag)
        expect(Result.isFailure(want) ? want.failure.why._tag : 'answered').toBe(tag)
      }
    }
  })
})

describe('a set in a literal', () => {
  const Tagged = Schema.Struct({ id: Schema.Int, at: Schema.Int, tags: Schema.Unknown })
  const State = Schema.Struct({
    rows: Arr.keyed(Tagged, row => row.id),
    pairs: Arr.keyed(
      Tagged,
      Key.by(row => [row.id, row.at]),
    ),
    same: Schema.Boolean,
  })
  const Box = Schema.Struct({ rows: Arr.keyed(Tagged, row => row.id) })
  // Built by hand: `toNode` refuses a literal that holds a set where the step is defined.
  const literal = <A>(value: A) => wrap<unknown, A>(Node.Lit({ value }))
  const row = (tags: unknown) => literal({ id: 1, at: 1, tags })
  const steps = (tags: unknown) => ({
    'an equality': () =>
      Compile.transition(
        Transition.make({
          state: State,
          input: Schema.Struct({}),
          apply: ({ state }) => [
            Transition.set(state.same, Eq.is(literal<unknown>(true), literal(tags))),
          ],
        }),
      ),
    'arr.append': () =>
      Compile.transition(
        Transition.make({
          state: State,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.same, true)],
          // Emitted: a write of a list appended to itself is lowered in place, by another way.
          emits: ({ state }) => [
            Transition.emit('Made', {
              rows: wrap<{ readonly state: typeof State.Type }, ReadonlyArray<typeof Tagged.Type>>(
                Node.Call({
                  op: appendOp,
                  args: [Path.nodeOf(state.rows), Path.nodeOf(row(tags))],
                }),
              ),
            }),
          ],
        }),
      ),
    'arr.with': () =>
      Compile.transition(
        Transition.make({
          state: State,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.setAt(state.pairs, 0, row(tags))],
        }),
      ),
    'rec.make': () =>
      Compile.transition(
        Transition.make({
          state: State,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.same, true)],
          emits: ({ state }) => [
            Transition.emit('Made', {
              box: Rec.make(Box, {
                // Behind a condition: `Rec.make` itself refuses a bare literal that holds a set.
                rows: wrap<
                  { readonly state: typeof State.Type },
                  ReadonlyArray<typeof Tagged.Type>
                >(
                  Node.If({
                    cond: Path.nodeOf(state.same),
                    then: Node.Lit({ value: [{ id: 1, at: 1, tags }] }),
                    otherwise: Node.Lit({ value: [] }),
                  }),
                ),
              }),
            }),
          ],
        }),
      ),
  })
  const said = (compile: () => unknown): unknown => {
    try {
      compile()
      return 'compiled'
    } catch (error) {
      return error
    }
  }
  it.each(['an equality', 'arr.append', 'arr.with', 'rec.make'] as const)(
    'has no printed form, so %s of one is refused, at any depth',
    name => {
      expect(said(steps(1)[name])).toBe('compiled')
      for (const held of [one(), [one()], { a: one() }, Option.some(one())]) {
        expect(said(steps(held)[name])).toMatchObject({
          _tag: 'LowerUnsupportedError',
          message: expect.stringContaining('a literal value with no plain JavaScript form'),
        })
      }
    },
  )
})

describe('a reader handed no `sets`', () => {
  const refusal = { reason: 'unsupported', detail: 'a set where its Schema admits none' }
  const thrown = (run: () => unknown): unknown => {
    try {
      return { answered: run() }
    } catch (error) {
      return error
    }
  }
  it('refuses a set by name, at any depth, and never answers of one', () => {
    expect(thrown(() => Lowered.read(one()))).toMatchObject(refusal)
    for (const value of [one(), [one()], { a: { b: one() } }, { _tag: 'Some', value: one() }]) {
      for (const beside of [value, 1, null, {}, []]) {
        expect(thrown(() => Lowered.is(value, beside))).toMatchObject(refusal)
        expect(thrown(() => Lowered.is(beside, value))).toMatchObject(refusal)
      }
      expect(thrown(() => Lowered.equals(value, 1))).toMatchObject(refusal)
      expect(thrown(() => Lowered.isIn(value, [1]))).toMatchObject(refusal)
      expect(thrown(() => Lowered.isIn(1, [value]))).toMatchObject(refusal)
      expect(thrown(() => Lowered.among(value, [1]))).toMatchObject(refusal)
      expect(thrown(() => Lowered.among(1, [value]))).toMatchObject(refusal)
    }
  })

  it('and handed them answers', () => {
    expect(Lowered.read(other(), Lowered.sets)).toEqual([1, 2])
    expect(Lowered.is([one()], [other()], Lowered.sets)).toBe(true)
    expect(Lowered.equals(one(), third(), Lowered.sets)).toBe(false)
    expect(Lowered.isIn(one(), [other()], Lowered.sets)).toBe(true)
    expect(Lowered.among(one(), [third()], Lowered.sets)).toBe(false)
  })
})
