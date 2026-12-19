/**
 * What W12 item 19's fixtures hold an expression to: the reference evaluator
 * (`Expr.evalResult`) against every other reader that reaches it. The
 * in-memory readers (prepared, partially evaluated, compiled to JavaScript)
 * are compared by `sameAnswer`, SQL by running its text on SQLite and
 * Postgres over the same rows, and the prover and the abstract checker by
 * whether a verdict contradicts the reference on a sample or on its own
 * witness. A reader that declines does so with a `LowerUnsupportedError` the
 * fixture names; two refusals agree only by being the same refusal.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Effect, Option, Result, type Schema } from 'effect'
import { Expr, Node, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import { sameAnswer } from '@doeixd/metakit/build'
import * as Compile from '@doeixd/metakit/compile'
import * as Interpreter from '@doeixd/metakit/interpreter'
import { LowerUnsupportedError } from '@doeixd/metakit/pass'
import * as Prove from '@doeixd/metakit/prove'
import * as Artifact from '@doeixd/metakit/artifact'
import { rootHash } from './nodeHash.js'

/** The reference answer: a value, null, or the `Node.Refusal`. */
export const reference = <Env, A>(
  expr: Expr.Expr<Env, A>,
  env: Env,
  options?: Expr.ReaderOptions,
): unknown => Result.merge(Expr.evalResult(expr, env, options))

/** `expr` compiled to JavaScript, answering as the reference does, or the `LowerUnsupportedError` that declined it. */
export const jsReader = <Env, A>(
  expr: Expr.Expr<Env, A>,
): Result.Result<(env: Env) => unknown, LowerUnsupportedError> => {
  try {
    const compiled = Compile.expr(expr)
    return Result.succeed((env: Env) => {
      // cast: the compiled step takes the held form of the environment, which these fixtures' plain values already are
      const answer = compiled(env as never)
      return answer.ok
        ? answer.value
        : new Node.Refusal({
            // cast: a lowered refusal carries evaluation's own reason, typed as text there
            reason: answer.refusal.reason as Node.Refusal['reason'],
            at: answer.refusal.at,
            detail: answer.refusal.detail,
          })
    })
  } catch (error) {
    if (error instanceof LowerUnsupportedError) return Result.fail(error)
    throw error
  }
}

/** Why a reader declined: its message without the target and pass, as `reasonOf` in `support/refusal.ts` words it. */
export const declinedBecause = (
  result: Result.Result<unknown, LowerUnsupportedError>,
): string | undefined => (Result.isFailure(result) ? result.failure.message : undefined)

/**
 * `expr` at each of `envs` on the prepared evaluator, which holds no foreign
 * implementation and so answers as the reference does without `options`, and
 * on the partial evaluator (nothing, the first field and every field known),
 * which reads `options`. Each is held to the reference. Returns the reference
 * answers under `options`, so a fixture can check they differ and that a
 * refusal was among them.
 */
export const inMemoryAgreement = async <Env extends object, A>(
  expr: Expr.Expr<Env, A>,
  envs: ReadonlyArray<Env>,
  options?: Expr.ReaderOptions,
): Promise<ReadonlyArray<unknown>> => {
  const prepared = await Effect.runPromise(Interpreter.prepare(expr))
  return envs.map(env => {
    const want = reference(expr, env, options)
    expectSame('prepared', expr, env, reference(expr, env), prepared.evaluateSync(env))
    const keys = Object.keys(env)
    const known = [[], keys.slice(0, 1), keys].map(names =>
      Object.fromEntries(names.map(name => [name, Reflect.get(env, name)])),
    )
    for (const part of known) {
      // cast: a partial environment holds some of the fields of `Env`
      const residual = Expr.residualize(expr, part as never, options)
      expectSame(
        `residual over ${Object.keys(part).join(', ') || 'nothing'}`,
        expr,
        env,
        want,
        reference(residual, env, options),
      )
    }
    return want
  })
}

const expectSame = (
  reader: string,
  expr: Expr.Expr<never, unknown>,
  env: unknown,
  want: unknown,
  got: unknown,
): void => {
  if (sameAnswer(want, got)) return
  throw new Error(
    `${reader} disagrees with the reference on ${Expr.show(expr)} at ${JSON.stringify(env)}: ${describe(got)} against ${describe(want)}`,
  )
}

