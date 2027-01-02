/**
 * The table of `docs/semantics.md` ("No value") is read from the document and
 * held against the code: `mayHold`'s answer for each field Schema, an
 * evaluation of a held value of each way a field holds no value, and a step
 * that writes null. A row that the document gains with no case here, or that
 * a case lacks in the document, fails.
 */
import { readFileSync } from 'node:fs'
import { Option, Result, Schema, SchemaAST } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Opt, Path, Rec, Transition } from '@doeixd/metakit'
import { mayHold, nullWriteOf, type NullWritePolicy } from '../src/mayHold.js'

const Value = Schema.Int
const Input = Schema.Struct({ x: Schema.NullOr(Value) })

const fieldAst = (schema: Schema.Top): SchemaAST.AST => {
  const ast = schema.ast
  if (!SchemaAST.isObjects(ast)) throw new Error('expected a struct')
  return ast.propertySignatures[0]!.type
}

interface Case {
  /** Whether each way of holding no value reads as null, in the document's column order. */
  readonly ast: SchemaAST.AST
  /** Evaluates `isNone` and `isSome` of the field over a held value of each way the table says `yes`. */
  readonly reads: () => ReadonlyArray<readonly [holding: Holding, none: boolean, some: boolean]>
  /** What a step that writes null onto the field leaves, where the table does not say `refused`. */
  readonly writes: () => ReadonlyArray<readonly [label: string, got: unknown, want: unknown]>
}

type Holding = 'none' | 'null' | 'key left out' | 'held undefined'

/** An `Option` of a value that may be absent: it has no path, and is met inside the record that holds it. */
const insideOption = (schema: Schema.Codec<Option.Option<unknown>>, there: unknown): Case => {
  const Row = Schema.Struct({ k: schema })
  const St = Schema.Struct({ row: Row })
  const Write = Transition.make({
    state: St,
    input: Input,
    apply: ({ state, input }) => [Transition.set(state.row, Rec.make(Row, { k: input.x }))],
  })
  const read = (k: Option.Option<unknown>) => Expr.eval(Path.from(St).row, { row: { k } }).k
  return {
    ast: fieldAst(Row),
    reads: () => [['none', read(Option.none()) === null, read(Option.some(there)) !== null]],
    writes: () => {
      const wrote = Transition.run(Write, { row: { k: Option.none() } }, { x: null })
      const said = Result.isFailure(wrote) ? wrote.failure.reason : ''
      return [['said', /"row".*a null does not say which of the two is meant/.test(said), true]]
    },
  }
}

/** An `Option` beside one other form of absence, held as `held`. */
const besideOption = (
  schema: Schema.Codec<Option.Option<number> | null | undefined>,
  holding: Holding,
  held: null | undefined,
): Case => {
  const St = Schema.Struct({ k: schema })
  const $ = Path.from(St)
  const Write = Transition.make({
    state: St,
    input: Input,
    apply: ({ state, input }) => [Transition.set(state.k, input.x)],
  })
  return {
    ast: fieldAst(St),
    reads: () => [
      [
        'none',
        Expr.eval(Opt.isNone($.k), { k: Option.none() }),
        Expr.eval(Opt.isSome($.k), { k: Option.some(3) }),
      ],
      [
        holding,
        Expr.eval(Opt.isNone($.k), { k: held }),
        Expr.eval(Opt.isSome($.k), { k: Option.some(3) }),
      ],
    ],
    writes: () => [
      [
        'held',
        Transition.run(Write, { k: Option.some(3) }, { x: null }),
        Result.succeed({ k: Option.none() }),
      ],
      [holding, Transition.run(Write, { k: held }, { x: null }), Result.succeed({ k: held })],
    ],
  }
}

/** The answers of a field whose Schema takes a null, and perhaps an undefined, as a value of its own. */
const takesItself = <State>(
  ast: SchemaAST.AST,
  held: ReadonlyArray<readonly [holding: Holding, state: State]>,
  ask: {
    readonly isNone: (state: State) => boolean
    readonly isSomeOfValue: () => boolean
    readonly write: (state: State) => unknown
    readonly writeOverValue: () => unknown
  },
): Case => ({
  ast,
  reads: () => held.map(([holding, state]) => [holding, ask.isNone(state), ask.isSomeOfValue()]),
  writes: () => [
    ['held', ask.writeOverValue(), Result.succeed({ k: null })],
    ...held.map(([holding, state]) => [holding, ask.write(state), Result.succeed(state)] as const),
  ],
})

