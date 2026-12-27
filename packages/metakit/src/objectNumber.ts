/** A number for each object of this process. A leaf: a step's modules name a Schema by it and must not reach what builds a term (`test/check-builtins.test.ts`). */
import { facts } from './platform.js'

const identities = /* @__PURE__ */ facts<object, number>() // state: numbers an object for the keys of this copy only, weakly held; a key that names one is a value of one process and is never stored, and two copies number apart and never compare keys
let nextIdentity = 0 // state: the next number of `identities`; nothing a caller writes or names, and a number is read only through a key of the copy that gave it

/** The number this process gives `value`: the same for one object, another for every other. */
export const identityOf = (value: object): number => {
  let id = identities.get(value)
  if (id === undefined) {
    nextIdentity += 1
    id = nextIdentity
    identities.set(value, id)
  }
  return id
}
