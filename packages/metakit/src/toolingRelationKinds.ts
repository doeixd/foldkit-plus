/**
 * Closed `RelationKind` sets (`FactKind`, `DependencyEdgeKind`, `DataFlowEdgeKind`,
 * `EdgeKind`), `Certainty` lattice (`Exact | May | Unknown`), normalized path
 * helpers, and node edge/read walkers shared by `toolingRelations*.ts`.
 */
import { Data, Match, Option, type SchemaAST } from 'effect'
import { readsAt, segmentsOf, type Reads } from './footprint.js'
import type { CollectionOpTop } from './keptMake.js'
import type { FoldSpecTop, RowTerm } from './keptMakeFolds.js'
import { refs, type AnyRefs, type RefOf } from './kitRef.js'
import * as Node from './node.js'
import { cannotRefuse } from './ops/kind.js'
import { format as formatPath } from './path.js'
import { EVERY } from './pathSegments.js'
import { Root } from './place.js'
import type { DeclarationId, DependencyEdge } from './toolingDefinitions.js'

/** Certainty of a derived fact or relationship edge. */
export type Certainty = Data.TaggedEnum<{
  /** Statically guaranteed: structural membership, or an execution fact guaranteed on every admitted run. */
  readonly Exact: {}
  /** Statically reachable on some branch, non-empty row, short-circuit arm, dynamic key/index, or heuristic match. */
  readonly May: {}
  /** Cannot be bounded statically (e.g. `Opaque` with `reads: None`, `FallbackOp`, primitive op body). */
  readonly Unknown: { readonly reason: string }
}>
export const Certainty = /* @__PURE__ */ Data.taggedEnum<Certainty>()

/** Lattice join: `Unknown` absorbs `May` and `Exact`; `May` absorbs `Exact`. */
export const joinCertainty = (a: Certainty, b: Certainty): Certainty => {
  if (Certainty.$is('Unknown')(a)) return a
  if (Certainty.$is('Unknown')(b)) return b
  if (Certainty.$is('May')(a) || Certainty.$is('May')(b)) return Certainty.May()
  return Certainty.Exact()
}

const certaintyRank = (c: Certainty): number =>
  Certainty.$match(c, { Exact: () => 2, May: () => 1, Unknown: () => 0 })

/** Prefer the stronger certainty when deduplicating the same edge/fact. */
const strongerCertainty = (a: Certainty, b: Certainty): Certainty =>
  certaintyRank(a) >= certaintyRank(b) ? a : b

/** Closed set of derived per-definition fact kinds. */
export const FactKind = /* @__PURE__ */ refs('metakit/tooling/FactKind', {
  ReadsPath: { summary: 'Reads a state, row, input, or environment path' },
  WritesPath: { summary: 'Writes a state path' },
  RequiresGuard: { summary: 'Requires a guard or precondition clause' },
  EmitsRecord: { summary: 'Emits a tagged record' },
} as const)
export type FactKind = RefOf<typeof FactKind>

/** Closed set of structural & call dependency edge kinds. */
export const DependencyEdgeKind = /* @__PURE__ */ refs('metakit/tooling/DependencyEdgeKind', {
  CallsOperation: { summary: 'Calls a derived or primitive Operation' },
  ContainsArm: { summary: 'Machine contains a Transition arm' },
  UsesRelation: { summary: 'Folds or joins over a declared Relation' },
  IncludesOperation: { summary: 'Language includes an Operation' },
  ImplementsContract: { summary: 'Transition implements a TransitionContract' },
} as const)
export type DependencyEdgeKind = RefOf<typeof DependencyEdgeKind>

/** Closed set of cross-definition data-flow edge kinds. */
export const DataFlowEdgeKind = /* @__PURE__ */ refs('metakit/tooling/DataFlowEdgeKind', {
  WritesReadField: { summary: 'Writes a path that another definition reads' },
  SharedRead: { summary: 'Reads a path also read by another definition' },
} as const)
export type DataFlowEdgeKind = RefOf<typeof DataFlowEdgeKind>

/** All edge kinds (dependency + data-flow). */
export const EdgeKind = { ...DependencyEdgeKind, ...DataFlowEdgeKind } as const satisfies AnyRefs
export type EdgeKind = DependencyEdgeKind | DataFlowEdgeKind

