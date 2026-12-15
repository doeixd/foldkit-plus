/**
 * The manifest of a set of named definitions and the comparison of two
 * (`docs/semantics.md`, "The manifest"): every definition's hashes, kind,
 * references and canonical form, and a separate table from names to hashes.
 */
import { Effect, Match, Result } from 'effect'
import { derivedCallsOf } from './artifactCalls.js'
import { mapChildren } from './artifactEntry.js'
import type { EncodeError } from './artifactSchema.js'
import { hashTable } from './artifactCalls.js'
import type { NodeTable } from './artifactTable.js'
import {
  armsOf,
  fnContract,
  fnExecutable,
  machineContract,
  machineExecutable,
  operationContract,
  operationExecutable,
  type DerivedDescriptor,
} from './definitionHash.js'
import { canonical, domains, type Digest, type Hashable, Unhashable } from './hash.js'
import { migrationContract, migrationExecutable, migrationParts } from './migrationHash.js'
import type * as Node from './node.js'
import { callParts, entryParts } from './toolingAnalysis.js'
import {
  DuplicateDeclarationError,
  type DeclarationId,
  type DefinitionEntry,
  type DefinitionKind,
} from './toolingDefinitions.js'
import {
  hashed,
  transitionContract,
  transitionExecutable,
  transitionParts,
  type Hashed,
  type TransitionDefinition,
} from './transitionHash.js'
import { transitionSpec } from './transitionSpecHash.js'

/** One definition of a manifest. */
export interface ManifestDefinition {
  readonly kind: DefinitionKind
  /** The executable hash. */
  readonly hash: Digest
  /** The contract hash, which names the definition in the manifest. An expression claims nothing: its contract is its hash. */
  readonly contract: Digest
  /** The contract hash of each definition this one's hashes hold, sorted: the derived operations it calls, a machine's transitions. */
  readonly references: ReadonlyArray<Digest>
  /**
   * The text each hash is the SHA-256 of: the canonical JSON of `[tag,
   * payload]`; `nodes` holds that text for each node of the definition's
   * expressions, children before parents, so every node hash a payload holds
   * can be checked too.
   */
  readonly canonical: {
    readonly executable: string
    readonly contract: string
    readonly nodes: ReadonlyArray<string>
  }
}

/** A named definition with no hash, and why (`Artifact.Hash.Unhashable`). */
export interface ManifestUnhashable {
  readonly name: DeclarationId
  readonly reason: Unhashable['reason']
  readonly detail: string
}

/** A deterministic description of a set of named definitions (`manifest`). */
export interface Manifest {
  readonly format: 'metakit/manifest@2'
  /** Every definition, the named ones and every one they refer to, sorted by contract hash. */
  readonly definitions: ReadonlyArray<ManifestDefinition>
  /** Each name and the contract hash of the definition it names, sorted by name. */
  readonly names: ReadonlyArray<readonly [name: DeclarationId, contract: Digest]>
  readonly unhashable: ReadonlyArray<ManifestUnhashable>
}

type Failure = Unhashable | EncodeError

/** A definition met while building: its hashes and the definitions they refer to. */
interface Computed {
  readonly kind: DefinitionKind
  readonly executable: Hashed<string>
  readonly contract: Hashed<string>
  readonly nodes: ReadonlyArray<string>
  readonly referents: ReadonlyArray<Referent>
}

/** A definition another refers to: the name it takes where no entry names it, and how to hash it. */
interface Referent {
  readonly key: object
  readonly name: DeclarationId
  readonly compute: () => Effect.Effect<Computed, Failure>
}

const operationReferent = (op: DerivedDescriptor): Referent => ({
  key: op,
  name: `${op.id}@${op.version}`,
  compute: () => computeOperation(op),
})

const callsOf = (nodes: ReadonlyArray<Node.Node>): ReadonlyArray<Referent> =>
  derivedCallsOf(nodes).map(operationReferent)

/** The payload each entry of `table` is hashed as: the entry with each child replaced by its hash. */
const payloadOf = (table: NodeTable, index: number): Hashable =>
  mapChildren(table.entries[index]!, child => table.hashes[child]!)