const describe = (answer: unknown): string =>
  Node.isRefusal(answer) ? `refused (${answer.reason}, ${answer.detail})` : JSON.stringify(answer)

/** `compiled` held to the reference at each of `envs`. */
export const expectJsAgrees = <Env, A>(
  expr: Expr.Expr<Env, A>,
  compiled: (env: Env) => unknown,
  envs: ReadonlyArray<Env>,
  options?: Expr.ReaderOptions,
): void => {
  for (const env of envs)
    expectSame('JavaScript', expr, env, reference(expr, env, options), compiled(env))
}

/** A flat `path.to.field -> value` record, as a prover's witness holds it, as the nested environment it names. */
export const unflatten = (flat: Readonly<Record<string, unknown>>): Record<string, unknown> => {
  const root: Record<string, unknown> = {}
  for (const [path, value] of Object.entries(flat)) {
    const segments = path.split('.')
    let at = root
    for (const segment of segments.slice(0, -1)) {
      const next = at[segment]
      at =
        typeof next === 'object' && next !== null
          ? (next as Record<string, unknown>)
          : (at[segment] = {})
    }
    at[segments.at(-1)!] = value
  }
  return root
}

/**
 * What a verdict on `goal` says that the reference contradicts: a `True` where
 * a sample does not hold, a `False` whose witness the goal holds of. An
 * `Unknown` contradicts nothing, so a fixture pins which verdicts it expects.
 */
export const contradictions = <Env>(
  verdict: Verdict.Verdict<unknown>,
  goal: Expr.Expr<Env, boolean | null>,
  samples: ReadonlyArray<Env>,
): ReadonlyArray<string> =>
  Verdict.match(verdict, {
    True: () =>
      samples
        .filter(sample => reference(goal, sample) !== true)
        .map(sample => `proved, but not true at ${JSON.stringify(sample)}`),
    False: ({ witness }) =>
      Option.match(witness, {
        onNone: () => [],
        onSome: flat => {
          // cast: a witness of an invariant is the flat path record of the environment
          const env = unflatten(flat as Record<string, unknown>) as Env
          return reference(goal, env) === true
            ? [`refuted, but it holds at the witness ${JSON.stringify(env)}`]
            : []
        },
      }),
    Unknown: () => [],
  })

type Cell = string | number | null

/** `env` as one table row: every nested field a column named by its path, joined by `_`. */
export const rowOf = (env: object, prefix = ''): Record<string, Cell> =>
  Object.fromEntries(
    Object.entries(env).flatMap(([key, value]) =>
      typeof value === 'object' && value !== null
        ? Object.entries(rowOf(value, `${prefix}${key}_`))
        : [[`${prefix}${key}`, value as Cell]],
    ),
  )

export type Dialect = 'postgres' | 'sqlite'

/** One table of `rows` in an in-memory SQLite and a PGlite Postgres, to run a lowered fragment on. */
export interface SqlWorld {
  /** The ids of the rows a `WHERE` fragment keeps, in id order. */
  readonly keeps: (
    dialect: Dialect,
    fragment: { readonly text: string; readonly params: ReadonlyArray<unknown> },
  ) => Promise<ReadonlyArray<string>>
  /** A value fragment at each row, in id order; a number where the database holds a bigint. */
  readonly values: (
    dialect: Dialect,
    fragment: { readonly text: string; readonly params: ReadonlyArray<unknown> },
  ) => Promise<ReadonlyArray<unknown>>
  readonly close: () => Promise<void>
}

