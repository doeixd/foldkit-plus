/**
 * Every reader of a term, asked of every small term of a family at every
 * environment of a scope, against the reference (`Expr.evalResult`) through
 * the referee (`sameAnswer`, W12 item 78 (c)): W12 item 74 (e) for the seam
 * map's rows a value's read forms, refusal and its order, and numeric and
 * text portability (`support/smallTerms.ts`). A value must be the
 * reference's, and a refusal its refusal by reason and place (`applying`'s
 * name). The readers:
 *
 * - the loaded term (`Interpreter.prepare`), as built and as a page receives
 *   it as JSON (`Artifact.encodeExpr`, `decodeExpr`);
 * - `Compile.expr`, handed each environment in its held form (`plainLiteral`);
 * - `Expr.residualize` with nothing, the first field and everything known,
 *   the residual evaluated at the environment;
 * - `Expr.judge` of a boolean term with the same three: a `True` must be
 *   true, a `False` false or null, or refused for its witness's reason;
 * - `Abstract.checkInvariant` and `Prove.invariant` of the term (a boolean)
 *   or of "it has a value": each `True` replayed at every environment in the
 *   domain of an answer (`covers`), each `False` at its witness;
 * - SQLite and Postgres (`Sql.toValue`, and `Sql.toWhere` of a boolean) on a
 *   table of the environments whose fields a column holds as a scalar, each
 *   row one the column gives back as it was written: a refusal is NULL or an
 *   error (`Sql.toValue`'s promise), a value the reference's as a column
 *   holds it.
 *
 * Outside the domain of an answer a reader is held only where evaluation
 * refuses the value by the domain's own name, at the read (`semantics.md`,
 * "What a reader's answer covers"); every other run there is counted as
 * excluded.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Effect, Option, Result, Schema, SchemaAST, Struct } from 'effect'
import { Path, Expr, Node, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Artifact from '@doeixd/metakit/artifact'
import { coreOps } from '@doeixd/metakit/build'
import * as Compile from '@doeixd/metakit/compile'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'
import { covers } from '../../src/abstract/domain.js'
import { EITHER_OPTION } from '../../src/logicalWalk.js'
import { sameAnswer } from '../../src/ops/sameAnswer.js'
import { optionInner, root } from '../../src/path.js'
import {
  answered,
  attempt,
  bump,
  compare,
  expectAgreement,
  tally,
  toHeldOptions,
  type Answer,
  type Floors,
  type Known,
  type Scope,
  type Tally,
} from './smallAgreement.js'
import { smallValues } from './smallMachines.js'
import { scalarColumn, type Family, type SmallTerm } from './smallTerms.js'
import { named } from './witness.js'

type Env = Readonly<Record<string, unknown>>

/**
 * The readers of a term this asks, each by the name its findings carry, in the
 * parts a long sweep is split into: one test file asks one part, so they run at
 * once, and each part still finds its readers' known cases and an answer of each.
 */
export const termReaders = {
  evaluators: ['loaded, prepared', 'loaded, received', 'Compile.expr', 'residualize', 'judge'],
  provers: ['Abstract.checkInvariant', 'Prove.invariant'],
  databases: ['SQLite', 'Postgres'],
} as const

export type TermReaders = keyof typeof termReaders

/** Every part, for a sweep one file runs whole. */
export const everyReader = Struct.keys(termReaders)

/** How long the solver may spend on one goal: short on every push, the slice's two seconds nightly. */
export interface TermScope extends Scope {
  readonly proveMs: number
}

/** The reference's answer: a value, null, or the `Node.Refusal`. */
const reference = (node: Node.Node, env: unknown): unknown =>
  Result.merge(Expr.evalResult(Expr.fromNode<unknown, unknown>(node), env))

const value = (answer: unknown): Answer => ({ kind: 'value', value: answer })

/** A claim a reader made that the reference does not keep, as the answer it gave. */
const claimed = (claim: string): Answer => ({ kind: 'refused', why: claim })

const isRecord = (each: unknown): each is Env =>
  typeof each === 'object' && each !== null && !Array.isArray(each) && !Option.isOption(each)

const reasons: ReadonlyArray<Node.Refusal['reason']> = [
  'unsafe-integer',
  'non-finite',
  'ill-typed',
  'unmatched',
  'unportable',
  'unsupported',
  'failed',
  'duplicate-key',
  'ambiguous',
]

