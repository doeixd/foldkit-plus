/**
 * `foldkit-mixins-crud` — `foldkit-crud` lists and details drawn through slots.
 *
 * `foldkit-crud` describes each column and draws nothing. This package draws a
 * list as an accessible table and a detail as a description list, and publishes
 * every element as a Slot, so an application styles and extends them the way it
 * does any other SlotView. What a click means is the application's: a list holds
 * no state, so the Messages for opening a row, sorting, and loading more arrive
 * as inputs.
 *
 * `Loading`, `Empty` and `Failure` are what a read says before it has an
 * answer, wherever rows or a value are not the thing to draw. Each draws one
 * paragraph on the application's own status slot: the words are the caller's,
 * the `role` and `aria-busy` are not negotiable. `ListView` and `DetailView`
 * draw these for their own states.
 */
export * as ConfirmView from './confirmView.js'
export * as DetailView from './detailView.js'
export * as EditorView from './editorView.js'
export * as Empty from './empty.js'
export * as Failure from './failure.js'
export * as ListView from './listView.js'
export * as Loading from './loading.js'
export * as RowListView from './rowListView.js'
export * as Toolbar from './toolbar.js'
export {
  ConfirmSlots,
  EditorSlots,
  ToolbarSlots,
  type ConfirmInput,
  type ConfirmWords,
  type EditorInput,
  type EditorWords,
  type ToolbarInput,
} from './editor.js'
export {
  DetailSlots,
  ListSlots,
  RowListSlots,
  type DetailInput,
  type DisplayContext,
  type DisplayRenderers,
  type ListInput,
  type RowListInput,
  type ViewWords,
} from './views.js'
