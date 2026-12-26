# MetaKit UI views: capabilities, events and vocabularies

**Status:** a design for the maintainer, written 2026-12-05 by a delegated session, revised 2026-12-06 after the first design review ([`design-review-metakit-ui-2026-12-06.md`](./metakit/probes/design-review-metakit-ui-2026-12-06.md); log [`design-revision-2026-12-06.md`](./metakit/probes/design-revision-2026-12-06.md)), revised 2026-12-06 after the second design review ([`design-review-2-metakit-ui-2026-12-06.md`](./metakit/probes/design-review-2-metakit-ui-2026-12-06.md); log [`design-revision-2-2026-12-06.md`](./metakit/probes/design-revision-2-2026-12-06.md)), and **revised 2026-12-07 after the third design review** ([`design-review-3-metakit-ui-2026-12-06.md`](./metakit/probes/design-review-3-metakit-ui-2026-12-06.md); log [`design-revision-3-2026-12-07.md`](./metakit/probes/design-revision-3-2026-12-07.md)). Changes in the third revision (decision row 193): replaced the unbound `Cap` type variable inside `View<Roots, R>` with an opaque branded `RefineNode<Roots, R>` constructed solely via constrained `Ui.refine` (verified in `packages/metakit/.rrevision3/probe-local.ts`). Adopted in [the MetaKit UI design](./metakit-ui-DESIGN.md) as amended by decision rows 149, 161, 166, 182, 190, and 193. This page owns the capability table, layout, style, accessibility, host interpreters, and the survey of other systems; [the view core page](./metakit-ui-view-core-DESIGN.md) is the canonical specification of node shapes, `View<Roots, R>`, `Ui.each`, `Ui.form`, `Ui.local`, `Ui.window`, and `mount`. Nothing here is built unless marked **built**. A block headed *designed* / *proposed* is API that does not exist; *probed* was type-checked in `packages/metakit/.rviews/` (and `.rrevision3/probe-local.ts` for row 193).

**How to read the claims.** As in the sketch: **built** means the code is in this repository; **designed** means written down, not built; **proposed** means this page proposes it; **probed** means a small type-level experiment for this page passed.

## The problem

You write a screen once and want it on the web, on the server as HTML, in a terminal, natively, in a headless test, and in front of an AI agent. Today a view in this repository is written with Foldkit's `h` builder, which builds HTML: `h.div`, `h.button`, `h.Role('tab')`, `h.DataAttribute('state', 'open')`. Everything that knows what the button *is* (pressable, focusable, named "Add", disabled when stock runs out) is written as HTML attributes. A terminal cannot read an `aria-pressed` string, and an agent reads it only by scraping.

Every cross-platform UI system answers this the same way: a small set of boxes with typed properties (a container that lays out children, a text, a pressable thing, a text input, a scroll area, an image), and a renderer per platform that turns the boxes into that platform's widgets. React Native, Expo UI, Exact, Lynx, Ink, Flutter, SwiftUI and Compose differ in surface and agree in substance.

This repository already has the parts to do it better than they do. `packages/mixins` has **capabilities**, typed tokens that say what a part of a view can do (`Capability.Interactive`, `Focusable`, `TextInput`), and **event tokens** (`Event.Press`, `Event.Input`). A Slot declares which capability it has and which events it publishes; a Behavior that needs a capability is refused on a Slot without it (**built**, `packages/mixins/src/behavior.ts`). That is half of a renderer-agnostic view language. What is missing is the other half: capabilities that carry typed properties and typed event payloads, nodes built from them, and renderers that interpret them.

## The idea in one paragraph

A view is a tree of **terms**. A term is made of **capabilities**: what the node is and what it can do (lays out children, shows text, can be pressed, takes text, scrolls, shows an image, can take focus, carries a semantic role). Each capability brings typed properties and typed **events**, and each event is answered by an intent (`send.Add()`), never by a host event object. A **renderer** (here called a host) is an interpreter of capabilities: it says which capabilities it provides and how it draws each one. A **vocabulary** is a set of builders that make terms: the portable vocabulary `Ui` (`Ui.action`, `Ui.text`, `Ui.field`) and the HTML vocabulary `h` (`h.button`, `h.div`) are two vocabularies over the same node and event model. The view's type records the capabilities it uses, so a view that uses an HTML-only term cannot be handed to a terminal, and a view written only in `Ui` can be handed to any host that provides its capabilities. Both vocabularies attach to the same placed machine, and both can appear in one view.

## What changes from the sketch

The sketch types a view as `View<Env, V extends Vocabulary>` and writes that "a tag, its properties and its events come from a vocabulary `V`". This design makes two changes (decision rows 149, 166): **the view's second type parameter is the set of capabilities `R` it requires (not the vocabulary it was written in), and its first type parameter is `Roots`, the flat union of nominal root tokens it reads or targets** (checked at `mount` with near-zero TypeScript cost). The six canonical node kinds (`Term`, `Match`, `Each`, `Refine`, `Local`, `Region`) are specified in full on [the view core page](./metakit-ui-view-core-DESIGN.md).

*designed* (decision rows 149, 161, 166, 182, 193; `RefineNode` existential encoding **probed** in `.rrevision3/probe-local.ts`):

```ts
declare const RefineBrand: unique symbol

/** Opaque existential node sealing `Cap`; constructed solely via `Ui.refine<Roots1, Roots2, R, Cap>(portable, when, refined)`. */
interface RefineNode<out Roots extends RootToken, out R extends Capability.Any> {
  readonly _tag: 'Refine'
  readonly portable: View<Roots, R>
  readonly [RefineBrand]: true
}

type View<Roots extends RootToken, R extends Capability.Any> =
  | { _tag: 'Term'; caps: ReadonlyArray<R>; props: Props<Roots, R>; on: ReadonlyArray<EventBinding<Roots, R>>; slot: Option<SlotRef>; children: ReadonlyArray<View<Roots, R>> }
  | { _tag: 'Match'; on: Expr<Roots, Tagged>; cases: Record<TagOf<Tagged>, View<Roots, R>> }
  | { _tag: 'Each'; rows: PlacedEach<Row> | Expr<Roots, KeyedRows<Row>>; row: View<Roots, R>; window?: WindowSpec }
  | RefineNode<Roots, R>
  | { _tag: 'Local'; machine: AnyMachine; needs?: NeedsMap<Roots>; body: View<Roots, R> }
  | { _tag: 'Region'; reads: ReadonlyArray<Expr<Roots>>; draw: Draw<R> }
```

Why: a vocabulary parameter answers "which builder namespace made this", and that is not the question a host asks. A host asks "can I draw everything in it". With the vocabulary as the parameter:

- a view that mixes one HTML-only node into a portable tree has no type (it is neither `Ui` nor `Html`), so the only escape is a second view, which is what Effect UI ended up with ([direction.md](../direction.md), "How Effect UI does it": "In practice a second target means a second view");
- a portable vocabulary has to be the intersection of every host, which is the "least every target can do" risk the direction names;
- a host that can draw a superset of `Ui` must be declared to accept `Ui` by name, and `#637` already says "a nominal Context service for the complete vocabulary cannot automatically be satisfied by a different service containing a superset".

