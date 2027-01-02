/**
 * What only the SQL compiler knows, written into a bound translation before
 * metakit lowers it: where a path past the judged row is read, a comparison
 * with its value first written column first, a text comparison of a column
 * named under its collation (which the database may index: metakit would
 * lower both sides, which no index serves), and the numbers Postgres cannot
 * type for itself.
 */
import { Option, Schema } from 'effect'
import { Collation, SchemaShape } from 'foldkit-entity'
import { Bool, Eq, Node } from '@doeixd/metakit'
import { describedPath } from '@doeixd/metakit/build'
import { gtOp, gteOp, ltOp, lteOp } from '@doeixd/metakit/ord'
import { define } from '@doeixd/metakit/operation'
import { ownFieldKey } from './nodes.js'
import type { Compared } from './termRead.js'

/** The segment under `row` a path not of the judged row is read at, so it lowers as a column of its own. */
const PAST = { next: '#next', viewer: '#viewer', now: '#now', input: '#input' } as const

const pastSlice = (head: string | undefined): string | undefined =>
  head !== undefined && Object.hasOwn(PAST, head) ? PAST[head as keyof typeof PAST] : undefined

const TEXT_ORDERS = {
  'str.lt': { symbol: '<', across: 'str.gt' },
  'str.lte': { symbol: '<=', across: 'str.gte' },
  'str.gt': { symbol: '>', across: 'str.lt' },
  'str.gte': { symbol: '>=', across: 'str.lte' },
} as const

type TextOrder = keyof typeof TEXT_ORDERS

const isTextOrder = (id: string): id is TextOrder => Object.hasOwn(TEXT_ORDERS, id)

type Fold = 'binary' | 'asciiFold'

/** A comparison of a column under a collation, which the database may index: `name collate nocase < ?`. */
const collatedOps = new Map<string, Node.ForeignOp>()
export interface CollatedInfo {
  readonly symbol: Compared
  readonly collation: Extract<Collation, { readonly _tag: 'Binary' | 'AsciiFold' }>
}
export const collatedInfo = new WeakMap<Node.ForeignOp, CollatedInfo>()

const collatedOp = (id: TextOrder, fold: Fold): Node.ForeignOp => {
  const name = `foldkit-remote-drizzle.${id}.${fold}`
  const known = collatedOps.get(name)
  if (known !== undefined) return known
  const made = define({
    id: name,
    version: 1,
    args: [Schema.String, Schema.String],
    returns: Schema.Boolean,
    nulls: 'strict',
  }).descriptor
  collatedOps.set(name, made)
  collatedInfo.set(made, {
    symbol: TEXT_ORDERS[id].symbol,
    collation: fold === 'binary' ? { _tag: 'Binary' } : { _tag: 'AsciiFold' },
  })
  return made
}

const isRowColumn = (node: Node.Node): node is Node.PathNode =>
  Node.$is('Path')(node) && node.segments.length === 2 && node.segments[0] === 'row'

/** A node that is a column, or a column with its ASCII letters lowered, and which. */
const columnOf = (
  node: Node.Node,
): { readonly path: Node.PathNode; readonly fold: Fold } | undefined => {
  if (isRowColumn(node)) return { path: node, fold: 'binary' }
  if (Node.$is('Call')(node) && node.op.id === 'str.lowerAscii' && isRowColumn(node.args[0]!)) {
    return { path: node.args[0]! as Node.PathNode, fold: 'asciiFold' }
  }
  return undefined
}

/**
 * A text comparison of a column and a value (or another column) written for
 * the database to use the column's collation, so an index on it serves: the
 * metakit lowering would lower both sides instead, which no index serves.
 */
export const collated = (node: Node.Node): Node.Node => {
  if (!Node.$is('Call')(node) || Node.isForeign(node.op) || !isTextOrder(node.op.id)) return node
  const [left, right] = node.args as readonly [Node.Node, Node.Node]
  const first = columnOf(left)
  const column = first ?? columnOf(right)
  if (column === undefined) return node
  const other = first === undefined ? left : right
  const against = Node.$is('Lit')(other)
    ? other
    : (() => {
        const side = columnOf(other)
        return side?.fold === column.fold ? side.path : undefined
      })()
  if (against === undefined) return node
  const id = first === undefined ? TEXT_ORDERS[node.op.id].across : node.op.id
  return Node.Call({ op: collatedOp(id, column.fold), args: [column.path, against] })
}

