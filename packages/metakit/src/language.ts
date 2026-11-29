/**
 * Domain languages (`@doeixd/metakit/language`, Phase 9 Bout 9.1).
 *
 * Groups typed custom operations into named families so an application can:
 *   - construct expressions with `language.families.<family>.<op>(...)`
 *   - provide exhaustive (`implement`) or partial (`implementSome`) JS tables
 *   - validate dialect SQL lowerings (`sql(dialect, lowerings)`)
 *   - emit serializable descriptions (`describe()`) for client/server comparison
 *   - collect law obligations (`obligations(tables, options)`)
 */
import { Effect, Schema } from 'effect'
import * as Node from './node.js'
import {
  describe as describeOp,
  implement as implementOp,
  implementations,
  type AnyOperation,
  type Implementation,
  type Operation,
  type OperationDescription,
  type OperationImplementations,
  type RunArgs,
} from './operation.js'
import { lawObligations } from './operationChecks.js'
import {
  lowerings as sqlLowerings,
  type ForeignLowerings,
  type SqlDialect,
} from './operationSql.js'
import type * as Temporal from './temporal.js'

export {
  readiness,
  type ReadinessReport,
  type ReadinessTarget,
  type UnsupportedReason,
} from './languageReadiness.js'

/** Implementation function type for a single `Operation`. */
export type ImplementationFn<O> =
  O extends Operation<
    string,
    number,
    infer Args extends ReadonlyArray<Schema.Top>,
    infer R extends Schema.Top,
    infer N extends 'strict' | 'own',
    object
  >
    ? (...args: RunArgs<Args, N>) => Schema.Schema.Type<R> | null
    : never

type IsDerivedOp<O> = O extends { readonly implementation: Implementation } ? true : false

type ManualOpKeys<Family extends Readonly<Record<string, AnyOperation>>> = {
  [Op in keyof Family]: IsDerivedOp<Family[Op]> extends true ? never : Op
}[keyof Family]

type DerivedOpKeys<Family extends Readonly<Record<string, AnyOperation>>> = {
  [Op in keyof Family]: IsDerivedOp<Family[Op]> extends true ? Op : never
}[keyof Family]

type FamilyImplementations<Family extends Readonly<Record<string, AnyOperation>>> = [
  DerivedOpKeys<Family>,
] extends [never]
  ? { readonly [Op in keyof Family]: ImplementationFn<Family[Op]> }
  : { readonly [Op in ManualOpKeys<Family>]: ImplementationFn<Family[Op]> } & {
      readonly [Op in DerivedOpKeys<Family>]?: never
    }

type ManualFamilyKeys<F extends Readonly<Record<string, Readonly<Record<string, AnyOperation>>>>> =
  {
    [Family in keyof F]: [ManualOpKeys<F[Family]>] extends [never] ? never : Family
  }[keyof F]

type DerivedOnlyFamilyKeys<
  F extends Readonly<Record<string, Readonly<Record<string, AnyOperation>>>>,
> = {
  [Family in keyof F]: [ManualOpKeys<F[Family]>] extends [never] ? Family : never
}[keyof F]

/**
 * Exhaustive implementation record matching every non-derived operation in `F`.
 * Derived operations (`Operation.derived`) supply their own `.implementation`
 * automatically and must not be provided here.
 */
export type ImplementationsFor<
  F extends Readonly<Record<string, Readonly<Record<string, AnyOperation>>>>,
> = [DerivedOnlyFamilyKeys<F>] extends [never]
  ? { readonly [Family in keyof F]: FamilyImplementations<F[Family]> }
  : { readonly [Family in ManualFamilyKeys<F>]: FamilyImplementations<F[Family]> } & {
      readonly [Family in DerivedOnlyFamilyKeys<F>]?: {
        readonly [Op in keyof F[Family]]?: never
      }
    }

type PartialFamilyImplementations<Family extends Readonly<Record<string, AnyOperation>>> = [
  DerivedOpKeys<Family>,
] extends [never]
  ? { readonly [Op in keyof Family]?: ImplementationFn<Family[Op]> | undefined }
  : { readonly [Op in ManualOpKeys<Family>]?: ImplementationFn<Family[Op]> | undefined } & {
      readonly [Op in DerivedOpKeys<Family>]?: never
    }

