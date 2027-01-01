import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as nodePath from 'node:path'
import { Option, Schema, pipe } from 'effect'
import { Arr, Bool, Eq, Expr, Num, Ord, Path, Sets, Transition } from '@doeixd/metakit'
import * as Address from '@doeixd/metakit/address'
import { Text } from '@doeixd/metakit/domain'
import * as History from '@doeixd/metakit/history'
import * as Kept from '@doeixd/metakit/kept'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Kit from '@doeixd/metakit/kit'
import * as LoweredObserved from '@doeixd/metakit/lowered/observed'
import * as Machine from '@doeixd/metakit/machine'
import * as Relation from '@doeixd/metakit/relation'
import * as Tooling from '@doeixd/metakit/tooling'

// ============================================================================
// 1. Domain Schemas, Structured Keys & Addresses
// ============================================================================

export const DecisionStatus = Schema.Literals(['open', 'decided', 'superseded'])
export type DecisionStatus = Schema.Schema.Type<typeof DecisionStatus>

export const ItemStatus = Schema.Literals(['todo', 'in-progress', 'done'])
export type ItemStatus = Schema.Schema.Type<typeof ItemStatus>

export const RefTargetKind = Schema.Literals(['row', 'item'])
export type RefTargetKind = Schema.Schema.Type<typeof RefTargetKind>

export const DocNumber = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10_000 }))
export const LineNumber = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100_000 }))

export const DecisionRow = Schema.Struct({
  number: DocNumber,
  title: Text.wellFormed,
  status: DecisionStatus,
  file: Text.wellFormed,
  line: LineNumber,
}).annotate({
  identifier: 'DecisionRow',
  title: 'Decision document row',
  description: 'A numbered decision record parsed from decisions/<n>.md with source file and line',
})
export type DecisionRow = Schema.Schema.Type<typeof DecisionRow>

export const IndexEntry = Schema.Struct({
  number: DocNumber,
  indexedStatus: DecisionStatus,
  file: Text.wellFormed,
  line: LineNumber,
}).annotate({
  identifier: 'IndexEntry',
  title: 'Decision index entry',
  description: 'An index table row parsed from decisions/README.md',
})
export type IndexEntry = Schema.Schema.Type<typeof IndexEntry>

export const ItemRow = Schema.Struct({
  number: DocNumber,
  title: Text.wellFormed,
  status: ItemStatus,
  decisionRef: DocNumber,
  file: Text.wellFormed,
  line: LineNumber,
}).annotate({
  identifier: 'ItemRow',
  title: 'Workstream item row',
  description: 'A numbered workstream item parsed from items/<n>.md citing a decision row',
})
export type ItemRow = Schema.Schema.Type<typeof ItemRow>

export const DocRefRow = Schema.Struct({
  sourceFile: Text.wellFormed,
  line: LineNumber,
  targetKind: RefTargetKind,
  targetNumber: DocNumber,
}).annotate({
  identifier: 'DocRefRow',
  title: 'Cross-file citation',
  description: 'A "row n" or "item n" citation extracted from any markdown file in the folder',
})
export type DocRefRow = Schema.Schema.Type<typeof DocRefRow>

export const DecisionKeySchema = DocNumber
export const RefKeySchema = Schema.Tuple([Text.wellFormed, LineNumber, RefTargetKind, DocNumber])

export const DecisionsKeyed = Arr.keyed(DecisionRow, each => each.number)
export const IndexKeyed = Arr.keyed(IndexEntry, each => each.number)
export const ItemsKeyed = Arr.keyed(ItemRow, each => each.number)
export const DocRefsKeyed = Arr.keyed(
  DocRefRow,
  Key.by(each => [each.sourceFile, each.line, each.targetKind, each.targetNumber]),
)

export const DecisionStatusAddress = Address.define('decisions', DecisionKeySchema, 'status')
export const IndexStatusAddress = Address.define('index', DecisionKeySchema, 'indexedStatus')
export const ItemStatusAddress = Address.define('items', DecisionKeySchema, 'status')

export const DocsFolderState = Schema.Struct({
  decisions: DecisionsKeyed,
  indexEntries: IndexKeyed,
  items: ItemsKeyed,
  refs: DocRefsKeyed,
}).annotate({
  identifier: 'DocsFolderState',
  title: 'Structured documents folder state',
  description:
    'All parsed documents, index rows, workstream items, and citations held as one value',
})
export type DocsFolderState = Schema.Schema.Type<typeof DocsFolderState>

// ============================================================================
// 2. Relations & Cross-File Rules (Dangling References & Index Parity)
// ============================================================================

export const DecisionItems = Relation.define({
  name: 'decisionItems',
  from: ItemRow,
  to: DecisionRow,
  key: d => d.number,
  by: i => i.decisionRef,
})

export const DecisionIndex = Relation.define({
  name: 'decisionIndex',
  from: IndexEntry,
  to: DecisionRow,
  key: d => d.number,
  by: idx => idx.number,
})

export const ItemToDecision = Relation.define({
  name: 'itemToDecision',
  from: DecisionRow,
  to: ItemRow,
  key: i => i.decisionRef,
  by: d => d.number,
})

