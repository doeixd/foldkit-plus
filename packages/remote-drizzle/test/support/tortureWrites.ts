/**
 * Random declared writes over one Entity, and programs of them, as data that
 * shrinks: what `torture-writers.test.ts` sends to the memory writer and to
 * this package's writer on each database.
 */
import { Option, Schema } from 'effect'
import { Collation, Entity, Expr, Relation, Write } from 'foldkit-entity'
import { Mutation } from 'foldkit-remote'

/** `mulberry32`, and what a draw takes from it. */
export const drawer = (seed: number) => {
  let state = seed >>> 0
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    next,
    pick: <A>(items: ReadonlyArray<A>): A => items[Math.floor(next() * items.length)]!,
    some: <A>(items: ReadonlyArray<A>, chance: number): ReadonlyArray<A> =>
      items.filter(() => next() < chance),
  }
}
export type Draw = ReturnType<typeof drawer>

export const texts: ReadonlyArray<string> = [
  '',
  'a',
  'A',
  'bolt',
  'Bolt',
  "o'x",
  'a"b',
  '%',
  'a_',
  '\\',
  'é',
  'e\u0301',
  '😀',
  '\ufffd',
  '\ud800',
  'null',
  '$1 ? :x',
  "'; drop table items; --",
  'n'.repeat(400),
]
export const ints: ReadonlyArray<number> = [
  0,
  1,
  -1,
  2,
  3,
  10,
  2 ** 31 - 1,
  2 ** 31,
  2 ** 53 - 1,
  -(2 ** 53 - 1),
]
export const reals: ReadonlyArray<number> = [0, -0, 0.1, 0.2, -0.5, 3, 1e21, 1e300, 5e-324]
export const statuses = ['draft', 'live', 'done'] as const
export const ownerIds: ReadonlyArray<string> = ['o1', 'O1', 'o:2', "o'3", 'é 😀']
export const itemIds: ReadonlyArray<string> = ['i1', 'I1', 'i:2', 'Item:i1', "i'3", '%', 'é 😀']

const numbers = ['qty', 'held', 'weight'] as const
const words = ['name', 'label', 'note'] as const
const links = ['owner', 'shelf'] as const
type NumberField = (typeof numbers)[number]
type TextField = (typeof words)[number]
type Link = (typeof links)[number]
type Field = NumberField | TextField | 'status' | 'flag'
const fieldNames: ReadonlyArray<Field> = [...numbers, ...words, 'status', 'flag']

/** A term over the row (`r`), the row before (`b`, in an invariant) and the input (`i`). */
export type Said =
  | { readonly k: 'r' | 'b' | 'i'; readonly at: string }
  | { readonly k: 'lit'; readonly value: string | number | boolean }
  | { readonly k: 'op'; readonly op: string; readonly args: ReadonlyArray<Said> }
type Kind = 'num' | 'text' | 'bool'

const comparisons = ['lt', 'lte', 'gt', 'gte'] as const

