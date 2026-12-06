# MetaKit UI: the view core

**Status:** a design page, written 2026-12-05. It fills in sections 1, 6, 8 and 9 of [the MetaKit UI design](./metakit-ui-DESIGN.md), which the maintainer adopted the same day, and builds on [the views design](./metakit-ui-views-DESIGN.md), which holds the capability table, layout, style and the survey of other systems. It gives the detail behind workstream W7 (the MetaKit UI build plan) step 2b, [workstream W12](./metakit/workstreams/W12.md) (MetaKit core prerequisites) item 49, and verification gates G11, G21, G28, G31 and two new ones, G32 and G33 (listed under "What would prove it"). Numbered *decision rows* refer to the project's decision register. Nothing on this page is built unless it says **built**. **Probed** was compiled or measured for this page (`packages/metakit/.rdesign2/`, untracked); **measured** is a number with a source; **proposed** does not exist.

## The problem

The main design says a view is data built once, written over a machine's placement, typed by the capabilities it needs, and lowered to a template with numbered holes. That is four claims with no detail behind them: what the data is, how a view is written so that TypeScript infers it and stays fast, what lowering produces and how big it is, and what happens to the things every real interface has (a menu's open state, a list of 100,000 rows, focus, an animation, a form with errors). This page gives the detail.

Terms from the main design. A **placement** is what you get when a machine is placed: `state`, its fields as expressions, and `send`, one function per transition. A **Message** is a typed input naming a transition and carrying its payload; an **intent** is what `send.Add()` returns: a transition with its input filled by expressions, as data. A **host** is whatever draws (the DOM, a server string writer, a terminal, a headless test). A **hole** is a numbered dynamic slot in a host's static output that can change. A **capability** is a typed token declaring what a UI part is and can do (described below).

## What a view is, as data

A view is a tree of five kinds of node. A host understands the first three; the runtime handles the other two and the host never sees them.

| Node | Holds | Who reads it |
|---|---|---|
| **Term** | Its capabilities; each property as a constant or an expression; each event as an intent; children | The host |
| **Match** | An expression of a machine's named state or a tagged value; one subtree per variant | The host: it shows one case |
| **Each** | An expression of a **keyed collection** (records each identified by a unique key field); one row subtree, built once over the row's placement; optionally a visible **window** (below) | The host: it keeps one instance per key |
| **Local** | A machine and a subtree built over its placement | The runtime: it makes a **view-local root** (a machine owned by that mount, below) when the subtree mounts |
| **Region** | An ordinary function that draws, with the reads it declares | The runtime: it calls it; this is the opaque escape hatch |

