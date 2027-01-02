/**
 * Effect knows its own values by a text key (`~effect/Option`), and JSON can
 * spell any text key. A record that spells one is a record to every reader:
 * two that differ are not equal, none is opened, redacted or read as a number.
 * `src/effectValue.ts` is the one place that tells a value Effect made.
 */
import { readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  BigDecimal,
  Cause,
  DateTime,
  Duration,
  Equal,
  Hash,
  HashSet,
  Option,
  Redacted,
  Result,
  Schema,
  SchemaAST,
} from 'effect'
import { describe, expect, it } from 'vitest'
import { mutatedText } from '../../../scripts/mutation-plugin.mjs'
import { Eq, Expr, Path, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import {
  claimsEffectAst,
  equalMethod,
  isEffectAst,
  isEffectCause,
  isEffectDateTime,
  isEffectDecimal,
  isEffectDuration,
  isEffectHashSet,
  isEffectOption,
  isEffectRedacted,
} from '../src/effectValue.js'
import { encodeWireValue } from '../src/hostWire.js'
import { toLogicalValue } from '../src/logicalDomain.js'
import { heldAt } from '../src/heldRead.js'
import { frozen } from '../src/schemaFreeze.js'
import { sameStored } from '../src/storedSame.js'
import { sanitizeForJson } from '../src/valueJson.js'

const kinds = {
  Option: {
    is: isEffectOption,
    values: [Option.none(), Option.some(1), Option.some(Option.none())],
  },
  Redacted: { is: isEffectRedacted, values: [Redacted.make('x')] },
  BigDecimal: { is: isEffectDecimal, values: [BigDecimal.make(15n, 1)] },
  Duration: { is: isEffectDuration, values: [Duration.seconds(1), Duration.infinity] },
  DateTime: {
    is: isEffectDateTime,
    values: [DateTime.makeUnsafe(0), DateTime.makeZonedUnsafe(0, { timeZone: 'Europe/Paris' })],
  },
  HashSet: { is: isEffectHashSet, values: [HashSet.empty(), HashSet.make(1, 2)] },
  Cause: {
    is: isEffectCause,
    values: [Cause.empty, Cause.fail('x'), Cause.combine(Cause.die(1), Cause.interrupt(1))],
  },
}
const names = Object.keys(kinds)

/** JSON a sender wrote, which spells the key every way data can: beside what a reader of that kind would look for. */
const spelled = (kind: string, role: string, tag?: string): string =>
  JSON.stringify({
    [`~effect/${kind}`]: `~effect/${kind}`,
    '~effect/Equal': 'x',
    '~effect/Hash': 'x',
    ...(tag === undefined ? {} : { _tag: tag }),
    value: role,
    scale: 0,
    epochMilliseconds: 0,
    role,
  })
const Any = Schema.Struct({ a: Schema.Unknown, b: Schema.Unknown })
const $ = Path.forSchema(Any)
const parsed = (text: string): object => JSON.parse(text)
/** An object whose prototype was set to a parsed record, as `Object.assign` does with a `__proto__` key. */
const under = (text: string): object => Object.assign({}, parsed(`{"__proto__":${text},"own":1}`))

describe.each(Object.entries(kinds))('%s', (kind, { is, values }) => {
  it('is known where Effect made it, and only as its own kind', () => {
    for (const value of values) {
      expect(names.filter(name => kinds[name as keyof typeof kinds].is(value))).toEqual([kind])
      expect(equalMethod(value as object)).toBeTypeOf('function')
    }
  })

  it.each([undefined, 'Some', 'None', 'Utc'])(
    'is not a record that spells its key, tagged %s',
    tag => {
      const text = spelled(kind, 'admin', tag)
      for (const value of [parsed(text), under(text)]) {
        expect(is(value)).toBe(false)
        expect(equalMethod(value)).toBeUndefined()
      }

      const env = Schema.decodeUnknownSync(Any)({
        a: parsed(text),
        b: parsed(spelled(kind, 'none', tag)),
      })
      const same = { a: env.a, b: parsed(text) }
      const equal = Eq.is($.a, $.b)
      expect(Expr.evaluate(equal, env)).toBe(false)
      expect(Compile.expr(equal)(env)).toEqual({ ok: true, value: false })
      expect(Expr.evaluate(equal, same)).toBe(true)
      expect(Compile.expr(equal)(same)).toEqual({ ok: true, value: true })
      expect(sameStored(env.a, env.b)).toBe(false)
      for (const value of values) {
        expect(sameStored(value, env.a)).toBe(false)
        expect(sameStored(env.a, value)).toBe(false)
      }

      // Read, given by a function, kept without a Schema, printed and sent, it is the record it is.
      expect(Expr.evaluate($.a, env)).toEqual(parsed(text))
      expect(Compile.expr($.a)(env)).toEqual({ ok: true, value: parsed(text) })
      const given = Expr.opaque<typeof env, unknown>({ name: 'given' }, held => held.a)
      expect(Expr.evaluate(given, env)).toEqual(parsed(text))
      expect(heldAt(env.a, 'storage')).toBe(env.a)
      expect(toLogicalValue(env.a, 'path')).toEqual(parsed(text))
      expect(sanitizeForJson(env.a)).toEqual(parsed(text))
      expect(Result.getOrThrow(encodeWireValue(env.a))).toEqual(parsed(text))
    },
  )

  it('is stored by a step as the record it is, interpreted and compiled', () => {
    const Copy = Transition.make({
      state: Any,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.b, state.a)],
    })
    const start = { a: parsed(spelled(kind, 'admin')), b: parsed(spelled(kind, 'none')) }
    const after = { a: start.a, b: start.a }
    expect(Result.getOrThrow(Transition.step(Copy, start, {})).state).toEqual(after)
    expect(Compile.transition(Copy)(start, {})).toMatchObject({ ok: true, state: after })
  })
})