const drawTerm = (
  { next, pick }: Draw,
  kind: Kind,
  depth: number,
  rows: ReadonlyArray<'r' | 'b'>,
  input: boolean,
): Said => {
  const go = (of: Kind, left: number): Said => {
    if (of === 'bool') {
      if (left <= 0) {
        return next() < 0.85
          ? { k: pick(rows), at: 'flag' }
          : { k: 'op', op: 'eqStatus', args: [{ k: 'lit', value: pick(statuses) }] }
      }
      const op = pick([
        'and',
        'or',
        'not',
        'isNull',
        'eqNum',
        'eqText',
        'eqStatus',
        'eqLink',
        'numOrder',
        'numOrder',
        'textOrder',
        'contains',
        'inText',
      ])
      const row = { k: pick(rows), at: 'status' } as const
      switch (op) {
        case 'and':
        case 'or':
          return { k: 'op', op, args: [go('bool', left - 1), go('bool', left - 1)] }
        case 'not':
          return { k: 'op', op, args: [go('bool', left - 1)] }
        case 'isNull':
          return {
            k: 'op',
            op,
            args: [next() < 0.5 ? { k: pick(rows), at: pick(['note', 'shelf']) } : go('num', 1)],
          }
        case 'eqNum':
          return { k: 'op', op: 'eq', args: [field('num'), go('num', left - 1)] }
        case 'eqText':
          return { k: 'op', op: 'eq', args: [field('text'), go('text', left - 1)] }
        case 'eqStatus':
          return { k: 'op', op: 'eq', args: [row, { k: 'lit', value: pick(statuses) }] }
        case 'eqLink':
          return {
            k: 'op',
            op: 'eq',
            args: [
              { k: pick(rows), at: pick(links) },
              { k: 'lit', value: pick(ownerIds) },
            ],
          }
        case 'numOrder':
          return { k: 'op', op: pick(comparisons), args: [go('num', left - 1), go('num', 1)] }
        case 'textOrder':
          return {
            k: 'op',
            op: `${pick(comparisons)}Text`,
            args: [field('text'), go('text', left - 1)],
          }
        case 'contains':
          return { k: 'op', op, args: [field('text'), { k: 'lit', value: pick(texts) }] }
        default:
          return {
            k: 'op',
            op: 'in',
            args: [
              field('text'),
              ...Array.from({ length: pick([1, 2]) }, (): Said => ({
                k: 'lit',
                value: pick(texts),
              })),
            ],
          }
      }
    }
    if (of === 'num' && left > 0 && next() < 0.5) {
      return { k: 'op', op: pick(['add', 'sub']), args: [go('num', left - 1), go('num', left - 1)] }
    }
    const roll = next()
    if (roll < 0.6 || (of === 'text' && roll < 0.65)) return field(of)
    if (input && roll < 0.8) return { k: 'i', at: of === 'num' ? 'n' : 't' }
    return { k: 'lit', value: of === 'num' ? pick(next() < 0.7 ? ints : reals) : pick(texts) }
  }
  const field = (of: 'num' | 'text'): Said => ({
    k: pick(rows),
    at: pick<string>(of === 'num' ? [...numbers, 'revision'] : words),
  })
  return go(kind, depth)
}

/** A declared write, as data. */
export interface Declared {
  readonly kind: 'Update' | 'Delete'
  readonly sets: ReadonlyArray<Field>
  readonly increments: ReadonlyArray<NumberField>
  readonly decrements: ReadonlyArray<NumberField>
  readonly computes: ReadonlyArray<readonly [Field, Said]>
  readonly links: ReadonlyArray<Link>
  readonly expect: boolean
  readonly when: Option.Option<Said>
  readonly becomes: Option.Option<Said>
}

/** One write sent: which declaration, and what its input holds. */
export interface Sent {
  readonly by: number | 'Insert'
  readonly id: string
  /** How far from the row's revision the write says it read it at. */
  readonly stale: number
  readonly input: Readonly<Record<string, unknown>>
}

export interface Program {
  readonly rules: ReadonlyArray<{ readonly before: boolean; readonly holds: Said }>
  readonly writes: ReadonlyArray<Declared>
  readonly rows: ReadonlyArray<Readonly<Record<string, unknown>>>
  readonly sends: ReadonlyArray<Sent>
}

const values = ({ next, pick }: Draw): Readonly<Record<Field, unknown>> => ({
  qty: pick(next() < 0.8 ? ints.slice(0, 6) : ints),
  held: pick(next() < 0.8 ? ints.slice(0, 6) : ints),
  weight: pick(reals),
  name: pick(texts),
  label: pick(texts),
  note: next() < 0.4 ? null : pick(texts),
  status: pick(statuses),
  flag: next() < 0.5,
})
const linkValues = ({ next, pick }: Draw) => ({
  ownerId: pick(ownerIds),
  shelfId: next() < 0.4 ? null : pick(ownerIds),
})