const $folder = Path.from(DocsFolderState)
const $decision = Path.from(DecisionRow)
const $item = Path.from(ItemRow)

// Relation-backed cross-file queries (evaluated via Relation.withRows and lowered to SQL correlated subqueries)
export const decisionHasOpenItemsExpr = Relation.any($decision, DecisionItems, item =>
  Eq.isNot(item.status, 'done'),
)
export const decisionItemCountExpr = Relation.count($decision, DecisionItems)
export const decisionDoneItemCountExpr = Relation.count($decision, DecisionItems, item =>
  Eq.is(item.status, 'done'),
)
export const decisionIndexMatchesExpr = Relation.every($decision, DecisionIndex, idx =>
  Eq.is(idx.indexedStatus, $decision.status),
)
export const itemDecisionResolvesExpr = Ord.gte(Relation.count($item, ItemToDecision), 1)
export const decisionHasRefFromItemExpr = Ord.gte(Relation.count($decision, DecisionItems), 1)

// Whole-folder expressions over DocsFolderState (using Arr.keep / Arr.every / Relation.over)
// W12 item 62(j) is not yet exported from @doeixd/metakit/relation, so dangling references are
// expressed directly as a typed term listing every reference row whose target is absent.
export const danglingRowRefsExpr = pipe(
  $folder.refs,
  Arr.keep(ref =>
    Expr.all(
      Eq.is(ref.targetKind, 'row'),
      Bool.not(Arr.any($folder.decisions, d => Eq.is(d.number, ref.targetNumber))),
    ),
  ),
)

export const danglingItemRefsExpr = pipe(
  $folder.refs,
  Arr.keep(ref =>
    Expr.all(
      Eq.is(ref.targetKind, 'item'),
      Bool.not(Arr.any($folder.items, item => Eq.is(item.number, ref.targetNumber))),
    ),
  ),
)

export const danglingRefsExpr = pipe(
  $folder.refs,
  Arr.keep(ref =>
    Expr.when(Eq.is(ref.targetKind, 'row'), {
      then: Bool.not(Arr.any($folder.decisions, d => Eq.is(d.number, ref.targetNumber))),
      else: Bool.not(Arr.any($folder.items, item => Eq.is(item.number, ref.targetNumber))),
    }),
  ),
)

export const allRefsResolveExpr = Arr.isEmpty(danglingRefsExpr)

export const staleIndexEntriesExpr = pipe(
  $folder.indexEntries,
  Arr.keep(idx =>
    Bool.not(
      Arr.any($folder.decisions, d =>
        Expr.all(Eq.is(d.number, idx.number), Eq.is(d.status, idx.indexedStatus)),
      ),
    ),
  ),
)

export const indexMatchesFilesExpr = Arr.isEmpty(staleIndexEntriesExpr)

export const openDecisionsCountExpr = pipe(
  $folder.decisions,
  Arr.count(d => Eq.is(d.status, 'open')),
)

export const doneItemsCountExpr = pipe(
  $folder.items,
  Arr.count(item => Eq.is(item.status, 'done')),
)

export const itemResolvesViaOverExpr = Arr.every($folder.items, item =>
  Ord.gte(Relation.count(item, Relation.over(ItemToDecision, $folder.decisions)), 1),
)

// ============================================================================
// 3. Cross-File Sync Model for Prover (Prove.machine / Prove.whole / Sets)
// ============================================================================

export const DocSyncState = Schema.Struct({
  decisionNumber: DocNumber,
  fileStatus: DecisionStatus,
  indexStatus: DecisionStatus,
  knownDecisions: Sets.of(DocNumber),
  citedDecisions: Sets.of(DocNumber),
})
  .annotate({
    identifier: 'DocSyncState',
    title: 'Cross-file decision sync state',
    description:
      'Cross-file invariant linking decisions/<n>.md, decisions/README.md, and all "row n" citations',
  })
  .pipe(
    Expr.refine($ =>
      Expr.all(
        Eq.is($.fileStatus, $.indexStatus),
        Sets.has($.knownDecisions, $.decisionNumber),
        Sets.subset($.citedDecisions, $.knownDecisions),
      ),
    ),
  )
export type DocSyncState = Schema.Schema.Type<typeof DocSyncState>

const $sync = Path.from(DocSyncState)
export const syncDanglingDecisionsExpr = Sets.difference($sync.citedDecisions, $sync.knownDecisions)
export const syncAllResolvedExpr = Sets.subset($sync.citedDecisions, $sync.knownDecisions)
export const syncIndexMatchesExpr = Eq.is($sync.fileStatus, $sync.indexStatus)

// Scalar decision-index pair for SQL CHECK / Compile / Abstract parity
export const DecisionIndexPairBase = Schema.Struct({
  number: DocNumber,
  fileStatus: DecisionStatus,
  indexStatus: DecisionStatus,
  citationCount: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000 })),
}).annotate({
  identifier: 'DecisionIndexPairBase',
  title: 'Decision and index pair',
  description:
    'Compile-lowerable cross-file parity record between a decision file and its index row',
})
export type DecisionIndexPairBase = Schema.Schema.Type<typeof DecisionIndexPairBase>

