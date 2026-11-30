/**
 * The readers outside the process held to evaluation's answer, for
 * `@doeixd/metakit/conformance`: the SQL lowerings, run on a database through
 * a runner the caller passes, and the solver, which must never prove a claim
 * evaluation refutes.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { coreOps, evalNode } from './build.js'
import {
  cases,
  fieldKey,
  tally,
  type Case,
  type Column,
  type OpReport,
  type Sample,
} from './conformanceSamples.js'
import * as Node from './node.js'
import { formatVal } from './operationChecksSamples.js'
import { wrap } from './ops/core.js'
import { sameAnswer } from './ops/sameAnswer.js'
import * as Path from './path.js'
import { refute, Solver, type SolverBackend } from './prove/solve.js'
import { holdsOf } from './prove/witness.js'
import { toValue, toWhere, type SqlDialect, type SqlFragment } from './sql.js'
import { bound } from './sqlRender.js'
import { generator } from './temporalWalk.js'
import * as Verdict from './verdict.js'

/**
 * Runs statements on one database. Each selects one row of one column, `v`;
 * the runner gives its value as the driver returns it, or the error the
 * database raised.
 */
export interface SqlRunner {
  readonly dialect: SqlDialect
  readonly evaluate: (
    statements: ReadonlyArray<SqlFragment>,
  ) => Promise<ReadonlyArray<Result.Result<unknown, unknown>>>
}

export interface LoweringOptions {
  readonly sql?: ReadonlyArray<SqlRunner>
  /** The solver to hold to evaluation, such as the backend `Prove.Solver` holds. */
  readonly solver?: SolverBackend
  /**
   * At most this many operand choices per reader and operator, drawn by
   * `seed`. Default 24. Z3 opens a context for each choice and frees it only
   * when the JavaScript heap is collected, so about 200 choices in one process
   * can fill its 2 GB: give the solver a few per operator across all 47.
   */
  readonly samples?: number
  /** Default 1. */
  readonly seed?: number
  /** How long the solver may spend on one choice, in milliseconds. Default 2,000. */
  readonly timeoutMs?: number
}

/**
 * `checkedBy` counts, for a SQL reader, the statements of the choices it
 * lowered and whose fields a column holds; for the solver, the choices it decided.
 */
export interface LoweringReport extends OpReport {
  /** The seed the choices were drawn by, to reproduce a failure. */
  readonly seed: number
}

const columnTypes: Readonly<Record<SqlDialect, Readonly<Record<Column, string>>>> = {
  postgres: {
    integer: 'BIGINT',
    real: 'DOUBLE PRECISION',
    boolean: 'BOOLEAN',
    text: 'TEXT',
    texts: 'TEXT[]',
  },
  // SQLite has no boolean, and holds a list as JSON text.
  sqlite: { integer: 'INTEGER', real: 'REAL', boolean: 'INTEGER', text: 'TEXT', texts: 'TEXT' },
}

/**
 * `select` over one row holding each field of `chosen` in its column, its
 * parameters after the expression's: the expression is written first, so
 * SQLite's `?` and Postgres's `$n` bind in one order. None where a field's
 * value is one no column holds as evaluation reads it.
 */
const statement = (
  chosen: ReadonlyArray<Sample>,
  dialect: SqlDialect,
  expression: SqlFragment,
  select: (expression: string) => string,
): Option.Option<SqlFragment> => {
  const params = [...expression.params]
  const columns: Array<string> = []
  for (const [index, sample] of chosen.entries()) {
    if (Option.isNone(sample.schema)) continue
    if (Option.isNone(sample.column)) return Option.none()
    const column = sample.column.value
    const value = sample.absent ? null : sample.value
    params.push(
      dialect === 'sqlite' && column === 'texts' && value !== null
        ? JSON.stringify(value)
        : bound(value, dialect),
    )
    const at = dialect === 'postgres' ? `$${params.length}` : '?'
    columns.push(`CAST(${at} AS ${columnTypes[dialect][column]}) AS "${fieldKey(index)}"`)
  }
  const row = columns.length === 0 ? '1 AS "one"' : columns.join(', ')
  return Option.some({
    text: `SELECT ${select(expression.text)} AS "v" FROM (SELECT ${row}) AS "row"`,
    params,
  })
}