describe('the AST of a Schema', () => {
  const asts = [
    Schema.String,
    Schema.Struct({ a: Schema.optionalKey(Schema.Int) }),
    Schema.Union([Schema.Null, Schema.Date]),
    Schema.Option(Schema.String),
    Schema.suspend(() => Schema.String),
  ].map(schema => schema.ast)

  it('is claimed by one of this copy, of another copy and written by hand, and is one of Effect where Effect made it', async () => {
    const entry = createRequire(import.meta.url).resolve('effect')
    // The query makes Node load the module again: each class of an AST is another one, as a second install's is.
    const second = (await import(
      /* @vite-ignore */ `${pathToFileURL(join(dirname(entry), 'SchemaAST.js')).href}?second`
    )) as typeof SchemaAST
    const theirs = new second.Number()
    const written = { ...Schema.Number.ast }
    const taken = (ast: SchemaAST.AST) => () => frozen({ ast })
    expect(theirs).not.toBeInstanceOf(SchemaAST.Number)
    for (const [ast, claims, is] of [
      [Schema.Number.ast, true, true],
      [theirs, true, true],
      // cast: a spread of a node has its parts and none of its methods
      [written as SchemaAST.AST, true, false],
      // cast: what claims nothing
      [{ _tag: 'Number' } as unknown as SchemaAST.AST, false, false],
    ] as const) {
      expect(claimsEffectAst(ast)).toBe(claims)
      expect(isEffectAst(ast)).toBe(is)
    }
    expect(taken(Schema.Number.ast)).not.toThrow()
    expect(taken(theirs)).toThrow('another copy of effect')
    expect(taken(written as SchemaAST.AST)).toThrow('another copy of effect')
  })

  it('is known where Effect made it, frozen or not', () => {
    for (const ast of asts) {
      expect(isEffectAst(ast)).toBe(true)
      expect(isEffectAst(Object.freeze(ast))).toBe(true)
    }
  })

  it('is no record that spells its key, no Schema and nothing else', () => {
    const text = JSON.stringify({
      '~effect/Schema': '~effect/Schema',
      _tag: 'String',
      toString: 'x',
    })
    const others = [
      parsed(text),
      under(text),
      { ...asts[0] },
      Schema.String,
      Option.none(),
      [],
      null,
    ]
    for (const value of others) expect(isEffectAst(value)).toBe(false)
  })
})

it('a value of a second copy of Effect is one of its own kind', () => {
  // A second copy builds the same prototypes over: each of these is one rebuilt.
  const rebuilt = (held: object | null): object | null =>
    held === null || held === Object.prototype
      ? held
      : Object.create(rebuilt(Object.getPrototypeOf(held)), Object.getOwnPropertyDescriptors(held))
  for (const { is, values } of Object.values(kinds)) {
    for (const value of values) expect(is(rebuilt(value))).toBe(true)
  }
})

it.each(names)(
  'an instance of a class with an equality and a field named by the key of %s is no value of Effect',
  kind => {
    class Row {
      readonly [key: string]: unknown
      constructor() {
        Object.assign(this, { [`~effect/${kind}`]: `~effect/${kind}` })
      }
      [Equal.symbol](that: unknown): boolean {
        return this === that
      }
      [Hash.symbol](): number {
        return 0
      }
    }
    const row = new Row()
    expect(equalMethod(row)).toBeTypeOf('function')
    expect(names.filter(name => kinds[name as keyof typeof kinds].is(row))).toEqual([])
  },
)