const drawDeclared = (draw: Draw): Declared => {
  const { next, pick, some } = draw
  const free = new Set(fieldNames)
  const take = <F extends Field>(of: ReadonlyArray<F>, chance: number): ReadonlyArray<F> =>
    some(
      of.filter(each => free.has(each)),
      chance,
    ).map(each => {
      free.delete(each)
      return each
    })
  const kind = next() < 0.85 ? 'Update' : 'Delete'
  const kindOf = (name: Field): Kind =>
    name === 'flag' ? 'bool' : numbers.some(each => each === name) ? 'num' : 'text'
  const written = kind === 'Update'
  const increments = written ? take(numbers, 0.2) : []
  const decrements = written ? take(numbers, 0.12) : []
  const computes = written
    ? take([...numbers, ...words], 0.18).map(
        name => [name, drawTerm(draw, kindOf(name), pick([0, 1, 2]), ['r'], true)] as const,
      )
    : []
  const sets = written ? take(fieldNames, 0.25) : []
  return {
    kind,
    sets,
    increments,
    decrements,
    computes,
    links: written ? some(links, 0.2) : [],
    expect: next() < 0.55,
    when:
      next() < 0.45
        ? Option.some(drawTerm(draw, 'bool', pick([1, 2, 3]), ['r'], true))
        : Option.none(),
    becomes:
      written && next() < 0.15
        ? Option.some(drawTerm(draw, 'bool', pick([1, 2]), ['r'], false))
        : Option.none(),
  }
}

export const drawProgram = (draw: Draw, length: number): Program => {
  const { next, pick, some } = draw
  const writes = Array.from({ length: 8 }, () => drawDeclared(draw))
  const id = () => (next() < 0.92 ? pick(itemIds) : 'gone')
  return {
    rules: Array.from({ length: pick([0, 1, 1, 2]) }, () => {
      const before = next() < 0.35
      return {
        before,
        holds: drawTerm(draw, 'bool', pick([1, 2, 3]), before ? ['r', 'b'] : ['r'], false),
      }
    }),
    writes,
    rows: some(itemIds, 0.7).map(each => ({
      id: each,
      ...values(draw),
      revision: pick([0, 1, 7, 2 ** 53 - 2]),
      ...linkValues(draw),
    })),
    sends: Array.from({ length }, () => ({
      by: next() < 0.15 ? 'Insert' : Math.floor(next() * writes.length),
      id: id(),
      stale: next() < 0.8 ? 0 : pick([-1, 1, 5]),
      input: {
        ...values(draw),
        ...linkValues(draw),
        n: pick(ints),
        t: pick(texts),
        by_qty: pick(ints.slice(0, 7)),
        by_held: pick(ints.slice(0, 7)),
        by_weight: pick(reals),
      },
    })),
  }
}

/** A program that sends its one write to one row, for a fault said on its own. */
export const oneWrite = (
  write: Partial<Declared>,
  input: Readonly<Record<string, unknown>>,
  rules: Program['rules'] = [],
  id = 'i1',
): Program => ({
  rules,
  writes: [
    {
      kind: 'Update',
      sets: [],
      increments: [],
      decrements: [],
      computes: [],
      links: [],
      expect: true,
      when: Option.none(),
      becomes: Option.none(),
      ...write,
    },
  ],
  rows: [
    {
      id: 'i1',
      name: 'bolt',
      label: 'a',
      note: null,
      status: 'draft',
      qty: 2,
      held: 1,
      weight: 3,
      flag: false,
      revision: 1,
      ownerId: 'o1',
      shelfId: null,
    },
  ],
  sends: [{ by: 0, id, stale: 0, input }],
})

