import { Option, Result, Schema } from 'effect'
import { Eq, Expr, Opt, Num, Ord, Path, Transition } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Graph from '@doeixd/metakit/graph'
import { queryReadiness, type QueryReadiness } from '@doeixd/metakit/graph/readiness'
import * as Machine from '@doeixd/metakit/machine'
import { lowering, lowerings, piece } from '@doeixd/metakit/operation/sql'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'
import { describe, expect, it } from 'vitest'
import { define } from '../src/operation.js'
import { readsAt, writesAt } from './footprintRoots.js'

const Account = Schema.Struct({
  id: Schema.String,
  balance: Schema.Int,
  reserved: Schema.Int,
  status: Schema.Literals(['open', 'frozen']),
  featureFlag: Schema.Boolean,
  discount: Schema.NullOr(Schema.Int),
})

/** The Model the graph tests address, and the stored rows they bridge to it. */
const shown = Path.forSchema(
  Schema.Struct({
    ui: Schema.Struct({ theme: Schema.String, summary: Schema.String, flag: Schema.Boolean }),
    remote: Schema.Struct({ notes: Schema.Array(Schema.String) }),
    note: Schema.Struct({ title: Schema.String }),
    appVersion: Schema.String,
    other: Schema.String,
    dead: Schema.String,
  }),
)
const noteField = Path.forSchema(Schema.Struct({ id: Schema.String, title: Schema.String }))

const AccountMachine = Machine.make({
  state: Account,
  transitions: {
    Withdraw: Transition.make({
      state: Account,
      input: Schema.Struct({ amount: Schema.Int }),
      when: ({ state, input }) =>
        Expr.all(
          Eq.is(state.status, 'open'),
          Num.gt(input.amount, 0),
          Num.lte(input.amount, Num.sub(state.balance, state.reserved)),
        ),
      apply: ({ state, input }) => [
        Transition.set(state.balance, Num.sub(state.balance, input.amount)),
      ],
    }),
    Freeze: Transition.make({
      state: Account,
      input: Schema.Struct({}),
      when: ({ state }) => Eq.is(state.status, 'open'),
      apply: ({ state }) => [Transition.set(state.status, 'frozen')],
    }),
    AuditPing: Transition.make({
      state: Account,
      input: Schema.Struct({}),
      apply: () => [],
    }),
  },
})

/** What each part of a readiness's refusal says, where it is not ready for one. */
const details = <Env, A>(readiness: QueryReadiness<Env, A>) =>
  readiness.ready
    ? Option.none()
    : Option.map(readiness.unsupported, error => error.parts.map(part => part.detail))

