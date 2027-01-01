/**
 * Reference evaluator for `@doeixd/metakit/migration`: `run`, `can`, `runChain`,
 * `runReversible`, and `rollback`.
 *
 * Threads read-once copies from `WholeCheck` into `evalNode`, reads
 * `options.foreign` once by own data property, applies `toHoldPlan` to rebuild
 * held forms (`Option`, `KeyedTable`, `ReadonlySet`, `BigDecimal`, `DateTime.Utc`),
 * returns `keeps.to`'s isolated copy, and scrubs all failure paths at the first
 * redacted ancestor.
 */
import { nodeOf } from './term.js'
import { Option, Result, SchemaAST } from 'effect'
import { refusesUnsaid } from './absenceWrite.js'
import {
  MigrationRefused,
  MigrationSegment,
  MigrationWhy,
  type Migration,
  type MigrationChain,
  type MigrationStage,
  type ReversibleMigration,
} from './migrationTypes.js'
import { evalTerm, storeTerm } from './migrationStore.js'
import * as Node from './node.js'
import { ownDataOption, readForeignOption } from './optionReads.js'
import { evalNode, type ForeignImplementations } from './ops/eval.js'
import { hasOwn, put } from './platform.js'
import { stopSegmentsAtRedacted } from './redactedFlow.js'
import { Segment } from './storedPath.js'
import { WholeFailure, type WholeCheck } from './wholeCheck.js'

/** Options accepted by `Migration.run`, `Migration.can`, `Migration.runChain`, and `Migration.rollback`. */
export interface MigrationRunOptions {
  readonly foreign?: ForeignImplementations | undefined
}

/** Trailing arguments for a migration run: `[options?]` when no supplied values are declared, `[supplied, options?]` otherwise. */
export type MigrationRunArgs<Supplied> = [keyof Supplied] extends [never]
  ? [options?: MigrationRunOptions]
  : [supplied: NoInfer<Supplied>, options?: MigrationRunOptions]

const fail = (why: MigrationWhy): Result.Result<never, MigrationRefused> =>
  Result.fail(new MigrationRefused({ why }))

/**
 * Read `options.foreign` once by its own data property so no getter or trap
 * runs again during the migration; an accessor in its place, and a table this
 * copy did not make, are refused by name (`Evaluation`).
 */
export const foreignOf = (
  options: MigrationRunOptions | undefined,
): Result.Result<ForeignImplementations | undefined, MigrationRefused> => {
  const read = readForeignOption(options)
  return read.ok
    ? Result.succeed(read.value)
    : fail(MigrationWhy.Evaluation({ refusal: read.refusal }))
}

/** What `options` supplies the migration, read once as `foreignOf` reads the table; refused where it cannot be read. */
export const suppliedOf = (options: unknown): Result.Result<unknown, MigrationRefused> => {
  const read = ownDataOption(options, 'supplied')
  return read.ok
    ? Result.succeed(read.value)
    : fail(MigrationWhy.Unreadable({ stage: 'Supplied', at: [] }))
}

const scrubSegments = (
  ast: SchemaAST.AST | undefined,
  segments: ReadonlyArray<Segment>,
): ReadonlyArray<MigrationSegment> =>
  stopSegmentsAtRedacted(ast, segments).map(seg =>
    Segment.$match(seg, {
      Field: ({ name }) =>
        typeof name === 'symbol'
          ? MigrationSegment.SymbolField({ key: Symbol.keyFor(name) ?? name.description ?? '' })
          : MigrationSegment.Field({ name }),
      Index: ({ index }) => MigrationSegment.Index({ index }),
      Key: ({ key }) => MigrationSegment.Key({ key }),
    }),
  )

const checkWhole = (
  check: WholeCheck,
  value: unknown,
  stage: MigrationStage,
  ast: SchemaAST.AST | undefined,
): Result.Result<unknown, MigrationRefused> => {
  const checked = check(value)
  if (Result.isSuccess(checked)) return Result.succeed(checked.success)
  return fail(
    WholeFailure.$match(checked.failure, {
      Invalid: ({ at }) => {
        const scrubbed = scrubSegments(ast, at)
        return stage === 'From'
          ? MigrationWhy.State({ at: scrubbed })
          : stage === 'Supplied'
            ? MigrationWhy.Supplied({ at: scrubbed })
            : MigrationWhy.Invalid({ at: scrubbed })
      },
      Unreadable: ({ at }) => MigrationWhy.Unreadable({ stage, at: scrubSegments(ast, at) }),
      Unavailable: () => MigrationWhy.Unavailable({ stage, at: [] }),
    }),
  )
}

