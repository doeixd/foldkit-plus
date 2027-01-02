import { Deferred, Effect, Option, Result, Schema } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import { Entity } from 'foldkit-entity'
import { Surface } from 'foldkit-surface'
import { describe, expect, it } from 'vitest'
import {
  IDENTITY_SEPARATOR,
  Query,
  QueryInputNotEncodable,
  Remote,
  RemoteQueryError,
  coalesceQueries,
  queryIdentity,
  stableStringify,
  type QueryRun,
  type RemoteMessage,
} from '../src/index.js'
import { innerOf } from '../src/inner.js'
import { parseCanonical } from '../src/queryIdentity.js'
import { parsedQueryRequest } from '../src/queryRequest.js'
import { why } from '../src/why.js'

describe('queryIdentity & coalesceQueries security', () => {
  describe('H1: coalesceQueries never coalesces distinct non-plain inputs', () => {
    const runConcurrentPair = async (firstInput: unknown, secondInput: unknown) => {
      const seen: unknown[] = []
      const gates: Array<Deferred.Deferred<void>> = []
      const raw: QueryRun = request =>
        Effect.gen(function* () {
          const index = seen.length
          seen.push(request.input)
          const gate = yield* Deferred.make<void>()
          gates.push(gate)
          // Hold the first request open until the second arrives (or yield a few turns)
          if (index === 0) {
            for (let turn = 0; turn < 20 && gates.length < 2; turn++) yield* Effect.yieldNow
            for (const g of gates) yield* Deferred.succeed(g, undefined)
          } else {
            for (const g of gates) yield* Deferred.succeed(g, undefined)
          }
          yield* Deferred.await(gate)
          return {
            entities: [],
            edges: [{ key: `call-${index}`, entity: 'Item', id: `id-${index}` }],
            start: { _tag: 'Terminal' },
            end: { _tag: 'Terminal' },
          }
        })

      const [first, second] = await Effect.runPromise(
        Effect.gen(function* () {
          const runQuery = yield* coalesceQueries(raw)
          return yield* Effect.all(
            [
              runQuery({ query: 'items', input: firstInput, window: { first: 10 } }),
              runQuery({ query: 'items', input: secondInput, window: { first: 10 } }),
            ],
            { concurrency: 'unbounded' },
          )
        }),
      )

      return { calls: seen.length, firstKey: first.edges[0]?.key, secondKey: second.edges[0]?.key }
    }

    const distinctNonPlainPairs: ReadonlyArray<readonly [string, unknown, unknown]> = [
      [
        'distinct Date inputs',
        { since: new Date('2020-01-01T00:00:00Z') },
        { since: new Date('2026-12-14T00:00:00Z') },
      ],
      ['distinct Set inputs', { roles: new Set(['admin']) }, { roles: new Set(['guest']) }],
      ['distinct Map inputs', { m: new Map([['a', 1]]) }, { m: new Map([['b', 2]]) }],
      ['distinct RegExp inputs', { re: /a/ }, { re: /b/ }],
      [
        'distinct URL inputs',
        { url: new URL('https://a.example') },
        { url: new URL('https://b.example') },
      ],
      ['Option.none() vs plain {}', Option.none(), {}],
      ['Option.some(1) vs plain { value: 1 }', Option.some(1), { value: 1 }],
      ['Uint8Array vs plain indexed object', new Uint8Array([1, 2]), { '0': 1, '1': 2 }],
      [
        'distinct symbol-keyed objects',
        { [Symbol('role')]: 'admin' },
        { [Symbol('role')]: 'guest' },
      ],
    ]

    it.each(distinctNonPlainPairs)(
      'does not coalesce %s (makes 2 server calls with distinct responses)',
      async (_label, a, b) => {
        const result = await runConcurrentPair(a, b)
        expect(result.calls).toBe(2)
        expect(result.firstKey).not.toBe(result.secondKey)
      },
    )

    it('still coalesces concurrent identical plain inputs into 1 server call', async () => {
      const result = await runConcurrentPair({ since: '2026-12-14' }, { since: '2026-12-14' })
      expect(result.calls).toBe(1)
      expect(result.firstKey).toBe(result.secondKey)
    })

    it('still enforces maxBodyBytes on uncoalesced non-plain inputs', async () => {
      let called = 0
      const raw: QueryRun = () =>
        Effect.sync(() => {
          called++
          return {
            entities: [],
            edges: [],
            start: { _tag: 'Terminal' },
            end: { _tag: 'Terminal' },
          }
        })

      const exit = await Effect.runPromise(
        Effect.gen(function* () {
          const runQuery = yield* coalesceQueries(raw, { maxBodyBytes: 32 })
          return yield* Effect.result(
            runQuery({
              query: 'items',
              input: { since: new Date('2026-12-14T00:00:00Z'), pad: 'x'.repeat(100) },
              window: { first: 10 },
            }),
          )
        }),
      )
      expect(called).toBe(0)
      expect(Result.isFailure(exit)).toBe(true)
      if (Result.isFailure(exit)) expect(exit.failure).toBeInstanceOf(RemoteQueryError)
    })
  })

  describe('H2: sparse arrays are distinguished from dense arrays', () => {
    const sparsePairs: ReadonlyArray<readonly [string, unknown, unknown]> = [
      ['new Array(1) vs []', new Array(1), []],
      ['new Array(1) vs [undefined]', new Array(1), [undefined]],
      ['new Array(2) vs [undefined, undefined]', new Array(2), [undefined, undefined]],
      ['[, 1] vs [undefined, 1]', [, 1], [undefined, 1]],
      ['new Array(1) vs ["hole"]', new Array(1), ['hole']],
    ]

    it.each(sparsePairs)('queryIdentity distinguishes %s', (_label, a, b) => {
      expect(queryIdentity('Q', a)).not.toBe(queryIdentity('Q', b))
    })

    it.each(sparsePairs)('stableStringify distinguishes %s', (_label, a, b) => {
      expect(stableStringify(a)).not.toBe(stableStringify(b))
    })
  })

  describe('H3: strict queryIdentity refuses symbol-keyed properties', () => {
    it('refuses plain objects with symbol keys', () => {
      const role = Symbol('role')
      expect(() => queryIdentity('Q', { [role]: 'admin' })).toThrow(QueryInputNotEncodable)
    })

    it('refuses arrays with symbol keys', () => {
      const arr = Object.assign([1, 2], { [Symbol('tag')]: 'secret' })
      expect(() => queryIdentity('Q', arr)).toThrow(QueryInputNotEncodable)
    })
  })

  describe('H4: queryOf and parsedQueryRequest handle queryIdentity bare tokens without crashing', () => {
    const Item = Entity.define('Item', Schema.Struct({ id: Schema.String, name: Schema.String }))
    const ByToken = Query.make('ByToken', {
      Input: Schema.Json,
      Result: Item,
    })
    const Model = Schema.Struct({ remote: Remote.Model })
    const App = Surface.application({
      Model,
      Message: defineMessageUnion({ ...Remote.messages }),
    })
    const Data = Remote.make({
      model: App.model.remote,
      entities: [Item],
      queries: [ByToken],
    })

    const bareTokenInputs: ReadonlyArray<readonly [string, unknown]> = [
      ['bigint', { n: 12n }],
      ['negative bigint', { n: -12n }],
      ['NaN', { n: NaN }],
      ['Infinity', { n: Infinity }],
      ['-Infinity', { n: -Infinity }],
      ['-0', { n: -0 }],
      ['array with undefined', { a: [undefined] }],
      ['sparse array', { a: [, 1] }],
    ]

    it.each(bareTokenInputs)(
      'Remote queryOf handles %s without throwing SyntaxError',
      (_label, input) => {
        // No declared query encodes to these; a cache saved before may hold one.
        const identity = queryIdentity('ByToken', input)
        const merged: RemoteMessage = {
          _tag: 'ConnectionMerged',
          connection: identity,
          page: {
            edges: [{ key: 'i1', ref: { entity: 'Item', id: 'i1' } }],
            start: { _tag: 'Terminal' },
            end: { _tag: 'Terminal' },
          },
          now: 0,
        }
        const model = Data.reduce({ remote: Remote.initial }, merged)
        const select = Entity.select(Item, { name: true })
        const read = Data.query(ByToken, {}, { select, first: 10 })
        expect(() => why(Data, model, read)).not.toThrow()
        expect(innerOf(Data).why(model).listOf(identity).query).toBe('ByToken')
      },
    )

    it.each(bareTokenInputs)('parsedQueryRequest parses %s without failing', (_label, input) => {
      const identity = queryIdentity('ByToken', input)
      const parsed = parsedQueryRequest({ identity, window: { first: 10 } })
      expect(Result.isSuccess(parsed)).toBe(true)
      if (Result.isSuccess(parsed)) {
        expect(parsed.success.query).toBe('ByToken')
        expect(parsed.success.input).toEqual(input)
      }
    })

    it('parsedQueryRequest still fails on malformed identity payloads', () => {
      const parsed = parsedQueryRequest({
        identity: `ByToken${IDENTITY_SEPARATOR}{broken`,
        window: { first: 10 },
      })
      expect(Result.isFailure(parsed)).toBe(true)
    })

    it('parseCanonical sets __proto__ as an own property without polluting Object.prototype', () => {
      const parsed = parseCanonical('{"__proto__":{"polluted":true}}')
      expect(Option.isSome(parsed)).toBe(true)
      expect(({} as Record<string, unknown>)['polluted']).toBeUndefined()
      if (Option.isSome(parsed)) {
        const obj = parsed.value as Record<string, unknown>
        expect(Object.hasOwn(obj, '__proto__')).toBe(true)
      }
    })

    it('parseCanonical rejects bare hole outside arrays and trailing garbage', () => {
      expect(Option.isNone(parseCanonical('hole'))).toBe(true)
      expect(Option.isNone(parseCanonical('{"a":hole}'))).toBe(true)
      expect(Option.isNone(parseCanonical('true123'))).toBe(true)
    })
  })

  describe('M1: strict queryIdentity refuses Array subclasses and arrays with extra properties', () => {
    it('refuses Array subclasses', () => {
      class CustomArray extends Array<number> {}
      const arr = new CustomArray()
      arr.push(1, 2)
      expect(() => queryIdentity('Q', arr)).toThrow(QueryInputNotEncodable)
    })

    it('refuses dense arrays with extra own string properties', () => {
      const arr = Object.assign([1, 2], { tag: 'secret' })
      expect(() => queryIdentity('Q', arr)).toThrow(QueryInputNotEncodable)
    })

    it('refuses sparse arrays with extra own string properties (even when keys.length === length)', () => {
      const arr = Object.assign(new Array(1), { tag: 'secret' })
      expect(() => queryIdentity('Q', arr)).toThrow(QueryInputNotEncodable)
    })
  })

  describe('M2: queryIdentity refuses query names containing IDENTITY_SEPARATOR', () => {
    it('refuses a query name containing NUL', () => {
      expect(() => queryIdentity('a\u0000{"x":1}', undefined)).toThrow(QueryInputNotEncodable)
      expect(() => queryIdentity('\u0000', null)).toThrow(QueryInputNotEncodable)
    })
  })

  describe('M3: bounded recursion depth prevents stack overflow', () => {
    it('throws QueryInputNotEncodable instead of RangeError on deeply nested objects', () => {
      let deep: Record<string, unknown> = { leaf: 1 }
      for (let i = 0; i < 500; i++) deep = { a: deep }
      expect(() => queryIdentity('Q', deep)).toThrow(QueryInputNotEncodable)
      expect(() => stableStringify(deep)).toThrow(QueryInputNotEncodable)
    })
  })

  describe('L1: single property read avoids getter TOCTOU', () => {
    it('reads each property once so a flipping getter never emits undefined inside an object', () => {
      let calls = 0
      const tricky = {
        get a() {
          calls++
          return calls === 1 ? 1 : undefined
        },
      }
      expect(queryIdentity('Q', tricky)).toBe('Q\u0000{"a":1}')
      expect(calls).toBe(1)
    })
  })
})
