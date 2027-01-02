/**
 * The facts an artifact or a bundle carries, checked against the receiver
 * (a fact the sender wrote is a claim until the receiver checks it):
 * each path's `read` against the interface of the Schema the receiver reads
 * there, and each foreign call's `calls` against what the receiver's
 * registered operation of that name means.
 */
import { resultOf } from './logicalSchema.js'
import { fromWire, type WireRead } from './wireRead.js'
import { Effect, Option, type SchemaAST } from 'effect'
import { callsOf } from './artifactCalls.js'
import { childrenOf } from './artifactEntry.js'
import { mayHold } from './mayHold.js'
import { resolveRawSegments } from './schemaAt.js'
import { isLiteralPrefix } from './pathSegments.js'
import { narrowedRaw, presentMember, readReach, type Narrowing } from './caseNarrowing.js'
import {
  ArtifactClaimError,
  ArtifactDecodeError,
  CODEC_VERSION,
  type ArtifactEntry,
  type PortableLiteral,
} from './artifactSchema.js'
import { canonical, type Hashable } from './hash.js'
import { formAt, type HeldRead } from './heldRead.js'
import * as Node from './node.js'
import { readerAst } from './path.js'
import { formOf } from './pathSchema.js'
import { interfaceOfRead } from './schemaInterface.js'

const MAX_DETAIL_TEXT = 256

const bounded = (text: string): string =>
  text.length <= MAX_DETAIL_TEXT
    ? text
    : `${text.slice(0, MAX_DETAIL_TEXT)}… (${text.length} chars)`

const canonicalText = (
  value: Hashable,
  at: string,
  whose: string,
): Effect.Effect<string, ArtifactClaimError> =>
  Effect.fromResult(canonical(value)).pipe(
    Effect.mapError(error =>
      refusedRead(at, `${whose} at ${at} is not canonical JSON: ${why(error)}`),
    ),
  )

const why = (error: { readonly _tag: string }): string =>
  'detail' in error && typeof error.detail === 'string' ? error.detail : error._tag

const refusedRead = (at: string, detail: string) =>
  new ArtifactClaimError({ fact: 'read', at, detail })

/**
 * Reads `raw.codecVersion` without crashing on null-prototype objects or throwing
 * getters/coercions; returns a version `ArtifactDecodeError` when present and unsupported,
 * and records whether an own valid `codecVersion` was observed so callers avoid reading it twice.
 */
export const codecVersionError = (
  raw: unknown,
  found?: { present: boolean },
): ArtifactDecodeError | undefined => {
  if (typeof raw !== 'object' || raw === null) return undefined
  let present: boolean
  let version: unknown
  let own = false
  try {
    present = 'codecVersion' in raw
    if (!present) return undefined
    version = (raw as { readonly codecVersion?: unknown }).codecVersion
    own = Object.hasOwn(raw, 'codecVersion')
  } catch {
    return new ArtifactDecodeError({
      phase: 'version',
      path: '$.codecVersion',
      detail: `unreadable codecVersion; expected ${CODEC_VERSION}`,
    })
  }
  if (version === CODEC_VERSION) {
    if (found !== undefined) found.present = own
    return undefined
  }
  const shown =
    typeof version === 'number' || typeof version === 'boolean'
      ? String(version)
      : version === null
        ? 'null'
        : typeof version
  return new ArtifactDecodeError({
    phase: 'version',
    path: '$.codecVersion',
    detail: `unsupported codecVersion ${shown}; expected ${CODEC_VERSION}: write the definition, or the history that holds it, again with this version of MetaKit`,
  })
}

type PathEntry = Extract<ArtifactEntry, { readonly _tag: 'Path' }>

/**
 * The reads that give a value wherever `nodes[index]` gives `held`: `Null.isNull(x)` is false only
 * where `x` holds one. The decoder narrows a branch by them and the projector keys a node by them, so
 * a term shared by a guarded branch and another is asked once in each.
 */
