/**
 * What a path needs of the Schema it is built from, read once when the path
 * is built: whether the value there is an `Option`, and the Schema of each
 * field under it. A path keeps the answer, so reading or writing it reads no
 * Schema, and a page that builds paths with no Schema (`Path.of`) keeps none
 * of this module.
 */
import { Option, SchemaAST } from 'effect'
import {
  hasPassed,
  keyOmitted,
  membersDroppingChecks,
  opened,
  optionShape,
  type Passed,
} from './absenceShape.js'
import { declaredFormsOf } from './absenceShape.js'
import { type Declared, settledAt } from './indexSignatures.js'
import { optionAmbiguity, requiresOutsideOption } from './optionAmbiguity.js'
import { intersectDeclarations } from './placeIntersection.js'
import { entails } from './placeEntails.js'
import { ARRAY_INDEX } from './pathStore.js'
import { append, every, find, hasOwn, map, matches } from './platform.js'
import type { HeldRead } from './nodeTree.js'
import { placedForms } from './readFormsJoin.js'
import { keyedListOf, setInfoOf } from './pathSchemaLists.js'

export {
  isKeyedCheckId,
  KEYED_ANNOTATION_KEY,
  keyedListOf,
  ownValue,
  SET_ANNOTATION_KEY,
  type SetListInfo,
  setListOf,
} from './pathSchemaLists.js'

// Captured here when MetaKit loads, not from `platform.ts`, which a page that reads paths keeps off.
const apply = Reflect.apply // at load
const create = Object.create // at load
const protoOf = Object.getPrototypeOf // at load
const assign = Object.assign // at load
const freeze = Object.freeze // at load
const MapOf = Map // at load
const mapGet = /* @__PURE__ */ (() => Map.prototype.get)() // at load
const mapSet = /* @__PURE__ */ (() => Map.prototype.set)() // at load
const SetOf = Set // at load
const WeakMapOf = WeakMap // at load
const weakGet = /* @__PURE__ */ (() => WeakMap.prototype.get)() // at load
const weakSet = /* @__PURE__ */ (() => WeakMap.prototype.set)() // at load
const setAdd = /* @__PURE__ */ (() => Set.prototype.add)() // at load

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
  /** An `Option` of a value that may be null: none and some-of-null would read alike. */
  readonly nullableOption: boolean
  /** An `Option` of an `Option`: two absences that would read as one null. */
  readonly nestedOption: boolean
  /** A field of an `Option` is reached through it: this path, or one it descends from, holds an `Option` above its end. */
  readonly underOption: boolean
  /** A path step, including positions and record keys that may be absent. */
  readonly at: (name: string) => Option.Option<PathSchema>
  /** A named field or fixed position common to every variant. */
  readonly field: (name: string) => Option.Option<PathSchema>
}

/**
 * Whether a value `ast` admits may be an Effect `Option`, which `Schema.is`
 * does not tell from a value it declares: a record with no required field of
 * its own, `Unknown`, `Any`, a declaration.
 */
const admitsOption = (ast: SchemaAST.AST): boolean => {
  const members = membersDroppingChecks(ast)
  for (let at = 0; at < members.length; at++) {
    const member = members[at]!
    if (SchemaAST.isObjects(member)) {
      if (!requiresOutsideOption(member, 'effect')) return true
    } else if (!(
      SchemaAST.isArrays(member) ||
      SchemaAST.isString(member) ||
      SchemaAST.isNumber(member) ||
      SchemaAST.isBoolean(member) ||
      SchemaAST.isLiteral(member) ||
      SchemaAST.isBigInt(member) ||
      SchemaAST.isSymbol(member) ||
      SchemaAST.isTemplateLiteral(member) ||
      SchemaAST.isEnum(member)
    ))
      return true
  }
  return false
}

/**
 * How a read takes a value of `ast` (`Node.HeldRead`): an `Option` opened
 * where it declares one, as one of its members included; refused where it
 * declares none and admits a value an `Option` could be; the value itself
 * otherwise.
 */
