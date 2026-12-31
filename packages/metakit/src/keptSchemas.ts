/**
 * What the reader of a Schema has said of it, apart from that reader, so a page
 * that holds no Schema can make a path and its key and carry no walk of one.
 */
import type { Option, SchemaAST } from 'effect'
import type { Guided } from './logicalGuide.js'
import type { Node } from './nodeTree.js'
import { facts, marks } from './platform.js'

/** Only the canonical Int encountered by rebuild. Lean readers cannot import Schema to compare it. */
export const builtInInt = /* @__PURE__ */ marks() // state: an identity fact that dies with the AST

/**
 * Whether the conversion a read may end in changes no value of a Schema, as
 * `resultOf` (`logicalSchema.ts`) worked it out: one answer per Schema a read
 * has ended in; each dies with its Schema.
 */
export const keptSchemas = /* @__PURE__ */ facts<SchemaAST.AST, boolean>()

/** The guide used to read a stored candidate. The writer needs the same
 * declarations for projection, without loading every other place reader. */
export const keptGuides = /* @__PURE__ */ facts<SchemaAST.AST, Guided>() // state: one guide per immutable Schema node

/**
 * Of the guide a `value.as` reads by: whether it reads, at an entry, as a place of a Schema is read.
 * `placeGuided.ts` says it as it makes the guide, so a page that holds no `value.as` holds nothing
 * that compares two; it dies with the guide.
 */
export const readsAgainAs = /* @__PURE__ */ facts<
  Guided['guide'],
  (at: Guided['at'], to: SchemaAST.AST) => boolean
>()

/**
 * What reads a place by its Schema, for the readers of a term, which a page that holds no Schema
 * holds too. `placeReaders.ts` is the one that has them.
 */
export interface PlaceReaders {
  /** How a place is read, as one text. */
  readonly readTextOf: (ast: SchemaAST.AST) => string
  /** Whether a value there is read by choosing one of several members. */
  readonly choosesMember: (ast: SchemaAST.AST) => boolean
  readonly readGuideOf: (ast: SchemaAST.AST) => Guided
  /** The guide of a place whose Option the path has opened. */
  readonly openedGuideOf: (ast: SchemaAST.AST) => Guided
  readonly movesAsHeld: (from: SchemaAST.AST, to: SchemaAST.AST) => boolean
  readonly partsMoveAsHeld: (from: SchemaAST.AST, to: SchemaAST.AST) => boolean
  readonly inOption: (ast: SchemaAST.AST) => SchemaAST.AST
  /** Whether a place takes any object and says nothing of it. */
  readonly declaresNothing: (ast: SchemaAST.AST) => boolean
  readonly fieldPlace: (
    place: Option.Option<SchemaAST.AST>,
    name: string,
  ) => Option.Option<SchemaAST.AST>
  /** Whether a record written at `place` leaves out its field `name`, which was given nothing. */
  readonly leavesOut: (
    place: Option.Option<SchemaAST.AST>,
    given: ReadonlyArray<readonly [string, unknown]>,
    name: string,
  ) => boolean
  /** The place of the item at `index` of a list of `length` items a term made. */
  readonly itemPlace: (
    list: SchemaAST.AST,
    length: number,
    index: number,
  ) => Option.Option<SchemaAST.AST>
  /** The place of an element of the list a term yields: at `index` where it is known. */
  readonly elementPlace: (list: Node, index?: number) => Option.Option<SchemaAST.AST>
}

let readers: PlaceReaders | undefined // state: set by `placeReaders.ts` the first time this copy reads a place by its Schema, to the one value that module holds

/** Hands over what reads a place by its Schema; only `placeReaders.ts` calls it. */
export const setPlaceReaders = (given: PlaceReaders): void => {
  readers = given
}

/**
 * What reads a place by its Schema, asked for where a term holds one. Every maker of a path or a
 * value that carries a Schema hands it over first, and the published `Node.Path` takes none, so no
 * caller meets the throw: it is for a maker of ours that forgets (`test/makers-alone.test.ts`).
 */
export const askPlaceReaders = (): PlaceReaders => {
  if (readers === undefined)
    throw new Error(
      '[metakit] a fault of MetaKit: a term carries a Schema and its maker did not bring what reads one',
    )
  return readers
}