export const presentWhere = (
  nodes: ReadonlyArray<ArtifactEntry>,
  index: number,
  held: boolean,
): ReadonlyArray<PathEntry> => {
  const entry = nodes[index]
  if (entry?._tag !== 'Call' || entry.op._tag !== 'Core') return []
  const [first] = entry.args
  if (first === undefined) return []
  switch (entry.op.id) {
    case 'bool.not':
      return presentWhere(nodes, first, !held)
    case 'null.isNull': {
      return held ? [] : [nodes[first]].filter(entry => entry?._tag === 'Path')
    }
    default:
      return []
  }
}

type DeclaredAt = (prefix: ReadonlyArray<string>) => Option.Option<SchemaAST.AST>

/** A guard proves presence within the case that selected this declaration. Reuse the
 * same member object within a decode so shared subgraphs have stable scope keys. */
export const presenceResolver = () => {
  const presentOf = new Map<SchemaAST.AST, Option.Option<SchemaAST.AST>>()
  return (
    narrowed: ReadonlyArray<Narrowing>,
    binder: Node.Binder | undefined,
    segments: ReadonlyArray<string>,
    wide: Option.Option<SchemaAST.AST>,
    declaredAt: DeclaredAt,
  ): Narrowing | undefined => {
    const raw = Option.orElse(narrowedRaw(narrowed, binder, segments), () => wide)
    const reach = readReach(narrowed, binder, segments, declaredAt)
    if (reach === 'open' || Option.isNone(raw)) return undefined
    if (reach === 'required' && !mayHold(raw.value).noValue) return undefined
    const known = presentOf.get(raw.value) ?? presentMember(raw.value)
    presentOf.set(raw.value, known)
    if (Option.isSome(known)) return { binder, prefix: segments, member: known.value }
    return undefined
  }
}

/** Both bundle checks visit the condition before applying its proof separately to each arm. */
export const bundleBranches = (nodes: ReadonlyArray<ArtifactEntry>, root: SchemaAST.AST) => {
  const presence = presenceResolver()
  const declaredAt: DeclaredAt = prefix => resolveRawSegments(root, prefix)
  return <E>(
    entry: Extract<ArtifactEntry, { readonly _tag: 'If' }>,
    narrowed: ReadonlyArray<Narrowing>,
    visit: (index: number, scope: ReadonlyArray<Narrowing>) => Effect.Effect<void, E>,
  ) => {
    const branch = (held: boolean) => {
      const added: Array<Narrowing> = []
      for (const { segments } of presentWhere(nodes, entry.cond, held)) {
        const found = presence(narrowed, undefined, segments, declaredAt(segments), declaredAt)
        if (found !== undefined) added.push(found)
      }
      return added.length === 0 ? narrowed : [...narrowed, ...added]
    }
    return Effect.gen(function* () {
      yield* visit(entry.cond, narrowed)
      yield* visit(entry.then, branch(true))
      yield* visit(entry.otherwise, branch(false))
    })
  }
}

/**
 * Builds a structural key function for the `narrowed` scope at each postorder node index,
 * projecting away narrowings whose prefix cannot match any `Path` reachable from that node.
 * Keeps `Match` DAG decoding linear when outer narrowings do not affect shared subgraphs.
 */
