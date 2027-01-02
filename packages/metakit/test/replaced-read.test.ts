/**
 * A prover replaces reads: a fold's element by a position of the list, a place
 * after a step by the value written there, a result by the body that gives it.
 * What replaces a read stands for the value held, so a read whose forms give
 * another value is replaced by nothing, and the claim is left undecided.
 */
import { describedPath } from '../src/build.js'
import { Arr, Bool, Eq, Expr, Node, Num, Opt, Path, Transition } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Fn from '@doeixd/metakit/fn'
import * as Migration from '@doeixd/metakit/migration'
import * as Prove from '@doeixd/metakit/prove'
import * as Relation from '@doeixd/metakit/relation'
import { Effect, Option, Result, Schema, type SchemaAST } from 'effect'
import { describe, expect, it } from 'vitest'
import { HELD_READS } from '../src/heldRead.js'
import { replaceReads, type Declared } from '../src/abstract/replacedReads.js'
import { givesLogical } from '../src/logicalTerm.js'
import { formOf } from '../src/pathSchema.js'

/** How a read takes the place, and whether it then converts what it holds. */
interface Form {
  readonly position: Node.HeldRead
  readonly terminal: 'logical' | 'declared'
  /** The Schema it reads by, where it has one. */
  readonly ast?: SchemaAST.AST
}
type Claim = Expr.Expr<any, any>
type List = Expr.Expr<any, ReadonlyArray<any>>
type Step = Transition.Transition<any, any, any, any>
/** A claim over two reads of one place, each made by `read` in the form it is given. */
type Compare = (read: (form: Form) => Expr.Expr<any, any>) => Claim

const some = Option.some
const none = Option.none()
const Held = Schema.Struct({ v: Schema.Option(Schema.Int) })
const Loose = Schema.Struct({ a: Schema.Int, b: Schema.optionalKey(Schema.Int) })
const fields = {
  'an Option': [Schema.Option(Schema.Int), [none, some(1)]],
  'null or an Option': [Schema.NullOr(Schema.Option(Schema.Int)), [null, none, some(1)]],
  'a record that holds an Option': [Held, [{ v: none }, { v: some(1) }]],
  'a record that may leave a key out': [Loose, [{ a: 1 }, { a: 1, b: 2 }]],
  'a record given a key it does not declare': [Loose, [{ a: 1, b: 2, z: 3 }]],
} as const satisfies Record<string, readonly [Schema.Top, ReadonlyArray<unknown>]>
/** No path names a parameter of this kind, but one reads a field of it. */
const inside = {
  ...fields,
  'an Option in an Option': [
    Schema.Option(Schema.Option(Schema.Int)),
    [none, some(none), some(some(1))],
  ],
} as const satisfies Record<string, readonly [Schema.Top, ReadonlyArray<unknown>]>
const declaredAs = (position: Node.HeldRead): Form => ({ position, terminal: 'declared' })
const converting = (position: Node.HeldRead): Form => ({ position, terminal: 'logical' })
const forms: ReadonlyArray<Form> = [
  converting('storage'),
  converting('option'),
  ...HELD_READS.map(declaredAs),
]
/** Those, and the read `field` itself declares. */
const formsOf = (field: Schema.Top): ReadonlyArray<Form> => [
  ...forms,
  { ...declaredAs(formOf(field.ast)), ast: field.ast },
]

/** A read at `segments` whose last position is read as `form`. */
const at =
  (...segments: ReadonlyArray<string>) =>
  ({ position, terminal, ast }: Form): any =>
    Expr.fromNode(
      describedPath({
        segments,
        ast: Option.fromUndefinedOr(ast),
        forms: {
          positions: [...segments.map((): Node.HeldRead => 'storage'), position],
          terminal,
        },
      }),
    )
/** The read `expr` makes, its last position read as `form`. */
const inForm =
  (expr: Expr.Expr<any, any>) =>
  ({ position, terminal, ast }: Form): any => {
    const node = Path.nodeOf(expr)
    if (node._tag !== 'Path') throw new Error('not a read')
    const positions = [...node.forms.positions.slice(0, -1), position]
    return Expr.fromNode(
      describedPath({ ...node, ast: Option.fromUndefinedOr(ast), forms: { positions, terminal } }),
    )
  }

const options: Prove.ProveOptions = { timeoutMs: 10_000 }
const tag = async (proof: Effect.Effect<Prove.Proof, Prove.SolverUnavailableError>) =>
  (await Effect.runPromise(proof))._tag
const isTrue = (claim: Claim, env: unknown) =>
  Result.getOrUndefined(Expr.evalResult(claim, env)) === true
const NoInput = Schema.Struct({})

