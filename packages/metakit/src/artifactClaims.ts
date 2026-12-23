/**
 * The facts an artifact or a bundle carries, checked against the receiver
 * (a fact the sender wrote is a claim until the receiver checks it):
 * each path's `read` against the interface of the Schema the receiver reads
 * there, and each foreign call's `calls` against what the receiver's
 * registered operation of that name means.
 */
import { Effect, Option, type SchemaAST } from 'effect'
import { callsOf } from './artifactCalls.js'
import { childrenOf } from './artifactEntry.js'
import { resolveAstSegments, resolveRawSegments } from './artifactKinds.js'
import {
  ArtifactClaimError,
  ArtifactDecodeError,
  ArtifactLimitError,
  CODEC_VERSION,
  type ArtifactEntry,
  type PortableLiteral,
} from './artifactSchema.js'
import { checkCaseLabels } from './artifactWire.js'
import { canonical, type Hashable } from './hash.js'
import { formAt, type HeldRead } from './heldRead.js'
import * as Node from './node.js'
import { readerAst } from './path.js'
import { formOf } from './pathSchema.js'
import { interfaceOfRead } from './schemaInterface.js'
import { discriminantOf } from './unionDiscriminant.js'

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

/**
 * A `Match` case on a union's tag: inside it, a path under `prefix` (read
 * from the root where `binder` is undefined, else from that fold's element)
 * may read the member the case selects, as `Expr.matchTags` builds it.
 */
export interface Narrowing {
  readonly binder: Node.Binder | undefined
  readonly prefix: ReadonlyArray<string>
  readonly member: SchemaAST.AST
}

/**
 * The raw (unstripped) Schema the innermost case around a path narrows it to,
 * or none where no case narrows it. Kept raw so `formOf` and `PathNode.set`
 * see `Sets.of` and `Arr.keyed` declarations before `readerAst` strips them.
 * With `above`, only a case on a place above `segments` counts: a case says
 * which member a place holds, and not how the place is stored (`Path.reroot`).
 */
const narrowedRaw = (
  narrowed: ReadonlyArray<Narrowing>,
  binder: Node.Binder | undefined,
  segments: ReadonlyArray<string>,
  above = false,
): Option.Option<SchemaAST.AST> => {
  for (let i = narrowed.length - 1; i >= 0; i--) {
    const { binder: of, prefix, member } = narrowed[i]!
    if (
      of === binder &&
      prefix.length + (above ? 1 : 0) <= segments.length &&
      prefix.every((segment, j) => segments[j] === segment)
    ) {
      return resolveRawSegments(member, segments.slice(prefix.length))
    }
  }
  return Option.none()
}

/**
 * The reader Schema the innermost case around a path narrows it to (`narrowed`,
 * innermost last), or none where no case narrows it: the variant's field a
 * case's path reads, where the whole input's field may be of another variant.
 */
export const narrowedRead = (
  narrowed: ReadonlyArray<Narrowing>,
  binder: Node.Binder | undefined,
  segments: ReadonlyArray<string>,
): Option.Option<SchemaAST.AST> => Option.map(narrowedRaw(narrowed, binder, segments), readerAst)

/**
 * Each case's narrowing, by label, of a `Match` on the path `on` where `on`
 * reads the tag of the union `prefix` reads (its `on` without the last
 * segment); none where `on` is no union's tag.
 */
export const caseNarrowings = (
  binder: Node.Binder | undefined,
  on: ReadonlyArray<string>,
  prefix: Option.Option<SchemaAST.AST>,
): ReadonlyMap<string, Narrowing> => {
  const tag = on[on.length - 1]
  const found = Option.flatMap(prefix, discriminantOf)
  if (tag === undefined || Option.isNone(found) || found.value.discriminant !== tag) {
    return new Map()
  }
  const at = on.slice(0, -1)
  return new Map(
    found.value.variants.map(({ tag: label, ast }) => [
      label,
      { binder, prefix: at, member: ast } satisfies Narrowing,
    ]),
  )
}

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

