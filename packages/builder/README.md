# foldkit-builder

Once pages are stored as a tree of typed blocks, authors need a way to insert,
reorder, duplicate, copy-paste, undo, and configure those blocks without
corrupting the document or losing unsaved work. Wiring selection, keyboard
shortcuts, drag-and-drop targets, inline text edits, and per-block settings
forms by hand mixes transient UI state with your stored page.

`foldkit-builder` gives you the headless state machine for editing a
[`foldkit-composition`](../composition/README.md) Document. It wraps the page
in an undo history, tracks selection, clipboard, and drag state, generates a
[`foldkit-form`](../form/README.md) settings editor per Block, and plugs into
any form as a single control so validation and autosave work out of the box. For
the full accessible HTML view, pair it with
[`foldkit-mixins-builder`](../mixins-builder/README.md).

Try it running in the [live CMS demo](https://foldkit-cms-demo.pages.dev/).

## Install

```sh
pnpm add effect foldkit foldkit-composition foldkit-form foldkit-builder @doeixd/metakit
```

## A first page builder

This defines a `Heading` and `Section` Block, builds `PageBuilder` with starter
props, and applies an insert edit through its Bundle:

```ts
import { Schema } from 'effect'
import { Builder, Message as BuilderMessage } from 'foldkit-builder'
import { Block, Catalog, Composition, Content, NodeId, Region } from 'foldkit-composition'
import { Renderer } from 'foldkit-composition/foldkit'

const Heading = Block.define('Heading', { Props: Schema.Struct({ text: Schema.String }), provides: [Content.Flow] })
const Section = Block.define('Section', {
  Props: Schema.Struct({}),
  regions: { body: Region.many({ accepts: [Content.Flow] }) },
  provides: [Content.Section],
})
const Site = Catalog.make({ blocks: [Heading, Section], roots: [Content.Section] })
const SiteRenderer = Renderer.make(Site, {
  Heading: ({ field, h }) => h.h2([], [field('text')]),
  Section: ({ regions, h }) => h.section([], [...regions.body]),
})

const PageBuilder = Builder.make('PageBuilder', {
  catalog: Site,
  renderer: SiteRenderer,
  starters: { Section: {}, Heading: { text: 'New heading' } },
})
const op = Composition.Op.insert({ id: NodeId.make('sec1'), block: 'Section', props: {}, at: Composition.root(0) })
const start = PageBuilder.bundle.init(undefined).model
const next = PageBuilder.bundle.update(start, BuilderMessage.Applied({ op }), undefined).model
```

`PageBuilder.document(next)` now holds the new `Section` node under `roots: ['sec1']`,
`next.selected` is `Option.some('sec1')`, and pressing undo (`Undid()`) steps
back to the empty page.

To bind the builder inside a `foldkit-form` field (so forms and `foldkit-cms`
can validate and autosave the Document), pass `PageBuilder.input` as the field's
control:

```ts
import { Entity } from 'foldkit-entity'
import { Form } from 'foldkit-form'

const Page = Entity.define('Page', Schema.Struct({ id: Schema.String, document: Composition.Document }))
const PageInput = Entity.input(Page, Schema.Struct({ document: Composition.Document.check(Composition.valid(Site)) }))
const PageForm = Form.make('PageForm', PageInput, { inputs: { document: PageBuilder.input } })
```

- `PageForm.control('document').field(model).value` holds the Builder's Model
  inside the form.
- Its built-in plain view draws the Block palette, layers tree, selected node
  text props, undo/redo buttons, and edit-mode canvas; swap in
  `PageBuilder.inputWith(BuilderView.submodel(view))` to render with
  [`foldkit-mixins-builder`](../mixins-builder/README.md).

## Where builder state and page data live

| Fact | Owner |
| --- | --- |
| What a page may hold, and how each Block looks | the application: a Catalog and a Renderer |
| The page being edited | the Builder's Model, as the form key's value |
| Undo | the Builder's Model: the page is kept as a `foldkit-primitives/state` history |
| What is selected, the open panel, the viewport | the Builder's Model, beside the page |
| The last node copied or cut | the Builder's Model, as `clipboard`, and the system clipboard as text |
| Which text on the page is being edited in place, and what it said when that began | the Builder's Model, as `editing` |
| A prop's field while it holds text that does not decode yet | the Builder's Model, as `inspector` |
| The layers' keyboard focus and which rows are open | the Builder's Model, as a `TreeNavigation` placement |
| What the editor last said to assistive technology | the Builder's Model, as a `LiveAnnounce` placement |
| Saving, revisions, publishing | the form, and `foldkit-cms` around it |

The Catalog and Renderer define your vocabulary rather than state: `Builder.make`
closes over them once at module scope, keeping them out of the Model and
placement arguments.

## How edits become undoable history

In the view, a click or key press dispatches a Builder Message. `Composition.apply`
computes the next Document, and `History.push(page, document)` records it in one
transition. Inside a form, a Control Message carries only Document changes as
edits, so selection or hover changes leave the form clean for autosave.

## Messages

| Message | What it does |
| --- | --- |
| `Applied({ op })` | Applies an Operation from a button, key, drag, or agent |
| `InsertAsked({ block, at })` | Inserts a new node with starter props once an id is minted |
| `DuplicateAsked({ id, at })` | Duplicates a node and subtree once new ids are minted |
| `PatternAsked({ pattern, at })` | Inserts a Catalog pattern once ids are minted for its nodes |
| `CopyAsked`, `CutAsked`, `PasteAsked`, `Copied`, `ClipboardRead` | Copies, cuts, and pastes node subtrees via the clipboard |
| `EditingAsked`, `FieldTyped`, `EditingCommitted`, `EditingCancelled` | Manages inline text editing on canvas fields |
| `Minted({ ids, request })` | Delivers Command-minted ids for a pending insert or paste |
| `Selected({ id })`, `Deselected()`, `Hovered({ id })`, `Unhovered()` | Updates selection and hover state for the inspector |
| `RowPressed({ id })`, `RowToggled({ id })` | Focuses/selects a layers row or toggles its tree expansion |
| `Undid()`, `Redid()` | Steps backward or forward in the page undo history |
| `PanelChosen({ panel })`, `ViewportChosen({ viewport })` | Switches the active side panel or preview viewport width |
| `DragStarted`, `DraggedOver`, `DraggedOverRegion`, `DraggedOverPage` | Starts a drag and updates the active drop target |
| `DraggedOff`, `DragDropped`, `DragCancelled` | Clears the hover target, commits the drop, or cancels |
| `PreviewChosen({ key, value })`, `PreviewCleared({ key })` | Overrides or clears a context key for conditional preview |
| `Inspected({ id, message })` | Forwards a Message to the selected node's settings form |
| `Layers.wrapper.make(...)`, `Announcer.wrapper.make(...)` | Forwards Messages for the placed tree and live region |

- **Ids are minted in a Command** (`Composition.newIds`), keeping `update` pure
  and ensuring every Operation already carries its created ids before changing
  the page.
- **An applied Operation and its undo step change together:** the Builder
  pushes the new Document onto its page history, a `foldkit-primitives/state`
  history. Consecutive edits of one prop of one node share a group, so typing a
  heading undoes as a whole.
- **A refused edit** leaves the page as it was and says why in `refused`, until
  the next edit goes through.
- **A new node is selected**, and a removed one is cleared from selection.

## The inspector is a form

Each Block's props are edited through a `foldkit-form` form made from its props
Schema, once per Block, at the first use, and the input of the action each of
its events runs through one more, once per Block, event and action. A form
edits a value as the Document stores it, so a prop drawn as an `Option` is
chosen as an id or nothing, and checks each value against its whole Schema.
The node owns its values; a form only holds what its fields show:

1. **Fill:** Node props populate the form's field drafts when selected.
2. **Decode:** On `Inspected(Changed)`, each changed key decodes through its
   field schema—valid new values apply `Op.setProp` (or `Op.setAction`), emptied
   optional keys apply `Op.unsetProp` (or omit the key), and invalid text keeps
   its draft and field error without editing the Document.

- **A change that decodes is an edit**, one `setProp` per key the Message
  changed, grouped in history like any other, so typing a word undoes as one.
  A field left alone is never written back, and typing back the value the node
  holds adds no undo step.
- **Text that does not decode** (`"abc"` for a number) stays in its field with
  the form's error, and changes nothing. A required field emptied is such
  text; an optional one emptied takes the value away.
- **A value the node refuses**, one that fits its field but not the Block (a
  check across props), is said in `refused`, and the form shows what the node
  holds again.
- **An action's input is written whole**, with only the keys its Schema names,
  so one a stored input kept from an older Schema is dropped, not refused.
- **A node changed another way** (an undo, the canvas, an agent) refills every
  field but one holding text that does not decode. Moving the selection drops
  what was held; the next node's fields fill from its props.
- `PageBuilder.inspecting(model)` is the selected node's forms and their
  Models, for a view to draw: `props`, and `on` by event. A view sends
  `Inspected({ id, form: form.key, message: form.settings.encodeMessage(message) })`;
  one for a node no longer selected, or a form it no longer draws, is ignored.
  Each form's Model is held as JSON, so a saved Builder still is.
- A prop is labelled with its Schema's `title`, else its key spaced
  (`maxItems` is "Max items"). A Block asks for a control where the Schema
  does not say, with `Block.annotate(Builder.controls({ body: Input.multiline() }))`;
  `Input.hidden()` leaves a prop out.
- A control of the application's own, backed by a Bundle (`Input.bundle`, a
  color picker), works as it does in any form, with no Builder code; send its
  Messages with `settings.control(key, message)`. The Builder runs its forms as
  functions and starts nothing, so one with Subscriptions or Resources is
  refused where the Builder is made: every Block's form is made there.

