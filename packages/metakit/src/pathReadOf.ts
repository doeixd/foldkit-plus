/**
 * What a path needs of the Schema it is built from, read once when the path
 * is built: whether the value there is an `Option`, and the Schema of each
 * field under it. A path keeps the answer, so reading or writing it reads no
 * Schema, and a page that builds paths with no Schema (`Path.of`) keeps none
 * of this module.
 */
import { Option, type SchemaAST } from 'effect'
import { membersDroppingChecks, optionShape } from './absenceShape.js'
import { collapsed } from './collapsedAbsence.js'
import { readableNames } from './fieldNames.js'
import { type HeldRead, Path, type PathNode, type PathParts } from './nodeTree.js'
import { optionAmbiguity } from './optionAmbiguity.js'
import { formOf, type Place, readerAst, resolvePlace, unresolved } from './pathSchema.js'
import { setInfoOf } from './pathSchemaLists.js'
import { withPlaceReaders } from './placeReaders.js'
import { append, table } from './platform.js'
import { placedForms } from './readFormsJoin.js'
import { endingAt, type ReadPlan } from './readPlan.js'

/** What a path's own reads and writes need of its Schema. */
export interface PathRead {
  readonly ast: SchemaAST.AST
  /** Unstripped Schema AST before `readerAst`, preserved for write-side hold planning. */
  readonly rawAst?: SchemaAST.AST | undefined
  /** The value is an Effect `Option`: a write of null stores none, and of a value some. */
  readonly option: boolean
  /** How a read takes the value there (`formOf`). */
  readonly form: HeldRead
}

/** A path's `PathRead`, and what an accessor needs to build the paths under it. */
export interface PathSchema extends PathRead {
  /** A fold can bind an element without reading it. */
  readonly ambiguity: string | undefined
  /** Why two different absences would read as one null at this place. */
  readonly collapsed: string | undefined
  /** A field of an `Option` is reached through it: this path, or one it descends from, holds an `Option` above its end. */
  readonly underOption: boolean
  /** A path step, including positions and record keys that may be absent. */
  readonly at: (name: string) => Option.Option<PathSchema>
  /** Implicit JavaScript probes can only see fields with a known read. */
  readonly canProbe: (name: string) => boolean
  /** A named field or fixed position common to every variant, or why it is none. */
  readonly field: (name: string) => FieldAt
}

/** What a Schema says of a named field: it declares it, it declares none, or no path may read it. */
type FieldAt =
  | { readonly kind: 'declared'; readonly read: PathSchema }
  | Exclude<Place, { readonly kind: 'described' }>

/**
 * `ast`, once a path can read it: each name it declares is one a read gives back, and no member of it is a
 * raw set of Effect's, which `Sets.of` declares. Throws for one that is not.
 */
const readable = (ast: SchemaAST.AST): SchemaAST.AST => {
  readableNames(ast)
  const present = membersDroppingChecks(ast)
  withPlaceReaders()
  // Each is known past its Suspend here, so what a path reaches through one is asked too.
  for (let at = 0; at < present.length; at++) setInfoOf(readableNames(present[at]!))
  return ast
}

/** Make a new endpoint with storage positions above it. */
export const readForms = (
  segments: ReadonlyArray<string>,
  ast: Option.Option<SchemaAST.AST>,
): { readonly forms: ReadPlan } => {
  if (Option.isSome(ast)) withPlaceReaders()
  return {
    forms: endingAt(formsEnding(segments, Option.isNone(ast) ? 'storage' : formOf(ast.value)), ast),
  }
}

/** A position per segment read as storage, then the end read as `end`. */
const formsEnding = (segments: ReadonlyArray<string>, end: HeldRead): Array<HeldRead> => {
  const forms: Array<HeldRead> = []
  for (let at = 0; at < segments.length; at++) append(forms, 'storage')
  append(forms, end)
  return forms
}

/** Project a child read through the positions used to reach its parent. */
export const joinedReadForms = (
  outer: ReadonlyArray<HeldRead>,
  segments: ReadonlyArray<string>,
  ast: Option.Option<SchemaAST.AST>,
): { readonly forms: ReadPlan } => placedForms(outer, readForms(segments, ast).forms)

/** What a path's own reads and writes need of `ast`: all `Path.make` reads, so a step that makes paths keeps no field reader. */
export const readOf = (ast: SchemaAST.AST): PathRead => {
  const issue = optionAmbiguity([ast])
  if (issue !== undefined) throw new Error(`[metakit] Path: ${issue}`)
  return {
    ast: readerAst(readable(ast)),
    rawAst: ast,
    option: optionShape(ast).isOption,
    form: formOf(ast),
  }
}

/** A path made of its parts by a reader that found the Schema of the place itself, as a decoder does. */
export const describedPath = (parts: PathParts): PathNode => {
  const node = Path(parts)
  if (Option.isSome(node.ast)) withPlaceReaders()
  return node
}

const UNDECLARED: Extract<Place, { readonly kind: 'undeclared' }> = { kind: 'undeclared' }

/** Reads, once, what an accessor over `ast` needs of it; each field's `PathSchema` when it is first asked for. */
export const schemaOf = (ast: SchemaAST.AST, underOption = false): PathSchema => {
  const absence = optionShape(ast)
  const children = table<string, { readonly explicit: boolean; readonly read: PathSchema }>() // state: one child per declaration on this accessor
  const lookup = (name: string, fixed: boolean): FieldAt => {
    const known = children.get(name)
    if (known !== undefined)
      return fixed && !known.explicit ? UNDECLARED : { kind: 'declared', read: known.read }
    const place = resolvePlace(ast, [name])
    if (place.kind !== 'described') return place
    if (fixed && !place.explicit) return UNDECLARED
    const child = place.raw
    const read = schemaOf(child, underOption || absence.isOption)
    children.set(name, { explicit: place.explicit, read })
    return { kind: 'declared', read }
  }
  return {
    ambiguity: optionAmbiguity([ast]),
    ast: readerAst(readable(ast)),
    rawAst: ast,
    option: absence.isOption,
    form: formOf(ast),
    collapsed: collapsed(absence),
    underOption,
    field: name => lookup(name, true),
    canProbe: name => {
      const found = lookup(name, false)
      return found.kind === 'declared' && found.read.collapsed === undefined
    },
    at: name => {
      const found = lookup(name, false)
      if (found.kind === 'declared') return Option.some(found.read)
      if (found.kind === 'unsupported') throw unresolved(name, found.detail)
      return Option.none()
    },
  }
}
