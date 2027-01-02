/**
 * The readers outside the process held to evaluation's answer, for
 * `@doeixd/metakit/conformance`: the SQL lowerings, run on a database through
 * a runner the caller passes, and the solver, which must never prove a claim
 * evaluation refutes, nor that no environment keeps one evaluation keeps.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { givenBound } from './givenBound.js'
import { coreOps, evalNode } from './build.js'
import {
  cases,
  fieldKey,
  tally,
  type Case,
  type Column,
  type Expect,
  type OpReport,
  type Sample,
} from './conformanceSamples.js'
import * as Node from './node.js'
import { formatVal } from './operationChecksSamples.js'
import { wrap } from './ops/core.js'
import { sameAnswer } from './ops/sameAnswer.js'
import * as Path from './path.js'
import { Solver, type SolverBackend } from './prove.js'
import { holdsOf, refute } from './prove/readers.js'
import { toValue, toWhere, type SqlDialect, type SqlFragment, type SqlParam } from './sql.js'
import { bound } from './sqlRender.js'
import { asParam } from './sqlText.js'
import { generator } from './temporalWalk.js'
import * as Verdict from './verdict.js'

/**
 * A statement a `SqlRunner` runs: a lowered expression selected over one row
 * of sample values, a null among them bound as one (`CAST(? AS …)`).
 */
export interface SqlStatement {
  readonly text: string
  readonly params: ReadonlyArray<SqlParam | null>
}

/**
 * Runs statements on one database. Each selects one row of one column, `v`;
 * the runner gives its value as the driver returns it, or the error the
 * database raised. A SQLite batch also checks that the database stores UTF-8.
 */
export interface SqlRunner {
  readonly dialect: SqlDialect
  readonly evaluate: (
    statements: ReadonlyArray<SqlStatement>,
  ) => Promise<ReadonlyArray<Result.Result<unknown, unknown>>>
}

export interface LoweringOptions {
  readonly sql?: ReadonlyArray<SqlRunner>
  /** The solver to hold to evaluation, such as the backend `Prove.Solver` holds. */
  readonly solver?: SolverBackend
  /**
   * At most this many operand choices per reader and operator, drawn by
   * `seed`, and for the solver this many for each of its two problems. Default 24. Z3 opens a context for each choice and frees it only
   * when the JavaScript heap is collected, so about 200 choices in one process
   * can fill its 2 GB: give the solver a few per operator across all 50.
   */
  readonly samples?: number
  /** Default 1. */
  readonly seed?: number
  /** How long the solver may spend on one choice, in milliseconds. Default 2,000. */
  readonly timeoutMs?: number
}