Every node has a **content hash** (a hash computed from the node's data tree itself) made as MetaKit makes a definition's (W12 item 49(d)), so a template is cached by hash and two builds agree on what changed.

A **capability** is a value: a name, a Schema for its properties, a Schema for each event's payload, and its laws as text and tests. Its TypeScript type is one nominal interface. That choice matters below.

## Writing a view over a placement

Assuming `Line` is a machine with `name` and `qty` fields and `Add` and `Rename` transitions, `Ui` is the portable view vocabulary, and `Dom` is the DOM host — *proposed*; the types of this block were checked in reduced form (**probed**, `view.ts` over MetaKit's real `Machine.make` and `Transition.make`):

```ts
const LineView = ({ state, send }: Machine.Placed<typeof Line>) =>
  Ui.row({},
    Ui.text(state.name),
    Ui.text(state.qty),
    Ui.action({ label: 'Add one', onPress: send.Add() }),
    Ui.form(send.Rename, (f, form) =>
      Ui.row({}, f.name.field({ label: 'Name' }), form.submit({ label: 'Save' }))),
  )

const line = Machine.place(Line)
const view = Ui.column({}, Ui.each(line, row => LineView(row)))
Dom.mount(view, document.body)
```

A view is a plain function from a placement to a node. The parameter's type, `Machine.Placed<typeof Line>`, is the only annotation, and it is one a function parameter needs in any TypeScript. Everything else is inferred: what the view requires of a host, the input each `send` takes, the handles a form gives.

What the probe showed, each as an error on its own line: a `send` with a missing, wrong or mistyped input; a transition the machine lacks; a field the state lacks; a form handle for a field the input lacks; a `Ui.match` with a case missing, and a case reading a field its variant does not hold; a mount on a host that lacks a capability, naming it.

### The type-check budget

The risk the main design names is that a tree of many machines makes the editor slow. The design keeps three things small on purpose.

- **A view's type is a union of capabilities, not a picture of its tree.** `Ui.row(…)` returns `View<Layout | Text | Pressable>`. However many children a view has, its type has at most as many members as there are capabilities, about twenty. Nesting adds nothing.
- **A placement's type is computed once per machine.** `Machine.Placed<typeof Line>` is one alias applied to one argument, which TypeScript caches.
- **A parent sees a child as one named type.** `LineView(row)` is a call whose result is `View<…>`. The parent's type does not contain the child's fields.

**Measured** for this page (`scale-gen.mjs`; TypeScript 7.0.2; one run each, on a machine other sessions were using; the run of 400 machines alone also reported one error in a source file another session was editing). Each fixture is one file of *n* machines of five fields and two transitions. The second column adds a view over each machine's placement, with a form, mounted in groups of ten that are nested twelve columns deep.

| Machines | Instantiations, machines only | With views | Check time, machines only | With views |
|---|---|---|---|---|
| 50 | 331,568 | 346,375 | 0.52 s | 0.53 s |
| 100 | 412,218 | 440,490 | 0.87 s | 1.00 s |
| 200 | 573,518 | 628,825 | 1.52 s | 2.00 s |
| 400 | 896,070 | 1,003,833 | 3.68 s | 5.37 s |

Read by differences: a machine costs 1,613 type instantiations at every size. A view over it costs about 270 more, also at every size (269, 270 and 262 between successive rows). So by the count of instantiations, the view layer adds a sixth to a machine's own cost and the cost per placed machine is flat from 50 to 400, twelve levels deep.

Check time is not flat: the views' share grows from about 0.1 s at 100 to 1.7 s at 400. Instantiations do not explain it. One file of 400 machines and one mount of forty groups is not how an application is laid out, and each figure is a single run, so this is a caution and not a finding. The gate measures both.

**Gate G32, types stay flat** (new). On generated fixtures of 50, 100, 200 and 400 placed machines, one module per machine, written against the real constructors: instantiations per added machine within a tenth of constant; check time per added machine within a quarter of constant, as the median of five runs; and a completion request at the deepest view answered in under 200 ms by the language server. It blocks cut B (the second incremental cut of the shopping-cart vertical slice in workstream W7), because a view layer that makes the editor slow has failed whatever else it does.

What the probe does not cover: `states` on `Machine.make` and a placement narrowed to one state, which are being built; a list over a machine placed inside a state; and the real `Ui`, which has more capabilities and properties than the six builders probed.

## Lowering: what a view becomes

`View.plan(view)` is a pure function from a view to three tables. Each is data.

- **The template.** The host's static output with holes. For HTML: one string of markup per row template and per case, and for each hole its number, its kind (text, an attribute, a property, a class, a style property, an event) and where it is, as a walk of child positions from the template's root.
- **The binding plan.** For each hole that shows a value: the expression, its reads (from MetaKit's **footprints**, the static sets of state paths read or written), and its scope: the root, a row of a given list, or a case of a given match. Within a row template the bindings are indexed by the field they read, once for the template.
- **The event plan.** For each control: the event, the intent (the transition by hash, and each input field as an expression over the model, the row and the event's payload), and the hole that shows whether its guard holds.

Three things are derived from the tables and not written by anyone: a control is disabled when its intent's guard is false (a binding like any other); a control's form with no script (main design, section 9); and the **semantic tree** (the role, name, state and intent tree) a test or an agent reads.

### What runs on each kind of page

The same tables run three ways (main design, section 6). Interpreted, the host walks them. Prepared, each expression is a closure made at start. Emitted, the build prints modules:

- one **listener**, which finds a pressed element's event-plan entry and imports its chunk;
- per Message, one **chunk**: the **lowered step** (the transition compiled to a plain function by `Compile.transition`, **built**), the predicates for its input, and one assignment per hole its **commit program** (the precomputed post-step update list; see [change plans](./metakit-ui-change-DESIGN.md)) can change. An assignment is an expression lowered by `Compile.expr` (**built**) and a write to a node: `holes[3].data = state.qty`.

A row instance on the DOM host is its cloned markup and one array of references to its holes. There is no object per binding.

### The byte budget for gate G28

G28 compares whole applications, and today only the steps exist. So the view has a budget, which is the difference (**measured**, W12 item 13, all Brotli).

| | Step alone | Solid, whole | Left for the view to beat Solid | Marko 6, whole | Left to beat Marko 6 |
|---|---|---|---|---|---|
| Counter | 1,016 B | 2,831 B | 1,815 B | 1,784 B | 768 B |
| Cart, list held as an array | 1,713 B | 4,730 B | 3,017 B | 2,807 B | 1,094 B |
| Cart, list held as a keyed table | 3,818 B | 4,730 B | 912 B | 2,807 B | none: the step alone is larger |

"The view" here is everything a page needs beyond the step: the listener, the event plan, the template where it is script, and the assignments.

Two things this says plainly. Beating Solid on the counter and the array cart looks reachable: a listener and a handful of assignments in under 1.8 kB and 3 kB. Beating Marko 6 on the keyed cart is not possible at the keyed step's present size, whatever the view weighs.

**So the plan chooses how a keyed list is held on a page** (*proposed*). A keyed list is held as a table so that a write to one row among 100,000 copies nothing. A cart of at most 99 lines does not need that. Where a keyed list's Schema declares a greatest length (`Schema.isMaxLength(n)`, which W12 item 42 already reads) and that length is small, the emitted page holds it as a plain array and its step is the 1,713-byte kind. The author writes `Arr.keyed` either way. The choice is a pass over the plan, held equal to the reference evaluator by the agreement test (gate G3) like every other. The threshold is set by measurement in G28, not here.

## State that belongs to a piece of the screen

Decision row 148 decided that a menu's open state is a **view-local root**: a machine placed by a view for as long as that part of the view is mounted. The detail (assuming `Menu` is a machine with `Closed` and `Open` states, and `Expr` is MetaKit's typed expression wrapper):

*proposed*; the typing of `Ui.local` was **probed**:

```ts
const MoreMenu = (items: Expr<ReadonlyArray<Item>>) =>
  Ui.local(Menu, menu =>
    Ui.match(menu.state, {
      Closed: () => Ui.action({ label: 'More', onPress: menu.send.Open() }),
      Open: open => Ui.column({}, /* the items, with open.highlighted */),
    }))
```

- **Declaration.** `Ui.local(machine, placed => view)`. The machine is an ordinary machine with a `start`. Facts it needs from the application are its declared reads (W12 item 45), supplied here as expressions.
- **Identity.** One root per mounted instance of the `Local` node: its position in the template, and the keys of the rows it sits under. Reordering a keyed list moves the instance and keeps its root. Removing the row, or leaving the case of a match it sits in, ends it.
- **Reading.** A binding may read a view-local root and the application's model in one expression. A transition of the application may not read a view-local root. When the application needs a fact from one, the fact is an input of an intent, evaluated when the event arrives: `send.Choose({ id: open.highlighted })`.
- **Writing.** Its own transitions, through its own `send`. A commit to a view-local root is a commit like any other: a step, a change, the bindings that read it. It has its own revision and is not part of the application's sequence.
- **Out of the Schema, and still inspectable.** It adds no field to the application's Schema and no entry to its journal, because it lives in a table the runtime keeps beside the model, keyed by identity. The tools list it under the view that mounted it, with its machine, state and transitions, and its commits appear in the inspection stream marked with its root (see [devtools](./metakit-ui-devtools-DESIGN.md)).
- **On the server and on resume.** It is rendered at its `start` and is not in the **envelope** (the serialized state JSON a server sends in the page for resume). With no script it does not exist: the widget lowers to an element that works alone (`<details>`), or the build lists it as script only.

## A list that declares its window

Decision row 149 says a large list declares its window. The detail, in one idea: **the window is a machine, and where it is placed decides who can see it.**

*proposed*:

```ts
Ui.each(open.state.lines, row => LineView(row), { window: Ui.window({ rowSize: 44, overscan: 8 }) })
```

`Ui.window` is a small machine whose state is the first visible position and how many are visible, with one transition, `Moved`. The host sends `Moved` when scrolling crosses a row's edge, at most once a frame. The list mounts instances only for positions in the window plus the **overscan** (extra rows mounted just outside the viewport to keep scrolling smooth), and gives the host the total size so the scrollbar is right.

- **By default the window is a view-local root.** The application never sees it, and it costs the application's journal nothing.
- **When the window decides what is fetched, place the same machine in the application's model** and hand its placement to the list: `{ window: open.window }`. Now the **demand** (the derived set of active server reads and effects) reads the window, and a server query takes its range. Nothing else changes.

Reading rows by position needs the keyed table to find the row at an index without walking. **Built**: MetaKit's keyed table (`keyedTable.ts`) keeps a size per subtree and has `entryAt` and `rankOf`, so a window of *k* rows from position *i* costs a logarithm and *k*. A window over a kept, filtered or sorted collection needs the same of that collection, which is on W12 item 24.

Rows of unequal size, a sticky header and scrolling to a key are the host's, and are not in the first **slice** (the initial shopping-cart vertical slice).

## Memory for each mounted row

A mounted row holds: its markup; one array of hole references; one entry in the list's table from key to instance; and one view-local root for each `Local` node in the row template, if any. No binding object, no subscription, no closure per row. Rows outside the window hold nothing.

The number is unmeasured. Gate G15 (the memory and cost benchmark gate on [the change page](./metakit-ui-change-DESIGN.md)) records bytes per mounted row on the 1,000-row cart, beside Solid's.

## When the screen is written

A commit marks holes; it does not write them. Marked holes are written once, in a microtask after the task that committed. So several commits in one task (a socket delivering ten messages) give one write per hole, with the last value, and a test that awaits a microtask sees a settled screen. This is how "one paint shows one commit" is kept without a frame of delay on a press.

## Focus

Focus is host state (main design, section 1). Four things about it need a rule, and each is one already in the design.

- **Moving focus after a change** is a binding whose target is the host's focus: `Ui.focusWhen(condition, ref)`, where `ref` is a value made by `Ui.ref()` and attached to a term. When the condition becomes true in a live commit, the host focuses that term. It fires on the change and not on the value, so a replay, a resume and time travel do not move focus. Opening a dialog focuses its first field this way.
- **Keeping focus when a list reorders.** A keyed row's instance is moved, not made again, so the focused element is the same element.
- **Roving focus, a focus trap, a list box's active option** are view-local roots: a machine holds which item is active, and the `Focusable` capability's `tabStop` property is an expression over it.
- **With no script**, focus after a post is the browser's. The server marks the first field in error with `autofocus`.

## Animation

A running animation is host state. What a view declares is data on a term, each naming the theme's motion tokens (`docs/agents/styling.md`), which already go to zero under reduced motion.

- **A property that animates when it changes**: the property is a binding, and the term says the property transitions. On the DOM this is a CSS transition; the runtime writes the new value once.
- **Enter and exit.** A term may name an enter and an exit. Exit is the one case that needs the host to hold something the model no longer has: the instance of a removed row is kept, inert, with its last values and no intents, until its exit ends.
- **A keyed row that moves** may animate from its old place to its new one. The host measures and animates; the model commits once.
- **A gesture** (a drag, a spring) runs in the host and ends in one intent.

No animation commits per frame. In the first slice only the first of these is built, as a pass-through to CSS.

## Forms

The main design says a form is an intent's input, laid out. What that leaves open is where a half-typed value lives, where errors come from, and what the page looks like after a refused post with no script.

### Where the draft lives

By default, in the host. The inputs hold their own text as a caret holds its position, nothing commits per keystroke, and the values are read into the intent's input when the form is submitted. That is exactly what a form does with no script, so the scripted and the posted form are one path.

When a view **reads** a field's draft (`f.qty.value`, for a live preview or a field that depends on another), that field becomes part of a **draft root**: a view-local root whose machine is derived from the intent's input Schema, with each field possibly absent and one transition per field. Nothing is declared. The plan sees the read and makes the root; a form no view reads into has none. (**Probed**: a form's handles are typed from the input, one per field, and a handle for a field the input lacks is a type error.)

### Where errors come from

Three sources, and one way of showing them.

1. **The input Schema's checks**, per field. W12 item 28's Schema-check table already gives each of Effect's checks as a term or a named refusal. A check on `qty` that fails is an error at `qty`.
2. **The transition's guard.** W12 item 50's explanation gives each part of a guard that is false, with the places it read. A part that reads only input fields is an error at those fields. A part that reads the model (`qty` is at most the stock) is an error of the form, shown with the values it read.
3. **The authority's refusal**, when the intent goes to a server. A refusal is a typed value with the same explanation, and maps the same way.

`f.qty.errors` is an expression: a list of issues, each naming the check or the part of the guard by value and carrying its message. A message comes from the Schema's own annotation (decision row 128) or from a label on the guard's part. That label is an ask of MetaKit: a part of a guard that carries text for people, which no reader but an explanation looks at. It is recorded in workstream W7 step 4 for W12 item 50, whose file is being built by another session.

When errors show is a property of the field: after it loses focus, or after a submit. That is host state for an uncontrolled field and a field of the draft root for a controlled one.

### Submitting

`form.submit` is a control whose intent is the form's. It is disabled when the guard is known false from what is typed so far, which is `Machine.intent(…).can(partial)` (**built**): it answers enabled, disabled or not yet decided. For an intent whose authority is a server, `f.pending` is true while the intent is in the pending list (unacknowledged intents sent to the server), and a second press sends the same retry id.

### With no script

A posted form is decoded by `Machine.messages` (**built**, W12 item 52(a)) and stepped. If it is refused, the server renders the same page with the form's draft root installed from the post: the values the user typed, and the explanation. So the fields keep their text, each error is beside its field, and the first field in error has focus. The HTML constraints (`required`, `min`, `max`, `pattern`, `maxlength`) are printed from the checks that have one; a check with no HTML form is checked by the server only.

**Gate G33, a form is its intent** (new). On the cart's `AddLine` form: an input the Schema refuses and one the guard refuses each show an error beside the right field, with script and with script disabled, from one view and no code written for either case; a required field with no control is refused where the view is built; a submit while the intent is pending sends the same id.

## What MetaKit must provide

| Need | W12 item |
|---|---|
| `Machine.place` and `Machine.Placed`; an intent as a value with reads | W12 items 39(a), (b), 49(a) |
| An event's payload as an environment | W12 item 49(b) |
| An intent's input as typed handles with its checks | W12 items 49(c), 28 |
| A content hash for a capability and a view node | W12 item 49(d) |
| Formatting operations | W12 item 49(e) |
| An explanation of a guard by part, with places; a label on a part | W12 item 50(a) |
| A keyed list held as an array where its bound is small | W12 items 13, 42 |
| The fixture of many machines that gate G32 measures | W12 item 39(f) |
| A row by position in a kept collection | W12 item 24 |

## What would prove it

- **G11, authoring, and G18, no cast.** The counter and the cart compile as written, with no annotation but a view function's parameter.
- **G32, types stay flat.** Above.
- **G21, two vocabularies.** One cart row view, on the DOM and as a terminal text plan, with the same Messages.
- **G28, small by a function.** The emitted counter and cart, whole, in Brotli, with every module named, against Solid and Marko 6, with the budget table above as the bar for each.
- **G31, a view-local root.** A menu has named states, appears in the tools, adds no field and no journal entry, survives a reorder of its row and is gone when its row is.
- **G33, a form is its intent.** Above.

## What is not known

- Whether the real `Ui`, with twenty capabilities and their properties, keeps the instantiation count the probe's six builders gave.
- Whether check time stays linear when machines are in separate modules. The one-file fixture did not.
- The size of the view's part of a page. The budget is known; nothing has been emitted.
- Whether a draft root made from a read is clear to an author, or surprising. It is one idea in place of a flag; a build will show which it feels like.
- Exit animations with a view-local root inside the leaving row: the root's lifetime is then longer than its row's.