/**
 * Partial implementation record (e.g. a browser page implementing a subset of
 * non-derived operations). Derived operations supply their own `.implementation`
 * automatically and must not be provided here.
 */
export type PartialImplementationsFor<
  F extends Readonly<Record<string, Readonly<Record<string, AnyOperation>>>>,
> = {
  readonly [Family in keyof F]?: PartialFamilyImplementations<F[Family]> | undefined
}

export interface Language<
  F extends Readonly<Record<string, Readonly<Record<string, AnyOperation>>>>,
> {
  /** The declared operation families, callable directly as expression constructors. */
  readonly families: F
  /** Flat list of every operation declared in `families`. */
  readonly operations: ReadonlyArray<AnyOperation>
  /** Default SQL lowerings carried on the language value, preserved through `compose`, `restrict`, and shallow copies. */
  readonly lowerings?: ForeignLowerings | undefined
  /** Exhaustive implementation table (missing any non-derived operation is a compile error; derived operations use their own `.implementation`). */
  readonly implement: (name: string, impls: ImplementationsFor<F>) => OperationImplementations
  /** Partial implementation table (for a browser page that only runs a subset; derived operations use their own `.implementation`). */
  readonly implementSome: (
    name: string,
    impls: PartialImplementationsFor<F>,
  ) => OperationImplementations
  /**
   * Validate that `lowerings` provides a `dialect` lowering for every operation
   * in this language, refusing any missing lowering by name.
   */
  readonly sql: (dialect: SqlDialect, lowerings?: ForeignLowerings) => ForeignLowerings
  /** Serializable descriptions of every operation, for server/page comparison and agents. */
  readonly describe: () => ReadonlyArray<OperationDescription>
  /** Collect all law-check obligations for this language across `tables`. */
  readonly obligations: (
    tables: ReadonlyArray<OperationImplementations>,
    options?: { readonly dialects?: ReadonlyArray<SqlDialect> },
  ) => ReadonlyArray<Temporal.WalkObligation>
}

export interface LanguageOptions {
  /** Default SQL lowerings validated by `language.sql(dialect)`. */
  readonly lowerings?: ForeignLowerings | undefined
}

const derivedImplementationOf = (op: AnyOperation): Implementation | undefined =>
  Object.hasOwn(op, 'implementation')
    ? (op as AnyOperation & { readonly implementation?: Implementation }).implementation
    : undefined

/**
 * Define a domain language from named families of `Operation`s.
 */
export const make = <
  const Families extends Readonly<Record<string, Readonly<Record<string, AnyOperation>>>>,