export const formOf = (ast: SchemaAST.AST): HeldRead =>
  declaredFormsOf(ast).forms.none ? 'option' : admitsOption(ast) ? 'value' : 'exact'

/**
 * The read forms of a path node over `segments` whose end is `ast`, as
 * `Path.make` writes them: each position above the end storage, since no
 * Schema is carried there, and the end read as `ast` declares. A node built
 * with no Schema (`Option.none()`) carries none, which reads as storage
 * throughout, so asking here is how a builder says so.
 */
export const readForms = (
  segments: ReadonlyArray<string>,
  ast: Option.Option<SchemaAST.AST>,
): { readonly forms?: ReadonlyArray<HeldRead> } =>
  Option.isNone(ast) ? {} : { forms: freeze(formsEnding(segments, formOf(ast.value))) }

/** A position per segment read as storage, then the end read as `end`. */
const formsEnding = (segments: ReadonlyArray<string>, end: HeldRead): Array<HeldRead> => {
  const forms: Array<HeldRead> = []
  for (let at = 0; at < segments.length; at++) append(forms, 'storage')
  append(forms, end)
  return forms
}

/**
 * The read forms of a read that goes along a path read as `outer` says
 * (`Node.formsAlong`) and on along `segments` to an end of `ast`,
 * joined as `Path.compose` joins two paths (`placedForms`); none where every
 * position is storage.
 */
export const joinedReadForms = (
  outer: ReadonlyArray<HeldRead>,
  segments: ReadonlyArray<string>,
  ast: Option.Option<SchemaAST.AST>,
): { readonly forms?: ReadonlyArray<HeldRead> } =>
  placedForms(outer, formsEnding(segments, Option.isNone(ast) ? 'storage' : formOf(ast.value)))

/** `ast`, once no member of it is a raw set of Effect's, which `Sets.of` declares; throws for one. */
const noRawSet = (ast: SchemaAST.AST): SchemaAST.AST => {
  const present = membersDroppingChecks(ast)
  for (let at = 0; at < present.length; at++) setInfoOf(present[at]!)
  return ast
}

/** What a path's own reads and writes need of `ast`: all `Path.make` reads, so a step that makes paths keeps no field reader. */
export const readOf = (ast: SchemaAST.AST): PathRead => {
  const issue = optionAmbiguity([ast])
  if (issue !== undefined) throw new Error(`[metakit] Path: ${issue}`)
  return {
    ast: readerAst(noRawSet(ast)),
    rawAst: ast,
    option: optionShape(ast).isOption,
    form: formOf(ast),
  }
}

/** Reads, once, what an accessor over `ast` needs of it; each field's `PathSchema` when it is first asked for. */
export const schemaOf = (ast: SchemaAST.AST, underOption = false): PathSchema => {
  const absence = optionShape(ast)
  const children = new MapOf<string, { readonly explicit: boolean; readonly read: PathSchema }>() // state: one child per declaration on this accessor
  const lookup = (name: string, fixed: boolean): Option.Option<PathSchema> => {
    const known: { readonly explicit: boolean; readonly read: PathSchema } | undefined = apply(
      mapGet,
      children,
      [name],
    )
    if (known !== undefined)
      return fixed && !known.explicit ? Option.none() : Option.some(known.read)
    const place = resolvePlace(ast, [name])
    if (place.kind === 'unsupported') {
      if (fixed || name === 'then') return Option.none()
      throw new Error(`[metakit] Path: cannot resolve "${name}" through ${place.detail}`)
    }
    if (place.kind === 'undeclared' || (fixed && !place.explicit)) return Option.none()
    const child = place.raw
    const read = schemaOf(child, underOption || absence.isOption)
    apply(mapSet, children, [name, { explicit: place.explicit, read }])
    return Option.some(read)
  }
  return {
    ambiguity: optionAmbiguity([ast]),
    ast: readerAst(noRawSet(ast)),
    rawAst: ast,
    option: absence.isOption,
    form: formOf(ast),
    nullableOption: absence.isNullableOption,
    nestedOption: absence.isNestedOption,
    underOption,
    field: name => lookup(name, true),
    at: name => lookup(name, false),
  }
}

