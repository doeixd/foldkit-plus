/** The record of what this copy of the package made (`made.ts`): only the recorded object itself is proof. */
import { expect, it, vi } from 'vitest'
import { authentic, isAuthentic, made, madeAs, type Authentic } from '../src/made.js'

it('knows the object it recorded, and no copy of it, heir of it or proxy over it', () => {
  const mark = Symbol.for('metakit/Expr')
  const term = Object.freeze({ [mark]: true, node: { _tag: 'Lit', value: 1 } })
  expect(made('term', term)).toBe(term)
  expect(madeAs(term)).toBe('term')
  for (const claim of [{ ...term }, Object.create(term), new Proxy(term, {}), { [mark]: true }]) {
    expect(madeAs(claim)).toBeUndefined()
  }
  for (const value of [null, undefined, 1, 'term', mark]) expect(madeAs(value)).toBeUndefined()
})

it('knows what it made, and nothing the platform builds of it', () => {
  const kind = 'node'
  const real: object = made(kind, { _tag: 'Lit', value: 1 })
  expect(madeAs(real)).toBe(kind)
  const proto: object | null = Object.getPrototypeOf(real)
  const parts = Object.getOwnPropertyDescriptors(real)
  for (const claim of [
    { ...real },
    structuredClone(real),
    Object.create(real),
    // An object of the same prototype and the same own properties, frozen as the real one is.
    Object.freeze(Object.create(proto, parts)),
    Object.setPrototypeOf({ ...real }, real),
    new Proxy(real, {}),
    new Proxy(real, { has: () => true, get: () => kind }),
  ]) {
    expect(madeAs(claim)).toBeUndefined()
  }
  // No reflection shows the record, so none can carry it to another object.
  expect(Reflect.ownKeys(real)).toEqual(Reflect.ownKeys({ ...real }))
})

it('does not know what a second copy of MetaKit made', async () => {
  vi.resetModules()
  const other = await import('../src/made.js')
  expect(other.made, 'two module instances').not.toBe(made)
  const [here, there] = [made('node', { value: 1 }), other.made('node', { value: 1 })]
  expect([madeAs(here), other.madeAs(there)]).toEqual(['node', 'node'])
  expect([madeAs(there), other.madeAs(here)]).toEqual([undefined, undefined])
})

it('freezes what it records, and records a thing once', () => {
  const term = made('term', { node: 1 })
  expect(Object.isFrozen(term)).toBe(true)
  expect(() => made('path', term)).toThrow(TypeError)
  expect(madeAs(term)).toBe('term')
})

it('records a proxy itself and freezes what it stands before', () => {
  const target = { node: 1 }
  const read = made('path', new Proxy(target, {}), target)
  expect(madeAs(read)).toBe('path')
  expect(madeAs(target)).toBeUndefined()
  expect(Object.isFrozen(target)).toBe(true)
})

it('answers by the functions captured at load, whatever a page replaces later', () => {
  const term = made('term', {})
  const { get, set } = WeakMap.prototype
  let answers: ReadonlyArray<unknown> = []
  try {
    WeakMap.prototype.get = () => 'term'
    WeakMap.prototype.set = function () {
      return this
    }
    const later = made('term', {})
    answers = [madeAs({}), madeAs(term), madeAs(later)]
  } finally {
    WeakMap.prototype.get = get
    WeakMap.prototype.set = set
  }
  // Asked for after the restore: the test runner reads weak maps too.
  expect(answers).toEqual([undefined, 'term', 'term'])
})

it('gives the type a reader asks for to what it made as that kind, and to nothing else', () => {
  const nodeOf = (term: Authentic<{ readonly node: number }>) => term.node
  const written = Object.freeze({ node: 1 })
  // @ts-expect-error: a value nobody asked about is not one a reader takes
  nodeOf(written)
  const term = made('term', written)
  expect(nodeOf(term)).toBe(1)
  // @ts-expect-error: a spread copy is not what was made, and its type says so
  nodeOf({ ...term })
  expect(isAuthentic('term', term)).toBe(true)
  expect(authentic('term', term, 'no term')).toBe(term)
  for (const claim of [{ ...term }, Object.create(term), new Proxy(term, {}), made('path', {})]) {
    expect(isAuthentic('term', claim)).toBe(false)
    expect(() => authentic('term', claim, 'no term')).toThrow('no term')
  }
})