/** Every smaller program: a write sent fewer, a rule fewer, a declaration that says less. */
export const smallerProgram = (program: Program): ReadonlyArray<Program> => {
  const without = <A>(items: ReadonlyArray<A>, at: number) => items.filter((_, each) => each !== at)
  const less = (said: Said): ReadonlyArray<Said> =>
    said.k !== 'op'
      ? []
      : [
          ...(said.op === 'and' || said.op === 'or' || said.op === 'not' ? said.args : []),
          ...(said.op === 'add' || said.op === 'sub' ? said.args : []),
          ...said.args.flatMap((arg, at) =>
            less(arg).map(each => ({
              ...said,
              args: said.args.map((old, index) => (index === at ? each : old)),
            })),
          ),
        ]
  const halves =
    program.sends.length > 6
      ? [
          program.sends.slice(0, program.sends.length / 2),
          program.sends.slice(program.sends.length / 2),
        ].map(sends => ({ ...program, sends }))
      : []
  const sent = new Set(program.sends.map(({ by }) => by))
  return [
    ...halves,
    ...program.sends.map((_, at) => ({ ...program, sends: without(program.sends, at) })),
    ...program.rows.map((_, at) => ({ ...program, rows: without(program.rows, at) })),
    ...program.rules.map((_, at) => ({ ...program, rules: without(program.rules, at) })),
    ...program.rules.flatMap((rule, at) =>
      less(rule.holds).map(holds => ({
        ...program,
        rules: program.rules.map((old, index) => (index === at ? { ...rule, holds } : old)),
      })),
    ),
    ...program.writes.flatMap((write, at) => {
      if (!sent.has(at)) return []
      const each: ReadonlyArray<Declared> = [
        ...write.sets.map((_, index) => ({ ...write, sets: without(write.sets, index) })),
        ...write.increments.map((_, index) => ({
          ...write,
          increments: without(write.increments, index),
        })),
        ...write.decrements.map((_, index) => ({
          ...write,
          decrements: without(write.decrements, index),
        })),
        ...write.computes.map((_, index) => ({
          ...write,
          computes: without(write.computes, index),
        })),
        ...write.computes.flatMap(([name, said], index) =>
          less(said).map(small => ({
            ...write,
            computes: write.computes.map((old, other) =>
              other === index ? ([name, small] as const) : old,
            ),
          })),
        ),
        ...write.links.map((_, index) => ({ ...write, links: without(write.links, index) })),
        ...(write.expect ? [{ ...write, expect: false }] : []),
        ...Option.match(write.when, {
          onNone: () => [],
          onSome: said => [
            { ...write, when: Option.none() },
            ...less(said).map(small => ({ ...write, when: Option.some(small) })),
          ],
        }),
        ...Option.match(write.becomes, {
          onNone: () => [],
          onSome: said => [
            { ...write, becomes: Option.none() },
            ...less(said).map(small => ({ ...write, becomes: Option.some(small) })),
          ],
        }),
      ]
      return each.map(declared => ({
        ...program,
        writes: program.writes.map((old, index) => (index === at ? declared : old)),
      }))
    }),
  ]
}

// Programs as Entities and writes.

const ItemShape = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  label: Schema.String,
  note: Schema.NullOr(Schema.String),
  status: Schema.Literals(statuses),
  qty: Schema.Int,
  held: Schema.Int,
  weight: Schema.Finite,
  flag: Schema.Boolean,
  revision: Schema.Int,
})

type Rows = Readonly<Record<string, never>>
const binary = { collation: Collation.binary }

/** `said` as an expression: its terms are drawn by kind, which no type here knows. */
const expression = (
  said: Said,
  rows: { readonly r: Rows; readonly b?: Rows; readonly i?: Rows },
): never => {
  const go = (each: Said): never => {
    if (each.k === 'lit') return each.value as never
    if (each.k !== 'op') return rows[each.k]![each.at]!
    const args = each.args.map(go)
    const [left, right] = args as [never, never]
    const make = (): unknown => {
      switch (each.op) {
        case 'and':
          return Expr.and(left, right)
        case 'or':
          return Expr.or(left, right)
        case 'not':
          return Expr.not(left)
        case 'isNull':
          return Expr.isNull(left)
        case 'eq':
          return Expr.eq(left, right)
        case 'eqStatus':
          return Expr.eq(rows.r['status']!, left)
        case 'contains':
          return Expr.contains(left, right)
        case 'in':
          return Expr.in(left, args.slice(1))
        case 'add':
          return Expr.add(left, right)
        case 'sub':
          return Expr.sub(left, right)
        case 'lt':
        case 'lte':
        case 'gt':
        case 'gte':
          return Expr[each.op](left, right)
        case 'ltText':
          return Expr.lt(left, right, binary)
        case 'lteText':
          return Expr.lte(left, right, binary)
        case 'gtText':
          return Expr.gt(left, right, binary)
        case 'gteText':
          return Expr.gte(left, right, binary)
        default:
          throw new Error(`no operation ${each.op}`)
      }
    }
    return make() as never
  }
  return go(said)
}

