/**
 * Per-definition fact and dependency-edge walkers for `toolingRelations.ts`.
 * Enforces all `Certainty.Exact` vs `May` vs `Unknown` soundness rules across
 * all 11 indexed definition kinds.
 */
import { Match, Option, type SchemaAST } from 'effect'
import { armsOf } from './definitionHash.js'
import { of as footprintOf, readsAt, segmentsOf, type Reads } from './footprint.js'
import type { KeptPipeline } from './keptMake.js'
import type { RowTerm } from './keptMakeFolds.js'
import { migrationParts } from './migrationHash.js'
import * as Node from './node.js'
import { format as formatPath } from './path.js'
import { Root } from './place.js'
import { isTypedRelation } from './relationHash.js'
import type { DeclarationId, DefinitionEntry, DependencyEdge } from './toolingDefinitions.js'
import {
  addEdge,
  addFact,
  Certainty,
  cmpStr,
  collectBoundRowReads,
  collectFoldTerms,
  collectKeptOps,
  collectPathRootAsts,
  DependencyEdgeKind,
  emitReads,
  FactKind,
  normalizePath,
  resolveOpEdges,
  resolveRelationRef,
  walkNodeEdges,
  type DerivedFact,
  type NormalizedPath,
  type ResolutionTables,
} from './toolingRelationKinds.js'
import { transitionParts } from './transitionHash.js'

const isTrivialTrue = (node: Node.Node): boolean => Node.$is('Lit')(node) && node.value === true

const pushFact = (
  facts: Map<string, DerivedFact>,
  relation: FactKind,
  target: string,
  certainty: Certainty,
  detail?: string,
  path?: NormalizedPath,
): void =>
  addFact(facts, {
    relation,
    target,
    certainty,
    detail: Option.fromUndefinedOr(detail),
    path: Option.fromUndefinedOr(path),
  })

const guardFact = (facts: Map<string, DerivedFact>, target: string): void =>
  pushFact(facts, FactKind.RequiresGuard, target, Certainty.Exact())

const analyzeCallLike = (
  whereNodes: ReadonlyArray<Node.Node>,
  oblNodes: ReadonlyArray<Node.Node>,
  bodyNode: Node.Node,
  ensNodes: ReadonlyArray<Node.Node>,
  tables: ResolutionTables,
  facts: Map<string, DerivedFact>,
  edges: Map<string, DependencyEdge>,
): void => {
  const rootAsts = collectPathRootAsts([...whereNodes, ...oblNodes, bodyNode, ...ensNodes])
  for (const n of whereNodes) {
    emitReads(readsAt(n, Root.Env), rootAsts, Option.none(), false, Option.none(), facts)
    walkNodeEdges(n, true, tables, edges)
  }
  if (whereNodes.some(n => !isTrivialTrue(n))) guardFact(facts, 'where')
  emitReads(readsAt(bodyNode, Root.Env), rootAsts, Option.none(), false, Option.none(), facts)
  walkNodeEdges(bodyNode, true, tables, edges)
  for (const n of oblNodes) {
    emitReads(readsAt(n, Root.Env), rootAsts, Option.none(), true, Option.some('check'), facts)
    walkNodeEdges(n, false, tables, edges)
  }
  for (const n of ensNodes) {
    emitReads(readsAt(n, Root.Env), rootAsts, Option.none(), true, Option.some('ensures'), facts)
    walkNodeEdges(n, false, tables, edges)
  }
}