With the capability set as the parameter, all three are ordinary set inclusion. It is Effect's own shape: an `Effect<A, E, R>` records the services it needs in `R`, a `Layer` provides them, and running with one missing is a type error. Here `R` is the capabilities a view needs and a host provides them. `#637` names the rule: "requirements up, implementations down". A vocabulary is still a real thing (a set of tags, each a fixed bundle of capabilities with typed props and a children rule), it is just not a type parameter of the node.

## Capabilities: what a node is and can do

A capability is a typed token, defined once and referred to by value. The built token (`packages/mixins/src/capability.ts`) is a name and a list of parents. This design gives it four more things and takes two away.

*proposed*

```ts
const Pressable = Capability.make({
  extends: [Focusable],
  props: { disabled: Schema.optional(Schema.Boolean) },
  events: { press: Schema.Struct({}) },
  laws: [Law.disabledDoesNotEmit(Pressable.events.press)],
  meets: [A11y.Activation],
})
```

- **Props**: a Schema per property. The view writes each as a static value or a MetaKit expression, so it becomes a binding (sketch, "What a view is made of").
- **Events**: a Schema per event, which is the payload a handler sees, as expressions (below).
- **Laws**: properties every host must keep, checked by the conformance suite across hosts. `#637` gives the first: "a disabled control does not activate".
- **Obligations met**: the accessibility obligations (`A11y.Activation`, `A11y.Name`, `A11y.FocusStrategy`, built in `packages/mixins/src/a11y.ts`) the capability discharges, so `A11y.conform` reads them from the term rather than from a hand-written `provides` list.

Taken away:

- **The global registry and the raw string.** Today a capability is found by name in a process-wide map, and a Slot accepts `capability: 'Focusable'` as a string. Both break plan rule 22 and are open in `#634`. A capability is compared by identity; two copies of the package agree by content hash, which the MetaKit plan already gives every definition (a hash per node, decided 2026-12-04).
- **Names as the type.** Today `Capability<Name, Extends>` is keyed by its name string at the type level. Here the type is the token's own type, so two capabilities that happen to share a name are different.

### The capability set

Derived from the survey: what every system has, and nothing a terminal or a native host cannot honour. The names say what the node can do, not what it looks like.

| Capability | Props (typed) | Events (payload) | Every system agrees because |
|---|---|---|---|
| `Layout` | `axis`, `gap`, `align`, `justify`, `padding`, `size`, `wrap` | none | RN `View`, Expo UI `Row`/`Column`, Exact `row`/`column`, Ink `Box`, Lynx `view`, SwiftUI stacks, Compose `Row`/`Column`, elm-ui `row`/`column` |
| `Text` | `value`, `role` (a type role token), `lines` (clamp), `wrap` | none | RN `Text`, Ink `Text`, Lynx `text`; all restrict what may sit inside a text |
| `Pressable` | `disabled` | `press: {}` | RN `Pressable`, Expo UI `Button.onPress`, Exact `button press=` |
| `Focusable` | `order` (a typed reference, not a number) | `focus: {}`, `blur: {}` | Exact `focus`/`blur`, Ink `useFocus`, every native toolkit |
| `TextEntry` | `value`, `kind` (`text`, `email`, `number`, `password`, `search`), `placeholder`, `required`, `multiline` | `input: { value }`, `change: { value }` | RN `TextInput`, Expo UI `TextInput`, Exact `input`/`textarea` with `input=` and `change=` |
| `Toggleable` | `checked` | `change: { checked }` | Expo UI `Checkbox`/`Switch`, Exact checkbox/switch inputs |
| `Choosing` | `options` (a keyed collection), `selected` | `change: { key }` | Expo UI `Picker`, Exact `select`/`option` |
| `Scrollable` | `direction` (`vertical`, `horizontal`, `both`) | `scroll: { offset }`, `reachEnd: {}` | RN `ScrollView`, Expo UI `ScrollView`, Lynx `scroll-view`, Exact `reachend` |
| `Picture` | `source`, `alt` or `decorative` (one is required) | `load: {}`, `error: {}` | RN `Image`, Lynx `image`, Exact `image` |
| `Navigates` | `to` (a route value) | none of its own; pressing it navigates | `<a href>`, Exact routes, native navigation |
| `Submits` | bound intent (via `Ui.form(intent, (f, form) => ...)`, rows 149, 166, 182) | none of its own; submitting dispatches the bound intent with typed field handles `f` | Exact forms, HTML `<form>` |
| `Keyed` | `rows`, `key` | `refresh: {}` | Exact `list` with `virtualized`, Expo UI `List`, `h.keyed` here |
| `Semantic` | `role`, `level`, `region`, `live`, `label`, `describedBy` | none | ARIA, Compose semantics, Flutter `Semantics`, elm-ui `Element.Region` |
| `Keys` | `bindings` (typed key names) | `key: { key, modifiers }` | Exact `key` and `keyup`, Ink `useInput`, every desktop toolkit |

