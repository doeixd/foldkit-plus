/**
 * What a reader takes from its caller's options, each read once by its own
 * data property, so no getter or trap of the caller's runs again while the
 * reader works. A table of implementations and a rewrite policy are taken only
 * where this copy of the package made them (`made.ts`); any other is refused
 * by name, before any of the term is read.
 */
import { nodeOf } from './term.js'
import { UNMADE_POLICY, UNMADE_TABLE } from './implementationTable.js'
import { type Authentic, isAuthentic, madeAs, type MadeKind } from './made.js'
import * as Node from './node.js'
import type { ForeignRewritePolicy } from './ops/rewritePolicy.js'
import { isExpr } from './term.js'
import {
  arrayProto,
  descriptorOf,
  freeze,
  hasOwn,
  isArray,
  isSafeInteger,
  protoOf,
} from './platform.js'

/** An option that was read (undefined where none was given), or one that could not be. */
export type OptionRead<A> =
  | { readonly ok: true; readonly value: A | undefined }
  | { readonly ok: false }

/** The options read here. */
type NumericKey =
  | 'scale'
  | 'leftScale'
  | 'rightScale'
  | 'fromScale'
  | 'toScale'
  | 'rateScale'
  | 'shift'
  | 'expectedRevision'
export type OptionKey =
  | NumericKey
  | 'rounding'
  | 'onZero'
  | TableKey
  | 'rewritePolicy'
  | 'facts'
  | 'transitions'
  | 'values'
  | 'decide'
  | 'budget'
  | 'questions'
  | 'millis'
  | 'plans'
  | 'derived'
  | 'expr'
  | 'kept'
  | 'baseRevision'
  | 'mode'
  | 'assumptions'
  | 'foreignIdentities'
  | 'inFlight'
  | 'supplied'
  | 'goal'
  | 'assume'
  | 'scope'
  | 'scopes'
  | 'label'
  | 'labels'
  | 'env'
  | 'schema'
  | 'result'
  | 'registry'
  | 'resolve'
  | 'operations'
  | 'relations'
  | 'allowlist'
  | 'core'
  | 'allowUntypedReads'
  | 'limits'
  | 'maxNodes'
  | 'maxDepth'
  | 'maxStringLength'

/**
 * Read one own data property of `options`, never invoking getters or throwing.
 * One that `options` only inherits is not read, and is not taken for none
 * either, nor is one that throws when it is asked for: the caller gave it, and
 * an answer without it may allow what it forbids (a step then takes the
 * ambient table). Nor is a value that is no record of options, whatever
 * MetaKit made (a table, a policy) included. A proxy around a table is no thing
 * MetaKit made, and is read as options that hold none.
 */
export function ownDataOption<A extends object, K extends keyof A & OptionKey>(
  options: A,
  key: K,
): OptionRead<A[K]>
export function ownDataOption(options: unknown, key: OptionKey): OptionRead<unknown>
export function ownDataOption(options: unknown, key: OptionKey): OptionRead<unknown> {
  try {
    if (options === undefined) return { ok: true, value: undefined }
    if (
      typeof options !== 'object' ||
      options === null ||
      isArray(options) ||
      madeAs(options) !== undefined
    ) {
      return { ok: false }
    }
    const found = descriptorOf(options, key)
    if (found === undefined) return key in options ? { ok: false } : { ok: true, value: undefined }
    return hasOwn(found, 'value') ? { ok: true, value: found.value } : { ok: false }
  } catch {
    return { ok: false }
  }
}

/** Only undefined selects a default. Validate the same value the constructor uses. */
export const checkedOption = <A>(
  options: unknown,
  key: OptionKey,
  accepts: (value: unknown) => value is A,
  ...fallback: [] | [NoInfer<A>]
): A => {
  const { value } = orThrow(givenOption(options, key, key))
  if (value === undefined && fallback.length === 1) return fallback[0]
  if (accepts(value)) return value
  throw new Node.Refusal({ reason: 'ill-typed', at: `options.${key}`, detail: `invalid ${key}` })
}

export const numberOption = <D extends number | undefined = never>(
  options: unknown,
  key: NumericKey,
  ...fallback: [] | [D]
): number | D =>
  checkedOption<number | D>(
    options,
    key,
    (value): value is number => typeof value === 'number',
    ...fallback,
  )