/** Closed set of all tooling relationship kinds (facts + edges). */
export const RelationKind = { ...FactKind, ...EdgeKind } as const satisfies AnyRefs
export type RelationKind = FactKind | EdgeKind

export type PathSliceRoot =
  | 'state'
  | 'row'
  | 'input'
  | 'supplied'
  | 'principal'
  | 'next'
  | 'bare'
  | 'env'

export interface NormalizedPath {
  readonly display: string
  readonly root: PathSliceRoot
  readonly segments: ReadonlyArray<string>
  readonly hasWildcard: boolean
  readonly schemaAst: Option.Option<SchemaAST.AST>
}

export interface DerivedFact {
  readonly relation: FactKind
  readonly target: string
  readonly certainty: Certainty
  readonly detail: Option.Option<string>
  readonly path: Option.Option<NormalizedPath>
}

export interface ResolutionTables {
  readonly byObject: ReadonlyMap<object, DeclarationId>
  readonly byRelationSlot: ReadonlyMap<symbol, DeclarationId>
  readonly byRelationDigest: ReadonlyMap<string, DeclarationId>
  readonly byOpName: ReadonlyMap<string, ReadonlyArray<DeclarationId>>
  readonly byRelationName: ReadonlyMap<string, ReadonlyArray<DeclarationId>>
}

export const STATE_DATAFLOW_ROOTS = new Set<PathSliceRoot>(['state', 'row', 'bare'])
const SLICE_ROOTS = new Set<string>(['state', 'row', 'input', 'supplied', 'principal', 'next'])
const SHORT_CIRCUIT_OPS = new Set<string>(['bool.and', 'bool.or', 'null.coalesce'])

export const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

export const collectPathRootAsts = (
  nodes: ReadonlyArray<Node.Node>,
): Map<string, SchemaAST.AST> => {
  const out = new Map<string, SchemaAST.AST>()
  const seen = new Set<Node.Node>()
  const visit = (node: Node.Node): void => {
    if (seen.has(node)) return
    seen.add(node)
    Node.$match(node, {
      Lit: () => {},
      Path: p => {
        if (p.bound === undefined && p.root !== undefined) {
          const slice = p.root.at.length === 0 ? 'bare' : p.root.at[0]!
          if (!out.has(slice)) out.set(slice, p.root.ast)
          out.set(formatPath(p.segments), p.root.ast)
        }
      },
      Call: ({ args }) => args.forEach(visit),
      If: ({ cond, then, otherwise }) => [cond, then, otherwise].forEach(visit),
      Match: ({ on, cases, otherwise }) => {
        visit(on)
        for (const [, arm] of cases) visit(arm)
        if (Option.isSome(otherwise)) visit(otherwise.value)
      },
      Opaque: () => {},
      Rows: rows => {
        visit(Node.rowsSource(rows.over))
        Node.rowsBody(rows).forEach(visit)
      },
    })
  }
  for (const n of nodes) visit(n)
  return out
}

export const normalizePath = (
  rawSegments: ReadonlyArray<string>,
  rootAsts: ReadonlyMap<string, SchemaAST.AST>,
  fallbackAst: Option.Option<SchemaAST.AST>,
): NormalizedPath => {
  const display = rawSegments.length === 0 ? '*' : formatPath(rawSegments)
  let root: PathSliceRoot
  let segments: ReadonlyArray<string>
  if (rawSegments.length === 0) {
    root = 'env'
    segments = []
  } else if (SLICE_ROOTS.has(rawSegments[0]!)) {
    root = rawSegments[0]! as PathSliceRoot
    segments = rawSegments.slice(1)
  } else {
    root = 'bare'
    segments = rawSegments
  }
  const ast =
    rootAsts.get(display) ??
    rootAsts.get(root) ??
    (STATE_DATAFLOW_ROOTS.has(root) ? Option.getOrUndefined(fallbackAst) : undefined)
  return {
    display,
    root,
    segments,
    hasWildcard: segments.includes(EVERY),
    schemaAst: Option.fromUndefinedOr(ast),
  }
}

export const addEdge = (edges: Map<string, DependencyEdge>, edge: DependencyEdge): void => {
  const key = `${edge.kind.name}|${edge.to}|${edge.resolved ? '1' : '0'}`
  const prev = edges.get(key)
  edges.set(
    key,
    prev === undefined
      ? edge
      : { ...prev, certainty: strongerCertainty(prev.certainty, edge.certainty) },
  )
}

