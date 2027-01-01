import { Effect, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Path, Expr, type Node, Num } from '../src/index.js'
import * as Artifact from '../src/artifact.js'
import * as Operation from '../src/operation.js'

const plus = Operation.define({
  id: 'policy.plus',
  version: 1,
  args: [Schema.Int],
  returns: Schema.Int,
})

const wire = () => Effect.runPromise(Artifact.encodeExpr(Num.add(1, 2)))
const roots = { schema: Schema.Int, result: Schema.Int }

it('keeps the same core permission across runs of a decode', async () => {
  const core = new Set<Node.CoreOpId>(['num.add'])
  const read = Artifact.decodeForSchema(await wire(), { ...roots, allowlist: { core } })
  core.clear()
  for (let i = 0; i < 2; i++) {
    expect(Expr.eval(await Effect.runPromise(read), 0)).toBe(3)
    core.add('num.mul')
  }
})

it('keeps a denied operation denied if the list changes before the Effect runs', async () => {
  const registry = await Effect.runPromise(Artifact.registry(plus))
  const encoded = await Effect.runPromise(Artifact.encodeExpr(plus(1)))
  const foreign: string[] = []
  const read = Artifact.decodeExpr(encoded, {
    env: {},
    result: Schema.Int,
    registry,
    allowlist: { foreign },
  })
  foreign.push('policy.plus@1')
  expect(await Effect.runPromise(Effect.flip(read))).toMatchObject({
    _tag: 'UnknownOperationError',
    op: 'policy.plus@1',
  })
})

it('reads the policy descriptor at the call and never asks a proxy for its live value', async () => {
  let reads = 0
  const given = new Proxy(
    { ...roots, allowlist: {} },
    {
      getOwnPropertyDescriptor(target, key) {
        if (key !== 'allowlist') return Reflect.getOwnPropertyDescriptor(target, key)
        return { configurable: true, value: ++reads === 1 ? { core: [] } : {} }
      },
    },
  )
  const read = Artifact.decodeForSchema(await wire(), given)
  expect(reads).toBe(1)
  expect(await Effect.runPromise(Effect.flip(read))).toMatchObject({
    _tag: 'UnknownOperationError',
    op: 'num.add',
  })
  expect(reads).toBe(1)
})

it('refuses unreadable policy fields by name without invoking accessors', async () => {
  const encoded = await wire()
  const inherited = { ...roots }
  Object.setPrototypeOf(inherited, { allowUntypedReads: true })
  let ran = 0
  const getter = {
    get: () => {
      ran++
      return []
    },
  }
  for (const [path, given] of [
    ['options.schema', Object.defineProperty({ ...roots }, 'schema', getter)],
    ['options.result', Object.defineProperty({ ...roots }, 'result', getter)],
    [
      'options.limits.maxNodes',
      { ...roots, limits: Object.defineProperty({}, 'maxNodes', getter) },
    ],
    ['options.allowlist.core', { ...roots, allowlist: { core: new Array<Node.CoreOpId>(1) } }],
    ['options.allowlist', Object.defineProperty({ ...roots }, 'allowlist', getter)],
    ['options.allowUntypedReads', inherited],
    [
      'options.allowlist.foreign',
      { ...roots, allowlist: Object.defineProperty({}, 'foreign', getter) },
    ],
    [
      'options.allowlist.core',
      { ...roots, allowlist: { core: Object.defineProperty(['num.add'] as const, '0', getter) } },
    ],
    [
      'options.allowlist.core',
      { ...roots, allowlist: { core: new Proxy(new Set<Node.CoreOpId>(), {}) } },
    ],
  ] as const) {
    const read = Artifact.decodeForSchema(encoded, given)
    expect(await Effect.runPromise(Effect.flip(read))).toMatchObject({
      _tag: 'ArtifactDecodeError',
      path,
    })
  }
  expect(ran).toBe(0)
})

it('uses the original slice, result and bounds even after a successful run', async () => {
  const env = { row: Schema.Struct({ x: Schema.Int }) }
  const expr = Expr.in(env, ({ row }) => Num.add(row.x, 1))
  const encoded = await Effect.runPromise(Artifact.encodeExpr(expr))
  const options = { env, result: Schema.Int, limits: { maxNodes: 12 } }
  const read = Artifact.decodeExpr(encoded, options)
  const run = async () => Expr.eval(await Effect.runPromise(read), { row: { x: 4 } })
  expect(await run()).toBe(5)
  Object.assign(env, { row: Schema.String })
  Object.assign(options, { result: Schema.Boolean })
  options.limits.maxNodes = 0
  expect(await run()).toBe(5)
})

it('uses native collection contents and the resolver selected at the call', async () => {
  const deny = new Set<Node.CoreOpId>()
  const registry = { ...(await Effect.runPromise(Artifact.registry(plus))) }
  const fail = () => {
    throw new Error('caller iterator')
  }
  for (const collection of [deny, registry.operations])
    Object.defineProperty(collection, Symbol.iterator, { value: fail })
  Object.defineProperty(deny, 'has', { value: () => true })
  const blocked = Artifact.decodeForSchema(await wire(), { ...roots, allowlist: { core: deny } })
  expect(await Effect.runPromise(Effect.flip(blocked))).toMatchObject({
    _tag: 'UnknownOperationError',
    op: 'num.add',
  })
  const encoded = await Effect.runPromise(Artifact.encodeExpr(plus(1)))
  const read = Artifact.decodeForSchema(encoded, { ...roots, registry })
  registry.resolve = fail
  expect(Path.nodeOf(await Effect.runPromise(read))._tag).toBe('Call')
})