const requiredTaking = (
  schema: Schema.Codec<unknown>,
  held: ReadonlyArray<readonly [Holding, { readonly k: unknown }]>,
): Case => {
  const St = Schema.Struct({ k: schema })
  const $ = Path.from(St)
  const Write = Transition.make({
    state: St,
    input: Input,
    apply: ({ state, input }) => [Transition.set(state.k, input.x)],
  })
  return takesItself(fieldAst(St), held, {
    isNone: state => Expr.eval(Opt.isNone($.k), state),
    isSomeOfValue: () => Expr.eval(Opt.isSome($.k), { k: 3 }),
    write: state => Transition.run(Write, state, { x: null }),
    writeOverValue: () => Transition.run(Write, { k: 3 }, { x: null }),
  })
}

const optionalTaking = (
  schema: Schema.Codec<unknown>,
  held: ReadonlyArray<readonly [Holding, { readonly k?: unknown }]>,
): Case => {
  const St = Schema.Struct({ k: Schema.optionalKey(schema) })
  const $ = Path.from(St)
  const Write = Transition.make({
    state: St,
    input: Input,
    apply: ({ state, input }) => [Transition.set(state.k, input.x)],
  })
  return takesItself(fieldAst(St), held, {
    isNone: state => Expr.eval(Opt.isNone($.k), state),
    isSomeOfValue: () => Expr.eval(Opt.isSome($.k), { k: 3 }),
    write: state => Transition.run(Write, state, { x: null }),
    writeOverValue: () => Transition.run(Write, { k: 3 }, { x: null }),
  })
}