export const DecisionIndexPair = DecisionIndexPairBase.annotate({
  identifier: 'DecisionIndexPair',
  title: 'Decision and index pair',
  description: 'SQL-lowerable cross-file parity record between a decision file and its index row',
}).pipe(Expr.refine($ => Eq.is($.fileStatus, $.indexStatus)))
export type DecisionIndexPair = Schema.Schema.Type<typeof DecisionIndexPair>

const $pair = Path.from(DecisionIndexPairBase)
export const pairMatchesExpr = Eq.is($pair.fileStatus, $pair.indexStatus)
export const pairIsDecidedExpr = Eq.is($pair.fileStatus, 'decided')
export const pairCitationCountExpr = $pair.citationCount

// ============================================================================
// 4. Contract-First Transitions & Authored Histories
// ============================================================================

export const initialSyncState: DocSyncState = {
  decisionNumber: 264,
  fileStatus: 'open',
  indexStatus: 'open',
  knownDecisions: new Set([254, 264, 266]),
  citedDecisions: new Set([254, 264]),
}

// Contract 1: Atomically update decision file status and index status together
export const SyncDecisionStatusContract = Transition.contract({
  state: DocSyncState,
  input: Schema.Struct({ status: DecisionStatus }),
})
  .requires(({ state, input }) => Eq.isNot(state.fileStatus, input.status))
  .ensures(({ input, next }) =>
    Expr.all(
      Eq.is(next.fileStatus, input.status),
      Eq.is(next.indexStatus, input.status),
      Eq.is(next.fileStatus, next.indexStatus),
    ),
  )

export const syncDecisionStatusHistory = History.authorContract(
  SyncDecisionStatusContract,
  initialSyncState,
)
  .send({ status: 'decided' }, History.Expect.admitted())
  .send({ status: 'decided' }, History.Expect.refused('Guard'))
  .send({ status: 'superseded' }, History.Expect.admitted())
  .done()

export const SyncDecisionStatus = SyncDecisionStatusContract.withHistory(
  syncDecisionStatusHistory,
).implement({
  apply: ({ state, input }) => [
    Transition.set(state.fileStatus, input.status),
    Transition.set(state.indexStatus, input.status),
  ],
})

// Contract 2: Add a cross-file citation — refuses dangling "row n" references
export const CiteDecisionContract = Transition.contract({
  state: DocSyncState,
  input: Schema.Struct({ targetDecision: DocNumber }),
})
  .requires(({ state, input }) =>
    Expr.all(
      Sets.has(state.knownDecisions, input.targetDecision),
      Bool.not(Sets.has(state.citedDecisions, input.targetDecision)),
    ),
  )
  .ensures(({ input, next }) =>
    Expr.all(
      Sets.has(next.citedDecisions, input.targetDecision),
      Sets.subset(next.citedDecisions, next.knownDecisions),
    ),
  )

export const citeDecisionHistory = History.authorContract(CiteDecisionContract, initialSyncState)
  // Dangling reference to nonexistent row 999 must be refused
  .send({ targetDecision: 999 }, History.Expect.refused('Guard'))
  // Valid citation to existing row 266 is admitted
  .send({ targetDecision: 266 }, History.Expect.admitted())
  // Duplicate citation is refused
  .send({ targetDecision: 266 }, History.Expect.refused('Guard'))
  .done()

export const CiteDecision = CiteDecisionContract.withHistory(citeDecisionHistory).implement({
  apply: ({ state, input }) => [
    Transition.set(state.citedDecisions, Sets.include(state.citedDecisions, input.targetDecision)),
  ],
})

// Contract 3: Register a new decision file
export const RegisterDecisionContract = Transition.contract({
  state: DocSyncState,
  input: Schema.Struct({ number: DocNumber }),
})
  .requires(({ state, input }) => Bool.not(Sets.has(state.knownDecisions, input.number)))
  .ensures(({ input, next }) =>
    Expr.all(
      Sets.has(next.knownDecisions, input.number),
      Sets.subset(next.citedDecisions, next.knownDecisions),
    ),
  )

export const registerDecisionHistory = History.authorContract(
  RegisterDecisionContract,
  initialSyncState,
)
  .send({ number: 270 }, History.Expect.admitted())
  .send({ number: 264 }, History.Expect.refused('Guard'))
  .done()

export const RegisterDecision = RegisterDecisionContract.withHistory(
  registerDecisionHistory,
).implement({
  apply: ({ state, input }) => [
    Transition.set(state.knownDecisions, Sets.include(state.knownDecisions, input.number)),
  ],
})

// Contract 4: Retire a decision only when nothing cites it and it is not the active row
export const RetireDecisionContract = Transition.contract({
  state: DocSyncState,
  input: Schema.Struct({ number: DocNumber }),
})
  .requires(({ state, input }) =>
    Expr.all(
      Sets.has(state.knownDecisions, input.number),
      Eq.isNot(input.number, state.decisionNumber),
      Bool.not(Sets.has(state.citedDecisions, input.number)),
    ),
  )
  .ensures(({ input, next }) =>
    Expr.all(
      Bool.not(Sets.has(next.knownDecisions, input.number)),
      Sets.subset(next.citedDecisions, next.knownDecisions),
    ),
  )

