/** The record of what this copy of the package made (`made.ts`): only the recorded object itself is proof. */
import { expect, it } from 'vitest'
import { made, madeAs } from '../src/made.js'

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