## The keyboard, the layers, and what the editor says

The Builder places two `foldkit-primitives/interaction` bundles in its Model:
`TreeNavigation` for the layers panel (`Layers`, open by default) and
`LiveAnnounce` for a live region (`Announcer`). A view attaches their
Behaviors; `foldkit-mixins-builder` does.

- **Moving keyboard focus in the layers selects the node** it lands on.
- **A removed node leaves the layers' keys nearby:** with nothing selected,
  `layers.current` moves to the node after it, else the one before, else the
  nearest holder left, rather than falling back to the first row. With focus
  in the layers, the Behavior follows it there, which selects that node.
- **`PageBuilder.commands`** is the editor's commands, one table: each has an
  `id`, a `label`, its `keys`, where a drawn Builder offers it (`placement`:
  the node's actions, the toolbar, or by key only), and `run(model)`, the
  Message it sends now, or none while it has nothing to do. A view draws the
  node's actions, the toolbar, their titles and the list of shortcuts from it,
  and `PageBuilder.keyCommand(model, key, modifiers)` is derived from it: the
  first command one of whose keys is pressed and which has something to do,
  so a command added on a built one's key runs where that one has none. The
  built table:

  | Keys | What they do to the selected node |
  | --- | --- |
  | Alt+Up, Alt+Down | move it among its siblings |
  | Alt+Left | move it out of its parent, to just after it |
  | Alt+Right | move it into the node above it, last in the first Region that takes it |
  | Mod+D | duplicate it, just after it, where its Region has room |
  | Mod+C, Mod+X | copy it; cut it |
  | Delete, Backspace | remove it |
  | Mod+Z; Mod+Shift+Z or Mod+Y | undo; redo |
  | Mod+V | paste inside it, or after it, as a new node of the copy's Block goes |
  | Enter | edit its first text in place |
  | Escape | deselect it |

  Attach `PageBuilder.keyPressed(model, key, modifiers)` to the layers panel
  and the canvas, not the whole editor, so Delete in a text box edits the
  text. It sends `KeyPressed` for every key a command binds, and `update`
  runs `keyCommand` against the Model as it is then, not as the view last drew
  it: a key pressed before the frame that draws a new selection acts on that
  selection. A bound key with nothing to do has its default held back there. A move the page refuses is refused
  as any edit is. A key's `mod` is Ctrl, or ⌘ on a Mac; `mod` and `alt` must be
  as given, and `shift` only where given, so Delete takes Shift+Delete too.
- **`Builder.make(name, { commands: built => ... })`** changes the table: another
  key for a command, one left out, one moved to the toolbar. What runs a key,
  the node's actions and the toolbar all follow it.
- **Every structural edit is announced**, such as "Moved Heading, 2 of 3 in
  Section body", a Block named by its label, and so are undo, redo, and a
  refusal, assertively. A prop edit is not: the field being typed in already
  says it.
- **What it says is its words.** `Builder.make(name, { words })` takes any of
  `EditWords` over the English ones (`editWords`): each announcement, each
  command's label, and each refusal the Builder makes itself. Words are text,
  a value a blank in them (`'Moved {label}{at}'`), as a form's and a view's
  are, so one object can hold them all. A refusal `apply` makes is worded by
  `refusal`, with blanks `{code}` and `{message}`, by default its own message; the Model's `refused` holds the
  worded text, so the live region and a view's alert say the same.

## Text edited in place

A Block's view that draws a text prop with `field(key)` (see
[`foldkit-composition`](../composition/README.md#drawing-a-page-foldkit-compositionfoldkit))
can be edited directly on the canvas:

1. **Start:** Double-clicking a field or pressing `Enter` sends `EditingAsked`,
   storing `{ id, key, initial }` in `editing` and freezing the field's text at
   `initial`.
2. **Type:** Each keystroke sends `FieldTyped`, applying `Op.setProp` inside the
   session's single undo group.
3. **Finish or cancel:** `Enter` or blurring sends `EditingCommitted`; `Escape`
   sends `EditingCancelled`, reverting that undo step.

- **Each Message names the field as the canvas marks it**, and the Builder
  checks it: text the Renderer does not draw as a field (`Renderer.fields`),
  a prop that is not text, or a field other than the one being edited is
  ignored.
- **One session is one undo step.** Beginning ends whatever group came
  before (`History.close`), so two sessions of one prop undo apart, and a
  second ask for the field being edited (a double-click inside it) begins
  nothing. Escape, or text that ends where it began, takes the step back and
  leaves nothing to redo (`History.revert`). Where another edit came between
  (the inspector, an agent), the step is no longer the last: the text is
  written back as a step of its own, and a commit writes nothing the page
  already holds, so no step is empty. A session in which nothing was typed
  writes nothing when it ends, so a field only looked at does not put back
  over another's edit the text it showed.
- **While text is edited, the keys are the text's:** `keyPressed` and
  `keyCommand` offer nothing, so Backspace deletes a letter, not the block.
- **Editing ends when its node is no longer the one selected**, as a click
  elsewhere or a removal makes it, and at an undo or a redo, which change the
  page under the field.
- The canvas freezes the field at `initial` so a redraw never rewrites the
  element under the caret; the text is read by `foldkit-primitives`'
  `EditableText`, which `foldkit-mixins-builder` attaches to the canvas.

## Copy, cut and paste

A copy is a node and all it holds, as `Composition.takeTree` takes it. It goes
in two places: the Model's `clipboard`, and the system clipboard as JSON,
`{ "format": "foldkit-composition", "tree": … }`, so a copy made in one tab
pastes in another.

- **`CopyAsked({ id })`** keeps the copy and writes it out; **`CutAsked({ id })`**
  also removes the node, as one undoable edit. A node its Region cannot do
  without is not cut, and nothing is copied.
- **`PasteAsked()`** reads the system clipboard in a Command, which answers
  `ClipboardRead({ text })`. Text read wins; the Model's copy is used only when
  the browser would not let the clipboard be read.
- **The text is untrusted.** It is decoded strictly (a key it should not have
  is refused, not dropped), checked by its own ids (`Composition.treeRefusal`),
  so a refusal names what was copied, then each node gets a newly minted id by
  `Composition.rekey`, and the tree goes in by one `insertTree`, which checks
  every node against the Catalog. Anything that does not decode or fit (text
  that is not part of a page, an unknown Block, a prop of the wrong type, a
  child it names but does not hold) is refused whole: nothing goes in, and
  `refused` says why. Text that is not part of a page, or no copy at all, is
  `builder:nothing-to-paste`; the rest are `apply`'s own codes.
- **It goes where a new node of its root's Block would** (`placeFor`): inside
  the selection when it fits there, else after it, else last among the roots,
  or, for a Block that is no root, last in the last Region with room that
  takes it, so a node cut and pasted with nothing selected comes back. Where
  it can go nowhere, it is refused before ids are minted, as
  `builder:no-place`, with the Block's label.

The announcer debounces and clears on Effect's clock through Commands named
`LiveAnnounce.read` and `LiveAnnounce.clear`. A runtime runs them beside
everything else; a test that follows each Command in turn should leave them
out, as it has no clock to wait on.

## As a form key

`PageBuilder.input` is an `Input.bundle` control:

- the key's **value** is the Document, so the key's schema validates it, such as
  `Composition.Document.check(Composition.valid(Site))`, and the form submits it;
- a Message that changes the Document is an **edit**, and one that does not,
  such as a selection, is not, so a CMS autosaves only real changes;
- **filling** the key with a stored page replaces the Document and starts undo
  over, and a stored form shown again is **settled**: no hover, no undo, no
  refusal.

`PageBuilder.inputWith(view)` is the same control drawn by another view, with
whatever inputs that view takes, given through the form view's `controls`.

Placed alone, with `Bundle.withChild`, the same Bundle is a page editor whose
parent owns the Model.

## The selection in the URL

A link that opens the editor on a Block is the Builder's selection mirrored
into the URL. The Builder owns the selection, and a selection does more than
set a field (the layers' focus moves, the rows above it open), so the URL
never writes it directly: a navigation becomes a `Selected` Message, and the
selection is read back out into the URL.

In, from the parent's own `update`, for a form key named `document` placed as
`page`:

<!-- docs-check
import { Effect, Option, Schema, Stream } from 'effect'
import { Bundle } from 'foldkit-bundle'
import { NodeId } from 'foldkit-composition'
import { defineMessageUnion } from 'foldkit/message'
import * as Navigation from 'foldkit/navigation'
import * as Subscription from 'foldkit/subscription'
import { Url } from 'foldkit/url'
import { Message as BuilderMessage } from 'foldkit-builder'
const Slot = Bundle.declare(PageForm.bundle, 'page')
const Model = Schema.Struct({ ...Slot.fields })
type Model = typeof Model.Type
const Message = defineMessageUnion({ ...Slot.cases, UrlChanged: { url: Url } })
type Message = typeof Message.Type
const Parent = Bundle.parent({ Model, Message })
const placements = Parent.assemble(Parent.at(Slot, { onOut: () => model => ({ model }) }))
-->

```ts
const blockIn = (url: Url): Option.Option<NodeId> =>
  Option.map(
    Option.filter(
      Option.fromNullOr(new URLSearchParams(Option.getOrElse(url.search, () => '')).get('block')),
      id => id !== '',
    ),
    NodeId.make,
  )

const selectFrom = (url: Url) =>
  Message.GotPageMessage({
    message: PageForm.control('document').send(
      Option.match(blockIn(url), {
        onNone: () => BuilderMessage.Deselected(),
        onSome: id => BuilderMessage.Selected({ id }),
      }),
    ),
  })

const update = placements.update((model, message) =>
  message._tag === 'UrlChanged'
    ? {
        model,
        commands: [{ name: 'SelectFromUrl', effect: Effect.succeed(selectFrom(message.url)) }],
      }
    : { model },
)
```

Out, as one of the parent's own Subscriptions, given to
`placements.subscriptions(selectionUrl)`:

```ts
const selectionUrl = Subscription.make<Model, Message>()(entry => ({
  selectionUrl: entry(
    { block: Schema.Option(Schema.String) },
    {
      modelToDependencies: model => ({
        block: PageForm.control('document').field(model.page).value.selected,
      }),
      dependenciesToStream: ({ block }) =>
        Option.match(block, {
          onNone: () => Stream.empty,
          onSome: id => Stream.fromEffect(Navigation.replaceUrl(`?block=${id}`)).pipe(Stream.drain),
        }),
    },
  ),
}))
```

The Builder refuses an id its page lacks, so a link opened before the page is
loaded selects nothing: send `selectFrom` again once the form is filled.
Nothing selected leaves the URL as it is, so that link is not lost while the
page loads. An application with other query parameters builds the URL with
them. `test/url.test.ts` runs this recipe, and the CMS example's page editor
(`examples/cms`, at `/pages`) routes this way, with the page and the Block both in
the address.

## Previewing a context

A page whose Catalog declares a `context` shows some nodes only under
conditions ([Conditions](../composition/README.md#conditions)). The Builder
keeps what the author previews the page as in `preview`, by context key,
starting from the `preview` it was made with:

```ts
Builder.make('PageBuilder', {
  catalog: Site,
  renderer: SiteRenderer,
  starters: { Section: {}, Heading: { text: 'New heading' } },
  preview: { audience: 'guest' },
})
```

The page is drawn in edit mode with `preview` as its context, so a node hidden
for it is still drawn, marked `data-composition-hidden`. Previewing changes
nothing in the page and is not an edit.

## Dragging

A pointer drag is four Messages, the facts `foldkit-primitives`' `PointerDrag`
reports. What is dragged is its `source`: a node on the page,
`{ _tag: 'Existing', id }`, or a new node of a Block, `{ _tag: 'New', block }`,
dragged from the palette.

- **`DragStarted({ source })`** puts the drag in the Model's `drag`, an
  `Option`, with `over` and `at` both none, and selects a node it drags. Nothing
  changes on the page yet. A node not on the page, or a Block with no starting
  props, starts no drag.
- **`DraggedOver({ id, zone })`** says which node the pointer is over and in
  which zone of it, `before`, `inside` or `after`; **`DraggedOff()`** that it is
  over none. The Builder works out where a drop would land, `drag.at`: before
  or after that node among its siblings, or last in the first of its Regions
  that accepts the dragged Block. Inside a node that takes nothing is after it,
  and `drag.over`'s zone says so. Where that node has no place for it, the
  nearest node holding it that does is used, before it or after it, so a
  Section dropped on a Section's last Heading lands after that Section, and
  `drag.over` names the holder. It climbs no higher than a node being dragged,
  and a drop onto a node's own place is no move, not its holder's. Each place is tried as the edit a drop would
  make (a move for a node, an insert of the Block's starting props for a new
  one), and where the page would refuse it, such as a node into itself, `at`
  is none, so a mark never promises a drop the page refuses.
- **`DraggedOverRegion({ id, region })`** says the pointer is over a node's
  empty Region, which the canvas draws as a box of its own (see Composition's
  edit mode): a drop goes last in that Region, not the first that accepts the
  Block, so a Columns' right column can be filled while its left is not.
  `drag.over` is `{ id, zone: 'inside', region }`; `region` is none on every
  other place. A Region that refuses the Block, or has no room, is weighed as
  `DraggedOver` inside the node would be.
- **`DraggedOverPage()`** says a palette tile is over the page's own space,
  over none of its nodes: an empty page, or the space below the last node.
  It lands where a press with nothing selected would put it (`placeFor`):
  last among the roots, or last in the last Region that takes it. A node
  already on the page is moved only onto another.
- **`DragDropped({ aim? })`** works the place out again, since the page may have
  changed, and moves a node there as one edit, undone and announced like a
  key's; a new node is asked for as a press on the palette asks, so it gets an
  id, is added there, and is selected. With no place, nothing changes and "Not
  moved", or "Not added", is announced. `aim` is where the pointer was when it
  let go, measured at the release (`OverNode { id, zone }`, `OverRegion { id,
  region }`, `OverPage` or `OverNothing`): the drop lands there, not where the
  last `DraggedOver` said, since the page may have scrolled under a still
  pointer after it. Absent, the place the last move gave, as a keyboard or an
  agent drives it. **`DragCancelled()`** ends the drag the same way.

A drawing marks `drag.over` only while `drag.at` is set, so the mark is where
the node will go. The keyboard's way to move a node is `keyCommand`.

## Helpers

Each helper that may have no answer returns an `Option`, as the Model's
`selected`, `hovered`, `refused` and `drag` are. The Model stores them as `null`
(`Schema.OptionFromNullOr`), so a saved Builder, such as a CMS draft, is JSON.

- `PageBuilder.placeFor(document, selected, block)` is where the palette puts a
  new node: inside the selection when a Region there accepts it, else after the
  selection, else last among the roots, or last in the last Region on the page
  with room that accepts it; none where the Block can go nowhere.
- `PageBuilder.patternAt(document, selected, pattern)` is the same for a
  pattern, by its root's Block; none for a pattern the Catalog lacks. Its use
  is one `usePattern` edit, undone as one.
- `PageBuilder.moveBy(document, id, delta)` is the Operation that moves a node
  among its siblings; none at an end.
- `PageBuilder.dropAt(document, source, target, zone)` is where a drag over
  `target` would put `dragged`; none where the page refuses it.
- `PageBuilder.keyPressed(model, key, modifiers)` is what a key on the layers
  or the canvas sends, for Foldkit's `OnKeyDownPreventDefault`: `KeyPressed`
  for a key a command binds, none for another or while text is edited.
- `PageBuilder.keyCommand(model, key, modifiers)` is the Message a shortcut
  runs in the Model given; none for a key with nothing to do there.
- `PageBuilder.replace(model, document)` and `PageBuilder.settle(model)` are what
  the form control's fill and settle do.

## Limits

- One node is selected at a time.
- The plain view is unstyled and names its panels in English; use
  [`foldkit-mixins-builder`](../mixins-builder/README.md) for the styled,
  accessible editor.
- A starting props value must encode with its Block's Schema.

## Next

- Render the accessible editor UI with slots, drag-and-drop, and inline canvas
  editing: [`foldkit-mixins-builder`](../mixins-builder/README.md).
- Define Blocks, Regions, Catalogs, and page validation rules:
  [`foldkit-composition`](../composition/README.md).
- Autosave Builder forms as drafts with revision history:
  [`foldkit-cms`](../cms/README.md).
