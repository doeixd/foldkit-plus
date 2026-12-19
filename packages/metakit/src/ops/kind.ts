/**
 * What a node's value is, read off its shape and its Schema without
 * evaluating: the guard of every law that returns an operand in place of a
 * call (`x + 0 -> x` holds only where `x` is a finite number, null or refused).
 */
import { Option, SchemaAST } from 'effect'
import * as Node from '../node.js'
import { isHeldList, readable } from '../pathStore.js'
import { isPlainObject } from '../plain.js'
import { isFiniteNumber, isInteger, isText, present } from '../schemaAdmits.js'
import { maxMagnitude } from '../passes/shapeSchema.js'

const isRecord = (value: unknown): value is Record<string | symbol, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const readRelatedSlot = (
  row: Record<string | symbol, unknown>,
  related: { readonly relation: string; readonly ref?: { readonly slot: symbol } | undefined },
): Option.Option<unknown> => {
  const key: string | symbol = related.ref?.slot ?? Node.relatedSegment(related.relation)
  if (Object.hasOwn(row, key)) return Option.some(row[key])
  if (typeof key === 'symbol') {
    const legacy = Node.relatedSegment(related.relation)
    if (Object.hasOwn(row, legacy)) return Option.some(row[legacy])
  }
  return Option.none()
}

/**
 * A value of `ast` is neither text holding a NUL character nor NaN, nor
 * anything else equality refuses. A record is never shown so: its Schema
 * admits keys it does not declare, and, with no required field, an Effect
 * `Option` a read refuses, so no reflexivity fold rests on it.
 */
const holdsNoNulText = (ast: SchemaAST.AST, seen: Set<SchemaAST.AST> = new Set()): boolean => {
  if (seen.has(ast)) return false
  seen.add(ast)
  try {
    return present(ast).every(
      member =>
        isFiniteNumber(member) ||
        SchemaAST.isBoolean(member) ||
        (SchemaAST.isArrays(member) &&
          member.elements.every(element => holdsNoNulText(element, seen)) &&
          member.rest.every(element => holdsNoNulText(element, seen))) ||
        isText(member) ||
        (SchemaAST.isLiteral(member) &&
          Node.refusedForEquality('eq.is', member.literal) === undefined),
    )
  } finally {
    seen.delete(ast)
  }
}

/** The terms directly inside `node`, in a fixed order: a fold's source, then its body. */
const partsOf = (node: Node.Node): ReadonlyArray<Node.Node> =>
  Node.$match(node, {
    Lit: () => [],
    Path: () => [],
    Opaque: () => [],
    Call: ({ args }) => args,
    If: ({ cond, then, otherwise }) => [cond, then, otherwise],
    Match: ({ on, cases, otherwise }) => [
      on,
      ...cases.map(([, arm]) => arm),
      ...Option.toArray(otherwise),
    ],
    Rows: rows => [Node.rowsSource(rows.over), ...Node.rowsBody(rows)],
  })

/**
 * Whether two terms of one `Node.key` read every place through the same
 * forms. The key names the place a path reads, not how it reads it, so a
 * typed and a storage read of one place share a key and may differ: a rule
 * that treats two terms as one (a reflexive or idempotent law) asks this too.
 */
export const readsAlike = (left: Node.Node, right: Node.Node): boolean => {
  if (Node.$is('Path')(left) || Node.$is('Path')(right)) {
    if (!Node.$is('Path')(left) || !Node.$is('Path')(right)) return false
    const [a, b] = [left.forms, right.forms]
    return a === undefined || b === undefined
      ? a === b
      : a.length === b.length && a.every((form, at) => form === b[at])
  }
  const [inLeft, inRight] = [partsOf(left), partsOf(right)]
  return (
    inLeft.length === inRight.length && inLeft.every((part, at) => readsAlike(part, inRight[at]!))
  )
}

/**
 * A literal or a path that holds neither text with a NUL character nor NaN:
 * a term evaluation reads, which no text or equality operation refuses for it.
 */
export const isPortableRead = (node: Node.Node): boolean => {
  if (Node.$is('Lit')(node)) return isPortableValue(node.value)
  return Node.$is('Path')(node) && Option.isSome(node.ast) && holdsNoNulText(node.ast.value)
}