/** The canonical text of each node `nodes` reach, in table order. */
const nodeTexts = (
  nodes: ReadonlyArray<Node.Node>,
): Effect.Effect<ReadonlyArray<string>, Failure> =>
  Effect.map(hashTable(nodes), table =>
    table.entries.map((_, index) =>
      textOf({ tag: domains.expr.tag, payload: payloadOf(table, index) }),
    ),
  )

const computeOperation = (op: DerivedDescriptor): Effect.Effect<Computed, Failure> =>
  Effect.gen(function* () {
    const executable = yield* operationExecutable(op)
    const parts = callParts(op.definition).map(part => part.node)
    return {
      kind: 'operation',
      executable,
      contract: yield* operationContract(op, executable.hash),
      nodes: yield* nodeTexts(parts),
      referents: callsOf(parts),
    }
  })

const computeTransition = (transition: TransitionDefinition): Effect.Effect<Computed, Failure> =>
  Effect.gen(function* () {
    const executable = yield* transitionExecutable(transition)
    const parts = transitionParts(transition).map(part => part.node)
    return {
      kind: 'transition',
      executable,
      contract: yield* transitionContract(transition, executable.hash),
      nodes: yield* nodeTexts(parts),
      referents: callsOf(parts),
    }
  })

const computeEntry = (entry: DefinitionEntry): Effect.Effect<Computed, Failure> =>
  Match.valueTags(entry, {
    Expr: ({ expr }) =>
      Effect.map(hashTable([expr.node]), (table): Computed => {
        const root = table.roots[0]!
        const executable = {
          tag: domains.expr.tag,
          payload: payloadOf(table, root),
          hash: table.hashes[root]!,
        }
        return {
          kind: 'expr',
          executable,
          contract: executable,
          nodes: table.entries.map((_, index) =>
            textOf({ tag: domains.expr.tag, payload: payloadOf(table, index) }),
          ),
          referents: callsOf([expr.node]),
        }
      }),
    Transition: ({ transition }) => computeTransition(transition),
    TransitionContract: ({ contract }) =>
      Effect.gen(function* () {
        const spec = yield* transitionSpec(contract)
        const parts = entryParts(entry).map(part => part.node)
        return {
          kind: 'transition-spec' as const,
          executable: spec,
          contract: spec,
          nodes: yield* nodeTexts(parts),
          referents: callsOf(parts),
        }
      }),
    Fn: ({ fn }) =>
      Effect.gen(function* () {
        const executable = yield* fnExecutable(fn)
        const parts = entryParts(entry).map(part => part.node)
        return {
          kind: 'fn' as const,
          executable,
          contract: yield* fnContract(fn, executable.hash),
          nodes: yield* nodeTexts(parts),
          referents: callsOf(parts),
        }
      }),
    Operation: ({ operation }) => computeOperation(operation),
    Machine: ({ id, machine }) =>
      Effect.gen(function* () {
        const executable = yield* machineExecutable(machine)
        return {
          kind: 'machine' as const,
          executable,
          contract: yield* machineContract(machine, executable.hash),
          nodes: [],
          referents: armsOf(machine).map(([tag, transition]): Referent => ({
            key: transition,
            name: `${id}.${tag}`,
            compute: () => computeTransition(transition),
          })),
        }
      }),
    Migration: ({ migration }) =>
      Effect.gen(function* () {
        const executable = yield* migrationExecutable(migration)
        const parts = migrationParts(migration).map(part => part.node)
        return {
          kind: 'migration' as const,
          executable,
          contract: yield* migrationContract(migration, executable.hash),
          nodes: yield* nodeTexts(parts),
          referents: callsOf(parts),
        }
      }),
  })

const byCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

const sortedUnique = <A extends string>(values: Iterable<A>): ReadonlyArray<A> =>
  [...new Set(values)].sort(byCodeUnits)

// The payload was hashed, so canonical JSON has already written it once.
const textOf = ({ tag, payload }: Pick<Hashed<string>, 'tag' | 'payload'>): string =>
  Result.getOrThrow(canonical([tag, payload]))