/** A made option, or why there is none: `refusal` says it by name. */
export type MadeOption<A> =
  | { readonly ok: true; readonly value: Authentic<A> | undefined }
  | { readonly ok: false; readonly refusal: Node.Refusal }

/** The refusal of an option that could not be read: `part`, given at `at`. */
const unreadableOption = (at: string, part: string): Node.Refusal =>
  new Node.Refusal({
    reason: 'unsupported',
    at,
    detail: `${part} cannot be read: give it as an own property, for example { ...options }`,
  })

/** Read a typed option once at a synchronous boundary that throws a refusal. */
export const partOf = <A extends object, K extends keyof A & OptionKey>(
  given: A | undefined,
  key: K,
): A[K] | undefined => {
  if (given === undefined) return undefined
  const field = ownDataOption(given, key)
  if (!field.ok) throw unreadableOption(`options.${key}`, key)
  return field.value
}

/** What `options` holds under `key`, or the refusal that says by name it cannot be read. */
export const givenOption = (
  options: unknown,
  key: OptionKey,
  part: string,
  at = `options.${key}`,
):
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly refusal: Node.Refusal } => {
  const read = ownDataOption(options, key)
  return read.ok ? read : { ok: false, refusal: unreadableOption(at, part) }
}

/** What `options` holds under `key`, which must be a `kind` MetaKit made. */
export const madeOption = <A>(
  options: unknown,
  key: OptionKey,
  kind: MadeKind,
  part: string,
  at = `options.${key}`,
): MadeOption<A> => {
  const read = givenOption(options, key, part, at)
  if (!read.ok) return read
  // cast: what the record holds as `kind` was made by the one constructor of it.
  const value = read.value as (A & object) | undefined
  return value === undefined || isAuthentic(kind, value)
    ? { ok: true, value }
    : { ok: false, refusal: Node.unmadePart(at, part) }
}

/** `options.foreign`: the implementations a reader is given. */
export const readForeignOption = (options: unknown): MadeOption<Node.ForeignImplementations> =>
  madeOption(options, 'foreign', 'table', UNMADE_TABLE)

/** The names a reader takes its table of implementations by. */
type TableKey = 'foreign' | 'implementations'

/** The options `checkReaderOptions` reads: a table under `Table`, and a rewrite policy. */
type GivenReaderOptions<Table extends TableKey = 'foreign'> = {
  readonly [Key in Table]?: Node.ForeignImplementations | undefined
} & { readonly rewritePolicy?: ForeignRewritePolicy | undefined }

/** The options as a walk hands them on, once `checkReaderOptions` has read them. */
export type AskedOptions<Table extends TableKey = 'foreign'> = {
  readonly [Key in Table]: Authentic<Node.ForeignImplementations> | undefined
} & {
  readonly ok: true
  readonly rewritePolicy: Authentic<ForeignRewritePolicy> | undefined
}

/** What `checkReaderOptions` answers: the options every reader of a term takes, or the refusal of the first that is none. */
export type CheckedReaderOptions<Table extends TableKey = 'foreign'> =
  | AskedOptions<Table>
  | { readonly ok: false; readonly refusal: Node.Refusal }

/** The table of implementations handed to a reader over nodes, or its refusal. */
export const givenTable = (
  foreign: Node.ForeignImplementations,
): Authentic<Node.ForeignImplementations> | Node.Refusal =>
  isAuthentic('table', foreign) ? foreign : Node.unmadePart('options.foreign', UNMADE_TABLE)

/** A table and a policy handed to a reader over nodes, whose caller passed no `options` through `checkReaderOptions`. */
export const askParts = (
  foreign: Node.ForeignImplementations,
  rewritePolicy: ForeignRewritePolicy | undefined,
):
  | {
      readonly ok: true
      readonly foreign: Authentic<Node.ForeignImplementations>
      readonly rewritePolicy: Authentic<ForeignRewritePolicy> | undefined
    }
  | { readonly ok: false; readonly refusal: Node.Refusal } => {
  const table = givenTable(foreign)
  if (Node.isRefusal(table)) return { ok: false, refusal: table }
  return rewritePolicy === undefined || isAuthentic('policy', rewritePolicy)
    ? { ok: true, foreign: table, rewritePolicy }
    : { ok: false, refusal: Node.unmadePart('options.rewritePolicy', UNMADE_POLICY) }
}