export const retireDecisionHistory = History.authorContract(
  RetireDecisionContract,
  initialSyncState,
)
  // Cannot retire cited decision 254 (would create dangling reference)
  .send({ number: 254 }, History.Expect.refused('Guard'))
  // Uncited decision 266 can be retired cleanly
  .send({ number: 266 }, History.Expect.admitted())
  .done()

export const RetireDecision = RetireDecisionContract.withHistory(retireDecisionHistory).implement({
  apply: ({ state, input }) => [
    Transition.set(state.knownDecisions, Sets.exclude(state.knownDecisions, input.number)),
  ],
})

export const DocSyncMachine = Machine.make({
  state: DocSyncState,
  start: initialSyncState,
  transitions: {
    SyncDecisionStatus,
    CiteDecision,
    RegisterDecision,
    RetireDecision,
  },
})

// Deliberately broken transition (updates fileStatus without indexStatus) to prove refusal of stale index
export const StaleIndexTransition = Transition.make({
  state: DocSyncState,
  input: Schema.Struct({ status: DecisionStatus }),
  when: ({ state, input }) => Eq.isNot(state.fileStatus, input.status),
  apply: ({ state, input }) => [Transition.set(state.fileStatus, input.status)],
})

// Scalar pair machine for Compile / SQL toUpdate / Abstract parity
export const UpdatePairStatusContract = Transition.contract({
  state: DecisionIndexPair,
  input: Schema.Struct({ status: DecisionStatus }),
})
  .requires(({ state, input }) => Eq.isNot(state.fileStatus, input.status))
  .ensures(({ input, next }) =>
    Expr.all(Eq.is(next.fileStatus, input.status), Eq.is(next.indexStatus, input.status)),
  )

export const UpdatePairStatus = UpdatePairStatusContract.implement({
  apply: ({ state, input }) => [
    Transition.set(state.fileStatus, input.status),
    Transition.set(state.indexStatus, input.status),
  ],
})

// Deliberately broken scalar pair transition (updates fileStatus without indexStatus)
export const StaleIndexPairTransition = Transition.make({
  state: DecisionIndexPair,
  input: Schema.Struct({ status: DecisionStatus }),
  when: ({ state, input }) => Eq.isNot(state.fileStatus, input.status),
  apply: ({ state, input }) => [Transition.set(state.fileStatus, input.status)],
})

export const BumpPairCitations = Transition.make({
  state: DecisionIndexPair,
  input: Schema.Struct({ delta: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 })) }),
  when: ({ state, input }) => Ord.lte(Num.add(state.citationCount, input.delta), 1_000),
  apply: ({ state, input }) => [Transition.add(state.citationCount, input.delta)],
})

export const CompiledUpdatePairStatus = Transition.make({
  state: DecisionIndexPairBase,
  input: Schema.Struct({ status: DecisionStatus }),
  when: ({ state, input }) => Eq.isNot(state.fileStatus, input.status),
  apply: ({ state, input }) => [
    Transition.set(state.fileStatus, input.status),
    Transition.set(state.indexStatus, input.status),
  ],
})

export const CompiledBumpPairCitations = Transition.make({
  state: DecisionIndexPairBase,
  input: Schema.Struct({ delta: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 })) }),
  when: ({ state, input }) => Ord.lte(Num.add(state.citationCount, input.delta), 1_000),
  apply: ({ state, input }) => [Transition.add(state.citationCount, input.delta)],
})

export const CompiledPairMachine = Machine.make({
  state: DecisionIndexPairBase,
  transitions: {
    UpdatePairStatus: CompiledUpdatePairStatus,
    BumpPairCitations: CompiledBumpPairCitations,
  },
})

export const PairMachine = Machine.make({
  state: DecisionIndexPair,
  transitions: {
    UpdatePairStatus,
    BumpPairCitations,
  },
})

// ============================================================================
// 5. Whole-Folder Machine (Keyed Lists for Observed Writes & Kept Queries)
// ============================================================================

export const UpdateDecisionStatus = Transition.make({
  state: DocsFolderState,
  input: Schema.Struct({
    number: DocNumber,
    status: DecisionStatus,
  }),
  when: ({ state, input }) =>
    Expr.all(
      Arr.any(state.decisions, d => Eq.is(d.number, input.number)),
      Arr.any(state.indexEntries, idx => Eq.is(idx.number, input.number)),
    ),
  apply: ({ state, input }) => [
    Transition.patch(state.decisions, input.number, () => ({ status: input.status })),
    Transition.patch(state.indexEntries, input.number, () => ({ indexedStatus: input.status })),
  ],
})

export const UpdateItemStatus = Transition.make({
  state: DocsFolderState,
  input: Schema.Struct({
    number: DocNumber,
    status: ItemStatus,
  }),
  when: ({ state, input }) => Arr.any(state.items, item => Eq.is(item.number, input.number)),
  apply: ({ state, input }) => [
    Transition.patch(state.items, input.number, () => ({ status: input.status })),
  ],
})