export const addFact = (facts: Map<string, DerivedFact>, fact: DerivedFact): void => {
  const key = `${fact.relation.name}|${fact.target}|${Option.getOrElse(fact.detail, () => '')}`
  const prev = facts.get(key)
  facts.set(
    key,
    prev === undefined
      ? fact
      : { ...prev, certainty: strongerCertainty(prev.certainty, fact.certainty) },
  )
}

export const resolveOpEdges = (
  op: Node.ForeignOp,
  unconditional: boolean,
  tables: ResolutionTables,
  edges: Map<string, DependencyEdge>,
  detail?: string,
): void => {
  const exactId = tables.byObject.get(op)
  if (exactId !== undefined) {
    addEdge(edges, {
      to: exactId,
      kind: DependencyEdgeKind.CallsOperation,
      certainty: unconditional ? Certainty.Exact() : Certainty.May(),
      resolved: true,
      detail: Option.fromUndefinedOr(detail),
    })
    return
  }
  const opName = Node.foreignName(op)
  const byName = tables.byOpName.get(opName)
  if (byName !== undefined && byName.length > 0) {
    for (const id of byName) {
      addEdge(edges, {
        to: id,
        kind: DependencyEdgeKind.CallsOperation,
        certainty: Certainty.May(),
        resolved: true,
        detail: Option.fromUndefinedOr(detail ?? 'by-op-name'),
      })
    }
    return
  }
  addEdge(edges, {
    to: opName,
    kind: DependencyEdgeKind.CallsOperation,
    certainty: unconditional ? Certainty.Exact() : Certainty.May(),
    resolved: false,
    detail: Option.fromUndefinedOr(detail),
  })
}

export const resolveRelationRef = (
  rel: {
    readonly relation: string
    readonly slot?: symbol | undefined
    readonly id?: string | undefined
    readonly object?: object | undefined
  },
  unconditional: boolean,
  tables: ResolutionTables,
  edges: Map<string, DependencyEdge>,
): void => {
  const exactId =
    (rel.object !== undefined ? tables.byObject.get(rel.object) : undefined) ??
    (rel.slot !== undefined ? tables.byRelationSlot.get(rel.slot) : undefined) ??
    (rel.id !== undefined ? tables.byRelationDigest.get(rel.id) : undefined)
  if (exactId !== undefined) {
    addEdge(edges, {
      to: exactId,
      kind: DependencyEdgeKind.UsesRelation,
      certainty: unconditional ? Certainty.Exact() : Certainty.May(),
      resolved: true,
      detail: Option.none(),
    })
    return
  }
  const byName = tables.byRelationName.get(rel.relation)
  if (byName !== undefined && byName.length > 0) {
    for (const id of byName) {
      addEdge(edges, {
        to: id,
        kind: DependencyEdgeKind.UsesRelation,
        certainty: Certainty.May(),
        resolved: true,
        detail: Option.some('by-relation-name'),
      })
    }
    return
  }
  addEdge(edges, {
    to: rel.relation,
    kind: DependencyEdgeKind.UsesRelation,
    certainty: unconditional ? Certainty.Exact() : Certainty.May(),
    resolved: false,
    detail: Option.none(),
  })
}

