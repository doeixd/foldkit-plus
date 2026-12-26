/**
 * Manifest comparison (`semanticDiff`) and strict untrusted manifest decoding
 * (`decodeManifest`) with Schema validation and referential-integrity checks.
 */
import { Effect, Schema } from 'effect'
import { definitionDomains, type DefinitionKind, type Digest } from './hash.js'
import { sha256Hex } from './hashSha256.js'
import { holdsLoneSurrogate } from './portable.js'
import type { DeclarationId } from './toolingDefinitions.js'
import type { Manifest, ManifestDefinition } from './toolingManifest.js'
import { MANIFEST_LIMITS } from './wireLimits.js'
import { describeRefusal, openTaken, readVersion, takeWire } from './wireTake.js'

/** Failure decoding or validating an untrusted `Manifest` JSON payload. */
export class ManifestDecodeError extends Schema.TaggedError<ManifestDecodeError>()(
  'ManifestDecodeError',
  {
    detail: Schema.String,
  },
) {}

/** What `semanticDiff` reports, each list of names sorted. */
export interface ManifestDiff {
  /** A definition whose name changed and nothing else: one contract hash under `from` before and `to` after. */
  readonly renamed: ReadonlyArray<{ readonly from: DeclarationId; readonly to: DeclarationId }>
  /** Named on both sides with another hash, and its own form changed. */
  readonly changed: ReadonlyArray<DeclarationId>
  /** Named on both sides with another hash only because a definition it refers to changed, directly or through others. */
  readonly affected: ReadonlyArray<DeclarationId>
  readonly added: ReadonlyArray<DeclarationId>
  readonly removed: ReadonlyArray<DeclarationId>
  /** The same name and contract hash on both sides. */
  readonly unchanged: ReadonlyArray<DeclarationId>
  /** Names with no hash on either side, which cannot be compared. */
  readonly unhashable: ReadonlyArray<DeclarationId>
}

const byCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

const definitionKindLiterals = Object.values(definitionDomains).map(d => d.kind) as [
  DefinitionKind,
  ...Array<DefinitionKind>,
]

const DigestSchema = Schema.String.pipe(Schema.check(Schema.isPattern(/^sha256:[0-9a-f]{64}$/)))

const ManifestDefinitionSchema = Schema.Struct({
  kind: Schema.Literals(definitionKindLiterals),
  hash: DigestSchema,
  contract: DigestSchema,
  references: Schema.Array(DigestSchema),
  canonical: Schema.Struct({
    executable: Schema.String,
    contract: Schema.String,
    nodes: Schema.Array(Schema.String),
  }),
})

const ManifestUnhashableSchema = Schema.Struct({
  name: Schema.String,
  reason: Schema.Literals(['opaque', 'leaf', 'unidentified', 'cycle']),
  detail: Schema.String,
})

const ManifestFormat = Schema.Literal('metakit/manifest@2')

const ManifestSchema = Schema.Struct({
  format: ManifestFormat,
  definitions: Schema.Array(ManifestDefinitionSchema),
  names: Schema.Array(Schema.Tuple([Schema.String, DigestSchema])),
  unhashable: Schema.Array(ManifestUnhashableSchema),
})

const decodeManifestSchema = Schema.decodeUnknownEffect(ManifestSchema)

const HASHES = /sha256:[0-9a-f]{64}/g
const hashOf = (text: string): string => `sha256:${sha256Hex(text)}`

/**
 * Why `definition`'s texts are not the ones its hashes are of, or none: each
 * hash is its text's, and each node's text is one a hash in the definition
 * names. `semanticDiff` compares the texts and trusts the hashes, so a pair
 * that disagrees would report a changed definition as only affected.
 */
const textsProblem = (definition: ManifestDefinition): string | undefined => {
  const { executable, contract, nodes } = definition.canonical
  if (hashOf(executable) !== definition.hash) return 'its hash is not its executable text’s'
  if (hashOf(contract) !== definition.contract)
    return 'its contract hash is not its contract text’s'
  const named = new Set<string>([definition.hash, definition.contract])
  for (const text of [executable, contract, ...nodes]) {
    for (const hash of text.match(HASHES) ?? []) named.add(hash)
  }
  const stray = nodes.findIndex(text => !named.has(hashOf(text)))
  return stray === -1 ? undefined : `no hash in it names the text of its node ${stray}`
}

/**
 * Strictly decode and validate an untrusted `Manifest` value: reads it once as
 * plain data (`takeWire`), its `format` first; enforces the exact
 * `metakit/manifest@2` Schema (rejecting excess properties), hashes that are
 * the SHA-256 of the canonical texts beside them, and full referential
 * integrity (unique `contract` hashes, unique `names`, and every `names` /
 * `references` digest present in `definitions`). A node's text left out of
 * `canonical.nodes` is not noticed: the hash naming it reads as text there.
 */
