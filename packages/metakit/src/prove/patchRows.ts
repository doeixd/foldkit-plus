/**
 * A patch of a list (`Transition.patch`, `patchWhere`) read row by row: the goal
 * that every row it rewrites still meets its row's Schema, what the solver is
 * told of the rows before the step, and the lists it may hold as one row.
 */
import { Option, Schema, SchemaAST } from 'effect'
import { project, rerooted, type Write } from '../abstract/readers.js'
import * as Expr from '../expr.js'
import * as Node from '../node.js'
import { andOp, notOp, orOp } from '../ops/bool.js'
import { everyFold } from '../ops/folds.js'
import { coalesceOp } from '../ops/optOps.js'
import * as Path from '../path.js'
import { readsList, readsTargetOf } from '../transitionPatch.js'
import type { LowerUnsupportedError } from '../passes/error.js'
import { readName } from './lower.js'
import { bind } from './lowerLists.js'
import { shapeOf, type PathInfo, type Shape } from './shape.js'

type Rows = Extract<Node.Node, { readonly _tag: 'Rows' }>

const call = (op: Node.Op, ...args: ReadonlyArray<Node.Node>): Node.Node => Node.Call({ op, args })
const lit = (value: unknown): Node.Node => Node.Lit({ value })
const all = (nodes: ReadonlyArray<Node.Node>): Node.Node =>
  nodes.reduce((every, node) => call(andOp, every, node))

/** The root a patched row is read under while its goals are built; no environment holds it. */
const ROW = '<row>'

/** `node` with each read of `binder`'s element made a read under `ROW`, which a shape of the row names. */
const asRow = (node: Node.Node, binder: Node.Binder): Node.Node =>
  bind(node, binder, path =>
    Node.Path({
      segments: [ROW, ...path.segments],
      ast: path.ast,
      // `ROW` carries no Schema; the element's positions keep their forms.
      ...(path.forms === undefined ? {} : { forms: Node.formsInserted(path, 0, 1) }),
    }),
  )

/** `node` with each read under `ROW` made a read of `binder`'s element again. */
const fromRow = (node: Node.Node, binder: Node.Binder): Node.Node =>
  Node.mapPaths(node, path =>
    path.segments[0] === ROW
      ? Node.Path({
          segments: path.segments.slice(1),
          ast: path.ast,
          bound: binder,
          ...(path.forms === undefined ? {} : { forms: path.forms.slice(1) }),
        })
      : path,
  )

/** A field a patch sets, as the goal of its value is asked (`FieldFits`). */
interface PatchedField {
  /** The field in a shape of the row read under `ROW`. */
  readonly info: PathInfo
  /** The field's Schema as the row declares it. */
  readonly declared: SchemaAST.AST
  /** The value written, its reads of the row made reads under `ROW`. */
  readonly value: Node.Node
  /** The checks at or under the field that no rule of the row reads. */
  readonly unread: ReadonlyArray<Expr.UnreadCheck>
  /** The state's shape with the row's beside it. */
  readonly shape: Shape
}

/** What a field a patch sets asks of the value written to it, as goals; throws the lowering's refusal where no goal can say it. */
export type FieldFits = (field: PatchedField) => ReadonlyArray<Node.Node>

/**
 * What a patch of a list whose own checks are length bounds asks, as one goal:
 * every row it rewrites still meets its row's Schema. A row's goal reads only
 * that row, the input and the state outside the list, so it is asked of each
 * row the list holds, as an `every` over the list before the write: where the
 * patch takes the row, each field it sets fits that field (`fieldFits`), and
 * each rule of the row's Schema holds of the row with those fields replaced. A
 * row the patch leaves is the row the Schema took. A key the patch rewrites
 * onto another row's is no goal: the step refuses it (`duplicate-key`). A
 * check on the row no rule reads, a row that is no struct, or a field no goal
 * can say leaves the proof undecided.
 */
