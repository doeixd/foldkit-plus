/**
 * The Schema a path finds under another: what the decoders, the slots of a
 * bundle and the reads of a loaded definition beside its Schemas (`readBy.ts`)
 * resolve a place by.
 */
import { Option, Schema, SchemaAST } from 'effect'
import { membersDroppingChecks } from './absenceShape.js'
import { optionInner, readerAst } from './path.js'
import { oneOfAsts } from './pathSchema.js'
import { ARRAY_INDEX } from './pathStore.js'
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

/**
 * The Schema, as declared, that `segments` reads under `root`: through a
 * struct's field, a list's element (a canonical index, as evaluation reads
 * one, with null past the end of the list's rest) and each member of a union
 * that declares the field (joined by `oneOfAsts`, as a path built from the
 * union joins them; `wayMayMiss` says where one does not).
 */
export const resolveRawSegments = (
  root: SchemaAST.AST,
  segments: ReadonlyArray<string>,
): Option.Option<SchemaAST.AST> => {
  const [segment, ...rest] = segments
  if (segment === undefined) return Option.some(root)
  const unwrapped = unwrapNullable(root)
  if (SchemaAST.isObjects(unwrapped)) {
    const prop = unwrapped.propertySignatures.find(p => p.name === segment)
    if (prop === undefined) return Option.none()
    return resolveRawSegments(prop.type, rest)
  }
  if (SchemaAST.isArrays(unwrapped)) {
    if (!ARRAY_INDEX.test(segment)) return Option.none()
    const fixed = unwrapped.elements[Number(segment)]
    if (fixed !== undefined) return resolveRawSegments(fixed, rest)
    const element = unwrapped.rest[0]
    if (element === undefined) return Option.none()
    return Option.map(resolveRawSegments(element, rest), ast =>
      SchemaAST.isNull(ast) ? ast : new SchemaAST.Union([ast, Schema.Null.ast]),
    )
  }
  if (SchemaAST.isUnion(unwrapped)) {
    const members = membersDroppingChecks(unwrapped)
    const hits = members.flatMap(member => Option.toArray(resolveRawSegments(member, [segment])))
    if (hits.length === 0) return Option.none()
    return resolveRawSegments(oneOfAsts(hits), rest)
  }
  return Option.none()
}

/** The Schema `segments` reads under `root` as a reader reads it (`readerAst`): a path built from that Schema has this one. */
export const resolveAstSegments = (
  root: SchemaAST.AST,
  segments: ReadonlyArray<string>,
): Option.Option<SchemaAST.AST> => Option.map(resolveRawSegments(root, segments), readerAst)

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