/**
 * Describe `entries` as a `Manifest`: each definition's executable and
 * contract hashes, kind, references and canonical form, and each name's
 * contract hash. The definitions a named one refers to are listed too (a
 * derived operation it calls, a machine's transitions), named `id@version`
 * and `<machine>.<tag>` where no entry names them. References come from the
 * definitions themselves; `dependsOn` is not read. Two entries named alike,
 * or a reference whose name is taken by another definition, fail with
 * `DuplicateDeclarationError`; a definition with no hash is listed in
 * `unhashable` with its reason.
 */
export const manifest = (
  entries: ReadonlyArray<DefinitionEntry>,
): Effect.Effect<Manifest, DuplicateDeclarationError | EncodeError> =>
  Effect.gen(function* () {
    const ids = new Set<DeclarationId>()
    for (const { id } of entries) {
      if (ids.has(id)) {
        return yield* new DuplicateDeclarationError({
          id,
          detail: `duplicate declaration id "${id}"`,
        })
      }
      ids.add(id)
    }
    const definitions = new Map<Digest, ManifestDefinition>()
    const unhashable: Array<ManifestUnhashable> = []
    const recorded = new Map<object, Digest>()
    const referred: Array<readonly [DeclarationId, Digest]> = []

    const noHash = (name: DeclarationId) => (error: Unhashable) =>
      Effect.sync(() => {
        unhashable.push({ name, reason: error.reason, detail: error.detail })
      })

    // Records `computed` and every definition it refers to; returns its contract hash.
    const record = (computed: Computed): Effect.Effect<Digest, EncodeError> =>
      Effect.gen(function* () {
        const references: Array<Digest> = []
        for (const referent of computed.referents) {
          let contract = recorded.get(referent.key)
          if (contract === undefined) {
            // A referent's executable hash is in this one's, so only its own claims can lack one.
            const own = yield* referent.compute().pipe(
              Effect.flatMap(record),
              Effect.map((hash): Digest | undefined => hash),
              Effect.catchTag('Unhashable', error =>
                Effect.as(noHash(referent.name)(error), undefined),
              ),
            )
            if (own === undefined) continue
            contract = own
            recorded.set(referent.key, contract)
            referred.push([referent.name, contract])
          }
          references.push(contract)
        }
        const contract = computed.contract.hash
        definitions.set(contract, {
          kind: computed.kind,
          hash: computed.executable.hash,
          contract,
          references: sortedUnique(references),
          canonical: {
            executable: textOf(computed.executable),
            contract: textOf(computed.contract),
            nodes: computed.nodes,
          },
        })
        return contract
      })

    const named = new Map<DeclarationId, Digest>()
    for (const entry of entries) {
      yield* computeEntry(entry).pipe(
        Effect.flatMap(record),
        Effect.flatMap(contract => Effect.sync(() => named.set(entry.id, contract))),
        Effect.catchTag('Unhashable', noHash(entry.id)),
      )
    }
    const hasName = new Set(named.values())
    const byName = [...referred].sort(([a, x], [b, y]) => byCodeUnits(a, b) || byCodeUnits(x, y))
    for (const [name, contract] of byName) {
      if (hasName.has(contract)) continue
      const taken = named.get(name)
      if (taken !== undefined && taken !== contract) {
        return yield* new DuplicateDeclarationError({
          id: name,
          detail: `"${name}" names a definition another one refers to, and another definition besides`,
        })
      }
      named.set(name, contract)
      hasName.add(contract)
    }
    return {
      format: 'metakit/manifest@2',
      definitions: [...definitions.values()].sort((a, b) => byCodeUnits(a.contract, b.contract)),
      names: [...named.entries()].sort(([a], [b]) => byCodeUnits(a, b)),
      unhashable: unhashable.sort((a, b) => byCodeUnits(a.name, b.name)),
    }
  })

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
    for (const name of names) {
      if (was.includes(name)) {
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
    if (ownForm(beforeDefs.get(previous)!) === ownForm(afterDefs.get(contract)!)) {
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