/**
 * What is asked of a column itself, where the rule reads the value sent of it: whether it is one
 * value, or none. The first carries the comparison it stands for, written where the column is not asked.
 */
export type BareAsk = 'equals' | 'isNull'
const bareEquals = define({
  id: 'foldkit-remote-drizzle.bare.equals',
  version: 1,
  args: [Schema.String, Schema.String, Schema.Boolean],
  returns: Schema.Boolean,
  nulls: 'strict',
}).descriptor
const bareIsNull = define({
  id: 'foldkit-remote-drizzle.bare.isNull',
  version: 1,
  args: [Schema.NullOr(Schema.Unknown)],
  returns: Schema.Boolean,
  nulls: 'own',
}).descriptor
export const bareInfo = new WeakMap<Node.ForeignOp, BareAsk>([
  [bareEquals, 'equals'],
  [bareIsNull, 'isNull'],
])

/** The most values of a list asked one by one: a longer one is one parameter, over the text. */
const askedAlone = 20

const isElementField = (node: Node.Node): boolean =>
  Node.$is('Path')(node) && node.bound !== undefined && node.segments.length === 1

/**
 * A test of a field against text, asked of its column where that gives the answer
 * the text sent of it gives, so that an index serves; and whether it is null,
 * which only a JSON column's reading changes (`nullAsSent`). `reads` are the
 * judged row's fields read as another value than their column's. Of a related
 * row's field the column is known only where its table is, so each is asked, and
 * `render` compares the text where the column would answer otherwise.
 */
export const bared =
  (reads: (key: string) => boolean) =>
  (node: Node.Node): Node.Node => {
    if (!Node.$is('Call')(node) || Node.isForeign(node.op)) return node
    const [first, second] = node.args
    if (first === undefined) return node
    const own = Option.exists(ownFieldKey(first), reads)
    if (!own && !isElementField(first)) return node
    if (node.op.id === 'null.isNull') return Node.Call({ op: bareIsNull, args: [first] })
    if (second === undefined || !Node.$is('Lit')(second)) return node
    const equals = (value: string) => {
      const args = [first, Node.Lit({ value })]
      return Node.Call({ op: bareEquals, args: [...args, Node.Call({ op: Eq.equalsOp, args })] })
    }
    const { value } = second
    if (node.op.id === 'eq.equals') return typeof value === 'string' ? equals(value) : node
    if (!own || node.op.id !== Eq.amongOp.id || !Array.isArray(value)) return node
    const listed: ReadonlyArray<unknown> = value
    return listed.length > 0 &&
      listed.length <= askedAlone &&
      listed.every(each => typeof each === 'string')
      ? Node.Call({ op: Bool.orOp, args: listed.map(equals) })
      : node
  }

/** The segment under `row` a field compared by its own column is read at. */
export const ITSELF = '#itself'

/** A comparison of numbers with each field `itself` holds for read as its own column, and not as what a sum reads of it. */
export const comparedBare =
  (itself: (key: string) => boolean) =>
  (node: Node.Node): Node.Node => {
    if (!Node.$is('Call')(node) || Node.isForeign(node.op)) return node
    if (!comparisons.has(node.op.id) && node.op.id !== 'eq.equals' && node.op.id !== Eq.amongOp.id)
      return node
    return Node.Call({
      op: node.op,
      args: node.args.map(arg =>
        Node.$is('Path')(arg) && Option.exists(ownFieldKey(arg), itself)
          ? describedPath({ segments: ['row', ITSELF, ...arg.segments.slice(1)], ast: arg.ast })
          : arg,
      ),
    })
  }

/**
 * What Postgres cannot type for itself: a parameter takes the type of the
 * column it meets, so `rank + $1` with 0.5 is refused where `rank` is an
 * `integer` column of a number field. A number no integer column holds (a
 * fraction, or one past the safe range) is a `double precision` there: read, as
 * `next` is, at a column of its own, which holds it. An integer field beside
 * one is so what evaluation makes of it, and never a rounding.
 */