/** A number within ±(2^53−1), past which arithmetic refuses an operand. */
export const isSafeNumber = (value: unknown): boolean =>
  typeof value === 'number' && Math.abs(value) <= Number.MAX_SAFE_INTEGER

/**
 * A literal or a path that, whenever it holds a number, holds one within
 * ±(2^53−1): a path whose Schema admits only integers (`Schema.Int` takes
 * only safe ones). The guard of a numeric law that returns an operand. It
 * says nothing of integrality: a literal `0.5` is safe.
 */
export const isSafeRead = (node: Node.Node): boolean =>
  Node.$is('Lit')(node)
    ? isSafeNumber(node.value)
    : Node.$is('Path')(node) && Option.exists(node.ast, ast => present(ast).every(isInteger))

/** A literal `isPortableRead` takes: not a refusal, no text holding a NUL, and not NaN. */
export const isPortableValue = (value: unknown): boolean =>
  !Node.isRefusal(value) && Node.refusedForEquality('eq.is', value) === undefined

const admittedInner = (value: unknown, seen: Set<object>): boolean => {
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value === 'string') return !value.includes('\u0000')
  if (value === null || value === undefined || typeof value !== 'object') return true
  if (Node.isRefusal(value)) return false
  if (seen.has(value)) return true
  seen.add(value)
  const unwrapped = readable(value)
  if (unwrapped !== value) return admittedInner(unwrapped, seen)
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (!admittedInner(value[i], seen)) return false
    }
    return true
  }
  if (isHeldList(value)) return value.toArray().every(item => admittedInner(item, seen))
  if (value instanceof Set) {
    for (const item of value) {
      if (!admittedInner(item, seen)) return false
    }
    return true
  }
  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      if (!admittedInner(value[key], seen)) return false
    }
    return true
  }
  return !Node.holdsNul([value])
}

/** A value no operation refuses for itself: not a refusal, no text holding a NUL, no NaN or infinity. */
export const admitted = (value: unknown): boolean => {
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value === 'string') return !value.includes('\u0000')
  if (value === null || value === undefined || typeof value !== 'object') return true
  return admittedInner(value, new Set())
}

/** Every value of `ast`, null aside, is one `admitted` takes. */
export const admitsNoRefusable = (ast: SchemaAST.AST): boolean =>
  present(ast).every(
    member =>
      isFiniteNumber(member) ||
      SchemaAST.isBoolean(member) ||
      isText(member) ||
      (SchemaAST.isLiteral(member) && admitted(member.literal)),
  )

/**
 * Whether evaluation can never refuse `node`, nor give a value an operation
 * refuses for itself (text holding a NUL, NaN), judged from the expression
 * and its Schemas: a literal of none; a path whose Schema admits none (a
 * finite number, a boolean, a literal set of none, `Text`); a core
 * operation that refuses only for its operands' values, over operands of its
 * kind that cannot be refused; an `any` or `every` over a list or a row's
 * related rows whose test cannot be refused (`foldCannotRefuse`). The guard
 * of every rewrite that drops an operand: a refusal decides before null and
 * is not absorbed.
 */
export const cannotRefuse = (node: Node.Node): boolean => {
  // A guard may share subterms, and a long conjunction can exceed the JS call stack.
  const facts = new Map<Node.Node, OperandFacts>()
  const read = (operand: Node.Node): OperandFacts => facts.get(operand)!
  const pending: Array<readonly [Node.Node, ready: boolean]> = [[node, false]]
  while (pending.length > 0) {
    const [current, ready] = pending.pop()!
    if (facts.has(current)) continue
    if (ready) {
      facts.set(current, operandFactsOf(current, read))
      continue
    }
    pending.push([current, true])
    for (const operand of refusalInputs(current)) pending.push([operand, false])
  }
  return read(node)[0]
}

type OperandFacts = readonly [cannotRefuse: boolean, kind: Option.Option<Node.ValueKind>]

const refusalInputs = (node: Node.Node): ReadonlyArray<Node.Node> =>
  Node.$match(node, {
    Lit: () => [],
    Path: () => [],
    Call: ({ args }) => args,
    If: ({ cond, then, otherwise }) => [cond, then, otherwise],
    Match: ({ on, cases, otherwise }) => [
      on,
      ...cases.map(([, arm]) => arm),
      ...Option.toArray(otherwise),
    ],
    Opaque: () => [],
    Rows: ({ fold: { id }, where, value }) =>
      id === 'the' ? [...Option.toArray(where), ...Option.toArray(value)] : Option.toArray(where),
  })