/**
 * Ask whether MetaKit made the table of implementations and the rewrite policy
 * in `options`, as each of its own readers does. For a function that takes them
 * from its caller and passes them on: ask where they are given and throw the
 * refusal there, or the mistake shows up later as a guard that is never true.
 *
 *     const asked = checkReaderOptions(options)
 *     if (!asked.ok) throw asked.refusal
 *     return state => Transition.can(transition, { state }, asked)
 *
 * Each option is read once, and what was read is in the answer: a frozen
 * record a reader takes as its options, with `undefined` for one left out. The
 * refusal names the option: one MetaKit did not make, one behind a getter, or
 * one `options` only inherits.
 *
 * The readers of `/kept` and the ones that lower a term to SQL take the table
 * as `implementations`, not `foreign`. Name that key as `table`, and the answer
 * holds the table under it: `checkReaderOptions(options, 'implementations')`.
 */
export const checkReaderOptions = <Table extends TableKey = 'foreign'>(
  options: GivenReaderOptions<NoInfer<Table>> | undefined,
  // cast: `Table` is `foreign` where no key is named
  table: Table = 'foreign' as Table,
): CheckedReaderOptions<Table> => {
  const given = madeOption<Node.ForeignImplementations>(options, table, 'table', UNMADE_TABLE)
  if (!given.ok) return given
  const policy = madeOption<ForeignRewritePolicy>(options, 'rewritePolicy', 'policy', UNMADE_POLICY)
  if (!policy.ok) return policy
  // cast: the table is under the key that was named, which the checker does not follow
  return freeze({
    ok: true,
    [table]: given.value,
    rewritePolicy: policy.value,
  }) as unknown as AskedOptions<Table>
}

/** What was asked, for a reader whose answer has no place for a refusal (a term, a table of phases): the refusal is thrown. */
export const orThrow = <A extends { readonly ok: true }>(
  asked: A | { readonly ok: false; readonly refusal: Node.Refusal },
): A => {
  if (!asked.ok) throw asked.refusal
  return asked
}

export const readerOptions = <Table extends TableKey = 'foreign'>(
  options: GivenReaderOptions<NoInfer<Table>> | undefined,
  table?: Table,
): AskedOptions<Table> => orThrow(checkReaderOptions<Table>(options, table))

/** `options.rewritePolicy`, for a reader that is given its table apart from its options; throws the refusal. */
export const givenPolicy = (options: unknown): Authentic<ForeignRewritePolicy> | undefined =>
  orThrow(madeOption<ForeignRewritePolicy>(options, 'rewritePolicy', 'policy', UNMADE_POLICY)).value

/** Project dense data positions without consulting a caller's iterator or array methods. */
export function positions<A, B>(input: ReadonlyArray<A>, take: (value: A) => B): ReadonlyArray<B>
export function positions<A>(input: unknown, take: (value: unknown) => A): ReadonlyArray<A>
export function positions<A>(input: unknown, take: (value: unknown) => A): ReadonlyArray<A> {
  if (!isArray(input) || protoOf(input) !== arrayProto) throw new Error()
  const length: unknown = descriptorOf(input, 'length')?.value
  if (typeof length !== 'number' || !isSafeInteger(length) || length < 0) throw new Error()
  const items: A[] = []
  for (let i = 0; i < length; i++) {
    const d = descriptorOf(input, i)
    if (!d || !hasOwn(d, 'value')) throw new Error()
    items.push(take(d.value))
  }
  return items
}

/** Both the evidence and the proof must use exactly these made terms. */
export const assumedNodes = (options: unknown): ReadonlyArray<Node.Node> => {
  const list = orThrow(givenOption(options, 'assume', 'the assumptions')).value
  if (list === undefined) return []
  try {
    return positions(list, value => {
      if (!isExpr(value)) throw new Error()
      return nodeOf(value)
    })
  } catch {
    throw new Node.Refusal({
      reason: 'ill-typed',
      at: 'options.assume',
      detail: 'give a dense data array of expressions made here',
    })
  }
}