/** A driver's answer read as a value of the kind evaluation gave: SQLite has no boolean, and holds a list as JSON. */
const decoded = (raw: unknown, like: unknown): unknown => {
  if (raw === null || raw === undefined) return null
  if (typeof like === 'boolean' && (raw === 0 || raw === 1)) return raw === 1
  if (typeof like === 'number' && (typeof raw === 'bigint' || typeof raw === 'string')) {
    return Number(raw)
  }
  if (Array.isArray(like) && typeof raw === 'string') return JSON.parse(raw)
  return raw
}

/** A value as a column gives it back: the driver replaces a lone surrogate in text with U+FFFD. */
const asStored = (value: unknown): unknown =>
  typeof value === 'string'
    ? Node.wellFormed(value)
    : Array.isArray(value)
      ? value.map(asStored)
      : value

interface SqlCheck {
  readonly statement: SqlFragment
  /** Whether the database's answer is evaluation's. */
  readonly agrees: (answer: Result.Result<unknown, unknown>) => boolean
  readonly claim: (answer: Result.Result<unknown, unknown>) => string
}

const shown = (answer: Result.Result<unknown, unknown>): string =>
  Result.match(answer, {
    onSuccess: value => formatVal(value),
    onFailure: error => `the error "${error instanceof Error ? error.message : String(error)}"`,
  })

/**
 * The statements that read `c`'s call in SQL: its value, and for a boolean
 * also whether a `WHERE` holds. A refusal is `NULL` or an error, and holds no
 * `WHERE`. None where the lowering refuses the call or no column holds a field.
 */
const sqlChecks = (
  c: Case,
  dialect: SqlDialect,
  concrete: unknown,
  predicate: boolean,
): ReadonlyArray<SqlCheck> => {
  const expr = wrap<unknown, unknown>(c.call)
  const options = { dialect, rowPrefix: Path.root() }
  const refused = Node.isRefusal(concrete)
  const value = Result.match(toValue(expr, options), {
    onFailure: () => Option.none<SqlFragment>(),
    onSuccess: fragment => statement(c.chosen, dialect, fragment, text => text),
  }).pipe(
    Option.map((each): SqlCheck => ({
      statement: each,
      agrees: answer =>
        refused
          ? Result.isFailure(answer) || decoded(answer.success, concrete) === null
          : Result.isSuccess(answer) &&
            sameAnswer(decoded(answer.success, concrete), asStored(concrete)),
      claim: answer => `the value is ${shown(answer)}, evaluation gave ${formatVal(concrete)}`,
    })),
  )
  if (Option.isNone(value)) return []
  if (!predicate) return [value.value]
  const truth = Result.match(toWhere(wrap<unknown, boolean | null>(c.call), options), {
    onFailure: () => Option.none<SqlFragment>(),
    onSuccess: fragment =>
      statement(c.chosen, dialect, fragment, text => `CASE WHEN ${text} THEN 1 ELSE 0 END`),
  }).pipe(
    Option.map((each): SqlCheck => ({
      statement: each,
      agrees: answer =>
        Result.isFailure(answer) ? refused : (Number(answer.success) === 1) === (concrete === true),
      claim: answer =>
        `as a WHERE it gives ${shown(answer)}, evaluation gave ${formatVal(concrete)}`,
    })),
  )
  return [value.value, ...Option.toArray(truth)]
}

const call = (id: Node.CoreOpId, ...args: ReadonlyArray<Node.Node>): Node.Node =>
  Node.Call({ op: coreOps[id], args })

const lit = (value: unknown): Node.Node => Node.Lit({ value })

const isNull = (node: Node.Node): Node.Node => call('null.isNull', node)

const not = (node: Node.Node): Node.Node => call('bool.not', node)

/** Rules that pin a field to its sample's value, so far as evaluation holds them of it. */
const pins = (path: Node.Node, sample: Sample): ReadonlyArray<Node.Node> => {
  const value = sample.value
  if (sample.absent || value === null) return [isNull(path)]
  if (!Array.isArray(value)) return [call('eq.is', path, lit(value))]
  return [
    call('eq.is', call('arr.count', path), lit(value.length)),
    ...value.flatMap(each => (typeof each === 'string' ? [call('arr.has', path, lit(each))] : [])),
  ]
}

