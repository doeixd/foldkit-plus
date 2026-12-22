/**
 * Building an aggregate (`Rows.sum`, `count`, `min`, `max`, `every`, `any`)
 * and the facts read off its shape (the integer check of a total's
 * contribution, the symbolic deltas), apart from running one over rows
 * (`aggregatesRun.ts`), so building one reaches no reader.
 * `aggregates.ts` groups both.
 */
import { Option, SchemaAST } from 'effect'
import type { Schema } from 'effect'
import type * as Expr from './expr.js'
import { lift, lit, when } from './exprTerms.js'
import { isIntCheck } from './intCheck.js'
import * as Node from './node.js'
import { nodeOf, toNode, wrap, type ExprInput } from './ops/core.js'
import * as Num from './ops/num.js'
import * as Opt from './ops/opt.js'
import * as Path from './path.js'
import type { PathAccessor } from './path.js'
import { foldProperties } from './properties.js'

/** A total kept by deltas: `Rows.sum` or `Rows.count`. */
export interface GroupAggregate<Row, A extends number> {
  /** The total over no row: the fold's identity. */
  readonly identity: A
  readonly rowSchema: Schema.Codec<Row, unknown, unknown, unknown>
  /** Per-row contribution expression (for `count`, `1` or `if pred then 1 else 0`). */
  readonly contribution: Expr.Expr<Row, A>
  /** Symbolic delta of `insert(row)` over `{ row }`, for unbounded Zone and Z3 proofs. */
  readonly symbolicInsertDelta: Expr.Expr<{ readonly row: Row }, number>
  /** Symbolic delta of `update(before -> after)` over `{ before, after }`. */
  readonly symbolicUpdateDelta: Expr.Expr<{ readonly before: Row; readonly after: Row }, number>
}

/** `Rows.sum`: the sum of an integer-valued contribution (`0` when empty). */
export interface Sum<Row, A extends number> extends GroupAggregate<Row, A> {
  readonly _tag: 'Sum'
}

/** `Rows.count`: the number of rows, or of rows whose predicate is true. */
export interface Count<Row> extends GroupAggregate<Row, number> {
  readonly _tag: 'Count'
  readonly predicate: Option.Option<Expr.Expr<Row, boolean>>
}

/** An aggregate whose insert is a fold step and whose delete rescans: `min`, `max`, `every`, `any`. */
export interface SemilatticeAggregate<Row, A, E> {
  /** The value over no row. */
  readonly identity: A
  readonly rowSchema: Schema.Codec<Row, unknown, unknown, unknown>
  readonly expr: Expr.Expr<Row, E>
}

/** `Rows.min`: the smallest non-null value (`Option.none()` when there is none). */
export interface Min<Row> extends SemilatticeAggregate<Row, Option.Option<number>, number> {
  readonly _tag: 'Min'
}

/** `Rows.max`: the largest non-null value (`Option.none()` when there is none). */
export interface Max<Row> extends SemilatticeAggregate<Row, Option.Option<number>, number> {
  readonly _tag: 'Max'
}

/** `Rows.every`: true when no row's predicate is false or unknown (true when empty). */
export interface Every<Row> extends SemilatticeAggregate<Row, boolean, boolean> {
  readonly _tag: 'Every'
}

/** `Rows.any`: true when some row's predicate is true (false when empty). */
export interface Any<Row> extends SemilatticeAggregate<Row, boolean, boolean> {
  readonly _tag: 'Any'
}

export type Aggregate<Row> =
  | Sum<Row, number>
  | Count<Row>
  | Min<Row>
  | Max<Row>
  | Every<Row>
  | Any<Row>

const isIntegerAst = (ast: SchemaAST.AST): boolean => {
  if (SchemaAST.isNumber(ast)) return (ast.checks ?? []).some(isIntCheck)
  if (SchemaAST.isUnion(ast)) {
    const present = ast.types.filter(member => !SchemaAST.isNull(member))
    return present.length > 0 && present.every(isIntegerAst)
  }
  return false
}