export const AddItem = Transition.make({
  state: DocsFolderState,
  input: Schema.Struct({ item: ItemRow }),
  when: ({ state, input }) =>
    Expr.all(
      Bool.not(Arr.any(state.items, item => Eq.is(item.number, input.item.number))),
      // Refuse an item citing a nonexistent decision row
      Arr.any(state.decisions, d => Eq.is(d.number, input.item.decisionRef)),
    ),
  apply: ({ state, input }) => [Transition.insert(state.items, input.item)],
})

export const AddDecision = Transition.make({
  state: DocsFolderState,
  input: Schema.Struct({
    decision: DecisionRow,
    indexEntry: IndexEntry,
  }),
  when: ({ state, input }) =>
    Expr.all(
      Eq.is(input.decision.number, input.indexEntry.number),
      Eq.is(input.decision.status, input.indexEntry.indexedStatus),
      Bool.not(Arr.any(state.decisions, d => Eq.is(d.number, input.decision.number))),
      Bool.not(Arr.any(state.indexEntries, idx => Eq.is(idx.number, input.indexEntry.number))),
    ),
  apply: ({ state, input }) => [
    Transition.insert(state.decisions, input.decision),
    Transition.insert(state.indexEntries, input.indexEntry),
  ],
})

export const DocsFolderMachine = Machine.make({
  state: DocsFolderState,
  transitions: {
    UpdateDecisionStatus,
    UpdateItemStatus,
    AddItem,
    AddDecision,
  },
})

export const docSyncHappyHistory = History.author(DocSyncMachine, initialSyncState)
  .send(DocSyncMachine.transitions.RegisterDecision, { number: 270 }, History.Expect.admitted())
  .send(DocSyncMachine.transitions.CiteDecision, { targetDecision: 270 }, History.Expect.admitted())
  .send(
    DocSyncMachine.transitions.SyncDecisionStatus,
    { status: 'decided' },
    History.Expect.admitted(),
  )
  .send(DocSyncMachine.transitions.RetireDecision, { number: 270 }, History.Expect.refused('Guard'))
  .send(DocSyncMachine.transitions.RetireDecision, { number: 266 }, History.Expect.admitted())
  .done()

// ============================================================================
// 6. Kept Incremental Queries (Row 266 D)
// ============================================================================

export const keptOpenDecisionsCount = Kept.pipeFold(
  Kept.pipe(
    DecisionsKeyed,
    Kept.filter(DecisionRow, d => Eq.is(d.status, 'open')),
  ),
  Kept.count(DecisionRow),
)

export const keptDecidedDecisionsCount = Kept.pipeFold(
  Kept.pipe(
    DecisionsKeyed,
    Kept.filter(DecisionRow, d => Eq.is(d.status, 'decided')),
  ),
  Kept.count(DecisionRow),
)

export const keptDoneItemsCount = Kept.pipeFold(
  Kept.pipe(
    ItemsKeyed,
    Kept.filter(ItemRow, item => Eq.is(item.status, 'done')),
  ),
  Kept.count(ItemRow),
)

export const keptItemsByDecision = Kept.pipe(
  ItemsKeyed,
  Kept.group(ItemRow, item => item.decisionRef, Kept.count(ItemRow)),
)

export const keptDecisionsByStatus = Kept.pipe(
  DecisionsKeyed,
  Kept.group(DecisionRow, d => d.status, Kept.count(DecisionRow)),
)

export const keptItemStatusMap = Kept.pipe(
  ItemsKeyed,
  Kept.map(ItemRow, item => item.status),
)

// ============================================================================
// 7. Structured Folder Layout, Reader & Writer (Measured for Row 264 E)
// ============================================================================

// --- [BEGIN FOLDER READER] ---
export interface FolderSnapshot {
  readonly rootDir: string
  readonly state: DocsFolderState
  readonly revisions: Readonly<Record<string, string>>
  readonly filesRead: ReadonlyArray<string>
}

export interface FileCodec<Row> {
  readonly pattern: RegExp
  readonly decode: (relPath: string, content: string) => ReadonlyArray<Row>
  readonly encode: (relPath: string, rows: ReadonlyArray<Row>) => string
}

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')

const toPosix = (p: string): string => p.split(nodePath.sep).join('/')

const walkRelativeFiles = (rootDir: string, currentDir = rootDir): ReadonlyArray<string> => {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true })
  const out: Array<string> = []
  for (const entry of entries) {
    const full = nodePath.join(currentDir, entry.name)
    if (entry.isDirectory()) {
      out.push(...walkRelativeFiles(rootDir, full))
    } else if (entry.isFile()) {
      out.push(toPosix(nodePath.relative(rootDir, full)))
    }
  }
  return out.sort()
}

const extractCitations = (relPath: string, content: string): ReadonlyArray<DocRefRow> => {
  const refs: Array<DocRefRow> = []
  const seen = new Set<string>()
  const lines = content.split(/\r?\n/)
  const pattern = /\b(row|item)\s+(\d+)\b/gi
  for (let i = 0; i < lines.length; i++) {
    const lineText = lines[i]!
    for (const match of lineText.matchAll(pattern)) {
      const targetKind: RefTargetKind = match[1]!.toLowerCase() === 'row' ? 'row' : 'item'
      const targetNumber = Number(match[2]!)
      const dedupKey = `${relPath}:${i + 1}:${targetKind}:${targetNumber}`
      if (!seen.has(dedupKey)) {
        seen.add(dedupKey)
        refs.push({ sourceFile: relPath, line: i + 1, targetKind, targetNumber })
      }
    }
  }
  return refs
}