/** A claim of the call that evaluation refutes: that it is not what evaluation gave. */
const refuted = (node: Node.Node, concrete: unknown): Node.Node => {
  if (Node.isRefusal(concrete)) return call('bool.or', isNull(node), not(isNull(node)))
  if (concrete === null) return not(isNull(node))
  if (Array.isArray(concrete)) {
    return not(call('eq.is', call('arr.count', node), lit(concrete.length)))
  }
  return not(call('eq.is', node, lit(concrete)))
}

/**
 * The solver's problem for `c`: its fields pinned to their values and a claim
 * evaluation refutes there. Every pin and rule holds of the environment and
 * the claim does not, so a proof of the claim is wrong. None where the claim
 * cannot be written so that evaluation refutes it.
 */
const solverProblem = (
  c: Case,
  concrete: unknown,
): Option.Option<{ readonly given: ReadonlyArray<Node.Node>; readonly goal: Node.Node }> => {
  const goal = refuted(c.call, concrete)
  if (holdsOf(goal, c.env) || !Schema.is(c.schema)(c.env)) return Option.none()
  const given = c.chosen
    .flatMap((sample, index) => (Option.isSome(sample.schema) ? pins(c.args[index]!, sample) : []))
    .filter(pin => holdsOf(pin, c.env))
  return Option.some({ given, goal })
}

/** `items` in an order drawn by `seed`. */
const shuffled = <A>(items: ReadonlyArray<A>, seed: number): ReadonlyArray<A> => {
  const random = generator(seed)
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[out[i], out[j]] = [out[j]!, out[i]!]
  }
  return out
}

/**
 * Hold one operator's SQL lowerings and the solver to evaluation over the
 * awkward operands `checkOpSoundness` draws, at most `samples` choices of
 * them for each reader. A SQL reader runs the call's value and, for a
 * boolean, a `WHERE`: each must be what evaluation gave, a refusal `NULL` or
 * an error. The solver is given the fields pinned to their values and a claim
 * evaluation refutes; proving it fails the check. A lowering may refuse a
 * call and the solver may leave one undecided: neither counts as an answer.
 */
export const checkOpLowerings = async (
  op: Node.Op,
  options: LoweringOptions,
): Promise<LoweringReport> => {
  const seed = options.seed ?? 1
  const cap = options.samples ?? 24
  const drawn = shuffled(cases(op), seed).map(c => ({ c, concrete: evalNode(c.call, c.env) }))
  const checks = tally(op.id)

  for (const runner of options.sql ?? []) {
    const planned = drawn
      .map(({ c, concrete }) => ({
        c,
        reads: sqlChecks(c, runner.dialect, concrete, op.returns === 'boolean'),
      }))
      .filter(({ reads }) => reads.length > 0)
      .slice(0, cap)
    const flat = planned.flatMap(({ c, reads }) => reads.map(check => ({ c, check })))
    const answers = await runner.evaluate(flat.map(({ check }) => check.statement))
    flat.forEach(({ c, check }, index) => {
      const answer = answers[index] ?? Result.fail('no answer')
      checks.expect(runner.dialect, c.chosen, check.agrees(answer), check.claim(answer))
    })
  }

  const solver = options.solver
  if (solver !== undefined) {
    const planned = drawn
      .flatMap(({ c, concrete }) =>
        Option.toArray(
          Option.map(solverProblem(c, concrete), problem => ({ c, concrete, problem })),
        ),
      )
      .slice(0, cap)
    for (const { c, concrete, problem } of planned) {
      const { verdict } = await Effect.runPromise(
        refute(
          [[[], c.schema]],
          problem.given,
          [problem.goal],
          { timeoutMs: options.timeoutMs ?? 2_000 },
          env => !holdsOf(problem.goal, env),
        ).pipe(Effect.provideService(Solver, solver)),
      )
      if (Verdict.isUnknown(verdict)) continue
      checks.expect(
        'solver',
        c.chosen,
        !Verdict.isTrue(verdict),
        Node.isRefusal(concrete)
          ? `it proves the call answers, where evaluation gave ${formatVal(concrete)}`
          : `it proves the call is not ${formatVal(concrete)}, which evaluation gave`,
      )
    }
  }

  return { ...checks.report(), seed }
}

/** `checkOpLowerings` of every primitive, one after another. */
export const checkAllLowerings = async (
  options: LoweringOptions,
): Promise<ReadonlyArray<LoweringReport>> => {
  const reports: Array<LoweringReport> = []
  for (const op of Object.values(coreOps)) reports.push(await checkOpLowerings(op, options))
  return reports
}