/** The struct a path into `ast` reads fields of: through an `Option` and a null or absent alternative. */
const structOf = (ast: SchemaAST.AST): Option.Option<SchemaAST.Objects> => {
  const present = membersDroppingChecks(ast)
  return present.length === 1 && SchemaAST.isObjects(present[0]!)
    ? Option.some(present[0]!)
    : Option.none()
}

/**
 * The Schema of a place that holds what one of `types` describes, as a field
 * several members of a union declare: the one they share, else their union,
 * whose key may be left out where one of theirs may. Each is known past its
 * Suspends, unless its key may be left out, which only the outermost says.
 * Whoever builds a path to such a field and whoever reads one from an artifact
 * ask here.
 */
export const oneOfAsts = (types: ReadonlyArray<SchemaAST.AST>): SchemaAST.AST => {
  const distinct: Array<SchemaAST.AST> = []
  let context: SchemaAST.AST['context']
  for (let at = 0; at < types.length; at++) {
    const declared = types[at]!
    const optional = keyOmitted(declared)
    const type = optional ? declared : opened(declared)
    let known = false
    for (let each = 0; each < distinct.length; each++) if (distinct[each] === type) known = true
    if (!known) append(distinct, type)
    if (optional) context = declared.context
  }
  return distinct.length === 1
    ? types[0]!
    : new SchemaAST.Union(distinct, undefined, undefined, undefined, undefined, context)
}

/** A stored declaration, a key outside the declaration, or a layout the reader cannot resolve. */
export type Place =
  | {
      readonly kind: 'described'
      readonly raw: SchemaAST.AST
      readonly form: HeldRead
      readonly mayMiss: boolean
      readonly explicit: boolean
      /** Some variant permits this key as an unchecked extra property. */
      readonly excess: boolean
    }
  | { readonly kind: 'undeclared' }
  | { readonly kind: 'unsupported'; readonly detail: string }

/** A missing ancestor changes the read, never the declaration a write has to meet. */
export const resolvePlace = (root: SchemaAST.AST, segments: ReadonlyArray<string>): Place => {
  let raw = root
  const rootIssue = optionAmbiguity([root])
  if (rootIssue !== undefined) return { kind: 'unsupported', detail: rootIssue }
  let mayMiss = false
  let excess = false
  let explicit = true
  for (let at = 0; at < segments.length; at++) {
    const key = segments[at]!
    const { forms } = declaredFormsOf(raw)
    mayMiss ||= forms.null || forms.undefined || forms.omitted || forms.none
    const members = membersDroppingChecks(raw)
    const choices: Array<SchemaAST.AST> = []
    explicit = true
    for (let index = 0; index < members.length; index++) {
      const member = readerAst(members[index]!)
      if (SchemaAST.isArrays(member) && matches(ARRAY_INDEX, key)) {
        const fixed = member.elements[+key]
        if (fixed !== undefined) {
          append(choices, fixed)
          continue
        }
        if (member.rest.length > 1)
          return { kind: 'unsupported', detail: 'tuple elements after a variable part' }
        if (member.rest.length === 1) append(choices, member.rest[0]!)
      } else if (SchemaAST.isObjects(member)) {
        const { declared, unsettled } = settledAt(member, key)
        const first = declared[0]
        const field = first !== undefined && hasOwn(first, 'name') ? first : undefined
        const takesNoMore = (own: Declared): boolean =>
          every(declared, other => entails(own.type, other.type))
        // One declaration may say all that the others do. A field alone says whether its key may be left out, so no signature speaks for it.
        const enough =
          field === undefined ? find(declared, takesNoMore) : takesNoMore(field) ? field : undefined
        // Where it does, whether a signature holds for the key is no matter.
        const unsaid = find(
          unsettled,
          ({ type }) => enough === undefined || !entails(enough.type, type),
        )
        if (unsaid !== undefined) {
          const detail = SchemaAST.isTemplateLiteral(unsaid.parameter)
            ? 'template record keys'
            : 'checked or non-string record keys'
          return { kind: 'unsupported', detail }
        }
        if (first !== undefined) {
          // Of signatures alone, the one that declares the most fields under the key.
          const agreed =
            field !== undefined && enough === field
              ? field.type
              : (Option.getOrUndefined(intersectDeclarations(map(declared, ({ type }) => type))) ??
                enough?.type)
          if (agreed === undefined)
            return { kind: 'unsupported', detail: 'overlapping field and record declarations' }
          append(choices, agreed)
          if (field !== undefined) continue
        } else excess = true
      } else if (SchemaAST.isUnknown(member) || SchemaAST.isAny(member)) excess = true
      explicit = false
      mayMiss = true
    }
    if (choices.length === 0) return { kind: 'undeclared' }
    const ambiguity = optionAmbiguity(choices)
    if (ambiguity !== undefined) return { kind: 'unsupported', detail: ambiguity }
    raw = oneOfAsts(choices)
    mayMiss ||= keyOmitted(raw)
  }
  return { kind: 'described', raw, form: formOf(raw), mayMiss, explicit, excess }
}

