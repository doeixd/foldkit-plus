import * as fs from 'node:fs'
import * as os from 'node:os'
import * as nodePath from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Effect, Equal, Hash, Match, Option, PrimaryKey, Result, Schema } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'
import { Eq, Expr, Ord, Path, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Address from '@doeixd/metakit/address'
import * as Change from '@doeixd/metakit/change'
import * as Compile from '@doeixd/metakit/compile'
import * as History from '@doeixd/metakit/history'
import * as Inspect from '@doeixd/metakit/inspect'
import * as Kept from '@doeixd/metakit/kept'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as LoweredObserved from '@doeixd/metakit/lowered/observed'
import * as Machine from '@doeixd/metakit/machine'
import * as Prove from '@doeixd/metakit/prove'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'
import * as Tooling from '@doeixd/metakit/tooling'
import * as ToolingVerify from '@doeixd/metakit/tooling/verify'
import * as TransitionEntry from '@doeixd/metakit/transition'
import {
  AddItem,
  BumpPairCitations,
  CiteDecision,
  CiteDecisionContract,
  CompiledPairMachine,
  CompiledUpdatePairStatus,
  DecisionIndex,
  DecisionIndexPair,
  DecisionItems,
  DecisionKeySchema,
  DecisionRow,
  DecisionStatusAddress,
  DecisionsKeyed,
  DocRefsKeyed,
  DocSyncMachine,
  DocSyncState,
  DocsFolderMachine,
  DocsFolderRefs,
  IndexStatusAddress,
  ItemRow,
  ItemStatusAddress,
  ItemToDecision,
  ItemsKeyed,
  PostImplementationDefinitions,
  PreImplementationDefinitions,
  RefKeySchema,
  RegisterDecision,
  RegisterDecisionContract,
  RetireDecision,
  RetireDecisionContract,
  StaleIndexPairTransition,
  StaleIndexTransition,
  SyncDecisionStatus,
  SyncDecisionStatusContract,
  UpdateDecisionStatus,
  UpdateItemStatus,
  UpdatePairStatus,
  allRefsResolveExpr,
  applyFolderPlan,
  citeDecisionHistory,
  danglingRefsExpr,
  danglingRowRefsExpr,
  decisionDoneItemCountExpr,
  decisionHasOpenItemsExpr,
  decisionIndexMatchesExpr,
  decisionItemCountExpr,
  docSyncHappyHistory,
  doneItemsCountExpr,
  indexMatchesFilesExpr,
  initialSyncState,
  itemDecisionResolvesExpr,
  itemResolvesViaOverExpr,
  keptDecidedDecisionsCount,
  keptDecisionsByStatus,
  keptDoneItemsCount,
  keptItemStatusMap,
  keptItemsByDecision,
  keptOpenDecisionsCount,
  openDecisionsCountExpr,
  pairCitationCountExpr,
  pairIsDecidedExpr,
  pairMatchesExpr,
  planFolderWrites,
  readDocsFolder,
  readSingleChangedFile,
  registerDecisionHistory,
  retireDecisionHistory,
  staleIndexEntriesExpr,
  syncDecisionStatusHistory,
} from '../src/dogfood-docs-folder/index.js'

const tempDirs: Array<string> = []

const createFixtureFolder = (): string => {
  const dir = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'metakit-docs-folder-'))
  tempDirs.push(dir)
  fs.mkdirSync(nodePath.join(dir, 'decisions'), { recursive: true })
  fs.mkdirSync(nodePath.join(dir, 'items'), { recursive: true })

  fs.writeFileSync(
    nodePath.join(dir, 'decisions/254.md'),
    '# Decision 254: Whole-slot relation proofs\nStatus: decided\n',
    'utf8',
  )
  fs.writeFileSync(
    nodePath.join(dir, 'decisions/264.md'),
    '# Decision 264: Schema-governed folder build\nStatus: open\nSee row 254 and item 62.\n',
    'utf8',
  )
  fs.writeFileSync(
    nodePath.join(dir, 'decisions/266.md'),
    '# Decision 266: Incremental view metrics\nStatus: decided\nSee row 264 and item 24.\n',
    'utf8',
  )
  fs.writeFileSync(
    nodePath.join(dir, 'decisions/README.md'),
    [
      '# Decisions Index',
      '',
      '| Row | Status |',
      '| --- | --- |',
      '| row 254 | decided |',
      '| row 264 | open |',
      '| row 266 | decided |',
      '',
    ].join('\n'),
    'utf8',
  )
  fs.writeFileSync(
    nodePath.join(dir, 'items/24.md'),
    '# Item 24: Kept incremental query\nStatus: todo\nDecision: row 266\n',
    'utf8',
  )
  fs.writeFileSync(
    nodePath.join(dir, 'items/62.md'),
    '# Item 62: Relation dangling-ref helper\nStatus: in-progress\nDecision: row 264\n',
    'utf8',
  )
  fs.writeFileSync(
    nodePath.join(dir, 'items/64.md'),
    '# Item 64: Contract-first authoring\nStatus: done\nDecision: row 254\n',
    'utf8',
  )

  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

const snakeColumn = (segments: ReadonlyArray<string>) =>
  segments
    .join('_')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()

