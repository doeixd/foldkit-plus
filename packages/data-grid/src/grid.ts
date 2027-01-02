import { Equal, Match, Option, Result, Schema } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'
import type * as Update from 'foldkit/update'
import { Bundle } from 'foldkit-bundle'
import { ColumnState } from './columnState.js'
import { Fill } from './fill.js'
import {
  CellEditor,
  Columns,
  type ColumnSpec,
  type EditValue,
  type EditableId,
  editorOf,
  filterKindOf,
} from './columns.js'
import {
  ColumnFilter,
  type FilterableId,
  type FilterChange,
  type FilterOf,
  type Filters,
  type FilterValue,
  FilterForm,
  emptyForm,
  filterSchemaOf,
  formOf,
  isEcho,
  readForm,
  testOf,
} from './filter.js'
import { GridFocus } from './focus.js'
import * as DataGridMembers from './gridMembers.js'
import { GridProjection } from './projection.js'
import { type RowModel, addressableRows } from './rows.js'
import { GridSelection, RowSelection } from './selection.js'
import { GridViewport } from './viewport.js'
import { type GridWindow, type Viewport, VirtualGrid } from './virtual.js'

const Offsets = Schema.Struct({ top: Schema.Number, left: Schema.Number })

/** How a choice's draft moves through its options (`EditStepped`). */
const choiceSteps = ['next', 'previous', 'first', 'last', 'pageNext', 'pagePrevious'] as const
type ChoiceStep = (typeof choiceSteps)[number]

/**
 * One grid's interaction state: focus, the viewport and the column state, as
 * one Bundle. Its update is the parts' own, joined: a key that moves focus
 * off screen carries the scroll that reveals the cell, and the grid issues it.
 *
 * `id` names the grid in the DOM: the scroll container's id, and the prefix
 * of every cell's id (`GridFocus.cellId`). Selection is opt-in:
 * `rowSelection` lets rows be selected one at a time or several, and
 * `cellSelection` lets a rectangle of cells be selected; without them their
 * Messages change nothing.
 */
