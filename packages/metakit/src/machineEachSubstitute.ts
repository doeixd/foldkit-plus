/**
 * A row machine's writes as the fields of a patch over its row
 * (`Machine.each`): each field the child writes is the child's own
 * expression read on the row, and a field written below its top is the
 * record the row holds there with those writes made, built from the row's
 * Schema as `Rec.with` builds one. So the patch is what a hand-written
 * `Transition.patch` would be, and every reader reads it.
 */
import { Option, Result, SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import * as Node from './node.js'
import { declaredKeyOfAst } from './ops/arrKeyed.js'
import { notOp, orOp } from './ops/bool.js'
import { isOp } from './ops/eq.js'
import { isNullOp } from './ops/optOps.js'
import { makeOp } from './ops/rec.js'
import * as Path from './path.js'
import { present } from './schemaAdmits.js'
import type { Transition } from './transitionShape.js'
import { taggedUnion } from './variantWrite.js'

/** The writes of a child under one place of its row, by the next segment: a value, or the writes below it. */
type Tree = Map<string, Node.Node | Tree>

/** Whether `node` holds a term no reader can see into. */
export const holdsOpaque = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: () => false,
    Path: () => false,
    Call: ({ args }) => args.some(holdsOpaque),
    If: ({ cond, then, otherwise }) => [cond, then, otherwise].some(holdsOpaque),
    Match: ({ on, cases, otherwise }) =>
      holdsOpaque(on) ||
      cases.some(([, arm]) => holdsOpaque(arm)) ||
      Option.exists(otherwise, holdsOpaque),
    Rows: rows => Node.rowsBody(rows).some(holdsOpaque),
    Opaque: () => true,
  })

const treeHoldsOpaque = (tree: Tree): boolean =>
  [...tree.values()].some(entry =>
    entry instanceof Map ? treeHoldsOpaque(entry) : holdsOpaque(entry),
  )

const unwrap = (ast: SchemaAST.AST): SchemaAST.AST => (SchemaAST.isSuspend(ast) ? ast.thunk() : ast)

/** True where any of `nodes` is; false for none. */
const anyOf = (nodes: ReadonlyArray<Node.Node>): Node.Node =>
  nodes.length === 0
    ? Node.Lit({ value: false })
    : nodes.reduce((left, right) => Node.Call({ op: orOp, args: [left, right] }))

/**
 * The fields of the patch that makes `transition`'s writes on the row
 * `binder` holds, and the conditions under which the child's own step would
 * take them: a place a write goes under holds a value, and a union a write
 * goes under holds a variant that declares the field. `onRow` reads one of
 * the child's expressions on the row; `stepped` is the field as the child's
 * own step leaves it, used only for an opaque write below the row's top,
 * whose deletion of a key no record can say. Refuses, naming `tag`, writes
 * that overlap and writes no state can take.
 */