describe('W11 Cold Build 10 — Folder of Structured Documents Checked as One Value', () => {
  describe('1. Folder layout -> keyed lists with file/line metadata & dangling cross-file references', () => {
    it('decodes a folder of markdown documents into keyed lists with file/line metadata and catches broken references by file', () => {
      const dir = createFixtureFolder()
      const snapshot = readDocsFolder(dir)

      // All 7 fixture files read into keyed lists
      expect(snapshot.filesRead).toHaveLength(7)
      expect(Keyed.toArray(snapshot.state.decisions)).toHaveLength(3)
      expect(Keyed.toArray(snapshot.state.indexEntries)).toHaveLength(3)
      expect(Keyed.toArray(snapshot.state.items)).toHaveLength(3)
      expect(Keyed.toArray(snapshot.state.refs).length).toBeGreaterThanOrEqual(7)

      // File and line metadata preserved beside every row
      const d264 = Option.getOrThrow(Keyed.get(snapshot.state.decisions, 264))
      expect(d264.file).toBe('decisions/264.md')
      expect(d264.line).toBe(2)
      expect(d264.status).toBe('open')

      const item24 = Option.getOrThrow(Keyed.get(snapshot.state.items, 24))
      expect(item24.file).toBe('items/24.md')
      expect(item24.line).toBe(2)
      expect(item24.decisionRef).toBe(266)

      // Structured keys & stable addresses
      expect(Result.isSuccess(Key.admit(DecisionKeySchema))).toBe(true)
      expect(Result.isSuccess(Key.admit(RefKeySchema))).toBe(true)
      const encodeRef = Key.encode(RefKeySchema)
      const decodeRef = Key.decode(RefKeySchema)
      const refKey = ['items/24.md', 3, 'row', 266] as const
      expect(Result.getOrThrow(decodeRef(encodeRef(refKey)))).toEqual(refKey)
      expect(Key.equivalence(RefKeySchema)(refKey, ['items/24.md', 3, 'row', 266])).toBe(true)
      expect(Key.order(DecisionKeySchema)(254, 264)).toBe(-1)

      const decAddr = Address.make(DecisionStatusAddress, 264)
      const idxAddr = Address.make(IndexStatusAddress, 264)
      const itemAddr = Address.make(ItemStatusAddress, 24)
      expect(Equal.equals(decAddr, Address.make(DecisionStatusAddress, 264))).toBe(true)
      expect(Hash.hash(decAddr)).toBe(Hash.hash(Address.make(DecisionStatusAddress, 264)))
      expect(PrimaryKey.value(decAddr)).toBe(Address.text(decAddr))
      expect(Equal.equals(decAddr, idxAddr)).toBe(false)
      expect(Result.isSuccess(Address.decode(ItemStatusAddress)(Address.text(itemAddr)))).toBe(true)

      // Clean folder: zero dangling references, index matches every file, Relation.over holds
      expect(Expr.eval(allRefsResolveExpr, snapshot.state)).toBe(true)
      expect(Array.from(Expr.eval(danglingRefsExpr, snapshot.state))).toEqual([])
      expect(Expr.eval(indexMatchesFilesExpr, snapshot.state)).toBe(true)
      expect(Array.from(Expr.eval(staleIndexEntriesExpr, snapshot.state))).toEqual([])
      expect(Expr.eval(itemResolvesViaOverExpr, snapshot.state)).toBe(true)

      // Relation.withRows checks on DecisionItems & DecisionIndex
      const d264WithRel = Relation.withRows(
        Relation.withRows(
          d264,
          DecisionItems,
          Keyed.toArray(snapshot.state.items).filter(i => i.decisionRef === 264),
        ),
        DecisionIndex,
        Keyed.toArray(snapshot.state.indexEntries).filter(idx => idx.number === 264),
      )
      expect(Expr.eval(decisionHasOpenItemsExpr, d264WithRel)).toBe(true)
      expect(Expr.eval(decisionItemCountExpr, d264WithRel)).toBe(1)
      expect(Expr.eval(decisionDoneItemCountExpr, d264WithRel)).toBe(0)
      expect(Expr.eval(decisionIndexMatchesExpr, d264WithRel)).toBe(true)

      // Introduce a broken cross-file reference in items/64.md -> "row 999" & "item 888"
      fs.writeFileSync(
        nodePath.join(dir, 'items/64.md'),
        [
          '# Item 64: Contract-first authoring',
          'Status: done',
          'Decision: row 999',
          'Follow-up: item 888',
          '',
        ].join('\n'),
        'utf8',
      )
      // Also introduce a stale index entry in decisions/README.md (row 264 marked decided while file is open)
      fs.writeFileSync(
        nodePath.join(dir, 'decisions/README.md'),
        [
          '# Decisions Index',
          '',
          '| Row | Status |',
          '| --- | --- |',
          '| row 254 | decided |',
          '| row 264 | decided |',
          '| row 266 | decided |',
          '',
        ].join('\n'),
        'utf8',
      )

      const brokenSnapshot = readDocsFolder(dir)
      expect(Expr.eval(allRefsResolveExpr, brokenSnapshot.state)).toBe(false)
      expect(Expr.eval(itemResolvesViaOverExpr, brokenSnapshot.state)).toBe(false)

      const dangling = Array.from(Expr.eval(danglingRefsExpr, brokenSnapshot.state))
      expect(dangling).toHaveLength(2)
      expect(dangling).toEqual([
        { sourceFile: 'items/64.md', line: 3, targetKind: 'row', targetNumber: 999 },
        { sourceFile: 'items/64.md', line: 4, targetKind: 'item', targetNumber: 888 },
      ])

      const danglingRows = Array.from(Expr.eval(danglingRowRefsExpr, brokenSnapshot.state))
      expect(danglingRows).toEqual([
        { sourceFile: 'items/64.md', line: 3, targetKind: 'row', targetNumber: 999 },
      ])

      // Stale index entry caught and named by file and line
      expect(Expr.eval(indexMatchesFilesExpr, brokenSnapshot.state)).toBe(false)
      const stale = Array.from(Expr.eval(staleIndexEntriesExpr, brokenSnapshot.state))
      expect(stale).toEqual([
        { number: 264, indexedStatus: 'decided', file: 'decisions/README.md', line: 6 },
      ])

      // Transition AddItem refuses an item citing nonexistent row 999
      const badAdd = TransitionEntry.step(AddItem, snapshot.state, {
        item: {
          number: 99,
          title: 'Orphan workstream item',
          status: 'todo',
          decisionRef: 999,
          file: 'items/99.md',
          line: 2,
        },
      })
      expect(Result.isFailure(badAdd)).toBe(true)
    })
  })

  describe('2. Cross-file rule proved kept (Contract-first, Prove.machine, Prove.whole, Prove.implements, Abstract)', () => {
    it('enforces contract-first authoring, verifies histories, and proves cross-file invariants kept', async () => {
      const _rejectUnimplemented = () => {
        // @ts-expect-error — unimplemented TransitionContract cannot be passed to Transition.step
        return Transition.step(SyncDecisionStatusContract, initialSyncState, { status: 'decided' })
      }
      void _rejectUnimplemented

      const budget = { steps: 100, evaluations: 10_000 } as const

      // Verify all 4 contract histories & machine history
      expect(
        History.passed(
          await Effect.runPromise(
            History.verifyContract(
              SyncDecisionStatusContract,
              SyncDecisionStatus,
              syncDecisionStatusHistory,
              { budget },
            ),
          ),
        ),
      ).toBe(true)

      expect(
        History.passed(
          await Effect.runPromise(
            History.verifyContract(CiteDecisionContract, CiteDecision, citeDecisionHistory, {
              budget,
            }),
          ),
        ),
      ).toBe(true)

      expect(
        History.passed(
          await Effect.runPromise(
            History.verifyContract(
              RegisterDecisionContract,
              RegisterDecision,
              registerDecisionHistory,
              { budget },
            ),
          ),
        ),
      ).toBe(true)

      expect(
        History.passed(
          await Effect.runPromise(
            History.verifyContract(RetireDecisionContract, RetireDecision, retireDecisionHistory, {
              budget,
            }),
          ),
        ),
      ).toBe(true)

      expect(
        History.passed(
          await Effect.runPromise(
            History.verify(DocSyncMachine, docSyncHappyHistory, History.runner, { budget }),
          ),
        ),
      ).toBe(true)

      // Stale-index transition (updates fileStatus without indexStatus) is refused at runtime
      const staleStep = Transition.step(StaleIndexTransition, initialSyncState, {
        status: 'decided',
      })
      expect(Result.isFailure(staleStep)).toBe(true)

      // On DecisionIndexPair (scalar), Prove.transition refutes stale-index drift with a replayed witness
      const stalePairProof = await Effect.runPromise(
        Prove.transition(DecisionIndexPair, StaleIndexPairTransition, { timeoutMs: 10_000 }),
      )
      expect(Verdict.isFalse(stalePairProof)).toBe(true)

      // On DocSyncState (carrying Sets.of(DocNumber) with bounded elements), Z3 cannot prove it True
      const staleSyncProof = await Effect.runPromise(
        Prove.transition(DocSyncState, StaleIndexTransition, { timeoutMs: 10_000 }),
      )
      expect(Verdict.isTrue(staleSyncProof)).toBe(false)

      // Prove DocSyncMachine keeps fileStatus === indexStatus and citedDecisions ⊆ knownDecisions
      const machineProof = await Effect.runPromise(
        Prove.machine(DocSyncMachine, {
          pin: [
            DocSyncMachine.transitions.SyncDecisionStatus,
            DocSyncMachine.transitions.CiteDecision,
            DocSyncMachine.transitions.RegisterDecision,
            DocSyncMachine.transitions.RetireDecision,
          ],
          timeoutMs: 10_000,
        }),
      )
      expect(machineProof.ok).toBe(true)
      expect(machineProof.startChecked).toBe(true)

      // Prove every contract implementation via Prove.implements
      expect(
        Verdict.isTrue(
          await Effect.runPromise(
            Prove.implements(SyncDecisionStatusContract, SyncDecisionStatus, { timeoutMs: 10_000 }),
          ),
        ),
      ).toBe(true)
      expect(
        Verdict.isTrue(
          await Effect.runPromise(
            Prove.implements(CiteDecisionContract, CiteDecision, { timeoutMs: 10_000 }),
          ),
        ),
      ).toBe(true)
      expect(
        Verdict.isTrue(
          await Effect.runPromise(
            Prove.implements(RegisterDecisionContract, RegisterDecision, { timeoutMs: 10_000 }),
          ),
        ),
      ).toBe(true)
      expect(
        Verdict.isTrue(
          await Effect.runPromise(
            Prove.implements(RetireDecisionContract, RetireDecision, { timeoutMs: 10_000 }),
          ),
        ),
      ).toBe(true)

      // Prove.whole (row 254): state that DecisionItems's slot on DecisionRow is whole and conforms to ItemRow
      const $d = Path.from(DecisionRow)
      const wholeFact = Prove.whole($d, DecisionItems)
      const wholeGoal = Ord.lte(decisionDoneItemCountExpr, decisionItemCountExpr)
      const wholeProof = await Effect.runPromise(
        Prove.invariant(DecisionRow, wholeGoal, {
          facts: [wholeFact],
          timeoutMs: 10_000,
        }),
      )
      expect(Verdict.isTrue(wholeProof)).toBe(true)
      if (Verdict.isTrue(wholeProof) && Option.isSome(wholeProof.evidence)) {
        expect((wholeProof.evidence.value.assumptions ?? []).length).toBeGreaterThanOrEqual(1)
      }

      // Abstract synchronous interval/zone checks on DecisionIndexPair
      const pairFields = Abstract.fieldsOf([[['v'], DecisionIndexPair]])
      expect(pairFields.size).toBeGreaterThan(0)
      expect(
        Verdict.isTrue(
          Abstract.checkInvariant(
            DecisionIndexPair,
            Ord.gte(Path.from(DecisionIndexPair).citationCount, 0),
          ),
        ),
      ).toBe(true)
      expect(Verdict.isTrue(Abstract.checkTransition(DecisionIndexPair, UpdatePairStatus))).toBe(
        true,
      )
      // Abstract leaves bounded addition invariant undecided (never falsely refutes); Prove discharges it
      expect(Verdict.isFalse(Abstract.checkTransition(DecisionIndexPair, BumpPairCitations))).toBe(
        false,
      )
      expect(
        Verdict.isTrue(
          await Effect.runPromise(
            Prove.transition(DecisionIndexPair, BumpPairCitations, { timeoutMs: 10_000 }),
          ),
        ),
      ).toBe(true)
      expect(
        Verdict.isTrue(
          Abstract.checkGoal(DecisionIndexPair, BumpPairCitations, {
            goal: Expr.in(
              { state: DecisionIndexPair, next: DecisionIndexPair },
              ({ state, next }) => Eq.is(next.fileStatus, state.fileStatus),
            ),
          }),
        ),
      ).toBe(true)
    })
  })

  describe('3. Kept incremental query on one changed file & Row 266 D metrics', () => {
    it('follows a single changed file on disk without rescanning other files and records Row 266 D metrics', () => {
      const dir = createFixtureFolder()
      let snapshot = readDocsFolder(dir)

      // Classify Kept folds & operators
      expect(Kept.classifyFold(Kept.count(DecisionRow))._tag).toBe('Update')
      expect(Kept.classifyOperator(Kept.filter(ItemRow, i => Eq.is(i.status, 'done')))._tag).toBe(
        'Update',
      )
      const rescans = Kept.rescanReport([
        { name: 'openDecisions', kind: 'fold', spec: Kept.count(DecisionRow) },
        { name: 'doneItems', kind: 'fold', spec: Kept.count(ItemRow) },
      ])
      expect(rescans).toEqual([])

      // Verify Change.plan: UpdateItemStatus keeps openDecisionsCountExpr without evaluating it
      const itemPlanOnDecisions = Effect.runSync(
        Change.plan(UpdateItemStatus, openDecisionsCountExpr),
      )
      expect(itemPlanOnDecisions._tag).toBe('Keep')

      const itemPlanOnItems = Effect.runSync(Change.plan(UpdateItemStatus, doneItemsCountExpr))
      expect(itemPlanOnItems._tag).toBe('Update')
      if (itemPlanOnItems._tag === 'Update') {
        expect(itemPlanOnItems.change._tag).toBe('Rows')
      }

      const decisionPlanOnItems = Effect.runSync(
        Change.plan(UpdateDecisionStatus, doneItemsCountExpr),
      )
      expect(decisionPlanOnItems._tag).toBe('Keep')

      // Verify Kept.fromExpr on openDecisionsCountExpr
      const extracted = Kept.fromExpr(openDecisionsCountExpr)
      expect(extracted.sourcePath).toEqual(['decisions'])

      // Initialize Kept pipelines from initial folder snapshot
      const initDecisionEntries = Keyed.toArray(snapshot.state.decisions).map(
        d => [d.number, d] as const,
      )
      const initItemEntries = Keyed.toArray(snapshot.state.items).map(i => [i.number, i] as const)

      let stOpenDecisions = Kept.initPipeline(keptOpenDecisionsCount, initDecisionEntries)
      let stDecidedDecisions = Kept.initPipeline(keptDecidedDecisionsCount, initDecisionEntries)
      let stDecisionsByStatus = Kept.initPipeline(keptDecisionsByStatus, initDecisionEntries)
      let stDoneItems = Kept.initPipeline(keptDoneItemsCount, initItemEntries)
      let stItemsByDecision = Kept.initPipeline(keptItemsByDecision, initItemEntries)
      let stItemStatusMap = Kept.initPipeline(keptItemStatusMap, initItemEntries)

      expect(Kept.pipelineOutcome(stOpenDecisions)).toEqual(Kept.keptValue(1))
      expect(Kept.pipelineOutcome(stDoneItems)).toEqual(Kept.keptValue(1))

      // 1. Single-file disk edit: change ONLY items/24.md (todo -> done), never reading the other 6 files!
      fs.writeFileSync(
        nodePath.join(dir, 'items/24.md'),
        '# Item 24: Kept incremental query\nStatus: done\nDecision: row 266\n',
        'utf8',
      )
      const singleRead = readSingleChangedFile(snapshot, 'items/24.md')
      expect(singleRead.filesReadCount).toBe(1)
      expect(singleRead.snapshot.filesRead).toEqual(['items/24.md'])
      expect(singleRead.decisionDeltas).toEqual([])
      expect(singleRead.itemDeltas).toHaveLength(1)

      // Change.next skips openDecisionsCountExpr evaluation on item-only edit
      let skippedEvalCalls = 0
      const keptOpenAfterItemEdit = Change.next(itemPlanOnDecisions, {
        held: 1,
        before: { state: snapshot.state, input: { number: 24, status: 'done' } },
        evaluate: () => {
          skippedEvalCalls++
          return Expr.eval(openDecisionsCountExpr, singleRead.snapshot.state)
        },
      })
      expect(keptOpenAfterItemEdit).toBe(1)
      expect(skippedEvalCalls).toBe(0)

      stDoneItems = Kept.stepPipeline(stDoneItems, singleRead.itemDeltas).state
      stItemsByDecision = Kept.stepPipeline(stItemsByDecision, singleRead.itemDeltas).state
      stItemStatusMap = Kept.stepPipeline(stItemStatusMap, singleRead.itemDeltas).state
      expect(Kept.pipelineOutcome(stDoneItems)).toEqual(Kept.keptValue(2))

      // 2. Full trace over DocsFolderMachine to measure Row 266 D's 3 numbers
      let state = singleRead.snapshot.state
      const trace: ReadonlyArray<Machine.MessageOf<typeof DocsFolderMachine.transitions>> = [
        { _tag: 'UpdateItemStatus', input: { number: 62, status: 'done' } },
        { _tag: 'UpdateDecisionStatus', input: { number: 264, status: 'decided' } },
        { _tag: 'UpdateItemStatus', input: { number: 24, status: 'in-progress' } },
        {
          _tag: 'AddItem',
          input: {
            item: {
              number: 70,
              title: 'Folder dry-run planner',
              status: 'done',
              decisionRef: 264,
              file: 'items/70.md',
              line: 2,
            },
          },
        },
        { _tag: 'UpdateDecisionStatus', input: { number: 266, status: 'superseded' } },
        { _tag: 'UpdateItemStatus', input: { number: 70, status: 'todo' } },
      ]

      const decisionViewCount = 3
      const itemViewCount = 3
      const totalViews = decisionViewCount + itemViewCount
      let evaluationsSkipped = 0
      let incrementalDeltaOps = 0
      let fullRecomputeRowScans = 0
      let patchesDelivered = 0
      let patchBytesDelivered = 0
      let fullSnapshotBytes = 0

      for (const msg of trace) {
        const step = Result.getOrThrow(
          Match.valueTags(msg, {
            UpdateDecisionStatus: m =>
              Machine.stepObserved(
                DocsFolderMachine.transitions.UpdateDecisionStatus,
                state,
                m.input,
              ),
            UpdateItemStatus: m =>
              Machine.stepObserved(DocsFolderMachine.transitions.UpdateItemStatus, state, m.input),
            AddItem: m =>
              Machine.stepObserved(DocsFolderMachine.transitions.AddItem, state, m.input),
            AddDecision: m =>
              Machine.stepObserved(DocsFolderMachine.transitions.AddDecision, state, m.input),
          }),
        )
        const nextState = step.state

        const decisionDeltas = Kept.deltasFromObserved(
          ['decisions'],
          state.decisions,
          nextState.decisions,
          step.writes,
        )
        const itemDeltas = Kept.deltasFromObserved(
          ['items'],
          state.items,
          nextState.items,
          step.writes,
        )

        patchesDelivered += step.writes.length
        patchBytesDelivered += JSON.stringify(step.writes).length

        const allDecisions = Keyed.toArray(nextState.decisions)
        const allItems = Keyed.toArray(nextState.items)
        fullSnapshotBytes += JSON.stringify({
          decisions: allDecisions,
          items: allItems,
          indexEntries: Keyed.toArray(nextState.indexEntries),
        }).length
        fullRecomputeRowScans +=
          allDecisions.length * decisionViewCount + allItems.length * itemViewCount

        if (decisionDeltas.length === 0) {
          evaluationsSkipped += decisionViewCount
        } else {
          incrementalDeltaOps += decisionDeltas.length * decisionViewCount
          stOpenDecisions = Kept.stepPipeline(stOpenDecisions, decisionDeltas).state
          stDecidedDecisions = Kept.stepPipeline(stDecidedDecisions, decisionDeltas).state
          stDecisionsByStatus = Kept.stepPipeline(stDecisionsByStatus, decisionDeltas).state
        }

        if (itemDeltas.length === 0) {
          evaluationsSkipped += itemViewCount
        } else {
          incrementalDeltaOps += itemDeltas.length * itemViewCount
          stDoneItems = Kept.stepPipeline(stDoneItems, itemDeltas).state
          stItemsByDecision = Kept.stepPipeline(stItemsByDecision, itemDeltas).state
          stItemStatusMap = Kept.stepPipeline(stItemStatusMap, itemDeltas).state
        }

        // 100% parity against full recomputation on every step
        const decEntries = allDecisions.map(d => [d.number, d] as const)
        const itmEntries = allItems.map(i => [i.number, i] as const)
        expect(Kept.pipelineOutcome(stOpenDecisions)).toEqual(
          Kept.evaluatePipeline(keptOpenDecisionsCount, decEntries),
        )
        expect(Kept.pipelineOutcome(stOpenDecisions)).toEqual(
          Kept.keptValue(Expr.eval(openDecisionsCountExpr, nextState)),
        )
        expect(Kept.pipelineOutcome(stDecidedDecisions)).toEqual(
          Kept.evaluatePipeline(keptDecidedDecisionsCount, decEntries),
        )
        expect(Kept.pipelineOutcome(stDecisionsByStatus)).toEqual(
          Kept.evaluatePipeline(keptDecisionsByStatus, decEntries),
        )
        expect(Kept.pipelineOutcome(stDoneItems)).toEqual(
          Kept.evaluatePipeline(keptDoneItemsCount, itmEntries),
        )
        expect(Kept.pipelineOutcome(stDoneItems)).toEqual(
          Kept.keptValue(Expr.eval(doneItemsCountExpr, nextState)),
        )
        expect(Kept.pipelineOutcome(stItemsByDecision)).toEqual(
          Kept.evaluatePipeline(keptItemsByDecision, itmEntries),
        )
        expect(Kept.pipelineOutcome(stItemStatusMap)).toEqual(
          Kept.evaluatePipeline(keptItemStatusMap, itmEntries),
        )

        state = nextState
      }

      const workPerAffectedValue = Number((incrementalDeltaOps / totalViews).toFixed(2))
      const fullScanPerValue = Number((fullRecomputeRowScans / totalViews).toFixed(2))

      // Row 266 D's 3 numbers:
      // 1. Evaluations skipped: 6 steps * 3 untouched views = 18 / 36 (50%)
      expect(evaluationsSkipped).toBe(18)
      // 2. Work done per affected value: 3.0 delta ops vs 19.5 full-scan rows per view
      expect(workPerAffectedValue).toBe(3)
      expect(workPerAffectedValue).toBeLessThan(fullScanPerValue)
      // 3. Patches delivered (observed writes) & strictly smaller than full snapshots
      expect(patchesDelivered).toBe(8)
      expect(patchBytesDelivered).toBeLessThan(fullSnapshotBytes)
    })
  })

  describe('4. Dry-run plan via observed writes & one-file-at-a-time partial application', () => {
    it('plans file edits from Machine.stepObserved, applies cleanly, and reports partial application on revision mismatch', () => {
      const dir = createFixtureFolder()
      const snapshot = readDocsFolder(dir)

      // Step touches two files: decisions/264.md and decisions/README.md
      const step = Result.getOrThrow(
        Machine.stepObserved(DocsFolderMachine.transitions.UpdateDecisionStatus, snapshot.state, {
          number: 264,
          status: 'decided',
        }),
      )

      // Observed writes parity across Machine.applyObserved and LoweredObserved.applyObserved
      expect(Machine.applyObserved(snapshot.state, step.writes)).toEqual(step.state)
      const loweredState = LoweredObserved.applyObserved(snapshot.state, step.writes)
      expect(Keyed.toArray(loweredState.decisions)).toEqual(Keyed.toArray(step.state.decisions))
      expect(Keyed.toArray(loweredState.indexEntries)).toEqual(
        Keyed.toArray(step.state.indexEntries),
      )

      // Build dry-run plan (disk is untouched until applyFolderPlan runs)
      const plan = planFolderWrites(snapshot, step.writes)
      expect(plan.observedWriteCount).toBe(2)
      expect(plan.files.map(f => f.file)).toEqual(['decisions/264.md', 'decisions/README.md'])
      expect(plan.files[0]!.after).toContain('Status: decided')
      expect(plan.files[1]!.after).toContain('| row 264 | decided |')

      // Disk still has original 'open' before apply
      expect(fs.readFileSync(nodePath.join(dir, 'decisions/264.md'), 'utf8')).toContain(
        'Status: open',
      )

      // Apply plan cleanly against read revisions
      const appliedResult = applyFolderPlan(dir, plan)
      expect(appliedResult).toEqual({
        _tag: 'Applied',
        applied: ['decisions/264.md', 'decisions/README.md'],
      })

      // Re-reading disk confirms folder matches step.state and index invariant holds
      const afterSnapshot = readDocsFolder(dir)
      expect(Option.getOrThrow(Keyed.get(afterSnapshot.state.decisions, 264)).status).toBe(
        'decided',
      )
      expect(
        Option.getOrThrow(Keyed.get(afterSnapshot.state.indexEntries, 264)).indexedStatus,
      ).toBe('decided')
      expect(Expr.eval(indexMatchesFilesExpr, afterSnapshot.state)).toBe(true)

      // Now plan a second 2-file edit (decided -> superseded), then externally mutate decisions/README.md
      const step2 = Result.getOrThrow(
        Machine.stepObserved(
          DocsFolderMachine.transitions.UpdateDecisionStatus,
          afterSnapshot.state,
          { number: 264, status: 'superseded' },
        ),
      )
      const plan2 = planFolderWrites(afterSnapshot, step2.writes)
      expect(plan2.files.map(f => f.file)).toEqual(['decisions/264.md', 'decisions/README.md'])

      // External concurrent edit changes decisions/README.md after read
      fs.appendFileSync(nodePath.join(dir, 'decisions/README.md'), '<!-- external edit -->\n')

      // Applying one file at a time succeeds on decisions/264.md, detects mismatch on decisions/README.md,
      // and reports a Partial application cleanly
      const partialResult = applyFolderPlan(dir, plan2)
      expect(partialResult._tag).toBe('Partial')
      if (partialResult._tag === 'Partial') {
        expect(partialResult.applied).toEqual(['decisions/264.md'])
        expect(partialResult.failed.file).toBe('decisions/README.md')
        expect(Option.isSome(partialResult.failed.expectedRevision)).toBe(true)
        expect(Option.isSome(partialResult.failed.actualRevision)).toBe(true)
        expect(partialResult.failed.expectedRevision).not.toEqual(
          partialResult.failed.actualRevision,
        )
        expect(partialResult.skipped).toEqual([])
      }
    })
  })

  describe('5. Cross-reader probing: SQL (PGlite & node:sqlite), Compile, Inspect & Tooling', () => {
    it('matches reference across SQL (PGlite & node:sqlite) for CHECK, correlated Relation WHERE, Value, Update & KeyedTable', async () => {
      const dir = createFixtureFolder()
      const snapshot = readDocsFolder(dir)
      const decisions = Keyed.toArray(snapshot.state.decisions)
      const items = Keyed.toArray(snapshot.state.items)
      const indexEntries = Keyed.toArray(snapshot.state.indexEntries)
      const pairs: ReadonlyArray<DecisionIndexPair> = decisions.map(d => ({
        number: d.number,
        fileStatus: d.status,
        indexStatus: Option.getOrThrow(Keyed.get(snapshot.state.indexEntries, d.number))
          .indexedStatus,
        citationCount: items.filter(i => i.decisionRef === d.number).length,
      }))

      const refs = Keyed.toArray(snapshot.state.refs)
      const pgPairCheck = Result.getOrThrow(
        Sql.toCheck(DecisionIndexPair, { dialect: 'postgres', column: snakeColumn }),
      )
      const sqPairCheck = Result.getOrThrow(Sql.toCheck(DecisionIndexPair, { dialect: 'sqlite' }))

      const pgRefsKeyed = Result.getOrThrow(
        Sql.toKeyedTable('refs_keyed', DocRefsKeyed, { dialect: 'postgres' }),
      )
      const sqRefsKeyed = Result.getOrThrow(
        Sql.toKeyedTable('refs_keyed', DocRefsKeyed, { dialect: 'sqlite' }),
      )

      // PGlite setup
      const pglite = new PGlite()
      await pglite.exec(`
        CREATE TABLE decisions (
          number INTEGER PRIMARY KEY,
          title TEXT NOT NULL,
          status TEXT NOT NULL,
          file TEXT NOT NULL,
          line INTEGER NOT NULL
        );
        CREATE TABLE items (
          number INTEGER PRIMARY KEY,
          title TEXT NOT NULL,
          status TEXT NOT NULL,
          decision_ref INTEGER NOT NULL,
          file TEXT NOT NULL,
          line INTEGER NOT NULL
        );
        CREATE TABLE index_entries (
          number INTEGER PRIMARY KEY,
          indexed_status TEXT NOT NULL,
          file TEXT NOT NULL,
          line INTEGER NOT NULL
        );
        CREATE TABLE pairs (
          number INTEGER PRIMARY KEY,
          file_status TEXT NOT NULL,
          index_status TEXT NOT NULL,
          citation_count INTEGER NOT NULL,
          ${pgPairCheck}
        );
        ${pgRefsKeyed.create};
      `)

      for (const d of decisions) {
        await pglite.query(
          `INSERT INTO decisions (number, title, status, file, line) VALUES ($1, $2, $3, $4, $5)`,
          [d.number, d.title, d.status, d.file, d.line],
        )
      }
      for (const r of refs) {
        await pglite.query(
          `INSERT INTO refs_keyed ("sourceFile", "line", "targetKind", "targetNumber") VALUES ($1, $2, $3, $4)`,
          [r.sourceFile, r.line, r.targetKind, r.targetNumber],
        )
      }
      for (const i of items) {
        await pglite.query(
          `INSERT INTO items (number, title, status, decision_ref, file, line) VALUES ($1, $2, $3, $4, $5, $6)`,
          [i.number, i.title, i.status, i.decisionRef, i.file, i.line],
        )
      }
      for (const idx of indexEntries) {
        await pglite.query(
          `INSERT INTO index_entries (number, indexed_status, file, line) VALUES ($1, $2, $3, $4)`,
          [idx.number, idx.indexedStatus, idx.file, idx.line],
        )
      }
      for (const p of pairs) {
        await pglite.query(
          `INSERT INTO pairs (number, file_status, index_status, citation_count) VALUES ($1, $2, $3, $4)`,
          [p.number, p.fileStatus, p.indexStatus, p.citationCount],
        )
      }

      // Stale pair rejected by Postgres CHECK constraint
      await expect(
        pglite.query(
          `INSERT INTO pairs (number, file_status, index_status, citation_count) VALUES (999, 'decided', 'open', 0)`,
        ),
      ).rejects.toThrow()

      // node:sqlite setup
      const sqlite = new DatabaseSync(':memory:')
      sqlite.exec(`
        CREATE TABLE decisions (
          number INTEGER PRIMARY KEY,
          title TEXT NOT NULL,
          status TEXT NOT NULL,
          file TEXT NOT NULL,
          line INTEGER NOT NULL
        );
        CREATE TABLE items (
          number INTEGER PRIMARY KEY,
          title TEXT NOT NULL,
          status TEXT NOT NULL,
          decisionRef INTEGER NOT NULL,
          file TEXT NOT NULL,
          line INTEGER NOT NULL
        );
        CREATE TABLE index_entries (
          number INTEGER PRIMARY KEY,
          indexedStatus TEXT NOT NULL,
          file TEXT NOT NULL,
          line INTEGER NOT NULL
        );
        CREATE TABLE pairs (
          number INTEGER PRIMARY KEY,
          fileStatus TEXT NOT NULL,
          indexStatus TEXT NOT NULL,
          citationCount INTEGER NOT NULL,
          ${sqPairCheck}
        );
        ${sqRefsKeyed.create};
      `)

      const insDec = sqlite.prepare(
        `INSERT INTO decisions (number, title, status, file, line) VALUES (?, ?, ?, ?, ?)`,
      )
      for (const d of decisions) {
        insDec.run(d.number, d.title, d.status, d.file, d.line)
      }
      const insRefKeyed = sqlite.prepare(
        `INSERT INTO refs_keyed (sourceFile, line, targetKind, targetNumber) VALUES (?, ?, ?, ?)`,
      )
      for (const r of refs) {
        insRefKeyed.run(r.sourceFile, r.line, r.targetKind, r.targetNumber)
      }
      const insItem = sqlite.prepare(
        `INSERT INTO items (number, title, status, decisionRef, file, line) VALUES (?, ?, ?, ?, ?, ?)`,
      )
      for (const i of items) {
        insItem.run(i.number, i.title, i.status, i.decisionRef, i.file, i.line)
      }
      const insIdx = sqlite.prepare(
        `INSERT INTO index_entries (number, indexedStatus, file, line) VALUES (?, ?, ?, ?)`,
      )
      for (const idx of indexEntries) {
        insIdx.run(idx.number, idx.indexedStatus, idx.file, idx.line)
      }
      const insPair = sqlite.prepare(
        `INSERT INTO pairs (number, fileStatus, indexStatus, citationCount) VALUES (?, ?, ?, ?)`,
      )
      for (const p of pairs) {
        insPair.run(p.number, p.fileStatus, p.indexStatus, p.citationCount)
      }
      expect(() => insPair.run(999, 'decided', 'open', 0)).toThrow()

      // Correlated subquery WHERE over DecisionItems (decisions with open items) on both dialects
      const expectedOpenItemDecisions = decisions
        .filter(d => {
          const withItems = Relation.withRows(
            d,
            DecisionItems,
            items.filter(i => i.decisionRef === d.number),
          )
          return Expr.eval(decisionHasOpenItemsExpr, withItems) === true
        })
        .map(d => d.number)
        .sort((a, b) => a - b)

      const pgRelWhere = Result.getOrThrow(
        Sql.toWhere(decisionHasOpenItemsExpr, {
          dialect: 'postgres',
          rowPrefix: Path.root(),
          table: 'decisions',
          column: snakeColumn,
          relations: [
            [DecisionItems, { table: 'items', foreignKey: 'decision_ref', key: 'number' }],
          ],
        }),
      )
      const pgOpenDec = await pglite.query<{ number: number }>(
        `SELECT number FROM decisions WHERE ${pgRelWhere.text} ORDER BY number`,
        [...pgRelWhere.params],
      )
      expect(pgOpenDec.rows.map(r => r.number)).toEqual(expectedOpenItemDecisions)

      const sqRelWhere = Result.getOrThrow(
        Sql.toWhere(decisionHasOpenItemsExpr, {
          dialect: 'sqlite',
          rowPrefix: Path.root(),
          table: 'decisions',
          relations: [
            [DecisionItems, { table: 'items', foreignKey: 'decisionRef', key: 'number' }],
          ],
        }),
      )
      const NumRows = Schema.Array(Schema.Struct({ number: Schema.Number }))
      const sqOpenDec = Schema.decodeUnknownSync(NumRows)(
        sqlite
          .prepare(`SELECT number FROM decisions WHERE ${sqRelWhere.text} ORDER BY number`)
          .all(...sqRelWhere.params),
      )
      expect(sqOpenDec.map(r => r.number)).toEqual(expectedOpenItemDecisions)

      // Correlated subquery WHERE over ItemToDecision (items whose decision resolves)
      const expectedResolvedItems = items
        .filter(i => {
          const withDec = Relation.withRows(
            i,
            ItemToDecision,
            decisions.filter(d => d.number === i.decisionRef),
          )
          return Expr.eval(itemDecisionResolvesExpr, withDec) === true
        })
        .map(i => i.number)
        .sort((a, b) => a - b)

      const pgItemWhere = Result.getOrThrow(
        Sql.toWhere(itemDecisionResolvesExpr, {
          dialect: 'postgres',
          rowPrefix: Path.root(),
          table: 'items',
          column: snakeColumn,
          relations: [
            [ItemToDecision, { table: 'decisions', foreignKey: 'number', key: 'decision_ref' }],
          ],
        }),
      )
      const pgResItems = await pglite.query<{ number: number }>(
        `SELECT number FROM items WHERE ${pgItemWhere.text} ORDER BY number`,
        [...pgItemWhere.params],
      )
      expect(pgResItems.rows.map(r => r.number)).toEqual(expectedResolvedItems)

      // Sql.toValue & Sql.toUpdate parity on pairs
      const pgVal = Result.getOrThrow(
        Sql.toValue(pairCitationCountExpr, {
          dialect: 'postgres',
          rowPrefix: Path.root(),
          column: snakeColumn,
        }),
      )
      const pgCounts = await pglite.query<{ number: number; c: number }>(
        `SELECT number, (${pgVal.text}) AS c FROM pairs ORDER BY number`,
        [...pgVal.params],
      )
      expect(pgCounts.rows.map(r => Number(r.c))).toEqual(pairs.map(p => p.citationCount))

      const pairStatusInput = { status: 'decided' } as const
      const pair264 = pairs.find(p => p.number === 264)!
      const expectedUpdatedPair = Result.getOrThrow(
        Transition.step(UpdatePairStatus, pair264, pairStatusInput),
      ).state

      const pgUpd = Result.getOrThrow(
        Sql.toUpdate('pairs', UpdatePairStatus, pairStatusInput, {
          dialect: 'postgres',
          column: snakeColumn,
          whereId: { field: s => s.number, value: 264 },
        }),
      )
      await pglite.query(pgUpd.text, [...pgUpd.params])
      const pgPairAfter = await pglite.query<{ file_status: string; index_status: string }>(
        `SELECT file_status, index_status FROM pairs WHERE number = 264`,
      )
      expect(pgPairAfter.rows[0]).toEqual({
        file_status: expectedUpdatedPair.fileStatus,
        index_status: expectedUpdatedPair.indexStatus,
      })

      const sqUpd = Result.getOrThrow(
        Sql.toUpdate('pairs', UpdatePairStatus, pairStatusInput, {
          dialect: 'sqlite',
          whereId: { field: s => s.number, value: 264 },
        }),
      )
      sqlite.prepare(sqUpd.text).run(...sqUpd.params)
      const sqPairAfter = Schema.decodeUnknownSync(
        Schema.Struct({ fileStatus: Schema.String, indexStatus: Schema.String }),
      )(sqlite.prepare(`SELECT fileStatus, indexStatus FROM pairs WHERE number = 264`).get())
      expect(sqPairAfter).toEqual({
        fileStatus: expectedUpdatedPair.fileStatus,
        indexStatus: expectedUpdatedPair.indexStatus,
      })

      // Sql.toKeyWhere on refs_keyed (both dialects)
      const sampleRef = refs[0]!
      const sampleRefKey = [
        sampleRef.sourceFile,
        sampleRef.line,
        sampleRef.targetKind,
        sampleRef.targetNumber,
      ] as const
      const pgKeyWhere = Result.getOrThrow(Sql.toKeyWhere(pgRefsKeyed, sampleRefKey))
      const pgKeyedRow = await pglite.query<{ targetNumber: number }>(
        `SELECT "targetNumber" FROM refs_keyed WHERE ${pgKeyWhere.text}`,
        [...pgKeyWhere.params],
      )
      expect(pgKeyedRow.rows[0]?.targetNumber).toBe(sampleRef.targetNumber)

      const sqKeyWhere = Result.getOrThrow(Sql.toKeyWhere(sqRefsKeyed, sampleRefKey))
      const sqKeyedRow = Schema.decodeUnknownSync(Schema.Struct({ targetNumber: Schema.Number }))(
        sqlite
          .prepare(`SELECT "targetNumber" FROM refs_keyed WHERE ${sqKeyWhere.text}`)
          .get(...sqKeyWhere.params),
      )
      expect(sqKeyedRow.targetNumber).toBe(sampleRef.targetNumber)

      sqlite.close()
      await pglite.close()
    })

    it('matches reference across Compile, Inspect & Tooling (makeIndex, context, obligations, verify)', async () => {
      // Compile.expr, Compile.transition, Compile.machine, Compile.source
      const samplePair: DecisionIndexPair = {
        number: 264,
        fileStatus: 'open',
        indexStatus: 'open',
        citationCount: 2,
      }
      const compiledMatches = Compile.expr(pairMatchesExpr)
      const compiledIsDecided = Compile.expr(pairIsDecidedExpr)
      expect(compiledMatches(samplePair)).toEqual({
        ok: true,
        value: Result.getOrThrow(Expr.evalResult(pairMatchesExpr, samplePair)),
      })
      expect(compiledIsDecided(samplePair)).toEqual({
        ok: true,
        value: Result.getOrThrow(Expr.evalResult(pairIsDecidedExpr, samplePair)),
      })

      // Compile refuses refined state Schema cleanly by name, and lowers unrefined base cleanly
      expect(() => Compile.transition(UpdatePairStatus)).toThrow(/whole check has no plain form/)
      const compiledUpdate = Compile.transition(CompiledUpdatePairStatus)
      const compiledMachine = Compile.machine(CompiledPairMachine)
      const refStep = Result.getOrThrow(
        Transition.step(CompiledUpdatePairStatus, samplePair, { status: 'decided' }),
      )
      const compRes = compiledUpdate(samplePair, { status: 'decided' })
      expect(compRes.ok).toBe(true)
      if (compRes.ok) {
        expect(compRes.state).toEqual(refStep.state)
      }
      const machRes = compiledMachine(samplePair, {
        _tag: 'BumpPairCitations',
        input: { delta: 3 },
      })
      expect(machRes.ok).toBe(true)
      if (machRes.ok) {
        expect(machRes.state.citationCount).toBe(5)
      }
      expect(Compile.source(compiledMachine)).toContain('@doeixd/metakit/lowered')

      // Inspect.fieldSpecs & Inspect.toJsonSchema
      const decisionSpecs = Inspect.fieldSpecs(DecisionRow)
      expect(decisionSpecs.length).toBeGreaterThanOrEqual(5)
      const pairJsonSchema = Inspect.toJsonSchema(DecisionIndexPair)
      expect(pairJsonSchema.title).toBe('Decision and index pair')
      expect(pairJsonSchema.required).toContain('fileStatus')
      expect(pairJsonSchema.required).toContain('indexStatus')

      // Tooling: pre-implementation shows 4 Unimplemented contracts (MK005)
      const preIndex = await Effect.runPromise(Tooling.makeIndex(PreImplementationDefinitions))
      const preObligations = await Effect.runPromise(Tooling.obligations(preIndex))
      expect(preObligations.counts.Unimplemented).toBe(4)
      const preDiags = await Effect.runPromise(preIndex.diagnostics())
      expect(preDiags.some(d => d.code === 'MK005')).toBe(true)

      // Tooling: post-implementation shows 0 Unimplemented, exact dependency edges, manifest diff & verify
      const postIndex = await Effect.runPromise(Tooling.makeIndex(PostImplementationDefinitions))
      const postObligations = await Effect.runPromise(Tooling.obligations(postIndex))
      expect(postObligations.counts.Unimplemented).toBe(0)

      const syncCtx = await Effect.runPromise(
        Tooling.context(postIndex, DocsFolderRefs.syncDecisionStatus),
      )
      expect(syncCtx.kind).toBe('transition')
      const syncEdges = [...syncCtx.dependsOn, ...syncCtx.dependedOnBy]
      expect(syncEdges.some(e => e.certainty._tag === 'Exact')).toBe(true)

      const preManifest = await Effect.runPromise(Tooling.manifest(PreImplementationDefinitions))
      const postManifest = await Effect.runPromise(Tooling.manifest(PostImplementationDefinitions))
      const diff = Tooling.semanticDiff(preManifest, postManifest)
      expect(diff.added.length).toBeGreaterThan(0)

      const verifyReport = await Effect.runPromise(
        ToolingVerify.verify(postIndex, { timeoutMs: 10_000 }),
      )
      expect(verifyReport.obligations.counts.Refuted).toBe(0)
      expect(verifyReport.obligations.counts.Unimplemented).toBe(0)
      expect(verifyReport.obligations.counts.Proven).toBeGreaterThanOrEqual(4)

      const machineVerify = await Effect.runPromise(
        ToolingVerify.verifyById(postIndex, PrimaryKey.value(DocsFolderRefs.docSyncMachine), {
          timeoutMs: 10_000,
        }),
      )
      expect(machineVerify.ok).toBe(true)
    })
  })
})