export const narrowingProjector = (
  nodes: ReadonlyArray<ArtifactEntry>,
): ((index: number, narrowed: ReadonlyArray<Narrowing>) => string) => {
  const prefixByKey = new Map<string, number>()
  const prefixes: Array<ReadonlyArray<string>> = []
  const narrows = (prefix: ReadonlyArray<string>) => {
    const key = JSON.stringify(prefix)
    if (!prefixByKey.has(key)) {
      prefixByKey.set(key, prefixes.length)
      prefixes.push(prefix)
    }
  }
  for (const entry of nodes) {
    if (entry._tag === 'If') {
      for (const held of [true, false]) {
        for (const { segments } of presentWhere(nodes, entry.cond, held)) narrows(segments)
      }
    }
    if (entry._tag !== 'Match') continue
    const on = nodes[entry.on]
    if (on === undefined || on._tag !== 'Path' || on.segments.length === 0) continue
    narrows(on.segments.slice(0, -1))
  }
  if (prefixes.length === 0) return () => ''
  const words = Math.ceil(prefixes.length / 32)
  const reachable: Array<Uint32Array> = []
  for (const entry of nodes) {
    const bits = new Uint32Array(words)
    if (entry._tag === 'Path') {
      for (let k = 0; k < prefixes.length; k++) {
        if (isLiteralPrefix(prefixes[k]!, entry.segments)) bits[k >>> 5]! |= 1 << (k & 31)
      }
      reachable.push(bits)
      continue
    }
    for (const child of childrenOf(entry)) {
      const childBits = reachable[child]
      if (childBits === undefined) continue
      for (let w = 0; w < words; w++) bits[w]! |= childBits[w]!
    }
    reachable.push(bits)
  }
  const binderIds = new Map<Node.Binder, number>()
  const astIds = new Map<SchemaAST.AST, number>()
  const binderId = (binder: Node.Binder | undefined): number => {
    if (binder === undefined) return -1
    let id = binderIds.get(binder)
    if (id === undefined) binderIds.set(binder, (id = binderIds.size))
    return id
  }
  const astId = (ast: SchemaAST.AST): number => {
    let id = astIds.get(ast)
    if (id === undefined) astIds.set(ast, (id = astIds.size))
    return id
  }
  return (index, narrowed) => {
    if (narrowed.length === 0) return ''
    const bits = reachable[index]
    if (bits === undefined) return ''
    const parts: Array<string> = []
    for (const { binder, prefix, member } of narrowed) {
      const bit = prefixByKey.get(JSON.stringify(prefix))
      if (bit === undefined || (bits[bit >>> 5]! & (1 << (bit & 31))) === 0) continue
      parts.push(`${binderId(binder)}:${bit}:${astId(member)}`)
    }
    return parts.join('|')
  }
}

/**
 * The first of `candidates`, the Schemas the receiver may read at `at`, whose
 * interface is `carried`; refuses, naming the first, where none is. A
 * carried `null` is refused whenever any candidate carries a Schema, so
 * stripping `read` to `null` cannot bypass interface verification.
 */
export const chooseRead = (
  carried: PortableLiteral,
  candidates: ReadonlyArray<Option.Option<SchemaAST.AST>>,
  at: string,
): Effect.Effect<Option.Option<SchemaAST.AST>, ArtifactClaimError> =>
  Effect.gen(function* () {
    if (carried === null) {
      if (candidates.some(Option.isSome)) {
        return yield* refusedRead(
          at,
          `path "${at}" carries a null read interface where the receiver resolves a Schema`,
        )
      }
      return Option.none()
    }
    const claimed = yield* canonicalText(carried, at, 'the carried interface')
    let first: string | undefined
    for (const candidate of candidates) {
      const own = yield* interfaceOfRead(candidate, at).pipe(
        Effect.mapError(error =>
          refusedRead(
            at,
            `the receiver's Schema at ${at} has no interface to check the carried one against: ${why(error)}`,
          ),
        ),
      )
      const text = yield* canonicalText(own, at, "the receiver's interface")
      if (text === claimed) return candidate
      first ??= text
    }
    return yield* refusedRead(
      at,
      `the artifact carries the interface ${bounded(claimed)}; the receiver's Schema there gives ${first ?? 'none'}`,
    )
  })

/** What a position is read as where the receiver has no Schema for it. */
export const UNDESCRIBED: ReadonlyArray<HeldRead> = ['storage']

/**
 * What a term's reads start in, which only the decoder called knows: a value of
 * the receiver's Schema, or a record of named slices (`state`, `input`). It is
 * the forms a read may take that start in, besides its Schema's own. A step's
 * terms are written over slices no Schema describes, so they read the record as
 * storage; a value of a Schema is read as the Schema says.
 */
