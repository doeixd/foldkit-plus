/**
 * The Schema a path finds under another: what the decoders, the slots of a
 * bundle and the reads of a loaded definition beside its Schemas (`readBy.ts`)
 * resolve a place by.
 */
import { Option, SchemaAST } from 'effect'
import { membersDroppingChecks, optionInner } from './absenceShape.js'
import type { HeldRead, PathNode } from './nodeTree.js'
import { isPrefix } from './pathSegments.js'
import { opensOnce } from './logicalSchema.js'
import { type Place, readerAst, resolvePlace } from './pathSchema.js'
import { unwrapSuspend } from './schemaAdmits.js'

/** The Schema a value that is there has: what an `Option`, a null or an undefined beside it wraps. */
export const unwrapNullable = (
  declared: SchemaAST.AST,
  passed: ReadonlySet<SchemaAST.AST> = new Set(),
): SchemaAST.AST => {
  const opened = unwrapSuspend(declared)
  // A Schema that holds itself is what it is where it is met again.
  if (passed.has(opened)) return opened
  const seen = new Set([...passed, opened])
  // A keyed list is read as the list of its rows, as a path to it reads it.
  const ast = readerAst(opened)
  const opt = optionInner(ast)
  if (Option.isSome(opt)) return unwrapNullable(opt.value, seen)
  if (!SchemaAST.isUnion(ast)) return ast
  const nonNull = ast.types.filter(t => !SchemaAST.isNull(t) && !SchemaAST.isUndefined(t))
  return nonNull.length === 1 ? unwrapNullable(nonNull[0]!, seen) : ast
}

/** Readers that only ask whether a declaration exists leave the refusal to the scope check. */
export const rawOfPlace = (place: Place): Option.Option<SchemaAST.AST> => {
  return place.kind === 'described' ? Option.some(place.raw) : Option.none()
}

/** The stored declaration, with absence on the way kept separate by resolvePlace. */
export const resolveRawSegments = (
  root: SchemaAST.AST,
  segments: ReadonlyArray<string>,
): Option.Option<SchemaAST.AST> => rawOfPlace(resolvePlace(root, segments))

/** The Schema `segments` reads under `root` as a reader reads it (`readerAst`): a path built from that Schema has this one. */
export const resolveAstSegments = (
  root: SchemaAST.AST,
  segments: ReadonlyArray<string>,
): Option.Option<SchemaAST.AST> => Option.map(resolveRawSegments(root, segments), readerAst)

/**
 * The Schema of the place `path` reads, whatever the read gives of it: a read
 * that converts may carry none, and still knows the place it was put in by its
 * root. For a reader that asks what is stored there, such as whether a row has
 * a column for it.
 */
export const placeAstOf = (path: PathNode): Option.Option<SchemaAST.AST> => {
  const { root } = path
  if (Option.isSome(path.ast) || root === undefined || !isPrefix(root.at, path.segments))
    return path.ast
  return resolveAstSegments(root.ast, path.segments.slice(root.at.length))
}

/** What `from` declares of the places `rest` steps through: the form each is read by, and the Schema of the last. */
export const projected = (
  from: Option.Option<SchemaAST.AST>,
  rest: ReadonlyArray<string>,
): { readonly ast: Option.Option<SchemaAST.AST>; readonly forms: ReadonlyArray<HeldRead> } => {
  const forms: Array<HeldRead> = []
  let ast = from
  for (const key of rest) {
    const child = Option.isNone(ast) ? undefined : resolvePlace(ast.value, [key])
    if (child?.kind === 'unsupported')
      throw new Error(`[metakit] cannot project "${key}" through ${child.detail}`)
    const found = child !== undefined && child.kind !== 'undeclared' ? child : undefined
    // A place that opens twice is read by what it holds, which no one form says.
    forms.push(found !== undefined && opensOnce(found.raw) ? found.form : 'storage')
    ast = Option.map(Option.fromUndefinedOr(found), each => readerAst(each.raw))
  }
  return { ast, forms }
}

export const arrayElementAst = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> => {
  const unwrapped = unwrapNullable(ast)
  if (
    !SchemaAST.isArrays(unwrapped) ||
    unwrapped.elements.length > 0 ||
    unwrapped.rest.length !== 1
  )
    return Option.none()
  return Option.some(unwrapped.rest[0]!)
}

/** The record `ast` holds, beside whatever absence; none where it holds any other value, or one of several records. */
export const structAstOf = (ast: SchemaAST.AST): Option.Option<SchemaAST.Objects> => {
  const members = membersDroppingChecks(ast)
  return members.length === 1 && SchemaAST.isObjects(members[0]!)
    ? Option.some(members[0]!)
    : Option.none()
}
