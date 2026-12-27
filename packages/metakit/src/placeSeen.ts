/**
 * What one read of a value has seen of it. A guide that chooses between
 * alternatives asks Effect's own checks, which read a value by `value.key`: a
 * getter would run, and a proxy could show them another value than the walk
 * reads. So they are given a copy, made once, by the descriptors the walk
 * reads by (`OwnShape`), for each set of types a part is held to: an instance is
 * copied where one of them is its class, and refused where none is. Each
 * question about a part of it is asked once, since alternatives nested in
 * alternatives would ask it once for each way down.
 */
import { SchemaAST } from 'effect'
import { fieldOnce, isObject, isStop, type Copying, type CopyMemo } from './copyWalk.js'
import type { OwnShape } from './plainOption.js'
import { sameItems } from './listItems.js'
import {
  append,
  facts,
  type Facts,
  find,
  isArray,
  isPlainObject,
  listOf,
  marks,
  some,
} from './platform.js'
import { copyUnder } from './stateCopyForms.js'
import type { Nodes } from './stateCopyNodes.js'

type Types = ReadonlyArray<SchemaAST.AST>

export interface Seen {
  /** The copy of `value`, held at a place of the type-side `type`, or why there is none. */
  readonly copyOf: (type: SchemaAST.AST, value: object) => object | string
  /** `ask`'s answer to the question `about` of one part of a copy. */
  readonly once: <A>(about: object, part: object, ask: () => A) => A
}

/** Whether a Schema's own check of a value of `type` looks at what is inside it. */
const looksInside = (type: SchemaAST.AST): boolean =>
  SchemaAST.isObjects(type) || SchemaAST.isArrays(type) || SchemaAST.isDeclaration(type)

const seenIn = (shape: OwnShape): Seen => {
  const state: Copying = {
    fresh: marks(),
    open: marks(),
    // Every part is copied, one a step made too, so no check is handed what is held.
    apart: true,
    reads: {
      knownRows: false,
      snapshots: undefined,
      options: undefined,
      shape,
      lists: facts(),
      once: fieldOnce,
    },
  }
  const copies = facts<object, Array<{ readonly held: Types; readonly copy: unknown }>>()
  const copyOnce: CopyMemo<Nodes> = (types, part, visit) => {
    const held = listOf(types)
    const known = copies.get(part) ?? []
    copies.set(part, known)
    const before = find(known, each => sameItems(each.held, held))
    if (before !== undefined) return before.copy
    const made = visit(part)
    // Of a kind no copy rebuilds, where no check looks inside: it is held as it is, as it is outside a union.
    const copy =
      isStop(made) &&
      made.at.length === 0 &&
      made.kind !== undefined &&
      !isArray(part) &&
      !isPlainObject(part) &&
      !some(held, looksInside)
        ? part
        : made
    append(known, { held, copy })
    return copy
  }
  const answers = facts<object, Facts<object, { readonly answer: unknown }>>()
  return {
    copyOf: (type, value) => {
      const copy = copyUnder(type, value, undefined, state, copyOnce)
      if (isStop(copy)) return copy.kind ?? 'an accessor or a property that is no data'
      return isObject(copy) ? copy : 'a value no copy is made of'
    },
    once: <A>(about: object, part: object, ask: () => A): A => {
      let of = answers.get(about)
      if (of === undefined) {
        of = facts()
        answers.set(about, of)
      }
      const known = of.get(part)
      // cast: one question's answers are all of the type it is asked with
      if (known !== undefined) return known.answer as A
      const answer = ask()
      of.set(part, { answer })
      return answer
    },
  }
}

const seen = facts<OwnShape, Seen>() // state: what each read has seen, by the view it reads through; it dies with the read

/** What the read that sees a value through `shape` has seen. */
export const seenBy = (shape: OwnShape): Seen => {
  const known = seen.get(shape)
  if (known !== undefined) return known
  const made = seenIn(shape)
  seen.set(shape, made)
  return made
}
