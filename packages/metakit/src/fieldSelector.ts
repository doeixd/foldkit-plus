/**
 * The field a key selector picks: `each => each.sku` is called once with an
 * accessor over the element, and what it returns must be exactly one field of
 * that accessor (or, for a composite key, a non-empty tuple of them). The
 * name is read off the path's one segment; the selector's type holds it too
 * (`Path.Field`).
 */
import { nodeOf } from './term.js'
import { Option, type SchemaAST } from 'effect'
import { isPathMember, pathMemberName } from './made.js'
import * as Node from './node.js'
import * as Path from './path.js'

const selected = <A>(
  element: Option.Option<SchemaAST.AST>,
  select: (each: never) => unknown,
  name: string,
  read: (value: unknown, binder: Node.Binder) => A,
): A => {
  const binder = Node.binder()
  let open = true
  try {
    const result = (select as (each: unknown) => unknown)(
      Path.accessor([], element, { binder, open: () => open, name }),
    )
    return read(result, binder)
  } finally {
    open = false
  }
}

const invalid = (name: string, extra = '') =>
  new Error(
    `[metakit] ${name}: a key selector returns one field of the element it is handed${extra}, as each => each.id`,
  )

const field = (part: unknown, binder: Node.Binder, name: string, extra?: string): string => {
  if (Path.isPath(part) && Path.segmentsOf(part).length === 1 && nodeOf(part).bound === binder)
    return Path.segmentsOf(part)[0]!
  if (isPathMember(part)) {
    const own = pathMemberName(part)
    throw new Error(
      `[metakit] ${name}: the key selector returned a path's own ${own}; read a field of that name with Path.at(each, '${own}')`,
    )
  }
  throw invalid(name, extra)
}

/** The name of the one field `select` picks of an element whose Schema is `element`. */
export const fieldOf = (
  element: Option.Option<SchemaAST.AST>,
  select: (each: never) => unknown,
  name: string,
): string => selected(element, select, name, (value, binder) => field(value, binder, name))

/** The name of the field `select` picks of an element, or the names of the non-empty tuple of fields. */
export const fieldsOf = (
  element: Option.Option<SchemaAST.AST>,
  select: (each: never) => unknown,
  name: string,
): string | ReadonlyArray<string> =>
  selected(element, select, name, (value, binder) => {
    const extra = ', or a non-empty tuple of them'
    if (!Array.isArray(value)) return field(value, binder, name, extra)
    if (value.length === 0) throw invalid(name, extra)
    const names = new Set<string>()
    for (const part of value) {
      const key = field(part, binder, name, extra)
      if (names.has(key)) {
        throw new Error(`[metakit] ${name}: a composite key names the field "${key}" twice`)
      }
      names.add(key)
    }
    return Array.from(names)
  })

/** `fieldOf`, refusing a field the element's Schema does not declare, where that Schema is known: a write keyed by it would match nothing. */
export const declaredFieldOf = (
  element: Option.Option<SchemaAST.AST>,
  select: (each: never) => unknown,
  name: string,
): string => {
  const key = fieldOf(element, select, name)
  const declared = Path.declaredFields(element)
  if (Option.isSome(declared) && !declared.value.has(key)) {
    throw new Error(`[metakit] ${name}: the element has no field "${key}"`)
  }
  return key
}
