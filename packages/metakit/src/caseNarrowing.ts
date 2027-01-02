/**
 * What a `Match` on a union's tag tells of the reads inside its cases: the one
 * member a case selects. The artifact decoders, `Machine.records` and the
 * binding of a loaded definition's reads (`readBy.ts`) ask here.
 */
import { Option, SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import type * as Node from './node.js'
import { readerAst } from './path.js'
import { isLiteralPrefix } from './pathSegments.js'
import { oneOfAsts, resolvePlace } from './pathSchema.js'
import { resolveRawSegments } from './schemaAt.js'
import { discriminantOf } from './unionDiscriminant.js'

/**
 * A `Match` case on a union's tag: inside it, a path under `prefix` (read
 * from the root where `binder` is undefined, else from that fold's element)
 * may read the member the case selects, as `Expr.matchTags` builds it. A branch
 * an `If` takes only where the place holds a value narrows it to its members
 * that are no absence (`presentMember`).
 */
export interface Narrowing {
  readonly binder: Node.Binder | undefined
  readonly prefix: ReadonlyArray<string>
  readonly member: SchemaAST.AST
}

/** What a place of `ast` holds where it holds a value; none where it never does. */
export const presentMember = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> => {
  const { present } = absenceOf(ast)
  if (present.length === 0) return Option.none()
  // A key that may be left out says so on its own Schema, and here it was not: a union around it has no such key.
  return Option.some(
    present.some(SchemaAST.isOptional)
      ? new SchemaAST.Union(present, undefined)
      : oneOfAsts(present),
  )
}

/**
 * The raw (unstripped) Schema the innermost case around a path narrows it to,
 * or none where no case narrows it. Kept raw so `formOf` and `PathNode.set`
 * see `Sets.of` and `Arr.keyed` declarations before `readerAst` strips them.
 * With `above`, only a case on a place above `segments` counts: a case says
 * which member a place holds, and not how the place is stored (`Path.reroot`).
 */
export const narrowedRaw = (
  narrowed: ReadonlyArray<Narrowing>,
  binder: Node.Binder | undefined,
  segments: ReadonlyArray<string>,
  above = false,
): Option.Option<SchemaAST.AST> => {
  for (let i = narrowed.length - 1; i >= 0; i--) {
    const { binder: of, prefix, member } = narrowed[i]!
    if (
      of === binder &&
      prefix.length + (above ? 1 : 0) <= segments.length &&
      isLiteralPrefix(prefix, segments)
    ) {
      return resolveRawSegments(member, segments.slice(prefix.length))
    }
  }
  return Option.none()
}

/**
 * The reader Schema the innermost case around a path narrows it to (`narrowed`,
 * innermost last), or none where no case narrows it: the variant's field a
 * case's path reads, where the whole input's field may be of another variant.
 */
export const narrowedRead = (
  narrowed: ReadonlyArray<Narrowing>,
  binder: Node.Binder | undefined,
  segments: ReadonlyArray<string>,
): Option.Option<SchemaAST.AST> => Option.map(narrowedRaw(narrowed, binder, segments), readerAst)

/**
 * Each case's narrowing, by label, of a `Match` on the path `on` where `on`
 * reads the tag of the union `prefix` reads (its `on` without the last
 * segment); none where `on` is no union's tag.
 */
export const caseNarrowings = (
  binder: Node.Binder | undefined,
  on: ReadonlyArray<string>,
  prefix: Option.Option<SchemaAST.AST>,
): ReadonlyMap<string, Narrowing> => {
  const tag = on[on.length - 1]
  const found = Option.flatMap(prefix, discriminantOf)
  if (tag === undefined || Option.isNone(found) || found.value.discriminant !== tag) {
    return new Map()
  }
  const at = on.slice(0, -1)
  return new Map(
    found.value.variants.map(({ tag: label, ast }) => [
      label,
      { binder, prefix: at, member: ast } satisfies Narrowing,
    ]),
  )
}

/**
 * Whether a receiver knows the result, may also read null, or can read an
 * unconstrained extra field. Asked from the innermost place the receiver knows a value
 * of: the variant a case selects, else the first place `declaredAt` has a
 * Schema for (a step's slices have none of their own). Where no place above the
 * read has one, nothing says a value is there, so it may be missing.
 */
export const readReach = (
  narrowed: ReadonlyArray<Narrowing>,
  binder: Node.Binder | undefined,
  segments: ReadonlyArray<string>,
  declaredAt: (prefix: ReadonlyArray<string>) => Option.Option<SchemaAST.AST>,
): 'required' | 'optional' | 'open' => {
  let from = -1
  let start: SchemaAST.AST | undefined
  for (let at = 0; start === undefined && at < segments.length; at++) {
    from = at
    start = Option.getOrUndefined(declaredAt(segments.slice(0, at)))
  }
  for (const { binder: of, prefix, member } of narrowed) {
    if (of !== binder || prefix.length < from || prefix.length > segments.length) continue
    if (!isLiteralPrefix(prefix, segments)) continue
    // A matching tag proves presence, but an excess field can imitate any tag.
    if (start !== undefined && prefix.length > from) {
      const parent = resolvePlace(start, prefix.slice(from))
      if (parent.kind !== 'described' || parent.excess) return 'open'
    }
    from = prefix.length
    start = member
  }
  if (start === undefined) return segments.length > 0 ? 'optional' : 'required'
  const place = resolvePlace(start, segments.slice(from))
  if (place.kind !== 'described' || place.excess) return 'open'
  return place.mayMiss ? 'optional' : 'required'
}