export const decisionFileCodec: FileCodec<DecisionRow> = {
  pattern: /^decisions\/(\d+)\.md$/,
  decode: (relPath, content) => {
    const lines = content.split(/\r?\n/)
    const titleMatch = /^#\s+Decision\s+(\d+):\s+(.+)$/.exec(lines[0] ?? '')
    const statusLineIdx = lines.findIndex(l => /^Status:\s+/.test(l))
    if (!titleMatch || statusLineIdx === -1) return []
    const rawStatus = lines[statusLineIdx]!.replace(/^Status:\s+/, '').trim()
    return [
      Schema.decodeUnknownSync(DecisionRow)({
        number: Number(titleMatch[1]),
        title: titleMatch[2]!.trim(),
        status: rawStatus,
        file: relPath,
        line: statusLineIdx + 1,
      }),
    ]
  },
  encode: (_relPath, rows) => {
    const row = rows[0]
    if (!row) return ''
    return `# Decision ${row.number}: ${row.title}\nStatus: ${row.status}\n`
  },
}

export const indexFileCodec: FileCodec<IndexEntry> = {
  pattern: /^decisions\/README\.md$/,
  decode: (relPath, content) => {
    const lines = content.split(/\r?\n/)
    const rows: Array<IndexEntry> = []
    for (let i = 0; i < lines.length; i++) {
      const match = /^\|\s*row\s+(\d+)\s*\|\s*(open|decided|superseded)\s*\|/.exec(lines[i]!)
      if (match) {
        rows.push(
          Schema.decodeUnknownSync(IndexEntry)({
            number: Number(match[1]),
            indexedStatus: match[2],
            file: relPath,
            line: i + 1,
          }),
        )
      }
    }
    return rows
  },
  encode: (_relPath, rows) => {
    const sorted = [...rows].sort((a, b) => a.number - b.number)
    const header = ['# Decisions Index', '', '| Row | Status |', '| --- | --- |']
    const body = sorted.map(r => `| row ${r.number} | ${r.indexedStatus} |`)
    return [...header, ...body, ''].join('\n')
  },
}

export const itemFileCodec: FileCodec<ItemRow> = {
  pattern: /^items\/(\d+)\.md$/,
  decode: (relPath, content) => {
    const lines = content.split(/\r?\n/)
    const titleMatch = /^#\s+Item\s+(\d+):\s+(.+)$/.exec(lines[0] ?? '')
    const statusIdx = lines.findIndex(l => /^Status:\s+/.test(l))
    const refIdx = lines.findIndex(l => /^Decision:\s+row\s+(\d+)$/.test(l))
    if (!titleMatch || statusIdx === -1 || refIdx === -1) return []
    const rawStatus = lines[statusIdx]!.replace(/^Status:\s+/, '').trim()
    const refMatch = /^Decision:\s+row\s+(\d+)$/.exec(lines[refIdx]!)
    return [
      Schema.decodeUnknownSync(ItemRow)({
        number: Number(titleMatch[1]),
        title: titleMatch[2]!.trim(),
        status: rawStatus,
        decisionRef: Number(refMatch![1]),
        file: relPath,
        line: statusIdx + 1,
      }),
    ]
  },
  encode: (_relPath, rows) => {
    const row = rows[0]
    if (!row) return ''
    return `# Item ${row.number}: ${row.title}\nStatus: ${row.status}\nDecision: row ${row.decisionRef}\n`
  },
}

export const readDocsFolder = (rootDir: string): FolderSnapshot => {
  const files = walkRelativeFiles(rootDir)
  const decisions: Array<DecisionRow> = []
  const indexEntries: Array<IndexEntry> = []
  const items: Array<ItemRow> = []
  const refs: Array<DocRefRow> = []
  const revisions: Record<string, string> = {}

  for (const relPath of files) {
    const content = fs.readFileSync(nodePath.join(rootDir, relPath), 'utf8')
    revisions[relPath] = sha256(content)
    if (decisionFileCodec.pattern.test(relPath)) {
      decisions.push(...decisionFileCodec.decode(relPath, content))
    } else if (indexFileCodec.pattern.test(relPath)) {
      indexEntries.push(...indexFileCodec.decode(relPath, content))
    } else if (itemFileCodec.pattern.test(relPath)) {
      items.push(...itemFileCodec.decode(relPath, content))
    }
    refs.push(...extractCitations(relPath, content))
  }

  return {
    rootDir,
    state: {
      decisions: Keyed.make(DecisionsKeyed, decisions),
      indexEntries: Keyed.make(IndexKeyed, indexEntries),
      items: Keyed.make(ItemsKeyed, items),
      refs: Keyed.make(DocRefsKeyed, refs),
    },
    revisions,
    filesRead: files,
  }
}