/** Derive facts and dependency edges for a single `DefinitionEntry`. */
export const analyzeEntryRelations = (
  entry: DefinitionEntry,
  tables: ResolutionTables,
  implementsContractIds: Set<DeclarationId>,
): {
  readonly facts: ReadonlyArray<DerivedFact>
  readonly edges: ReadonlyArray<DependencyEdge>
} => {
  const facts = new Map<string, DerivedFact>()
  const edges = new Map<string, DependencyEdge>()

  Match.valueTags(entry, {
    Expr: ({ expr }) => {
      const rootAsts = collectPathRootAsts([expr.node])
      emitReads(readsAt(expr.node, Root.Env), rootAsts, Option.none(), false, Option.none(), facts)
      walkNodeEdges(expr.node, true, tables, edges)
    },
    Transition: ({ transition, implements: implRef }) => {
      const rootAsts = collectPathRootAsts(transitionParts(transition).map(p => p.node))
      const stateAst = Option.map(transition.stateSchema, s => s.ast)
      const fp = footprintOf(transition)
      emitReads(fp.reads, rootAsts, stateAst, false, Option.none(), facts)
      for (const [places, cert] of [
        [fp.writes.must, Certainty.Exact()],
        [fp.writes.may, Certainty.May()],
      ] as const) {
        for (const place of places) {
          const norm = normalizePath(segmentsOf(place), rootAsts, stateAst)
          pushFact(facts, FactKind.WritesPath, norm.display, cert, undefined, norm)
        }
      }
      if (!isTrivialTrue(transition.when.node)) guardFact(facts, 'when')
      for (const emit of transition.emits) {
        pushFact(
          facts,
          FactKind.EmitsRecord,
          emit.tag,
          Option.isNone(emit.when) ? Certainty.Exact() : Certainty.May(),
        )
        if (Option.isSome(emit.when)) walkNodeEdges(emit.when.value, true, tables, edges)
        for (const [, field] of emit.fields) {
          walkNodeEdges(field, Option.isNone(emit.when), tables, edges)
        }
      }
      walkNodeEdges(transition.when.node, true, tables, edges)
      for (const write of transition.writes) walkNodeEdges(write.value.node, true, tables, edges)
      if (Option.isSome(transition.ensures)) {
        const ens = transition.ensures.value.node
        emitReads(readsAt(ens, Root.Env), rootAsts, stateAst, true, Option.some('ensures'), facts)
        walkNodeEdges(ens, false, tables, edges)
      }
      if (Option.isSome(implRef)) {
        const targetId = tables.byObject.get(implRef.value.def) ?? implRef.value.address
        const resolved = tables.byObject.has(implRef.value.def)
        if (resolved) implementsContractIds.add(targetId)
        addEdge(edges, {
          to: targetId,
          kind: DependencyEdgeKind.ImplementsContract,
          certainty: Certainty.Exact(),
          resolved,
          detail: Option.none(),
        })
      }
    },
    TransitionContract: ({ contract }) => {
      const reqNodes = contract.requiresClauses.map(c => c.node)
      const ensNodes = contract.ensuresClauses.map(c => c.node)
      const rootAsts = collectPathRootAsts([...reqNodes, ...ensNodes])
      const stateAst = Option.some(contract.stateSchema.ast)
      for (const n of reqNodes) {
        emitReads(readsAt(n, Root.Env), rootAsts, stateAst, false, Option.none(), facts)
        walkNodeEdges(n, true, tables, edges)
      }
      if (reqNodes.some(n => !isTrivialTrue(n))) guardFact(facts, 'requires')
      for (const n of ensNodes) {
        emitReads(readsAt(n, Root.Env), rootAsts, stateAst, true, Option.some('ensures'), facts)
        walkNodeEdges(n, false, tables, edges)
      }
      Option.match(contract.emitSchemas, {
        onNone: () =>
          pushFact(
            facts,
            FactKind.EmitsRecord,
            '*',
            Certainty.Unknown({ reason: 'unconstrained-emits' }),
          ),
        onSome: schemas => {
          for (const tag of Object.keys(schemas).sort(cmpStr)) {
            pushFact(facts, FactKind.EmitsRecord, tag, Certainty.May())
          }
        },
      })
    },
    Fn: ({ fn }) =>
      analyzeCallLike(
        fn.whereClauses.map(c => c.node),
        fn.obligations.flatMap(o => [
          ...Option.toArray(Option.map(o.when, g => g.node)),
          o.expr.node,
          ...o.ensures.map(e => e.node),
        ]),
        fn.body.node,
        fn.ensuresClauses.map(c => c.node),
        tables,
        facts,
        edges,
      ),
    Operation: ({ operation }) => {
      if (operation.definition === undefined) {
        pushFact(facts, FactKind.ReadsPath, '*', Certainty.Unknown({ reason: 'primitive-op' }))
        return
      }
      const def = operation.definition
      analyzeCallLike(
        def.where,
        def.obligations.flatMap(o => [...Option.toArray(o.when), o.expr, ...o.ensures]),
        def.body,
        def.ensures,
        tables,
        facts,
        edges,
      )
    },
    Machine: ({ machine }) => {
      const arms = armsOf(machine)
      const stateAst = Option.some(machine.stateSchema.ast)
      const rootAsts = collectPathRootAsts(
        arms.flatMap(([, t]) => transitionParts(t).map(p => p.node)),
      )
      const armMustReads: Array<Set<string>> = []
      const armMustWrites: Array<Set<string>> = []
      const allReadPaths = new Map<string, NormalizedPath>()
      const allWritePaths = new Map<string, NormalizedPath>()
      let anyUnknownRead = false

      for (const [tag, arm] of arms) {
        const armId = tables.byObject.get(arm) ?? tables.byObject.get(arm.writes)
        if (armId !== undefined) {
          addEdge(edges, {
            to: armId,
            kind: DependencyEdgeKind.ContainsArm,
            certainty: Certainty.Exact(),
            resolved: true,
            detail: Option.some(tag),
          })
        }
        const fp =
          'accepts' in arm && arm.accepts !== undefined
            ? footprintOf(arm as unknown as Parameters<typeof footprintOf>[0])
            : undefined
        const armReads = fp !== undefined ? fp.reads : readsAt(arm.when.node, Root.Env)
        const mustR = new Set<string>()
        for (const p of armReads.must) {
          const norm = normalizePath(segmentsOf(p), rootAsts, stateAst)
          mustR.add(norm.display)
          allReadPaths.set(norm.display, norm)
        }
        Option.match(armReads.may, {
          onNone: () => {
            anyUnknownRead = true
          },
          onSome: mayP => {
            for (const p of mayP) {
              const norm = normalizePath(segmentsOf(p), rootAsts, stateAst)
              allReadPaths.set(norm.display, norm)
            }
          },
        })
        armMustReads.push(mustR)

        const mustW = new Set<string>()
        const wMust =
          fp !== undefined
            ? fp.writes.must.map(segmentsOf)
            : arm.writes.map(w => ['state', ...w.target])
        const wMay = fp !== undefined ? fp.writes.may.map(segmentsOf) : []
        for (const segs of wMust) {
          const norm = normalizePath(segs, rootAsts, stateAst)
          mustW.add(norm.display)
          allWritePaths.set(norm.display, norm)
        }
        for (const segs of wMay) {
          const norm = normalizePath(segs, rootAsts, stateAst)
          allWritePaths.set(norm.display, norm)
        }
        armMustWrites.push(mustW)
        for (const part of transitionParts(arm)) walkNodeEdges(part.node, false, tables, edges)
      }

      for (const [display, norm] of allReadPaths) {
        const inEvery = armMustReads.length > 0 && armMustReads.every(s => s.has(display))
        pushFact(
          facts,
          FactKind.ReadsPath,
          display,
          inEvery ? Certainty.Exact() : Certainty.May(),
          undefined,
          norm,
        )
      }
      if (anyUnknownRead) {
        pushFact(facts, FactKind.ReadsPath, '*', Certainty.Unknown({ reason: 'opaque-reads' }))
      }
      for (const [display, norm] of allWritePaths) {
        const inEvery = armMustWrites.length > 0 && armMustWrites.every(s => s.has(display))
        pushFact(
          facts,
          FactKind.WritesPath,
          display,
          inEvery ? Certainty.Exact() : Certainty.May(),
          undefined,
          norm,
        )
      }
    },
    Migration: ({ migration }) => {
      const rootAsts = collectPathRootAsts(migrationParts(migration).map(p => p.node))
      const fromAst = Option.some(migration.fromSchema.ast)
      emitReads(
        readsAt(migration.when.node, Root.Env),
        rootAsts,
        fromAst,
        false,
        Option.none(),
        facts,
      )
      walkNodeEdges(migration.when.node, true, tables, edges)
      if (!isTrivialTrue(migration.when.node)) guardFact(facts, 'when')
      emitReads(
        readsAt(migration.transform.node, Root.Env),
        rootAsts,
        fromAst,
        false,
        Option.none(),
        facts,
      )
      walkNodeEdges(migration.transform.node, true, tables, edges)
      if (Option.isSome(migration.ensures)) {
        const ens = migration.ensures.value.node
        emitReads(readsAt(ens, Root.Env), rootAsts, fromAst, true, Option.some('ensures'), facts)
        walkNodeEdges(ens, false, tables, edges)
      }
    },
    Relation: ({ relation }) => {
      if (isTypedRelation(relation as unknown)) {
        const empty = new Map<string, SchemaAST.AST>()
        for (const field of relation.by) {
          pushFact(
            facts,
            FactKind.ReadsPath,
            `from.${field}`,
            Certainty.Exact(),
            'by',
            normalizePath(['row', field], empty, Option.some(relation.from.ast)),
          )
        }
        for (const field of relation.key) {
          pushFact(
            facts,
            FactKind.ReadsPath,
            `to.${field}`,
            Certainty.Exact(),
            'key',
            normalizePath(['row', field], empty, Option.some(relation.to.ast)),
          )
        }
      }
    },
    Policy: ({ policy }) => {
      const alwaysEntries = Object.entries(policy.always)
      const ruleEntries = Object.entries(policy.rules)
      const rootAsts = collectPathRootAsts([
        ...alwaysEntries.map(([, e]) => e.node),
        ...ruleEntries.map(([, e]) => e.node),
      ])
      const rowAst = Option.some(policy.rowSchema.ast)
      const alwaysMust = new Set<string>()
      for (const [, expr] of alwaysEntries) {
        const r = readsAt(expr.node, Root.Env)
        for (const p of r.must) alwaysMust.add(formatPath(segmentsOf(p)))
        emitReads(r, rootAsts, rowAst, false, Option.none(), facts)
        walkNodeEdges(expr.node, true, tables, edges)
      }
      const ruleMustSets: Array<Set<string>> = []
      const ruleDetails: Array<{ readonly ruleName: string; readonly reads: Reads<Root> }> = []
      for (const [ruleName, expr] of ruleEntries) {
        const r = readsAt(expr.node, Root.Env)
        ruleMustSets.push(new Set(r.must.map(p => formatPath(segmentsOf(p)))))
        ruleDetails.push({ ruleName, reads: r })
        walkNodeEdges(expr.node, false, tables, edges)
      }
      for (const { ruleName, reads } of ruleDetails) {
        for (const place of reads.must) {
          const norm = normalizePath(segmentsOf(place), rootAsts, rowAst)
          const inAll =
            alwaysMust.has(norm.display) ||
            (ruleMustSets.length > 0 && ruleMustSets.every(s => s.has(norm.display)))
          pushFact(
            facts,
            FactKind.ReadsPath,
            norm.display,
            inAll ? Certainty.Exact() : Certainty.May(),
            inAll ? undefined : `rule:${ruleName}`,
            norm,
          )
        }
        Option.match(reads.may, {
          onNone: () =>
            pushFact(
              facts,
              FactKind.ReadsPath,
              '*',
              Certainty.Unknown({ reason: 'opaque-reads' }),
              `rule:${ruleName}`,
            ),
          onSome: mayPlaces => {
            for (const place of mayPlaces) {
              const norm = normalizePath(segmentsOf(place), rootAsts, rowAst)
              pushFact(
                facts,
                FactKind.ReadsPath,
                norm.display,
                Certainty.May(),
                `rule:${ruleName}`,
                norm,
              )
            }
          },
        })
      }
      if (alwaysEntries.length > 0 || ruleEntries.length > 0) guardFact(facts, 'policy')
    },
    Kept: ({ kept }) => {
      pushFact(facts, FactKind.ReadsPath, 'source', Certainty.Exact())
      const terms: Array<RowTerm<any, any>> = []
      const reduceOps: Array<Node.ForeignOp> = []
      let sourceAst: Option.Option<SchemaAST.AST> = Option.none()
      let hasFallback = false
      Match.valueTags(kept, {
        CollectionPipeline: (p: KeptPipeline<any, any>) => {
          sourceAst = Option.some(p.source.ast)
          hasFallback = collectKeptOps(p.operators, terms, reduceOps)
        },
        FoldPipeline: p => {
          sourceAst = Option.some(p.source.ast)
          hasFallback = collectKeptOps(p.operators, terms, reduceOps)
          collectFoldTerms(p.fold, terms, reduceOps)
        },
        Join: j => {
          sourceAst = Option.some(j.relation.from.ast)
          resolveRelationRef(
            { relation: j.relation.name, slot: j.relation.slot, object: j.relation },
            true,
            tables,
            edges,
          )
          if (j.fold !== undefined) collectFoldTerms(j.fold, terms, reduceOps)
        },
      })
      const rootAsts = collectPathRootAsts(terms.map(t => t.node))
      for (const term of terms) {
        collectBoundRowReads(term, sourceAst, rootAsts, facts)
        walkNodeEdges(term.node, false, tables, edges)
      }
      for (const op of reduceOps) resolveOpEdges(op, false, tables, edges, 'reduce')
      if (hasFallback) {
        pushFact(facts, FactKind.ReadsPath, '*', Certainty.Unknown({ reason: 'fallback-op' }))
      }
    },
    Language: ({ language }) => {
      for (const familyName of Object.keys(language.families).sort(cmpStr)) {
        const family = language.families[familyName]!
        for (const opName of Object.keys(family).sort(cmpStr)) {
          const op = family[opName]!
          const detail = Option.some(`${familyName}.${opName}`)
          const exactId = tables.byObject.get(op.descriptor)
          if (exactId !== undefined) {
            addEdge(edges, {
              to: exactId,
              kind: DependencyEdgeKind.IncludesOperation,
              certainty: Certainty.Exact(),
              resolved: true,
              detail,
            })
            continue
          }
          const opKey = Node.foreignName(op.descriptor)
          const byName = tables.byOpName.get(opKey)
          if (byName !== undefined && byName.length > 0) {
            for (const id of byName) {
              addEdge(edges, {
                to: id,
                kind: DependencyEdgeKind.IncludesOperation,
                certainty: Certainty.May(),
                resolved: true,
                detail,
              })
            }
          } else {
            addEdge(edges, {
              to: opKey,
              kind: DependencyEdgeKind.IncludesOperation,
              certainty: Certainty.Exact(),
              resolved: false,
              detail,
            })
          }
        }
      }
    },
  })

  return {
    facts: [...facts.values()].sort(
      (a, b) => cmpStr(a.relation.name, b.relation.name) || cmpStr(a.target, b.target),
    ),
    edges: [...edges.values()].sort(
      (a, b) => cmpStr(a.kind.name, b.kind.name) || cmpStr(a.to, b.to),
    ),
  }
}