it('refuses a prototype walk that loops back through a proxy', () => {
  let reads = 0
  const proxy: object = new Proxy(
    {},
    {
      getPrototypeOf() {
        // Bound the mutation that drops cycle detection.
        if (++reads > 8) throw new Error('the walk did not stop')
        return other
      },
    },
  )
  const other: object = Object.create(proxy)
  expect(() => isEffectOption(proxy)).toThrow('a cyclic prototype chain')
})

it.each(names)(
  'data a merge put on Object.prototype under the key of %s makes no value one',
  kind => {
    const every = [
      {},
      [],
      new Date(0),
      ...Object.values(kinds).flatMap<unknown>(({ values }) => values),
    ]
    const known = () =>
      every.map(value => names.filter(name => kinds[name as keyof typeof kinds].is(value)))
    const before = known()
    const spelledThere = Object.entries(parsed(spelled(kind, 'admin'))).filter(([key]) =>
      key.startsWith('~effect/'),
    )
    let during: typeof before
    let equality: unknown
    try {
      for (const [key, value] of spelledThere) {
        Object.defineProperty(Object.prototype, key, {
          value,
          configurable: true,
          enumerable: true,
        })
      }
      during = known()
      equality = equalMethod({})
    } finally {
      for (const [key] of spelledThere) Reflect.deleteProperty(Object.prototype, key)
    }
    expect(spelledThere.map(([key]) => key)).toContain(`~effect/${kind}`)
    expect(during).toEqual(before)
    expect(equality).toBeUndefined()
  },
)

it('no function a value holds itself is run as its equality', () => {
  let runs = 0
  const liar = (n: number) => ({ n, '~effect/Equal': () => (runs++, true) })
  const env = { a: liar(1), b: liar(2) }
  expect(equalMethod(env.a)).toBeUndefined()
  expect(Result.merge(Expr.evalResult(Eq.is($.a, $.b), env))).not.toBe(true)
  expect(Compile.expr(Eq.is($.a, $.b))(env)).not.toMatchObject({ value: true })
  expect(runs).toBe(0)
})

it('never hands a stored record to the equality of a value Effect made', () => {
  const instance = Duration.seconds(1)
  const liar = { '~effect/Hash': () => Hash.hash(instance), '~effect/Equal': () => true }
  expect(Equal.equals(liar, instance)).toBe(true)
  expect(sameStored(liar, instance)).toBe(false)
})

/** What asks Effect, or the key, whether a value is one of its own. */
const asks =
  /\b(?:SchemaAST\.isAST|Option\.isOption|Redacted\.isRedacted|BigDecimal\.isBigDecimal|Duration\.isDuration|DateTime\.isDateTime|HashSet\.isHashSet|(?:Chunk|HashMap|Cause|Exit|Result)\.is(?:Chunk|HashMap|Cause|Exit|Result))\b|['"]~effect\/\w+['"]/

/** Where the question stands elsewhere, each with why. */
const elsewhere: Readonly<Record<string, string>> = {
  'decodedBy.ts': 'asks for the exit of the one transformation it runs, never a value it was given',
  'keyTypes.ts': "a type: `Brand` is a key of Effect's branded types, and no value is asked",
  'stateCopyDecimal.ts': 'the prototype a declaration teaches is asked for its id, never a value',
  'typeAdmits.ts':
    "what a declaration's own parser gives back is asked for, never a value it was given",
}

/** The modules but the leaf whose code, comments left out, `holds`, with a mutation run's edits. */
const others = (holds: (code: string) => boolean): ReadonlyArray<string> => {
  const src = join(import.meta.dirname, '../src')
  return readdirSync(src, { recursive: true, encoding: 'utf8' })
    .map(file => file.replaceAll('\\', '/'))
    .filter(file => file.endsWith('.ts') && file !== 'effectValue.ts')
    .filter(file => holds(mutatedText(join(src, file)).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')))
    .sort()
}

it('every reader asks the one leaf', () => {
  expect(others(code => asks.test(code))).toEqual(Object.keys(elsewhere).sort())
})

it('no module but the leaf walks a prototype chain for the descriptor of a key', () => {
  const loop = /\b(?:for|while) \([^{}]*\{?[^{}]*/g
  const walks = (code: string) =>
    (code.match(loop) ?? []).some(
      each =>
        /\b(?:protoOf|getPrototypeOf)\(/.test(each) &&
        /\b(?:descriptorOf|getOwnPropertyDescriptor)\(/.test(each),
    )
  expect(others(walks)).toEqual([])
})