/** A compiled term's answer as evaluation gives it: the value, or its refusal as a `Node.Refusal`; a reason evaluation has no name for agrees with nothing. */
const fromCompiled = (outcome: ReturnType<Compile.Evaluation<unknown, unknown>>): Answer => {
  if (outcome.ok) return value(outcome.value)
  // Counted as declined, not skipped: evaluation answers here (`semantics.md`, where a page may decline).
  if (outcome.refusal.detail.includes(EITHER_OPTION))
    return { kind: 'declined', why: outcome.refusal.detail }
  const reason = reasons.find(each => each === outcome.refusal.reason)
  return value(
    reason === undefined
      ? `an unnamed refusal: ${outcome.refusal.reason}`
      : new Node.Refusal({ reason, at: outcome.refusal.at, detail: outcome.refusal.detail }),
  )
}

/**
 * The goals the provers are asked of a term: a boolean as itself, and that
 * the term has a value, which null or a refusal anywhere in the domain makes
 * false (so a True also claims the term cannot refuse).
 */
const goalsOf = (each: SmallTerm): ReadonlyArray<Node.Node> => [
  ...(each.predicate ? [each.node] : []),
  Node.Call({
    op: coreOps['bool.not'],
    args: [Node.Call({ op: coreOps['null.isNull'], args: [each.node] })],
  }),
]

// ---------------------------------------------------------------------------
// SQL: a table of the environments whose fields a column holds.

type Dialect = 'sqlite' | 'postgres'
type ColumnKind = 'integer' | 'real' | 'text' | 'boolean'

interface Column {
  readonly segments: ReadonlyArray<string>
  readonly kind: ColumnKind
}

interface Row {
  readonly id: number
  readonly env: Env
}

const sqlTypes: Readonly<Record<Dialect, Readonly<Record<ColumnKind, string>>>> = {
  sqlite: { integer: 'INTEGER', real: 'REAL', text: 'TEXT', boolean: 'INTEGER' },
  postgres: { integer: 'BIGINT', real: 'DOUBLE PRECISION', text: 'TEXT', boolean: 'BOOLEAN' },
}

const present = (ast: SchemaAST.Union): ReadonlyArray<SchemaAST.AST> =>
  ast.types.filter(member => !SchemaAST.isNull(member) && !SchemaAST.isUndefined(member))

/** The struct inside `ast`'s absence forms, if it is one. */
const structIn = (ast: SchemaAST.AST): Option.Option<SchemaAST.Objects> => {
  const inner = optionInner(ast)
  if (Option.isSome(inner)) return structIn(inner.value)
  if (SchemaAST.isUnion(ast)) {
    const members = present(ast)
    return members.length === 1 ? structIn(members[0]!) : Option.none()
  }
  return SchemaAST.isObjects(ast) && ast.indexSignatures.length === 0
    ? Option.some(ast)
    : Option.none()
}

/** Every scalar leaf of `ast` as a column named by its path, or none where a leaf is no scalar. */
const columnsOf = (
  ast: SchemaAST.AST,
  at: ReadonlyArray<string>,
): Option.Option<ReadonlyArray<Column>> => {
  if (SchemaAST.isUnion(ast) && present(ast).every(SchemaAST.isLiteral))
    return Option.some([{ segments: at, kind: 'text' }])
  const scalar = scalarColumn(ast)
  if (Option.isSome(scalar)) return Option.some([{ segments: at, kind: scalar.value }])
  return Option.flatMap(structIn(ast), struct => {
    const out: Array<Column> = []
    for (const prop of struct.propertySignatures) {
      if (typeof prop.name !== 'string') return Option.none()
      const inner = columnsOf(prop.type, [...at, prop.name])
      if (Option.isNone(inner)) return Option.none()
      out.push(...inner.value)
    }
    return Option.some(out)
  })
}

/** What a place holds as a column: every absence as NULL, an `Option` by what it holds. */
const cellAt = (env: unknown, segments: ReadonlyArray<string>, dialect: Dialect): unknown => {
  let at: unknown = env
  for (const segment of segments) {
    if (Option.isOption(at)) at = Option.getOrNull(at)
    at = typeof at === 'object' && at !== null ? Reflect.get(at, segment) : null
  }
  if (Option.isOption(at)) at = Option.getOrNull(at)
  if (at === undefined || at === null) return null
  if (typeof at === 'boolean' && dialect === 'sqlite') return at ? 1 : 0
  return at
}

