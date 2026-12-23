/**
 * The one place MetaKit hashes a definition: the canonical JSON rules, the
 * domain tags and SHA-256. The rules are written out in `docs/semantics.md`
 * ("Content hashes") so a consumer outside this repository can recompute a hash.
 *
 * Not Effect's `Hash.hash`: it is 32-bit and per-process (functions and
 * by-reference objects get random cached hashes), whereas a content hash must
 * match across processes and versions. Not `effect/crypto/Digest`: it is
 * unstable, asynchronous, and requires a service.
 */
import { Effect, Result, Schema } from 'effect'
import { sha256Hex } from './hashSha256.js'

/**
 * What a hash is of, and the version of its canonical form. Its `tag`
 * (`metakit/expr@1`) is hashed with the payload, so two kinds never share a
 * hash and a change of rules changes every hash of that kind.
 */
export interface HashDomain<Kind extends string = string> {
  readonly kind: Kind
  readonly version: number
  readonly tag: `metakit/${Kind}@${number}`
}

const makeDomain = <const Kind extends string>(kind: Kind, version: number): HashDomain<Kind> => ({
  kind,
  version,
  tag: `metakit/${kind}@${version}`,
})

/**
 * Indexed definition domains. `DefinitionKind` is derived directly from this
 * object so there is one source of truth for indexed definition kinds.
 */
export const definitionDomains = {
  /**
   * A node of an expression: its own fields, its children's hashes, a path's
   * interface and what a foreign call means. An expression's hash is its
   * root node's (`Artifact.fingerprint`).
   */
  expr: makeDomain('expr', 4),
  /** A transition's executable hash: its guard, writes and emits as node hashes, and the interfaces of every Schema its step checks (input, supplied, state, carried). */
  transition: makeDomain('transition', 7),
  /** A body-less transition contract: its Schemas, declared emit Schemas, `requires`, and `ensures`. */
  transitionSpec: makeDomain('transition-spec', 1),
  /** A derived operation's definition: parameters, result, null rule, `where` and body (`Artifact.operationFingerprint`). */
  operation: makeDomain('operation', 2),
  /** A function's executable hash: parameters, result, `where`, intermediate checks and body. */
  fn: makeDomain('fn', 2),
  /** A machine's executable hash: its state Schema, which an installed state is checked against, and each message tag with its transition's executable hash and arm visibility. */
  machine: makeDomain('machine', 4),
  /** A migration's executable hash: its from/to/supplied Schema interfaces, guard, and transform. */
  migration: makeDomain('migration', 1),
  /** A typed relation's contract: name, from and to Schema interfaces, and by/key field names. */
  relation: makeDomain('relation', 1),
  /** An authorization policy: its row/principal/input Schema interfaces, sorted `always` and `rules` expression hashes, and sorted disclosures. */
  policy: makeDomain('policy', 1),
  /** A kept collection pipeline or join: its source Schema or relation, ordered operators, and optional terminal fold. */
  kept: makeDomain('kept', 1),
  /** A domain language: its sorted families of operations, with derived contract hashes and primitive signatures, null rules, and claims. */
  language: makeDomain('language', 1),
} as const

/** Keys of `definitionDomains`. */
export type DefinitionDomainKey = keyof typeof definitionDomains

/** Every indexed definition kind, derived directly from `definitionDomains`. */
export type DefinitionKind = (typeof definitionDomains)[DefinitionDomainKey]['kind']

const auxiliaryDomains = {
  /** A transition's contract hash: its executable hash, `ensures`, and the Schemas of its state, input and supplied values. */
  transitionContract: makeDomain('transition-contract', 2),
  /** A derived operation's contract hash: its definition hash, its function's `ensures` and its claims. */
  operationContract: makeDomain('operation-contract', 2),
  /** A function's contract hash: its executable hash and its `ensures`. */
  fnContract: makeDomain('fn-contract', 2),
  /** A machine's contract hash: its executable hash, each transition's contract hash, its state Schema and its start. */
  machineContract: makeDomain('machine-contract', 2),
  /** An evidence key: a hash with who checked it and under what (`Artifact.evidenceKey`). */
  evidence: makeDomain('evidence', 2),
  /** A Schema's interface (`Artifact.schemaFingerprint`). */
  schema: makeDomain('schema', 2),
  /** A primitive operation's declared signature: its argument and result Schemas' interfaces, which a call of it holds. */
  signature: makeDomain('signature', 1),
  /** A target's structured identity: capability, ending, passes, facts, runtime contracts, backend and evaluation version (`Target.identity`). */
  target: makeDomain('target', 1),
  /** A kept output's content hash: canonical JSON of a stored payload (`outputDigest`). */
  output: makeDomain('output', 1),
  /** A migration's contract hash: its executable hash and optional `ensures` postcondition. */
  migrationContract: makeDomain('migration-contract', 1),
  /** A reversible migration's contract hash: up and down contract hashes plus optional equivalence. */
  reversibleMigrationContract: makeDomain('reversible-migration-contract', 1),
  /** A machine migration's executable hash: from/to machine hashes, state migration hash, and sorted arm dispositions. */
  machineMigration: makeDomain('machine-migration', 1),
  /** A machine migration's contract hash: its executable hash, state contract hash, and sorted commuting arm tags. */
  machineMigrationContract: makeDomain('machine-migration-contract', 1),
  /** A journal's segment, whole: the data `Journal.encode` writes for it, which the next segment names (`previous`). */
  journalSegment: makeDomain('journal-segment', 1),
} as const