>(
  families: Families,
  options?: LanguageOptions,
): Language<Families> => {
  const operations: Array<AnyOperation> = []
  const seen = new Set<string>()

  for (const familyName of Object.keys(families)) {
    const family = families[familyName]!
    for (const opName of Object.keys(family)) {
      const op = family[opName]!
      const key = Node.foreignName(op.descriptor)
      if (seen.has(key)) {
        throw new Error(
          `[metakit/language] Language.make: operation "${key}" appears more than once in the language.`,
        )
      }
      seen.add(key)
      operations.push(op)
    }
  }

  const collect = (
    name: string,
    impls: Readonly<Record<string, Readonly<Record<string, unknown>> | undefined>>,
    requireAll: boolean,
  ): OperationImplementations => {
    const method = requireAll ? 'implement' : 'implementSome'
    const list: Array<Implementation> = []
    for (const familyName of Object.keys(families)) {
      const family = families[familyName]!
      const familyImpls = Object.hasOwn(impls, familyName) ? impls[familyName] : undefined
      for (const opName of Object.keys(family)) {
        const op = family[opName]!
        const fn =
          familyImpls !== undefined && Object.hasOwn(familyImpls, opName)
            ? familyImpls[opName]
            : undefined
        const derived = derivedImplementationOf(op)
        if (derived !== undefined) {
          if (fn !== undefined) {
            throw new Error(
              `[metakit/language] ${method}("${name}"): "${familyName}.${opName}" (${Node.foreignName(op.descriptor)}) is a derived operation and uses its own implementation; remove the hand-written entry.`,
            )
          }
          list.push(derived)
          continue
        }
        if (fn === undefined) {
          if (requireAll) {
            throw new Error(
              `[metakit/language] implement("${name}"): missing implementation for "${familyName}.${opName}" (${Node.foreignName(op.descriptor)}).`,
            )
          }
          continue
        }
        list.push(
          implementOp(
            op as unknown as Operation<
              string,
              number,
              ReadonlyArray<Schema.Top>,
              Schema.Top,
              'own',
              object
            >,
            fn as (...args: ReadonlyArray<unknown>) => unknown,
          ),
        )
      }
    }
    return implementations(name, ...list)
  }

  const defaults = options?.lowerings
  const language: Language<Families> = {
    families,
    operations,
    ...(defaults === undefined ? {} : { lowerings: defaults }),
    implement: (name, impls) =>
      collect(
        name,
        impls as unknown as Readonly<Record<string, Readonly<Record<string, unknown>> | undefined>>,
        true,
      ),
    implementSome: (name, impls) =>
      collect(
        name,
        impls as unknown as Readonly<Record<string, Readonly<Record<string, unknown>> | undefined>>,
        false,
      ),
    sql: (dialect, lowerings) => {
      const table = lowerings ?? defaults
      for (const op of operations) {
        const key = Node.foreignName(op.descriptor)
        const entry = table?.entries.get(key)
        const hasLowering =
          entry !== undefined &&
          (dialect === 'sqlite' ? entry.sqlite !== undefined : entry.postgres !== undefined)
        if (!hasLowering) {
          throw new Error(
            `[metakit/sql] no ${dialect} lowering of "${key}"; declare one with lowering(..., { ${dialect} }) from metakit/operation/sql.`,
          )
        }
      }
      return table!
    },
    describe: () => operations.map(describeOp),
    obligations: (tables, opts) => lawObligations(operations, tables, opts),
  }
  return language
}

// ---------------------------------------------------------------------------
// Phase B (#645 P1): Composable languages & target readiness checks
// ---------------------------------------------------------------------------

/** Two composed languages declared conflicting operations or SQL lowerings. */
export class LanguageConflictError extends Schema.TaggedError<LanguageConflictError>()(
  'LanguageConflictError',
  {
    location: Schema.String,
    detail: Schema.String,
  },
) {}

type FamilyMap = Readonly<Record<string, Readonly<Record<string, AnyOperation>>>>

const sqlDialects: ReadonlyArray<SqlDialect> = ['sqlite', 'postgres']

const distinctLowerings = (left: unknown, right: unknown): boolean =>
  left !== undefined && right !== undefined && left !== right

/** Merge two family maps, combining operations within shared family names. */
export type ComposedFamilies<A extends FamilyMap, B extends FamilyMap> = {
  readonly [K in keyof A | keyof B]: K extends keyof A
    ? K extends keyof B
      ? A[K] & B[K]
      : A[K]
    : K extends keyof B
      ? B[K]
      : never
}

/**
 * Compose two `Language`s into one while preserving literal operation IDs and types.
 * Identical `AnyOperation` references are merged idempotently; conflicting
 * operations or distinct default lowerings for the same operation and dialect
 * fail with `LanguageConflictError`.
 */
