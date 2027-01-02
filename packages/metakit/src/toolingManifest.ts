/**
 * The manifest of a set of named definitions (`docs/semantics.md`, "The manifest"):
 * every definition's hashes, kind, references and canonical form, and a separate
 * table from names to hashes.
 */
import { nodeOf } from './term.js'
import { Effect, Match, Option, Result } from 'effect'
import { derivedCallsOf, hashTable } from './artifactCalls.js'
import { mapChildren } from './artifactEntry.js'
import type { EncodeError } from './artifactSchema.js'
import type { NodeTable } from './artifactTable.js'
import {
  armsOf,
  claimsPayload,
  fnContract,
  fnExecutable,
  machineContract,
  machineExecutable,
  operationContract,
  operationExecutable,
  type DerivedDescriptor,
} from './definitionHash.js'
import { canonical, domains, type Digest, type Hashable, Unhashable } from './hash.js'
import { keptExecutable, type KeptDefinition } from './keptHash.js'
import type { CollectionOpTop } from './keptMake.js'
import type { FoldSpecTop } from './keptMakeFolds.js'
import { languageExecutable } from './languageHash.js'
import { migrationContract, migrationExecutable, migrationParts } from './migrationHash.js'
import * as Node from './node.js'
import { policyExecutable } from './policyHash.js'
import { isTypedRelation, type TypedRelationShape } from './relationHash.js'
import { interfaceOfAst } from './schemaInterface.js'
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
import { ownTransition } from './transitionMade.js'
import { transitionSpec } from './transitionSpecHash.js'