export interface IncrementalFileRead {
  readonly snapshot: FolderSnapshot
  readonly itemDeltas: ReadonlyArray<Kept.RowDelta<ItemRow, unknown>>
  readonly decisionDeltas: ReadonlyArray<Kept.RowDelta<DecisionRow, unknown>>
  readonly filesReadCount: number
}

export const readSingleChangedFile = (
  prev: FolderSnapshot,
  relPath: string,
): IncrementalFileRead => {
  const fullPath = nodePath.join(prev.rootDir, relPath)
  const content = fs.readFileSync(fullPath, 'utf8')
  const nextRevisions = { ...prev.revisions, [relPath]: sha256(content) }

  let nextDecisions = prev.state.decisions
  let nextIndex = prev.state.indexEntries
  let nextItems = prev.state.items
  const otherRefs = Keyed.toArray(prev.state.refs).filter(r => r.sourceFile !== relPath)
  const nextRefs = Keyed.make(DocRefsKeyed, [...otherRefs, ...extractCitations(relPath, content)])

  if (decisionFileCodec.pattern.test(relPath)) {
    const decoded = decisionFileCodec.decode(relPath, content)
    const kept = Keyed.toArray(prev.state.decisions).filter(d => d.file !== relPath)
    nextDecisions = Keyed.make(
      DecisionsKeyed,
      [...kept, ...decoded].sort((a, b) => a.number - b.number),
    )
  } else if (indexFileCodec.pattern.test(relPath)) {
    nextIndex = Keyed.make(IndexKeyed, indexFileCodec.decode(relPath, content))
  } else if (itemFileCodec.pattern.test(relPath)) {
    const decoded = itemFileCodec.decode(relPath, content)
    const kept = Keyed.toArray(prev.state.items).filter(item => item.file !== relPath)
    nextItems = Keyed.make(
      ItemsKeyed,
      [...kept, ...decoded].sort((a, b) => a.number - b.number),
    )
  }

  const nextState: DocsFolderState = {
    decisions: nextDecisions,
    indexEntries: nextIndex,
    items: nextItems,
    refs: nextRefs,
  }

  return {
    snapshot: {
      rootDir: prev.rootDir,
      state: nextState,
      revisions: nextRevisions,
      filesRead: [relPath],
    },
    itemDeltas: Kept.diffTables(prev.state.items, nextItems),
    decisionDeltas: Kept.diffTables(prev.state.decisions, nextDecisions),
    filesReadCount: 1,
  }
}
// --- [END FOLDER READER] ---

// --- [BEGIN FOLDER WRITER] ---
export interface PlannedFileWrite {
  readonly file: string
  readonly expectedRevision: Option.Option<string>
  readonly before: Option.Option<string>
  readonly after: string
  readonly writes: ReadonlyArray<LoweredObserved.ObservedWrite>
}

export interface DryRunPlan {
  readonly files: ReadonlyArray<PlannedFileWrite>
  readonly nextState: DocsFolderState
  readonly observedWriteCount: number
}

export type ApplyPlanResult =
  | { readonly _tag: 'Applied'; readonly applied: ReadonlyArray<string> }
  | {
      readonly _tag: 'Partial'
      readonly applied: ReadonlyArray<string>
      readonly failed: {
        readonly file: string
        readonly expectedRevision: Option.Option<string>
        readonly actualRevision: Option.Option<string>
      }
      readonly skipped: ReadonlyArray<string>
    }

const readExistingFile = (rootDir: string, relPath: string): Option.Option<string> => {
  const full = nodePath.join(rootDir, relPath)
  return fs.existsSync(full) ? Option.some(fs.readFileSync(full, 'utf8')) : Option.none()
}