/** A driver's answer as evaluation's kind: SQLite has no boolean, Postgres gives a bigint. */
const decoded = (raw: unknown, like: unknown): unknown => {
  if (raw === null || raw === undefined) return null
  if (typeof like === 'boolean' && (raw === 0 || raw === 1)) return raw === 1
  if (typeof like === 'number' && (typeof raw === 'bigint' || typeof raw === 'string'))
    return Number(raw)
  return raw
}

/** A value as a column gives it back: the driver replaces a lone surrogate with U+FFFD. */
const asStored = (answer: unknown): unknown =>
  typeof answer === 'string' ? Node.wellFormed(answer) : answer

/** One database: runs a statement and gives its rows, or throws the error it raised. */
interface Database {
  readonly dialect: Dialect
  readonly reader: string
  readonly run: (text: string, params: ReadonlyArray<unknown>) => Promise<ReadonlyArray<Env>>
}

const isParam = (each: unknown): each is SQLInputValue =>
  each === null ||
  typeof each === 'number' ||
  typeof each === 'string' ||
  typeof each === 'bigint' ||
  each instanceof Uint8Array

const utf8 = new TextDecoder('utf-8', { ignoreBOM: true })

/** A text column as SQLite holds it, read as its bytes (`wholeRows`); every other value as it is. */
const wholeText = (cell: unknown): unknown =>
  cell instanceof Uint8Array ? utf8.decode(cell) : cell

/**
 * The rows `text` gives, each text whole. `node:sqlite` cuts a text at its
 * first NUL on Node 22 and 24, and gives it whole on Node 26: `a\0b` reads as
 * `a`, a row that holds one looks like a row the table did not keep, and no
 * term is asked of it. So a text leaves SQLite as its bytes.
 */
const wholeRows = (
  db: DatabaseSync,
  text: string,
  params: ReadonlyArray<SQLInputValue>,
): ReadonlyArray<Env> => {
  const names = db
    .prepare(text)
    .columns()
    .map(column => `"${column.name}"`)
  if (names.length === 0) return db.prepare(text).all(...params)
  const bytes = names.map(
    name =>
      `CASE typeof(${name}) WHEN 'text' THEN CAST(${name} AS BLOB) ELSE ${name} END AS ${name}`,
  )
  return db
    .prepare(`WITH "given" AS MATERIALIZED (${text}) SELECT ${bytes.join(', ')} FROM "given"`)
    .all(...params)
    .map(row =>
      Object.fromEntries(Object.entries(row).map(([key, cell]) => [key, wholeText(cell)])),
    )
}

/** The two databases, opened once per test file and closed by `close`. */
export const openDatabases = async (): Promise<{
  readonly databases: ReadonlyArray<Database>
  readonly close: () => Promise<void>
}> => {
  const lite = new DatabaseSync(':memory:')
  const pg = await PGlite.create()
  return {
    databases: [
      {
        dialect: 'sqlite',
        reader: 'SQLite',
        run: async (text, params) => {
          if (!params.every(isParam))
            throw new Error(`a parameter SQLite cannot bind: ${String(params)}`)
          return wholeRows(lite, text, params)
        },
      },
      {
        dialect: 'postgres',
        reader: 'Postgres',
        run: async (text, params) => (await pg.query<Env>(text, [...params])).rows,
      },
    ],
    close: async () => {
      lite.close()
      await pg.close()
    },
  }
}

/** Inserts each environment as a row and keeps those the table gives back as written: the rows a column holds. */
const table = async (
  db: Database,
  columns: ReadonlyArray<Column>,
  envs: ReadonlyArray<Env>,
): Promise<ReadonlyArray<Row>> => {
  const names = columns.map(column => column.segments.join('_'))
  await db.run('DROP TABLE IF EXISTS "t"', [])
  await db.run(
    `CREATE TABLE "t" ("id" INTEGER PRIMARY KEY, ${columns.map((c, at) => `"${names[at]}" ${sqlTypes[db.dialect][c.kind]}`).join(', ')})${db.dialect === 'sqlite' ? ' STRICT' : ''}`,
    [],
  )
  const marks = names.map((_, at) => (db.dialect === 'sqlite' ? '?' : `$${at + 2}`)).join(', ')
  const held: Array<Row> = []
  for (const [id, env] of envs.entries()) {
    const cells = columns.map(column => cellAt(env, column.segments, db.dialect))
    try {
      await db.run(`INSERT INTO "t" VALUES (${db.dialect === 'sqlite' ? '?' : '$1'}, ${marks})`, [
        id,
        ...cells,
      ])
    } catch {
      continue
    }
    const [back] = await db.run(`SELECT * FROM "t" WHERE "id" = ${id}`, [])
    if (names.every((name, at) => sameAnswer(decoded(back?.[name], cells[at]), cells[at])))
      held.push({ id, env })
    else await db.run(`DELETE FROM "t" WHERE "id" = ${id}`, [])
  }
  return held
}