const cases: Readonly<Record<string, Case>> = {
  '`S`': (() => {
    const St = Schema.Struct({ k: Value })
    return { ast: fieldAst(St), reads: () => [], writes: () => [] }
  })(),
  '`Schema.NullOr(S)`': (() => {
    const St = Schema.Struct({ k: Schema.NullOr(Value) })
    const $ = Path.from(St)
    const Write = Transition.make({
      state: St,
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.k, input.x)],
    })
    return {
      ast: fieldAst(St),
      reads: () => [
        ['null', Expr.eval(Opt.isNone($.k), { k: null }), Expr.eval(Opt.isSome($.k), { k: 3 })],
      ],
      writes: () => [
        ['held', Transition.run(Write, { k: 3 }, { x: null }), Result.succeed({ k: null })],
        ['absent', Transition.run(Write, { k: null }, { x: null }), Result.succeed({ k: null })],
      ],
    }
  })(),
  '`Schema.optionalKey(S)`': (() => {
    const St = Schema.Struct({ k: Schema.optionalKey(Value) })
    const $ = Path.from(St)
    const Write = Transition.make({
      state: St,
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.k, input.x)],
    })
    return {
      ast: fieldAst(St),
      reads: () => [
        ['key left out', Expr.eval(Opt.isNone($.k), {}), Expr.eval(Opt.isSome($.k), { k: 3 })],
      ],
      writes: () => [
        ['absent', Transition.run(Write, {}, { x: null }), Result.succeed({})],
        ['held', Transition.run(Write, { k: 3 }, { x: null }), Result.succeed({})],
      ],
    }
  })(),
  '`Schema.optional(S)`': (() => {
    const St = Schema.Struct({ k: Schema.optional(Value) })
    const $ = Path.from(St)
    const Write = Transition.make({
      state: St,
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.k, input.x)],
    })
    return {
      ast: fieldAst(St),
      reads: () => [
        ['key left out', Expr.eval(Opt.isNone($.k), {}), Expr.eval(Opt.isSome($.k), { k: 3 })],
        [
          'held undefined',
          Expr.eval(Opt.isNone($.k), { k: undefined }),
          Expr.eval(Opt.isSome($.k), { k: 3 }),
        ],
      ],
      writes: () => [
        ['held', Transition.run(Write, { k: 3 }, { x: null }), Result.succeed({})],
        ['absent', Transition.run(Write, {}, { x: null }), Result.succeed({})],
        // The absence held is kept: writing back what was read changes nothing.
        [
          'held undefined',
          Transition.run(Write, { k: undefined }, { x: null }),
          Result.succeed({ k: undefined }),
        ],
      ],
    }
  })(),
  '`Schema.Option(S)`': (() => {
    const St = Schema.Struct({ k: Schema.Option(Value) })
    const $ = Path.from(St)
    const Write = Transition.make({
      state: St,
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.k, input.x)],
    })
    return {
      ast: fieldAst(St),
      reads: () => [
        [
          'none',
          Expr.eval(Opt.isNone($.k), { k: Option.none() }),
          Expr.eval(Opt.isSome($.k), { k: Option.some(3) }),
        ],
      ],
      writes: () => [
        [
          'held',
          Transition.run(Write, { k: Option.some(3) }, { x: null }),
          Result.succeed({ k: Option.none() }),
        ],
      ],
    }
  })(),
  '`Schema.OptionFromNullOr(S)`': (() => {
    const St = Schema.Struct({ k: Schema.OptionFromNullOr(Value) })
    const $ = Path.from(St)
    const Write = Transition.make({
      state: St,
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.k, input.x)],
    })
    return {
      ast: fieldAst(St),
      reads: () => [
        [
          'none',
          Expr.eval(Opt.isNone($.k), { k: Option.none() }),
          Expr.eval(Opt.isSome($.k), { k: Option.some(3) }),
        ],
      ],
      writes: () => [
        [
          'held',
          Transition.run(Write, { k: Option.some(3) }, { x: null }),
          Result.succeed({ k: Option.none() }),
        ],
      ],
    }
  })(),
  '`Schema.Option(Schema.NullOr(S))`': insideOption(Schema.Option(Schema.NullOr(Value)), 3),
  '`Schema.Option(Schema.Option(S))`': insideOption(
    Schema.Option(Schema.Option(Value)),
    Option.some(3),
  ),
  '`Schema.NullOr(Schema.Option(S))`': besideOption(
    Schema.NullOr(Schema.Option(Value)),
    'null',
    null,
  ),
  '`Schema.UndefinedOr(Schema.Option(S))`': besideOption(
    Schema.UndefinedOr(Schema.Option(Value)),
    'held undefined',
    undefined,
  ),
  '`Schema.optional(Schema.NullOr(S))`': (() => {
    const St = Schema.Struct({ k: Schema.optional(Schema.NullOr(Value)) })
    const $ = Path.from(St)
    const Write = Transition.make({
      state: St,
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.k, input.x)],
    })
    return {
      ast: fieldAst(St),
      reads: () => [
        ['null', Expr.eval(Opt.isNone($.k), { k: null }), Expr.eval(Opt.isSome($.k), { k: 3 })],
        ['key left out', Expr.eval(Opt.isNone($.k), {}), Expr.eval(Opt.isSome($.k), { k: 3 })],
        [
          'held undefined',
          Expr.eval(Opt.isNone($.k), { k: undefined }),
          Expr.eval(Opt.isSome($.k), { k: 3 }),
        ],
      ],
      writes: () => [
        ['held', Transition.run(Write, { k: 3 }, { x: null }), Result.succeed({ k: null })],
      ],
    }
  })(),
  '`Schema.optional(Schema.Option(S))`': (() => {
    const St = Schema.Struct({ k: Schema.optional(Schema.Option(Value)) })
    const $ = Path.from(St)
    const Write = Transition.make({
      state: St,
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.k, input.x)],
    })
    return {
      ast: fieldAst(St),
      reads: () => [
        [
          'none',
          Expr.eval(Opt.isNone($.k), { k: Option.none() }),
          Expr.eval(Opt.isSome($.k), { k: Option.some(3) }),
        ],
        [
          'key left out',
          Expr.eval(Opt.isNone($.k), {}),
          Expr.eval(Opt.isSome($.k), { k: Option.some(3) }),
        ],
        [
          'held undefined',
          Expr.eval(Opt.isNone($.k), { k: undefined }),
          Expr.eval(Opt.isSome($.k), { k: Option.some(3) }),
        ],
      ],
      writes: () => [
        [
          'held',
          Transition.run(Write, { k: Option.some(3) }, { x: null }),
          Result.succeed({ k: Option.none() }),
        ],
        ['absent', Transition.run(Write, {}, { x: null }), Result.succeed({})],
        [
          'held undefined',
          Transition.run(Write, { k: undefined }, { x: null }),
          Result.succeed({ k: undefined }),
        ],
      ],
    }
  })(),
  '`Schema.optionalKey(Schema.Option(S))`': (() => {
    const St = Schema.Struct({ k: Schema.optionalKey(Schema.Option(Value)) })
    const $ = Path.from(St)
    const Write = Transition.make({
      state: St,
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.k, input.x)],
    })
    return {
      ast: fieldAst(St),
      reads: () => [
        [
          'none',
          Expr.eval(Opt.isNone($.k), { k: Option.none() }),
          Expr.eval(Opt.isSome($.k), { k: Option.some(3) }),
        ],
        [
          'key left out',
          Expr.eval(Opt.isNone($.k), {}),
          Expr.eval(Opt.isSome($.k), { k: Option.some(3) }),
        ],
      ],
      writes: () => [
        [
          'held',
          Transition.run(Write, { k: Option.some(3) }, { x: null }),
          Result.succeed({ k: Option.none() }),
        ],
      ],
    }
  })(),
  '`Schema.Unknown`': requiredTaking(Schema.Unknown, [
    ['null', { k: null }],
    ['held undefined', { k: undefined }],
  ]),
  '`Schema.Any`': requiredTaking(Schema.Any, [
    ['null', { k: null }],
    ['held undefined', { k: undefined }],
  ]),
  '`Schema.Json`': requiredTaking(Schema.Json, [['null', { k: null }]]),
  '`Schema.optionalKey(Schema.Unknown)`': optionalTaking(Schema.Unknown, [
    ['null', { k: null }],
    ['key left out', {}],
    ['held undefined', { k: undefined }],
  ]),
  '`Schema.optionalKey(Schema.Json)`': optionalTaking(Schema.Json, [
    ['null', { k: null }],
    ['key left out', {}],
  ]),
}

