/**
 * A registered symbol (`Symbol.for(name)`) is the same in every copy of the
 * package, and in data: Effect's JSON codec turns the text `Symbol(name)` back
 * into it under a Schema with a symbol-keyed record. So a mark is a claim, and
 * only what this copy made is proof. Every registered symbol in `src` has a row
 * here, and a decoded value that carries it reads, at every reader, as the same
 * value carrying a symbol nobody knows, or is refused.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, For, Opt, Path, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Kit from '@doeixd/metakit/kit'
import * as Machine from '@doeixd/metakit/machine'
import * as Operation from '@doeixd/metakit/operation'

/**
 * Why a mark on data decides nothing. `types`: only the type checker reads it.
 * `tool`: Node or the build plugin reads it, off a function. `refusal`: it
 * words a refusal. `function`: it is read to reach a function beside it, which
 * data cannot hold; code that builds such an object by hand still can, which is
 * row 305's to close. `made`: it is read only off a value this copy is known to
 * have made. `open`: it still decides (`known`).
 */
type Verdict = 'types' | 'tool' | 'refusal' | 'function' | 'made' | 'open'

const marks: Readonly<Record<string, Verdict>> = {
  '@doeixd/metakit/Compiled': 'tool',
  '@doeixd/metakit/DeferredCompile': 'tool',
  '@doeixd/metakit/HeldList': 'refusal',
  '@doeixd/metakit/KeyedTable': 'refusal',
  '@doeixd/metakit/pass/Annotated': 'types',
  'metakit/Expr': 'refusal',
  'metakit/Fn': 'types',
  'metakit/ForFields': 'open',
  'metakit/ForRange': 'open',
  'metakit/ForTable': 'open',
  'metakit/Kept': 'types',
  'metakit/Machine.lift': 'function',
  'metakit/Machine.places': 'function',
  'metakit/Machine.states': 'function',
  'metakit/Operation': 'types',
  'metakit/Path': 'refusal',
  'metakit/Path.holdsOption': 'made',
  'metakit/Path.rawAst': 'made',
  'metakit/Path.underOption': 'made',
  'metakit/Rec.schemas': 'made',
  'metakit/Relation': 'types',
  'metakit/carrier:${id}': 'open',
  'metakit/eachGuard': 'function',
  'metakit/eachPatch': 'function',
  'metakit/eachRow': 'function',
  'metakit/kit/Carrier': 'types',
  'metakit/kit/Ref': 'open',
  'metakit/kit/RefTable': 'types',
  'nodejs.util.inspect.custom': 'tool',
}

/** The readers an `open` mark still decides something for, until row 305's first build. The list may only shrink. */
const known: Readonly<Record<string, ReadonlyArray<string>>> = {
  'metakit/ForFields': ['a source of For'],
  'metakit/ForRange': ['a source of For'],
  'metakit/ForTable': ['a source of For'],
  'metakit/carrier:${id}': ['a carried reader'],
  'metakit/kit/Ref': ['a reference'],
}

/** A name read from a wire: it only steps to a symbol key the receiver's own Schema declares. */
const fromWire = 'historyWire.ts: key'

/** The readers that refuse a record whether or not it carries a mark: a mark must not make them answer. */
const refusing: ReadonlyArray<string> = [
  'arr.count, evaluated',
  'arr.count, compiled',
  'arr.count, prepared',
  'arr.count, residual',
  'arr.any, evaluated',
  'arr.any, prepared',
  'arr.any, residual',
  'a literal',
  'an operand',
  'a condition',
  'a place written',
  'a composed path',
  'a source of For',
  'a machine',
  'a child machine',
  'an operation implemented',
]