const integerOps: ReadonlySet<string> = new Set<Node.CoreOpId>([
  'num.add',
  'num.sub',
  'num.mul',
  'num.neg',
  'num.mulScaled',
])

const firstNonInteger = (nodes: ReadonlyArray<Node.Node>): Option.Option<Node.Node> => {
  for (const each of nodes) {
    const part = nonIntegerPart(each)
    if (Option.isSome(part)) return part
  }
  return Option.none()
}

/**
 * The first part of `node` that may take a value other than a safe integer
 * or null, or none where every value it can take is one: what the refusal
 * of a contribution names.
 */
const nonIntegerPart = (node: Node.Node): Option.Option<Node.Node> =>
  Node.$match(node, {
    Lit: ({ value }) =>
      value === null || Number.isSafeInteger(value) ? Option.none() : Option.some(node),
    Path: ({ ast }) => (Option.exists(ast, isIntegerAst) ? Option.none() : Option.some(node)),
    Call: ({ op, args }) =>
      op.id === 'str.len' || op.id === 'arr.count'
        ? Option.none()
        : integerOps.has(op.id)
          ? firstNonInteger(args)
          : Option.some(node),
    If: ({ then, otherwise }) => firstNonInteger([then, otherwise]),
    Match: ({ cases, otherwise }) =>
      firstNonInteger([...cases.map(([, branch]) => branch), ...Option.toArray(otherwise)]),
    Opaque: () => Option.some(node),
    Rows: ({ fold: { id: fold }, value }) =>
      fold === 'count'
        ? Option.none()
        : fold === 'sum' || fold === 'min' || fold === 'max'
          ? Option.match(value, { onNone: () => Option.some(node), onSome: nonIntegerPart })
          : Option.some(node),
  })

/** A part `nonIntegerPart` found, named as a refusal names it: no term is printed whole. */
const partText = (part: Node.Node): string =>
  Node.$match(part, {
    Lit: ({ value }) => (typeof value === 'bigint' ? `${value}n` : JSON.stringify(value)),
    Path: ({ segments }) => Path.format(segments),
    Call: ({ op }) => `a call of ${op.id}`,
    If: () => 'a conditional',
    Match: () => 'a match',
    Opaque: ({ name }) => `the opaque term ${name}`,
    Rows: ({ fold }) => `${fold.id} over rows`,
  })

/**
 * A total kept by deltas: exact only where the fold is commutative,
 * associative and invertible, and only over the domain each holds over, so a
 * contribution outside it is refused here, because its deltas would drift.
 */
const groupAggregate = <Row, A extends number>(
  fold: 'sum' | 'count',
  rowSchema: Schema.Top,
  contribution: Expr.Expr<Row, A>,
): GroupAggregate<Row, A> => {
  const { identity, commutative, associative, invertible } = foldProperties[fold]
  const domains = [commutative?.over, associative?.over, invertible?.over]
  if (identity === undefined || domains.includes(undefined)) {
    throw new Error(`[metakit] Rows.${fold}: its fold keeps no total by deltas`)
  }
  const part = domains.includes('integers') ? nonIntegerPart(nodeOf(contribution)) : Option.none()
  if (Option.isSome(part)) {
    throw new Error(
      `[metakit] Rows.${fold} needs an integer-valued contribution (a Schema.Int, Money or Decimal field, integer literals, and + - * over them), and ${partText(part.value)} in it may not be an integer: its O(1) deltas are exact only over integers`,
    )
  }
  const zero = identity.value as A
  // A plain number keeps `null.coalesce`'s environment the row's alone: a generic
  // `A` leaves its `EnvOfInput` unresolved.
  const missing = zero as number
  const liftTo = <Key extends string>(key: Key) =>
    lift(Path.field<{ readonly [K in Key]: Row }, Key>(key), contribution)
  // The interface promises a number; `A` here is the generic contribution type,
  // whose `null` handling is settled by `null.coalesce` below.
  const liftNumber = <Key extends string>(key: Key) =>
    liftTo(key) as Expr.Expr<{ readonly [K in Key]: Row }, number>
  return {
    identity: zero,
    // cast: Schema.Top has Type unknown; Row is the Type the caller's expression promises.
    rowSchema: rowSchema as Schema.Codec<Row, unknown, unknown, unknown>,
    contribution,
    symbolicInsertDelta: Opt.getOrElse(liftNumber('row'), missing),
    symbolicUpdateDelta: Num.sub(
      Opt.getOrElse(liftNumber('after'), missing),
      Opt.getOrElse(liftNumber('before'), missing),
    ),
  }
}