export type Start = ReadonlyArray<HeldRead>
export const FROM_VALUE: Start = []
export const FROM_SLICES: Start = UNDESCRIBED

/**
 * Refuses a path whose carried `forms` (`Node.PathNode.forms`, absent: all
 * storage) read some position otherwise than the receiver does. `takenAt(i)`
 * gives the forms the receiver reads position `i` in (the start or
 * element first). No other is taken, even where the Schema there admits no
 * Option ('exact'): 'option' and 'storage' open what reads as an Option, and
 * plain data can spell the key `~effect/Option` where its Schema names it.
 */
export const checkForms = (
  carried: ReadonlyArray<HeldRead> | undefined,
  positions: number,
  takenAt: (position: number) => ReadonlyArray<HeldRead>,
  at: string,
): Effect.Effect<void, ArtifactClaimError> => {
  for (let position = 0; position < positions; position++) {
    const claimed = formAt(carried, position)
    const taken = takenAt(position)
    if (!taken.includes(claimed)) {
      return Effect.fail(
        refusedRead(
          at,
          carried === undefined
            ? `path "${at}" carries no forms, which say how each of its positions is read: encode the artifact again from a path built from a Schema`
            : `path "${at}" carries the form ${claimed} at position ${position}, where the receiver reads ${taken.join(' or ')}`,
        ),
      )
    }
  }
  return Effect.void
}

/** One consistent Schema view (either narrowed or wide) of a path and all its prefixes. */
interface PathCandidate {
  readonly raw: Option.Option<SchemaAST.AST>
  readonly read: Option.Option<SchemaAST.AST>
  /** The forms the receiver reads a position in: its own, and at the start those of `Start` too. */
  readonly formsAt: (position: number) => ReadonlyArray<HeldRead>
}

/** Couple each read with its own forms, preferring the narrowed view when both exist. */
export const pathCandidates = (
  narrowed: ReadonlyArray<Narrowing>,
  binder: Node.Binder | undefined,
  segments: ReadonlyArray<string>,
  wideRaw: Option.Option<SchemaAST.AST>,
  declaredAt: (prefix: ReadonlyArray<string>) => Option.Option<SchemaAST.AST>,
  start: Start,
): ReadonlyArray<PathCandidate> => {
  const formsBy =
    (schemaAt: (prefix: ReadonlyArray<string>) => Option.Option<SchemaAST.AST>) =>
    (position: number): ReadonlyArray<HeldRead> => {
      const schema = schemaAt(segments.slice(0, position))
      if (Option.isNone(schema)) return UNDESCRIBED
      const own = [formOf(schema.value)]
      return position === 0 && segments.length > 0 && binder === undefined
        ? [...own, ...start]
        : own
    }
  const wideCandidate: PathCandidate = {
    raw: wideRaw,
    read: Option.map(wideRaw, readerAst),
    formsAt: formsBy(declaredAt),
  }
  const narrowedEndRaw = narrowedRaw(narrowed, binder, segments)
  if (Option.isNone(narrowedEndRaw)) return [wideCandidate]
  const selected: PathCandidate = {
    raw: narrowedEndRaw,
    read: Option.map(narrowedEndRaw, readerAst),
    formsAt: formsBy(prefix =>
      Option.orElse(narrowedRaw(narrowed, binder, prefix, true), () => declaredAt(prefix)),
    ),
  }
  const candidates = [selected]
  // Inside a presence guard the sender can still use the original field of the
  // selected variant (Opt.map). Its storage forms are those of that same case.
  const enclosing = narrowedRaw(narrowed, binder, segments, true)
  if (Option.isSome(enclosing) && enclosing.value !== narrowedEndRaw.value) {
    candidates.push({
      raw: enclosing,
      read: Option.map(enclosing, readerAst),
      formsAt: selected.formsAt,
    })
  }
  if (Option.isSome(wideRaw)) candidates.push(wideCandidate)
  return candidates
}