export const walkNodeEdges = (
  node: Node.Node,
  unconditional: boolean,
  tables: ResolutionTables,
  edges: Map<string, DependencyEdge>,
): void => {
  Node.$match(node, {
    Lit: () => {},
    Path: () => {},
    Opaque: () => {},
    If: ({ cond, then, otherwise }) => {
      walkNodeEdges(cond, unconditional, tables, edges)
      walkNodeEdges(then, false, tables, edges)
      walkNodeEdges(otherwise, false, tables, edges)
    },
    Match: ({ on, cases, otherwise }) => {
      walkNodeEdges(on, unconditional, tables, edges)
      for (const [, arm] of cases) walkNodeEdges(arm, false, tables, edges)
      if (Option.isSome(otherwise)) walkNodeEdges(otherwise.value, false, tables, edges)
    },
    Call: ({ op, args }) => {
      const shortCircuit = !Node.isForeign(op) && SHORT_CIRCUIT_OPS.has(op.id)
      let argUncond = unconditional
      for (let i = 0; i < args.length; i++) {
        if (i > 0 && shortCircuit) argUncond = false
        walkNodeEdges(args[i]!, argUncond, tables, edges)
        if (argUncond && !cannotRefuse(args[i]!)) argUncond = false
      }
      if (Node.isForeign(op)) resolveOpEdges(op, argUncond, tables, edges)
    },
    Rows: rows => {
      walkNodeEdges(Node.rowsSource(rows.over), unconditional, tables, edges)
      if (Node.RowsOver.$is('Related')(rows.over)) {
        resolveRelationRef(
          { relation: rows.over.relation, slot: rows.over.ref?.slot, id: rows.over.id },
          unconditional && cannotRefuse(rows.over.of),
          tables,
          edges,
        )
      }
      if (rows.fold.id === 'reduce' && rows.op !== undefined) {
        resolveOpEdges(rows.op, false, tables, edges, 'reduce')
      }
      for (const body of Node.rowsBody(rows)) walkNodeEdges(body, false, tables, edges)
    },
  })
}

const isTrivialBoolLit = (node: Node.Node, expected: boolean): boolean =>
  Node.$is('Lit')(node) && node.value === expected

/**
 * Collect display paths guaranteed to be read unconditionally before any
 * short-circuiting call (`bool.and`, `bool.or`, `null.coalesce`), branch
 * (`If`, `Match`), `Rows` element body, or refusable preceding operand.
 */
export const collectExactReadDisplays = (nodes: ReadonlyArray<Node.Node>): ReadonlySet<string> => {
  const out = new Set<string>()
  const visit = (node: Node.Node): void => {
    Node.$match(node, {
      Lit: () => {},
      Path: p => {
        if (p.bound === undefined) {
          out.add(p.segments.length === 0 ? '*' : formatPath(p.segments))
        }
      },
      Opaque: () => {},
      If: ({ cond, then, otherwise }) => {
        visit(cond)
        if (isTrivialBoolLit(cond, true)) visit(then)
        else if (isTrivialBoolLit(cond, false)) visit(otherwise)
      },
      Match: ({ on }) => {
        visit(on)
      },
      Call: ({ op, args }) => {
        const shortCircuit = !Node.isForeign(op) && SHORT_CIRCUIT_OPS.has(op.id)
        for (let i = 0; i < args.length; i++) {
          if (i > 0 && shortCircuit) break
          visit(args[i]!)
          if (!cannotRefuse(args[i]!)) break
        }
      },
      Rows: rows => {
        visit(Node.rowsSource(rows.over))
      },
    })
  }
  for (const n of nodes) visit(n)
  return out
}

export const emitReads = (
  reads: Reads<Root>,
  rootAsts: ReadonlyMap<string, SchemaAST.AST>,
  fallbackAst: Option.Option<SchemaAST.AST>,
  forceMay: boolean,
  detail: Option.Option<string>,
  facts: Map<string, DerivedFact>,
  exactReads?: ReadonlySet<string>,
): void => {
  for (const place of reads.must) {
    const norm = normalizePath(segmentsOf(place), rootAsts, fallbackAst)
    const isExact =
      !forceMay && !norm.hasWildcard && (exactReads === undefined || exactReads.has(norm.display))
    addFact(facts, {
      relation: FactKind.ReadsPath,
      target: norm.display,
      certainty: isExact ? Certainty.Exact() : Certainty.May(),
      detail,
      path: Option.some(norm),
    })
  }
  Option.match(reads.may, {
    onNone: () =>
      addFact(facts, {
        relation: FactKind.ReadsPath,
        target: '*',
        certainty: Certainty.Unknown({ reason: 'opaque-reads' }),
        detail,
        path: Option.none(),
      }),
    onSome: mayPlaces => {
      for (const place of mayPlaces) {
        const norm = normalizePath(segmentsOf(place), rootAsts, fallbackAst)
        addFact(facts, {
          relation: FactKind.ReadsPath,
          target: norm.display,
          certainty: Certainty.May(),
          detail,
          path: Option.some(norm),
        })
      }
    },
  })
}