interface Row {
  readonly schema: string
  readonly holds: Readonly<Record<Holding, boolean>>
  readonly write: string
}

const document = readFileSync(new URL('../docs/semantics.md', import.meta.url), 'utf8')

const tableRows = (): ReadonlyArray<Row> => {
  const section = document.split('### No value')[1]?.split('\n## ')[0]
  if (section === undefined) throw new Error('semantics.md has no "No value" section')
  return section
    .split('\n')
    .filter(line => line.startsWith('| `'))
    .map(line => {
      const cells = line
        .split(/(?<!\\)\|/)
        .slice(1, -1)
        .map(cell => cell.trim())
      const [schema, none, nul, left, undef, write] = cells
      const yes = (cell: string | undefined) => cell === 'yes'
      return {
        schema: schema!,
        holds: {
          none: yes(none),
          null: yes(nul),
          'key left out': yes(left),
          'held undefined': yes(undef),
        },
        write: write!,
      }
    })
}

const policyOf: Readonly<Record<string, NullWritePolicy>> = {
  refused: 'refused',
  'refused, by name': 'refused',
  '`null`': 'fits',
  'a none': 'fits',
  'the key left out': 'fits',
}

describe('semantics.md: the table of ways a field holds no value', () => {
  const rows = tableRows()

  it('has a case for each row and a row for each case', () => {
    expect(rows.map(row => row.schema).sort()).toEqual(Object.keys(cases).sort())
  })

  it.each(rows)('mayHold reads $schema as the table says', row => {
    const { ast } = cases[row.schema]!
    const { heldForms } = mayHold(ast)
    expect({
      none: heldForms.none,
      null: heldForms.null,
      'key left out': heldForms.omitted,
      'held undefined': heldForms.undefined,
    }).toEqual(row.holds)
    expect(nullWriteOf(ast)).toBe(policyOf[row.write])
  })

  it.each(rows)(
    'every way $schema holds no value reads as null, and a value reads as present',
    row => {
      const reads = cases[row.schema]!.reads()
      const claimed = (Object.keys(row.holds) as ReadonlyArray<Holding>).filter(
        holding => row.holds[holding],
      )
      // Each way the table says the Schema holds no value is evaluated, and no other.
      expect(reads.map(([holding]) => holding).sort()).toEqual([...claimed].sort())
      for (const [, isNone, isSome] of reads) {
        expect(isNone).toBe(true)
        expect(isSome).toBe(true)
      }
    },
  )

  it.each(rows.filter(row => row.write !== 'refused'))(
    'a step that writes null onto $schema stores what the table says',
    row => {
      const writes = cases[row.schema]!.writes()
      expect(writes.length).toBeGreaterThan(0)
      for (const [, got, want] of writes) expect(got).toEqual(want)
    },
  )
})

describe('semantics.md: the forms refused where the accessor is built', () => {
  it.each([
    ['an Option of an Option', Schema.Option(Schema.Option(Value))],
    ['an Option of a nullable value', Schema.Option(Schema.NullOr(Value))],
    ['an Option of an undefinable value', Schema.Option(Schema.UndefinedOr(Value))],
  ])('refuses %s', (_name, field) => {
    const St = Schema.Struct({ k: field })
    expect(() => Path.from(St).k).toThrow()
  })
})