/** Every kind MetaKit hashes. A new kind is added here, never spelled at a call site. */
export const domains = {
  ...definitionDomains,
  ...auxiliaryDomains,
} as const satisfies Readonly<Record<string, HashDomain>>

declare const DigestKind: unique symbol

/** `sha256:<64 lowercase hex>`, of a payload of the kind it names. */
export type Digest<Kind extends string = string> = string & { readonly [DigestKind]: Kind }

/**
 * Why a value has no hash: it holds an `Opaque` node (`'opaque'`), a leaf
 * canonical JSON cannot write (`'leaf'`: a non-finite number, `-0`, a bigint,
 * a function, a symbol, `undefined` in a list, a class instance), or it reads
 * a Schema holding a check or declaration with no representation identity
 * (`'unidentified'`; `detail` names the field) or folds the rows of a relation
 * that does not say both of its ends (`'unidentified'` too), or it calls a derived
 * operation whose definition reaches itself (`'cycle'`; `detail` names the chain).
 * Any other failure on the way to a hash is an error of its own, never this.
 */
export class Unhashable extends Schema.TaggedError<Unhashable>()('Unhashable', {
  reason: Schema.Literals(['opaque', 'leaf', 'unidentified', 'cycle']),
  detail: Schema.String,
  /** For `'unidentified'`: what has no identity and at which field, with no word of the Schema's author. */
  unidentified: Schema.optionalKey(Schema.String),
}) {
  override get message(): string {
    return `[metakit/hash] no hash (${this.reason}): ${this.detail}`
  }
}

/** What `canonical` writes: JSON, where an object's key holding `undefined` is absent. */
export type Hashable =
  | null
  | boolean
  | number
  | string
  | ReadonlyArray<Hashable>
  | { readonly [key: string]: Hashable | undefined }

const leaf = (at: string, what: string) =>
  new Unhashable({ reason: 'leaf', detail: `${what} at ${at === '' ? 'the root' : at}` })

const isPlainObject = (value: object): boolean => {
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

// Code-unit order, as `Array.prototype.sort` with no comparator and RFC 8785 order keys.
const byCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

const write = (value: unknown, at: string, out: Array<string>): Unhashable | undefined => {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    out.push(JSON.stringify(value))
    return undefined
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return leaf(at, `the number ${String(value)}`)
    if (Object.is(value, -0)) return leaf(at, 'the number -0')
    out.push(JSON.stringify(value))
    return undefined
  }
  if (Array.isArray(value)) {
    out.push('[')
    for (let i = 0; i < value.length; i++) {
      if (i > 0) out.push(',')
      const failed = write(value[i], `${at}/${i}`, out)
      if (failed !== undefined) return failed
    }
    out.push(']')
    return undefined
  }
  if (typeof value === 'object' && isPlainObject(value)) {
    const record = value as Readonly<Record<string, unknown>>
    out.push('{')
    let first = true
    for (const key of Object.keys(record).sort(byCodeUnits)) {
      const field = record[key]
      if (field === undefined) continue
      if (!first) out.push(',')
      first = false
      out.push(JSON.stringify(key), ':')
      const failed = write(field, `${at}/${key}`, out)
      if (failed !== undefined) return failed
    }
    out.push('}')
    return undefined
  }
  return leaf(at, typeof value === 'object' ? 'a class instance' : typeof value)
}

/**
 * The canonical JSON text of `value`: no whitespace, object keys sorted by
 * UTF-16 code units, a key holding `undefined` left out, numbers and strings
 * as `JSON.stringify` writes them (a lone surrogate as a `\udxxx` escape).
 */
export const canonical = (value: Hashable): Result.Result<string, Unhashable> => {
  const out: Array<string> = []
  const failed = write(value, '', out)
  return failed === undefined ? Result.succeed(out.join('')) : Result.fail(failed)
}

/** `digest` as a `Result`, for the node hasher, which hashes many small payloads in one walk. */
export const digestResult = <Kind extends string>(
  domain: HashDomain<Kind>,
  payload: Hashable,
): Result.Result<Digest<Kind>, Unhashable> =>
  // cast: the text is the canonical form of a payload of `domain`, which is what `Digest<Kind>` names.
  Result.map(canonical([domain.tag, payload]), text => `sha256:${sha256Hex(text)}` as Digest<Kind>)

/**
 * Hash `payload` as a value of `domain`: SHA-256 of the canonical JSON of
 * `[domain.tag, payload]`, written `sha256:<hex>`. It runs synchronously.
 */
export const digest = <Kind extends string>(
  domain: HashDomain<Kind>,
  payload: Hashable,
): Effect.Effect<Digest<Kind>, Unhashable> => Effect.fromResult(digestResult(domain, payload))
