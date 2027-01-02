import { Effect, Option, Result, Schema, SchemaTransformation } from 'effect'
import { expect, it } from 'vitest'
import { Path, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import * as Relation from '../src/relation.js'
import {
  answersAgree,
  BATCH_PROTOCOL_VERSION,
  decodeBatchRequest,
  encodeBatchRequest,
  type Answer,
  type BatchResponse,
} from '../src/hostBatch.js'
import { hostedLaw } from '../src/hostLaw.js'
import { encodeWireValue } from '../src/hostWire.js'

const version = BATCH_PROTOCOL_VERSION
const stepped = (state: unknown, value: unknown, emitted: unknown): Answer => ({
  _tag: 'Stepped',
  state,
  writes: [{ kind: 'path', path: ['n'], value }],
  emitted: [{ _tag: 'Sent', value: emitted }],
})

it.each([
  ['the sign of zero', -0, 0],
  ['the original code units', '\ud800', '\ufffd'],
])('a host preserves %s in states and writes while emits are logical', (_, x, y) => {
  const before = stepped({ n: x }, x, x)
  expect(answersAgree(before, stepped({ n: y }, x, x))).toBe(false)
  expect(answersAgree(before, stepped({ n: x }, y, x))).toBe(false)
  expect(answersAgree(before, stepped({ n: x }, x, y))).toBe(true)
})

const response = (state: unknown): BatchResponse => ({
  _tag: 'Loaded',
  version,
  answers: [{ id: 'a', answer: stepped(state, 1, 2) }],
})
const compare = (expected: unknown, actual: unknown) =>
  hostedLaw({
    host: { id: 'target', runBatch: () => Effect.succeed(response(actual)) },
    referenceHost: { id: 'reference', runBatch: () => Effect.succeed(response(expected)) },
    program: 'target',
    referenceProgram: { _tag: 'Expr', expr: Path.forSchema(Schema.Struct({ n: Schema.Int })).n },
    identity: 'test',
    calls: [{ id: 'a', call: { _tag: 'Expr', env: { n: 1 } } }],
  })

it('the reference and target pass through the same codec before comparison', () => {
  const state = { n: Option.some(new Set([{ value: -0 }])) }
  expect(Effect.runSync(compare(state, state)).ok).toBe(true)
  const refusal = Effect.runSync(Effect.flip(compare(new Map(), state)))
  expect(refusal._tag).toBe('HostTransportError')
  expect(refusal.detail).toMatch(/unsupported non-plain object/)
})

const request = (env: unknown) =>
  encodeBatchRequest(Schema.String, {
    version,
    identity: 'test',
    program: 'target',
    calls: [{ id: 'a', call: { _tag: 'Expr', env } }],
  })

const related = Relation.withRows(
  { id: 1 },
  Relation.make('lines', Schema.Struct({ qty: Schema.Int })),
  [{ qty: 2 }],
)

it('a row with related rows cannot silently lose them through either codec', () => {
  expect(Effect.runSync(Effect.flip(request({ order: related }))).detail).toContain('symbol key')
  const Row = Schema.Struct({ x: Schema.Unknown })
  const copy = Transition.make({
    state: Row,
    input: Row,
    apply: ({ state, input }) => [Transition.set(state.x, input.x)],
  })
  const before = { x: null }
  const input = { x: related }
  expect(Machine.stepObserved(copy, before, input)).toMatchObject({
    failure: { why: { _tag: 'Unobservable', at: [Path.Segment.Field({ name: 'x' })] } },
  })
  const { state } = Result.getOrThrow(Transition.step(copy, before, input))
  const write = { kind: 'path', path: ['x'], value: state.x } as const
  expect(() => Schema.encodeSync(Machine.ObservedWrite)(write)).toThrow(/symbol key/)
})

it.each([
  ['a symbol key', { [Symbol('other')]: 1 }],
  ['a symbol key', Object.defineProperty([], Symbol('other'), { value: 1 })],
  ['unexpected wire field', Object.assign(new Set(), { extra: true })],
  ['unexpected wire field', Object.defineProperty(new Date(0), 'hidden', { value: 1 })],
  ['invalid Some fields', Object.assign(Option.some(1), { extra: true })],
  ['invalid Some fields', Object.defineProperty(Option.some(1), 'value', { get: () => 1 })],
  ['a hidden field', Object.defineProperty({}, 'hidden', { value: 1 })],
  ['a named array field', Object.assign([1], { extra: 1 })],
  ['a sparse array', new Array(1)],
  [
    'an accessor',
    {
      get x() {
        throw new Error('not data')
      },
    },
  ],
] as const)('both wire value encoders refuse %s inside a value', (reason, input) => {
  const nested = Option.some(new Set([input]))
  expect(Effect.runSync(Effect.flip(request(nested))).detail).toContain(reason)
  expect(encodeWireValue(nested)).toEqual(Result.fail(expect.stringContaining(reason)))
  const write = { kind: 'path', path: ['x'], value: nested } as const
  expect(() => Schema.encodeSync(Machine.ObservedWrite)(write)).toThrow(reason)
})

it('the budget and encoder use the same snapshot, including a repeated reference', () => {
  let scans = 0
  const source = new Proxy(
    { x: 1 },
    {
      ownKeys: () => (++scans === 1 ? ['x'] : []),
    },
  )
  const decoded = Effect.runSync(
    decodeBatchRequest(Schema.String, Effect.runSync(request([source, source]))),
  )
  expect(decoded.calls[0]?.call).toEqual({ _tag: 'Expr', env: [{ x: 1 }, { x: 1 }] })
  expect(scans).toBe(1)
})

it('the budget takes None from its data tag and a Date from its timestamp once', () => {
  let scans = 0
  const none = new Proxy(Option.none(), {
    ownKeys: () => (++scans === 1 ? [] : ['extra']),
    get: () => {
      throw new Error('read a live Option')
    },
  })
  const date = new Date(1)
  const change = new Proxy(
    {},
    {
      ownKeys: () => {
        date.setTime(2)
        return []
      },
    },
  )
  const decoded = Effect.runSync(
    decodeBatchRequest(Schema.String, Effect.runSync(request([none, date, change]))),
  )
  expect(decoded.calls[0]?.call).toEqual({ _tag: 'Expr', env: [Option.none(), new Date(1), {}] })
})

it('a program keeps its private identity and still spends the batch budget', () => {
  const program = { [Symbol('private')]: true, entries: [1, 2] }
  const codec = Schema.String.pipe(
    Schema.decodeTo(
      Schema.declare((value): value is typeof program => value === program),
      SchemaTransformation.transform({
        decode: () => program,
        encode: (): string => 'known',
      }),
    ),
  )
  const batch = { version, identity: 'test', program, calls: [] }
  expect(Effect.runSync(encodeBatchRequest(codec, batch))).toMatchObject({ program: 'known' })
  program.entries.push(...Array.from({ length: 20 }, () => 1))
  const error = Effect.runSync(Effect.flip(encodeBatchRequest(codec, batch, { maxNodes: 1 })))
  expect(error.detail).toContain('batch nodes')
})