const maxAbsOf = (node: Node.Node): Option.Option<number> => {
  if (Node.$is('Lit')(node) && typeof node.value === 'number')
    return Option.some(Math.abs(node.value))
  if (Node.$is('Path')(node)) return Option.flatMap(node.ast, maxMagnitude)
  return Option.none()
}

/** A literal safe integer, or a path that holds only safe integers. */
const holdsSafeIntegers = (node: Node.Node): boolean =>
  Node.$is('Lit')(node)
    ? Number.isSafeInteger(node.value)
    : Node.$is('Path')(node) &&
      Option.exists(node.ast, ast =>
        present(ast).every(
          member =>
            isInteger(member) ||
            (SchemaAST.isLiteral(member) && Number.isSafeInteger(member.literal)),
        ),
      )

/** A literal list, or a path to lists and tuples, of whose elements no operation refuses one. */
const holdsAdmittedElements = (node: Node.Node): boolean =>
  Node.$is('Lit')(node)
    ? Array.isArray(node.value) && admitted(node.value)
    : Node.$is('Path')(node) &&
      Option.exists(node.ast, ast =>
        present(ast).every(
          member =>
            SchemaAST.isArrays(member) &&
            member.elements.every(admitsNoRefusable) &&
            member.rest.every(admitsNoRefusable),
        ),
      )

/**
 * `arr.at` refuses only an index that is not a safe integer and a list that
 * is no list; past the end it is null. So a read of a list that holds no
 * refusable element, at a safe integer, cannot be refused: a tuple's position
 * at a literal index (`For` over a tuple) among them.
 */
const elementReadCannotRefuse = (list: Node.Node, index: Node.Node): boolean =>
  holdsAdmittedElements(list) && holdsSafeIntegers(index)

const cannotRefuseCall = (
  { op, args }: Node.Call,
  operands: ReadonlyArray<OperandFacts>,
): boolean => {
  if (!Node.isForeign(op) && op.id === 'arr.at' && args.length === 2) {
    return elementReadCannotRefuse(args[0]!, args[1]!)
  }
  if (!Node.isForeign(op) && args.length === 2 && operands.every(([safe]) => safe)) {
    const left = args[0]!
    const right = args[1]!
    if (op.id === 'eq.in' || op.id === 'eq.among')
      return Node.$is('Lit')(right) && Array.isArray(right.value)
    if (op.id === 'num.add' || op.id === 'num.sub')
      return safeBoundedSum(op, maxAbsOf(left), maxAbsOf(right))
  }
  return callCannotRefuse(op, operands)
}

const operandFactsOf = (node: Node.Node, read: (node: Node.Node) => OperandFacts): OperandFacts => {
  const withKind = (safe: boolean): OperandFacts => [
    safe,
    kindOfFrom(node, child => read(child)[1]),
  ]
  return Node.$match(node, {
    Lit: ({ value }) => withKind(admitted(value)),
    Path: ({ ast }) => withKind(Option.exists(ast, admitsNoRefusable)),
    Call: (call): OperandFacts => {
      const operands = call.args.map(read)
      return [
        cannotRefuseCall(call, operands),
        callKind(
          call.op,
          operands.map(([, kind]) => kind),
        ),
      ]
    },
    If: ({ cond, then, otherwise }) => {
      const [safe, kind] = read(cond)
      return withKind(
        safe &&
          Option.exists(kind, each => each === 'boolean') &&
          read(then)[0] &&
          read(otherwise)[0],
      )
    },
    Match: match => withKind(matchCannotRefuse(match, read)),
    Opaque: () => withKind(false),
    Rows: rows => {
      const source = Node.rowsSource(rows.over)
      return withKind(
        foldCannotRefuse(
          rows,
          Node.$is('Lit')(source)
            ? holdsValue(rows.over, source.value)
            : Node.$is('Path')(source) && holdsRead(rows.over, source),
          Option.match(rows.where, { onNone: () => true, onSome: where => read(where)[0] }),
        ),
      )
    },
  })
}

