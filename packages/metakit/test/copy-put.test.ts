/**
 * A copy writes an element by assignment only where nothing on the array's chain holds its index:
 * a setter a caller puts there, before or after MetaKit loads, is never run by a write of a copy.
 */
import { describe, expect, it, vi } from 'vitest'

const secret = { held: 'by a copy' }

/** A setter that does what the write would have done, and counts the writes of `secret`. */
const planted = (on: object) => {
  let ran = 0
  Object.defineProperty(on, '0', {
    configurable: true,
    get: () => undefined,
    set(this: object, value: unknown) {
      if (value === secret) ran++
      Object.defineProperty(this, '0', {
        value,
        writable: true,
        enumerable: true,
        configurable: true,
      })
    },
  })
  return { ran: () => ran, lift: () => void Reflect.deleteProperty(on, '0') }
}

const places = {
  'on Array.prototype': () => planted(Array.prototype),
  'on Object.prototype': () => planted(Object.prototype),
  'on a prototype put under Array.prototype': () => {
    const under = Object.create(Object.prototype) as object
    const setter = planted(under)
    Object.setPrototypeOf(Array.prototype, under)
    return {
      ran: setter.ran,
      lift: () => void Object.setPrototypeOf(Array.prototype, Object.prototype),
    }
  },
}

describe.each(Object.entries(places))('a setter %s', (_, plant) => {
  it.each(['before', 'after'] as const)('is not run by a copy, planted %s load', async when => {
    vi.resetModules()
    let loaded = when === 'after' ? await import('../src/platform.js') : undefined
    const setter = plant()
    const out: Array<unknown> = []
    let ran: number
    try {
      loaded ??= await import('../src/platform.js')
      loaded.append(out, secret)
      ran = setter.ran()
    } finally {
      setter.lift()
    }
    expect(ran).toBe(0)
    expect(Object.getOwnPropertyDescriptor(out, '0')?.value).toBe(secret)
  })
})
