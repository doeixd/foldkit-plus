/**
 * The Schema of what a resumed page holds: the state Schema cut to the kept
 * paths. A cut is sound only where the node cut checks nothing of its own
 * (a struct with no filter and no index signature), since every field it
 * keeps is then checked by its own Schema and every field it drops is one
 * the page neither holds nor writes. So the paths are first widened to the
 * nearest node that checks across its parts (`checkUnits`), and only plain
 * structs are cut (`projectSchema`).
 */
import { Option, Schema, SchemaAST } from 'effect'
import { minimizePaths } from './match.js'
import type { Paths, Segments } from './slice.js'

/** `ast`'s type side, past suspensions. */
const unwrap = (ast: SchemaAST.AST): SchemaAST.AST => {
  let current = SchemaAST.toType(ast)
  while (SchemaAST.isSuspend(current)) current = SchemaAST.toType(current.thunk())
  return current
}

/** The struct a projection may cut at `ast`: one with no filter and no index signature. */
const cuttable = (ast: SchemaAST.AST): Option.Option<SchemaAST.Objects> => {
  const node = unwrap(ast)
  return SchemaAST.isObjects(node) &&
    node.indexSignatures.length === 0 &&
    (node.checks ?? []).length === 0
    ? Option.some(node)
    : Option.none()
}

/**
 * `paths` widened so none cuts a node whose check reads across its parts: a
 * path stops at the first node on its way that is not a plain struct (a
 * filtered struct, a union, a record, a list, a declaration). Each stop is a
 * unit the page holds whole. A key a struct does not declare (a relation's
 * slot) is left as it is: Effect's check of the struct does not read it.
 */
export const checkUnits =
  (schema: Schema.Top) =>
  (paths: Paths): Paths =>
    minimizePaths(
      paths.map(path => {
        let ast = schema.ast
        for (const [depth, name] of path.entries()) {
          const struct = cuttable(ast)
          if (Option.isNone(struct)) return path.slice(0, depth)
          const field = struct.value.propertySignatures.find(each => each.name === name)
          // A key the struct does not declare (a relation's slot) is no part its Schema checks.
          if (field === undefined) return path
          ast = field.type
        }
        return path
      }),
    )

/**
 * `schema` cut to `paths`, which `checkUnits` has widened: each struct on the
 * way keeps the fields a path names, each as optional or required as
 * declared, and a field a path ends at keeps its whole Schema.
 */
export const projectSchema = (schema: Schema.Top, paths: Paths): Schema.Top =>
  Schema.make(projectAst(schema.ast, paths))

const projectAst = (ast: SchemaAST.AST, paths: Paths): SchemaAST.AST => {
  if (paths.some(path => path.length === 0)) return ast
  const struct = Option.getOrThrowWith(
    cuttable(ast),
    () => new Error('projectSchema: a path cuts a node that checks across its parts'),
  )
  const children = new Map<string, Array<Segments>>()
  for (const [name, ...rest] of paths) {
    const under = children.get(name!) ?? []
    under.push(rest)
    children.set(name!, under)
  }
  const fields = struct.propertySignatures.flatMap(property => {
    const under = typeof property.name === 'string' ? children.get(property.name) : undefined
    if (under === undefined) return []
    const projected = projectAst(property.type, under)
    if (projected === property.type) return [[property.name, Schema.make(projected)] as const]
    // A cut struct is built anew, so it takes the field's optionality from the field it replaces.
    const cut = Schema.make(projected)
    return [
      [property.name, SchemaAST.isOptional(property.type) ? Schema.optionalKey(cut) : cut] as const,
    ]
  })
  return Schema.Struct(Object.fromEntries(fields)).ast
}
