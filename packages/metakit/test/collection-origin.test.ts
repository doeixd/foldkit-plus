import { Effect, Result, Option, Schema, SchemaAST, SchemaIssue } from 'effect'
import { describe, expect, it, vi } from 'vitest'
import { Arr, Sets } from '@doeixd/metakit'
import { wholeCheckAstFor } from '../src/historyRedactedMarkers.js'
import { setInfoOf, SET_ANNOTATION_KEY, KEYED_ANNOTATION_KEY } from '../src/pathSchemaLists.js'
import { rebuiltType } from '../src/schemaRebuild.js'
import { NothingStood } from '../src/placeBefore.js'
import { holdPlanOf } from '../src/writeHoldsOf.js'
import { keyFieldsOfAst } from '../src/keyFields.js'
import { sameValues } from '../src/schemaSame.js'
import { historySetOf, keyedInfoOf } from '../src/collectionOrigin.js'
import { stepAstElement } from '../src/redactedFlow.js'
import { keyDeclarationOfAst } from '../src/ops/arrKeyed.js'
import { checkOfType } from '../src/wholeCheck.js'

const row = Schema.Struct({ id: Schema.Int, when: Schema.DateFromString })
const set = Sets.of(row)
const keyed = Arr.keyed(row, x => x.id)
const hold = (ast: SchemaAST.AST) => Option.getOrThrow(holdPlanOf(ast, [])).hold([], NothingStood)
const cases = [
  { name: 'Sets.of', key: SET_ANNOTATION_KEY, schema: set, info: setInfoOf },
  { name: 'Arr.keyed', key: KEYED_ANNOTATION_KEY, schema: keyed, info: keyedInfoOf },
] as const

describe.each(cases)('collection evidence from $name', ({ name, key, schema, info }) => {
  const source = schema.ast
  if (!SchemaAST.isDeclaration(source)) throw new Error('expected a declaration')
  const ast = source
  const original = info(ast)
  it('survives annotation, checking, type projection and restoring identified checks', () => {
    if (original === undefined) throw new Error('missing descriptor')
    expect(Object.isFrozen(original)).toBe(true)
    const checked = schema.check(Schema.makeFilter<unknown>(() => true))
    for (const derived of [
      schema.annotate({ title: 'named' }).ast,
      checked.ast,
      SchemaAST.toType(ast),
      rebuiltType(ast),
    ]) {
      expect(info(derived)).toBe(original)
      const stored = hold(derived)
      expect(stored instanceof Set).toBe(schema === set)
      expect(stored).toMatchObject({ size: 0 })
    }
  })
  it('never executes copied hooks when only the parser matches', () => {
    const hook = vi.fn(() => 42)
    const forged = schema.annotate({
      [key]: { ...original, rows: hook, hold: hook, fromArray: hook },
    })
    expect(() => hold(forged.ast)).toThrow(name)
    expect(hook).not.toHaveBeenCalled()
  })
  it('does not inspect an untrusted descriptor before checking identity', () => {
    const read = vi.fn()
    const unsafe = new Proxy(
      {},
      {
        get: read,
        has() {
          read()
          return true
        },
      },
    )
    expect(() => hold(schema.annotate({ [key]: unsafe }).ast)).toThrow(name)
    expect(read).not.toHaveBeenCalled()
  })
  it('leaves another declaration opaque without invoking its parser during discovery', () => {
    const run = vi.fn(() => {
      throw new Error('ran parser')
    })
    const copied = new SchemaAST.Declaration(ast.typeParameters, run, { [key]: original })
    expect(info(copied)).toBeUndefined()
    expect(run).not.toHaveBeenCalled()
    const sibling = new SchemaAST.Declaration(ast.typeParameters, run)
    const opaque = Object.freeze({ field: 1 })
    expect(Option.getOrThrow(holdPlanOf(sibling, [])).hold(opaque, NothingStood)).toBe(opaque)
    const opaqueCalls = run.mock.calls.length
    run.mockClear()
    expect(Option.getOrThrow(holdPlanOf(copied, [])).hold(opaque, NothingStood)).toBe(opaque)
    expect(run).toHaveBeenCalledTimes(opaqueCalls)
  })
  it('checks the actual type parameter even for the same parser and descriptor', () => {
    const other = new SchemaAST.Declaration([Schema.String.ast], ast.run, ast.annotations)
    expect(() => hold(other)).toThrow(name)
    expect(() => hold(rebuiltType(other))).toThrow(name)
  })
  it('refuses the missing descriptor by name', () => {
    const missing = new SchemaAST.Declaration(ast.typeParameters, ast.run, {})
    expect(() => holdPlanOf(missing, [])).toThrow(name)
    expect(() => holdPlanOf(new SchemaAST.Declaration(ast.typeParameters, ast.run), [])).toThrow(
      name,
    )
  })
})
it('only a new local set parser owns the history adaptation of a raw set', () => {
  const raw = Schema.ReadonlySet(Schema.Int)
  const run = vi.fn(() => {
    throw new Error('ran parser')
  })
  const mimic = new SchemaAST.Declaration(raw.ast.typeParameters, run, raw.ast.annotations)
  for (const input of [raw.ast, mimic]) {
    expect(() => setInfoOf(input)).toThrow(/Schema.ReadonlySet.*Sets.of/)
    const local = wholeCheckAstFor(input)
    if (!SchemaAST.isDeclaration(local)) throw new Error('expected local parser')
    expect(local.run).not.toBe(input.run)
    expect(hold(local)).toEqual(new Set())
    expect(() => setInfoOf(input)).toThrow(/Schema.ReadonlySet.*Sets.of/)
    expect(() =>
      setInfoOf(new SchemaAST.Declaration(input.typeParameters, input.run, local.annotations)),
    ).toThrow('Sets.of')
  }
  expect(run).not.toHaveBeenCalled()
})