describe('metakit/graph', () => {
  it('Graph.analyze computes exact affectedBy, deadBindings, and liveModelPaths without duplicates', () => {
    const $ = Path.from(Account)
    const bindings = {
      availableBalance: Num.sub($.balance, $.reserved),
      statusLabel: Expr.match($.status, { open: 'Open', frozen: 'Frozen' }),
      accountId: $.id,
      summary: Expr.when(Eq.is($.status, 'open'), {
        then: Num.sub($.balance, $.reserved),
        else: 0,
      }),
    }

    const analysis = Graph.analyze(AccountMachine, bindings)

    expect(analysis.affectedBy.Withdraw).toEqual(['availableBalance', 'summary'])
    expect(analysis.affectedBy.Freeze).toEqual(['statusLabel', 'summary'])
    expect(analysis.affectedBy.AuditPing).toEqual([])
    expect(analysis.deadBindings).toEqual(['accountId'])

    expect(Option.isSome(analysis.liveModelPaths)).toBe(true)
    if (Option.isSome(analysis.liveModelPaths)) {
      const formatted = analysis.liveModelPaths.value.map(Path.format).sort()
      // Excludes input.amount; includes all model paths read by bindings or transitions
      expect(formatted).toEqual(['balance', 'id', 'reserved', 'status'])
    }
  })

  it('Graph.analyze treats Path.isPrefix overlap symmetrically (parent <-> child) and handles unbounded Opaque conservatively', () => {
    const Nested = Schema.Struct({
      account: Schema.Struct({
        balance: Schema.Int,
        currency: Schema.String,
      }),
      note: Schema.String,
    })

    const NestedMachine = Machine.make({
      state: Nested,
      transitions: {
        ReplaceAccount: Transition.make({
          state: Nested,
          input: Schema.Struct({
            next: Schema.Struct({ balance: Schema.Int, currency: Schema.String }),
          }),
          apply: ({ state, input }) => [Transition.set(state.account, input.next)],
        }),
        BumpBalance: Transition.make({
          state: Nested,
          input: Schema.Struct({ delta: Schema.Int }),
          apply: ({ state, input }) => [
            Transition.set(state.account.balance, Num.add(state.account.balance, input.delta)),
          ],
        }),
        NoOp: Transition.make({
          state: Nested,
          input: Schema.Struct({}),
          apply: () => [],
        }),
      },
    })

    const $ = Path.from(Nested)
    const bindings = {
      childRead: $.account.balance,
      parentRead: $.account,
      unboundedOpaque: Expr.opaque<typeof Nested.Type, number>(
        { name: 'external' },
        m => m.account.balance,
      ),
      staticNote: $.note,
    }

    const analysis = Graph.analyze(NestedMachine, bindings)

    // Writing parent `account` invalidates child `account.balance` AND parent `account` AND unbounded opaque
    expect(analysis.affectedBy.ReplaceAccount).toEqual([
      'childRead',
      'parentRead',
      'unboundedOpaque',
    ])
    // Writing child `account.balance` invalidates BOTH `childRead` AND `parentRead` AND `unboundedOpaque`
    expect(analysis.affectedBy.BumpBalance).toEqual(['childRead', 'parentRead', 'unboundedOpaque'])
    // No-write transition invalidates nothing (not even unbounded opaque)
    expect(analysis.affectedBy.NoOp).toEqual([])
    expect(analysis.deadBindings).toEqual(['staticNote'])
    expect(Option.isNone(analysis.liveModelPaths)).toBe(true)
  })

  it('Graph.pruneStatic folds static branches and shrinks SSR resumePaths while separating null from Unknown', () => {
    const $ = Path.from(Account)
    const bindings = {
      promoAmount: Expr.when($.featureFlag, {
        then: Num.sub($.balance, $.reserved),
        else: 0,
      }),
      hasDiscount: Opt.isSome($.discount),
      rawDiscount: $.discount,
      liveStatus: $.status,
    }

    // featureFlag = false folds promoAmount -> 0 (dropping balance & reserved from resumePaths)
    // discount = null is a KNOWN null -> folds to staticValues (not liveBindings!)
    // status is omitted -> Unknown -> stays in liveBindings
    const pruned = Graph.pruneStatic(bindings, {
      featureFlag: false,
      discount: null,
    })

    expect(pruned.staticValues).toEqual({
      promoAmount: 0,
      hasDiscount: false,
      rawDiscount: null,
    })
    expect(Object.hasOwn(pruned.staticValues, 'rawDiscount')).toBe(true)
    expect(Object.keys(pruned.liveBindings)).toEqual(['liveStatus'])
    expect(Option.isSome(pruned.resumePaths)).toBe(true)
    if (Option.isSome(pruned.resumePaths)) {
      expect(pruned.resumePaths.value).toEqual([['status']])
    }
  })

  it('queryReadiness gates cascading queries and short-circuits satisfied branches', () => {
    // Ids holding no NUL, so a branch comparing them is never refused and `all` may decide.
    const CityRow = Schema.Struct({
      id: Text.schema,
      countryId: Text.schema,
      regionId: Text.schema,
    })
    const QueryParams = Schema.Struct({
      all: Schema.Boolean,
      countryId: Text.schema,
      regionId: Text.schema,
    })

    const cascading = Expr.in({ row: CityRow, params: QueryParams }, ({ row, params }) =>
      Expr.all(Eq.is(row.countryId, params.countryId), Eq.is(row.regionId, params.regionId)),
    )

    const r0 = queryReadiness(cascading, {})
    expect(r0.ready).toBe(false)
    if (!r0.ready && Option.isSome(r0.missing)) {
      expect(r0.missing.value.map(Path.format)).toEqual(['params.countryId', 'params.regionId'])
    }

    const r1 = queryReadiness(cascading, { params: { countryId: 'US' } })
    expect(r1.ready).toBe(false)
    if (!r1.ready && Option.isSome(r1.missing)) {
      expect(r1.missing.value.map(Path.format)).toEqual(['params.regionId'])
    }

    const r2 = queryReadiness(cascading, {
      params: { countryId: 'US', regionId: 'CA' },
    })
    expect(r2.ready).toBe(true)
    // Residual is ready to lower straight to SQL WHERE
    const sqlWhere = Sql.toWhere(r2.residual, {
      dialect: 'postgres',
    })
    expect(Result.isSuccess(sqlWhere)).toBe(true)
    if (Result.isSuccess(sqlWhere)) {
      expect(sqlWhere.success.text).toContain('countryId')
      // Postgres text equality is written plain (for the index) and pinned to code points
      // (`COLLATE "C"`), so each value is bound twice (docs/targets.md, "Text compares by code point").
      expect(sqlWhere.success.text).toContain('COLLATE "C"')
      expect(sqlWhere.success.params).toEqual(['US', 'US', 'CA', 'CA'])
    }

    // Short-circuited branch: params.all === true satisfies the query even without countryId
    const shortCircuit = Expr.in({ row: CityRow, params: QueryParams }, ({ row, params }) =>
      Expr.any(Eq.is(params.all, true), Eq.is(row.countryId, params.countryId)),
    )
    const rShort = queryReadiness(shortCircuit, { params: { all: true } })
    expect(rShort.ready).toBe(true)

    // Unbounded Opaque is never ready
    const opaqueQuery = Expr.opaque<{ readonly row: typeof CityRow.Type }, boolean>(
      { name: 'dyn' },
      () => true,
    )
    const rOpaque = queryReadiness(opaqueQuery, {})
    expect(rOpaque.ready).toBe(false)
    if (!rOpaque.ready) {
      expect(Option.isNone(rOpaque.missing)).toBe(true)
    }
  })

  describe('queryReadiness and what SQL can lower', () => {
    const Row = Schema.Struct({ id: Schema.String, rank: Schema.Int })
    const Params = Schema.Struct({ floor: Schema.Finite })

    it('is not ready for an opaque term over the row, which has nothing missing and no SQL', () => {
      const custom = Expr.in({ row: Row }, ({ row }) =>
        Expr.opaque({ name: 'custom', reads: [row.id] }, () => true),
      )
      const readiness = queryReadiness(custom, {})
      expect(readiness).toMatchObject({ ready: false, missing: Option.some([]) })
      expect(details(readiness)).toEqual(Option.some(['cannot lower opaque term "custom" to SQL']))
      expect(Result.isFailure(Sql.toWhere(custom))).toBe(true)
    })

    it('is not ready where a bound parameter makes the predicate one SQL refuses', () => {
      const above = Expr.in({ row: Row, params: Params }, ({ row, params }) =>
        Ord.gt(row.rank, params.floor),
      )
      const whole = queryReadiness(above, { params: { floor: 2 } })
      expect(whole.ready).toBe(true)
      const fraction = queryReadiness(above, { params: { floor: 2.5 } })
      expect(details(fraction)).toEqual(
        Option.some([
          'a fraction beside an integer column: declare the column a non-integer number, or scale the constant to an integer',
        ]),
      )
      expect(Result.isFailure(Sql.toWhere(above, { env: { params: { floor: 2.5 } } }))).toBe(true)
    })

    it('reads every path as a column under an empty row prefix, as the SQL lowering does', () => {
      const bare = Ord.gt(Path.from(Row).rank, 1)
      expect(queryReadiness(bare, {}, { rowPrefix: Path.root() }).ready).toBe(true)
      expect(Result.getOrThrow(Sql.toWhere(bare, { rowPrefix: Path.root() })).text).toBe(
        '("rank" > $1::bigint)',
      )
    })

    it('checks foreign operations against the selected renderer after binding parameters', () => {
      const ahead = define({
        id: 'test.ahead',
        version: 1,
        args: [Schema.Int, Schema.Int],
        returns: Schema.Boolean,
        nulls: 'strict',
      })
      const filter = Expr.in({ row: Row, params: Params }, ({ row, params }) =>
        ahead(row.rank, params.floor),
      )
      const bound = { params: { floor: 1 } }
      expect(queryReadiness(filter, bound).ready).toBe(true)
      const missing = queryReadiness(filter, {}, { prepare: Sql.toWhere })
      expect(missing).toMatchObject({
        ready: false,
        missing: Option.some([['params', 'floor']]),
        unsupported: Option.none(),
      })
      const unsupported = queryReadiness(filter, bound, { prepare: Sql.toWhere })
      expect(unsupported).toMatchObject({ ready: false, missing: Option.some([]) })
      expect(details(unsupported)).toEqual(Option.some([expect.stringContaining('test.ahead@1')]))
      expect(
        queryReadiness(filter, bound, {
          prepare: residual =>
            Sql.toWhere(residual, {
              dialect: 'sqlite',
              foreign: lowerings(
                lowering(ahead, { sqlite: (rank, floor) => piece`${rank} > ${floor}` }),
              ),
            }),
        }).ready,
      ).toBe(true)
    })

    it('checks the selected renderer has a mapping for related rows', () => {
      const children = Relation.make('Child.parentId', Row)
      const filter = Expr.in({ row: Row }, ({ row }) =>
        Relation.any(row, children, child => Num.gt(child.rank, 0)),
      )
      const noMapping = queryReadiness(
        filter,
        {},
        {
          prepare: residual => Sql.toWhere(residual, { table: 'parents' }),
        },
      )
      expect(noMapping).toMatchObject({ ready: false, missing: Option.some([]) })
      expect(details(noMapping)).toEqual(Option.some([expect.stringContaining('Child.parentId')]))
      expect(
        queryReadiness(
          filter,
          {},
          {
            prepare: residual =>
              Sql.toWhere(residual, {
                table: 'parents',
                relations: [[children, { table: 'children', foreignKey: 'parent_id' }]],
              }),
          },
        ).ready,
      ).toBe(true)
    })

    it('names what is missing, and nothing unsupported, while a parameter is unbound', () => {
      const above = Expr.in({ row: Row, params: Params }, ({ row, params }) =>
        Ord.gt(row.rank, params.floor),
      )
      const readiness = queryReadiness(above, {})
      expect(readiness).toEqual({
        ready: false,
        missing: Option.some([['params', 'floor']]),
        unsupported: Option.none(),
        residual: readiness.residual,
      })
    })
  })

  describe('Graph.build unified DependencyGraph (trie index, row->model bridges, explain, unknowns)', () => {
    it('addresses a Model path and a row field by the segments of the path it is given', () => {
      expect(Graph.modelPath(shown.ui.theme)).toEqual({ kind: 'model', segments: ['ui', 'theme'] })
      expect(Graph.rowPath('Note', noteField.title)).toEqual({
        kind: 'row',
        entity: 'Note',
        segments: ['title'],
      })
      expect(
        Graph.addressesOverlap(
          Graph.rowPath('Note', noteField.title),
          Graph.rowPath('Note', noteField.id),
        ),
      ).toBe(false)
    })

    it('indexes model and row addresses, follows row->model bridges, and explains overlaps', () => {
      const g = Graph.build({
        writers: [
          {
            id: 'EditNote',
            kind: 'write',
            writes: [Graph.knownEdge(Graph.rowPath('Note', noteField.title), 'derived')],
            reads: [Graph.knownEdge(Graph.rowPath('Note', noteField.id), 'derived')],
          },
          {
            id: 'ToggleTheme',
            kind: 'transition',
            writes: [Graph.knownEdge(Graph.modelPath(shown.ui.theme), 'derived')],
          },
          {
            id: 'OpaqueReducer',
            kind: 'reducer',
            writes: [Graph.unknownEdge()],
          },
        ],
        readers: [
          {
            id: 'NoteListSurface',
            kind: 'projection',
            reads: [Graph.knownEdge(Graph.modelPath(shown.remote.notes), 'declared')],
          },
          {
            id: 'ThemeBadge',
            kind: 'binding',
            reads: [Graph.knownEdge(Graph.modelPath(shown.ui), 'derived')],
          },
          {
            id: 'OpaqueSurface',
            kind: 'projection',
            reads: [Graph.unknownEdge()],
          },
          {
            id: 'StaticFooter',
            kind: 'binding',
            reads: [Graph.knownEdge(Graph.modelPath(shown.appVersion), 'derived')],
          },
        ],
        links: [
          {
            row: Graph.rowPath('Note', noteField),
            model: Graph.modelPath(shown.remote.notes),
            knowledge: 'derived',
          },
        ],
      })

      // EditNote writes row:Note.title -> bridged to model:remote.notes -> affects NoteListSurface + OpaqueSurface
      expect(g.affectedBy('EditNote')).toEqual(['NoteListSurface', 'OpaqueSurface'])
      // ToggleTheme writes model:ui.theme -> overlaps parent model:ui -> affects ThemeBadge + OpaqueSurface
      expect(g.affectedBy('ToggleTheme')).toEqual(['ThemeBadge', 'OpaqueSurface'])
      // OpaqueReducer has an unknown write -> conservatively affects EVERY reader
      expect(g.affectedBy('OpaqueReducer')).toEqual([
        'NoteListSurface',
        'ThemeBadge',
        'OpaqueSurface',
        'StaticFooter',
      ])

      // readersOf / writersOf via trie index
      expect(g.readersOf(Graph.rowPath('Note', noteField.title))).toEqual([
        'NoteListSurface',
        'OpaqueSurface',
      ])
      expect(g.writersOf(Graph.modelPath(shown.ui))).toEqual(['ToggleTheme', 'OpaqueReducer'])

      // explain reports exact bridged & direct reasons
      const bridgedReasons = g.explain('EditNote', 'NoteListSurface')
      expect(bridgedReasons.length).toBe(1)
      expect(bridgedReasons[0]!.kind).toBe('bridged')

      const directReasons = g.explain('ToggleTheme', 'ThemeBadge')
      expect(directReasons.length).toBe(1)
      expect(directReasons[0]!.kind).toBe('direct')

      expect(g.explain('ToggleTheme', 'NoteListSurface')).toEqual([])

      // unknowns reports every writer/reader with an unknown edge
      expect(g.unknowns()).toEqual({
        writers: ['OpaqueReducer'],
        readers: ['OpaqueSurface'],
      })

      // overlaps detects writer-writer interaction
      expect(g.overlaps('EditNote', 'ToggleTheme')).toEqual([])
      expect(g.overlaps('EditNote', 'OpaqueReducer').length).toBeGreaterThan(0)
      // writersOf traverses RowToModelLink backwards (model -> row)
      expect(g.writersOf(Graph.modelPath(shown.remote.notes))).toEqual([
        'EditNote',
        'OpaqueReducer',
      ])
    })

    it('handles bridged overlaps, empty targets, and unknown writer.reads accurately', () => {
      const g = Graph.build({
        writers: [
          {
            id: 'EditNote',
            kind: 'write',
            writes: [Graph.knownEdge(Graph.rowPath('Note', noteField.title), 'derived')],
          },
          {
            id: 'ReadNotes',
            kind: 'transition',
            writes: [Graph.knownEdge(Graph.modelPath(shown.ui.summary), 'derived')],
            reads: [Graph.knownEdge(Graph.modelPath(shown.remote.notes), 'derived')],
          },
          {
            id: 'UnknownWrite',
            kind: 'reducer',
            writes: [Graph.unknownEdge()],
          },
          {
            id: 'NoOp',
            kind: 'transition',
            writes: [],
            reads: [],
          },
          {
            id: 'UnknownReadWriter',
            kind: 'transition',
            writes: [Graph.knownEdge(Graph.modelPath(shown.ui.flag), 'derived')],
            reads: [Graph.unknownEdge()],
          },
        ],
        readers: [
          {
            id: 'Unrelated',
            kind: 'projection',
            reads: [Graph.knownEdge(Graph.modelPath(shown.other), 'derived')],
          },
        ],
        links: [
          {
            row: Graph.rowPath('Note', noteField),
            model: Graph.modelPath(shown.remote.notes),
            knowledge: 'derived',
          },
        ],
      })

      // Bridged write -> read overlap between EditNote and ReadNotes
      expect(g.overlaps('EditNote', 'ReadNotes').some(r => r.kind === 'bridged')).toBe(true)
      // UnknownWrite vs NoOp (empty targets) must NOT false-positive
      expect(g.overlaps('UnknownWrite', 'NoOp')).toEqual([])
      // UnknownReadWriter appears in unknowns().writers, yet its known writes stay precise
      expect(g.unknowns().writers).toEqual(['UnknownWrite', 'UnknownReadWriter'])
      expect(g.affectedBy('UnknownReadWriter')).toEqual([])
    })

    it('orders and deduplicates sparse direct and bridged hits by declaration', () => {
      const row = Graph.rowPath('Note', noteField.title)
      const model = Graph.modelPath(shown.note.title)
      const rowEdge = Graph.knownEdge(row)
      const modelEdge = Graph.knownEdge(model)
      const unrelated = Array.from({ length: 32 }, (_, i) => ({
        id: `other${i}`,
        kind: 'binding' as const,
        reads: [Graph.knownEdge(Graph.modelPath(Path.make(['other', String(i)])))],
      }))
      const graph = Graph.build({
        writers: [
          { id: 'row', kind: 'write', writes: [rowEdge, modelEdge] },
          { id: 'model', kind: 'transition', writes: [modelEdge] },
          ...unrelated.map(({ id, reads }) => ({ id, kind: 'transition' as const, writes: reads })),
        ],
        readers: [
          { id: 'model', kind: 'binding', reads: [modelEdge] },
          { id: 'both', kind: 'binding', reads: [rowEdge, modelEdge] },
          ...unrelated,
          { id: 'dead', kind: 'binding', reads: [Graph.knownEdge(Graph.modelPath(shown.dead))] },
        ],
        links: [{ row, model }],
      })

      expect(graph.readersOf(row)).toEqual(['model', 'both'])
      expect(graph.affectedBy('row')).toEqual(['model', 'both'])
      expect(graph.writersOf(model)).toEqual(['row', 'model'])
      expect(graph.deadReaders()).toEqual(['dead'])
    })

    it('builds and queries a 500-node graph', () => {
      const writers: Array<Graph.WriterNode> = []
      const readers: Array<Graph.ReaderNode> = []
      for (let i = 0; i < 250; i++) {
        writers.push({
          id: `W${i}`,
          kind: 'transition',
          writes: [Graph.knownEdge(Graph.modelPath(Path.make(['slice', `f${i}`])), 'derived')],
        })
        readers.push({
          id: `R${i}`,
          kind: 'projection',
          reads: [Graph.knownEdge(Graph.modelPath(Path.make(['slice', `f${i}`])), 'declared')],
        })
      }
      const start = performance.now()
      const g = Graph.build({ writers, readers })
      const elapsed = performance.now() - start
      expect(g.affectedBy('W42')).toEqual(['R42'])
      expect(elapsed).toBeLessThan(25)
    })
  })

  describe('metakit/graph/match (browser-safe path matching)', () => {
    it('matches pathsOverlap symmetrically (parent <-> child) and minimizes prefixes', () => {
      expect(Graph.pathsOverlap(['account'], ['account', 'balance'])).toBe(true)
      expect(Graph.pathsOverlap(['account', 'balance'], ['account'])).toBe(true)
      expect(Graph.pathsOverlap(['account', 'balance'], ['account', 'owner'])).toBe(false)

      expect(
        Graph.minimizePaths([['account', 'balance'], ['account'], ['title'], ['title']]),
      ).toEqual([['account'], ['title']])
    })

    it('computes writesOverlapReads and affectedTags accurately', () => {
      const root = Graph.Root.State
      const reading = (...paths: ReadonlyArray<ReadonlyArray<string>>) =>
        readsAt(root, Option.some(paths))
      expect(
        Graph.writesOverlapReads(writesAt(root, ['account', 'balance']), reading(['account'])),
      ).toBe(true)
      expect(
        Graph.writesOverlapReads(writesAt(root, ['account']), reading(['account', 'balance'])),
      ).toBe(true)
      expect(Graph.writesOverlapReads(writesAt(root, ['count']), reading(['title']))).toBe(false)
      expect(
        Graph.writesOverlapReads(writesAt(root, ['count']), readsAt(root, Option.none())),
      ).toBe(true)
      expect(Graph.writesOverlapReads(writesAt(root), readsAt(root, Option.none()))).toBe(false)

      const footprints = {
        Deposited: { writes: [['account', 'balance']] },
        Moved: { writes: [['account']] },
        Pinged: { writes: [] },
      }
      expect(Graph.affectedTags(footprints, Option.some([['account']]))).toEqual([
        'Deposited',
        'Moved',
      ])
      expect(Graph.affectedTags(footprints, Option.some([['account', 'owner']]))).toEqual(['Moved'])
      expect(Graph.affectedTags(footprints, Option.none())).toEqual(['Deposited', 'Moved'])
    })
  })
})