/**
 * `checkedBy` counts, for a SQL reader, the statements of the choices it
 * lowered and whose fields a column holds; for the solver, the choices it
 * decided. A reader asked for that compared none is in `uncompared` with the
 * reason, and the report is not `ok`: the readers beside it say nothing of it.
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
): Option.Option<SqlStatement> => {
  const params: Array<SqlParam | null> = [...expression.params]
  const columns: Array<string> = []
  for (const [index, sample] of chosen.entries()) {
    if (Option.isNone(sample.schema)) continue
    if (Option.isNone(sample.column)) return Option.none()
    const column = sample.column.value
    const value = sample.absent ? null : sample.value
    if (value === null) params.push(null)
    else if (dialect === 'sqlite' && column === 'texts') params.push(JSON.stringify(value))
    else params.push(asParam(bound(value, dialect)))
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
  readonly statement: SqlStatement
  /** Whether the database's answer is evaluation's. */
  readonly agrees: (answer: Result.Result<unknown, unknown>) => boolean
  readonly claim: (answer: Result.Result<unknown, unknown>) => string
  /** The read its answer is counted for. */
  readonly expect: Expect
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
  reads: { readonly value: Expect; readonly where: Option.Option<Expect> },
): ReadonlyArray<SqlCheck> => {
  const expr = wrap<unknown, unknown>(c.call)
  const options = { dialect, rowPrefix: Path.root() }
  const refused = Node.isRefusal(concrete)
  const value = Result.match(toValue(expr, options), {
    onFailure: () => Option.none<SqlStatement>(),
    onSuccess: fragment => statement(c.chosen, dialect, fragment, text => text),
  }).pipe(
    Option.map((each): SqlCheck => ({
      statement: each,
      expect: reads.value,
      agrees: answer =>
        refused
          ? Result.isFailure(answer) || decoded(answer.success, concrete) === null
          : Result.isSuccess(answer) &&
            sameAnswer(decoded(answer.success, concrete), asStored(concrete)),
      claim: answer => `the value is ${shown(answer)}, evaluation gave ${formatVal(concrete)}`,
    })),
  )
  if (Option.isNone(value)) return []
  if (Option.isNone(reads.where)) return [value.value]
  const where = reads.where.value
  const truth = Result.match(toWhere(wrap<unknown, boolean | null>(c.call), options), {
    onFailure: () => Option.none<SqlStatement>(),
    onSuccess: fragment =>
      statement(c.chosen, dialect, fragment, text => `CASE WHEN ${text} THEN 1 ELSE 0 END`),
  }).pipe(
    Option.map((each): SqlCheck => ({
      statement: each,
      expect: where,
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

/** A claim of the call that evaluation keeps: that it is what evaluation gave. None for a refusal. */
const kept = (node: Node.Node, concrete: unknown): Option.Option<Node.Node> => {
  if (Node.isRefusal(concrete)) return Option.none()
  if (concrete === null) return Option.some(isNull(node))
  if (Array.isArray(concrete)) {
    return Option.some(call('eq.is', call('arr.count', node), lit(concrete.length)))
  }
  return Option.some(call('eq.is', node, lit(concrete)))
}

/** A claim of the call that evaluation refutes: that it is not what evaluation gave. */
const refuted = (node: Node.Node, concrete: unknown): Node.Node =>
  Option.match(kept(node, concrete), {
    onNone: () => call('bool.or', isNull(node), not(isNull(node))),
    onSome: not,
  })

interface SolverProblem {
  readonly given: ReadonlyArray<Node.Node>
  readonly goal: Node.Node
}

/**
 * The solver's problems for `c`, its fields pinned to their values; every pin
 * and rule holds of the environment. `refuting`: a claim evaluation refutes
 * there, so a proof of it is wrong. `keeping`: a claim evaluation keeps there,
 * given beside the pins, and the goal `false`, so a proof says no environment
 * keeps them where this one does: the solver read the call as refused or null
 * where evaluation answers. A call read as refused fails every goal, so only
 * a hypothesis shows that. Each is none where its claim cannot be written so.
 */
const solverProblems = (
  c: Case,
  concrete: unknown,
): {
  readonly refuting: Option.Option<SolverProblem>
  readonly keeping: Option.Option<SolverProblem>
} => {
  if (!Schema.is(c.schema)(c.env)) return { refuting: Option.none(), keeping: Option.none() }
  const pinned = c.chosen
    .flatMap((sample, index) => (Option.isSome(sample.schema) ? pins(c.args[index]!, sample) : []))
    .filter(pin => holdsOf(pin, c.env))
  const goal = refuted(c.call, concrete)
  return {
    refuting: holdsOf(goal, c.env) ? Option.none() : Option.some({ given: pinned, goal }),
    keeping: Option.map(
      Option.filter(kept(c.call, concrete), claim => holdsOf(claim, c.env)),
      claim => ({ given: [...pinned, claim], goal: lit(false) }),
    ),
  }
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
 * evaluation refutes; proving it fails the check. It is also given, beside the
 * pins, the claim that the call is what evaluation gave, and must not prove
 * that nothing keeps them. A lowering may refuse a call and the solver may
 * leave one undecided: neither counts as an answer, and a reader that gave
 * none at all leaves the report not `ok`.
 */
export const checkOpLowerings = async (
  op: Node.Op,
  options: LoweringOptions,
): Promise<LoweringReport> => {
  const seed = options.seed ?? 1
  const cap = givenBound('samples', options.samples ?? 24)
  const drawn = shuffled(cases(op), seed).map(c => ({ c, concrete: evalNode(c.call, c.env) }))
  const checks = tally(op.id)

  for (const runner of options.sql ?? []) {
    const { dialect } = runner
    let reason = 'it refuses every choice of operands, or no column holds them'
    const ask = (reads: string): Expect => checks.ask({ reader: dialect, reads }, () => reason)
    const reads = {
      value: ask('the value'),
      where: op.returns === 'boolean' ? Option.some(ask('whether a WHERE holds')) : Option.none(),
    }
    const planned = drawn
      .map(({ c, concrete }) => ({
        c,
        checked: sqlChecks(c, dialect, concrete, reads),
      }))
      .filter(({ checked }) => checked.length > 0)
      .slice(0, cap)
    const flat = planned.flatMap(({ c, checked }) => checked.map(check => ({ c, check })))
    if (flat.length === 0) continue
    const statements = flat.map(({ check }) => check.statement)
    // SQLite converts U+FFFE and U+FFFF to U+FFFD in a UTF-16 database, even
    // before comparison. Check the same batch without counting it as a sample.
    if (dialect === 'sqlite') {
      statements.push({
        text: "SELECT CASE WHEN CAST(? AS BLOB) = x'efbfbdefbfbeefbfbf' THEN 'UTF-8' END AS v",
        params: ['\ufffd\ufffe\uffff'],
      })
    }
    const answers = await runner.evaluate(statements)
    if (dialect === 'sqlite') {
      const probe = answers[flat.length]
      if (probe === undefined || Result.isFailure(probe) || probe.success !== 'UTF-8') {
        reason = 'SQLite requires a UTF-8 database and a driver that preserves its text'
        continue
      }
    }
    flat.forEach(({ c, check }, index) => {
      const answer = answers[index] ?? Result.fail('no answer')
      check.expect(c.chosen, check.agrees(answer), check.claim(answer))
    })
  }

  const solver = options.solver
  if (solver !== undefined) {
    const problems = drawn.map(({ c, concrete }) => ({
      c,
      concrete,
      ...solverProblems(c, concrete),
    }))
    const ask = (reads: string): Expect =>
      checks.ask(
        { reader: 'solver', reads },
        () => 'no such claim could be put to it, or it left each undecided',
      )
    const refuting = ask('a claim evaluation refutes')
    const keeping = ask('a claim evaluation keeps')
    const planned = [
      ...problems
        .flatMap(({ c, concrete, refuting: asked }) =>
          Option.toArray(
            Option.map(asked, problem => ({
              c,
              problem,
              expect: refuting,
              claim: Node.isRefusal(concrete)
                ? `it proves the call answers, where evaluation gave ${formatVal(concrete)}`
                : `it proves the call is not ${formatVal(concrete)}, which evaluation gave`,
            })),
          ),
        )
        .slice(0, cap),
      ...problems
        .flatMap(({ c, concrete, keeping: asked }) =>
          Option.toArray(
            Option.map(asked, problem => ({
              c,
              problem,
              expect: keeping,
              claim: `it proves no environment gives ${formatVal(concrete)}, which evaluation gave`,
            })),
          ),
        )
        .slice(0, cap),
    ]
    for (const { c, problem, expect, claim } of planned) {
      const { verdict, unread } = await Effect.runPromise(
        refute(
          [[[], c.schema]],
          problem.given,
          [problem.goal],
          { timeoutMs: options.timeoutMs ?? 2_000 },
          env => !holdsOf(problem.goal, env),
        ).pipe(Effect.provideService(Solver, solver)),
      )
      // A counterexample found without the claim says nothing of how the solver reads the call.
      if (Verdict.isUnknown(verdict) || unread === true) continue
      expect(c.chosen, !Verdict.isTrue(verdict), claim)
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