/** A statement's rows for each id, or, where the whole raised an error, each row's own rows or error. */
const perRow = async (
  db: Database,
  select: (where: string) => string,
  params: ReadonlyArray<unknown>,
  ids: ReadonlyArray<number>,
): Promise<ReadonlyMap<number, Result.Result<ReadonlyArray<Env>, unknown>>> => {
  const out = new Map<number, Result.Result<ReadonlyArray<Env>, unknown>>()
  try {
    const rows = await db.run(select(''), params)
    for (const id of ids) out.set(id, Result.succeed(rows.filter(row => Number(row['id']) === id)))
  } catch {
    for (const id of ids) {
      try {
        out.set(id, Result.succeed(await db.run(select(`"id" = ${id}`), params)))
      } catch (error) {
        out.set(id, Result.fail(error))
      }
    }
  }
  return out
}

/** SQL of one term over the family's table: its value, and for a boolean the rows a `WHERE` keeps. */
const askSql = async (
  result: Tally,
  db: Database,
  label: string,
  each: SmallTerm,
  rows: ReadonlyArray<Row>,
): Promise<void> => {
  const expr = Expr.fromNode<unknown, unknown>(each.node)
  const options = { dialect: db.dialect, rowPrefix: root<unknown>() }
  const ids = rows.map(row => row.id)
  const found = (env: Env, want: unknown, got: Answer) =>
    compare(result, { reader: db.reader, label, at: env, admitted: true, want: value(want), got })
  const lowered = Sql.toValue(expr, options)
  if (Result.isFailure(lowered)) bump(result.declines, db.reader)
  else {
    const values = await perRow(
      db,
      where =>
        `SELECT "id", (${lowered.success.text}) AS "v" FROM "t"${where === '' ? '' : ` WHERE ${where}`} ORDER BY "id"`,
      lowered.success.params,
      ids,
    )
    for (const { id, env } of rows) {
      const want = reference(each.written ?? each.node, env)
      // A record or a list is no value a scalar column gives back.
      if (!Node.isRefusal(want) && typeof want === 'object' && want !== null) continue
      const got = values.get(id) ?? Result.fail('no answer')
      const raw = Result.isSuccess(got) ? got.success[0]?.['v'] : undefined
      found(
        env,
        Node.isRefusal(want) ? want : asStored(want),
        Result.isFailure(got)
          ? Node.isRefusal(want)
            ? value(want)
            : claimed(`an error: ${String(got.failure)}`)
          : Node.isRefusal(want) && raw === null
            ? value(want)
            : value(decoded(raw, want)),
      )
    }
  }
  if (!each.predicate) return
  const truth = Sql.toWhere(Expr.fromNode<unknown, boolean | null>(each.node), options)
  if (Result.isFailure(truth)) {
    bump(result.declines, db.reader)
    return
  }
  const kept = await perRow(
    db,
    where =>
      `SELECT "id" FROM "t" WHERE (${truth.success.text})${where === '' ? '' : ` AND ${where}`} ORDER BY "id"`,
    truth.success.params,
    ids,
  )
  for (const { id, env } of rows) {
    const want = reference(each.written ?? each.node, env)
    const got = kept.get(id) ?? Result.fail('no answer')
    const holds = Result.isSuccess(got) && got.success.length > 0
    // A refused or null predicate holds no row; an error stands for a refusal only.
    const agreesHere = Result.isFailure(got) ? Node.isRefusal(want) : holds === (want === true)
    found(
      env,
      want,
      agreesHere
        ? value(want)
        : claimed(
            Result.isFailure(got)
              ? 'a WHERE raised an error'
              : `a WHERE ${holds ? 'kept' : 'dropped'} the row`,
          ),
    )
  }
}