it('never revives a stripped factory set as a raw history set', () => {
  const stripped = set.annotate({ [SET_ANNOTATION_KEY]: undefined })
  const ast = stripped.ast
  const missing = new SchemaAST.Declaration(
    ast.typeParameters,
    ast.run,
    Schema.ReadonlySet(row).ast.annotations,
  )
  expect(() => wholeCheckAstFor(missing)).toThrow('Sets.of')
})
it('accepts a keyed history row after replacing its secret with a stand-in', () => {
  const made = Arr.keyed(
    Schema.Struct({ id: Schema.Int, secret: Schema.Redacted(Schema.String) }),
    r => r.id,
  )
  const local = wholeCheckAstFor(made.ast, true)
  expect(local).not.toBe(made.ast)
  expect(keyedInfoOf(local)).toBe(keyedInfoOf(made.ast))
  expect(hold(local)).toMatchObject({ size: 0 })
})

describe.each(cases)('hostile child rewrites of $name', ({ name, schema, info }) => {
  const ast = schema.ast
  if (!SchemaAST.isDeclaration(ast)) throw new Error('expected declaration')
  const child = Schema.Number.ast
  const hostile = () => new SchemaAST.Declaration([child], ast.run, ast.annotations)
  it('never grants a replacement member returned by an own history recur', () => {
    const recur = vi.fn(hostile)
    const source = Object.assign(
      new SchemaAST.Declaration(ast.typeParameters, ast.run, ast.annotations),
      { recur },
    )
    const result = wholeCheckAstFor(source, true)
    expect(info(result)).toBe(info(ast))
    expect(() => info(hostile())).toThrow(name)
    expect(recur).not.toHaveBeenCalled()
  })
  it('never promotes a replacement from the second traversal after toType', () => {
    const source = new SchemaAST.Declaration(ast.typeParameters, ast.run, ast.annotations)
    SchemaAST.toType(source)
    const recur = vi.fn(hostile)
    Object.assign(source, { recur })
    const result = rebuiltType(source)
    expect(info(result)).toBe(info(ast))
    expect(() => info(hostile())).toThrow(name)
    expect(recur).not.toHaveBeenCalled()
  })
})
it('uses trusted selectors for declarations and their projected list filters', () => {
  const info = keyedInfoOf(keyed.ast)
  if (info === undefined) throw new Error('missing keyed origin')
  for (const ast of [keyed.ast, info.list, SchemaAST.toType(info.list)]) {
    expect(keyDeclarationOfAst(ast)?.field).toBe('id')
    expect(keyFieldsOfAst(ast)).toEqual(Option.some(['id']))
  }
  const get = vi.fn(() => 'forged')
  const annotations = {
    [KEYED_ANNOTATION_KEY]: {
      get field() {
        return get()
      },
    },
  }
  const fake = Schema.Array(row).check(Schema.makeFilter(() => true, annotations))
  expect(keyDeclarationOfAst(fake.ast)).toBeUndefined()
  expect(keyFieldsOfAst(fake.ast)).toEqual(Option.some([]))
  const forged = Schema.declare((x): x is object => typeof x === 'object').annotate(annotations)
  expect(keyFieldsOfAst(forged.ast)).toEqual(Option.none())
  expect(get).not.toHaveBeenCalled()
})
it('distinguishes raw and declared sets, including raw with a copied claim', () => {
  const raw = Schema.ReadonlySet(row)
  const copied = raw.annotate({ [SET_ANNOTATION_KEY]: setInfoOf(set.ast) })
  for (const schema of [raw, copied]) {
    expect(historySetOf(schema.ast)?.declared).toBe(false)
    expect(stepAstElement([schema.ast])).toEqual([row.ast])
    expect(sameValues(set.ast, schema.ast)._tag).toBe('Differs')
    const local = wholeCheckAstFor(schema.ast)
    expect(historySetOf(local)?.declared).toBe(true)
  }
  const stripped = set.annotate({ [SET_ANNOTATION_KEY]: undefined })
  expect(() => stepAstElement([stripped.ast])).toThrow('Sets.of')
  expect(() => sameValues(set.ast, stripped.ast)).toThrow('Sets.of')
})