/**
 * Validate `(carriedRead, carriedForms)` as a coupled pair against a single
 * candidate in `candidates`, so a narrowed `read` can never be paired with a
 * wide candidate's `forms` or vice versa. Returns the winning candidate.
 */
export const choosePathClaim = (
  carriedRead: PortableLiteral,
  wire: WireRead | undefined,
  positions: number,
  offered: ReadonlyArray<PathCandidate>,
  at: string,
): Effect.Effect<PathCandidate, ArtifactClaimError> =>
  Effect.gen(function* () {
    const plan = fromWire(wire, positions - 1)
    const carriedForms = wire === undefined ? undefined : plan.positions
    // A read that ends in the logical conversion gives a declared value only where that changes none.
    const candidates =
      carriedRead === null || wire === undefined // which `checkForms` refuses below
        ? offered
        : offered.filter(({ read }) => Option.isNone(read) || Option.isSome(resultOf(plan, read)))
    if (candidates.length === 0)
      return yield* refusedRead(at, 'A logical terminal cannot claim the declared result')
    if (carriedRead === null) {
      if (candidates.some(candidate => Option.isSome(candidate.read))) {
        return yield* refusedRead(
          at,
          `path "${at}" carries a null read interface where the receiver resolves a Schema`,
        )
      }
      yield* checkForms(carriedForms, positions, () => UNDESCRIBED, at)
      return { raw: Option.none(), read: Option.none(), formsAt: () => UNDESCRIBED }
    }
    const claimed = yield* canonicalText(carriedRead, at, 'the carried interface')
    let first: string | undefined
    const matchedRead: Array<PathCandidate> = []
    for (const candidate of candidates) {
      const own = yield* interfaceOfRead(candidate.read, at).pipe(
        Effect.mapError(error =>
          refusedRead(
            at,
            `the receiver's Schema at ${at} has no interface to check the carried one against: ${why(error)}`,
          ),
        ),
      )
      const text = yield* canonicalText(own, at, "the receiver's interface")
      if (text === claimed) matchedRead.push(candidate)
      first ??= text
    }
    if (matchedRead.length === 0) {
      return yield* refusedRead(
        at,
        `the artifact carries the interface ${bounded(claimed)}; the receiver's Schema there gives ${first ?? 'none'}`,
      )
    }
    let firstFormError: ArtifactClaimError | undefined
    for (const candidate of matchedRead) {
      const result = yield* Effect.result(
        checkForms(carriedForms, positions, candidate.formsAt, at),
      )
      if (result._tag === 'Success') return candidate
      firstFormError ??= result.failure
    }
    return yield* firstFormError!
  })

/** Refuses unless `carried` is the interface of `ast`, the one Schema the receiver reads at `at`. */
export const checkRead = (
  carried: PortableLiteral,
  ast: Option.Option<SchemaAST.AST>,
  at: string,
): Effect.Effect<void, ArtifactClaimError> => Effect.asVoid(chooseRead(carried, [ast], at))

/**
 * Refuses unless `carried` is what a call of `op`, the receiver's registered
 * operation of that name, holds as `calls`: its definition hash or its
 * signature's hash, or `null` where it declares neither.
 */
export const checkCalls = (
  carried: string | null | undefined,
  op: Node.ForeignOp,
): Effect.Effect<void, ArtifactClaimError> => {
  const at = Node.foreignName(op)
  return callsOf(op, []).pipe(
    Effect.mapError(
      error =>
        new ArtifactClaimError({
          fact: 'calls',
          at,
          detail: `the receiver's ${at} has no meaning to check the carried one against: ${why(error)}`,
        }),
    ),
    Effect.flatMap(own =>
      own === (carried ?? null)
        ? Effect.void
        : Effect.fail(
            new ArtifactClaimError({
              fact: 'calls',
              at,
              detail: `the artifact's call of ${at} means ${bounded(String(carried ?? null))}; the receiver's registered ${at} means ${String(own)}`,
            }),
          ),
    ),
  )
}