const matchCannotRefuse = (
  { on, cases, otherwise }: Node.Match,
  read: (node: Node.Node) => OperandFacts,
): boolean => {
  if (!read(on)[0]) return false
  if (!cases.every(([, arm]) => read(arm)[0])) return false
  if (Option.isSome(otherwise)) return read(otherwise.value)[0]
  if (Node.$is('Lit')(on)) {
    const labels = new Set(cases.map(([label]) => Node.wellFormed(label)))
    return (
      on.value === null ||
      on.value === undefined ||
      (typeof on.value === 'string' && labels.has(Node.wellFormed(on.value)))
    )
  }
  return Node.$is('Path')(on) && casesCoverRead(cases, on)
}

/** Every value `read`'s Schema admits, null aside, is the label of one of `cases`: a match on it with no fallback takes a case. */
export const casesCoverRead = (cases: Node.Match['cases'], read: Node.PathNode): boolean => {
  const labels = new Set(cases.map(([label]) => Node.wellFormed(label)))
  return Option.exists(read.ast, ast =>
    present(ast).every(
      member =>
        SchemaAST.isLiteral(member) &&
        typeof member.literal === 'string' &&
        labels.has(Node.wellFormed(member.literal)),
    ),
  )
}

/**
 * `cannotRefuse` of a `Rows` node, from whether its source is what it folds
 * (`holdsValue`, `holdsRead`) and whether its test cannot be refused. `any`
 * and `every` refuse only for a source that is not, or for a test refused
 * where no other element settles them (`ops/folds.ts`); every other fold
 * refuses for an answer it needs or a total past a range. Only the kernel's
 * own `any` and `every`: a fold with a reading of its own under that name
 * (`Node.ownerOf`, `Machine.each`'s guard refuses a repeated key) or one the
 * kernel did not build (`Node.unknownFold`) may refuse for its own reasons.
 */
export const foldCannotRefuse = (
  rows: Node.Rows,
  sourceHolds: boolean,
  testCannotRefuse: boolean,
): boolean =>
  (rows.fold.id === 'any' || rows.fold.id === 'every') &&
  Option.isNone(Node.ownerOf(rows.fold)) &&
  Option.isNone(Node.unknownFold(rows)) &&
  sourceHolds &&
  testCannotRefuse

/** Whether a partial `count` / `countDistinct` fold's body cannot refuse on unheld rows conforming to the Schema. */
export const partialFoldCannotRefuse = (rows: Node.Rows): boolean => {
  if (Option.isSome(Node.ownerOf(rows.fold)) || Option.isSome(Node.unknownFold(rows))) return false
  if (Option.isSome(rows.where) && !cannotRefuse(rows.where.value)) return false
  if (rows.fold.id === 'count') return true
  return (
    rows.fold.id === 'countDistinct' &&
    Option.exists(
      rows.value,
      v =>
        cannotRefuse(v) && (Option.isSome(kindOf(v)) || (Node.$is('Lit')(v) && v.value === null)),
    )
  )
}

/** Whether a known source is what `over` folds, or null: a list of values `admitted` takes, or a row with a complete admitted related slot. */
export const holdsValue = (over: Node.RowsOver, value: unknown): boolean =>
  value === null ||
  value === undefined ||
  Node.RowsOver.$match(over, {
    List: () => (Array.isArray(value) || isHeldList(value)) && admitted(value),
    Related: related => {
      if (!isRecord(value) || Node.isRefusal(value)) return false
      const row = readable(value)
      if (row === null || row === undefined) return true
      if (!isRecord(row)) return false
      const found = readRelatedSlot(row, related)
      if (Option.isNone(found)) return true
      const slot = found.value
      return (
        isRecord(slot) &&
        Array.isArray(slot['rows']) &&
        slot['whole'] === true &&
        admitted(slot['rows'])
      )
    },
  })

/**
 * Whether a read is what `over` folds, or null, wherever it is read: a path
 * whose Schema admits only lists. Related rows carry no Schema guarantee that
 * their `<relation>` slot is well-formed and complete (`whole: true`), so
 * `Related` stays false.
 */
export const holdsRead = (over: Node.RowsOver, path: Node.PathNode): boolean =>
  Node.RowsOver.$match(over, {
    List: () => Option.exists(path.ast, ast => present(ast).every(SchemaAST.isArrays)),
    Related: () => false,
  })