// ---------------------------------------------------------------------------
// One family, every reader.

/** A prover's verdict replayed: a `True` at every environment in the domain, a `False` at its witness. */
const replay = (
  result: Tally,
  reader: string,
  label: string,
  goal: Node.Node,
  verdict: Verdict.Verdict<unknown>,
  covered: ReadonlyArray<Env>,
  inDomain: (each: unknown) => boolean,
): void => {
  const found = (env: unknown, why: string) =>
    result.found.push({
      reader,
      label,
      at: env,
      admitted: true,
      want: value(reference(goal, env)),
      got: claimed(why),
    })
  if (Verdict.isTrue(verdict)) {
    for (const env of covered) {
      bump(result.answers, reader)
      if (reference(goal, env) !== true) found(env, 'True: the goal holds at every environment')
    }
    return
  }
  if (
    Verdict.isFalse(verdict) &&
    Option.isSome(verdict.witness) &&
    isRecord(verdict.witness.value)
  ) {
    const env = named(verdict.witness.value)
    bump(result.answers, reader)
    if (!inDomain(env)) found(env, 'False: this witness is in the domain')
    else if (reference(goal, env) === true) found(env, 'False: the goal fails at this witness')
    return
  }
  bump(result.declines, reader)
}

/** Asks the loaded, compiled, residual and judged forms of one term at every environment, against the reference. */
const askEvaluators = async (
  result: Tally,
  family: Family,
  each: SmallTerm,
  label: string,
  envs: ReadonlyArray<Env>,
  inDomain: (each: unknown) => boolean,
): Promise<void> => {
  const isAdmitted = Schema.is(family.env)
  const first = Object.keys(family.env.fields)[0]
  const expr = Expr.fromNode<unknown, unknown>(each.node)
  const found = (reader: string, env: Env, want: unknown, got: Answer) =>
    compare(
      result,
      { reader, label, at: env, admitted: isAdmitted(env), want: value(want), got },
      !inDomain(env),
    )

  // The loaded term, as built and as received as JSON.
  const prepare = (made: Expr.Expr<unknown, unknown>) =>
    Effect.runPromise(Effect.result(Interpreter.prepare(made)))
  const receive = async () => {
    const encoded = await Effect.runPromise(Effect.result(Artifact.encodeExpr(expr)))
    if (Result.isFailure(encoded)) return Result.fail(encoded.failure)
    const decoded = await Effect.runPromise(
      Effect.result(
        Artifact.decodeExpr(JSON.parse(JSON.stringify(encoded.success)), {
          env: family.env.fields,
          result: Schema.Unknown,
        }),
      ),
    )
    if (Result.isFailure(decoded)) return Result.fail(decoded.failure)
    return prepare(Expr.fromNode(Path.nodeOf(decoded.success)))
  }
  const loaded = [
    ['loaded, prepared', await prepare(expr)],
    ['loaded, received', await receive()],
  ] as const
  for (const [reader, made] of loaded) if (Result.isFailure(made)) bump(result.declines, reader)

  // The compiled term, and what nothing known leaves.
  const compiled = attempt(() => Compile.expr(expr))
  if (Result.isFailure(compiled)) bump(result.declines, 'Compile.expr')
  const nothingKnown = Expr.residualize(expr, {})

  for (const env of envs) {
    result.runs++
    const want = reference(each.written ?? each.node, env)
    const inside = inDomain(env)
    if (!inside && !(Node.isRefusal(want) && want.at === 'path')) {
      result.excluded++
      continue
    }
    for (const [reader, made] of loaded)
      if (Result.isSuccess(made))
        found(
          reader,
          env,
          want,
          answered(() => value(made.success.evaluateSync(env))),
        )

    // A page holds an `Option` only where its Schema declares one.
    if (Result.isSuccess(compiled) && (toHeldOptions(env) === env || inside))
      found(
        'Compile.expr',
        env,
        Node.isRefusal(want) ? want : toHeldOptions(want),
        answered(() => fromCompiled(compiled.success(toHeldOptions(env)))),
      )
    else if (Result.isSuccess(compiled)) bump(result.declines, 'Compile.expr')

    const partials: ReadonlyArray<readonly [string, Env]> = [
      ['nothing', {}],
      // A key the environment leaves out is not known to be anything.
      ...(first === undefined || !Object.hasOwn(env, first)
        ? []
        : [[first, { [first]: env[first] }] as const]),
      ['everything', env],
    ]
    for (const [known, partial] of partials) {
      const residual = known === 'nothing' ? nothingKnown : Expr.residualize(expr, partial)
      found(
        'residualize',
        env,
        want,
        answered(() => value(reference(Path.nodeOf(residual), env))),
      )
      if (!each.predicate) continue
      const verdict = Expr.judge(Expr.fromNode<unknown, boolean | null>(each.node), partial)
      if (Verdict.isUnknown(verdict)) {
        bump(result.declines, 'judge')
        continue
      }
      const holds = Verdict.isTrue(verdict)
        ? want === true
        : Option.match(verdict.witness, {
            onNone: () => want === false || want === null,
            onSome: refusal => sameAnswer(refusal, want),
          })
      found(
        'judge',
        env,
        want,
        holds ? value(want) : claimed(`${verdict._tag} with ${known} known`),
      )
    }
  }
}