interface Place {
  /** Whether evaluation keeps the claim for a place that holds `value`. */
  readonly keeps: (field: any, compare: Compare, value: any) => boolean
  readonly answers: (field: any, compare: Compare) => Promise<ReadonlyArray<string>>
  /** The form that gives the value held, where no Schema declares the place. */
  readonly held?: Node.HeldRead
  /**
   * Set where what the read meets was read by its Schema when it was computed. It holds no
   * `Option`, no key left out and none undeclared, so every form of read gives the same of it.
   */
  readonly readBefore?: true
  /** The kinds asked of the place, where they are not `fields`. */
  readonly over?: typeof fields
}

/** A claim over the elements of a list, each whole or in the field `v`, asked of the solver. */
const folded = (whole: boolean, fold: (xs: List, claim: (el: any) => any) => Claim): Place => {
  const listOf = (field: any) =>
    Schema.Struct({
      xs: Schema.Array(whole ? field : Schema.Struct({ v: field })).check(Schema.isMaxLength(2)),
    })
  const claimOf = (field: any, compare: Compare) => {
    const { xs }: any = Path.from(listOf(field))
    return fold(xs, el => compare(inForm(whole ? el : el.v)))
  }
  return {
    keeps: (field, compare, value) =>
      isTrue(claimOf(field, compare), { xs: [whole ? value : { v: value }] }),
    answers: async (field, compare) => [
      await tag(Prove.invariant(listOf(field), claimOf(field, compare), options)),
    ],
  }
}
const oneIf = (claim: Claim): any => Expr.when(claim, { then: 1, else: 0 })

/** A step from each state its Schema admits, asked of the prover and of the checker. */
const stepped = (
  make: (field: any, compare: Compare) => { readonly state: any; readonly step: Step },
  start: (value: any, state: any) => unknown,
  given: (value: any) => unknown,
): Place => ({
  keeps: (field, compare, value) => {
    const { state, step } = make(field, compare)
    const starts = [none, some(1), null, { v: none }, { v: some(1) }]
      .flatMap(value =>
        Result.getOrElse(
          Result.try(() => [start(value, state)]),
          () => [],
        ),
      )
      .filter(held => Schema.is(state)(held))
    return starts.every(held => {
      const ran = Transition.run(step, held, given(value), {})
      return (
        Result.isSuccess(ran) &&
        Option.match(step.ensures, {
          onNone: () => true,
          onSome: ensures => isTrue(ensures, { state: held, next: ran.success }),
        })
      )
    })
  },
  answers: async (field, compare) => {
    const { state, step } = make(field, compare)
    return [
      await tag(Prove.transition(state, step, options)),
      Option.match(step.ensures, {
        onNone: () => Abstract.checkTransition(state, step),
        onSome: goal => Abstract.checkGoal(state, step, { goal }),
      })._tag,
    ]
  },
})
const ruled = (Row: any, compare: Compare): any => Expr.refine(() => compare(at('x')))(Row)

const keyedOf = (field: any, compare?: Compare) => {
  const Row = Schema.Struct({ id: Schema.Int, x: field })
  return Schema.Struct({
    rows: Arr.keyed(compare === undefined ? Row : ruled(Row, compare), (row: any) => row.id).check(
      Schema.isMaxLength(2),
    ),
  })
}

const Order = Schema.Struct({ id: Schema.String })
const related = (field: any) => {
  const Line = Schema.Struct({ id: Schema.String, x: field })
  const Lines = Relation.make('Line.order', Line, { cardinality: 'many' })
  const order = Path.from(Order)
  const every = (test: Compare) => Relation.every(order, Lines, (line: any) => test(inForm(line.x)))
  return { Lines, order, every }
}

