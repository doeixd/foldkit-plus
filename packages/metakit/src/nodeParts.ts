/** How a constructor of a node takes each part it is given: asked what kind it is, read once, and held as a copy that cannot change. */
import { Option, type SchemaAST } from 'effect'
import { isEffectAst } from './effectValue.js'
import { effectOption } from './loweredOption.js'
import { mistyped, type Refusal } from './nodeOps.js'
import { filled, freeze, hasOwn, isArray } from './platform.js'

/**
 * What a node holds of a part it was given at `at`: the part itself where it
 * is one this copy made or cannot change, or a frozen copy whose own parts
 * were each taken. Throws the refusal of any other value. It reads a list by
 * index and an option by its two fields, each once, so what was asked about is
 * what is held.
 */
export type Take<A> = (part: A, at: string) => A

/** How each part of a `P` is taken; the type asks for a row for every part there is. */
export type Takes<P> = { readonly [Key in keyof P]-?: Take<P[Key]> }

export const wrong = (at: string, expected: string, part: unknown): never => {
  throw mistyped(at, expected, part)
}

export const text: Take<string> = (part, at) =>
  typeof part === 'string' ? part : wrong(at, 'text', part)

export const running = <F>(part: F, at: string): F =>
  typeof part === 'function' ? part : wrong(at, 'a function', part)

export const oneOf =
  <A extends string>(...names: ReadonlyArray<A>): Take<A> =>
  (part, at) =>
    names.includes(part) ? part : wrong(at, names.join(' or '), part)

/** The item a list holds itself at `each`; a hole is refused, not filled by what the list inherits. */
export const own = <P extends ReadonlyArray<unknown>, K extends number>(
  part: P,
  each: K,
  at: string,
): P[K] => (hasOwn(part, each) ? part[each] : wrong(at, 'a list with no hole', part))

export const list =
  <A>(item: Take<A>): Take<ReadonlyArray<A>> =>
  (part, at) =>
    isArray(part)
      ? freeze(filled(part.length, each => item(own(part, each, at), at)))
      : wrong(at, 'a list', part)

export const pair =
  <A, B>(first: Take<A>, second: Take<B>): Take<readonly [A, B]> =>
  (part, at) =>
    isArray(part) && part.length === 2
      ? freeze([first(own(part, 0, at), at), second(own(part, 1, at), at)])
      : wrong(at, 'a pair', part)

export const option =
  <A>(item: Take<A>): Take<Option.Option<A>> =>
  (part, at) => {
    const given = effectOption(part)
    if (given?.read === 'none') return Option.none()
    // cast: `item` asks what the value is
    return given?.read === 'some'
      ? freeze(Option.some(item(given.held as A, at)))
      : wrong(at, 'an Option', part)
  }

export const optional =
  <A>(item: Take<A>): Take<A | undefined> =>
  (part, at) =>
    part === undefined ? part : item(part, at)

/**
 * A copy of `parts`, each read once and taken as `takes` says; what `takes`
 * does not name is left out, and a part left out is `undefined` where it may
 * be. It starts as a copy of `takes`, so every part is a property of its own
 * before it is written, and no setter runs.
 */
export const taken = <P extends object>(takes: Takes<P>, parts: P, at = 'node'): P => {
  if (typeof parts !== 'object' || parts === null) return wrong(at, 'a record', parts)
  const held: { [Key in keyof P]: unknown } = { ...takes }
  for (const key in takes) held[key] = takes[key](parts[key], key)
  // cast: every part `P` names was just taken
  return held as P
}

export const maybeText = /* @__PURE__ */ optional(text)

/** An operator, a fold or a relation this copy made: a reader knows one by its name, and a copy of it has the name and need not have the functions. */
export const known =
  <A>(refusal: (part: A) => Refusal | undefined): Take<A> =>
  part => {
    const unmade = refusal(part)
    if (unmade !== undefined) throw unmade
    return part
  }

export const ast: Take<SchemaAST.AST> = (part, at) =>
  isEffectAst(part) ? part : wrong(at, 'a Schema AST', part)
export const segments = /* @__PURE__ */ list(text)

/** A frozen copy of a caller's `segments`, each read once by index: what is worked out from them reads the copy. */
export const takenSegments = (given: ReadonlyArray<string>): ReadonlyArray<string> =>
  segments(given, 'segments')

/** The AST a maker of paths is given, or none; its value is read once. */
export const takenAst = (given: Option.Option<SchemaAST.AST>): Option.Option<SchemaAST.AST> =>
  option(ast)(given, 'ast')