/** One definition of a manifest. */
export interface ManifestDefinition {
  readonly kind: DefinitionKind
  /** The executable hash. */
  readonly hash: Digest
  /** The contract hash, which names the definition in the manifest. An expression claims nothing: its contract is its hash. */
  readonly contract: Digest
  /** The contract hash of each definition this one's hashes hold, sorted: the derived operations it calls, a machine's transitions, typed relations. */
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

const isDerived = (op: Node.ForeignOp): op is DerivedDescriptor => op.definition !== undefined

const operationReferent = (op: DerivedDescriptor): Referent => ({
  key: op,
  name: `${op.id}@${op.version}`,
  compute: () => computeDerivedOperation(op),
})

const relationExecutable = (
  relation: TypedRelationShape,
): Effect.Effect<Hashed<'relation'>, Failure> =>
  Effect.gen(function* () {
    const from = yield* interfaceOfAst(relation.from.ast, `${relation.name}.from`)
    const to = yield* interfaceOfAst(relation.to.ast, `${relation.name}.to`)
    return yield* hashed(domains.relation, {
      name: relation.name,
      from,
      by: relation.by,
      to,
      key: relation.key,
    })
  })

const computeRelation = (relation: TypedRelationShape): Effect.Effect<Computed, Failure> =>
  Effect.map(relationExecutable(relation), executable => ({
    kind: 'relation' as const,
    executable,
    contract: executable,
    nodes: [],
    referents: [],
  }))

const relationReferent = (relation: TypedRelationShape): Referent => ({
  key: relation,
  name: relation.name,
  compute: () => computeRelation(relation),
})

const callsOf = (nodes: ReadonlyArray<Node.Node>): ReadonlyArray<Referent> =>
  derivedCallsOf(nodes).map(operationReferent)

/** Typed relations reached via `RowsOver.Related` in `nodes`. */
const relationsOf = (nodes: ReadonlyArray<Node.Node>): ReadonlyArray<Referent> => {
  const found = new Map<object, TypedRelationShape>()
  const seen = new Set<Node.Node>()
  const visit = (node: Node.Node): void => {
    if (seen.has(node)) return
    seen.add(node)
    Node.$match(node, {
      Lit: () => {},
      Path: () => {},
      Opaque: () => {},
      Call: ({ args }) => args.forEach(visit),
      If: ({ cond, then, otherwise }) => {
        visit(cond)
        visit(then)
        visit(otherwise)
      },
      Match: ({ on, cases, otherwise }) => {
        visit(on)
        for (const [, arm] of cases) visit(arm)
        if (Option.isSome(otherwise)) visit(otherwise.value)
      },
      Rows: rows => {
        visit(Node.rowsSource(rows.over))
        if (Node.RowsOver.$is('Related')(rows.over) && isTypedRelation(rows.over.relation)) {
          found.set(rows.over.relation, rows.over.relation)
        }
        Node.rowsBody(rows).forEach(visit)
      },
    })
  }
  for (const n of nodes) visit(n)
  return [...found.values()].map(relationReferent)
}

const foldDerivedOps = (fold: FoldSpecTop | undefined): ReadonlyArray<Referent> => {
  if (fold === undefined) return []
  return Match.value(fold).pipe(
    Match.tag('Reduce', ({ op }): ReadonlyArray<Referent> =>
      isDerived(op) ? [operationReferent(op)] : [],
    ),
    Match.orElse((): ReadonlyArray<Referent> => []),
  )
}

const groupDerivedOps = (operators: ReadonlyArray<CollectionOpTop>): ReadonlyArray<Referent> =>
  operators.flatMap(op =>
    Match.value(op).pipe(
      Match.tag('Group', g => foldDerivedOps(g.fold)),
      Match.orElse((): ReadonlyArray<Referent> => []),
    ),
  )

const keptReferents = (
  kept: KeptDefinition,
  nodes: ReadonlyArray<Node.Node>,
): ReadonlyArray<Referent> =>
  Match.valueTags(kept, {
    CollectionPipeline: p => [...callsOf(nodes), ...groupDerivedOps(p.operators)],
    FoldPipeline: p => [
      ...callsOf(nodes),
      ...groupDerivedOps(p.operators),
      ...foldDerivedOps(p.fold),
    ],
    Join: j => [
      ...callsOf(nodes),
      ...foldDerivedOps(j.fold),
      ...(isTypedRelation(j.relation) ? [relationReferent(j.relation)] : []),
    ],
  })

/** The payload each entry of `table` is hashed as: the entry with each child replaced by its hash. */
const payloadOf = (table: NodeTable, index: number): Hashable =>
  mapChildren(table.entries[index]!, child => table.hashes[child]!)

/** The canonical text of each node `nodes` reach, in table order. */
const nodeTexts = (
  nodes: ReadonlyArray<Node.Node>,
): Effect.Effect<ReadonlyArray<string>, Failure> =>
  nodes.length === 0
    ? Effect.succeed([])
    : Effect.map(hashTable(nodes), table =>
        table.entries.map((_, index) =>
          textOf({ tag: domains.expr.tag, payload: payloadOf(table, index) }),
        ),
      )

const computeDerivedOperation = (op: DerivedDescriptor): Effect.Effect<Computed, Failure> =>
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

const computePrimitiveOperation = (op: Node.ForeignOp): Effect.Effect<Computed, Failure> =>
  Effect.gen(function* () {
    if (op.args === undefined) {
      return yield* new Unhashable({
        reason: 'opaque',
        detail: `primitive operation "${op.id}@${op.version}" has no argument schemas`,
      })
    }
    const name = Node.foreignName(op)
    const args = yield* Effect.forEach(op.args, (schema, i) =>
      interfaceOfAst(schema.ast, `${name} argument ${i}`),
    )
    const result =
      op.result === undefined ? null : yield* interfaceOfAst(op.result.ast, `${name} result`)
    const executable = yield* hashed(domains.signature, { args, result })
    const contract = yield* hashed(domains.operationContract, {
      executable: executable.hash,
      ensures: [],
      obligations: [],
      nulls: op.nulls,
      claims: claimsPayload(op.claims),
    })
    return {
      kind: 'operation',
      executable,
      contract,
      nodes: [],
      referents: [],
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
      Effect.map(hashTable([nodeOf(expr)]), (table): Computed => {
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
          referents: callsOf([nodeOf(expr)]),
        }
      }),
    Transition: ({ transition }) => computeTransition(ownTransition(transition)),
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
    Operation: ({ operation }) =>
      isDerived(operation)
        ? computeDerivedOperation(operation)
        : computePrimitiveOperation(operation),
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
    Relation: ({ relation }) => {
      const name = relation.name
      return isTypedRelation(relation as unknown)
        ? computeRelation(relation)
        : Effect.fail(
            new Unhashable({
              reason: 'opaque',
              detail: `legacy relation "${name}" has no endpoint schemas`,
            }),
          )
    },
    Policy: ({ policy }) =>
      Effect.gen(function* () {
        const executable = yield* policyExecutable(policy)
        const parts = entryParts(entry).map(part => part.node)
        return {
          kind: 'policy' as const,
          executable,
          contract: executable,
          nodes: yield* nodeTexts(parts),
          referents: [...callsOf(parts), ...relationsOf(parts)],
        }
      }),
    Kept: ({ kept }) =>
      Effect.gen(function* () {
        const executable = yield* keptExecutable(kept)
        const parts = entryParts(entry).map(part => part.node)
        return {
          kind: 'kept' as const,
          executable,
          contract: executable,
          nodes: yield* nodeTexts(parts),
          referents: keptReferents(kept, parts),
        }
      }),
    Language: ({ language }) =>
      Effect.gen(function* () {
        const executable = yield* languageExecutable(language)
        const referents: Array<Referent> = []
        for (const familyName of Object.keys(language.families).sort(byCodeUnits)) {
          const family = language.families[familyName]!
          for (const opName of Object.keys(family).sort(byCodeUnits)) {
            const op = family[opName]!
            if (isDerived(op.descriptor)) {
              referents.push(operationReferent(op.descriptor))
            }
          }
        }
        return {
          kind: 'language' as const,
          executable,
          contract: executable,
          nodes: [],
          referents,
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
 * contract hash. Referenced definitions (called derived operations, machine
 * arms, typed relations) are listed too, named `id@version`, `<machine>.<tag>`,
 * or `<relation.name>` where no entry names them.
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