export const REAL = '#real'

/** A number no integer column holds as itself: a fraction, or one past the safe range. */
const isReal = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && !Number.isSafeInteger(value)

const NUMERIC = /^(?:num|ord|eq|null\.coalesce)\b/

const typedCall = (node: Node.Call): Node.Node =>
  node.args.some(arg => Node.$is('Lit')(arg) && isReal(arg.value))
    ? Node.Call({
        op: node.op,
        args: node.args.map(arg =>
          Node.$is('Lit')(arg) && isReal(arg.value)
            ? describedPath({
                // `=` first: metakit reads a segment of digits alone as a position in a list.
                segments: ['row', REAL, `=${arg.value}`],
                ast: Option.some(Schema.Literal(arg.value).ast),
              })
            : arg,
        ),
      })
    : node

/** Whether `node` is an integer or a null whatever row it reads: integer fields and their arithmetic. */
const isInteger = (node: Node.Node): boolean =>
  Node.$is('Path')(node)
    ? Option.exists(node.ast, ast => SchemaShape.present(ast).every(SchemaShape.holdsIntegers))
    : Node.$is('Lit')(node)
      ? Number.isSafeInteger(node.value)
      : Node.$is('Call')(node) &&
        /^num\.(?:add|sub|mul|neg)$/.test(node.op.id) &&
        node.args.every(isInteger)

export const typed = (node: Node.Node): Node.Node => {
  if (!Node.$is('Call')(node) || Node.isForeign(node.op)) return node
  if (node.op.id !== Eq.amongOp.id) return NUMERIC.test(node.op.id) ? typedCall(node) : node
  // No integer is such a number, so a list asked of one holds without them: unknown for a null
  // still, and where nothing else is listed (`n < n`) held by none.
  const [needle, list] = node.args as readonly [Node.Node, Node.Node]
  if (!Node.$is('Lit')(list) || !Array.isArray(list.value) || !isInteger(needle)) return node
  const listed: ReadonlyArray<unknown> = list.value
  const rest = listed.filter(value => !isReal(value))
  if (rest.length === listed.length) return node
  return rest.length === 0
    ? Node.Call({ op: ltOp, args: [needle, needle] })
    : Node.Call({ op: node.op, args: [needle, Node.Lit({ value: rest })] })
}

const comparisons: ReadonlyMap<string, Node.Op> = new Map<string, Node.Op>([
  ['ord.lt', ltOp],
  ['ord.lte', lteOp],
  ['ord.gt', gtOp],
  ['ord.gte', gteOp],
])

const ACROSS: Readonly<Record<string, string>> = {
  'ord.lt': 'ord.gt',
  'ord.lte': 'ord.gte',
  'ord.gt': 'ord.lt',
  'ord.gte': 'ord.lte',
}

/** A comparison with its value on the left, written column first as a binding writes one: `3 > rank` is `rank < 3`. */
export const columnFirst = (node: Node.Node): Node.Node => {
  if (!Node.$is('Call')(node) || Node.isForeign(node.op) || node.args.length !== 2) return node
  const [left, right] = node.args as readonly [Node.Node, Node.Node]
  if (!Node.$is('Lit')(left) || Node.$is('Lit')(right)) return node
  if (node.op.id === 'eq.equals') return Node.Call({ op: node.op, args: [right, left] })
  const across = Object.hasOwn(ACROSS, node.op.id) ? ACROSS[node.op.id] : undefined
  const flipped = across === undefined ? undefined : comparisons.get(across)
  return flipped === undefined ? node : Node.Call({ op: flipped, args: [right, left] })
}

/** The paths a request reads past the judged row, as the renderer reads them. */
export const pastRow = (node: Node.Node): Node.Node =>
  Node.mapPaths(node, path => {
    const slice = pastSlice(path.segments[0])
    return slice === undefined
      ? path
      : describedPath({ segments: ['row', slice, ...path.segments.slice(1)], ast: path.ast })
  })