export const compose = <A extends FamilyMap, B extends FamilyMap>(
  a: Language<A>,
  b: Language<B>,
): Effect.Effect<Language<ComposedFamilies<A, B>>, LanguageConflictError> =>
  Effect.suspend(() => {
    const merged: Record<string, Record<string, AnyOperation>> = {}
    const byOpKey = new Map<string, { readonly slot: string; readonly op: AnyOperation }>()

    const addLanguage = (families: FamilyMap): LanguageConflictError | undefined => {
      for (const familyName of Object.keys(families)) {
        const family = families[familyName]!
        const target = (merged[familyName] ??= {})
        for (const opName of Object.keys(family)) {
          const op = family[opName]!
          const slot = `${familyName}.${opName}`
          const existingSlot = target[opName]
          if (existingSlot !== undefined && existingSlot !== op) {
            return new LanguageConflictError({
              location: slot,
              detail: `slot "${slot}" is defined differently by both languages`,
            })
          }
          const key = Node.foreignName(op.descriptor)
          const existingKey = byOpKey.get(key)
          if (existingKey !== undefined && (existingKey.op !== op || existingKey.slot !== slot)) {
            return new LanguageConflictError({
              location: key,
              detail: `operation "${key}" conflicts between "${existingKey.slot}" and "${slot}"`,
            })
          }
          target[opName] = op
          byOpKey.set(key, { slot, op })
        }
      }
      return undefined
    }

    const errA = addLanguage(a.families)
    if (errA !== undefined) return Effect.fail(errA)
    const errB = addLanguage(b.families)
    if (errB !== undefined) return Effect.fail(errB)

    const families = merged as ComposedFamilies<A, B>
    const left = a.lowerings
    const right = b.lowerings
    if (left === undefined || right === undefined) {
      return Effect.succeed(make(families, { lowerings: left ?? right }))
    }

    const entries = new Map(left.entries)
    for (const [key, entry] of right.entries) {
      const previous = entries.get(key)
      if (previous === undefined) {
        entries.set(key, entry)
        continue
      }
      for (const dialect of sqlDialects) {
        if (
          distinctLowerings(previous[dialect], entry[dialect]) ||
          distinctLowerings(previous.aggregate?.[dialect], entry.aggregate?.[dialect])
        ) {
          return Effect.fail(
            new LanguageConflictError({
              location: key,
              detail: `operation "${key}" has different ${dialect} lowerings in both languages`,
            }),
          )
        }
      }
      entries.set(key, {
        ...previous,
        ...entry,
        ...(previous.aggregate !== undefined || entry.aggregate !== undefined
          ? { aggregate: { ...previous.aggregate, ...entry.aggregate } }
          : {}),
      })
    }
    return Effect.succeed(make(families, { lowerings: sqlLowerings(...entries.values()) }))
  })

/** Selection map accepted by `Language.restrict`: `true` keeps a whole family, or pick op names. */
export type FamilySelection<F extends FamilyMap> = {
  readonly [K in keyof F]?: true | ReadonlyArray<keyof F[K] & string>
}

export type RestrictedFamilies<F extends FamilyMap, S extends FamilySelection<F>> = {
  readonly [K in keyof S & keyof F]: S[K] extends true
    ? F[K]
    : S[K] extends ReadonlyArray<infer Ops extends keyof F[K] & string>
      ? Pick<F[K], Ops>
      : never
}

/**
 * Derive a smaller host-specific vocabulary (e.g. a browser-safe subset) from
 * `language`, preserving exact operation types and default SQL lowerings for
 * the retained operations.
 */
export const restrict = <F extends FamilyMap, const S extends FamilySelection<F>>(
  language: Language<F>,
  selection: S,
): Language<RestrictedFamilies<F, S>> => {
  const out: Record<string, Record<string, AnyOperation>> = {}
  for (const familyName of Object.keys(selection)) {
    const pick = selection[familyName]
    if (pick === undefined) continue
    if (!Object.hasOwn(language.families, familyName)) {
      throw new Error(`[metakit/language] restrict: unknown family "${familyName}"`)
    }
    const family = language.families[familyName]!
    if (pick === true) {
      out[familyName] = { ...family }
    } else {
      const subset: Record<string, AnyOperation> = {}
      for (const opName of pick) {
        if (!Object.hasOwn(family, opName)) {
          throw new Error(
            `[metakit/language] restrict: unknown operation "${familyName}.${opName}"`,
          )
        }
        subset[opName] = family[opName]!
      }
      out[familyName] = subset
    }
  }
  const families = out as RestrictedFamilies<F, S>
  const defaults = language.lowerings
  if (defaults === undefined) return make(families)

  const entries = Object.values(out).flatMap(family =>
    Object.values(family).flatMap(op => {
      const entry = defaults.entries.get(Node.foreignName(op.descriptor))
      return entry === undefined ? [] : [entry]
    }),
  )
  return make(families, { lowerings: sqlLowerings(...entries) })
}