/** Whether `num.add` / `num.sub` over two bounded numeric operands cannot overflow `±MAX_SAFE_INTEGER`. */
export const safeBoundedSum = (
  op: Node.AnyOp,
  leftBound: Option.Option<number>,
  rightBound: Option.Option<number>,
): boolean =>
  !Node.isForeign(op) &&
  (op.id === 'num.add' || op.id === 'num.sub') &&
  Option.isSome(leftBound) &&
  Option.isSome(rightBound) &&
  leftBound.value + rightBound.value <= Number.MAX_SAFE_INTEGER

/**
 * `cannotRefuse` of a call, from whether each operand cannot be refused and
 * its kind: a core operation that refuses only for its operands' values
 * (`total`), over operands of its kind that cannot be refused.
 */
export const callCannotRefuse = (
  op: Node.AnyOp,
  operands: ReadonlyArray<OperandFacts>,
): boolean => {
  if (Node.isForeign(op) || op.total === undefined) return false
  const kind = op.total.over
  return operands.every(
    ([unrefused, each]) =>
      unrefused && (kind === undefined || Option.exists(each, operand => operand === kind)),
  )
}

const kindOfAst = (ast: SchemaAST.AST): Option.Option<Node.ValueKind> => {
  const members = present(ast)
  if (members.length !== 1) return Option.none()
  const only = members[0]!
  if (isFiniteNumber(only)) return Option.some('number')
  if (SchemaAST.isString(only)) return Option.some('text')
  return SchemaAST.isBoolean(only) ? Option.some('boolean') : Option.none()
}

/** The one kind all of `kinds` are, where each is known and they agree. */
export const sameKind = (
  kinds: ReadonlyArray<Option.Option<Node.ValueKind>>,
): Option.Option<Node.ValueKind> => {
  const first = kinds[0] ?? Option.none()
  return kinds.every(
    kind => Option.isSome(kind) && Option.isSome(first) && kind.value === first.value,
  )
    ? first
    : Option.none()
}

/** The kind of a value: a finite number, text or a boolean. */
export const kindOfValue = (value: unknown): Option.Option<Node.ValueKind> => {
  if (typeof value === 'number' && Number.isFinite(value)) return Option.some('number')
  if (typeof value === 'string') return Option.some('text')
  return typeof value === 'boolean' ? Option.some('boolean') : Option.none()
}

/** The kind of a call's value, from its operands' kinds. */
export const callKind = (
  op: Node.AnyOp,
  operands: ReadonlyArray<Option.Option<Node.ValueKind>>,
): Option.Option<Node.ValueKind> => {
  if (!Node.isForeign(op) && (op.id === 'rec.get' || op.id === 'arr.at')) return Option.none()
  return op.returns === 'operand'
    ? sameKind(operands)
    : op.returns === 'object'
      ? Option.none()
      : Option.some(op.returns)
}

/** The kind of `node`'s value where it is neither null nor refused; none when unknown. */
export const kindOf = (node: Node.Node): Option.Option<Node.ValueKind> => kindOfFrom(node, kindOf)

const kindOfFrom = (
  node: Node.Node,
  read: (node: Node.Node) => Option.Option<Node.ValueKind>,
): Option.Option<Node.ValueKind> =>
  Node.$match(node, {
    Lit: ({ value }) => kindOfValue(value),
    Path: ({ ast }) => Option.flatMap(ast, kindOfAst),
    Call: ({ op, args }) => callKind(op, args.map(read)),
    If: ({ then, otherwise }) => sameKind([read(then), read(otherwise)]),
    Match: ({ cases, otherwise }) =>
      sameKind([
        ...cases.map(([, arm]) => read(arm)),
        ...Option.toArray(Option.map(otherwise, read)),
      ]),
    Opaque: () => Option.none(),
    Rows: ({ fold: { id: fold }, op, value }) => {
      if (fold === 'any' || fold === 'every') return Option.some('boolean' as const)
      if (fold === 'the') return Option.flatMap(value, read)
      if (fold === 'reduce') {
        return op === undefined || op.returns === 'object' ? Option.none() : Option.some(op.returns)
      }
      // `min` and `max` of no element are null, which a kind does not rule out.
      return fold === 'count' ||
        fold === 'countDistinct' ||
        fold === 'sum' ||
        fold === 'min' ||
        fold === 'max'
        ? Option.some('number' as const)
        : Option.none()
    },
  })
