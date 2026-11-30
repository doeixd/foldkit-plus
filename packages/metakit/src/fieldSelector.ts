/**
 * The field a key selector picks: `each => each.sku` is called once with an
 * accessor over the element, and what it returns must be exactly one field of
 * that accessor (or, for a composite key, a non-empty tuple of them). The
 * name is read off the path's one segment; the selector's type holds it too
 * (`Path.Field`).
 */
import { Option, type SchemaAST } from 'effect'
import * as Node from './node.js'
import * as Path from './path.js'

const selected = (
  element: Option.Option<SchemaAST.AST>,
  select: (each: never) => unknown,
  name: string,
  composite: boolean,
  declaredOnly = false,
): string | ReadonlyArray<string> => {
  const binder = Node.binder()
  let open = true
  try {
    const result = (select as (each: unknown) => unknown)(
      Path.accessor([], element, { binder, open: () => open, name }),
    )
    const tuple = composite && Array.isArray(result)
    const parts: ReadonlyArray<unknown> = tuple ? result : [result]
    const names = parts.map(part =>
      Path.isPath(part) && part.segments.length === 1 && part.node.bound === binder
        ? part.segments[0]
        : undefined,
    )
    if (parts.length === 0 || names.some(field => field === undefined)) {
      throw new Error(
        `[metakit] ${name}: a key selector returns one field of the element it is handed${composite ? ', or a non-empty tuple of them' : ''}, as each => each.id`,
      )
    }
    const declared = Path.declaredFields(element)
    if (declaredOnly && Option.isSome(declared)) {
      const missing = (names as ReadonlyArray<string>).find(field => !declared.value.has(field))
      if (missing !== undefined) {
        throw new Error(`[metakit] ${name}: the element has no field "${missing}"`)
      }
    }
    if (new Set(names).size !== names.length) {
      throw new Error(
        `[metakit] ${name}: a composite key names the field "${names.find(
          (field, index) => names.indexOf(field) !== index,
        )}" twice`,
      )
    }
    return tuple ? (names as ReadonlyArray<string>) : names[0]!
  } finally {
    open = false
  }
}

/** The name of the one field `select` picks of an element whose Schema is `element`. */
export const fieldOf = (
  element: Option.Option<SchemaAST.AST>,
  select: (each: never) => unknown,
  name: string,
): string => selected(element, select, name, false) as string

/** The name of the field `select` picks of an element, or the names of the non-empty tuple of fields. */
export const fieldsOf = (
  element: Option.Option<SchemaAST.AST>,
  select: (each: never) => unknown,
  name: string,
): string | ReadonlyArray<string> => selected(element, select, name, true)

/** `fieldOf`, refusing a field the element's Schema does not declare, where that Schema is known: a write keyed by it would match nothing. */
export const declaredFieldOf = (
  element: Option.Option<SchemaAST.AST>,
  select: (each: never) => unknown,
  name: string,
): string => selected(element, select, name, false, true) as string