const unpackArgs = <Supplied>(
  hasSupplied: boolean,
  rest: ReadonlyArray<unknown>,
): { readonly supplied: Supplied | undefined; readonly options: MigrationRunOptions | undefined } =>
  hasSupplied
    ? {
        supplied: rest[0] as Supplied,
        options: rest[1] as MigrationRunOptions | undefined,
      }
    : {
        supplied: undefined,
        options: rest[0] as MigrationRunOptions | undefined,
      }

const checkSupplied = <From, To, Supplied>(
  migration: Migration<From, To, Supplied>,
  supplied: unknown,
): Result.Result<unknown, MigrationRefused> => {
  if (Option.isNone(migration.keeps.supplied)) return Result.succeed({})
  const ast = Option.map(migration.suppliedSchema, schema => schema.ast)
  return checkWhole(
    migration.keeps.supplied.value,
    supplied,
    'Supplied',
    Option.getOrUndefined(ast),
  )
}

/** Bind checked supplied values now. A journal or history provides the state and host later. */
export const prepareRun = <From, To, Supplied>(
  migration: Migration<From, To, Supplied>,
  supplied: unknown,
) => {
  const checked = checkSupplied(migration, supplied)
  return (from: unknown, foreign: ForeignImplementations | undefined) =>
    runWithForeign(migration, from, () => checked, foreign)
}

const checkGuardWithForeign = <From, To, Supplied>(
  migration: Migration<From, To, Supplied>,
  from: unknown,
  readSupplied: () => Result.Result<unknown, MigrationRefused>,
  foreign: ForeignImplementations | undefined,
): Result.Result<{ readonly from: unknown; readonly supplied: unknown }, MigrationRefused> => {
  const fromChecked = checkWhole(migration.keeps.from, from, 'From', migration.fromSchema.ast)
  if (Result.isFailure(fromChecked)) return Result.fail(fromChecked.failure)

  const supplied = readSupplied()
  if (Result.isFailure(supplied)) return Result.fail(supplied.failure)

  const env = { from: fromChecked.success, supplied: supplied.success }
  const whenVal = evalNode(nodeOf(migration.when), env, foreign)
  if (Node.isRefusal(whenVal)) return fail(MigrationWhy.GuardRefused({ refusal: whenVal }))
  if (whenVal === false || whenVal === null) return fail(MigrationWhy.Guard({ answer: whenVal }))
  if (whenVal !== true) return fail(MigrationWhy.Guard({ answer: false }))

  return Result.succeed(env)
}

const runWithForeign = <From, To, Supplied>(
  migration: Migration<From, To, Supplied>,
  from: unknown,
  readSupplied: () => Result.Result<unknown, MigrationRefused>,
  foreign: ForeignImplementations | undefined,
): Result.Result<To, MigrationRefused> => {
  const envResult = checkGuardWithForeign(migration, from, readSupplied, foreign)
  if (Result.isFailure(envResult)) return Result.fail(envResult.failure)

  const { carried, toHoldPlan } = migration.keeps
  const rawOut = evalTerm(nodeOf(migration.transform), toHoldPlan, envResult.success, foreign)
  if (Node.isRefusal(rawOut)) return fail(MigrationWhy.Evaluation({ refusal: rawOut }))

  const held = storeTerm(rawOut, carried, toHoldPlan, envResult.success, foreign)
  if (Node.isRefusal(held))
    return fail(
      refusesUnsaid(held)
        ? MigrationWhy.Evaluation({ refusal: held })
        : MigrationWhy.Invalid({ at: [] }),
    )

  const toChecked = checkWhole(migration.keeps.to, held, 'To', migration.toSchema.ast)
  if (Result.isFailure(toChecked)) return Result.fail(toChecked.failure)
  // cast: `keeps.to` validated and copied the migrated value against `toSchema`
  return Result.succeed(toChecked.success as To)
}

/**
 * Run `migration` on `from` (and `supplied` when declared), with read-once
 * isolation, held-form rebuilding, and redacted-path scrubbing.
 */