export const emitNodeReads = (
  node: Node.Node,
  rootAsts: ReadonlyMap<string, SchemaAST.AST>,
  fallbackAst: Option.Option<SchemaAST.AST>,
  forceMay: boolean,
  detail: Option.Option<string>,
  facts: Map<string, DerivedFact>,
): void =>
  emitReads(
    readsAt(node, Root.Env),
    rootAsts,
    fallbackAst,
    forceMay,
    detail,
    facts,
    forceMay ? undefined : collectExactReadDisplays([node]),
  )

export const unconditionalTransitionNodes = (t: {
  readonly when: { readonly node: Node.Node }
  readonly writes: ReadonlyArray<{ readonly value: { readonly node: Node.Node } }>
  readonly emits: ReadonlyArray<{
    readonly when: Option.Option<Node.Node>
    readonly fields: ReadonlyArray<readonly [string, Node.Node]>
  }>
}): ReadonlyArray<Node.Node> => [
  t.when.node,
  ...t.writes.map(w => w.value.node),
  ...t.emits.flatMap(e =>
    Option.isSome(e.when) ? [e.when.value] : e.fields.map(([, field]) => field),
  ),
]

export const collectBoundRowReads = (
  term: RowTerm<never, unknown>,
  sourceAst: Option.Option<SchemaAST.AST>,
  rootAsts: ReadonlyMap<string, SchemaAST.AST>,
  facts: Map<string, DerivedFact>,
): void => {
  if (term.binder !== undefined) {
    const binder = term.binder
    const seen = new Set<Node.Node>()
    const visit = (n: Node.Node): void => {
      if (seen.has(n)) return
      seen.add(n)
      Node.$match(n, {
        Lit: () => {},
        Path: p => {
          if (p.bound === binder) {
            const norm = normalizePath(['row', ...p.segments], rootAsts, sourceAst)
            addFact(facts, {
              relation: FactKind.ReadsPath,
              target: norm.display,
              certainty: Certainty.May(),
              detail: Option.some('kept-row'),
              path: Option.some(norm),
            })
          }
        },
        Call: ({ args }) => args.forEach(visit),
        If: ({ cond, then, otherwise }) => [cond, then, otherwise].forEach(visit),
        Match: ({ on, cases, otherwise }) => {
          visit(on)
          for (const [, arm] of cases) visit(arm)
          if (Option.isSome(otherwise)) visit(otherwise.value)
        },
        Opaque: () => {},
        Rows: rows => {
          visit(Node.rowsSource(rows.over))
          Node.rowsBody(rows).forEach(visit)
        },
      })
    }
    visit(term.node)
  }
  emitReads(readsAt(term.node, Root.Env), rootAsts, sourceAst, true, Option.some('kept-row'), facts)
}

export const collectFoldTerms = (
  fold: FoldSpecTop,
  terms: Array<RowTerm<never, unknown>>,
  reduceOps: Array<Node.ForeignOp>,
): void => {
  const pushOpt = (t: RowTerm<never, unknown> | undefined) => {
    if (t !== undefined) terms.push(t)
  }
  Match.valueTags(fold, {
    Sum: f => (terms.push(f.value), pushOpt(f.where)),
    Count: f => pushOpt(f.where),
    CountDistinct: f => (terms.push(f.value), pushOpt(f.where)),
    Min: f => (terms.push(f.value), pushOpt(f.where)),
    Max: f => (terms.push(f.value), pushOpt(f.where)),
    Every: f => terms.push(f.where),
    Any: f => terms.push(f.where),
    The: f => (terms.push(f.value), pushOpt(f.where)),
    Reduce: f => (reduceOps.push(f.op), terms.push(f.value), pushOpt(f.where)),
  })
}

export const collectKeptOps = (
  operators: ReadonlyArray<CollectionOpTop>,
  terms: Array<RowTerm<never, unknown>>,
  reduceOps: Array<Node.ForeignOp>,
): boolean => {
  let hasFallback = false
  for (const op of operators) {
    Match.valueTags(op, {
      Filter: f => terms.push(f.predicate),
      Map: m => terms.push(m.transform),
      Sort: s => s.orderBy.forEach(c => terms.push(c.term)),
      Group: g => {
        terms.push(g.key)
        if (g.fold !== undefined) collectFoldTerms(g.fold, terms, reduceOps)
      },
      Distinct: d => terms.push(d.project),
      Fallback: () => {
        hasFallback = true
      },
    })
  }
  return hasFallback
}