const places: Readonly<Record<string, Place>> = {
  'an element, in every': folded(true, (xs, claim) => Arr.every(xs, claim)),
  'a field of an element, in every': folded(false, (xs, claim) => Arr.every(xs, claim)),
  'an element, in any': folded(true, (xs, claim) =>
    Bool.not(Arr.any(xs, (el: any) => Bool.not(claim(el)))),
  ),
  'an element, in count': folded(true, (xs, claim) => Eq.is(Arr.count(xs, claim), Arr.count(xs))),
  'an element, in sum': folded(true, (xs, claim) =>
    Eq.is(
      Arr.sum(xs, (el: any) => oneIf(claim(el))),
      Arr.count(xs),
    ),
  ),
  'an element, in min': folded(true, (xs, claim) =>
    Num.gte(
      Opt.getOrElse(
        Arr.min(xs, (el: any) => oneIf(claim(el))),
        1,
      ),
      1,
    ),
  ),
  'an element, in max': folded(true, (xs, claim) =>
    Num.lte(
      Opt.getOrElse(
        Arr.max(xs, (el: any) => oneIf(Bool.not(claim(el)))),
        0,
      ),
      0,
    ),
  ),
  'a row of a keyed list': {
    keeps: (field, compare, value) => {
      const { rows }: any = Path.from(keyedOf(field))
      const claim = Arr.every(rows, (row: any) => compare(inForm(row.x)))
      return isTrue(claim, {
        rows: Keyed.make<any, any, any>(keyedOf(field).fields.rows, [{ id: 1, x: value }]),
      })
    },
    answers: async (field, compare) => {
      const { rows }: any = Path.from(keyedOf(field))
      const claim = Arr.every(rows, (row: any) => compare(inForm(row.x)))
      return [await tag(Prove.invariant(keyedOf(field), claim, options))]
    },
  },
  'the row a patch leaves': stepped(
    (field, compare) => {
      const state = keyedOf(field, compare)
      const step: Step = Transition.make({
        state,
        input: Schema.Struct({ id: Schema.Int, v: field }),
        apply: ({ state, input }: any) => [
          Transition.patch(state.rows, input.id, () => ({ x: input.v }) as any),
        ],
      } as any)
      return { state, step }
    },
    (x, state) => ({ rows: Keyed.make(state.fields.rows, [{ id: 1, x }]) }),
    v => ({ id: 1, v }),
  ),
  'a related row': {
    keeps: (field, compare, value) => {
      const { Lines, every } = related(field)
      return isTrue(
        every(compare),
        Relation.withRows({ id: 'o' }, Lines, [{ id: 'l', x: value }] as any),
      )
    },
    answers: async (field, compare) => {
      const { Lines, order, every } = related(field)
      // What is assumed of the declared read settles nothing of another.
      const assumed = every(read => compare(() => read(declaredAs(formOf(field.ast)))))
      const facts = [Prove.whole(order, Lines), Prove.assume(assumed, 'declared')]
      return [await tag(Prove.invariant(Order, every(compare), { ...options, facts }))]
    },
  },
  'the state after a step': stepped(
    (field, compare) => {
      const state = Schema.Struct({ x: field })
      const step: Step = Transition.make({
        state,
        input: Schema.Struct({ v: field }),
        ensures: () => compare(at('next', 'x')),
        apply: ({ state, input }: any) => [Transition.set(state.x, input.v)],
      } as any)
      return { state, step }
    },
    x => ({ x }),
    v => ({ v }),
  ),
  'a place a rule of the state reads': stepped(
    (field, compare) => {
      const state = ruled(Schema.Struct({ x: field }), compare)
      const step: Step = Transition.make({
        state,
        input: Schema.Struct({ v: field }),
        apply: ({ state, input }: any) => [Transition.set(state.x, input.v)],
      } as any)
      return { state, step }
    },
    x => ({ x }),
    v => ({ v }),
  ),
  'the target of a migration': (() => {
    const move = (field: any, compare: Compare): any => {
      const From = Schema.Struct({ x: field })
      return Migration.make({
        from: From,
        to: ruled(From, compare),
        transform: ({ from }: any) => from,
      } as any)
    }
    return {
      keeps: (field, compare, x) => Result.isSuccess(Migration.run(move(field, compare), { x })),
      answers: async (field, compare) => [
        await tag(Prove.migration(move(field, compare), options)),
      ],
    }
  })(),
  'the result a migration promises': (() => {
    const move = (field: any, compare: Compare): any => {
      const From = Schema.Struct({ x: field })
      return Migration.make({
        from: From,
        to: From,
        transform: ({ from }: any) => from,
        ensures: () => compare(at('to', 'x')),
      } as any)
    }
    return {
      keeps: (field, compare, x) => isTrue(compare(at('to', 'x')), { to: { x } }),
      answers: async (field, compare) => [
        await tag(Prove.migration(move(field, compare), options)),
      ],
    }
  })(),
  'the result of a function': (() => {
    const made = (field: any, compare: Compare): any =>
      Fn.make({ a: field }, ({ a }: any) => a).ensures(() => compare(at('result')))
    return {
      keeps: (field, compare, a) => {
        const result = Expr.evaluate((Path.from(Schema.Struct({ a: field })) as any).a, { a })
        return isTrue(compare(at('result')), { result })
      },
      held: 'storage',
      readBefore: true,
      answers: async (field, compare) => [await tag(Prove.fn(made(field, compare), options))],
    }
  })(),
  'a field of the result of a function': (() => {
    const made = (field: Schema.Codec<any, any>, compare: Compare): any =>
      Fn.make({ a: Schema.Struct({ v: field }) }, ({ a }) => a).ensures(() =>
        compare(at('result', 'v')),
      )
    return {
      keeps: (field, compare, v) => {
        const { body } = made(field, compare)
        const result = Expr.evaluate(body, { a: { v } })
        return isTrue(compare(at('result', 'v')), { result })
      },
      held: 'storage',
      readBefore: true,
      over: inside,
      answers: async (field, compare) => [await tag(Prove.fn(made(field, compare), options))],
    }
  })(),
  'the result of a function, which no Schema describes': (() => {
    const made = (field: any, compare: Compare): any =>
      Fn.make({ c: Schema.Boolean, a: field, b: field }, ({ c, a, b }: any) =>
        Expr.when(c, { then: a, else: b }),
      ).ensures(() => compare(at('result')))
    return {
      keeps: (field, compare, a) => {
        const { body } = made(field, compare)
        const result = Expr.evaluate(body, { c: true, a, b: a })
        return isTrue(compare(at('result')), { result })
      },
      held: 'storage',
      readBefore: true,
      answers: async (field, compare) => [await tag(Prove.fn(made(field, compare), options))],
    }
  })(),
}