export const make = <Row, Specs extends Record<string, ColumnSpec<Row, unknown>>>(options: {
  readonly id: string
  readonly columns: Columns<Row, Specs>
  readonly rowSelection?: 'single' | 'multiple'
  readonly cellSelection?: boolean
}) => {
  const focus = GridFocus.make(options.columns)
  const columnState = ColumnState.make(options.columns)
  const Column = focus.Address.fields.column
  type FilterId = FilterableId<Specs>
  // Each filtering column's kind and the schema of its filter, worked out once.
  const filterKinds = new Map<string, CellEditor>()
  const filterSchemas = new Map<string, Schema.Codec<ColumnFilter, unknown>>()
  for (const id of options.columns.ids) {
    const filter = options.columns.byId[id].filter
    if (filter === undefined) continue
    const kind = filter === true ? filterKindOf(options.columns.byId[id].edit?.schema) : filter
    filterKinds.set(id, kind)
    filterSchemas.set(id, filterSchemaOf(kind))
  }
  // The keys are the ids whose spec has `filter`: `FilterableId` says the same.
  const filterIds = [...filterKinds.keys()] as unknown as ReadonlyArray<FilterId>
  /** One filtering column's filter, or none, as the application stores it. */
  const filterFields = Object.fromEntries(
    filterIds.map(id => [id, Schema.OptionFromNullOr(filterSchemas.get(id)!)]),
  )
  // A struct drops a key it does not name, whatever the decode is given, so
  // the keys are checked first: a URL or a saved view naming another column is refused.
  const filterKeys = new Set<string>(filterIds)
  const OnlyFilterKeys = Schema.Record(Schema.String, Schema.Unknown).check(
    Schema.makeFilter(stored => Object.keys(stored).every(key => filterKeys.has(key)), {
      expected: 'only the filtering columns',
    }),
  )
  /**
   * Every filtering column's filter as stored: each its own variant, never
   * empty, and no other key.
   */
  // Each field is that column's own schema, so the struct holds `Filters<Specs>`.
  const Filters = OnlyFilterKeys.pipe(
    Schema.decodeTo(Schema.Struct(filterFields)),
  ) as unknown as Schema.Codec<Filters<Specs>, unknown>
  // One case per filtering column, so a change's filter is that column's variant.
  const changes = filterIds.map(id =>
    Schema.Struct({
      column: Schema.Literal(id),
      filter: Schema.OptionFromNullOr(filterSchemas.get(id)!),
    }),
  )
  const FilterChangeSchema = (changes.length === 0
    ? Schema.Never
    : Schema.Union(changes)) as unknown as Schema.Codec<FilterChange<Specs>, unknown>
  /**
   * What a stale frame drew: the application's filter, and the form's
   * generation when that frame was drawn.
   */
  const Stale = Schema.OptionFromNullOr(
    Schema.Struct({ drawn: Schema.OptionFromNullOr(ColumnFilter), generation: Schema.Number }),
  )
  const CellText = Schema.Struct({ row: Schema.String, column: Column, text: Schema.String })
  const PastedCell = Schema.Struct({ ...CellText.fields, from: Schema.String })
  const Range = Schema.Struct({ anchor: focus.Address, focus: focus.Address })
  /** A fill: the range carried on, and the cell it is carried to. */
  const FillRequest = Schema.Struct({ source: Range, to: focus.Address })
  const Model = Schema.Struct({
    focus: focus.Model,
    viewport: GridViewport.Model,
    columns: columnState.Model,
    /** A column being resized by the pointer, and its width when the drag began. */
    resizing: Schema.OptionFromNullOr(Schema.Struct({ column: Column, from: Schema.Number })),
    /**
     * A column header being dragged by the pointer, and how far toward its
     * region's end. Where it lands is worked out when it is let go.
     */
    dragging: Schema.OptionFromNullOr(Schema.Struct({ column: Column, delta: Schema.Number })),
    /** The column whose menu is open, and the item the keyboard is on (`menuItems`). */
    menu: Schema.OptionFromNullOr(Schema.Struct({ column: Column, active: Schema.Number })),
    /**
     * A fill being dragged from the range's handle: the range, and the cell
     * the pointer is over. What it writes is worked out when it is let go.
     */
    filling: Schema.OptionFromNullOr(FillRequest),
    selection: Schema.Struct({
      rows: RowSelection,
      /** Where the last plain row selection happened; a Shift range extends from it. */
      anchor: Schema.OptionFromNullOr(Schema.String),
      /** A rectangle of cells, by its corners; a single focused cell is none. */
      cells: Schema.OptionFromNullOr(Range),
    }),
    /**
     * The cell being edited, the text it began from, its draft, and the error
     * that refused it, if one did.
     */
    editing: Schema.OptionFromNullOr(
      Schema.Struct({
        address: focus.Address,
        from: Schema.String,
        draft: Schema.String,
        error: Schema.OptionFromNullOr(Schema.String),
      }),
    ),
    /**
     * The column whose filter form is open, the form as typed, and the filter
     * last reported (or the application's, when the form opened): a change is
     * reported when the form reads as a valid filter other than this one.
     */
    filtering: Schema.OptionFromNullOr(
      Schema.Struct({
        column: Column,
        form: FilterForm,
        reported: Schema.OptionFromNullOr(ColumnFilter),
        /**
         * Every filter the form opened with or reported since it was last
         * seeded: the application's filter is the form's own echo while it is
         * one of these (see `isEcho`), whenever and however cleaned it lands.
         */
        sent: Schema.Array(Schema.OptionFromNullOr(ColumnFilter)),
        /**
         * Counts the form's reports and reseeds: a stale frame's change reseeds
         * only while it is the one the frame was drawn at, so a second change
         * from that frame adds to the first.
         */
        generation: Schema.Number,
      }),
    ),
  })
  const Region = Schema.Literals(['start', 'center', 'end'])
  type Model = typeof Model.Type
  /**
   * What a column's menu offers: pinning it to another region, hiding it,
   * and showing each hidden column. Each is a column Message the grid
   * already has; the menu only gathers them.
   */
  const MenuItem = defineTaggedUnion({
    Pin: { region: Region },
    Hide: {},
    Show: { column: Column },
  })
  type MenuItem = typeof MenuItem.Type
  /**
   * What toggled a checkbox: a press on its box, or a key on the cell the
   * frame was drawn focusing, with the focus that frame was drawn from.
   */
  const Toggle = defineTaggedUnion({
    Press: {},
    Key: { drawn: Schema.OptionFromNullOr(focus.Address) },
  })
  const sameFocus = Option.makeEquivalence((a: Address, b: Address) => sameCell(a, b))
  const Message = defineMessageUnion({
    /** The pointer or the browser focused a cell. */
    Focused: { address: focus.Address },
    /**
     * A key moved focus. `reveal` is the scroll that brings the cell into
     * view, worked out by the view from the viewport it drew, or none when
     * the cell is shown.
     */
    Moved: { address: focus.Address, reveal: Schema.OptionFromNullOr(Offsets) },
    /** A key moved focus up to a column's header, revealing it when scrolled away. */
    HeaderFocused: { column: Column, reveal: Schema.OptionFromNullOr(Offsets) },
    /** The scroll container moved or changed size: `GridViewport.Measure` reports it. */
    Measured: { ...Offsets.fields, width: Schema.Number, height: Schema.Number },
    /** The reveal a `Moved` asked for has scrolled the container. */
    Revealed: Offsets.fields,
    /** A column was resized; the width is clamped to its limits. */
    ColumnResized: { column: Column, width: Schema.Number },
    ColumnHidden: { column: Column },
    ColumnShown: { column: Column },
    /** A column moved to `index` in `region`: a reorder, a pin or an unpin. */
    ColumnMoved: { column: Column, region: Region, index: Schema.Number },
    /**
     * The pointer went down on the resize handle of the column header whose
     * DOM id is `header` (`GridFocus.headerId`). The id comes from the page,
     * so one that is not a resizable column of this grid starts nothing.
     */
    ResizeStarted: { header: Schema.String },
    /**
     * The pointer moved `delta` pixels toward the column's end edge since the
     * resize began: positive widens it, in either direction of text.
     */
    ResizeMoved: { delta: Schema.Number },
    /** The pointer let go, or the drag was cancelled and the width goes back. */
    ResizeEnded: { completed: Schema.Boolean },
    /**
     * The pointer began dragging the column header whose DOM id is `header`
     * (`GridFocus.headerId`). The id comes from the page, so one that is not
     * a shown column of this grid changes nothing.
     */
    ColumnDragStarted: { header: Schema.String },
    /** The pointer is `delta` pixels toward the region's end from where the drag began. */
    ColumnDragged: { delta: Schema.Number },
    /**
     * The pointer let go and the column moves where it was dropped
     * (`ColumnState.dropAt`), or the drag was cancelled and nothing moves.
     */
    ColumnDragEnded: { completed: Schema.Boolean },
    /**
     * A column's menu opened, from its button or a key on its header; focus
     * goes to the header, so closing the menu returns there.
     */
    MenuOpened: { column: Column },
    /** The keyboard moved to item `active` of the open menu. */
    MenuMoved: { active: Schema.Number },
    /**
     * Item `index` of the open menu was chosen. It is read from the menu as
     * it stands now, and the menu closes.
     */
    MenuChosen: { index: Schema.Number },
    MenuClosed: {},
    /** A row was chosen: in single mode it is the selection, in multiple it toggles. */
    RowSelected: { row: Schema.String },
    /** A Shift range of rows, worked out by the view from the projection it drew. */
    RowsExtended: { rows: Schema.Array(Schema.String), to: Schema.String },
    AllRowsSelected: {},
    RowsCleared: {},
    /**
     * A rectangle of cells, from Shift with a key. `reveal` scrolls its far
     * corner into view, as `Moved`'s does for a focused cell.
     */
    CellsSelected: {
      anchor: focus.Address,
      focus: focus.Address,
      reveal: Schema.OptionFromNullOr(Offsets),
    },
    /**
     * The pointer pressed the cell whose DOM id is `cell` (`GridFocus.cellId`).
     * With Shift it spans a range from the focused cell, with Ctrl or Meta it
     * toggles the cell's row, and plainly it focuses the cell. The id comes
     * from the page, so one that is not this grid's cell changes nothing.
     */
    CellPressed: { cell: Schema.String, shiftKey: Schema.Boolean, toggleKey: Schema.Boolean },
    CellsCleared: {},
    /**
     * One of the view's Mounts started: a pointer listener (the header row's
     * or the body's), or what holds focus in an open editor, choice list or
     * column menu. Nothing changes: it is their answer on start, so a Scene
     * test resolves them with a Message the runtime sends too.
     */
    MountStarted: {},
    /**
     * The checkbox in the cell whose DOM id is `cell`, drawn `checked`, was
     * pressed (`Toggle.Press`), or Space or Enter was pressed on the cell a
     * frame drew as the tab stop (`Toggle.Key`, with the focus that frame was
     * drawn from): the column's text for the other value is committed at once
     * and reported as `Out.Edited`, with no draft. The id comes from the page,
     * so a cell that is not a checkbox of this grid, or a toggle while an edit
     * is open, changes nothing; nor does a key whose frame was drawn before
     * focus moved, which would toggle the cell focus left.
     */
    EditToggled: { cell: Schema.String, checked: Schema.Boolean, by: Toggle },
    /**
     * An edit began on an editable cell, with the text it starts from. A
     * checkbox's cell opens none: it is toggled (`EditToggled`).
     */
    EditStarted: { address: focus.Address, draft: Schema.String },
    /**
     * A key typed on the grid itself, over an editable cell: it starts an
     * edit with the text, or, when that cell's edit is already open (the
     * keys came faster than the editor took focus), adds to its draft.
     * On a choice it picks the next option starting with the key instead,
     * after the draft's, as a select finds one. `from` is the text the cell
     * showed, which a new edit began from.
     */
    EditTyped: { address: focus.Address, text: Schema.String, from: Schema.String },
    EditChanged: { draft: Schema.String },
    /**
     * A choice's draft moved through its column's options: the next or
     * previous, the first or last, or a page of ten either way, stopping at
     * the ends. The view sends the step; `update` works out the option from
     * the draft as it is. On a column that is no choice it changes nothing.
     */
    EditStepped: {
      by: Schema.Literals(choiceSteps),
    },
    /** A pointer chose one of a choice's options: it is the draft, committed in place. */
    EditChosen: { draft: Schema.String },
    /**
     * The draft is to be kept. When the column accepts it the edit ends, focus
     * goes to `next` (the cell below, or beside, worked out by the view), and
     * the grid reports `Out.Edited`, unless the draft is the text the edit
     * began from or decodes to the same value; when it refuses it, the edit
     * stays with the error.
     */
    EditCommitted: {
      next: Schema.OptionFromNullOr(focus.Address),
      reveal: Schema.OptionFromNullOr(Offsets),
    },
    EditCancelled: {},
    /**
     * Text pasted, or a cut's cleared cells, laid onto editable cells by the
     * view (`Clipboard.pasteAt`). A cell its text leaves unchanged (as an
     * edit judges it, against `from`) is dropped; the rest are checked against
     * their columns and reported as one `Pasted`, or nothing when none is left.
     */
    Pasted: { cells: Schema.Array(PastedCell) },
    /** The view's copy wrote the text of a box of `rows` by `columns` cells to the clipboard. */
    Copied: { rows: Schema.Number, columns: Schema.Number },
    /**
     * Ctrl or Meta with Z on the grid, or with Shift (or Ctrl+Y) for redo.
     * An open edit keeps them, since the editor's own undo is the field's.
     */
    UndoRequested: {},
    RedoRequested: {},
    /** Ctrl+D or Ctrl+R over a range, worked out by the view: carry `source` on to `to`. */
    FillRequested: FillRequest.fields,
    /** The range's fill handle was pressed and moved: a fill begins from the range. */
    FillStarted: {},
    /** The pointer, filling, is over the cell whose DOM id is `cell`. */
    FillDragged: { cell: Schema.String },
    /** The fill handle was let go, or the drag cancelled (`completed` false). */
    FillEnded: { completed: Schema.Boolean },
    /**
     * A column's filter form opened, from its button or Alt+ArrowDown on its
     * header, seeded with the application's filter as the view `drawn` it.
     * Focus goes to the header, so closing returns there. A column that does
     * not filter or is hidden, or a `drawn` its column refuses, opens nothing.
     */
    FilterOpened: { column: Column, drawn: Schema.OptionFromNullOr(ColumnFilter) },
    /**
     * A text field of the open form was typed in. `stale` is set by a frame
     * drawn after the application's filter changed to one the form never sent
     * (a saved view, say): the form is seeded again from it first, unless the
     * form has reported since that frame. A field another kind owns changes nothing.
     */
    FilterTyped: {
      field: Schema.Literals(['text', 'min', 'max', 'from', 'to']),
      text: Schema.String,
      stale: Stale,
    },
    /** A choice's option was ticked or unticked; one the column does not offer changes nothing. */
    FilterOptionToggled: { option: Schema.String, stale: Stale },
    /** A checkbox's filter was set: any value, checked, or not. */
    FilterChecked: { state: Schema.Literals(['any', 'true', 'false']), stale: Stale },
    /** The open form was emptied: none is reported if a filter held. */
    FilterCleared: { stale: Stale },
    FilterClosed: {},
  })
  type Message = typeof Message.Type
  /**
   * What the grid reports to its parent: one cell's committed text, or a
   * paste's, as one change. Turning text into values and writing them is the
   * application's, and so is taking them back: `UndoRequested` and
   * `RedoRequested` carry nothing, since what to undo is the application's
   * history, read when the request arrives.
   */
  const outCases = {
    Edited: { row: Schema.String, column: Column, text: Schema.String },
    /** The cells their columns accepted, and those they refused, with why. */
    Pasted: {
      accepted: Schema.Array(CellText),
      refused: Schema.Array(Schema.Struct({ ...CellText.fields, error: Schema.String })),
    },
    /** A copy of `rows` by `columns` cells, whose text is already on the clipboard. */
    Copied: { rows: Schema.Number, columns: Schema.Number },
    UndoRequested: {},
    RedoRequested: {},
    /**
     * A fill: carry `source` on to `to`. What it writes is worked out from the
     * rows by `fill`, which the application holds.
     */
    Filled: FillRequest.fields,
    /**
     * A Shift-click range of rows, from the anchor to the clicked row. Which
     * rows lie between is worked out from the rows by `extendRows`, which the
     * application holds.
     */
    RowsRequested: { from: Schema.String, to: Schema.String },
  }
  const Out = defineTaggedUnion({
    ...outCases,
    /**
     * A column's filter changed, or is none: the application's to store
     * (`setFilter`) and apply (`keeps`, or a query's input).
     */
    Filtered: { change: FilterChangeSchema },
  })
  type Out = typeof Out.Type
  const Unfiltered = defineTaggedUnion(outCases)
  /** What the grid reports: `Filtered` only when a column filters, so no other grid matches it. */
  type PublicOut = [FilterId] extends [never] ? typeof Unfiltered : typeof Out
  type PublicOutType = [FilterId] extends [never] ? typeof Unfiltered.Type : Out
  type Return = Update.ReturnWithOutMessage<Model, Message, Out, never>

  const focusTo = (model: Model, address: typeof focus.Address.Type): Model => {
    const next = focus.bundle.update(
      model.focus,
      focus.Message.Focused({ address }),
      undefined,
    ).model
    return next === model.focus ? model : modifyFields(model, { focus: () => next })
  }
  const viewportBy = (model: Model, message: typeof GridViewport.Message.Type): Model => {
    const next = GridViewport.bundle.update(model.viewport, message, undefined).model
    return next === model.viewport ? model : modifyFields(model, { viewport: () => next })
  }
  const columnsBy = (model: Model, next: typeof columnState.Model.Type): Model =>
    next === model.columns ? model : modifyFields(model, { columns: () => next })
  type Selection = Model['selection']
  const selectionBy = (model: Model, next: Selection): Model =>
    next === model.selection ? model : modifyFields(model, { selection: () => next })
  const clearCells = (model: Model): Model =>
    Option.isNone(model.selection.cells)
      ? model
      : selectionBy(model, { ...model.selection, cells: Option.none() })
  type Address = typeof focus.Address.Type
  const isColumn = (column: string): column is keyof Specs & string =>
    Object.hasOwn(options.columns.byId, column)
  /** One of this grid's columns, from its header's DOM id. */
  const columnOf = (header: string): Option.Option<keyof Specs & string> =>
    Option.flatMap(GridFocus.headerOf(options.id, header), column =>
      isColumn(column) ? Option.some(column) : Option.none(),
    )
  /** The address of one of this grid's cells, from its DOM id. */
  const addressOf = (cell: string): Option.Option<Address> =>
    Option.flatMap(GridFocus.cellOf(options.id, cell), ({ row, column }) =>
      isColumn(column) ? Option.some({ row, column }) : Option.none(),
    )
  const pressed = (
    model: Model,
    address: Address,
    shiftKey: boolean,
    toggleKey: boolean,
  ): Return => {
    if (shiftKey && options.cellSelection === true) {
      // The range runs from where it began, or from the focused cell, which stays focused.
      const anchor = Option.getOrElse(
        Option.orElse(
          Option.map(model.selection.cells, cells => cells.anchor),
          () => model.focus.current,
        ),
        () => address,
      )
      return {
        model: selectionBy(model, {
          ...model.selection,
          cells: Option.some({ anchor, focus: address }),
        }),
      }
    }
    const focused = clearCells(focusTo(model, address))
    if (shiftKey && options.rowSelection === 'multiple') {
      // The range runs from the anchor, or from the row focused before the click.
      const from = Option.getOrElse(
        Option.orElse(model.selection.anchor, () =>
          Option.map(model.focus.current, current => current.row),
        ),
        () => address.row,
      )
      // The range is anchored where it runs from, so the next Shift press keeps that end.
      const anchored = Option.isSome(focused.selection.anchor)
        ? focused
        : selectionBy(focused, { ...focused.selection, anchor: Option.some(from) })
      return { model: anchored, outMessage: Out.RowsRequested({ from, to: address.row }) }
    }
    if (toggleKey && options.rowSelection !== undefined) {
      return { model: selectionBy(focused, choose(focused.selection, address.row)) }
    }
    return { model: focused }
  }

  // Each editable column's decoder and editor, made once: a draft is accepted
  // when it decodes, and drawn as its schema says.
  type Id = keyof Specs & string
  const decoders = new Map<string, (text: string) => Result.Result<unknown, Schema.SchemaError>>()
  const editors = new Map<string, CellEditor>()
  // A checkbox column's text for a value, from its schema.
  const toggles = new Map<string, (value: boolean) => Option.Option<string>>()
  for (const id of options.columns.ids) {
    const edit = options.columns.byId[id].edit
    if (edit === undefined) continue
    decoders.set(id, Schema.decodeUnknownResult(edit.schema ?? Schema.String))
    const editor = editorOf(edit.schema)
    editors.set(id, editor)
    if (edit.schema !== undefined && CellEditor.guards.Checkbox(editor)) {
      const encode = Schema.encodeUnknownResult(edit.schema)
      toggles.set(id, value => Result.getSuccess(encode(value)))
    }
  }
  /** Whether a column's cells open a draft to edit: they edit, and are no checkbox. */
  const drafts = (column: Id): boolean =>
    options.columns.byId[column].edit !== undefined && !toggles.has(column)
  /** How a column's cells are edited: as text, a number, or a choice; none when it does not edit. */
  const editorFor = (column: Id): Option.Option<CellEditor> =>
    Option.fromUndefinedOr(editors.get(column))
  /** Why a column refuses a text, or none when it takes it. */
  const errorOf = (column: Id, text: string): Option.Option<string> =>
    Option.flatMap(Option.fromUndefinedOr(decoders.get(column)), decode =>
      Result.match(decode(text), {
        onSuccess: () => Option.none(),
        onFailure: error => Option.some(error.message),
      }),
    )
  /**
   * A reported cell's value, decoded by its column's schema, handed to the
   * handler for that column: one for each column that edits, each given its
   * own value type. The grid reports only text its column accepted, so a cell
   * that does not decode, or names a column that does not edit, was not the
   * grid's, and throws.
   */
  const matchEdit = <
    const Handlers extends {
      readonly [K in EditableId<Specs>]: (edited: {
        readonly row: string
        readonly value: EditValue<Specs[K]>
      }) => unknown
    },
  >(
    cell: { readonly row: string; readonly column: Id; readonly text: string },
    handlers: Handlers & {
      readonly [K in Exclude<keyof Handlers, EditableId<Specs>>]: never
    },
  ): ReturnType<Handlers[EditableId<Specs>]> => {
    const decode = decoders.get(cell.column)
    if (decode === undefined) {
      throw new Error(`DataGrid.matchEdit: the ${cell.column} column does not edit.`)
    }
    return Result.match(decode(cell.text), {
      onFailure: error => {
        throw new Error(
          `DataGrid.matchEdit: the ${cell.column} column refuses "${cell.text}" (${error.message}); the grid reports only text its column accepted.`,
        )
      },
      // The handlers are keyed by the editable ids, and this column has a decoder,
      // so it is one of them; its value is what that column's schema decodes to.
      onSuccess: value =>
        (
          handlers[cell.column as EditableId<Specs>] as (edited: {
            readonly row: string
            readonly value: unknown
          }) => ReturnType<Handlers[EditableId<Specs>]>
        )({ row: cell.row, value }),
    })
  }

  /**
   * Whether a column's new text says what its old text did: the same text,
   * or two that decode to equal values (`01.73` and `1.73`). An edit is
   * judged against the text it began from, not the cell as it is now, so
   * one left as it opened never writes over a change made meanwhile.
   */
  const unchanged = (column: Id, from: string, text: string): boolean =>
    text === from ||
    Option.exists(Option.fromUndefinedOr(decoders.get(column)), decode =>
      Result.match(Result.all([decode(from), decode(text)]), {
        onSuccess: ([before, after]) => Equal.equals(before, after),
        onFailure: () => false,
      }),
    )

  /** A choice column's options, or none for a column that is no choice. */
  const optionsOf = (column: Id): Option.Option<ReadonlyArray<string>> =>
    Option.flatMap(
      editorFor(column),
      CellEditor.match({
        Text: () => Option.none(),
        Number: () => Option.none(),
        Date: () => Option.none(),
        Checkbox: () => Option.none(),
        Choice: ({ options }) => Option.some(options),
      }),
    )
  /** The option after `current` that starts with `key`, ignoring case, wrapping round; else `current`. */
  const typedOption = (options: ReadonlyArray<string>, current: string, key: string): string => {
    const start = options.indexOf(current)
    const wanted = key.toLowerCase()
    for (let offset = 1; offset <= options.length; offset++) {
      const option = options[(start + offset) % options.length]!
      if (option.toLowerCase().startsWith(wanted)) return option
    }
    return current
  }
  const page = 10
  const steppedIndex = (by: ChoiceStep, at: number, count: number) =>
    Math.max(
      0,
      Math.min(
        count - 1,
        {
          next: at + 1,
          previous: at - 1,
          first: 0,
          last: count - 1,
          pageNext: at + page,
          pagePrevious: at - page,
        }[by],
      ),
    )

  const sameCell = (a: Address, b: Address): boolean => a.row === b.row && a.column === b.column
  /**
   * Cells laid by a paste or a fill, as their columns judge them: those that
   * pass and those refused, with why. A cell on a column that does not edit,
   * or one its text leaves unchanged, is dropped.
   */
  const judged = (cells: ReadonlyArray<typeof PastedCell.Type & { readonly refusal?: string }>) => {
    const accepted: Array<typeof CellText.Type> = []
    const refused: Array<typeof CellText.Type & { readonly error: string }> = []
    for (const { from, refusal, ...cell } of cells) {
      if (options.columns.byId[cell.column].edit === undefined) continue
      if (refusal !== undefined) {
        refused.push({ ...cell, error: refusal })
        continue
      }
      if (unchanged(cell.column, from, cell.text)) continue
      Option.match(errorOf(cell.column, cell.text), {
        onNone: () => accepted.push(cell),
        onSome: error => refused.push({ ...cell, error }),
      })
    }
    return { accepted, refused }
  }
  /**
   * Ends an edit with its draft: none to report when nothing was edited or
   * the draft is unchanged, `refused` with the column's error when the draft
   * does not pass, or the edit closed and `Edited` to report.
   */
  const finish = (
    model: Model,
  ): { readonly model: Model; readonly edited: Option.Option<Out>; readonly refused: boolean } =>
    Option.match(model.editing, {
      onNone: () => ({ model, edited: Option.none(), refused: false }),
      onSome: editing => {
        const { address, from, draft } = editing
        // Checked before the column's error, so a cell holding text its column
        // now refuses can still be opened and left as it was.
        if (unchanged(address.column, from, draft)) {
          return {
            model: modifyFields(model, { editing: () => Option.none() }),
            edited: Option.none(),
            refused: false,
          }
        }
        return Option.match(errorOf(address.column, draft), {
          onSome: message => ({
            model: modifyFields(model, {
              editing: () => Option.some({ ...editing, error: Option.some(message) }),
            }),
            edited: Option.none(),
            refused: true,
          }),
          onNone: () => ({
            model: modifyFields(model, { editing: () => Option.none() }),
            edited: Option.some(
              Out.Edited({ row: address.row, column: address.column, text: draft }),
            ),
            refused: false,
          }),
        })
      },
    })
  /**
   * Keeps a draft: the column refusing it leaves the edit open with the
   * error; otherwise the edit ends, focus goes to `next`, and `Edited` is
   * reported unless the draft is unchanged.
   */
  const committed = (
    model: Model,
    next: Option.Option<Address>,
    reveal: Option.Option<typeof Offsets.Type>,
  ): Return => {
    const finished = finish(model)
    if (finished.refused) return { model: finished.model }
    const moved = Option.match(next, {
      onNone: () => finished.model,
      onSome: address => focusTo(finished.model, address),
    })
    return {
      model: moved,
      ...Option.match(finished.edited, {
        onNone: () => ({}),
        onSome: outMessage => ({ outMessage }),
      }),
      commands: Option.match(reveal, {
        onNone: () => [],
        onSome: offsets => [GridViewport.scrollTo(options.id, offsets)],
      }),
    }
  }

  /**
   * The pointer leaving an edit commits it first, as a spreadsheet does; a
   * draft the column refuses keeps the edit, and the pointer's change waits.
   */
  const afterEdit = (model: Model, then: (settled: Model) => Return): Return => {
    const finished = finish(model)
    if (finished.refused) return { model: finished.model }
    const next = then(finished.model)
    return Option.match(finished.edited, {
      onNone: () => next,
      onSome: outMessage => ({ ...next, outMessage }),
    })
  }

  // Single mode replaces, as a radio group does; RowsCleared empties it.
  const choose = (selection: Selection, row: string): Selection => {
    if (options.rowSelection === 'single') {
      return { ...selection, rows: RowSelection.Keys({ keys: [row] }), anchor: Option.some(row) }
    }
    return {
      ...selection,
      rows: GridSelection.toggle(selection.rows, row),
      anchor: Option.some(row),
    }
  }

  /**
   * The items of a column's menu, in order: pin to each other region, hide
   * when it can be hidden, and show each hidden column. An item is offered
   * only when it changes something.
   */
  const menuItems = (
    state: Model['columns'],
    column: keyof Specs & string,
  ): ReadonlyArray<MenuItem> => [
    ...(['start', 'end', 'center'] as const)
      .filter(region => region !== columnState.regionOf(state, column))
      .map(region => MenuItem.Pin({ region })),
    ...(columnState.hide(state, column) === state ? [] : [MenuItem.Hide()]),
    ...state.hidden.map(other => MenuItem.Show({ column: other })),
  ]
  /** The column Message a menu item stands for. */
  const messageOf = (
    state: Model['columns'],
    column: keyof Specs & string,
    item: MenuItem,
  ): Message =>
    MenuItem.match(item, {
      // Pinned, it goes next to the center; unpinned, to the center's edge it came from.
      Pin: ({ region }) =>
        Message.ColumnMoved({
          column,
          region,
          index: {
            start: state.start.length,
            end: 0,
            center: columnState.regionOf(state, column) === 'start' ? 0 : state.center.length,
          }[region],
        }),
      Hide: () => Message.ColumnHidden({ column }),
      Show: ({ column: other }) => Message.ColumnShown({ column: other }),
    })
  const closeMenu = (model: Model): Model =>
    Option.isNone(model.menu) ? model : modifyFields(model, { menu: () => Option.none() })

  /**
   * The grid's `reveal` helper: scroll row `row` (counted from zero in `rows`
   * as they are now), and column `column` when given, into view by the least
   * scroll, and move no focus. Nothing happens when it is in view or the row
   * is not in `rows`. `rowHeight` and `headerHeight` are the ones the view is
   * given.
   */
  const reveal = (
    model: Model,
    rows: RowModel<Row>,
    target: {
      readonly row: number
      readonly column?: Id
      readonly rowHeight: number
      readonly headerHeight: number
    },
  ): Update.ReturnWithOutMessage<Model, Message, PublicOutType, never> => {
    const projection = project(rows, model.columns)
    const column = Option.fromUndefinedOr(target.column).pipe(
      Option.flatMap(projection.columnIndex),
      Option.getOrElse(() => 0),
    )
    const scroll = VirtualGrid.reveal({
      projection,
      rowHeight: target.rowHeight,
      width: columnState.widthOf(model.columns),
      headerHeight: target.headerHeight,
      viewport: model.viewport,
      position: { row: target.row, column },
    })
    return Option.match(
      Option.filter(
        scroll,
        () => target.row >= 0 && target.row < addressableRows(projection.rows.count),
      ),
      {
        onNone: () => ({ model }),
        onSome: ({ top, left }) => ({
          model,
          // Without a column the sideways scroll stays where it is.
          commands: [
            GridViewport.scrollTo(options.id, {
              top,
              left: target.column === undefined ? model.viewport.left : left,
            }),
          ],
        }),
      },
    )
  }
  const bundle = Bundle.make('DataGrid', {
    Model,
    Message,
    init: () => ({
      model: {
        focus: focus.bundle.init(undefined).model,
        viewport: GridViewport.bundle.init(undefined).model,
        columns: columnState.initial(),
        resizing: Option.none(),
        dragging: Option.none(),
        menu: Option.none(),
        filling: Option.none(),
        selection: { rows: GridSelection.none, anchor: Option.none(), cells: Option.none() },
        editing: Option.none(),
        filtering: Option.none(),
      },
    }),
    helpers: { reveal },
    // A grid that filters nothing never reports `Filtered`, so its Out is typed without it.
    update: (model: Model, message: Message) =>
      guarded(model, message) as unknown as Update.ReturnWithOutMessage<
        Model,
        Message,
        PublicOutType,
        never
      >,
  })

  /** A form whose column a write hid (a restored layout): it is closed, as hiding closes it. */
  const drawnForm = (model: Model): Model =>
    Option.exists(model.filtering, open => model.columns.hidden.includes(open.column))
      ? modifyFields(model, { filtering: () => Option.none() })
      : model
  const guarded = (given: Model, message: Message): Return => {
    const model = drawnForm(given)
    return Option.isNone(model.filtering)
      ? updated(model, message)
      : Match.value(message).pipe(
          // The form has the keyboard and the clipboard: these are not its.
          Match.tag('Pasted', 'Copied', 'FillRequested', 'UndoRequested', 'RedoRequested', () => ({
            model,
          })),
          // What opens an edit, the menu or a fill, or moves focus, ends the form.
          Match.tag(
            'Focused',
            'Moved',
            'CellPressed',
            'EditStarted',
            'EditTyped',
            'EditToggled',
            'MenuOpened',
            'FillStarted',
            () => updated(modifyFields(model, { filtering: () => Option.none() }), message),
          ),
          Match.orElse(() => updated(model, message)),
        )
  }

  type Filtering = Option.Option.Value<Model['filtering']>
  const filterOf = (filtering: Filtering, stale: typeof Stale.Type): Filtering =>
    Option.match(stale, {
      onNone: () => filtering,
      // Seeded again only at the generation the stale frame was drawn at.
      onSome: ({ drawn, generation }) =>
        generation === filtering.generation
          ? {
              ...filtering,
              form: formOf(drawn),
              reported: drawn,
              sent: [drawn],
              generation: generation + 1,
            }
          : filtering,
    })
  /**
   * One field of the open form changed, from what the frame drew: `change`
   * gives the form, or none when the field is not this kind's. A form that
   * reads as a valid filter other than the last reported is reported.
   */
  const filterEdited = (
    model: Model,
    stale: typeof Stale.Type,
    change: (form: FilterForm, kind: CellEditor) => Option.Option<FilterForm>,
  ): Return =>
    Option.match(model.filtering, {
      onNone: () => ({ model }),
      onSome: open => {
        const kind = filterKinds.get(open.column)!
        const base = filterOf(open, stale)
        const form = Option.getOrElse(change(base.form, kind), () => base.form)
        if (base === open && Equal.equals(form, open.form)) return { model }
        const reading = readForm(kind, form)
        const reports = reading.invalid.length === 0 && !Equal.equals(reading.filter, base.reported)
        const next = reports
          ? {
              ...base,
              form,
              reported: reading.filter,
              sent: [...base.sent, reading.filter],
              generation: base.generation + 1,
            }
          : { ...base, form }
        return {
          model: modifyFields(model, { filtering: () => Option.some(next) }),
          ...(reports
            ? {
                outMessage: Out.Filtered({
                  // The column's own variant: `readForm` reads its kind.
                  change: { column: open.column, filter: reading.filter } as FilterChange<Specs>,
                }),
              }
            : {}),
        }
      },
    })

  const updated = (model: Model, message: Message): Return =>
    Message.match(message, {
      // A plain click or key is a single cell again: any range it leaves goes.
      Focused: ({ address }): Return =>
        afterEdit(model, settled => ({ model: clearCells(focusTo(settled, address)) })),
      Moved: ({ address, reveal }): Return => ({
        model: clearCells(focusTo(model, address)),
        commands: Option.match(reveal, {
          onNone: () => [],
          onSome: offsets => [GridViewport.scrollTo(options.id, offsets)],
        }),
      }),
      HeaderFocused: ({ column, reveal }): Return => {
        const next = focus.bundle.update(
          model.focus,
          focus.Message.HeaderFocused({ column }),
          undefined,
        ).model
        return {
          model: next === model.focus ? model : modifyFields(model, { focus: () => next }),
          commands: Option.match(reveal, {
            onNone: () => [],
            onSome: offsets => [GridViewport.scrollTo(options.id, offsets)],
          }),
        }
      },
      Measured: (fields): Return => ({
        model: viewportBy(model, GridViewport.Message.Measured(fields)),
      }),
      Revealed: (fields): Return => ({
        model: viewportBy(model, GridViewport.Message.Revealed(fields)),
      }),
      ColumnResized: ({ column, width }): Return => ({
        model: columnsBy(model, columnState.resize(model.columns, column, width)),
      }),
      // What was on a hidden column goes with it: its edit, its header's focus, its menu.
      ColumnHidden: ({ column }): Return => {
        const hidden = columnsBy(model, columnState.hide(model.columns, column))
        if (hidden === model) return { model }
        const off = (on: Option.Option<string>) => Option.contains(on, column)
        return {
          model: modifyFields(hidden, {
            editing: editing =>
              off(Option.map(editing, each => each.address.column)) ? Option.none() : editing,
            focus: current =>
              off(current.header) ? { ...current, header: Option.none() } : current,
            menu: menu => (off(Option.map(menu, each => each.column)) ? Option.none() : menu),
            filtering: filtering =>
              off(Option.map(filtering, each => each.column)) ? Option.none() : filtering,
          }),
        }
      },
      ColumnShown: ({ column }): Return => ({
        model: columnsBy(model, columnState.show(model.columns, column)),
      }),
      ColumnMoved: ({ column, region, index }): Return => ({
        model: columnsBy(model, columnState.move(model.columns, column, region, index)),
      }),
      // Each move is measured from where the drag began, so the width is the
      // pointer's place now, not a sum of every step on the way.
      ResizeStarted: ({ header }): Return => ({
        model: Option.match(
          Option.filter(
            columnOf(header),
            column => options.columns.byId[column].resizable !== false,
          ),
          {
            onNone: () => model,
            onSome: column =>
              modifyFields(model, {
                resizing: () =>
                  Option.some({ column, from: columnState.widthOf(model.columns)(column) }),
              }),
          },
        ),
      }),
      ResizeMoved: ({ delta }): Return => ({
        model: Option.match(model.resizing, {
          onNone: () => model,
          onSome: ({ column, from }) =>
            columnsBy(model, columnState.resize(model.columns, column, from + delta)),
        }),
      }),
      MenuOpened: ({ column }): Return =>
        model.columns.hidden.includes(column)
          ? { model }
          : afterEdit(model, settled => {
              const focused = focus.bundle.update(
                settled.focus,
                focus.Message.HeaderFocused({ column }),
                undefined,
              ).model
              return {
                model: modifyFields(settled, {
                  focus: () => focused,
                  menu: () => Option.some({ column, active: 0 }),
                }),
              }
            }),
      MenuMoved: ({ active }): Return => ({
        model: Option.match(model.menu, {
          onNone: () => model,
          onSome: menu => {
            const last = menuItems(model.columns, menu.column).length - 1
            const clamped = Math.min(Math.max(0, Math.trunc(active)), Math.max(0, last))
            return clamped === menu.active
              ? model
              : modifyFields(model, { menu: () => Option.some({ ...menu, active: clamped }) })
          },
        }),
      }),
      MenuChosen: ({ index }): Return =>
        Option.match(model.menu, {
          onNone: () => ({ model }),
          onSome: ({ column }) =>
            Option.match(Option.fromUndefinedOr(menuItems(model.columns, column)[index]), {
              onNone: () => ({ model: closeMenu(model) }),
              onSome: item => updated(closeMenu(model), messageOf(model.columns, column, item)),
            }),
        }),
      MenuClosed: (): Return => ({ model: closeMenu(model) }),
      ColumnDragStarted: ({ header }): Return => ({
        model: Option.match(
          Option.filter(columnOf(header), column => !model.columns.hidden.includes(column)),
          {
            onNone: () => model,
            onSome: column =>
              modifyFields(model, { dragging: () => Option.some({ column, delta: 0 }) }),
          },
        ),
      }),
      ColumnDragged: ({ delta }): Return => ({
        model: Option.match(model.dragging, {
          onNone: () => model,
          onSome: dragging =>
            dragging.delta === delta
              ? model
              : modifyFields(model, { dragging: () => Option.some({ ...dragging, delta }) }),
        }),
      }),
      // The drop is worked out from the columns as they stand now, not as
      // they stood when the pointer last moved.
      ColumnDragEnded: ({ completed }): Return => ({
        model: Option.match(model.dragging, {
          onNone: () => model,
          onSome: ({ column, delta }) => {
            const dropped = completed
              ? columnsBy(
                  model,
                  columnState.move(
                    model.columns,
                    column,
                    columnState.regionOf(model.columns, column),
                    columnState.dropAt(model.columns, column, delta),
                  ),
                )
              : model
            return modifyFields(dropped, { dragging: () => Option.none() })
          },
        }),
      }),
      RowSelected: ({ row }): Return => ({
        model:
          options.rowSelection === undefined
            ? model
            : selectionBy(model, choose(model.selection, row)),
      }),
      RowsExtended: ({ rows, to }): Return => {
        if (options.rowSelection !== 'multiple') return { model }
        const added = GridSelection.add(model.selection.rows, rows)
        const anchor = Option.orElse(model.selection.anchor, () => Option.some(to))
        return {
          model:
            added === model.selection.rows && Option.isSome(model.selection.anchor)
              ? model
              : selectionBy(model, { ...model.selection, rows: added, anchor }),
        }
      },
      AllRowsSelected: (): Return => ({
        model:
          options.rowSelection !== 'multiple'
            ? model
            : selectionBy(model, {
                ...model.selection,
                rows: RowSelection.AllExcept({ except: [] }),
              }),
      }),
      RowsCleared: (): Return => {
        const empty = RowSelection.match(model.selection.rows, {
          Keys: ({ keys }) => keys.length === 0,
          AllExcept: () => false,
        })
        return {
          model:
            empty && Option.isNone(model.selection.anchor)
              ? model
              : selectionBy(model, {
                  ...model.selection,
                  rows: GridSelection.none,
                  anchor: Option.none(),
                }),
        }
      },
      CellsSelected: ({ anchor, focus: far, reveal }): Return =>
        options.cellSelection === true
          ? {
              model: selectionBy(model, {
                ...model.selection,
                cells: Option.some({ anchor, focus: far }),
              }),
              commands: Option.match(reveal, {
                onNone: () => [],
                onSome: offsets => [GridViewport.scrollTo(options.id, offsets)],
              }),
            }
          : { model },
      CellPressed: ({ cell, shiftKey, toggleKey }): Return =>
        Option.match(addressOf(cell), {
          onNone: () => ({ model }),
          onSome: address =>
            Option.exists(model.editing, editing => sameCell(editing.address, address))
              ? { model }
              : afterEdit(model, settled => pressed(settled, address, shiftKey, toggleKey)),
        }),
      // An open edit keeps the keyboard, and a refused draft the pointer too:
      // the browser commits it as focus leaves its field, before a press lands.
      EditToggled: ({ cell, checked, by }): Return =>
        Option.match(
          Option.flatMap(
            Option.filter(
              addressOf(cell),
              () =>
                Option.isNone(model.editing) &&
                Toggle.match(by, {
                  Press: () => true,
                  Key: ({ drawn }) => sameFocus(drawn, model.focus.current),
                }),
            ),
            address =>
              Option.flatMap(Option.fromUndefinedOr(toggles.get(address.column)), toggle =>
                Option.map(toggle(!checked), text => ({ address, text })),
              ),
          ),
          {
            onNone: () => ({ model }),
            onSome: ({ address, text }) => ({
              model: clearCells(focusTo(model, address)),
              outMessage: Out.Edited({ row: address.row, column: address.column, text }),
            }),
          },
        ),
      EditStarted: ({ address, draft }): Return =>
        !drafts(address.column)
          ? { model }
          : {
              model: modifyFields(clearCells(focusTo(model, address)), {
                editing: () => Option.some({ address, from: draft, draft, error: Option.none() }),
              }),
            },
      EditTyped: ({ address, text, from }): Return => {
        if (!drafts(address.column)) return { model }
        const open = Option.filter(model.editing, editing => sameCell(editing.address, address))
        // On a choice a key finds an option; elsewhere it is typed.
        const typed = (draft: string) =>
          Option.match(optionsOf(address.column), {
            onNone: () => draft + text,
            onSome: choices => typedOption(choices, draft, text),
          })
        const editing = Option.match(open, {
          onNone: () => ({
            address,
            from,
            draft: Option.isSome(optionsOf(address.column)) ? typed(from) : text,
            error: Option.none(),
          }),
          onSome: edit => ({ ...edit, draft: typed(edit.draft), error: Option.none() }),
        })
        return {
          model: modifyFields(clearCells(focusTo(model, address)), {
            editing: () => Option.some(editing),
          }),
        }
      },
      EditChanged: ({ draft }): Return => ({
        model: Option.match(model.editing, {
          onNone: () => model,
          onSome: editing =>
            editing.draft === draft && Option.isNone(editing.error)
              ? model
              : modifyFields(model, {
                  editing: () => Option.some({ ...editing, draft, error: Option.none() }),
                }),
        }),
      }),
      EditStepped: ({ by }): Return =>
        Option.match(model.editing, {
          onNone: () => ({ model }),
          onSome: editing =>
            Option.match(optionsOf(editing.address.column), {
              onNone: () => ({ model }),
              onSome: choices => {
                const draft =
                  choices[steppedIndex(by, choices.indexOf(editing.draft), choices.length)]
                return draft === undefined || draft === editing.draft
                  ? { model }
                  : {
                      model: modifyFields(model, {
                        editing: () => Option.some({ ...editing, draft, error: Option.none() }),
                      }),
                    }
              },
            }),
        }),
      EditChosen: ({ draft }): Return =>
        Option.match(model.editing, {
          onNone: () => ({ model }),
          onSome: editing =>
            committed(
              modifyFields(model, { editing: () => Option.some({ ...editing, draft }) }),
              Option.none(),
              Option.none(),
            ),
        }),
      EditCommitted: ({ next, reveal }): Return => committed(model, next, reveal),
      // An edit in progress has the keyboard and the clipboard: a paste then is the field's.
      Pasted: ({ cells }): Return => {
        if (Option.isSome(model.editing) || cells.length === 0) return { model }
        const { accepted, refused } = judged(cells)
        return accepted.length === 0 && refused.length === 0
          ? { model }
          : { model, outMessage: Out.Pasted({ accepted, refused }) }
      },
      Copied: ({ rows, columns }): Return => ({
        model,
        outMessage: Out.Copied({ rows, columns }),
      }),
      FillRequested: (request): Return =>
        Option.isSome(model.editing)
          ? { model }
          : { model, outMessage: Out.Filled({ source: request.source, to: request.to }) },
      FillStarted: (): Return => {
        if (Option.isSome(model.editing)) return { model }
        // The range, or the focused cell as a range of one.
        const source = Option.orElse(model.selection.cells, () =>
          Option.map(model.focus.current, address => ({ anchor: address, focus: address })),
        )
        return {
          model: Option.match(source, {
            onNone: () => model,
            onSome: range =>
              modifyFields(model, {
                filling: () => Option.some({ source: range, to: range.focus }),
              }),
          }),
        }
      },
      FillDragged: ({ cell }): Return => ({
        model: Option.match(
          Option.zipWith(model.filling, addressOf(cell), (filling, to) => ({ filling, to })),
          {
            onNone: () => model,
            onSome: ({ filling, to }) =>
              sameCell(filling.to, to)
                ? model
                : modifyFields(model, { filling: () => Option.some({ ...filling, to }) }),
          },
        ),
      }),
      // Where the fill lands is worked out by `fill` from the rows as they
      // are when it arrives, not from the frame the pointer was let go over.
      FillEnded: ({ completed }): Return =>
        Option.match(model.filling, {
          onNone: () => ({ model }),
          onSome: ({ source, to }) => {
            const ended = modifyFields(model, { filling: () => Option.none() })
            return completed
              ? { model: ended, outMessage: Out.Filled({ source, to }) }
              : { model: ended }
          },
        }),
      UndoRequested: (): Return =>
        Option.isSome(model.editing) ? { model } : { model, outMessage: Out.UndoRequested() },
      RedoRequested: (): Return =>
        Option.isSome(model.editing) ? { model } : { model, outMessage: Out.RedoRequested() },
      EditCancelled: (): Return => ({
        model: Option.isNone(model.editing)
          ? model
          : modifyFields(model, { editing: () => Option.none() }),
      }),

      CellsCleared: (): Return => ({ model: clearCells(model) }),
      MountStarted: (): Return => ({ model }),
      FilterOpened: ({ column, drawn }): Return => {
        const kind = filterKinds.get(column)
        const accepted = Option.match(drawn, {
          onNone: () => true,
          onSome: filter => Schema.is(filterSchemas.get(column)!)(filter),
        })
        if (kind === undefined || model.columns.hidden.includes(column) || !accepted) {
          return { model }
        }
        return afterEdit(model, settled => ({
          model: modifyFields(settled, {
            focus: current =>
              focus.bundle.update(current, focus.Message.HeaderFocused({ column }), undefined)
                .model,
            menu: () => Option.none(),
            filtering: () =>
              Option.some({
                column,
                form: formOf(drawn),
                reported: drawn,
                sent: [drawn],
                generation: 0,
              }),
          }),
        }))
      },
      FilterTyped: ({ field, text, stale }): Return =>
        filterEdited(model, stale, (form, kind) => {
          const owns = CellEditor.match(kind, {
            Text: () => field === 'text',
            Number: () => field === 'min' || field === 'max',
            Date: () => field === 'from' || field === 'to',
            Choice: () => false,
            Checkbox: () => false,
          })
          return owns ? Option.some({ ...form, [field]: text }) : Option.none()
        }),
      FilterOptionToggled: ({ option, stale }): Return =>
        filterEdited(model, stale, (form, kind) =>
          // An option the column does not offer is not among `offered`, so it changes nothing.
          Option.flatMap(
            Option.liftPredicate(kind, CellEditor.guards.Choice),
            ({ options: offered }) => {
              const ticked = new Set(form.options)
              const on = !ticked.has(option)
              // In the column's own order, so equal choices read as equal filters.
              return Option.some({
                ...form,
                options: offered.filter(each => (each === option ? on : ticked.has(each))),
              })
            },
          ),
        ),
      FilterChecked: ({ state, stale }): Return =>
        filterEdited(model, stale, (form, kind) =>
          CellEditor.guards.Checkbox(kind)
            ? Option.some({ ...form, checked: state })
            : Option.none(),
        ),
      FilterCleared: ({ stale }): Return =>
        filterEdited(model, stale, () => Option.some(emptyForm)),
      FilterClosed: (): Return => ({
        model: Option.isNone(model.filtering)
          ? model
          : modifyFields(model, { filtering: () => Option.none() }),
      }),
      ResizeEnded: ({ completed }): Return => ({
        model: Option.match(model.resizing, {
          onNone: () => model,
          onSome: ({ column, from }) => {
            const settled = completed
              ? model
              : columnsBy(model, columnState.resize(model.columns, column, from))
            return modifyFields(settled, { resizing: () => Option.none() })
          },
        }),
      }),
    })

  // One projection per rows model and column state, so the view and the
  // application's own reads of the same render share it.
  const projections = new WeakMap<
    RowModel<Row>,
    {
      readonly state: Model['columns']
      readonly projection: GridProjection<Row, keyof Specs & string>
    }
  >()
  /** The text an edit of a cell begins from: its column's `draft`, or the text it shows. */
  const draftOf = (projection: GridProjection<Row, Id>, address: Address): string =>
    Option.match(
      Option.flatMap(projection.rowIndex(address.row), index => projection.rows.rowAt(index)),
      {
        onNone: () => '',
        onSome: row => {
          const column = options.columns.byId[address.column]
          const authored = column.edit?.draft?.(row)
          if (authored !== undefined) return authored
          const value = column.value(row)
          // A date input reads `YYYY-MM-DD` in the local calendar. `toISOString`
          // is the UTC day, so a local midnight opens the field on the wrong one.
          if (value instanceof Date && !Number.isNaN(value.getTime())) {
            const editor = editorFor(address.column)
            if (Option.exists(editor, CellEditor.guards.Date)) {
              const month = String(value.getMonth() + 1).padStart(2, '0')
              const day = String(value.getDate()).padStart(2, '0')
              return `${value.getFullYear()}-${month}-${day}`
            }
          }
          return Columns.textOf(value)
        },
      },
    )

  /**
   * What an `Out.Filled` writes, judged as a paste's cells are: those their
   * columns accept and those they refuse, over `rows` as they are now and the
   * grid's column state. Nothing when `to` is inside the source.
   */
  const fill = (
    rows: RowModel<Row>,
    state: { readonly columns: Model['columns'] },
    request: typeof FillRequest.Type,
  ) => {
    const projection = project(rows, state.columns)
    return Option.match(Fill.plan(projection, request), {
      onNone: () => judged([]),
      onSome: plan =>
        judged(
          Fill.cells(projection, plan, {
            editable: column => options.columns.byId[column].edit !== undefined,
            from: address => draftOf(projection, address),
            custom: (column, lane) =>
              options.columns.byId[column].edit?.fill?.(lane) ?? Option.none(),
          }),
        ),
    })
  }

  /**
   * The grid's Model with an `Out.RowsRequested` range added to its row
   * selection, over `rows` as they are now.
   */
  const extendRows = (
    rows: RowModel<Row>,
    model: Model,
    request: { readonly from: string; readonly to: string },
  ): Model =>
    bundle.update(
      model,
      Message.RowsExtended({
        rows: GridSelection.rowsBetween(project(rows, model.columns), request.from, request.to),
        to: request.to,
      }),
      undefined,
    ).model

  /** The grid as presented: the rows through the column state in the Model. */
  const project = (
    rows: RowModel<Row>,
    state: Model['columns'],
  ): GridProjection<Row, keyof Specs & string> => {
    const cached = projections.get(rows)
    if (cached !== undefined && cached.state === state) return cached.projection
    const projection = GridProjection.make({ rows, columns: options.columns, layout: state })
    projections.set(rows, { state, projection })
    return projection
  }

  /**
   * The rows and columns the view draws for this input, as the view itself
   * works them out: a count of what is drawn, read from here, is what is drawn.
   */
  const window = (input: {
    readonly rows: RowModel<Row>
    readonly state: { readonly viewport: Viewport; readonly columns: Model['columns'] }
    readonly rowHeight: number
    readonly headerHeight: number
    readonly overscan?: { readonly rows?: number; readonly columns?: number }
  }): GridWindow<keyof Specs & string> =>
    VirtualGrid.window({
      projection: project(input.rows, input.state.columns),
      rowHeight: input.rowHeight,
      width: columnState.widthOf(input.state.columns),
      headerHeight: input.headerHeight,
      viewport: input.state.viewport,
      ...(input.overscan === undefined ? {} : { overscan: input.overscan }),
    })

  /**
   * The size of the cell range in the Model over `rows` as they are now, or
   * none when there is no range (or a corner is hidden or gone): its rows,
   * its columns, and so its `cells`.
   */
  const rangeSize = (rows: RowModel<Row>, model: Model) =>
    Option.flatMap(model.selection.cells, range =>
      Option.map(GridSelection.boxOf(project(rows, model.columns), range), box => {
        const rowCount = box.rows.end - box.rows.start
        return {
          rows: rowCount,
          columns: box.columns.length,
          cells: rowCount * box.columns.length,
        }
      }),
    )

  /** A column's filter kind; none for a column that does not filter. */
  const filterFor = (column: Id): Option.Option<CellEditor> =>
    Option.fromUndefinedOr(filterKinds.get(column))
  /** Every filtering column none: the application's starting value. */
  const noFilters = Object.fromEntries(
    filterIds.map(id => [id, Option.none()]),
  ) as unknown as Filters<Specs>
  /** How many columns `filters` filters by. */
  const filterCount = (filters: Filters<Specs>): number =>
    Object.values<Option.Option<ColumnFilter>>(filters).filter(Option.isSome).length
  /** Whether any column is filtered: what a Clear button or a badge asks. */
  const hasFilters = (filters: Filters<Specs>): boolean => filterCount(filters) > 0
  /** `filters` with one `Out.Filtered`'s change written in. */
  const setFilter = (filters: Filters<Specs>, change: FilterChange<Specs>): Filters<Specs> => ({
    ...filters,
    [change.column]: change.filter,
  })
  /**
   * A predicate over held rows: a row is kept when every given filter keeps
   * the value `read` names for its column, the application's own field
   * (typed by the column's filter), never the text a cell shows. Build it
   * once per `filters`.
   */
  const keeps = (
    filters: Filters<Specs>,
    read: {
      readonly [K in FilterId]: (row: Row) => FilterValue<FilterOf<Specs[K]>>
    },
  ): ((row: Row) => boolean) => {
    const given: Record<string, Option.Option<ColumnFilter>> = filters
    const reads: Record<string, (row: Row) => unknown> = read
    const tests = filterIds.flatMap(id =>
      Option.match(given[id]!, {
        onNone: () => [],
        onSome: filter => {
          const test = testOf(filter)
          const at = reads[id]!
          return [(row: Row) => test(at(row))]
        },
      }),
    )
    return row => tests.every(test => test(row))
  }

  return {
    id: options.id,
    filterFor,
    Filters,
    noFilters,
    filterCount,
    hasFilters,
    setFilter,
    keeps,
    matchEdit,
    editorFor,
    MenuItem,
    menuItems,
    Toggle,
    columns: options.columns,
    rowSelection: options.rowSelection,
    cellSelection: options.cellSelection === true,
    focus,
    columnState,
    project,
    window,
    rangeSize,
    fill,
    extendRows,
    draftOf,
    // The union a placement reports: the full one only when a column filters.
    Out: (filterIds.length === 0 ? Unfiltered : Out) as unknown as PublicOut,
    Model,
    Message,
    bundle,
  }
}

export { DataGridMembers as DataGrid }

/** What `DataGrid.make` returns for these columns: the grid a view draws. */
export type DataGridOf<Row, Specs extends Record<string, ColumnSpec<Row, unknown>>> = ReturnType<
  typeof make<Row, Specs>
>