export const decodeManifest = (raw: unknown): Effect.Effect<Manifest, ManifestDecodeError> =>
  Effect.gen(function* () {
    const refused = (detail: string) => new ManifestDecodeError({ detail })
    const version = readVersion(raw, 'format')
    if ('refusal' in version) return yield* refused(describeRefusal(version.refusal))
    const { first } = version
    if (first !== undefined && first.value !== ManifestFormat.literal) {
      return yield* refused(`unsupported format; expected ${ManifestFormat.literal}`)
    }
    const got = takeWire(raw, MANIFEST_LIMITS, 0, first)
    if ('refusal' in got) return yield* refused(describeRefusal(got.refusal))
    const shaped = yield* decodeManifestSchema(openTaken(got.taken), {
      onExcessProperty: 'error',
    }).pipe(Effect.mapError(err => refused(String(err))))
    // cast: every hash matched `DigestSchema`; each is checked against its text below.
    const decoded = shaped as unknown as Manifest
    const illFormed = [
      ...decoded.names.map(([name]) => name),
      ...decoded.unhashable.map(u => u.name),
    ].find(holdsLoneSurrogate)
    if (illFormed !== undefined) {
      return yield* refused(`the name ${JSON.stringify(illFormed)} holds half a character`)
    }

    const contracts = new Set<string>()
    for (const def of decoded.definitions) {
      const problem = textsProblem(def)
      if (problem !== undefined) {
        return yield* refused(`definition "${def.contract}": ${problem}`)
      }
      if (contracts.has(def.contract)) {
        return yield* new ManifestDecodeError({
          detail: `duplicate definition contract "${def.contract}"`,
        })
      }
      contracts.add(def.contract)
    }

    const seenNames = new Set<string>()
    for (const [name, contract] of decoded.names) {
      if (seenNames.has(name)) {
        return yield* new ManifestDecodeError({
          detail: `duplicate name entry "${name}"`,
        })
      }
      seenNames.add(name)
      if (!contracts.has(contract)) {
        return yield* new ManifestDecodeError({
          detail: `name "${name}" references unknown contract "${contract}"`,
        })
      }
    }

    for (const def of decoded.definitions) {
      for (const ref of def.references) {
        if (!contracts.has(ref)) {
          return yield* new ManifestDecodeError({
            detail: `definition "${def.contract}" references unknown contract "${ref}"`,
          })
        }
      }
    }

    return decoded
  })

/**
 * `definition`'s canonical texts, its nodes' among them, with every hash
 * written `#`. A hash in them names a node, whose own text is compared here
 * too, or a definition it refers to, which is compared on its own; so two
 * forms are equal where only what it refers to changed.
 */
const ownForm = (definition: ManifestDefinition): string =>
  [definition.canonical.executable, definition.canonical.contract, ...definition.canonical.nodes]
    .map(text => text.replace(/sha256:[0-9a-f]{64}/g, '#'))
    .join('\n')

const groupNames = (
  names: ReadonlyMap<DeclarationId, Digest>,
): ReadonlyMap<Digest, ReadonlyArray<DeclarationId>> => {
  const groups = new Map<Digest, Array<DeclarationId>>()
  for (const [name, contract] of names) {
    const group = groups.get(contract)
    if (group === undefined) groups.set(contract, [name])
    else group.push(name)
  }
  return groups
}

/**
 * Compare two manifests. Definitions are matched by contract hash first: one
 * hash under a name that is gone and a name that is new is `renamed`. The
 * names left are matched by name: another hash is `affected` where the
 * definition's own form (its canonical texts with the hashes of what it
 * refers to set aside) is unchanged, so only something it calls or holds
 * changed, and `changed` otherwise; a name on one side only is `added` or
 * `removed`.
 */
export const semanticDiff = (before: Manifest, after: Manifest): ManifestDiff => {
  const unhashable = new Set([...before.unhashable, ...after.unhashable].map(({ name }) => name))
  const comparable = (m: Manifest) => new Map(m.names.filter(([name]) => !unhashable.has(name)))
  const beforeNames = comparable(before)
  const afterNames = comparable(after)
  const beforeGroups = groupNames(beforeNames)
  const renamed: Array<{ readonly from: DeclarationId; readonly to: DeclarationId }> = []
  const unchanged: Array<DeclarationId> = []
  // A renamed name is on one side only, so one set holds both sides' matched names.
  const matched = new Set<DeclarationId>()
  for (const [contract, names] of groupNames(afterNames)) {
    const was = beforeGroups.get(contract) ?? []
    const wasSet = new Set(was)
    for (const name of names) {
      if (wasSet.has(name)) {
        unchanged.push(name)
        matched.add(name)
      }
    }
    const gone = was.filter(name => !afterNames.has(name)).sort(byCodeUnits)
    const fresh = names.filter(name => !beforeNames.has(name)).sort(byCodeUnits)
    for (let i = 0; i < Math.min(gone.length, fresh.length); i++) {
      renamed.push({ from: gone[i]!, to: fresh[i]! })
      matched.add(gone[i]!).add(fresh[i]!)
    }
  }
  const beforeDefs = new Map(before.definitions.map(d => [d.contract, d]))
  const afterDefs = new Map(after.definitions.map(d => [d.contract, d]))
  const changed: Array<DeclarationId> = []
  const affected: Array<DeclarationId> = []
  const added: Array<DeclarationId> = []
  for (const [name, contract] of afterNames) {
    if (matched.has(name)) continue
    const previous = beforeNames.get(name)
    if (previous === undefined) {
      added.push(name)
      continue
    }
    const prevDef = beforeDefs.get(previous)
    const nextDef = afterDefs.get(contract)
    if (prevDef !== undefined && nextDef !== undefined && ownForm(prevDef) === ownForm(nextDef)) {
      affected.push(name)
    } else {
      changed.push(name)
    }
  }
  const removed = [...beforeNames.keys()].filter(
    name => !matched.has(name) && !afterNames.has(name),
  )
  return {
    renamed: renamed.sort((a, b) => byCodeUnits(a.to, b.to)),
    changed: changed.sort(byCodeUnits),
    affected: affected.sort(byCodeUnits),
    added: added.sort(byCodeUnits),
    removed: removed.sort(byCodeUnits),
    unchanged: unchanged.sort(byCodeUnits),
    unhashable: [...unhashable].sort(byCodeUnits),
  }
}
