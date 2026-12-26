import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Expr, Path, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { copying, reading } from '../src/copyWalk.js'
import { copyRead, listRead } from '../src/readOnce.js'
import { toLogicalValue } from '../src/logicalDomain.js'

const state = Schema.Struct({ xs: Schema.Array(Schema.Int) })
const free = Path.of<typeof state.Type>().xs
const typed = Path.from(state).xs
const fold = Arr.any(free, () => true)
const compiled = Compile.expr(typed)
const noop = Transition.make({ state, input: Schema.Struct({}), apply: () => [] })
const unsupported = { reason: 'unsupported', at: 'path' }
const badLength = { ...unsupported, detail: 'an array whose length cannot be read' }
const hidden = 'an array whose own keys disagree with its index descriptors'
const held = (xs: ReadonlyArray<number>) => copyRead(xs, copying())
const positions = (xs: ReadonlyArray<number>) => listRead(xs, reading())

it.each([-1, -0, NaN, 0.5, 1.5, 0x1_0000_0000])(
  'refuses an impossible length %s before asking for any positions',
  length => {
    const xs = new Proxy<number[]>([], {
      getOwnPropertyDescriptor(owner, key) {
        const part = Reflect.getOwnPropertyDescriptor(owner, key)
        if (key === 'length') return { ...part, value: length }
        return part
      },
      ownKeys() {
        throw Error('asked for keys after a bad length')
      },
    })
    expect(Expr.evalResult(free, { xs })).toMatchObject({ failure: badLength })
    expect(Expr.evalResult(typed, { xs })).toMatchObject({ failure: badLength })
    expect(Expr.evalResult(fold, { xs })).toMatchObject({ failure: badLength })
    expect(toLogicalValue(xs, 'path')).toMatchObject(badLength)
    expect(positions(xs)).toMatchObject({ kind: badLength.detail })
    expect(held(xs)).toMatchObject({ kind: badLength.detail })
    expect(compiled({ xs }).ok).toBe(false)
    expect(Result.isFailure(Transition.step(noop, { xs }, {}))).toBe(true)
  },
)

it.each([0, 1, 2])(
  'refuses a descriptor missing from ownKeys at %i without treating it as unknown',
  gap => {
    const xs = new Proxy([1, 2, 3], {
      ownKeys: () => ['2', 'length', '1', '0'].filter(key => key !== String(gap)),
    })
    const refusal = { at: [{ _tag: 'Index', index: gap }], kind: hidden, missing: false }
    expect(positions(xs)).toMatchObject(refusal)
    expect(held(xs)).toMatchObject(refusal)
    expect(Expr.evalResult(free, { xs })).toMatchObject({
      failure: { ...unsupported, detail: hidden },
    })
    expect(Expr.evalResult(fold, { xs })).toMatchObject({
      failure: { ...unsupported, detail: hidden },
    })
    expect(toLogicalValue(xs, 'path')).toMatchObject({ ...unsupported, detail: hidden })
    expect(compiled({ xs }).ok).toBe(false)
    expect(Result.isFailure(Transition.step(noop, { xs }, {}))).toBe(true)
  },
)

it('never walks a claimed length beyond the keys the same owner disclosed', () => {
  for (const read of [positions, held, (xs: ReadonlyArray<number>) => toLogicalValue(xs, 'path')]) {
    const indices: string[] = []
    const xs = new Proxy<number[]>([], {
      getOwnPropertyDescriptor(owner, key) {
        if (key === 'length') return { ...Reflect.getOwnPropertyDescriptor(owner, key), value: 12 }
        if (typeof key !== 'string') return undefined
        indices.push(key)
        return { configurable: true, enumerable: true, value: 1 }
      },
    })
    read(xs)
    expect(indices).toStrictEqual(['0'])
  }
})

it('keeps genuine holes open to partial reads and preserves earlier failures', () => {
  const hole = [3, 4, 5]
  Reflect.deleteProperty(hole, '1')
  const accessor = [...hole]
  Reflect.deleteProperty(accessor, '1')
  Object.defineProperty(accessor, 0, {
    get() {
      throw Error('ran getter')
    },
    enumerable: true,
  })
  const extra = Object.assign(hole.slice(), { payload: 1 })
  for (const read of [positions, held]) {
    expect(read(hole)).toMatchObject({ at: [{ _tag: 'Index', index: 1 }], missing: true })
    expect(read(accessor)).toMatchObject({ at: [{ _tag: 'Index', index: 0 }], missing: false })
    expect(read(extra)).toMatchObject({ at: [{ _tag: 'Key', key: 'payload' }], missing: false })
  }
  for (const item of [hole, accessor, extra]) {
    expect(toLogicalValue(item, 'path')).toMatchObject({
      ...unsupported,
      detail: 'a sparse array is outside the logical domain',
    })
  }
})

it('accepts a dense array in any key order and shares one descriptor view across reads', () => {
  const visits: string[] = []
  const xs = new Proxy([1, 2], {
    ownKeys() {
      visits.push('keys')
      return ['1', 'length', '0']
    },
    getOwnPropertyDescriptor(owner, key) {
      if (typeof key === 'string') visits.push(key)
      return Reflect.getOwnPropertyDescriptor(owner, key)
    },
  })
  const snapshot = reading()
  expect(listRead(xs, snapshot)).toBe(xs)
  expect(copyRead(xs, snapshot)).toBe(xs)
  expect(toLogicalValue(xs, 'path', { shape: snapshot.reads?.shape })).toBe(xs)
  expect(visits).toStrictEqual(['length', 'keys', '0', '1'])
})

it('does not mistake a named index with no descriptor for a hole', () => {
  const xs = new Proxy([1, 2], {
    getOwnPropertyDescriptor(owner, key) {
      return key === '1' ? undefined : Reflect.getOwnPropertyDescriptor(owner, key)
    },
  })
  for (const read of [positions, held])
    expect(read(xs)).toMatchObject({
      at: [{ _tag: 'Index', index: 1 }],
      missing: false,
      kind: hidden,
    })
  expect(toLogicalValue(xs, 'path')).toMatchObject({ ...unsupported, detail: hidden })
})