export const substitute = <State>(
  transition: Transition<State, unknown, unknown, unknown>,
  rowAst: SchemaAST.AST,
  binder: Node.Binder,
  onRow: (node: Node.Node) => Node.Node,
  stepped: (field: string) => Node.Node,
  tag: string,
): {
  readonly fields: ReadonlyArray<readonly [string, Node.Node]>
  readonly conditions: ReadonlyArray<Node.Node>
} => {
  const refuse = (detail: string): never => {
    throw new Error(`[metakit] Machine.each: transition "${tag}" ${detail}`)
  }
  const read = (segments: ReadonlyArray<string>, ast: Option.Option<SchemaAST.AST>): Node.Node =>
    Node.Path({ segments, ast, bound: binder })

  const tree: Tree = new Map()
  for (const write of transition.writes) {
    let at = tree
    write.target.forEach((segment, index) => {
      const held = at.get(segment)
      if (index === write.target.length - 1) {
        if (held !== undefined) refuse(`writes "${Path.format(write.target)}" twice over`)
        at.set(segment, write.value.node)
        return
      }
      if (held !== undefined && !(held instanceof Map)) {
        refuse(`writes "${Path.format(write.target)}" inside a place it also writes whole`)
      }
      const next: Tree = held instanceof Map ? held : new Map()
      at.set(segment, next)
      at = next
    })
  }

  const conditions = new Map<string, Node.Node>()
  for (const write of transition.writes) {
    const { checks, tagWrite } = Result.getOrElse(write.variant, detail =>
      refuse(`writes "${Path.format(write.target)}", which ${detail}`),
    )
    for (const check of checks) {
      const tagRead = read([...check.at, check.tag], Option.none())
      conditions.set(
        JSON.stringify(['variant', check.at, check.allowed]),
        anyOf(
          check.allowed.map(allowed =>
            Node.Call({ op: isOp, args: [tagRead, Node.Lit({ value: allowed })] }),
          ),
        ),
      )
    }
    for (const written of Option.toArray(tagWrite)) {
      conditions.set(
        JSON.stringify(['tag', written.at]),
        Node.Call({
          op: isOp,
          args: [read([...written.at, written.tag], Option.none()), onRow(write.value.node)],
        }),
      )
    }
  }

  /** The record at `segments`, of Schema `ast`, with the writes of `below` made. */
  const record = (segments: ReadonlyArray<string>, ast: SchemaAST.AST, below: Tree): Node.Node => {
    const where = Path.format(segments)
    if (Option.isSome(Path.optionInner(ast))) {
      refuse(`writes inside the Option at "${where}", which a step refuses: write the whole value`)
    }
    if (absenceOf(ast).mayBeAbsent) {
      conditions.set(
        JSON.stringify(['present', segments]),
        Node.Call({
          op: notOp,
          args: [Node.Call({ op: isNullOp, args: [read(segments, Option.some(ast))] })],
        }),
      )
    }
    const members = present(unwrap(ast)).map(unwrap)
    const structs = members.filter(SchemaAST.isObjects)
    if (structs.length === 0 || structs.length !== members.length) {
      refuse(`writes below "${where}", which is not a struct`)
    }
    const declares = (member: SchemaAST.Objects): boolean =>
      [...below.keys()].every(name =>
        member.propertySignatures.some(property => property.name === name),
      )
    const build = (member: SchemaAST.Objects): Node.Node => {
      const spec: Array<readonly [string, boolean]> = []
      const values: Array<Node.Node> = []
      for (const property of member.propertySignatures) {
        if (typeof property.name !== 'string') continue
        const at = [...segments, property.name]
        const entry = below.get(property.name)
        if (entry === undefined && absenceOf(property.type).forms.omitted) {
          refuse(
            `writes below "${where}", whose optional key "${property.name}" a record built there would hold as null; make it a nullable field (Schema.NullOr)`,
          )
        }
        if (
          entry !== undefined &&
          !(entry instanceof Map) &&
          !Node.$is('Rows')(entry) &&
          Option.isSome(declaredKeyOfAst(property.type))
        ) {
          refuse(
            `sets the keyed list "${Path.format(at)}" below the row's top, which a record built there would hold as a plain list; write it with Transition.patch, insert or remove, or place its rows with Machine.each`,
          )
        }
        spec.push([property.name, Option.isSome(Path.optionInner(property.type))])
        values.push(
          entry === undefined
            ? read(at, Option.some(property.type))
            : entry instanceof Map
              ? record(at, property.type, entry)
              : onRow(entry),
        )
      }
      return Node.Call({ op: makeOp, args: [Node.Lit({ value: spec }), ...values] })
    }
    const [only] = structs
    if (structs.length === 1) return build(only!)
    const tagged = Option.getOrElse(taggedUnion(structs), () =>
      refuse(`writes below "${where}", a union no literal field tells apart`),
    )
    // A variant that does not declare a written field is refused by the conditions; any other keeps its fields.
    return tagged.members.reduceRight<Node.Node>(
      (otherwise, member, index) =>
        declares(member)
          ? Node.If({
              cond: Node.Call({
                op: isOp,
                args: [
                  read([...segments, tagged.tag], Option.none()),
                  Node.Lit({ value: tagged.tags[index]! }),
                ],
              }),
              then: build(member),
              otherwise,
            })
          : otherwise,
      read(segments, Option.some(ast)),
    )
  }

  const rowFields = new Map(
    present(unwrap(rowAst))
      .filter(SchemaAST.isObjects)
      .flatMap(member => member.propertySignatures)
      .flatMap(property =>
        typeof property.name === 'string' ? [[property.name, property.type] as const] : [],
      ),
  )
  const fields = [...tree].map(([field, entry]): readonly [string, Node.Node] => {
    if (!(entry instanceof Map)) return [field, onRow(entry)]
    if (treeHoldsOpaque(entry)) return [field, stepped(field)]
    const ast = rowFields.get(field)
    if (ast === undefined) return refuse(`writes below "${field}", which the row does not declare`)
    return [field, record([field], ast, entry)]
  })
  return { fields, conditions: [...conditions.values()] }
}