const src = join(import.meta.dirname, '../src')
/** Each name `src` registers; a key held in a constant is looked up in its module. */
const registered = (): ReadonlyArray<string> =>
  readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter(file => file.endsWith('.ts'))
    .flatMap(file => {
      const text = readFileSync(join(src, file), 'utf8')
      const constant = (name: string) =>
        new RegExp(`const ${name} = '([^']+)'`).exec(text)?.[1] ?? `${file}: ${name}`
      return [...text.matchAll(/Symbol\.for\((?:['"`]([^'"`]+)['"`]|(\w+))/g)].map(
        ([, literal, name]) => literal ?? constant(name!),
      )
    })

const Bag = Schema.StructWithRest(Schema.Struct({}), [
  Schema.Record(Schema.String, Schema.Unknown),
  Schema.Record(Schema.Symbol, Schema.Unknown),
])
const stranger = 'nobody/knows'
const Slot = Kit.readerSlot<() => string>()('slot')
const slotMark = 'metakit/carrier:slot'

/** A value a sender wrote, carrying `name` beside every field a reader of some mark looks for. */
const sent = (name: string, payload: unknown): object =>
  Schema.decodeUnknownSync(Schema.toCodecJson(Bag))({
    [`Symbol(${name})`]: payload,
    _tag: 'Path',
    name: 'n',
    label: 'l',
    start: 1,
    end: 3,
    values: [1, 2],
    entries: [{ name: 'a', each: 1 }],
    path: { node: { _tag: 'Path', segments: ['a'] } },
    node: { _tag: 'Lit', value: true },
    segments: ['a'],
    descriptor: { id: 'x', version: 1 },
    transitions: {},
    size: 9,
    length: 2,
  })
const payloads = [true, 'x', [], [{ segments: ['a'] }], { entries: [], fields: {} }]

const Env = Schema.Struct({ held: Schema.Unknown, same: Schema.Unknown })
type Env = typeof Env.Type
const $ = Path.forSchema(Env)
const State = Schema.Struct({ held: Schema.Unknown, n: Schema.Int })
// cast: an untyped caller's call, which the types refuse
const untyped = (value: unknown): never => value as never
// cast: as above, a place that may hold anything read as a list
const list = $.held as Expr.Expr<Env, ReadonlyArray<unknown>>

const terms: Readonly<Record<string, Expr.Expr<Env, unknown>>> = {
  'a read': $.held,
  'null.isNull': Opt.isNone($.held),
  'eq.is': Eq.is($.held, $.same),
  'arr.count': Arr.count(list),
  'arr.any': Arr.any(list, () => Expr.lit(true)),
}

/** Every place a program hands a value to this package, and what it answers. */
const readers: Readonly<Record<string, (value: object) => unknown>> = {
  ...Object.fromEntries(
    Object.entries(terms).flatMap(([name, term]) => {
      const env = (value: object) => ({ held: value, same: value })
      return [
        [`${name}, evaluated`, (value: object) => Result.merge(Expr.evalResult(term, env(value)))],
        [`${name}, compiled`, (value: object) => Compile.expr(term)(env(value))],
        [
          `${name}, prepared`,
          (value: object) => Effect.runSync(Interpreter.prepare(term)).evaluateSync(env(value)),
        ],
        [
          `${name}, residual`,
          (value: object) =>
            Result.merge(Expr.evalResult(Expr.residualize(term, { held: value }), env(value))),
        ],
      ]
    }),
  ),
  'a literal': value => Result.merge(Expr.evalResult(Expr.lit(untyped(value)), {})),
  'an operand': value =>
    Result.merge(Expr.evalResult(Eq.is($.held, untyped(value)), { held: value, same: 1 })),
  'a condition': value =>
    Result.merge(Expr.evalResult(Expr.when(untyped(value), { then: 1, else: 2 }), {})),
  'a state a step keeps': value => {
    const Count = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.n, 1)],
    })
    return [
      Transition.step(Count, { held: value, n: 0 }, {}),
      Compile.transition(Count)({ held: value, n: 0 }, {}),
    ]
  },
  'an input a step stores': value =>
    Transition.step(
      Transition.make({
        state: State,
        input: Schema.Struct({ held: Schema.Unknown }),
        apply: ({ state, input }) => [Transition.set(state.held, input.held)],
      }),
      { held: 1, n: 0 },
      { held: value },
    ),
  'a place written': value =>
    Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: () => [Transition.set(untyped(value), untyped(1))],
    }),
  'a composed path': value => Path.compose(untyped(value), untyped($.held)),
  // Printing an accepted source can refuse its forged node after expansion has already used it.
  'a source of For': value => Expr.isExpr(For.count(untyped(value), () => Expr.lit(true))),
  'a machine': value => Machine.make(untyped({ state: State, transitions: {}, states: value })),
  'a child machine': value => Machine.each(untyped($.held), untyped(value)),
  'an operation implemented': value =>
    Operation.implement(
      untyped(value),
      untyped(() => 1),
    ),
  'a table of implementations': value => Operation.implementations(untyped(value)),
  'a reference': value => Kit.isRef(value),
  'a carried reader': value => Kit.hasReader(value, Slot),
}

/** What a reader answers, as text that names no symbol; every refusal is one answer. */
const answer = (read: (value: object) => unknown, name: string, payload: unknown): string => {
  try {
    const given = read(sent(name, payload))
    const shown = Expr.isExpr(given) ? Expr.show(given) : given
    const seen = new WeakSet<object>()
    const text = (value: unknown): unknown => {
      if (typeof value === 'function') return 'function'
      if (typeof value !== 'object' || value === null) return String(value)
      if (seen.has(value)) return 'again'
      seen.add(value)
      if (Option.isOption(value))
        return ['Option', Option.match(value, { onNone: () => [], onSome: text })]
      return Reflect.ownKeys(value).map(key => [
        String(key).replace(name, 'mark'),
        text(Reflect.get(value, key)),
      ])
    }
    const refused =
      JSON.stringify(text(shown)).includes('"Refusal"') ||
      (Result.isResult(given) && Result.isFailure(given))
    return refused ? 'refused' : JSON.stringify(text(shown))
  } catch (error) {
    // What the language throws where code reads what a value only claimed to hold; a refusal names its reason.
    return /^Cannot |is not a function|is not iterable/.test(String(Object(error).message))
      ? 'crashed'
      : 'refused'
  }
}

describe('a registered symbol', () => {
  it('is `open` in its row exactly where a reader is known to heed it', () => {
    const open = Object.keys(marks).filter(name => marks[name] === 'open')
    expect(Object.keys(known)).toEqual(open)
  })

  it('has a row for each name the source registers, and no other', () => {
    expect([...new Set(registered())].sort()).toEqual([...Object.keys(marks), fromWire].sort())
  })

  it.each(Object.keys(marks).map(name => name.replace('${id}', 'slot')))(
    'decides nothing where a decoded value carries %s',
    name => {
      expect(Reflect.ownKeys(sent(name, true))).toContain(Symbol.for(name))
      const decided = Object.entries(readers)
        .filter(([, read]) =>
          payloads.some(payload => {
            const got = answer(read, name, payload)
            return got !== 'refused' && got !== answer(read, stranger, payload)
          }),
        )
        .map(([reader]) => reader)
      expect(decided).toEqual(known[name === slotMark ? 'metakit/carrier:${id}' : name] ?? [])
    },
  )

  it('is compared at readers that answer: only these refuse the record without a mark', () => {
    const refused = Object.entries(readers)
      .filter(([, read]) => ['refused', 'crashed'].includes(answer(read, stranger, true)))
      .map(([reader]) => reader)
    expect(refused).toEqual(refusing)
  })
})
