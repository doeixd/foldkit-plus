import { Effect, Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Eq, Expr, Node, Path } from '@doeixd/metakit'
import * as Build from '@doeixd/metakit/build'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Keyed from '@doeixd/metakit/keyed'
import { reading } from '../src/copyWalk.js'
import { readSegments } from '../src/pathRead.js'
import { copyRead } from '../src/readOnce.js'
import { isStop } from '../src/stateCopyStop.js'
import { compiledOutcome, referenceOutcome, refused, value } from './support/holdLaw.js'

const Lines = Arr.keyed(Schema.Struct({ id: Schema.Int }), row => row.id)
const rows = [{ id: 1 }]
const partial = Keyed.partial(Lines, rows)
const complete = Keyed.make(Lines, rows)
const p = Path.from(Schema.Struct({ lines: Lines }))
const count = Arr.count(p.lines, row => Eq.is(row.id, 1))

it('only a reader asking for known rows can walk a partial list', () => {
  const stopped = copyRead(partial, reading())
  expect(isStop(stopped) && stopped.kind).toBe('a list held in part')
  expect(copyRead(partial, reading(true))).toBe(partial)
  expect(copyRead(complete, reading())).toBe(complete)
})

it('refuses the same partial fold source in compiled and reference expressions', () => {
  for (const run of [compiledOutcome, referenceOutcome]) {
    expect(run(count, { lines: complete })).toEqual(value(1))
    expect(run(count, { lines: partial })).toEqual(refused('unsupported'))
  }
})

it('refuses a partial list inside the record read by a path', async () => {
  const box = Path.from(Schema.Struct({ box: Schema.Struct({ lines: Lines }) })).box
  const prepared = await Effect.runPromise(Interpreter.prepare(box))
  const before = { box: { lines: complete } }
  for (const env of [{ box: { lines: partial } }, Path.set(box, before, { lines: partial })]) {
    expect(prepared.evaluateSync(env)).toMatchObject({ reason: 'unsupported' })
    for (const run of [compiledOutcome, referenceOutcome]) {
      expect(run(box, env)).toEqual(refused('unsupported'))
    }
  }
})

it('refuses a partial list even when an opaque function catches the failed read', () => {
  const read = Expr.opaque({ reads: [p.lines] }, env => {
    try {
      return env.lines.toArray().length
    } catch {
      return 0
    }
  })
  expect(referenceOutcome(read, { lines: complete })).toEqual(value(1))
  expect(referenceOutcome(read, { lines: partial })).toEqual(refused('unsupported'))
})

it('refuses a nested partial list returned by an opaque function', () => {
  const answer = Expr.opaque({}, () => ({ lines: partial }))
  expect(referenceOutcome(answer, {})).toEqual(refused('unsupported'))
})

it('data literal constructors reject nested instances and keep only the snapshot', () => {
  const data = { nested: [1] }
  const nodes = [Path.nodeOf(Expr.lit(data)), Build.toNode(data)]
  data.nested[0] = 2
  for (const node of nodes) {
    if (!Node.$is('Lit')(node)) throw new Error('expected a literal')
    expect(node.value).toEqual({ nested: [1] })
  }
  for (const item of [partial, complete, new Date(0)]) {
    // @ts-expect-error Instances are outside PlainLiteral even when nested. Check JavaScript callers too.
    expect(() => Expr.lit({ nested: [item] })).toThrow(/literal/)
    expect(() => Build.toNode({ nested: [item] })).toThrow(/literal/)
  }
})

it('refuses a literal containing a partial list at construction', () => {
  expect(() => Node.Lit({ value: { lines: partial } })).toThrow(/list held in part/)
})

it('refuses partial leaves and positions even without a lazy walk', () => {
  for (const segments of [['lines'], ['lines', '0', 'id']]) {
    expect(
      readSegments({ lines: partial }, segments, undefined, {
        forms: { positions: [], terminal: 'declared' },
        ast: Option.none(),
      }),
    ).toMatchObject({
      reason: 'unsupported',
    })
  }
})

it('shares one reading between prepared paths and delegated callbacks per evaluation', async () => {
  const field = Path.from(Schema.Struct({ n: Schema.Int })).n
  const echoed = Expr.opaque({ reads: [field] }, env => env.n)
  const plan = await Effect.runPromise(Interpreter.prepare(Eq.is(field, echoed)))
  let reads = 0
  const env = new Proxy(
    { n: 0 },
    {
      getOwnPropertyDescriptor(target, key) {
        if (key === 'n') return { value: ++reads, enumerable: true, configurable: true }
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
    },
  )
  for (let pass = 1; pass <= 2; pass++) {
    expect(plan.evaluateSync(env)).toBe(true)
    expect(reads).toBe(pass)
  }
})