export const planFolderWrites = (
  snapshot: FolderSnapshot,
  observedWrites: ReadonlyArray<LoweredObserved.ObservedWrite>,
): DryRunPlan => {
  const nextState = Machine.applyObserved(snapshot.state, observedWrites)
  const touchedFiles = new Map<string, Array<LoweredObserved.ObservedWrite>>()

  const recordTouch = (file: string, write: LoweredObserved.ObservedWrite) => {
    const list = touchedFiles.get(file)
    if (list) list.push(write)
    else touchedFiles.set(file, [write])
  }

  for (const write of observedWrites) {
    const root = write.path[0]
    if (root === 'decisions') {
      const beforeRows = Keyed.toArray(snapshot.state.decisions)
      const afterRows = Keyed.toArray(nextState.decisions)
      for (const row of afterRows) {
        const prev = beforeRows.find(b => b.number === row.number)
        if (!prev || prev.status !== row.status || prev.title !== row.title) {
          recordTouch(row.file, write)
        }
      }
    } else if (root === 'indexEntries') {
      recordTouch('decisions/README.md', write)
    } else if (root === 'items') {
      const beforeRows = Keyed.toArray(snapshot.state.items)
      const afterRows = Keyed.toArray(nextState.items)
      for (const row of afterRows) {
        const prev = beforeRows.find(b => b.number === row.number)
        if (!prev || prev.status !== row.status || prev.title !== row.title) {
          recordTouch(row.file, write)
        }
      }
    }
  }

  const files: Array<PlannedFileWrite> = []
  for (const [file, writes] of [...touchedFiles.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const before = readExistingFile(snapshot.rootDir, file)
    const expectedRevision = Option.fromNullishOr(snapshot.revisions[file])
    let after = ''
    if (decisionFileCodec.pattern.test(file)) {
      const rows = Keyed.toArray(nextState.decisions).filter(d => d.file === file)
      after = decisionFileCodec.encode(file, rows)
    } else if (indexFileCodec.pattern.test(file)) {
      after = indexFileCodec.encode(file, Keyed.toArray(nextState.indexEntries))
    } else if (itemFileCodec.pattern.test(file)) {
      const rows = Keyed.toArray(nextState.items).filter(item => item.file === file)
      after = itemFileCodec.encode(file, rows)
    }
    files.push({ file, expectedRevision, before, after, writes })
  }

  return { files, nextState, observedWriteCount: observedWrites.length }
}

export const applyFolderPlan = (rootDir: string, plan: DryRunPlan): ApplyPlanResult => {
  const applied: Array<string> = []

  for (let i = 0; i < plan.files.length; i++) {
    const planned = plan.files[i]!
    const currentText = readExistingFile(rootDir, planned.file)
    const actualRevision = Option.map(currentText, sha256)
    const matches = Option.match(planned.expectedRevision, {
      onNone: () => Option.isNone(actualRevision),
      onSome: expected =>
        Option.match(actualRevision, {
          onNone: () => false,
          onSome: actual => actual === expected,
        }),
    })

    if (!matches) {
      return {
        _tag: 'Partial',
        applied,
        failed: {
          file: planned.file,
          expectedRevision: planned.expectedRevision,
          actualRevision,
        },
        skipped: plan.files.slice(i + 1).map(f => f.file),
      }
    }

    const fullPath = nodePath.join(rootDir, planned.file)
    fs.mkdirSync(nodePath.dirname(fullPath), { recursive: true })
    fs.writeFileSync(fullPath, planned.after, 'utf8')
    applied.push(planned.file)
  }

  return { _tag: 'Applied', applied }
}
// --- [END FOLDER WRITER] ---

// ============================================================================
// 8. Tooling Semantic Index Definitions (Pre- and Post-Implementation)
// ============================================================================

export const DocsFolderPreRefs = Kit.refs('dogfood-docs-folder-pre', {
  syncDecisionStatus: SyncDecisionStatusContract,
  citeDecision: CiteDecisionContract,
  registerDecision: RegisterDecisionContract,
  retireDecision: RetireDecisionContract,
  syncAllResolved: syncAllResolvedExpr,
  syncIndexMatches: syncIndexMatchesExpr,
  decisionItems: DecisionItems,
  decisionIndex: DecisionIndex,
})

export const DocsFolderRefs = Kit.refs('dogfood-docs-folder', {
  syncDecisionStatus: SyncDecisionStatus,
  citeDecision: CiteDecision,
  registerDecision: RegisterDecision,
  retireDecision: RetireDecision,
  docSyncMachine: DocSyncMachine,
  syncAllResolved: syncAllResolvedExpr,
  syncIndexMatches: syncIndexMatchesExpr,
  decisionItems: DecisionItems,
  decisionIndex: DecisionIndex,
  keptOpenDecisions: keptOpenDecisionsCount,
  keptDoneItems: keptDoneItemsCount,
})

export const PreImplementationDefinitions: ReadonlyArray<Tooling.DefinitionEntry> = [
  Tooling.Definition.transitionContract(DocsFolderPreRefs.syncDecisionStatus),
  Tooling.Definition.transitionContract(DocsFolderPreRefs.citeDecision),
  Tooling.Definition.transitionContract(DocsFolderPreRefs.registerDecision),
  Tooling.Definition.transitionContract(DocsFolderPreRefs.retireDecision),
  Tooling.Definition.expr(DocsFolderPreRefs.syncAllResolved),
  Tooling.Definition.expr(DocsFolderPreRefs.syncIndexMatches),
  Tooling.Definition.relation(DocsFolderPreRefs.decisionItems),
  Tooling.Definition.relation(DocsFolderPreRefs.decisionIndex),
]

export const PostImplementationDefinitions: ReadonlyArray<Tooling.DefinitionEntry> = [
  Tooling.Definition.transition(DocsFolderRefs.syncDecisionStatus),
  Tooling.Definition.transition(DocsFolderRefs.citeDecision),
  Tooling.Definition.transition(DocsFolderRefs.registerDecision),
  Tooling.Definition.transition(DocsFolderRefs.retireDecision),
  Tooling.Definition.machine(DocsFolderRefs.docSyncMachine, {
    histories: [docSyncHappyHistory],
  }),
  Tooling.Definition.expr(DocsFolderRefs.syncAllResolved),
  Tooling.Definition.expr(DocsFolderRefs.syncIndexMatches),
  Tooling.Definition.relation(DocsFolderRefs.decisionItems),
  Tooling.Definition.relation(DocsFolderRefs.decisionIndex),
  Tooling.Definition.kept(DocsFolderRefs.keptOpenDecisions),
  Tooling.Definition.kept(DocsFolderRefs.keptDoneItems),
]