it('an apparent raw set cannot shed its own parser during the history whole check', () => {
  const raw = Schema.ReadonlySet(Schema.Int)
  let calls = 0
  let parserSelf: SchemaAST.Declaration | undefined
  let originalParams: ReadonlyArray<SchemaAST.AST> | undefined
  const mimic = new SchemaAST.Declaration(
    raw.ast.typeParameters,
    params => {
      originalParams = params
      return (value, self, options) => {
        parserSelf = self
        calls++
        return Effect.fail(new SchemaIssue.InvalidType(self, value, options))
      }
    },
    raw.ast.annotations,
  )
  const candidate = new Set([1])
  expect(Result.isSuccess(checkOfType(wholeCheckAstFor(raw.ast), candidate))).toBe(true)
  const checked = wholeCheckAstFor(mimic)
  expect(calls).toBe(0)
  expect(Schema.is(Schema.make<Schema.Top>(checked))(candidate)).toBe(false)
  expect(calls).toBe(1)
  // wholeCheck parses a rejected value again to collect diagnostics.
  expect(Result.isFailure(checkOfType(checked, candidate))).toBe(true)
  expect(parserSelf).toBe(mimic)
  expect(originalParams).toBe(mimic.typeParameters)
  expect(() => setInfoOf(mimic)).toThrow('Sets.of')
})
it('keeps the raw set element and declaration checks exactly once', () => {
  let members = 0
  let sets = 0
  const member = Schema.Int.check(
    Schema.makeFilter(() => {
      members++
      return true
    }),
  )
  const raw = Schema.ReadonlySet(member).check(
    Schema.makeFilter(() => {
      sets++
      return false
    }),
  )
  const checked = wholeCheckAstFor(raw.ast)
  expect(Schema.is(Schema.make<Schema.Top>(checked))(new Set([1]))).toBe(false)
  expect([members, sets]).toEqual([1, 1])
  expect(Result.isFailure(checkOfType(checked, new Set([1])))).toBe(true)
})
it('a permissive parser cannot use a copied set claim to admit an ordinary value', () => {
  const raw = Schema.ReadonlySet(Schema.Int)
  const mimic = new SchemaAST.Declaration(
    raw.ast.typeParameters,
    () => value => Effect.succeed(value),
    raw.ast.annotations,
  )
  const checked = wholeCheckAstFor(mimic)
  expect(Schema.is(Schema.make<Schema.Top>(checked))({})).toBe(false)
})
it('reads a keyed constructor and its row from the same authenticated descriptor', () => {
  const ast = keyed.ast
  if (!SchemaAST.isDeclaration(ast)) throw new Error('expected a keyed declaration')
  let reads = 0
  const annotations = new Proxy(ast.annotations ?? {}, {
    getOwnPropertyDescriptor(target, key) {
      if (key === KEYED_ANNOTATION_KEY) reads++
      return Reflect.getOwnPropertyDescriptor(target, key)
    },
  })
  const fresh = new SchemaAST.Declaration(ast.typeParameters, ast.run, annotations)
  expect(hold(fresh)).toMatchObject({ size: 0 })
  expect(reads).toBe(1)
})