/** Replays each verdict of the provers on one term: a True at every environment in the domain, a False at its witness. */
const askProvers = async (
  result: Tally,
  family: Family,
  each: SmallTerm,
  label: string,
  scope: TermScope,
  covered: ReadonlyArray<Env>,
  inDomain: (each: unknown) => boolean,
): Promise<void> => {
  for (const goal of goalsOf(each)) {
    const goalExpr = Expr.fromNode<unknown, boolean | null>(goal)
    replay(
      result,
      'Abstract.checkInvariant',
      label,
      goal,
      Abstract.checkInvariant(family.env, goalExpr),
      covered,
      inDomain,
    )
    replay(
      result,
      'Prove.invariant',
      label,
      goal,
      await Effect.runPromise(Prove.invariant(family.env, goalExpr, { timeoutMs: scope.proveMs })),
      covered,
      inDomain,
    )
  }
}

/** Asks the readers in `parts` of every term of `family` at every environment of its size, against the reference. */
const askFamily = async (
  result: Tally,
  family: Family,
  scope: TermScope,
  databases: ReadonlyArray<Database>,
  parts: ReadonlyArray<TermReaders>,
): Promise<void> => {
  const all = smallValues(family.env, family.valueSize)
  const records = all.filter(isRecord)
  result.untyped += all.length - records.length
  const inDomain = covers(family.env)
  const covered = records.filter(env => inDomain(env))
  const envs = family.admittedOnly === true ? covered : records

  // SQL's tables, once per family.
  const columns = columnsOf(family.env.ast, [])
  const tables = new Map<Database, ReadonlyArray<Row>>()
  if (parts.includes('databases') && Option.isSome(columns))
    for (const db of databases) {
      const rows = await table(db, columns.value, covered)
      result.untyped += covered.length - rows.length
      tables.set(db, rows)
    }

  for (const each of family.terms) {
    result.steps++
    const label = `${family.label} ${each.label}`
    if (parts.includes('evaluators'))
      await askEvaluators(result, family, each, label, envs, inDomain)

    if (parts.includes('provers'))
      await askProvers(result, family, each, label, scope, covered, inDomain)

    for (const [db, rows] of tables)
      if (rows.length > 0) await askSql(result, db, label, each, rows)
  }
}

/** Sweeps every family of a row within `scope` with the readers in `parts`, and gives the verdict: complete within scope, or the first unknown disagreements. */
export const sweepTerms = async (
  row: string,
  scope: TermScope,
  families: ReadonlyArray<Family>,
  known: ReadonlyArray<Known>,
  parts: ReadonlyArray<TermReaders> = everyReader,
  floors: Floors = {},
): Promise<void> => {
  const readers: ReadonlyArray<string> = parts.flatMap(part => termReaders[part])
  const started = performance.now()
  const result = tally()
  const { databases, close } = parts.includes('databases')
    ? await openDatabases()
    : { databases: [], close: async () => {} }
  try {
    for (const family of families) await askFamily(result, family, scope, databases, parts)
  } finally {
    await close()
  }
  expectAgreement(
    row,
    scope,
    result,
    performance.now() - started,
    known.filter(each => each.readers.some(reader => readers.includes(reader))),
    readers,
    floors,
  )
}