export const run = <From, To, Supplied>(
  migration: Migration<From, To, Supplied>,
  from: NoInfer<From>,
  ...rest: MigrationRunArgs<Supplied>
): Result.Result<To, MigrationRefused> => {
  const { supplied, options } = unpackArgs<Supplied>(Option.isSome(migration.suppliedSchema), rest)
  const foreign = foreignOf(options)
  if (Result.isFailure(foreign)) return Result.fail(foreign.failure)
  return runWithForeign(migration, from, () => checkSupplied(migration, supplied), foreign.success)
}

/** Whether `migration` admits `from` (and `supplied`) and its `when` guard holds. */
export const can = <From, To, Supplied>(
  migration: Migration<From, To, Supplied>,
  from: NoInfer<From>,
  ...rest: MigrationRunArgs<Supplied>
): boolean => {
  const { supplied, options } = unpackArgs<Supplied>(Option.isSome(migration.suppliedSchema), rest)
  const foreign = foreignOf(options)
  if (Result.isFailure(foreign)) return false
  return Result.isSuccess(
    checkGuardWithForeign(
      migration,
      from,
      () => checkSupplied(migration, supplied),
      foreign.success,
    ),
  )
}

const sliceSuppliedForStep = (
  stepSuppliedSchema: Option.Option<{ readonly ast: SchemaAST.AST }>,
  suppliedCopy: unknown,
): unknown => {
  if (Option.isNone(stepSuppliedSchema)) return undefined
  if (suppliedCopy === null || typeof suppliedCopy !== 'object') return suppliedCopy
  const ast = SchemaAST.toType(stepSuppliedSchema.value.ast)
  if (!SchemaAST.isObjects(ast)) return suppliedCopy
  const out: Record<string, unknown> = {}
  const src = suppliedCopy as Readonly<Record<string, unknown>>
  for (const prop of ast.propertySignatures) {
    if (typeof prop.name === 'string' && hasOwn(src, prop.name)) {
      put(out, prop.name, src[prop.name])
    }
  }
  return out
}

/** Execute a `MigrationChain` hop-by-hop, validating each intermediate Schema. */
export const runChain = <From, To, Supplied>(
  chain: MigrationChain<From, To, Supplied>,
  from: NoInfer<From>,
  ...rest: MigrationRunArgs<Supplied>
): Result.Result<To, MigrationRefused> => {
  const { supplied, options } = unpackArgs<Supplied>(Option.isSome(chain.suppliedSchema), rest)
  const foreign = foreignOf(options)
  if (Result.isFailure(foreign)) return Result.fail(foreign.failure)

  let suppliedCopy: unknown = undefined
  if (Option.isSome(chain.suppliedCheck)) {
    const supAst = Option.map(chain.suppliedSchema, s => s.ast)
    const checked = checkWhole(
      chain.suppliedCheck.value,
      supplied,
      'Supplied',
      Option.getOrUndefined(supAst),
    )
    if (Result.isFailure(checked)) return Result.fail(checked.failure)
    suppliedCopy = checked.success
  }

  let current: unknown = from
  for (const step of chain.steps) {
    const stepSupplied = sliceSuppliedForStep(step.suppliedSchema, suppliedCopy)
    const next = runWithForeign(
      step,
      current,
      () => checkSupplied(step, stepSupplied),
      foreign.success,
    )
    if (Result.isFailure(next)) return Result.fail(next.failure)
    current = next.success
  }
  // cast: final hop's `keeps.to` validated and copied `current` against `chain.toSchema`
  return Result.succeed(current as To)
}

/** Execute the forward (`up`) direction of a `ReversibleMigration`. */
export const runReversible = <From, To, SupUp, SupDown>(
  rev: ReversibleMigration<From, To, SupUp, SupDown>,
  from: NoInfer<From>,
  ...rest: MigrationRunArgs<SupUp>
): Result.Result<To, MigrationRefused> => run(rev.up, from, ...rest)

/** Execute the rollback (`down`) direction of a `ReversibleMigration`. */
export const rollback = <From, To, SupUp, SupDown>(
  rev: ReversibleMigration<From, To, SupUp, SupDown>,
  to: NoInfer<To>,
  ...rest: MigrationRunArgs<SupDown>
): Result.Result<From, MigrationRefused> => run(rev.down, to, ...rest)
