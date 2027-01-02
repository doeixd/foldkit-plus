/**
 * A sum over a keyed list kept by a step that patches only rows it names by
 * key: the transfer between two accounts of a keyed list. The step's patch
 * reaches the rows whose key is one of its keys; where each key is shown held
 * and the keys apart, those rows are as many symbolic rows, and the sum is
 * kept where their parts of it have one linear form before and after. No
 * quantifier over the rows is asked: the rows the patch does not name keep
 * their parts of the sum.
 */
import type { Expr } from './path.js'
import { nodeOf } from './term.js'
import { Option, type SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import { linearForm, sameForm, type LinearForm } from './changeLinear.js'
import { exact, integral } from './passes/shapeExact.js'
import { declaredKeyOfList } from './footprintWalk.js'
import * as Node from './node.js'
import { readForms } from './pathReadOf.js'
import { addOp } from './ops/arith.js'
import { isOp } from './ops/eq.js'
import type { FactSource, Receipt } from './ops/factSource.js'
import * as Verdict from './verdict.js'

/** One write of a transition, as the rules read it. */
export interface Written {
  readonly target: ReadonlyArray<string>
  readonly value: Expr<never, unknown>
}

const text = (segments: ReadonlyArray<string>): string => JSON.stringify(segments)

const isCall = (node: Node.Node, id: string): node is Node.Call =>
  Node.$is('Call')(node) && !Node.isForeign(node.op) && node.op.id === id

/** A read of the element `binder` holds, at `field`. */
const readsField = (node: Node.Node, binder: Node.Binder, field: string): boolean =>
  Node.$is('Path')(node) &&
  node.bound === binder &&
  node.segments.length === 1 &&
  node.segments[0] === field

/** The term `test` compares the row's key with, where `test` is `key == term` either way round. */
const keyCompared = (
  test: Node.Node,
  binder: Node.Binder,
  keyField: string,
): Option.Option<Node.Node> => {
  if (!isCall(test, 'eq.is') || test.args.length !== 2) return Option.none()
  const [left, right] = test.args as [Node.Node, Node.Node]
  const other = readsField(left, binder, keyField)
    ? right
    : readsField(right, binder, keyField)
      ? left
      : undefined
  return other !== undefined && Option.isNone(Node.unbound(other))
    ? Option.some(other)
    : Option.none()
}

/** The keys a patch's test names, where it is `key == k₁ || key == k₂ || …`. */
const keysOf = (
  test: Node.Node,
  binder: Node.Binder,
  keyField: string,
): Option.Option<ReadonlyArray<Node.Node>> => {
  if (isCall(test, 'bool.or'))
    return Option.map(Option.all(test.args.map(arg => keysOf(arg, binder, keyField))), parts =>
      parts.flat(),
    )
  return Option.map(keyCompared(test, binder, keyField), key => [key])
}

/** Whether `conjunct` is `Arr.any(list, row => row.key == key)` over the list the patch writes. */
const holds = (
  conjunct: Node.Node,
  list: ReadonlyArray<string>,
  keyField: string,
  key: Node.Node,
): boolean => {
  if (
    !Node.$is('Rows')(conjunct) ||
    conjunct.fold.id !== 'any' ||
    !Node.RowsOver.$is('List')(conjunct.over) ||
    Option.isSome(conjunct.value)
  )
    return false
  const over = conjunct.over.list
  return (
    Node.$is('Path')(over) &&
    over.bound === undefined &&
    text(over.segments) === text(list) &&
    Option.exists(conjunct.where, test =>
      Option.exists(
        keyCompared(test, conjunct.binder, keyField),
        compared => Node.termKey(compared) === Node.termKey(key),
      ),
    )
  )
}

const isNot = (node: Node.Node, a: Node.Node, b: Node.Node): boolean => {
  if (!isCall(node, 'bool.not') || node.args.length !== 1) return false
  const inner = node.args[0]!
  if (!isCall(inner, 'eq.is') || inner.args.length !== 2) return false
  const [x, y] = inner.args.map(Node.termKey)
  return (
    (x === Node.termKey(a) && y === Node.termKey(b)) ||
    (x === Node.termKey(b) && y === Node.termKey(a))
  )
}

/** Every number `ast` admits is an integer, and it admits no null or absence. */
const wholeNumber = (ast: Option.Option<SchemaAST.AST>): boolean =>
  Option.exists(
    ast,
    read =>
      integral(
        Node.Path({ segments: [], ast: Option.some(read), ...readForms([], Option.some(read)) }),
      ) && !absenceOf(read).declaresAbsence,
  )

/** What the rule needs to know of the step beyond its writes. */
interface Shown {
  /** The conjuncts of the step's guard, each true on every admitted step. */
  readonly conjuncts: ReadonlyArray<Node.Node>
  /** The facts, told the guard holds. */
  readonly facts: ReadonlyArray<FactSource<never>>
  /** A receipt where every part is shown within the safe range, else none. */
  readonly ranged: (parts: ReadonlyArray<Node.Node>) => Option.Option<Receipt>
  /** What the rule assumes of the state: its Schema, which holds each row's field to an integer and each key to one row. */
  readonly schemas: Receipt
}

interface KeptByKeys {
  readonly list: ReadonlyArray<string>
  readonly keys: ReadonlyArray<Node.Node>
  readonly before: LinearForm
  readonly after: LinearForm
  readonly receipt: Receipt
}

const MAX_KEYS = 8

/**
 * The evidence that the sum `node` (over the state's root) is kept by
 * `write`, a patch of its list that reaches only the rows its keys name.
 */
export const keptByKeys = (
  node: Node.Node,
  write: Written,
  shown: Shown,
): Option.Option<KeptByKeys> => {
  if (
    !Node.$is('Rows')(node) ||
    node.fold.id !== 'sum' ||
    !Node.RowsOver.$is('List')(node.over) ||
    Option.isSome(node.where)
  )
    return Option.none()
  const list = node.over.list
  const value = Option.getOrUndefined(node.value)
  if (
    !Node.$is('Path')(list) ||
    list.bound !== undefined ||
    value === undefined ||
    !Node.$is('Path')(value) ||
    value.bound !== node.binder ||
    value.segments.length !== 1 ||
    !wholeNumber(value.ast)
  )
    return Option.none()
  const field = value.segments[0]!
  const declared = declaredKeyOfList(list)
  if (declared === undefined || declared.structured !== undefined || declared.field === field)
    return Option.none()
  const keyField = declared.field
  const patch = nodeOf(write.value)
  const segments = ['state', ...list.segments]
  if (
    text(write.target) !== text(list.segments) ||
    !Node.$is('Rows')(patch) ||
    patch.fold.id !== 'patch' ||
    !Node.RowsOver.$is('List')(patch.over) ||
    !Node.$is('Path')(patch.over.list) ||
    patch.over.list.bound !== undefined ||
    text(patch.over.list.segments) !== text(segments) ||
    Option.isNone(patch.where) ||
    patch.set.some(([written]) => written === keyField)
  )
    return Option.none()
  const binder = patch.binder
  const rowForms: ReadonlyArray<Node.HeldRead> = [...Node.formsAlong(patch.over.list), 'storage']
  const named = Option.getOrUndefined(keysOf(patch.where.value, binder, keyField))
  if (named === undefined) return Option.none()
  const keys = named.filter(
    (key, at) => named.findIndex(other => Node.termKey(other) === Node.termKey(key)) === at,
  )
  if (keys.length > MAX_KEYS) return Option.none()

  // Each key held: the guard asks that a row holds it, by the test the patch finds it with.
  if (!keys.every(key => shown.conjuncts.some(c => holds(c, segments, keyField, key))))
    return Option.none()
  // The keys apart: the guard says so, or the facts show them unequal.
  const apart: Array<Receipt> = []
  for (const [at, key] of keys.entries())
    for (const other of keys.slice(at + 1)) {
      if (shown.conjuncts.some(c => isNot(c, key, other))) continue
      const source = shown.facts.find(s =>
        Verdict.isFalse(s.decide(Node.Call({ op: isOp, args: [key, other] }))),
      )
      if (source === undefined) return Option.none()
      apart.push({ assumptions: source.assumptions, applied: [], leftAlone: [] })
    }

  const index = new Map(keys.map((key, at) => [Node.termKey(key), at] as const))
  // The row whose key is `keys[at]`: its key read is the key, each other field a read of its own.
  const atRow = (part: Node.Node, at: number, row: Node.Binder): Node.Node | undefined => {
    const visit = (current: Node.Node): Node.Node | undefined =>
      Node.$match(current, {
        Lit: () => current,
        Path: path => {
          if (path.bound === undefined) return current
          if (path.bound !== row || path.segments.length !== 1) return undefined
          const [read] = path.segments as [string]
          if (read === keyField) return keys[at]
          return Option.isSome(path.ast)
            ? Node.Path({
                segments: [...segments, `#${at}`, read],
                ast: path.ast,
                // The list is read as the patch reads it, and the row and its field as this read does.
                ...Node.placedRead(rowForms, path),
              })
            : undefined
        },
        Call: call => {
          const args = call.args.map(visit)
          return args.every(arg => arg !== undefined)
            ? Node.Call({ op: call.op, args: args as ReadonlyArray<Node.Node> })
            : undefined
        },
        If: ({ cond, then, otherwise }) => {
          const parts = [cond, then, otherwise].map(visit)
          return parts.every(arg => arg !== undefined)
            ? Node.If({ cond: parts[0]!, then: parts[1]!, otherwise: parts[2]! })
            : undefined
        },
        Match: () => undefined,
        Opaque: () => undefined,
        Rows: () => undefined,
      })
    const found = visit(part)
    return found === undefined ? undefined : simplify(found)
  }
  // Key comparisons the rule has shown, and the truth values they leave.
  const simplify = (current: Node.Node): Node.Node => {
    if (Node.$is('If')(current)) {
      const cond = simplify(current.cond)
      if (Node.$is('Lit')(cond) && typeof cond.value === 'boolean')
        return simplify(cond.value ? current.then : current.otherwise)
      return Node.If({ cond, then: simplify(current.then), otherwise: simplify(current.otherwise) })
    }
    if (!Node.$is('Call')(current)) return current
    const args = current.args.map(simplify)
    const truth = args.map(arg =>
      Node.$is('Lit')(arg) && typeof arg.value === 'boolean' ? arg.value : undefined,
    )
    if (isCall(current, 'eq.is') && args.length === 2) {
      const [a, b] = args.map(arg => index.get(Node.termKey(arg)))
      if (a !== undefined && b !== undefined) return Node.Lit({ value: a === b })
    }
    if (isCall(current, 'bool.not') && truth[0] !== undefined) return Node.Lit({ value: !truth[0] })
    if (isCall(current, 'bool.or') && truth.some(t => t === true)) return Node.Lit({ value: true })
    if (isCall(current, 'bool.or') && truth.every(t => t === false))
      return Node.Lit({ value: false })
    if (isCall(current, 'bool.and') && truth.some(t => t === false))
      return Node.Lit({ value: false })
    if (isCall(current, 'bool.and') && truth.every(t => t === true))
      return Node.Lit({ value: true })
    return Node.Call({ op: current.op, args })
  }

  const setOf = new Map(patch.set)
  const sum = (parts: ReadonlyArray<Node.Node>): Node.Node =>
    parts.reduce((total, part) => Node.Call({ op: addOp, args: [total, part] }))
  const before: Array<Node.Node> = []
  const after: Array<Node.Node> = []
  for (const at of keys.keys()) {
    const passes = atRow(patch.where.value, at, binder)
    if (passes === undefined || !Node.$is('Lit')(passes) || passes.value !== true)
      return Option.none()
    const was = atRow(value, at, node.binder)
    const written = setOf.get(field)
    const is = written === undefined ? was : atRow(written, at, binder)
    if (was === undefined || is === undefined || !exact(is)) return Option.none()
    before.push(was)
    after.push(is)
  }
  const forms = Option.all([linearForm(sum(before)), linearForm(sum(after))])
  if (Option.isNone(forms) || !sameForm(forms.value[0], forms.value[1])) return Option.none()
  // What the step wrote into each row it computed without refusal; what it read must be a number.
  const atoms = (part: Node.Node): boolean =>
    Node.$is('Path')(part) && part.segments.some(segment => segment.startsWith('#'))
  const reads = after.flatMap(part => leaves(part)).filter(part => !atoms(part))
  if (
    !after
      .flatMap(part => leaves(part))
      .filter(atoms)
      .every(part => wholeNumber(part.ast))
  )
    return Option.none()
  return Option.map(shown.ranged(reads), ranged => ({
    list: list.segments,
    keys,
    before: forms.value[0],
    after: forms.value[1],
    receipt: {
      assumptions: Array.from(
        new Set([
          ...shown.schemas.assumptions,
          ...ranged.assumptions,
          ...apart.flatMap(r => r.assumptions),
        ]),
      ),
      applied: [],
      leftAlone: [],
    },
  }))
}

/** The paths a term reads. */
const leaves = (node: Node.Node): ReadonlyArray<Node.PathNode> =>
  Node.$match(node, {
    Lit: () => [],
    Path: path => [path],
    Call: ({ args }) => args.flatMap(leaves),
    If: ({ cond, then, otherwise }) => [cond, then, otherwise].flatMap(leaves),
    Match: () => [],
    Opaque: () => [],
    Rows: () => [],
  })