/**
 * What a reader of a Schema's AST reads at a node: a list declared with
 * `Arr.keyed`, which the state holds as a `Keyed`, is read as the list of its
 * rows with the key on its uniqueness check, and a declared `Sets.of` set is
 * read as the list of its elements, so every reader of a list reads either as
 * one, behind a Suspend that carries no check too; a nullable one stays nullable. A reader that walks an AST calls it on
 * each node it inspects; a path's readers call it through `schemaOf` and
 * `readOf`.
 */
export const readerAst = (ast: SchemaAST.AST): SchemaAST.AST => readerUnder(ast, undefined)

const readerUnder = (ast: SchemaAST.AST, passed: Passed | undefined): SchemaAST.AST => {
  if (SchemaAST.isSuspend(ast)) {
    const under = opened(ast)
    if (under === ast || hasPassed(passed, ast)) return ast
    const read = readerUnder(under, { node: ast, before: passed })
    // Only a list held as something else is read in its place: the Suspend says whether its key may be left out.
    return read === under ? ast : read
  }
  if (SchemaAST.isDeclaration(ast)) {
    const keyed = keyedListOf(ast)
    if (Option.isSome(keyed)) return keyed.value.list
    const set = setInfoOf(ast)
    return set === undefined ? ast : set.list
  }
  if (!SchemaAST.isUnion(ast)) return ast
  const types: Array<SchemaAST.AST> = []
  let changed = false
  for (let at = 0, length = ast.types.length; at < length; at++) {
    const type = readerUnder(ast.types[at]!, passed)
    if (type !== ast.types[at]) changed = true
    append(types, type)
  }
  return changed ? new SchemaAST.Union(types) : ast
}

/**
 * Whether a read of `segments` in a value of `ast` may find nothing on the
 * way, and so give null whatever the end's own Schema says: a place above the
 * end may hold no value, or may lack the field (a variant that does not
 * declare it, a list too short). A place that takes a null it does not declare
 * declares no field under it either. What the end itself holds is `mayHold`'s
 * to say. A builder of a path and a reader of one from an artifact ask here.
 */
export const wayMayMiss = (ast: SchemaAST.AST, segments: ReadonlyArray<string>): boolean => {
  const place = resolvePlace(ast, segments)
  return place.kind !== 'described' || place.mayMiss
}

/** The names of the fields the Schema `ast` declares, where it is one struct (or an `Option` or nullable of one); none where it is not known to be. */
export const declaredFields = (
  ast: Option.Option<SchemaAST.AST>,
): Option.Option<ReadonlySet<string>> =>
  Option.map(Option.flatMap(ast, structOf), struct => {
    const names = new SetOf<string>()
    const signatures = struct.propertySignatures
    for (let at = 0; at < signatures.length; at++) {
      const name = signatures[at]!.name
      if (typeof name === 'string') apply(setAdd, names, [name])
    }
    return names
  })