/**
 * What is asked of a pair of reads: whether they are equal, and whether each holds nothing.
 * The comparison is made as a node: `Eq.is` refuses a record that may leave out a field
 * beside a read with no Schema (row 323), and an artifact may still hold one.
 */
const asked = {
  equal: (l: any, r: any): Claim =>
    Opt.getOrElse(
      Expr.fromNode<any, boolean | null>(
        Node.Call({ op: Eq.isOp, args: [Path.nodeOf(l), Path.nodeOf(r)] }),
      ),
      true,
    ),
  absent: (l: any, r: any): Claim => Eq.is(Opt.isNone(l), Opt.isNone(r)),
}

describe('a read that is replaced gives the value held, or the claim is not proved', () => {
  // A later proof may be undecided for unrelated reasons. Check the substitution itself.
  it('only replaces a storage read when the replacement gives the same form', () => {
    const held = Path.nodeOf(at('input')(declaredAs('storage')))
    const replaced = (form: Form, declared: Declared) => {
      const read = Path.nodeOf(at('result')(form))
      return (
        replaceReads(
          read,
          ['result'],
          declared,
          () => read,
          () => some(held),
        ) === held
      )
    }
    for (const [schema, expected] of [
      [Schema.Option(Schema.Int), true],
      [Schema.Option(Schema.Option(Schema.Int)), false],
    ] as const) {
      const form = { ...declaredAs('storage'), ast: schema.ast }
      expect(replaced(form, schema.ast)).toBe(expected)
    }
    const logical = (value: Node.Node) => givesLogical(value, () => false)
    expect(replaced(declaredAs('storage'), logical)).toBe(true)
    expect(replaced(converting('storage'), logical)).toBe(false)
  })

  it.each(Object.entries(places))(
    '%s',
    async (_, { keeps, answers, readBefore, over = fields }) => {
      const wrong: Array<string> = []
      const proved: Array<string> = []
      let contradicted = 0
      for (const [name, [field, values]] of Object.entries(over)) {
        const asks = formsOf(field)
        for (const [index, left] of asks.entries()) {
          for (const right of asks.slice(index)) {
            for (const [question, goal] of Object.entries(asked)) {
              const compare: Compare = read => goal(read(left), read(right))
              if (values.every(value => keeps(field, compare, value))) {
                if (readBefore) proved.push(...(await answers(field, compare)))
                continue
              }
              contradicted++
              if ((await answers(field, compare)).includes('True')) {
                wrong.push(
                  `${question} of ${name}: ${[left, right].map(form => `${form.position} ${form.terminal}${form.ast === undefined ? '' : ' by its Schema'}`).join(' and ')}`,
                )
              }
            }
          }
        }
      }
      expect(wrong).toEqual([])
      if (readBefore) {
        // Each claim holds, so a prover may prove it: some it does, and it refutes none.
        expect(contradicted).toBe(0)
        expect(proved).toContain('True')
        expect(proved).not.toContain('False')
      } else expect(contradicted).toBeGreaterThan(0)
    },
    120_000,
  )

  it.each(Object.entries(places))(
    'the read its Schema declares is still proved: %s',
    async (_, { keeps, answers, held }) => {
      for (const [field, values] of [fields['an Option'], fields['null or an Option']]) {
        const declared = declaredAs(held ?? formOf(field.ast))
        const compare: Compare = read => asked.absent(read(declared), read(declared))
        expect(values.every(value => keeps(field, compare, value))).toBe(true)
        expect((await answers(field, compare))[0]).toBe('True')
      }
    },
    60_000,
  )
})
