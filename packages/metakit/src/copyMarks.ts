/** The records a copy makes of the objects it meets, each as cheap as what it holds: a copy is made for every value a caller gives. */
import { facts, freeze, marks, scratch, type Marks } from './platform.js'

// How deep the values being read are found by looking through them: a row is a few deep.
const NEAR = 16

/**
 * The objects a copy is inside, so one that holds itself is refused: added and deleted as a stack,
 * the last added first. A copy makes one for each value it is given, and most hold a few parts, so
 * the near ones are a short list and only a deep value pays for a set.
 */
export const enclosing = (): Marks => {
  const near = scratch<object | undefined>()
  let size = 0
  let far: Marks | undefined
  return freeze({
    has: (value: object) => {
      for (let at = 0; at < size && at < NEAR; at++) if (near[at] === value) return true
      return far !== undefined && far.has(value)
    },
    add: (value: object) => {
      if (size < NEAR) near[size] = value
      else {
        far ??= marks()
        far.add(value)
      }
      size++
    },
    delete: (value: object) => {
      size--
      if (size < NEAR) near[size] = undefined
      else far!.delete(value)
    },
  })
}

/** `marks` that makes its set at the first value recorded: a copy of plain data records none. */
export const lazyMarks = (): Marks => {
  let held: Marks | undefined
  return freeze({
    has: (value: object) => held !== undefined && held.has(value),
    add: (value: object) => {
      held ??= marks()
      held.add(value)
    },
    delete: (value: object) => held?.delete(value),
  })
}

/** Several records of an object in one entry, a bit each, so that one write records several. */
interface BitMarks {
  /** The record held in `bit`. */
  readonly of: (bit: number) => Marks
  /** Records `value` in each bit of `bits` and in no other. */
  readonly write: (value: object, bits: number) => void
}

export const bitMarks = (): BitMarks => {
  const held = facts<object, number>()
  const bitsOf = (value: object): number => held.get(value) ?? 0
  const write = (value: object, bits: number): void => held.set(value, bits)
  return freeze({
    write,
    of: (bit: number) =>
      freeze({
        has: (value: object) => (bitsOf(value) & bit) !== 0,
        add: (value: object) => write(value, bitsOf(value) | bit),
        delete: (value: object) => write(value, bitsOf(value) & ~bit),
      }),
  })
}