export const sqlWorld = async (
  columns: Readonly<Record<string, 'int' | 'text'>>,
  rows: ReadonlyArray<Readonly<Record<string, Cell>>>,
): Promise<SqlWorld> => {
  const names = Object.keys(columns)
  const ddl = (types: Readonly<Record<'int' | 'text', string>>): string =>
    `CREATE TABLE "rows" ("id" TEXT PRIMARY KEY, ${names.map(name => `"${name}" ${types[columns[name]!]}`).join(', ')})`
  const pg = await PGlite.create()
  const lite = new DatabaseSync(':memory:')
  await pg.exec(ddl({ int: 'BIGINT', text: 'TEXT' }))
  lite.exec(ddl({ int: 'INTEGER', text: 'TEXT' }))
  const marks = (token: (at: number) => string): string =>
    Array.from({ length: names.length + 1 }, (_, at) => token(at + 1)).join(',')
  const insert = lite.prepare(`INSERT INTO "rows" VALUES (${marks(() => '?')})`)
  for (const [index, row] of rows.entries()) {
    const id = `r${String(index).padStart(3, '0')}`
    const cells = names.map(name => row[name] ?? null)
    await pg.query(`INSERT INTO "rows" VALUES (${marks(at => `$${at}`)})`, [id, ...cells])
    insert.run(id, ...cells)
  }
  const select = async (
    dialect: Dialect,
    list: string,
    where: string,
    params: ReadonlyArray<unknown>,
  ): Promise<ReadonlyArray<unknown>> => {
    const text = `SELECT ${list} AS "v" FROM "rows"${where} ORDER BY "id"`
    if (dialect === 'postgres') {
      const found = await pg.query<{ v: unknown }>(text, [...params])
      return found.rows.map(row => (typeof row.v === 'bigint' ? Number(row.v) : row.v))
    }
    return lite
      .prepare(text)
      .all(...(params as Array<SQLInputValue>))
      .map(row => row['v'])
  }
  return {
    keeps: async (dialect, { text, params }) =>
      select(dialect, '"id"', ` WHERE ${text}`, params).then(ids => ids as ReadonlyArray<string>),
    values: (dialect, { text, params }) => select(dialect, `(${text})`, '', params),
    close: () => pg.close().then(() => lite.close()),
  }
}

/** The answer SQL gives where evaluation answers `answer`: null for a refusal, which a value fragment reads as NULL. */
export const asSqlValue = (answer: unknown): unknown => (Node.isRefusal(answer) ? null : answer)

/** `goal` over every value `schema` admits, asked of the abstract checker and of the solver. */
export const proofs = async <S extends Schema.Top>(
  schema: S,
  goal: Expr.Expr<S['Type'], boolean | null>,
): Promise<{
  readonly abstract: Verdict.Verdict<unknown>
  readonly z3: Verdict.Verdict<unknown>
}> => ({
  abstract: Abstract.checkInvariant(schema, goal),
  z3: await Effect.runPromise(Prove.invariant(schema, goal)),
})

/**
 * `expr` through the artifact codec as JSON. The fingerprint is the one the
 * node rule gives written again without the module (`support/nodeHash.ts`);
 * the decoded term has the fingerprint and the printing of the original and
 * answers as the reference does at each sample.
 */
export const codecRoundTrip = async <Env, A>(
  expr: Expr.Expr<Env, A>,
  decode: {
    readonly env: Readonly<Record<string, Schema.Top>>
    readonly result: Schema.Top
    readonly registry?: Artifact.OperationRegistry
  },
  samples: ReadonlyArray<Env>,
  options?: Expr.ReaderOptions,
): Promise<{ readonly nodes: number; readonly fingerprint: string }> => {
  const encoded = await Effect.runPromise(Artifact.encodeExpr(expr))
  const fingerprint = await Effect.runPromise(Artifact.fingerprint(expr))
  if (fingerprint !== rootHash(encoded)) {
    throw new Error(`the codec's fingerprint of ${Expr.show(expr)} is not the node rule's`)
  }
  const decoded = await Effect.runPromise(
    Artifact.decodeExpr(JSON.parse(JSON.stringify(encoded)), decode),
  )
  // cast: decoding against the Schemas of `Env` gives an expression over `Env`
  const same = decoded as unknown as Expr.Expr<Env, A>
  if ((await Effect.runPromise(Artifact.fingerprint(same))) !== fingerprint) {
    throw new Error(`${Expr.show(expr)} has another fingerprint after the codec`)
  }
  if (Expr.show(same) !== Expr.show(expr)) {
    throw new Error(`${Expr.show(expr)} prints as ${Expr.show(same)} after the codec`)
  }
  for (const env of samples) {
    expectSame('decoded', expr, env, reference(expr, env, options), reference(same, env, options))
  }
  return { nodes: encoded.nodes.length, fingerprint }
}
