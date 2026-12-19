/**
 * Manifest comparison (`semanticDiff`) and strict untrusted manifest decoding
 * (`decodeManifest`) with Schema validation and referential-integrity checks.
 */
import { Effect, Schema } from 'effect'
import { definitionDomains, type DefinitionKind, type Digest } from './hash.js'
import type { DeclarationId } from './toolingDefinitions.js'
import type { Manifest, ManifestDefinition } from './toolingManifest.js'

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

const ManifestSchema = Schema.Struct({
  format: Schema.Literal('metakit/manifest@2'),
  definitions: Schema.Array(ManifestDefinitionSchema),
  names: Schema.Array(Schema.Tuple([Schema.String, DigestSchema])),
  unhashable: Schema.Array(ManifestUnhashableSchema),
})

const decodeManifestSchema = Schema.decodeUnknownEffect(ManifestSchema)

/**
 * Strictly decode and validate an untrusted `Manifest` value: enforces exact
 * `metakit/manifest@2` schema (rejecting excess properties), valid SHA-256
 * digests, and full referential integrity (unique `contract` hashes, unique
 * `names`, and every `names` / `references` digest present in `definitions`).
 */
export const decodeManifest = (raw: unknown): Effect.Effect<Manifest, ManifestDecodeError> =>
  Effect.gen(function* () {
    const decoded = yield* decodeManifestSchema(raw, { onExcessProperty: 'error' }).pipe(
      Effect.mapError(err => new ManifestDecodeError({ detail: String(err) })),
    )

    const contracts = new Set<string>()
    for (const def of decoded.definitions) {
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

    // cast: every DigestSchema string passed /^sha256:[0-9a-f]{64}$/ and all contracts were verified
    return decoded as unknown as Manifest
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