`Semantic` is on every term, not a separate wrapper. Flutter's `Semantics` widget and Compose's semantics tree are separate trees beside the drawing ([Flutter `Semantics`](https://api.flutter.dev/flutter/widgets/Semantics-class.html), [Compose semantics](https://developer.android.com/develop/ui/compose/accessibility/semantics)), and both have to be written by hand for custom parts: Compose says custom low-level composables "have to manually provide" semantics. Here a term's role comes from its capabilities (a `Pressable` without `Navigates` is a button), so a custom part has semantics unless it says otherwise.

**Disjoint capability props (decision row 166).** Every capability in the portable set uses disjoint property names (`Scrollable.direction` rather than `Layout.axis`), and composing two capabilities that declare the same property name with incompatible Schemas on one tag throws at definition time. This prevents silent intersection to `never` when tags combine capabilities.

Host-specific capabilities exist beside these and are ordinary capabilities: `Html.Element` (a DOM element, with the full attribute set), `Terminal.Cell` (character-cell drawing), `Native.View<Platform>` (a native view type), `Canvas` (immediate drawing). Using one puts it in the view's type.

### Layout: rows, columns, layers and a grid, with a size model

**Decision: stack and grid primitives with typed attributes. Flexbox and constraints are how hosts implement them, not what authors write.**

The three candidates:

- **Flex properties as the authoring surface** (React Native, Ink, Lynx). The same names mean different things on different hosts: React Native's `flexDirection` defaults to `column`, `alignContent` to `flex-start` and `flexShrink` to `0`, against `row`, `stretch` and `1` on the web ([React Native, Layout with Flexbox](https://reactnative.dev/docs/flexbox)); Lynx documents that `overflow: scroll` on a `view` does not scroll and that `min-content` is treated as `0px` when shrinking ([Lynx docs](https://lynxjs.org/llms-full.txt)). Exact goes the other way and accepts CSS names and values natively, refusing React Native's aliases ([Contract for humans](https://raw.githubusercontent.com/expo/exact/main/docs/contract-for-humans.md)), which works because it ships its own layout engine on every native host (a patched Taffy, [Exact README](https://raw.githubusercontent.com/expo/exact/main/README.md)). Either way, the author learns a host's layout algorithm.
- **Constraints** (Flutter: "Constraints go down. Sizes go up. Parent sets position", [Flutter layout constraints](https://docs.flutter.dev/ui/layout/constraints)). This is a layout *algorithm*. Exposing it means every host must run Flutter's, and its own documentation needs a long page of surprises (a 100×100 box in a screen-sized parent fills the screen).
- **Stacks and grid with attributes** (elm-ui, SwiftUI, Compose, Expo UI's universal components). elm-ui's `row`, `column` and `el` take typed attributes, with "padding is the distance between the outer edge and the content, and spacing is the space between children" ([elm-ui source](https://raw.githubusercontent.com/mdgriffith/elm-ui/master/src/Element.elm)). Expo UI's universal `Row` takes `spacing` and `alignment` and is SwiftUI's `HStack` on iOS, Compose's `Row` on Android and a flex `View` on the web ([Expo UI Row](https://docs.expo.dev/versions/unversioned/sdk/ui/universal/row.md)).

The third is the one every host can honour, and it is the one a reader can predict. So `Layout` has:

- `axis`: `row`, `column` or `layer` (children on top of each other: SwiftUI's `ZStack`, Compose's `Box`). `Ui.row`, `Ui.column` and `Ui.layer` are the builders.
- `gap` and `padding`: space tokens only (`space.md`), never a number. No margin: space between siblings is the parent's `gap`, which is also why Compose has no margin modifier ([Compose modifiers](https://developer.android.com/develop/ui/compose/modifiers)).
- `align` (cross axis) and `justify` (main axis): a closed set (`start`, `center`, `end`, `stretch`; `between` for `justify`).
- `size` per axis: `hug` (as large as the content), `fill` (take the free space), `fill(n)` (a share, elm-ui's `fillPortion`, Compose's `weight`), or a size token. These four cover what flex-grow, flex-basis and width percentages are used for, with no shrink rules to learn.
- `wrap`: on or off, for a row of chips.

`Ui.grid` (columns as a list of sizes, a gap) is the fifth builder; it is in every web layout and in Taffy, which "implements CSS Block, Flexbox and Grid" ([Taffy](https://github.com/DioxusLabs/taffy)), and Taffy also drives terminal layout in iocraft. It is not in the first slice.

Hosts implement these: the DOM host writes flex and grid CSS, a native host or the terminal host runs Taffy (as Exact does on native), a headless host computes nothing. A layout the attributes cannot say (a sticky header, a container query, a masonry wall) is an HTML-only term or a `Style` piece on a Slot, visibly host-specific.

### Text and typography

- **Text is a leaf.** A `Ui.text` holds a string, an expression, or spans (`Ui.span` with a role or emphasis). Nothing else sits inside it. Ink allows only text and nested `Text` inside `Text` ([Ink](https://github.com/vadimdemedes/ink)); Lynx forbids text directly in a `view` ([Lynx docs](https://lynxjs.org/llms-full.txt)); react-native-web had to document that nested text inherits styles only while no `View` interrupts the chain ([react-native-web Text](https://necolas.github.io/react-native-web/docs/text/)). Here the children rule of each tag is in its type, so a row inside a text is a type error on the line.
- **A bare string child is text.** `Ui.column({}, 'Total')` is `Ui.column({}, Ui.text('Total'))`, for brevity; Exact refuses "several bare texts" in one place ([Contract for humans](https://raw.githubusercontent.com/expo/exact/main/docs/contract-for-humans.md)), and so does this: a container's children rule takes strings only where the result reads as one line.
- **Type by role, not by size.** `role` is a token of the theme's existing `type` group (`display`, `title`, `subtitle`, body, label, code), which already carries a size and a leading per role and a compact form (`packages/mixins/src/theme/tokens.ts`). A terminal maps roles to weight and colour; a native host to its dynamic-type styles.
- **Numbers and dates reach text through a formatting operation** (`Num.format(total, currency)`), supplied by the host's Layer, as the sketch proposes.

### Style: tokens, Slots and the theme pipeline

The project's rule is that styling reaches only Slots, through one pipeline: `tokens -> ref -> pieces -> slots -> sheet` ([`docs/agents/styling.md`](../agents/styling.md)). It stays, and the design splits it in two at the point where it becomes host-specific.

- **Tokens and `ref` are portable.** `Theme.ref(theme).space.md` is a typed reference to a token (a name the theme lacks is a type error). Today it evaluates to the string `var(--fk-space-md)` (`packages/mixins/src/theme/core.ts`), which only a browser can read. **Proposed:** `ref` returns a token value (`{ group, name }`) that the DOM host prints as that `var()`, and that a native or terminal host resolves against the theme's computed values. That needs the theme to be evaluable to plain values outside CSS. The palette already derives colours from knobs in TypeScript (`oklch.ts`, `gamut.ts`); the scales are written as CSS `calc()` over knob variables, so they need a second, numeric reading. That is the one real cost on the style side.
- **Layout attributes are on the term**, as tokens: `gap`, `padding`, `align`, `size`. They are layout facts that every host must honour, like elm-ui's attributes.
- **Everything visual goes through a Slot.** Colour, border, radius, shadow and type role are style, and style reaches only Slots. A term names its Slot by reference: `Ui.action({ slot: CardSlots.primary, … })`. A recipe selects per Slot (`Style.recipeFor(Slots)`, **built**), and its pieces are written once as portable style values (fill, stroke, radius, role, each a token). The DOM host compiles a recipe into the layered sheet exactly as today. Another host compiles the same pieces into its own styles (a terminal: nearest colour and bold; a native host: its view properties). Pieces that only CSS can say (a selector, a pseudo-state, `Style.global`) are typed as `Html.Element` pieces and are dropped from the type of a portable recipe.
- **State reaches style from typed props, not from data attributes.** The packages write `h.DataAttribute` 464 times, mostly to let CSS see a state (`data-state="open"`). Here a Slot's state is its term's props (`checked`, `expanded`, `disabled`, `pressed`), and `Style.states` reads them by reference. The DOM host writes the attribute; no view writes the string.

This is what `Style.forCapability` already hints at (**built**: one piece for every Slot a capability fits): style keyed by what a part can do.

### Accessibility is the capability set, read aloud

Every capability fixes what assistive technology hears, so accessibility is not a second set of props to remember.

- **Role** comes from the capabilities: `Pressable` is a button, `Pressable + Navigates` a link, `Toggleable` a checkbox or a switch (by `Semantic.role`), `TextEntry` a text field, `Choosing` a list box or a menu. `Semantic.role` can refine within what the capabilities allow (a `Toggleable` may be a `switch`, not a `heading`); a contradiction is a type error.
- **Name is required by the type** where the obligation `A11y.Name` applies: `Ui.action` takes a `label`, `Ui.picture` takes `alt` or `decorative: true`, `Ui.field` takes a `label` or a typed reference to a visible label (`labelledBy: titleRef`). A missing name is an error on the line, not an audit finding.
- **State** (disabled, checked, expanded, selected, busy) is written from the props on every draw, which discharges `A11y.State` with nothing extra written.
- **Relationships are references.** `describedBy` and `labelledBy` take a reference made by `Ui.ref()`, never an id string. The DOM host invents the ids; React Native's `aria-labelledby` being Android-only ([React Native accessibility](https://reactnative.dev/docs/accessibility)) is the kind of hole a reference avoids, since each host lowers it its own way.
- **Regions and headings**: `Semantic.region` (`main`, `navigation`, `aside`, `footer`) and `Semantic.level`, as elm-ui's `Element.Region` has them ([elm-ui Region](https://raw.githubusercontent.com/mdgriffith/elm-ui/master/src/Element/Region.elm)).

Each host maps the same facts: ARIA roles and attributes on the web, accessibility traits on iOS, semantics properties on Android, a spoken line in a terminal. React Native keeps two overlapping role vocabularies (`accessibilityRole` and `role`, where `role` wins) and flags platform-only props in prose ([React Native accessibility](https://reactnative.dev/docs/accessibility)); one capability set avoids both.

## Events: typed, host-neutral, answered by intents

An event is declared by its capability with a payload Schema. A view answers it with a client-callable intent (`send.X(...)`; `'answer'` and `'internal'` transitions are refused at compile time per decision row 164). **Handlers are bound by capability-scoped event tokens (decision row 161):** `on(Pressable.events.press, send.Add())`, `on(Toggleable.events.change, e => send.SetDone({ done: e.checked }))`, `on(TextEntry.events.change, e => send.SetName({ value: e.value }))`. Capability tokens prevent payload collisions between `TextEntry`, `Toggleable`, and `Choosing` (all three declare `change`), avoid `UnionToIntersection` over event records, and uphold Plan rule 22. Closed `Ui.*` convenience tags whose fixed capability bundle has disjoint event names (such as `Ui.action` with only `press`) may also accept short prop keys (`onPress`) as sugar.

| Event | Capability | Payload (as expressions) | Typical intent |
|---|---|---|---|
| press | `Pressable` | none | `send.Add()`; `send.Remove({ id: row.id })` |
| input | `TextEntry` | `value: string` | `event => send.Edit({ value: event.value })` |
| change | `TextEntry`, `Toggleable`, `Choosing` | `value`, `checked` or `key` | `event => send.SetDone({ done: event.checked })` |
| focus, blur | `Focusable` | none | rarely an intent; usually host state |
| scroll, reachEnd | `Scrollable` | `offset`; none | `send.LoadMore()` on `reachEnd` |
| key | `Keys` | `key` (a typed key name), `modifiers` | `send.Next()` bound to `Key.ArrowDown` |

Three rules, all from the sketch, made concrete:

- **A handler runs once.** `on(TextEntry.events.input, event => send.Edit({ value: event.value }))` is called at definition time with `event` standing for any input event; `event.value` is an expression over the payload Schema. So the event plan is data, a cold page needs no closure, and a terminal host fills `value` from its own line editor.
- **The payload is the capability's, never the host's.** No `MouseEvent`, no `KeyboardEvent`, no `nativeEvent`. Effect UI does the same: "Events reach components as plain data, never a host event object" ([direction.md](../direction.md)); Lynx's background-thread handlers get plain JSON events too ([Lynx docs](https://lynxjs.org/llms-full.txt)).
- **An intent's guard drives the control.** A term given an intent binds `disabled` to the intent's `can` unless `disabled` is set (sketch: "a button given an intent binds its `disabled` to the intent's guard"). The `Pressable` law then says a disabled control emits nothing, and every host is held to it.

What is not an event: focus position, scroll offset, the caret and text being composed are host state and stay in the host (`docs/state-model.md`, and `#637`'s "the scoped host owns continuous presentation state"). `focus` and `scroll` are events only for the rare intent that needs one.

## How a host plugs in

A host is an Effect service built from **interpreters**, one per capability it provides. Its type is the union of the capabilities its interpreters are for, inferred.

*proposed*

```ts
const TerminalHost = Host.make(
  Interpret.layout(TerminalLayout),     // Taffy over character cells
  Interpret.text(TerminalText),
  Interpret.pressable(TerminalButton),  // [ Add ] with Enter and Space
  Interpret.focusable(TerminalFocus),   // Tab order
  Interpret.textEntry(TerminalLine),    // a line editor
)
// Host<typeof Layout | typeof Text | typeof Pressable | typeof Focusable | typeof TextEntry>
```

What a host does, and what it never does:

- **It consumes the plan, not a tree.** The sketch derives three tables per placement kind: a *template* (static structure with numbered anchors), a *binding plan* (anchor → target and expression) and an *event plan* (control → intent). A host builds the template once, applies a value to an anchor, inserts, removes and moves keyed ranges, and reports neutral events with the anchor they came from. Solid's universal renderer is the familiar version of this contract, ten operations (`createElement`, `createTextNode`, `isTextNode`, `replaceText`, `insertNode`, `removeNode`, `setProperty`, `getParentNode`, `getFirstChild`, `getNextSibling`, [dom-expressions `universal.js`](https://raw.githubusercontent.com/ryansolid/dom-expressions/main/packages/dom-expressions/src/universal.js)), with a string for every element and property name and no way to say what is supported. Here each interpreter is typed by its capability's props and events, so a host cannot be handed a property its interpreter does not declare.
- **It owns presentation state** (focus, scroll, animation, measurement) and the phases `#637` lists (structure, layout, draw, semantics). It never dispatches a Message on its own; a neutral event is routed through the event plan.
- **It never evaluates an expression on its own.** The runtime evaluates bindings and calls the host with values, so every host is fine-grained by construction, which is the direction's fourth point ("fine-grained on every host").

### When a host lacks a capability

Three cases, from strongest to weakest.

1. **A type error at mount, naming the capability.** `mount(view, host)` requires the view's `R` to be covered by the host's capabilities. *probed*: a view using `Ui.action` and `Ui.field`, mounted on a host that provides only `Layout` and `Text`, fails with `missingCapability: "Focusable" | "Pressable" | "TextEntry"`; the same view mounts on the DOM host and on the terminal host with no annotation.
2. **A lowering that fills the gap.** A host's capabilities are closed under the lowerings installed with it. `#637` defines a lowering as "a pure function from one vocabulary to another"; here it is a pure function from a capability's terms to terms of other capabilities. A terminal with no `Picture` gets `alt` as text through `Lower.pictureAsText`; a host with no `Choosing` gets a column of `Toggleable`s. A lowering is chosen at mount, so the type of `mount` counts it, and it carries each binding through, so one changed field still patches one target (the direction's point 4, `#637` step 4).
3. **A refusal when the plan is prepared**, for what the types cannot see: a `Region` escape hatch, or a catalog kind loaded at run time (a document's `Hero`, sketch "The pieces"). The refusal is a typed value naming the capability and the term, given before anything is drawn. Never a silent drop.

The survey found no system that checks a renderer's support in the types. Exact refuses unsupported names and values at build time ("The build reports unsupported features rather than silently selecting a different result", [Contract for humans](https://raw.githubusercontent.com/expo/exact/main/docs/contract-for-humans.md)), but its kernel schema also records properties that some hosts ignore: `focusGuide` is tvOS-only and other hosts ignore it, `tip` shows nothing off Apple platforms ([Exact kernel schema](https://raw.githubusercontent.com/expo/exact/main/kernel/tables/schema.json)). React Native and react-native-web silently lack some props (`accessible`, `focusable`, selectors, [react-native-web accessibility](https://necolas.github.io/react-native-web/docs/accessibility/)). Compose comes closest: scope receivers make a modifier that does not apply in a scope a compile error (`weight` exists only in `RowScope` and `ColumnScope`, [Compose modifiers](https://developer.android.com/develop/ui/compose/modifiers)). The capability set in the view's type is that idea applied to the host.

### The typed escape hatch

A platform-specific node is a term with a platform capability, so it is in the view's type.

- **A host-only term**: `h.video({...})` requires `Html.Element`. A view containing it mounts on the DOM host and the string host, and on nothing else. *probed*: the same counter written with `h.div` and `h.button` mounts on the DOM host and fails on the terminal host with `missingCapability: "HtmlElement"`.
- **A refinement**: `Ui.refine<Roots1, Roots2, R, Cap extends Capability.Any>(portable: View<Roots1, R>, when: Cap, refined: View<Roots2, R | Cap>): View<Roots1 | Roots2, R>` draws `refined` where the host provides `Cap` and `portable` everywhere else, sealing `Cap` inside an opaque branded `RefineNode<Roots1 | Roots2, R>` (rows 182, 193). Its type requires only `R` (discharging `Cap` alone), and `refined` is strictly constrained to `R | Cap` so an unprovided capability can never escape `mount`'s check. *probed*. This is how one view is written once and refined per platform, with no platform files: Expo's universal components give one component tree that runs unmodified on Android, iOS and the web ([Expo UI universal](https://docs.expo.dev/versions/unversioned/sdk/ui/universal.md)), and Exact's guide recommends responsive branches over platform-specific files ([Contract for humans](https://raw.githubusercontent.com/expo/exact/main/docs/contract-for-humans.md)).
- **An opaque region (`Region`)**: `Ui.region(reads, draw)` (renamed from the sketch's `Ui.opaque` per row 166), where `draw` is written against one host and puts that host's capability in `R`.
- **A modifier list for one platform**, as Expo UI's `modifiers` prop is ("Android and iOS only. Platform-specific escape hatch", [Expo UI Row](https://docs.expo.dev/versions/unversioned/sdk/ui/universal/row.md)), is deliberately not offered: a prop that only some hosts read is the silent-ignore case above. A refinement says the same thing in the type.

## Two vocabularies over one model

**The portable vocabulary, `Ui`**, is a small set of tags, each a fixed bundle of capabilities with a children rule:

| Tag | Capabilities | Children |
|---|---|---|
| `Ui.row`, `Ui.column`, `Ui.layer` | `Layout`, `Semantic` | views |
| `Ui.text` | `Text`, `Semantic` | strings, expressions, spans |
| `Ui.action` | `Pressable`, `Focusable`, `Semantic`; label required | none (the label is a prop) or one icon |
| `Ui.link` | `Pressable`, `Navigates`, `Focusable`, `Semantic` | as `action` |
| `Ui.field` | `TextEntry`, `Focusable`, `Semantic`; label required | none |
| `Ui.toggle` | `Toggleable`, `Focusable`, `Semantic`; label required | none |
| `Ui.choice` | `Choosing`, `Focusable`, `Semantic`; label required | none (options are a prop) |
| `Ui.scroll` | `Scrollable`, `Layout` | views |
| `Ui.picture` | `Picture`; `alt` or `decorative` required | none |
| `Ui.form` | `Submits`, `Layout` | `Ui.form(intent, (f, form) => ...)` — field handles `f` derived from the intent's input Schema and form controls on `form` (`form.submit`, `form.pending`, `form.errors`, `form.fill`; [view core](./metakit-ui-view-core-DESIGN.md)) |
| `Ui.each` | `Keyed` | a row template (the sketch's `h.each`) |

`Ui.match` and `Ui.when` are the sketch's `Match` node and need no capability. The first slice needs four of these, as the sketch's G21 says (an action, a text, a field, a list), plus `row` and `column` to arrange them.

Compare Expo UI's universal set (`Host`, `Row`, `Column`, `ScrollView`, `Spacer`, `List`, `FieldGroup`, `Collapsible`, `BottomSheet`, `Text`, `Icon`, `Button`, `Checkbox`, `Switch`, `Slider`, `Picker`, `TextInput`, [Expo UI](https://docs.expo.dev/versions/unversioned/sdk/ui.md)) and Exact's kernel node types (`View`, `Text`, `Image`, `ScrollView`, `List`, `TextInput`, `Pressable`, `Control`, …, [Exact kernel schema](https://raw.githubusercontent.com/expo/exact/main/kernel/tables/schema.json)): the overlap is this table. A sheet, a disclosure, a slider and a tab list are built in `packages/mixins-ui` from these and from Behaviors, not added as primitives.

**The HTML vocabulary, `h`**, is the web host's full vocabulary: every HTML element, each a term whose capabilities include `Html.Element` plus the portable capabilities it has (`h.button` is `Pressable`, `Focusable`, `Semantic`, `Html.Element`; `h.input({ type: 'text' })` is `TextEntry` too). It is typed attribute by attribute, as Foldkit's builder is, and its events are the same neutral events with HTML's extras (`Html.events.pointerDown`) beside them. Two consequences:

- **The portable vocabulary lowers into it.** The DOM host interprets HTML terms. `Ui` reaches it through one lowering, `Lower.uiToHtml`, which is written with `h` (`Ui.action` becomes `h.button` with `type="button"`, its label and its state attributes; `Ui.field` becomes a label, an input and an error region). A design system is a different lowering, as `#637` says: "A design system is a lowering, not a component library."
- **They mix.** One view can be mostly `Ui` with one `h.video`. Its `R` says it needs `Html.Element`, so it mounts on the web and the server only, and a `Ui.refine` around the `h.video` makes it portable again.

**Both attach to whatever is placed.** A placement gives `state` and `send` (sketch, `Machine.place`). A view is a value over them, so one placed cart can have a `Ui` view mounted on the DOM and another on a terminal at the same time, both observing the same commits and dispatching the same intents (`#637`, "Physical host boundaries": "Both regions can observe the same Machine commits and dispatch typed intents"). Effect UI binds a component to one vocabulary where it is defined (`Html.component`, `OpenTui.component`, [Effect UI](https://ui.effect.website/)); here the machine never names a vocabulary, which is `#637`'s comment: "Prefer vocabulary selection at presentation attachment, not at Machine definition."

## Smallest examples

### A counter in the portable vocabulary

*designed* (decision rows 161, 166):

```ts
import { Schema } from 'effect'
import { Machine, Num, Transition } from '@doeixd/metakit'
import { Pressable, Ui, on } from '@doeixd/metakit-ui'
import { Dom } from '@doeixd/metakit-ui/dom'
import { Terminal } from '@doeixd/metakit-ui/terminal'

const Counter = Machine.state(Schema.Struct({ count: Schema.Int }))
  .start({ count: 0 })
  .transitions(({ state }) => ({
    Increment: { apply: [Transition.set(state.count, Num.add(state.count, 1))] },
  }))

const { state, send } = Machine.place(Counter)

const view = Ui.row(
  { gap: space.sm, align: 'center' },
  Ui.text(state.count),
  Ui.action({ label: 'Add one', on: [on(Pressable.events.press, send.Increment())] }),
)

Dom.mount(Counter, view, document.body)
Terminal.mount(Counter, view)
```

What happens: the browser shows `0 [Add one]` as a `<span>` and a `<button>`; the terminal shows `0  [ Add one ]` with the button focused by Tab and pressed by Enter. A press on either writes `count`, and one text changes on each host. `view`'s type is `View<RootOf<typeof Counter>, Layout | Text | Pressable | Focusable | Semantic>`, inferred.

### The same counter in HTML

*designed*:

```ts
import { Pressable, on } from '@doeixd/metakit-ui'
import { h } from '@doeixd/metakit-ui/html'

const view = h.div(
  { slot: CounterSlots.root },
  h.span(state.count),
  h.button({ on: [on(Pressable.events.press, send.Increment())] }, 'Add one'),
)

Dom.mount(Counter, view, document.body)
// Terminal.mount(Counter, view)  <- type error: missing capability Html.Element
```

`Pressable.events.press` on `h.button` is the same event token as on `Ui.action`; HTML's `onClick` is not offered on a button, because a press is the meaning (pointer, Enter and Space alike) and a click is one way of making it. The layout props are gone because `div` has no `Layout` capability of its own; its layout is a Slot style, as on the web today.

### A list row

*designed* (using separated `open.children.lines` and `open.state.total`, decision rows 161, 163, 166):

```ts
const LineView = ({ state, send }: Machine.Placed<typeof Line>) =>
  Ui.row(
    { gap: space.md, slot: LineSlots.row },
    Ui.text(state.name),
    Ui.text(state.qty),
    Ui.action({ label: 'Add one', on: [on(Pressable.events.press, send.Add())] }), // disabled when Add's guard is false
    Ui.text(Num.format(state.total, currency)),
  )

const cartView = Ui.match(cart.state, {
  Empty: _empty => Ui.text('Your cart is empty'),
  Open: open =>
    Ui.column(
      { gap: space.sm },
      Ui.each(open.children.lines, row =>
        Ui.row(
          {},
          LineView(row),
          Ui.action({
            label: 'Remove',
            on: [on(Pressable.events.press, open.send.Remove({ id: row.state.id }))],
          }),
        ),
      ),
      Ui.text(['Total ', Num.format(open.state.total, currency)]),
    ),
})
```

In HTML the row is the same with `h.li`, `h.span` and `h.button`, inside an `h.ul`. The point of G21 is that the HTML version is not written by hand at all: `Lower.uiToHtml` produces it, and the semantic version is the one the application keeps.

### One host's interpretation, sketched

How the terminal host draws `Ui.action`:

*proposed*

```ts
const TerminalButton = Interpret.pressable({
  // Called once per template, with static props; returns a cell region and its anchors.
  create: ({ label }) => Cells.box({ border: 'brackets', padding: [0, 1] }, Cells.text(label)),
  // Called with values only, from the binding plan.
  set: { disabled: (region, disabled) => region.dim(disabled) },
  // Host input becomes the capability's neutral event.
  events: { press: Keys.on([Key.Enter, Key.Space]).whenFocused() },
})
```

And the DOM host's `Pressable` is HTML itself: `Lower.uiToHtml` gives `h.button`, whose interpreter sets `disabled` and `aria-disabled` and routes `click` and `keydown` to `press` through the one root listener the sketch describes.

## Progressive enhancement: what each capability becomes with no script

The sketch's rule, applied per capability: the no-script form is the HTML lowering of a fact that is not about HTML. The **string host** is the server: it writes the template with values filled in, using the same lowering the DOM host uses, so the server's HTML is the DOM host's starting tree and the page resumes on it.

| Capability with an intent | No script |
|---|---|
| `Pressable` whose intent's input is known on the page | A `<form method="post">` holding one `<button>`; the Message tag, the row's key and a retry id are hidden fields (**built** on Foldkit, `docs/progressive-enhancement.md`) |
| `Pressable + Navigates` | An `<a href>` printed from the route |
| `Submits` over `TextEntry`, `Toggleable`, `Choosing` | The same form; each entry's `name` is the path the intent reads; the Schema's checks become `required`, `min`, `max`, `pattern` |
| An intent whose guard is false | The control written `disabled` |
| `Scrollable` | An element with `overflow: auto`; `reachEnd` becomes a "More" link when the page number is in the route |
| `Picture` | `<img alt>` |
| A disclosure built from `Toggleable` and `Layout` | `<details>` and `<summary>` where the lowering knows it |
| `Keys`, `focus`, `input` on every keystroke | Nothing; the build lists them as script-only and the view gives a fallback or accepts the loss (sketch, "Where it stops") |

A terminal has no "no script" mode, but the same string host for the terminal vocabulary prints a screen to standard output, which is how a command-line tool shows a view once.

## Type safety

- **Defined things by reference.** A capability, an event token, a Slot, a type role, a key name, a token and a label relationship are values. The only strings are the text a person reads.
- **Capability-scoped event tokens (decision row 161).** Events are bound via `on(Capability.events.<name>, handler)`. Binding `Pressable.events.press` on a term without `Pressable` is a type error on that line, and `Toggleable.events.change` vs `TextEntry.events.change` never collide. Short prop keys (`onPress`) are permitted only as sugar on closed `Ui.*` tags whose event names are disjoint.
- **Root and capability checking at `mount` (decision row 166).** A term's `Roots` and `R` are the unions of its own roots/capabilities and its children's, inferred with no annotation. `mount(app, view, target)` refuses both a missing root and a missing capability, naming each.
- **Disjoint capability props and children rules.** Composing capabilities with colliding incompatible prop names throws at tag definition time. A tag's children type says what may go inside it (a row inside a text, a second label inside an action: errors on the line).
- **Errors name the capability.** The probe's mount error reads `missingCapability: "HtmlElement"`. A branded error string is not ideal TypeScript; a type test pins the message so it cannot regress into an unreadable union.
- **Where the type check stops:** a `Region`'s reads and a lazily loaded catalog kind are checked when the plan is prepared, with a typed refusal; and a capability's laws are checked by the conformance suite, not by the compiler.

## How this builds on what exists

**On the capability system in `packages/mixins`.** The tokens (`Base`, `Interactive`, `Container`, `Focusable`, `TextInput`, `Draggable`, `Collection`) become capabilities with props, events, laws and obligations, keyed by identity. Event tokens (`Event.Press`, `Event.Input`, …) become the event entries of their capabilities, with payload Schemas. A Slot keeps its job (a named place that style and behavior reach) and stops declaring events and attributes by hand: its term's capabilities are the list. A Behavior today returns Foldkit `Attribute`s built with `h: HtmlBuilder` (`behavior.ts`), which is why every Behavior is HTML-only; here it returns capability props and intents, so the same roving focus or the same disclosure serves the web and the terminal (the direction's point 3, "one kit"). Its `requires` check, built today at definition time and in the types, is unchanged in kind and gains props and payloads.

**On Slots and the theme pipeline.** Described above: tokens and `ref` become portable values; recipes compile per host; state reaches style from typed props; CSS-only pieces are `Html.Element` pieces.

**On agents.** An agent needs exactly what a capability says: what each control is, what it is called, whether it is available, and what pressing it does. Today `foldkit-agent/metakit` exposes a machine's transitions as tools, with the guard as availability (**built**, `packages/agent/src/metakit.ts`), and `Machine.affordances` sorts transitions into available, disabled and pending (**built**, `packages/metakit/src/can.ts`). What the view adds is *where*: the term that carries each intent, its label, its role and its state. So the headless host is also the agent's view: it produces the semantic tree (role, name, state, intent, availability) from the plan without drawing anything. Exact makes the same bet and ships ten operations that work on every host (`tree`, `screenshot`, `tap`, `type`, `state`, `layout`, `logs`, `clock`, `prefer`, `perf`, [Exact README](https://raw.githubusercontent.com/expo/exact/main/README.md)); here `tree` is the semantic tree and `tap` is dispatching a term's intent, both derived from the same definition a screen reader reads. One definition serves screen readers, agents, tests and renderers.

**On MetaKit.** A view is data built once, with every changing part a MetaKit expression (sketch). So it is inspectable (list the intents with no no-script form; list every control an agent can reach; find every text that reads `price`), it has a content identity, and the template, binding plan and event plan are derived from it once per placement kind and compile away. A lowering is a pure function over this data and so is itself checkable: it must keep each binding's source identity and each capability's laws.

**On the sketch's bindings and templates.** Nothing here changes the commit-to-patch path ("What happens on a state change, end to end"). The view language gains capabilities in place of host tags; the three tables are derived from terms after lowering; a host receives values for anchors. `Each` and `Match` stay the only structure a host must understand.

## What it replaces, and how to get there

**What is in use today.** 215 source files in `packages/*/src` import `foldkit/html` (about 71,000 lines in those files), 127 of them in `packages/mixins-ui`, and 322 files under `examples/`. The most-used builders are `h.div` (465), `h.span` (257) and `h.button` (143); the most-used attributes are `h.DataAttribute` (464), `h.Role` (205), `h.Id` (195), `h.AriaLabel` (184) and `h.OnClick` (151). Counted with `grep` on 2026-12-05.

Read against this design, those counts say what moves: `Role`, `AriaLabel`, `AriaPressed` and their siblings come from capabilities and props; `Id` and `AriaLabelledBy` become references; `DataAttribute` becomes Slot state; `OnClick` becomes `on(Pressable.events.press, ...)` (with `onPress` sugar on closed `Ui.action` tags, row 161); most `h.div` with a layout Style become `Ui.row` or `Ui.column`.

**An outline, in the order the stages allow.** Stage 2's own order (`docs/direction.md`, "Order for this part of stage 2") holds, and this page fills in its first two steps.

1. **The core, in `packages/successor` or its successor package** (stage 2, after MetaKit's gate): `Capability` with props, events, laws and obligations; the node type above; `Ui`'s four slice tags plus `row` and `column`; `mount`'s type with negative type tests (the probe, grown). Roughly 1,500 lines with tests.
2. **Two hosts and a lowering** (G21): the headless host (the test runner and the agent's tree), the string host, the DOM host, `Lower.uiToHtml`, and a terminal text plan, with one cart row scripted identically on each. Roughly 3,000 lines.
3. **The HTML vocabulary**, typed element by element, ported from Foldkit's builder onto terms. Roughly 3,000 lines, mostly generated from a table of elements and attributes.
4. **Re-basing `packages/mixins`** on the new capability: `capability.ts`, `event.ts`, `slot.ts`, `behavior.ts`, `slotView.ts`, `a11y.ts`, `describe.ts`, `resolver.ts`, `Style.forCapability`, and the portable reading of `Theme.ref`. About 4,000 lines touched, breaking every caller (stage 3).
5. **The widgets** (`packages/mixins-ui`, 127 files) move in two passes: first onto `h` mechanically (same markup, typed state in place of data attributes), then the ones that should be portable (button, field, checkbox, list box, disclosure, tabs) onto `Ui`, with their Behaviors returning capability props. Then the other 88 files in other packages, and the examples.

Steps 1 to 3 are stage 2 and are the first slice's Cut B. Steps 4 and 5 are stage 3, "Foldkit Plus rebuilt on the successor". In all, this is the largest single migration of stage 3: more than 71,000 lines of package code that draws views, plus the examples, read and most of it rewritten, of which the widget kit is the bulk.

## What the other systems do

The survey behind the tables above, compressed. Each line names what to keep and what to avoid.

**Exact (Expo, 2026).** The framework the Expo creators released. Expo co-founder Charlie Cheever previewed it on 2026-11-09 as a pre-alpha, MIT-licensed framework ([AICoder](https://aicoder.com/news/news-20261109-expo-exact-agent-native-rust-app-framework-preview-web-ios-macos-linux)); the repository is [expo/exact](https://github.com/expo/exact). Its README describes it as an agent-native app framework for every platform that builds native apps for the web, iOS, macOS, Android, Linux and Windows (early) from one source, pre-1.0 and changing daily ([README](https://raw.githubusercontent.com/expo/exact/main/README.md)). It is not React: the UI is written in **Contract**, a small typed declarative language with components, state, actions, keyed `for` loops and routes, in which views are pure and effects happen only in actions, and data logic is in TypeScript, Rust or declarative HTTP sources behind capability grants (network, files, SQLite, camera, secrets). A Rust compiler lowers Contract to a plan of tables and bytecode; the web target is one ES module on a DOM runtime of about 20 kB; native hosts run the plan in a Rust VM with a patched Taffy for layout and draw with UIKit, AppKit, Android's HWUI with native inputs, or Exact's own painter on Linux and Windows. Its smallest app, from the README:

```text
component App
  state count = 0
  action increment
    count = count + 1
  view
    button press=increment
      text `Count: ${count}`
```

Its vocabulary is mostly the web's names (`column`, `row`, `text`, `button`, `input`, `image`, `list`), CSS property names and values with React Native's aliases refused, ARIA for accessibility, and events bound by name to actions (`press=`, `input=`, `change=`, `submit=`, `focus`, `blur`, `key`, `reachend`), with no inline handler functions ([Contract for humans](https://raw.githubusercontent.com/expo/exact/main/docs/contract-for-humans.md)). Native controls come from `appearance="auto"`; native modules are hyphenated tags checked against the app's manifest, with unknown attributes passed through unchecked. *Keep:* events bound to declared actions with no closures; views as data compiled to tables; host-native controls by default; one test file and one agent loop that runs on every host. *Avoid:* the web's vocabulary as the portable one (it makes every host emulate CSS), and per-host support recorded in comments, where a property some hosts ignore is silent there.

**Expo UI universal components (Expo SDK 56, 2026-05-21).** The other recent Expo answer: one React tree that "run[s] unmodified on Android, iOS, and web", delegating to SwiftUI on iOS, Jetpack Compose on Android and `react-dom` or `react-native-web` on the web ([universal overview](https://docs.expo.dev/versions/unversioned/sdk/ui/universal.md), [SDK 56](https://expo.dev/changelog/sdk-56.md)). `Row` and `Column` take `spacing` and `alignment`; `style` is a `Pick` of a dozen `ViewStyle` keys translated into modifiers; `Button` has `label`, `onPress`, `variant` and `disabled` ([Row](https://docs.expo.dev/versions/unversioned/sdk/ui/universal/row.md), [Button](https://docs.expo.dev/versions/unversioned/sdk/ui/universal/button.md)). *Keep:* stacks with spacing, a narrowed style type. *Avoid:* `modifiers` that only some platforms read.

**React Native and react-native-web.** `View`, `Text`, `Image`, `ScrollView`, `Pressable`, `TextInput`; a `View` "maps directly to the native view equivalent" ([View](https://reactnative.dev/docs/view)); flex with defaults that differ from the web's ([flexbox](https://reactnative.dev/docs/flexbox)); two role vocabularies ([accessibility](https://reactnative.dev/docs/accessibility)). react-native-web compiles styles to atomic CSS with no selectors or pseudo-states, lets `role` change the emitted element, and leaves `accessible` and `focusable` unimplemented ([styling](https://necolas.github.io/react-native-web/docs/styling/), [accessibility](https://necolas.github.io/react-native-web/docs/accessibility/)). *Avoid:* the web treated as one more native platform, and duplicated vocabularies.

**Tamagui and Gluestack.** Tamagui's compiler flattens `styled` components to "a `div` on web or a plain React Native `View` on native" and extracts atomic CSS ([compiler](https://tamagui.dev/docs/intro/compiler-install)); Gluestack is copy-paste components over Tailwind and NativeWind for React and React Native ([Gluestack](https://gluestack.io/ui/docs/home/overview/introduction)). *Keep:* style resolved at build time from tokens.

**Flutter.** Everything is a widget; constraints go down, sizes go up ([constraints](https://docs.flutter.dev/ui/layout/constraints)); it paints its own pixels on the web through CanvasKit and Skwasm ([renderers](https://docs.flutter.dev/platform-integration/web/renderers)), and its web accessibility tree is off by default until the user presses a hidden "Enable accessibility" button ([web accessibility](https://docs.flutter.dev/ui/accessibility/web-accessibility)). *Avoid:* painting the web, and semantics as an opt-in.

**SwiftUI and Jetpack Compose.** Stacks and ordered modifiers. In Compose "ordering matters" (`clickable` then `padding` differs from the reverse), there is no margin, scope receivers make misplaced modifiers compile errors, and a separate semantics tree carries role, description, state and actions ([modifiers](https://developer.android.com/develop/ui/compose/modifiers), [semantics](https://developer.android.com/develop/ui/compose/accessibility/semantics)). *Keep:* scope-checked properties, no margin. *Avoid:* order-dependent modifiers (here props are a record and order never matters).

**Lynx (ByteDance).** `view`, `text`, `image`, `scroll-view`, `list`; a CSS subset with documented divergences; event handlers on a background thread get plain JSON, on the main thread an operable event; platforms extend it with custom native elements ([Lynx docs](https://lynxjs.org/llms-full.txt)). *Keep:* plain-data events.

**Ink.** React for terminals: every `Box` is a flex container laid out by Yoga, `Text` holds only text, input and focus are hooks (`useInput`, `useFocus`) rather than node properties ([Ink](https://github.com/vadimdemedes/ink)). *Keep:* proof that rows, columns and text fit a terminal. *Avoid:* focus and keys outside the node vocabulary, where no agent or screen reader can see them.

**Solid's universal renderer.** Ten tree operations over string element and property names ([dom-expressions](https://raw.githubusercontent.com/ryansolid/dom-expressions/main/packages/dom-expressions/src/universal.js)). *Keep:* a small host contract. *Avoid:* strings, and no declaration of support.

**Effect UI.** Components with Schema-typed props, Model and messages; hosts for HTML, a terminal (OpenTUI) and React Native's Fabric; events as data; one public host interface; a vocabulary per host and a view per host ([Effect UI](https://ui.effect.website/), [direction.md](../direction.md), [`View.ts` at the commit `#637` cites](https://github.com/Effect-TS/ui/blob/193d2fb92dcbb54bf8170d0bbd46f2339711968f/packages/ui/src/View.ts#L1949-L1987)). Its repository page now says it "was archived by the owner on Dec 1, 2026" ([Effect-TS/ui](https://github.com/Effect-TS/ui)), after the direction page's check on 2026-11-28. *Keep:* plain-data events, one host contract, root-level host check. *Avoid:* a vocabulary bound at component definition, and a nested mismatch found only at mount.

**elm-ui.** Layout as typed attributes on `el`, `row`, `column`; padding and spacing as the only spacing; no CSS for the author; accessibility regions in `Element.Region` ([source](https://raw.githubusercontent.com/mdgriffith/elm-ui/master/src/Element.elm), [Region](https://raw.githubusercontent.com/mdgriffith/elm-ui/master/src/Element/Region.elm)). *Keep:* almost all of its layout model.

**Others.** Taffy implements block, flex and grid and powers Servo, Bevy, Slint, Zed's GPUI and the terminal library iocraft ([Taffy](https://github.com/DioxusLabs/taffy)); Dioxus renders to the web, desktop and mobile (webview, experimental WGPU or Skia), the server and LiveView ([Dioxus](https://github.com/DioxusLabs/dioxus)); Xilem is a view tree over the Masonry widget tree, with AccessKit for accessibility ([Xilem](https://github.com/linebender/xilem)).

**What they share.** A container that lays out children in rows and columns; a text leaf that restricts what sits inside it; a pressable control, a text input, a scroll area, an image and a list; events that carry small payloads; a role-and-label accessibility layer; a style that is either an object, a modifier chain or tokens. **Where they differ.** Layout surface (flex properties, constraints, or stacks); native controls against painted pixels; whether the web is a native platform or the reference; whether a view is code (React, Flutter, Compose) or data (Exact, elm-ui's values, Effect UI's nodes). **What they get wrong, most often.** A property that one platform ignores, silently; accessibility as a second, optional tree; host event objects reaching application code; a second view per target.

## Decisions settled from this page's open questions

All eleven questions originally raised here have been decided in the [decision register](./metakit/decisions/README.md):

1. **Capabilities as `R` (with nominal `Roots` and constrained `Ui.refine`):** decided in rows 149, 166, and 182 (`View<Roots, R>`, `refined: View<Roots2, R | Cap>`).
2. **Event handlers:** initially flat keys (row 149 point 3), **reopened and amended 2026-12-06 by row 161** to capability-scoped tokens (`on(Pressable.events.press, ...)`), with short keys only as sugar on closed `Ui.*` tags with disjoint event names.
3. **Stacks and grid only in portable layout:** decided in row 149 point 6.
4. **Semantic portable tag names (`action`, `field`):** decided in row 149 point 6.
5. **Native controls by default on native hosts:** adopted with row 149.
6. **"Capability" keeps this UI meaning:** decided in row 149 point 4.
7. **Cross-copy capability identity by content hash:** decided in row 149 and W12 item 49(d).
8. **Portable token values now (step 1):** adopted with row 149.
9. **First-slice tags (`row`, `column`, `text`, `action`, `field`, `each`):** adopted with row 149 (gate G21).
10. **Behavior state and continuous listeners:** view-local roots (row 148) plus capability-typed host services (row 149 amendment b).
11. **Effect UI archived 2026-12-01:** pinned at `9a74c82` (row 152).