/**
 * The sum of an integer-valued contribution over the rows (`0` when empty; a
 * `null` contribution adds nothing). The contribution must read only
 * integer-valued fields (`Schema.Int`, `Money`, `Decimal`) and integer
 * literals through `+`, `-`, `*`, negation, `if` and `match`; anything else
 * is refused, because its deltas would drift.
 */
export const sum = <S extends Schema.Top, A extends number>(
  rowSchema: S,
  build: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], A | null>,
): Sum<S['Type'], A> => ({
  _tag: 'Sum',
  ...groupAggregate('sum', rowSchema, wrap<S['Type'], A>(toNode(build(Path.forSchema(rowSchema))))),
})

/** The number of rows, or of rows whose predicate is true. */
export const count = <S extends Schema.Top>(
  rowSchema: S,
  predicate?: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], boolean | null>,
): Count<S['Type']> => {
  type Row = S['Type']
  const pred =
    predicate === undefined
      ? Option.none<Expr.Expr<Row, boolean>>()
      : Option.some(wrap<Row, boolean>(toNode(predicate(Path.forSchema(rowSchema)))))
  const contribution: Expr.Expr<Row, number> = Option.match(pred, {
    onNone: () => lit(1),
    onSome: p => when(p, { then: 1, else: 0 }),
  })
  return {
    _tag: 'Count',
    predicate: pred,
    ...groupAggregate('count', rowSchema, contribution),
  }
}

/** The fields every semilattice aggregate holds. */
const semilattice = <S extends Schema.Top, A, E>(
  rowSchema: S,
  build: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], E | null>,
  identity: A,
): SemilatticeAggregate<S['Type'], A, E> => ({
  identity,
  // cast: Schema.Top has Type unknown; S['Type'] is the Type the caller's expression promises.
  rowSchema: rowSchema as Schema.Codec<S['Type'], unknown, unknown, unknown>,
  expr: wrap<S['Type'], E>(toNode(build(Path.forSchema(rowSchema)))),
})

/**
 * Semilattice aggregate: the smallest non-null value (`Option.none()` when
 * there is none), refused `non-finite` where a value is NaN or an infinity.
 */
export const min = <S extends Schema.Top>(
  rowSchema: S,
  build: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], number | null>,
): Min<S['Type']> => ({
  _tag: 'Min',
  ...semilattice(rowSchema, build, Option.none<number>()),
})

/**
 * Semilattice aggregate: the largest non-null value (`Option.none()` when
 * there is none), refused `non-finite` where a value is NaN or an infinity.
 */
export const max = <S extends Schema.Top>(
  rowSchema: S,
  build: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], number | null>,
): Max<S['Type']> => ({
  _tag: 'Max',
  ...semilattice(rowSchema, build, Option.none<number>()),
})

/**
 * Semilattice aggregate: true when every row's predicate is true (true when
 * empty). A row whose predicate is unknown counts as failing. A row whose
 * predicate refuses refuses the whole only where no row fails.
 */
export const every = <S extends Schema.Top>(
  rowSchema: S,
  build: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], boolean | null>,
): Every<S['Type']> => ({
  _tag: 'Every',
  ...semilattice(rowSchema, build, true),
})

/**
 * Semilattice aggregate: true when some row's predicate is true (false when
 * empty). A row whose predicate refuses refuses the whole only where no row
 * holds.
 */
export const any = <S extends Schema.Top>(
  rowSchema: S,
  build: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], boolean | null>,
): Any<S['Type']> => ({
  _tag: 'Any',
  ...semilattice(rowSchema, build, false),
})