/** The Entities a program's rules make; a rule its builder refuses is left out and counted. */
export const domainOf = (program: Program) => {
  const Base = {
    Owner: Entity.define('Owner', Schema.Struct({ id: Schema.String })),
    Item: Entity.define('Item', ItemShape),
  }
  const Related = Entity.relate(Base, {
    Item: {
      owner: Relation.one(Base.Owner),
      shelf: Relation.one(Base.Owner, { optional: true }),
    },
  })
  let refused = 0
  program.rules.forEach(({ before, holds }, at) => {
    try {
      const step = before ? Entity.transition : Entity.invariant
      step<typeof Related.Item>(
        `rule${at}`,
        rows =>
          expression(holds, {
            r: rows.after as unknown as Rows,
            b: rows.before as unknown as Rows,
          }),
        { message: `rule ${at}` },
      )(Related.Item)
    } catch {
      refused++
    }
  })
  return { Owner: Related.Owner, Item: Related.Item, refused }
}
export type Domain = ReturnType<typeof domainOf>

const amount = { qty: Schema.Int, held: Schema.Int, weight: Schema.Finite } as const

const uses = (said: Said, key: string): boolean =>
  said.k === 'op' ? said.args.some(each => uses(each, key)) : said.k === 'i' && said.at === key

/** The mutation of a declaration, and the keys its input takes; throws where a builder refuses it. */
export const mutationOf = ({ Item }: Domain, write: Declared, at: number) => {
  const read = [...write.computes.map(([, said]) => said), ...Option.toArray(write.when)]
  const keys: Record<string, Schema.Top> = { id: Schema.String }
  const mapped: Record<string, unknown> = {}
  if (write.expect) keys['revision'] = Schema.Int
  for (const name of write.sets) keys[name] = ItemShape.fields[name]
  for (const name of [...write.increments, ...write.decrements]) {
    keys[`by_${name}`] = amount[name]
    mapped[`by_${name}`] = Entity.unmapped
  }
  for (const [key, schema] of [
    ['n', Schema.Int],
    ['t', Schema.String],
  ] as const) {
    if (!read.some(said => uses(said, key))) continue
    keys[key] = schema
    mapped[key] = Entity.unmapped
  }
  for (const name of write.links) {
    keys[`${name}Id`] = name === 'shelf' ? Schema.NullOr(Schema.String) : Schema.String
    mapped[`${name}Id`] = name
  }
  const input = Entity.input(Item, Schema.Struct(keys), mapped as never)
  const by = (names: ReadonlyArray<NumberField>) =>
    Object.fromEntries(names.map(name => [name, `by_${name}`]))
  const over = (said: Said) => (given: { readonly row: unknown; readonly input: unknown }) =>
    expression(said, { r: given.row as Rows, i: given.input as Rows })
  const options = {
    id: 'id',
    ...(write.expect ? { expect: 'revision' } : {}),
    ...Option.match(write.when, { onNone: () => ({}), onSome: said => ({ when: over(said) }) }),
    ...Option.match(write.becomes, {
      onNone: () => ({}),
      onSome: said => ({
        becomes: Entity.refine(Item, `State${at}`, rows =>
          expression(said, { r: rows.row as unknown as Rows }),
        ),
      }),
    }),
    ...(write.increments.length > 0 ? { increment: by(write.increments) } : {}),
    ...(write.decrements.length > 0 ? { decrement: by(write.decrements) } : {}),
    ...(write.computes.length > 0
      ? { compute: Object.fromEntries(write.computes.map(([name, said]) => [name, over(said)])) }
      : {}),
  }
  const made =
    write.kind === 'Delete'
      ? Write.delete(input, options as never)
      : Write.update(input, options as never)
  return { mutation: Mutation.write(`Write${at}`, made as never), keys: Object.keys(keys) }
}

export const insertOf = ({ Item }: Domain) => ({
  mutation: Mutation.write(
    'Insert',
    Write.insert(
      Entity.input(
        Item,
        Schema.Struct({
          ...ItemShape.fields,
          ownerId: Schema.String,
          shelfId: Schema.NullOr(Schema.String),
        }),
        { ownerId: 'owner', shelfId: 'shelf' },
      ),
      { id: 'id' },
    ),
  ),
  keys: [...Object.keys(ItemShape.fields), 'ownerId', 'shelfId'],
})
