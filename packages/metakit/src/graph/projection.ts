/**
 * The Schema of what a resumed page holds: the state Schema cut to the kept
 * paths. A node's check can change its answer only where something under it
 * is written, so:
 * - a written path is widened to the nearest node over it whose check reads
 *   across its parts (`checkUnits`): every node a write passes through is a
 *   struct with no filter and no index signature, or a tagged union of them
 *   whose tag (kept with the path) chooses the member, so each field the page
 *   drops there is unwritten, unchanged and valid as it was;
 * - any other node the kept paths cut (`projectSchema`) is over no write, so
 *   its own check (a filter, an index signature) is dropped: it read only
 *   values no step on the page changes.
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

/** A struct with no filter and no index signature. */
const plainStruct = (ast: SchemaAST.AST): Option.Option<SchemaAST.Objects> => {
  const node = unwrap(ast)
  return SchemaAST.isObjects(node) &&
    node.indexSignatures.length === 0 &&
    (node.checks ?? []).length === 0
    ? Option.some(node)
    : Option.none()
}

const literalAt = (struct: SchemaAST.Objects, name: string): boolean => {
  const property = struct.propertySignatures.find(each => each.name === name)
  return property !== undefined && SchemaAST.isLiteral(unwrap(property.type))
}

/** A node a write may pass through: the structs it holds, and the tag that chooses among them where it is a union. */
const passable = (
  ast: SchemaAST.AST,
): Option.Option<{
  readonly structs: ReadonlyArray<SchemaAST.Objects>
  readonly tag: Option.Option<string>
}> => {
  const struct = plainStruct(ast)
  if (Option.isSome(struct)) return Option.some({ structs: [struct.value], tag: Option.none() })
  const node = unwrap(ast)
  if (!SchemaAST.isUnion(node) || (node.checks ?? []).length > 0) return Option.none()
  return Option.flatMap(Option.all(node.types.map(plainStruct)), structs => {
    const tag = structs[0]?.propertySignatures.find(
      ({ name }) => typeof name === 'string' && structs.every(each => literalAt(each, name)),
    )?.name
    return typeof tag === 'string' ? Option.some({ structs, tag: Option.some(tag) }) : Option.none()
  })
}

/**
 * Written `paths` widened so none passes through a node whose check reads
 * across its parts: a path stops at the first node on its way that is neither
 * a plain struct nor a tagged union of them (a filtered struct, another
 * union, a record, a list, a declaration), which the page then holds whole.
 * A path through a tagged union also keeps its tag. A key no struct there
 * declares (a relation's slot) is left as it is: no check reads it.
 */
export const checkUnits =
  (schema: Schema.Top) =>
  (paths: Paths): Paths =>
    minimizePaths(
      paths.flatMap(path => {
        const tags: Array<Segments> = []
        let asts: ReadonlyArray<SchemaAST.AST> = [schema.ast]
        for (const [depth, name] of path.entries()) {
          const nodes = Option.all(asts.map(passable))
          if (Option.isNone(nodes)) return [...tags, path.slice(0, depth)]
          for (const node of nodes.value)
            for (const tag of Option.toArray(node.tag)) tags.push([...path.slice(0, depth), tag])
          const fields = nodes.value.flatMap(node =>
            node.structs.flatMap(struct =>
              struct.propertySignatures.filter(each => each.name === name).map(each => each.type),
            ),
          )
          if (fields.length === 0) return [...tags, path]
          asts = fields
        }
        return [...tags, path]
      }),
    )

/**
 * `schema` cut to `paths`, whose written ones `checkUnits` has widened: a
 * struct keeps the fields a path names, each as optional or required as
 * declared, and drops its own check; a union keeps each member so cut; a
 * field a path ends at, and a node no path can cut (a list, a declaration),
 * keeps its whole Schema.
 */
export const projectSchema = (schema: Schema.Top, paths: Paths): Schema.Top =>
  Schema.make(projectAst(schema.ast, paths))

const projectAst = (ast: SchemaAST.AST, paths: Paths): SchemaAST.AST => {
  if (paths.some(path => path.length === 0)) return ast
  const node = unwrap(ast)
  if (SchemaAST.isObjects(node)) return projectStruct(node, paths)
  if (SchemaAST.isUnion(node)) {
    // Over a write the tag, kept, chooses one member; over none any member the value held still passes.
    return Schema.Union(node.types.map(member => Schema.make(projectAst(member, paths)))).ast
  }
  return ast
}

const projectStruct = (struct: SchemaAST.Objects, paths: Paths): SchemaAST.AST => {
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
    // A cut node is built anew, so it takes the field's optionality from the field it replaces.
    const cut = Schema.make(projected)
    return [
      [property.name, SchemaAST.isOptional(property.type) ? Schema.optionalKey(cut) : cut] as const,
    ]
  })
  return Schema.Struct(Object.fromEntries(fields)).ast
}