const isPrefixOf = (prefix: ReadonlyArray<string>, segments: ReadonlyArray<string>): boolean =>
  prefix.length <= segments.length && prefix.every((segment, i) => segments[i] === segment)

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
  for (const entry of nodes) {
    if (entry._tag !== 'Match') continue
    const on = nodes[entry.on]
    if (on === undefined || on._tag !== 'Path' || on.segments.length === 0) continue
    const prefix = on.segments.slice(0, -1)
    const key = JSON.stringify(prefix)
    if (!prefixByKey.has(key)) {
      prefixByKey.set(key, prefixes.length)
      prefixes.push(prefix)
    }
  }
  if (prefixes.length === 0) return () => ''
  const words = Math.ceil(prefixes.length / 32)
  const reachable: Array<Uint32Array> = []
  for (const entry of nodes) {
    const bits = new Uint32Array(words)
    if (entry._tag === 'Path') {
      for (let k = 0; k < prefixes.length; k++) {
        if (isPrefixOf(prefixes[k]!, entry.segments)) bits[k >>> 5]! |= 1 << (k & 31)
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

/** Build the ordered `[narrowed, wide]` (or `[wide]`) coupled candidate views for a path. */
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
  return [
    {
      raw: narrowedEndRaw,
      read: Option.map(narrowedEndRaw, readerAst),
      formsAt: formsBy(prefix =>
        Option.orElse(narrowedRaw(narrowed, binder, prefix, true), () => declaredAt(prefix)),
      ),
    },
    wideCandidate,
  ]
}

/**
 * Validate `(carriedRead, carriedForms)` as a coupled pair against a single
 * candidate in `candidates`, so a narrowed `read` can never be paired with a
 * wide candidate's `forms` or vice versa. Returns the winning candidate.
 */
export const choosePathClaim = (
  carriedRead: PortableLiteral,
  carriedForms: ReadonlyArray<HeldRead> | undefined,
  positions: number,
  candidates: ReadonlyArray<PathCandidate>,
  at: string,
): Effect.Effect<PathCandidate, ArtifactClaimError> =>
  Effect.gen(function* () {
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

/**
 * Validate every `Match` node's case labels under its narrowed `Match` scope
 * so nested tagged unions check labels against the narrowed variant's tags.
 */
export const checkMatchLabels = (
  nodes: ReadonlyArray<ArtifactEntry>,
  roots: ReadonlyArray<number>,
  live: ReadonlyArray<Node.Node>,
  root: SchemaAST.AST,
): Effect.Effect<void, ArtifactDecodeError | ArtifactLimitError> => {
  const done = new Set<string>()
  const narrowingKey = narrowingProjector(nodes)
  const maxVisits = Math.max(nodes.length * 16, 64)
  let visits = 0
  const visit = (
    index: number,
    narrowed: ReadonlyArray<Narrowing>,
  ): Effect.Effect<void, ArtifactDecodeError | ArtifactLimitError> =>
    Effect.suspend(() => {
      if (++visits > maxVisits) {
        return Effect.fail(
          new ArtifactLimitError({ kind: 'nodes', limit: maxVisits, actual: visits }),
        )
      }
      const key = `${index},${narrowingKey(index, narrowed)}`
      if (done.has(key)) return Effect.void
      done.add(key)
      const entry = nodes[index]!
      if (entry._tag !== 'Match') {
        return Effect.forEach(childrenOf(entry), child => visit(child, narrowed), { discard: true })
      }
      const on = nodes[entry.on]!
      let onNode = live[entry.on]!
      let narrowings: ReadonlyMap<string, Narrowing> = new Map()
      if (on._tag === 'Path' && on.segments.length > 0) {
        const narrowedOn = narrowedRead(narrowed, undefined, on.segments)
        if (Option.isSome(narrowedOn) && Node.$is('Path')(onNode)) {
          onNode = Node.Path({ ...onNode, ast: narrowedOn })
        }
        const prefix = on.segments.slice(0, -1)
        const prefixAst = Option.orElse(narrowedRead(narrowed, undefined, prefix), () =>
          resolveAstSegments(root, prefix),
        )
        narrowings = caseNarrowings(undefined, on.segments, prefixAst)
      }
      return checkCaseLabels(
        onNode,
        entry.cases.map(([label]) => label),
      ).pipe(
        Effect.andThen(visit(entry.on, narrowed)),
        Effect.andThen(
          Effect.forEach(
            [
              ...entry.cases.map(([label, arm]) => {
                const narrowing = narrowings.get(label)
                return [arm, narrowing === undefined ? narrowed : [...narrowed, narrowing]] as const
              }),
              ...(entry.otherwise === undefined ? [] : [[entry.otherwise, narrowed] as const]),
            ],
            ([arm, inCase]) => visit(arm, inCase),
            { discard: true },
          ),
        ),
      )
    })
  return Effect.forEach(roots, index => visit(index, []), { discard: true })
}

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