export const patchFits = (
  ast: SchemaAST.AST,
  list: SchemaAST.Arrays,
  rows: Rows,
  shape: Shape,
  fieldFits: FieldFits,
  undecided: () => LowerUnsupportedError,
): ReadonlyArray<Node.Node> => {
  const over = rows.over
  const base = Node.RowsOver.$is('List')(over) ? over.list : undefined
  const row = list.rest[0]
  if (
    rows.fold.id !== 'patch' ||
    base === undefined ||
    !Node.$is('Path')(base) ||
    shape.paths.get(readName(base))?.ast !== ast ||
    list.elements.length > 0 ||
    list.rest.length !== 1 ||
    row === undefined ||
    !SchemaAST.isObjects(row)
  ) {
    throw undecided()
  }
  const rowSchema = Schema.make<Schema.Top>(row)
  const { rules, unread } = Expr.rulesOfExact(rowSchema)
  if (unread.some(check => check.at.length === 0)) throw undecided()
  const rowShape = shapeOf([[[ROW], rowSchema]])
  const both: Shape = { ...shape, paths: new Map([...shape.paths, ...rowShape.paths]) }
  const written = new Map(rows.set.map(([field, value]) => [field, asRow(value, rows.binder)]))
  const fields = [...written].flatMap(([field, value]) => {
    const info = rowShape.paths.get(Path.format([ROW, field]))
    const declared = row.propertySignatures.find(property => property.name === field)
    if (info === undefined || declared === undefined) throw undecided()
    return fieldFits({
      info,
      declared: declared.type,
      value,
      unread: unread.filter(check => check.at[0] === field),
      shape: both,
    })
  })
  // The row as the patch leaves it: a field it sets reads the written value. A rule that reads
  // the row whole, or through an opaque term, would read the row as it was.
  if (rules.some(rule => opaqueIn(rule.expr.node))) throw undecided()
  const patched = (node: Node.Node): Node.Node =>
    Node.mapPaths(node, path => {
      const [root, field, ...rest] = path.segments
      if (root === ROW && field === undefined) throw undecided()
      const value = root === ROW && field !== undefined ? written.get(field) : undefined
      if (value === undefined) return path
      return rest.length === 0
        ? value
        : project(value, rest, () => {
            throw undecided()
          })
    })
  const goals = [...fields, ...rules.map(rule => patched(Node.prefix(rule.expr.node, [ROW])))]
  if (goals.length === 0) return []
  const where = asRow(
    Option.getOrElse(rows.where, () => lit(true)),
    rows.binder,
  )
  const taken = call(coalesceOp, where, lit(false))
  const test = call(orOp, call(notOp, taken), all(goals))
  return [
    Node.Rows({
      fold: everyFold,
      over: Node.RowsOver.List({ list: base }),
      where: Option.some(fromRow(test, rows.binder)),
      value: Option.none(),
      set: [],
      binder: rows.binder,
    }),
  ]
}

/**
 * That each row a patched list holds before the step meets its row's rules, as
 * the state Schema says, as givens: the patch's goal reads a field it leaves
 * off the row as it was. None for a list the solver holds no rows of.
 */
export const rowsMeetTheirRules = (
  writes: ReadonlyArray<Write>,
  shape: Shape,
): ReadonlyArray<Node.Node> =>
  writes.flatMap(({ value }) => {
    if (!Node.$is('Rows')(value) || value.fold.id !== 'patch') return []
    const over = value.over
    if (!Node.RowsOver.$is('List')(over) || !Node.$is('Path')(over.list)) return []
    const list = shape.paths.get(Path.format(over.list.segments))
    const row = list === undefined || !SchemaAST.isArrays(list.ast) ? undefined : list.ast.rest[0]
    if (list?.positions === undefined || row === undefined) return []
    const rules = Expr.refinementsOf(Schema.make<Schema.Top>(row))
    if (rules.length === 0) return []
    const binder = Node.binder()
    const each = (rule: Node.Node) =>
      Node.mapPaths(rule, path =>
        Node.Path({
          segments: path.segments,
          ast: path.ast,
          bound: binder,
          ...(path.forms === undefined ? {} : { forms: path.forms }),
        }),
      )
    return [
      Node.Rows({
        fold: everyFold,
        over: Node.RowsOver.List({ list: over.list }),
        where: Option.some(all(rules.map(rule => each(rule.node)))),
        value: Option.none(),
        set: [],
        binder,
      }),
    ]
  })

