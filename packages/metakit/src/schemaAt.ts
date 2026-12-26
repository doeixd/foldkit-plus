/**
 * The Schema a path finds under another: what the decoders, the slots of a
 * bundle and the reads of a loaded definition beside its Schemas (`readBy.ts`)
 * resolve a place by.
 */
import { endingAt } from './readPlan.js'
import { Option, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import { Path, formsAlong, type PathNode } from './nodeTree.js'
import { isPrefix } from './pathSegments.js'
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

/** Substitute a path in a function or migration, retaining every intermediate read form. */
export const projectPath = (path: PathNode, rest: ReadonlyArray<string>): PathNode => {
  if (rest.length === 0) return path
  const forms = [...formsAlong(path)]
  let ast = path.ast
  for (const key of rest) {
    if (Option.isNone(ast)) {
      forms.push('storage')
      continue
    }
    const child = resolvePlace(ast.value, [key])
    if (child.kind === 'unsupported')
      throw new Error(`[metakit] cannot project "${key}" through ${child.detail}`)
    if (child.kind === 'undeclared') {
      ast = Option.none()
      forms.push('storage')
      continue
    }
    forms.push(child.form)
    ast = Option.some(readerAst(child.raw))
  }
  return Path({
    segments: [...path.segments, ...rest],
    ast,
    forms: endingAt(forms, ast),
    bound: path.bound,
    root: path.root,
  })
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