/** `node` with its reads of the state after the step (`next`) made reads of the state, for a search of what it reads. */
export const nextAsState = (node: Node.Node): Node.Node =>
  Node.mapPaths(node, path => (path.segments[0] === 'next' ? rerooted(path, 'state') : path))

/** Whether `path` or `opaque` holds of a read or an opaque term in `node`, a fold's source and body included. */
const anyLeaf = (
  node: Node.Node,
  path: (read: Node.PathNode) => boolean,
  opaque: (term: Extract<Node.Node, { readonly _tag: 'Opaque' }>) => boolean,
): boolean => {
  const seen = new Set<Node.Node>()
  const visit = (current: Node.Node): boolean => {
    if (seen.has(current)) return false
    seen.add(current)
    return Node.$match(current, {
      Lit: () => false,
      Path: path,
      Call: ({ args }) => args.some(visit),
      If: ({ cond, then, otherwise }) => [cond, then, otherwise].some(visit),
      Match: ({ on, cases, otherwise }) =>
        [on, ...cases.map(([, arm]) => arm), ...Option.toArray(otherwise)].some(visit),
      Opaque: opaque,
      Rows: rows => [Node.rowsSource(rows.over), ...Node.rowsBody(rows)].some(visit),
    })
  }
  return visit(node)
}

const opaqueIn = (node: Node.Node): boolean =>
  anyLeaf(
    node,
    () => false,
    () => true,
  )

/**
 * Whether `node` reads `segments`, a path under it, or a whole it lies in. A
 * read of a fold's element is the fold's source's; an opaque term that names
 * no reads reads everything.
 */
const readsAt = (node: Node.Node, segments: ReadonlyArray<string>): boolean =>
  anyLeaf(
    node,
    read => read.bound === undefined && Path.meets(read.segments, segments),
    ({ reads }) =>
      Option.match(reads, {
        onNone: () => true,
        onSome: each => each.some(read => Path.meets(read, segments)),
      }),
  )

/**
 * The lists a patch rewrites that the solver may hold as one row
 * (`Shape.perRow`): those with no length bound where nothing else the proof
 * asks (`others`, another write, the patch's own test and fields) reads the
 * list. A patch's goal reads one row at a time (`patchFits`): the row, the
 * input and the state outside the list. Where it holds of every row a list of
 * one row can hold, it holds of every row of every list, and a list of one row
 * that breaks it is a counterexample. Any other read of the list (its count, a
 * guard over its rows) would take the one row for the whole list, so the list
 * keeps its unbounded reading.
 */
export const rowByRow = (
  plain: Shape,
  writes: ReadonlyArray<Write>,
  others: ReadonlyArray<Node.Node>,
): ReadonlySet<string> => {
  const held = new Set<string>()
  for (const { target, value } of writes) {
    const segments = ['state', ...target]
    const name = Path.format(segments)
    if (
      !Node.$is('Rows')(value) ||
      value.fold.id !== 'patch' ||
      !readsList(value, readsTargetOf(target)) ||
      plain.paths.get(name)?.positions !== undefined
    ) {
      continue
    }
    const elsewhere = writes.filter(write => write.value !== value)
    const read =
      elsewhere.some(write => Path.meets(['state', ...write.target], segments)) ||
      [...others, ...elsewhere.map(write => write.value), ...Node.rowsBody(value)].some(node =>
        readsAt(node, segments),
      )
    if (!read) held.add(name)
  }
  return held
}
