# `foldkit-bundle`

In [Foldkit](https://foldkit.dev/), adding a reusable child state machine—a counter, a date picker, or a media query—means wiring it by hand in five places inside the parent: `init` (to seed its initial state and Commands), `update` (to unwrap `GotChildMessage` and fold the child's transition), `subscriptions` (to lift its streams), `managedResources` (to lift its resources), and `view` (to mount `h.submodel`). Placing the same child twice repeats all five by hand.

`foldkit-bundle` packages a child's `Model`, `Message`, `init`, `update`, `subscriptions`, `resources`, `view`, and `helpers` into one `Bundle`, and pairs it with a `Link` naming where its slice lives in the parent `Model` and `Message`. Placing the bundle compiles each part to Foldkit's standard lifts—keeping the parent `Model` as the single owner, so replay, DevTools, and Scene tests work the same as with hand-wired Submodels.

See reusable widgets placed and wired in the [live widgets demo](https://foldkit-widgets-demo.pages.dev/), or compare both styles side by side in [Bundle versus Submodel](../../docs/bundle-vs-submodel.md).

## Choose between a Bundle and a hand-wired Submodel

| Situation | Use |
| --- | --- |
| A child machine placed two or more times, or published for others | a Bundle |
| A child with Subscriptions or resources you keep forgetting to lift | a Bundle, then `placements.complete` |
| A one-off child used in one place, such as a `@foldkit/ui` component | a hand-wired Submodel with a [Link](#a-link-without-a-bundle-updatefoldchild) |
| Something without its own Model: a one-shot effect, a DOM attachment | a Command or a Mount, not a Bundle |

The **parent `Model` owns each placement's state**; a `Bundle` describes the transitions of that slice, and the `Link` names which slice. Placing a bundle twice creates two independent slices with separate `Subscriptions`. To check ownership alongside `Sync` and `Remote`, see [`foldkit-bundle-surface`](../bundle-surface/README.md).

## Install

```bash
pnpm add foldkit-bundle effect foldkit @doeixd/metakit
```

`effect`, `foldkit` and `@doeixd/metakit` are peer dependencies. `@doeixd/metakit` holds the expressions and checked updates this package is written in; an application needs one copy of it.

## A first Bundle: one counter

This defines a reusable `Count` bundle, places it under `clicks` in a `Page` parent, and builds the parent's runtime `config`:

```ts
import { Schema } from 'effect'
import type { HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { Bundle } from 'foldkit-bundle'

const CountModel = Schema.Struct({ count: Schema.Number })
const CountMessage = defineMessageUnion({ Incremented: {} })
const Count = Bundle.make('Count', {
  Model: CountModel,
  Message: CountMessage,
  init: () => ({ model: { count: 0 } }),
  update: model => ({ model: { count: model.count + 1 } }),
})

const Page = Bundle.compose({ greeting: Schema.String }).pipe(Bundle.withChild('clicks', Count))
type Model = typeof Page.Model.Type
type Message = typeof Page.Message.Type
const { placements } = Page

const config = placements.complete({
  init: () => placements.initial({ greeting: 'Hello' }),
  update: placements.update(model => ({ model })),
  subscriptions: placements.subscriptions(),
  view: (model: Model, h: HtmlBuilder<Message>) =>
    h.button(
      [h.OnClick(Page.Message.GotClicksMessage({ message: CountMessage.Incremented() }))],
      [`${model.greeting}: ${model.clicks.count}`],
    ),
})
```

What happened:

- `Page.Model` becomes `{ greeting: string, clicks: { count: number } }`, and `Page.Message` gains `GotClicksMessage`.
- Hand `config` to `Runtime.makeApplication` or `Runtime.makeElement`: initial render draws `<button>Hello: 0</button>`.
- Clicking the button sends `Page.Message.GotClicksMessage({ message: CountMessage.Incremented() })`, which `placements.update` routes to `Count.update` and writes back to `model.clicks`, updating the button text to `Hello: 1`.

See a complete running assembly in [`examples/bundle`](../../examples/bundle/README.md).

## Composing a parent

`Bundle.compose` states a parent once: its own fields, as `Schema.Struct`
takes them, and then, through `pipe`, its own Messages and the bundles it
places.

<!-- docs-check standalone
import { Schema } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import { Bundle } from 'foldkit-bundle'
const Greeted = Schema.TaggedStruct('Greeted', { name: Schema.String })
const HelloForm = Bundle.make('HelloForm', {
  Model: Schema.Struct({ name: Schema.String }),
  Message: defineMessageUnion({ Submitted: {} }),
  init: () => ({ model: { name: '' } }),
  update: model => ({ model, outMessage: Greeted.make({ name: model.name }) }),
})
-->

```ts
const App = Bundle.compose({ greeting: Schema.String }).pipe(
  Bundle.withMessages({ ClickedReset: {} }),
  Bundle.withChild('hello', HelloForm, {
    onOut: out => model => ({ model: { ...model, greeting: `Hello, ${out.name}!` } }),
  }),
)
```

| Step | What it adds |
| --- | --- |
| `Bundle.compose(fields)` | the parent's own Model fields |
| `Bundle.withMessages(cases)` | the parent's own Message cases, as `defineMessageUnion` takes them |
| `Bundle.withChild(field, bundle, config?)` | the bundle under `field`, and its wrapper `Got<Field>Message` |
| `Bundle.withEach(field, bundle, config?)` | the bundle once per key of a record under `field` |
| `Bundle.withWiring(...wirings)` | an integration's wiring (Remote, Mirror, Sync, Agent) |
| `Bundle.withServices<S>()` | the services the parent's own `update` may require |
| `Bundle.configure(field, config)` | the config of a child added without one |

The result has `App.Model` and `App.Message`, the Schemas to give
`Surface.application` or the runtime; `App.children.hello`, the placement, with
its `view` and `helpers`; and `App.placements`, the assembly, with `initial`,
`update`, `subscriptions` and `complete`. The config of `withChild` and
`withEach` is what `Page.at` and `Page.each` take below: `args` when the bundle
has them, `onOut` when it has an OutMessage, and `key` or `when`.

Each step is typed by the parent as it is at that step. An `onOut` sees the
parent's own fields and every child placed so far, so a mistake is reported
where it is written, and a child can read an earlier one. Write its result from
the Model it is given, spreading it or through `modifyFields`, so the fields of
children placed later are kept. A field or a Message case given twice is
refused: in the types for a field, and when the composition is built for both.

A wiring is usually made from the parent's own Model, through a Surface
application and a Remote domain built from `App.Model`, so it joins in a
second `pipe` once those exist:

<!-- docs-check
import type { Wiring } from 'foldkit-bundle'
declare const Data: {
  wiring(surfaces: { board: unknown }): Wiring<typeof App.Model.Type, typeof App.Message.Type>
}
declare const BoardSurface: unknown
-->

```ts
const Wired = App.pipe(Bundle.withWiring(Data.wiring({ board: BoardSurface })))
```

A child's config can be made from the parent too: a Crud editor's `onOut` comes
from `Editor.at({ data, model: App.model.editor })`, which needs the Surface
application built from this very Model. Add such a child without its config,
build what needs the Model, and give the config with `Bundle.configure`:

```ts
const Base = Bundle.compose({ greeting: Schema.String }).pipe(Bundle.withChild('hello', HelloForm))
const greet =
  (out: typeof Greeted.Type) =>
  (model: typeof Base.Model.Type) => ({ model: { ...model, greeting: `Hello, ${out.name}!` } })
const Page = Base.pipe(Bundle.configure('hello', { onOut: greet }))
```

`Base.Model` and `Base.Message` exist at once, for `Surface.application`.
`children` and `placements` do not until every child that needs `args` or an
`onOut` has them: reading either earlier is a type error naming the children
still waiting. `configure` is typed by the child it configures, and refuses a
field that is not a child or one given its config already.

### What it builds, and when to build it by hand

`compose` is sugar over the primitives below, and produces the same values.
The counter above, by hand:

<!-- docs-check standalone
import { Schema } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import { Bundle } from 'foldkit-bundle'
const CountModel = Schema.Struct({ count: Schema.Number })
const CountMessage = defineMessageUnion({ Incremented: {} })
const Count = Bundle.make('Count', {
  Model: CountModel,
  Message: CountMessage,
  init: () => ({ model: { count: 0 } }),
  update: model => ({ model: { count: model.count + 1 } }),
})
-->

```ts
const Clicks = Bundle.declare(Count, 'clicks')
const Model = Schema.Struct({ greeting: Schema.String, ...Clicks.fields })
const Message = defineMessageUnion({ ...Clicks.cases })
const Page = Bundle.parent({ Model, Message })
const placements = Page.assemble(Page.at(Clicks))
```

Use the primitives when the parent's Model and Message already exist
elsewhere, when a placement needs a custom Link (a nested path, an `Option`
field, a gate on the Link), or when a declaration is shared between modules.
The rest of this README uses them, because each step there is one idea.

## Adding subscriptions: one media query, placed twice

**Define it once.** It is the Model, Message, init, update, and Subscriptions a
Submodel would have, collected into one value. `args` is a Schema, so `init`,
`update`, and `subscriptions` are typed without annotations. `matchMediaChanges`
stands for your own `Stream<boolean>` over `matchMedia`:

<!-- docs-check standalone
import { Stream } from 'effect'
declare const matchMediaChanges: (query: string) => Stream.Stream<boolean>
-->

```ts
import { Schema, Stream } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import * as Subscription from 'foldkit/subscription'
import { Bundle } from 'foldkit-bundle'

const MediaQueryModel = Schema.Struct({ matches: Schema.Boolean })
type MediaQueryModel = typeof MediaQueryModel.Type
const MediaQueryMessage = defineMessageUnion({ Changed: { matches: Schema.Boolean } })
type MediaQueryMessage = typeof MediaQueryMessage.Type

export const MediaQuery = Bundle.make('MediaQuery', {
  Model: MediaQueryModel,
  Message: MediaQueryMessage,
  args: Schema.Struct({ query: Schema.String }),
  init: () => ({ model: { matches: false } }),
  update: (_model, message) => ({ model: { matches: message.matches } }),
  subscriptions: ({ query }) =>
    Subscription.make<MediaQueryModel, MediaQueryMessage>()(() => ({
      changes: Subscription.persistentEntry(
        Stream.map(matchMediaChanges(query), matches => MediaQueryMessage.Changed({ matches })),
      ),
    })),
})
```

**Place it, twice.** A declaration gives each placement its Model field and its
Message variant, named by Foldkit's `Got<Field>Message` convention:

```ts
const Dark = Bundle.declare(MediaQuery, 'dark') // wrapper GotDarkMessage
const Narrow = Bundle.declare(MediaQuery, 'narrow') // wrapper GotNarrowMessage

const Model = Schema.Struct({ ...Dark.fields, ...Narrow.fields, helpOpen: Schema.Boolean })
type Model = typeof Model.Type
const Message = defineMessageUnion({ ...Dark.cases, ...Narrow.cases, ClickedHelp: {} })
type Message = typeof Message.Type

const Page = Bundle.parent({ Model, Message })

const placements = Page.assemble(
  Page.at(Dark, { args: { query: '(prefers-color-scheme: dark)' } }),
  Page.at(Narrow, { args: { query: '(max-width: 40rem)' } }),
)
```

**Wire it once.** The assembly builds the parent's runtime config from the
parent's own pieces. `initial` gives exactly the fields no placement owns,
`update` is the parent's own update for `ClickedHelp` routed through the
assembly, and everything else (`Model`, `view`, ...) passes through:

<!-- docs-check
import type { Html, HtmlBuilder } from 'foldkit/html'
const ownUpdate = (model: Model, message: Message) =>
  message._tag === 'ClickedHelp' ? { model: { ...model, helpOpen: true } } : { model }
declare const view: (model: Model, h: HtmlBuilder<Message>) => Html
-->

```ts
const config = placements.runtime({
  Model,
  initial: { helpOpen: false },
  update: placements.update(ownUpdate),
  view,
})
```

Spread `config` into `Runtime.makeApplication` or `Runtime.makeElement` with the
rest of your options. The parent's own Subscriptions go in `subscriptions` and
its own Managed Resources in `managedResources`; the assembly merges them with
the items', defaulting to the items' when omitted. Assemblies that read the URL
pass their `url` from `placements.url`. For a hand-built `init` or config,
`placements.complete` checks it instead (below).

### What each call does

- **`Bundle.make(name, spec)`** collects the child's parts into a pure value.
  `Bundle.make({ name, ...spec })` is an equivalent form.
- **`Bundle.compose(fields).pipe(...)`** does the next four steps from one
  declaration; see [Composing a parent](#composing-a-parent).
- **`Bundle.declare(bundle, field)`** names where a placement will live: `fields`
  for the parent `Schema.Struct`, `cases` for its `defineMessageUnion`.
- **`Bundle.parent({ Model, Message })`** states the parent once, as the Schemas
  it already has, so nothing after it takes a type argument.
- **`Page.at(declared, config)`** places the bundle, checking that the field
  holds the bundle's Model and the parent Message has the wrapper variant, and
  lifting every part: `update` through `Update.foldChildStep`, Subscriptions
  through `Subscription.lift`, resources through `ManagedResource.lift`, and the
  view through `h.submodel`.
- **`Page.assemble(...items)`** is the one list of what joins the parent:
  placements, collections, and integration wiring. An integration's wiring
  brings its routing, startup step, Subscriptions, and contract the same way a
  placement brings its parts; see [Wiring](../../docs/wiring.md).
- **`placements.initial(rest)`** is the parent's initial Model and Commands:
  `rest` gives exactly the fields no placement owns, each placement's `init`
  writes its own slice, and each wiring's `init` runs after the placements',
  in list order. A placement whose `args` is a factory derives it from the
  base seed first (below). A placement's field may be given only when it holds an
  `Option` (below), to start the child as `None`. The check reads each
  placement's field from its Link; one whose path the types cannot read, a
  `Link.make` given a `string[]`, relaxes `rest` to `Partial<Model>`.
- **`placements.runtime(input)`** is the same assembled runtime config for an
  application whose `update` already routes every placement: `initial` rest
  becomes `init`, or an init function returning `assembly.initial(...)` is
  used as `init` when the seed needs runtime input, like the URL — never a
  full Model, so placement and wiring inits always run with their Commands.
  The `update`
  passes through checked; the own `subscriptions` and `managedResources`
  merge with the items', defaulting to the items', so an application that adds
  none passes neither. Assemblies that read the URL pass their `url` from
  `assembly.url`, as with `complete`. To route a narrow own update instead of
  a pre-routed one, compose it first: `update: assembly.update(own)`.
- **`placements.update(own)`** is the parent's update: a placement's or
  wiring's Message goes to its item and every other Message to `own`, whose
  Message is typed without the placements' wrappers (see
  [Reacting to a child's Messages](#reacting-to-a-childs-messages)). A tag
  wirings declare `shared` goes to each of them in list order and then to
  `own`, so URL mirrors and the application's routing all see `UrlChanged`.
  Without `own` they leave the Model unchanged.
- **`placements.url(onUrlChange)`** is the runtime URL config: `init` applies
  every wiring's `onUrl` to the Model, and a URL change becomes
  `onUrlChange`'s Message, which a wiring routes.
- **`placements.complete(config)`** returns the config unchanged. It exists to
  report wiring mistakes, below.

## The placed parts

Each placement exposes its parts in parent terms:

| Part | Type | Built from |
| --- | --- | --- |
| `placed.update(parent, message)` | `Option<Update.Return>`: `None` when the Message is not this placement's | `Update.foldChildStep` |
| `placed.init` | `Update.Step`: writes the child's initial Model and lifts its Commands | `Update.foldChildInit` |
| `placed.subscriptions` | a Subscriptions record keyed `Name@path/key` | `Subscription.lift` with a gate |
| `placed.resources` | a Managed Resources record keyed `Name@path/key` | `ManagedResource.lift` |
| `placed.view(parent, h, viewInputs?)` | `Html`; nothing while the child is absent | `h.submodel` |
| `placed.viewIn(slot)` | the same view under another slot id, to render one placement in two positions | `h.submodel` |
| `placed.helpers.name(...input)` | `Update.Step` for a programmatic entry point | `Update.foldChildStep` |

Keys are prefixed with the placement, so two placements of one bundle never
collide in `Subscription.aggregate`.

**A placed view is drawn again only when its child's Model changes.** A view
drawn without inputs is given its Model alone, so while the parent holds the
same child object the last drawing is handed back, and Foldkit neither runs
the view nor diffs its tree: a Message for one placement leaves every other
placement's drawing as it was. The child's Model changes identity exactly when
its `update` changed it (a no-op returns the Model it was given). A view
drawn with `viewInputs`, which a parent usually builds per render, is drawn
every time, and so is every view while a server renders. A view that reads
something outside its Model (a clock, a module's mutable state) opts out with
`memo: false` in the placement config. A collection's items are kept the same
way, each by its own Model.

## Args, OutMessages, and helpers

`update` receives the args as its third parameter, so behaviour can depend on
configuration without storing it in the Model. This counter emits an OutMessage
when it reaches its limit. `CounterModel`, `CounterMessage`, and the
`LimitReached` Schema are ordinary Schemas:

<!-- docs-check
const CounterModel = Schema.Struct({ count: Schema.Number })
type CounterModel = typeof CounterModel.Type
const CounterMessage = defineMessageUnion({ Clicked: {} })
const LimitReached = Schema.TaggedStruct('LimitReached', { count: Schema.Number })
-->

```ts
const Counter = Bundle.make('Counter', {
  Model: CounterModel,
  Message: CounterMessage,
  args: Schema.Struct({ limit: Schema.Number }),
  init: () => ({ model: { count: 0 } }),
  update: (model, _message, { limit }) => {
    const count = model.count + 1
    return count === limit
      ? { model: { count }, outMessage: LimitReached.make({ count }) }
      : { model: { count } }
  },
  helpers: {
    reset: (model: CounterModel, to: number) => ({ model: { ...model, count: to } }),
  },
})
```

A bundle with an OutMessage must be placed with `onOut`, which folds it into the
parent as a Step. The Step sees the parent with the child already written back,
and its `model` is typed from the scope:

```ts
const Clicks = Bundle.declare(Counter, 'clicks')
const CounterPage = Bundle.parent({
  Model: Schema.Struct({ ...Clicks.fields, reached: Schema.Number }),
  Message: defineMessageUnion({ ...Clicks.cases }),
})

const ClicksPlaced = CounterPage.at(Clicks, {
  args: { limit: 10 },
  onOut: outMessage => model => ({ model: { ...model, reached: outMessage.count } }),
})

ClicksPlaced.helpers.reset(0) // an Update.Step of the parent
```

A helper that needs the args, as `update` does, is given in a function of
them. Each placement calls that function with the args it holds, so two
placements of one bundle fill to their own limits:

```ts
const Filling = Bundle.make('Filling', {
  Model: CounterModel,
  Message: CounterMessage,
  args: Schema.Struct({ limit: Schema.Number }),
  init: () => ({ model: { count: 0 } }),
  update: model => ({ model }),
  helpers: ({ limit }) => ({
    fill: (model: CounterModel) => ({ model: { ...model, count: limit } }),
  }),
})

// A parent folding the child itself, with no placement, reads either form:
Bundle.helpersOf(Filling, { limit: 3 }).fill({ count: 0 }) // { model: { count: 3 } }
```

A placement reads them through the args it retains, so its derived args must
be resolved first, as for `update`. A preset (`with`) binds them.

### A parent's decision is its own Message and a helper

A parent's view sends the parent's own Message, saying what happened in its
terms; its `update` applies the decision through the child's helper. It does
not build the child's Message (`wrapper.make(Child.Message.X(...))`) in the
view: the fact is the parent's, and a helper such as a tree's `toggle` reads
what it needs from the child's own state, which the view would have to guess
from a drawing. `@foldkit/oxlint-plugin`'s `no-child-message-construction-in-root`
reports the other shape.

```ts
const ResetMessage = defineMessageUnion({ ...Clicks.cases, ClickedReset: {} })
const ResetPage = Bundle.parent({
  Model: Schema.Struct({ ...Clicks.fields }),
  Message: ResetMessage,
})
const ResetClicks = ResetPage.at(Clicks, { args: { limit: 10 }, onOut: Bundle.ignore })
const resetting = ResetPage.assemble(ResetClicks)

// The view sends ResetMessage.ClickedReset(); its only own Message lands here.
const updateResetting = resetting.update((model, _clickedReset) => ResetClicks.helpers.reset(0)(model))
```

The child's own Messages still reach it through the wrapper, from the view the
child draws and the Behaviors it attaches; a test or a demo that stands in for
a person may send them too. `follow`, below, is the exception: the Messages it
replays are the owner's answer to its own ask, built at the one boundary that
knows both.

- **`args`** is required when the bundle takes them, and checked against the
  args Schema when placed (or when a preset is made with `with`); a value that
  bypassed the types throws naming the placement.
- **`onOut`** is required when the bundle has an OutMessage, so one cannot be
  dropped by omission. Write `onOut: Bundle.ignore` to drop it on purpose.
- **Without an args Schema**, `Args` is inferred from `init`'s parameter
  annotation instead.
- **The `Model` and `Message` Schemas declare those types**, and `init`,
  `update`, `subscriptions`, `view` and the helpers are checked against them:
  `init` may write `heights: {}` or `status: 'idle'` and the Model stays the
  Schema's.
- **The bundle's services are what its Commands need**, gathered from `init`,
  `update` and each helper separately, so a helper whose Command yields a
  service needs no annotation, and the placement carries it to the runtime's
  `resources`. `make` takes no explicit generics.

### Derived args: `args` from the parent seed

`args` is a static value or a factory from the parent seed: the fields
`assembly.initial(rest)` was given, before any placement initialised. A child
whose initial state depends on what only the parent knows at startup — the
route, the authenticated user, the workspace — derives it instead of taking a
fixed value:

```ts sketch
const people = Page.at(PeopleDeclared, {
  args: parent => ({
    searchText: searchFromRoute(parent.route),
  }),
})

assembly.initial({ route: urlToAppRoute(url) })
```

The seed is `rest` plus empty collections, with no placement's fields in it.
The factory's parameter omits its own field, so reading it is a type error;
sibling fields are consistently absent at runtime, so read only seed fields
and placement order never matters. The result
is checked against the bundle's args Schema, naming the placement, then
retained for `update`, helpers, Subscriptions, and resources. Subscriptions
and resources that ignore `args` are readable before `initial()` runs; ones
built from a factory need it (or `runtime()`) first, and name the placement
when read too early. A factory runs once per seed it has seen: repeat
initializations over equal seeds reuse the retained args, so one `runtime`
flow derives once for its records and once is enough for its `init`. It never
re-runs against live state, so keep it pure of its seed — return the same args
for the same seed, and generate ids outside it. A factory on an optional child is skipped when `rest` starts the child as
`None`. On a Model no initialization produced, `update` derives per use
without retaining, so hand-built Models in tests fold with their own seed.

## Reacting to a child's Messages

An OutMessage is what a child chooses to tell its parent. Sometimes the parent
must react to what the child received instead: a socket's `Opened` or
`Failed`, a media query's change. `onMessage` in the placement config sees each
of the child's Messages as a Step of the parent, after the child has handled it
and after its `onOut`:

```ts
const Observed = Page.assemble(
  Page.at(Dark, { args: { query: '(prefers-color-scheme: dark)' } }),
  Page.at(Narrow, {
    args: { query: '(max-width: 40rem)' },
    // Help closes when the window becomes narrow.
    onMessage:
      ({ matches }) =>
      model => ({ model: matches ? { ...model, helpOpen: false } : model }),
  }),
)
```

It observes; the child still owns its own transition, and a helper, which is
not a Message, does not reach it. A collection's `onMessage` also receives the
item's key.

The parent's own update, given to `placements.update(own)`, never receives a
placement's wrapper: the placement takes it. Its Message is typed that way, as
`Bundle.OwnMessage<Message, typeof placements.placements>`, so an exhaustive
match over it needs no arm for `GotDarkMessage`. Match it with Effect's
`Match.valueTags`, which is exhaustive over the union it is given; a union's
own `Message.match` asks for every variant of the whole union.

```ts
import { Match } from 'effect'

type OwnMessage = Bundle.OwnMessage<Message, typeof Observed.placements>

const updateOwn = (model: Model, message: OwnMessage) =>
  Match.valueTags(message, {
    ClickedHelp: () => ({ model: { ...model, helpOpen: true } }),
  })

Observed.update(updateOwn)
```

A wiring's tags are strings at runtime, so a Message a wiring claims still
appears in `OwnMessage`.

## Drawing with what the parent holds

A child's view reads its own Model and the inputs the parent's view passes.
A fact only the parent holds, such as whether a write the child started has
been answered, reaches it through `viewInputs` in the placement config, which
rewrites those inputs at every draw:

<!-- docs-check
import * as Submodel from 'foldkit/submodel'
const Notice = Bundle.declare(
  Bundle.make('Notice', {
    Model: Schema.Struct({ text: Schema.String }),
    Message: defineMessageUnion({ Dismissed: {} }),
    init: () => ({ model: { text: '' } }),
    update: model => ({ model }),
  }).pipe(
    Bundle.withView(
      Submodel.defineView<
        { readonly text: string },
        { readonly _tag: 'Dismissed' },
        { readonly offline?: boolean | undefined }
      >((model, inputs, h) => h.p([], [inputs.offline === true ? 'Offline' : model.text])),
    ),
  ),
  'notice',
)
const Shelf = Bundle.parent({
  Model: Schema.Struct({ ...Notice.fields, online: Schema.Boolean }),
  Message: defineMessageUnion({ ...Notice.cases }),
})
-->

```ts
const Shown = Shelf.at(Notice, {
  // Whether the page is online is the page's to know; the notice draws it.
  viewInputs: (model, given) => ({ ...given, offline: !model.online }),
})
```

`given` is what `Shown.view(model, h, inputs)` was called with, and the
function returns the inputs the child's view takes as a pure read of the Model. `Crud.editor` places its form this way, so the drawn form reads busy
while its save is in flight.

A view that takes no inputs (`(model, h)`) refuses `viewInputs` as a type
error: it would never be called, so what it adds would never show. A bundle
made without a view takes it, since its view is the page's to draw: its
inputs are `NoView`, not `void`.

## Presets

`bundle.with(args)` binds the args, so a placement gives none:

```ts
const PrefersDark = MediaQuery.with({ query: '(prefers-color-scheme: dark)' })
Page.place(PrefersDark, 'dark')
```

`Page.place(bundle, field, config)` is `Page.at` without a separate declaration,
for a Message union built another way.

## Many of one: collections

A collection places a bundle once per key. The parent Model still owns every
item; the collection routes by key. For example, if the parent holds
`rows: { a: Row.Model, b: Row.Model }`, a `GotRowsMessage({ key: 'b', message })`
runs `Row.update` on `rows.b` and writes the updated item back into `rows.b`.

<!-- docs-check
const RowModel = Schema.Struct({ id: Schema.String, count: Schema.Number })
const RowMessage = defineMessageUnion({ Clicked: {} })
const Row = Bundle.make('Row', {
  Model: RowModel,
  Message: RowMessage,
  init: () => ({ model: { id: '', count: 0 } }),
  update: model => ({ model: { ...model, count: model.count + 1 } }),
})
-->

```ts
// Row is a bundle whose Model is { id: string, count: number }.
const RowsDeclared = Bundle.declareEach(Row, 'rows') // a record field and GotRowsMessage
const RowsPage = Bundle.parent({
  Model: Schema.Struct({ ...RowsDeclared.fields }),
  Message: defineMessageUnion({ ...RowsDeclared.cases }),
})
const Rows = RowsPage.each(RowsDeclared)

Rows.add('b', row => ({ ...row, id: 'b' })) // init, then prepare
Rows.remove('b')
```

- **`add(key, prepare?)`** writes the item from `init` and lifts its Commands. An
  item cannot see its key, so `prepare` lets the parent store what only it
  knows, such as the id. Adding an existing key replaces the item.
- **`remove(key)`** deletes the item. A Message that arrives later for that key
  leaves the parent unchanged.
- **`update`**, **`helpers.name(key, ...input)`**, and `onOut(outMessage, key)`
  work per item. `args` are given once, for every item.
- **`view(parent, h, key)`** renders one item and **`viewAll(parent, h)`** renders
  all of them, each in its own slot. An item drawn without inputs is drawn
  again only when its own Model changes, as a placement's view is, and its
  kept drawing is forgotten once the collection no longer holds it; `memo:
  false` in the config draws every item on every render.
- **`Page.placeEach(bundle, field, config)`** places without a declaration.
- **`placements.initial`** starts a collection empty unless `rest` gives it.

### Typed keys and order

Pass a key Schema, such as a branded id, and the key type follows through `add`,
`remove`, helpers, views, and `onOut`. Store items in an array when order
matters: a record puts integer-like keys such as `"2"` first. Ids in an array
must be unique, and an item is stored under its own id: give `add` a `prepare`
that sets the id to the key, as below, and keep it through `update`. Writing an
item whose id is not its key throws, since it could never be read back.

<!-- docs-check
import { Link } from 'foldkit-bundle'
const OrderedRowId = Schema.String.pipe(Schema.brand('RowId'))
const OrderedRowModel = Schema.Struct({ id: OrderedRowId, count: Schema.Number })
const OrderedRow = Bundle.make('OrderedRow', {
  Model: OrderedRowModel,
  Message: RowMessage,
  init: () => ({ model: { id: OrderedRowId.make(''), count: 0 } }),
  update: model => ({ model: { ...model, count: model.count + 1 } }),
})
const OrderedPage = Bundle.parent({
  Model: Schema.Struct({ rows: Schema.Array(OrderedRowModel) }),
  Message: defineMessageUnion({
    ...Link.keyedWrapper('GotOrderedRowMessage', RowMessage, OrderedRowId).cases,
  }),
})
-->

```ts
const RowId = Schema.String.pipe(Schema.brand('RowId'))
const GotOrderedRowMessage = Link.keyedWrapper('GotOrderedRowMessage', RowMessage, RowId)

// OrderedRow is a bundle whose Model has `id: RowId`; OrderedPage's Model has `rows: Array<…>`.
const OrderedRows = OrderedRow.each(
  OrderedPage.link.collectionById('rows', GotOrderedRowMessage, { id: row => row.id }),
)
OrderedRows.add(RowId.make('first'), row => ({ ...row, id: RowId.make('first') }))
OrderedRows.remove(RowId.make('first')) // a RowId, not a string
```

**Subscriptions restart together.** Each child Subscription becomes one parent
entry over every item. Adding or removing an item, or changing any item's
dependencies, restarts that entry's stream for every item. A child entry with
`keepAliveEquivalence` stays alive while the keys are unchanged, and each item
reads its own latest dependencies. A bundle with Managed Resources cannot be
placed per key; the type says why.

## Components with separate parts: `Bundle.fromParts`

`@foldkit/ui` components export `Model`, `Message`, and an `init` that returns
only the Model, and `create()` returns their `{ update, view }` pair.
`Bundle.fromParts` takes them as they are. A bundle's `init` returns a Model and
Commands; a component whose open state needs Commands (such as `Dialog.boot`)
runs `boot` inside `init` and returns its Model and Commands from there.

```ts
import * as Tabs from '@foldkit/ui/tabs'

type Section = 'general' | 'billing'

const SectionTabs = Bundle.fromParts('SectionTabs', {
  Model: Tabs.Model,
  Message: Tabs.Message,
  init: (config: Tabs.InitConfig) => Tabs.init(config),
  parts: Tabs.create<Section>(),
})

const TabsDeclared = Bundle.declare(SectionTabs, 'tabs')
const TabsPage = Bundle.parent({
  Model: Schema.Struct({
    ...TabsDeclared.fields,
    section: Schema.Literals(['general', 'billing']),
  }),
  Message: defineMessageUnion({ ...TabsDeclared.cases }),
})
const TabsPlaced = TabsPage.at(TabsDeclared, {
  args: { id: 'sections' },
  onOut: selected => model => ({ model: { ...model, section: selected.value } }),
})
```

The component's view inputs pass through:
`TabsPlaced.view(model, h, { tabs, selectedValue, ariaLabel, toView })`.
`fromParts` accepts `subscriptions` and `helpers` too, but no Managed Resources.
[`test/fromParts.test.ts`](test/fromParts.test.ts) runs this example.

## A Link without a Bundle: `Update.foldChild`

A page with a dozen `@foldkit/ui` components rarely wants a Bundle for each:
each is one field, one `Got*Message` variant, and one line in `update`. Foldkit's
`Update.foldChild` already folds such a child, given where it lives: `read`,
`write` and `toParentMessage`. A Link is exactly those three, so spread one in
and give the component's `update`:

```ts standalone
import * as Tabs from '@foldkit/ui/tabs'
import { Schema } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import * as Update from 'foldkit/update'
import { Link } from 'foldkit-bundle'

const Section = Schema.Literals(['general', 'billing'])
type Section = typeof Section.Type
const SectionTabs = Tabs.create<Section>()

const Model = Schema.Struct({ tabs: Tabs.Model, section: Section })
type Model = typeof Model.Type
const Message = defineMessageUnion({ GotTabsMessage: { message: Tabs.Message }, Saved: {} })
type Message = typeof Message.Type

const tabs = Link.field<Model>()('tabs', Link.wrapper(Message.GotTabsMessage))

const foldTabs = Update.foldChild({
  ...tabs,
  update: SectionTabs.update,
  foldOutMessage: Tabs.OutMessage.match<Update.Step<Model, Message>, Tabs.OutMessage<Section>>({
    Selected:
      ({ value }) =>
      model => ({ model: { ...model, section: value } }),
  }),
})

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    GotTabsMessage: ({ message }) => foldTabs(model, message),
    Saved: () => ({ model }),
  })
```

- **`Link.wrapper(Message.GotTabsMessage)`** builds the wrapper from a variant
  the parent's union already declares, so the tag is written once. A variant
  with fields beside `message` is refused, since a wrapped Message would lack
  them.
- **The same Link serves every entry point:** `Update.foldChildStep({ ...link,
  update: Dialog.open, foldOutMessage })` for one that takes no Message, and
  `link.toParentMessage` for the view's `h.submodel` and `Subscription.lift`.
  Its init folds through `Link.foldInit`, since init has no parent yet to read:

```ts
const init = (): Update.Return<Model, Message> =>
  Update.foldChildInit(
    { model: Tabs.init({ id: 'sections' }) },
    Link.foldInit(tabs, { section: 'general' }),
  )
```
- **An ignored Message leaves the parent as it was.** `foldChild` writes the
  child back even when its update returned the child it was given; the writes
  of `Link.field` and `Link.optional` then return the parent itself, so the
  page does not redraw. A `write` given to `Link.make` copies as written;
  placements guard it, `foldChild` does not.

Nothing here is placed: there is no `placements.update` routing, and the
component's Subscriptions are lifted by hand. When a component is placed in
several parents, or its Subscriptions are the part that gets forgotten, make it
a Bundle with `Bundle.fromParts` above.
[`examples/foldkit/ui-showcase`](../../examples/foldkit/ui-showcase) folds its
thirty-eight components this way.

### The two halves at once: `Link.child`

Hand-rolling `foldChild` plus an `h.submodel` restates the field, the wrapper,
and the slot. `Link.child(link, update, view, slotId)` states them once and
yields the fold for `update` and the drawing for `view`, so one placement drives
both; an absent child (`Link.optional`) draws nothing.

<!-- docs-check standalone
import { Schema } from 'effect'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import * as Update from 'foldkit/update'
import { Link } from 'foldkit-bundle'
const PostsModel = Schema.Struct({ count: Schema.Number })
type PostsModel = typeof PostsModel.Type
const PostsMessage = defineMessageUnion({ Opened: {} })
type PostsMessage = typeof PostsMessage.Type
const Posts = {
  update: (model: PostsModel, _message: PostsMessage) => ({ model: { count: model.count + 1 } }),
}
const PostsShell = (model: PostsModel, h: HtmlBuilder<PostsMessage>): Html =>
  h.p([], [String(model.count)])
const Model = Schema.Struct({ posts: PostsModel })
type Model = typeof Model.Type
const GotPosts = Link.wrapper('GotPostsMessage', PostsMessage)
const Message = defineMessageUnion({ ...GotPosts.cases, Saved: {} })
type Message = typeof Message.Type
const postsLink = Link.field<Model>()('posts', GotPosts)
-->

```ts
const posts = Link.child(postsLink, Posts.update, (page, draw) => PostsShell(page, draw), 'posts')

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message, unknown>>(message, {
    GotPostsMessage: ({ message }) => posts.update(model, message),
    Saved: () => ({ model }),
  })

const view = (model: Model, h: HtmlBuilder<Message>) => h.main([], [posts.view(model, h)])
```

A child with view inputs, or with OutMessages of its own, stays hand-rolled:
`Link.child` takes a plain `update` and `view` and lifts neither. Its drawing
is kept while the child's Model is the same object, as a placement's is;
`Link.child(link, update, view, slotId, { memo: false })` draws it every time.

[`test/child.test.ts`](test/child.test.ts) runs it, and the CMS studio
([`examples/cms/src/apps/studioApp.ts`](../../examples/cms/src/apps/studioApp.ts))
draws its two sections this way.

### An ask that waits for its owner: `follow`

An address can ask something of a child that has no Model yet — a block to
select once the page loads, a preview to show once the entry arrives.
`follow`, exported beside `Bundle` and `Link`, wraps an update result and, while a pending ask waits and its
owner is ready, sends the ask through the owner's own Messages and lets it go:

<!-- docs-check standalone
import { Option, Schema } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import { Bundle, Link } from 'foldkit-bundle'
const EditorModel = Schema.Struct({
  status: Schema.Literals(['Loading', 'Ready']),
  selected: Schema.String,
})
const EditorMessage = defineMessageUnion({ Selected: { id: Schema.String } })
const EditorBundle = Bundle.make('Editor', {
  Model: EditorModel,
  Message: EditorMessage,
  init: () => ({ model: { status: 'Loading' as const, selected: '' } }),
  update: (model, message) => ({ model: { ...model, selected: message.id } }),
})
const PageModel = Schema.Struct({
  editor: EditorModel,
  linked: Schema.Option(Schema.Struct({ block: Schema.String })),
})
type PageModel = typeof PageModel.Type
const PageMessage = defineMessageUnion({ GotEditor: { message: EditorMessage } })
type PageMessage = typeof PageMessage.Type
const EditorPage = {
  placed: EditorBundle.at(Link.field<PageModel>()('editor', Link.wrapper(PageMessage.GotEditor))),
}
const baseUpdate = (model: PageModel, _message: PageMessage) => ({ model })
-->

```ts
import { follow } from 'foldkit-bundle'

const followLinked = follow(EditorPage.placed, {
  pending: model => model.linked,
  release: model => ({ ...model, linked: Option.none() }),
  ready: editor => editor.status !== 'Loading',
  toMessages: ask => [EditorMessage.Selected({ id: ask.block })],
})

const update = (model: PageModel, message: PageMessage) => followLinked(baseUpdate(model, message))
```

Nothing happens without a pending ask, without the child, or before it is
ready — each returns the result untouched, pending kept. An ask that
translates to no Messages is still let go. Apply the step outside whatever
installs a loaded value, so the owner looks ready when it is read; and keep
the pending ask where the address can rewrite it while it waits, or a reload
during the load loses it.

`ready` and `toMessages` also see the Model the ask was held in, for what
only it knows. `send` replaces the dispatch when the ask must travel further
than the placement — through the full update with its hooks, rather than the
placement's own fold.

## Bodies that load on demand: `Bundle.lazy`

A bundle's declaration is what the parent Schema and the boot need: `Model`,
`Message`, `args`, `init`, and the `subscriptions`, `resources` and `helpers`
Foldkit wires at boot. Its `update` and `view` can live in a chunk that loads
on the first Message inside the bundle:

```ts sketch
const Upload = Bundle.lazy(
  {
    name: 'Upload',
    Model: UploadModel,
    Message: UploadMessage,
    init: () => ({ model: { name: '', percent: 0 } }),
    // Shown until the bodies load. Its handlers are what ask for them.
    while: Submodel.defineView<UploadModel, UploadMessage>((model, h) =>
      h.li([h.OnClick(UploadMessage.Progressed({ percent: 0 }))], [model.name]),
    ),
  },
  () => import('./upload.js').then(chunk => chunk.body),
)
```

The chunk exports a `Bundle.Body`, the `update` and the `view`:

<!-- docs-check standalone
import { Schema } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import * as Submodel from 'foldkit/submodel'
import { Bundle } from 'foldkit-bundle'
const UploadModel = Schema.Struct({ name: Schema.String, percent: Schema.Number })
type UploadModel = typeof UploadModel.Type
const UploadMessage = defineMessageUnion({ Progressed: { percent: Schema.Number } })
type UploadMessage = typeof UploadMessage.Type
-->

```ts
export const body: Bundle.Body<UploadModel, UploadMessage, void, never, never, void> = {
  update: (model, message) => ({ model: { ...model, percent: message.percent } }),
  view: Submodel.defineView<UploadModel, UploadMessage>((model, h) =>
    h.li([], [`${model.name} ${model.percent}%`]),
  ),
}
```

Until the bodies load, a Message reaching `update` leaves the Model as it is
and returns one Command, which loads them and yields the same Message again,
so nothing is lost and the Model ends where an eager bundle's would; the view
renders `while`, or nothing. `Upload.load()` loads them ahead of time, once,
and `Upload.isLoaded()` says whether they have. A load that fails is
forgotten, so the next Message or `load()` tries again: on the Message path
the failure is logged, no crash view appears, and the page keeps showing
`while` until a later Message starts the load again. A body that arrives while
`while` is drawn is drawn at that Message: if the bodies' `update` returns the
Model it was given, the bundle hands back an equal copy once, since Foldkit
redraws only for a new Model. A `load()` that finishes with no Message at all
(a prefetch) draws at the bundle's next Message. Placed, extended or preset
with `with`, the bundle stays lazy.

A Message that arrives before the bodies load passes through `update` twice:
once as the no-op that starts the load, and again when the load re-yields it.
The bundle's own Model ends where an eager bundle's would. Two things see both
passes: a `Bundle.mapUpdate` wrapper around the bundle, and anything that
replays recorded Messages through `update` after the load, such as Foldkit
DevTools time travel, which then applies that Message twice. Load the bodies
before the first interaction, as `foldkit-ssr` does before boot, or with
`load()` when the page is idle, and no Message arrives early. `subscriptions`, `resources` and
`helpers` stay in the declaration because Foldkit starts the first two at
boot and a helper runs synchronously; none can wait for a chunk.
[`test/lazy.test.ts`](test/lazy.test.ts) runs this on the Foldkit runtime.
`foldkit-ssr` loads every lazy bundle in a page's `lazy` list before it
renders or boots, so a server-rendered page never shows `while`.

## Services that load on demand: `Resource`

A service in the runtime's `resources` Layer ships in the entry chunk, even
when only a sign-in uses it. `Resource.lazy` keeps its code in a chunk of its
own, loaded the first time a Command asks for it. The entry names the service
by its type:

<!-- docs-check standalone
import { Context, Effect, Layer, Schema } from 'effect'
import * as Command from 'foldkit/command'
import { defineMessageUnion } from 'foldkit/message'
import { Resource } from 'foldkit-bundle'
const Message = defineMessageUnion({ Paid: { receipt: Schema.String }, FailedToPay: {} })
-->

```ts
// The entry chunk: the service's identity and shape, no implementation.
class Payments extends Context.Service<
  Payments,
  { readonly charge: (cents: number) => Effect.Effect<string> }
>()('app/Payments') {}

const Pay = Command.define('Pay', {
  args: { cents: Schema.Number },
  messages: [Message.Paid, Message.FailedToPay],
  execute: ({ cents }) =>
    Effect.gen(function* () {
      const payments = yield* Resource.get(Payments)
      return Message.Paid({ receipt: yield* payments.charge(cents) })
    }).pipe(Effect.catchTag('ResourceLoadError', () => Effect.succeed(Message.FailedToPay()))),
})
```

The chunk exports the Layer that builds it, and the entry's `resources`
names the chunk:

```ts sketch
// payments.ts
export const layer = Layer.succeed(Payments, { charge: cents => Effect.succeed(`paid ${cents}`) })

// the entry
resources: Resource.lazy(Payments, () => import('./payments.js').then(chunk => chunk.layer)),
```

- `Resource.lazy(Tag, load)` is a Layer, merged into `resources` like any
  other. Building it imports nothing.
- `Resource.get(Tag)` is what a Command yields. The first one imports the
  chunk and builds its Layer into the runtime's scope; Commands asking while
  it loads wait for that one load, and every later one gets the same service.
  The service is released when the runtime is.
- Its requirement is `Resource.Lazy<Tag>`, so the application's `Services`
  names that, not the service: a Command typed by it is a Command that may
  wait for a chunk.
- A failed import fails the Command with `Resource.LoadError`
  (`'ResourceLoadError'`), and the next `get` imports again. The loaded Layer
  may not fail: a failure it cannot recover from is a defect
  (`Layer.orDie`).
- `Resource.prefetch(Tag)` starts the load and returns at once. Run it from
  a Subscription or a Command when the reader shows intent (a field focused,
  a link pointed at), so the `get` after it waits for nothing.
- A test gives the same entry a fake:
  `Resource.lazy(Payments, async () => Layer.succeed(Payments, fake))`.

The [auth example](../../examples/auth) loads Yielded's client this way, and
[`test/resource.test.ts`](test/resource.test.ts) holds the cases above.

## Extending a bundle

Bundles are pipeable. Each combinator returns a new bundle and leaves the
original unchanged, and its callbacks are typed from the bundle:

<!-- docs-check standalone
import { Schema } from 'effect'
import type * as Update from 'foldkit/update'
import { defineMessageUnion } from 'foldkit/message'
import { Bundle, Link } from 'foldkit-bundle'
const MediaQueryModel = Schema.Struct({ matches: Schema.Boolean })
const MediaQueryMessage = defineMessageUnion({ Changed: { matches: Schema.Boolean } })
const MediaQuery = Bundle.make('MediaQuery', {
  Model: MediaQueryModel,
  Message: MediaQueryMessage,
  args: Schema.Struct({ query: Schema.String }),
  init: () => ({ model: { matches: false } }),
  update: (_model, message) => ({ model: { matches: message.matches } }),
})
const Dark = Bundle.declare(MediaQuery, 'dark')
const Narrow = Bundle.declare(MediaQuery, 'narrow')
const Model = Schema.Struct({ ...Dark.fields, ...Narrow.fields, helpOpen: Schema.Boolean })
type Model = typeof Model.Type
const Message = defineMessageUnion({ ...Dark.cases, ...Narrow.cases, ClickedHelp: {} })
type Message = typeof Message.Type
const Page = Bundle.parent({ Model, Message })
const CounterModel = Schema.Struct({ count: Schema.Number })
type CounterModel = typeof CounterModel.Type
const Counter = Bundle.make('Counter', {
  Model: CounterModel,
  Message: defineMessageUnion({ Clicked: {} }),
  init: () => ({ model: { count: 0 } }),
  update: model => ({ model: { count: model.count + 1 } }),
})
const GotSidebarMessage = Link.wrapper('GotSidebarMessage', MediaQueryMessage)
const SidebarPage = Bundle.parent({
  Model: Schema.Struct({ sidebar: MediaQueryModel, open: Schema.Boolean }),
  Message: defineMessageUnion({ ...GotSidebarMessage.cases }),
})
interface Clock {
  readonly now: () => number
}
declare const clockUpdate: (model: Model, message: Message) => Update.Return<Model, Message, Clock>
-->

```ts
const LoggedCounter = Counter.pipe(
  Bundle.rename('LoggedCounter'),
  Bundle.mapUpdate(update => (model, message, args) => {
    console.log(message._tag)
    return update(model, message, args)
  }),
  Bundle.withHelpers({ clear: (model: CounterModel) => ({ model: { ...model, count: 0 } }) }),
)
```

`mapInit`, `mapView`, `withView`, and `withSubscriptions` complete the set.
`mapUpdate` layers run outer then inner. `mapView` wraps the view a bundle has,
keeping its inputs; `withView` gives a bundle a view with inputs of that view's
own, which is how a package that only draws (such as `foldkit-mixins-form`)
adds a view to a bundle it did not write.

## Gates and custom Links

`when` in a placement config is the parent's own gate: while it returns
`false`, the placement's Subscriptions and resources stop. An absent child also
stops them, renders nothing, and ignores its Messages.

```ts
Page.place(MediaQuery, 'narrow', {
  args: { query: '(max-width: 40rem)' },
  when: model => !model.helpOpen,
})
```

A child that is not a top-level field is placed through a Link, with
`bundle.at(link, config)` and `bundle.each(link, config)`. The scope builds Links
without restating the parent, and Links are pipeable:

```ts
// SidebarPage's Model is { sidebar, open }; GotSidebarMessage is Link.wrapper('GotSidebarMessage', MediaQueryMessage).
const Sidebar = MediaQuery.at(
  SidebarPage.link
    .field('sidebar', GotSidebarMessage)
    .pipe(Link.when((model: typeof SidebarPage.Model.Type) => model.open)),
  { args: { query: '(min-width: 60rem)' } },
)
```

| Link | The child is |
| --- | --- |
| `Page.link.field(key, wrapper)` or `Link.field<Parent>()(…)` | a struct field, always present |
| `Page.link.optional(key, wrapper)` or `Link.optional<Parent>()(…)` | an `Option` field; absent while `None` |
| `Page.link.collection(key, keyedWrapper)` or `Link.collection<Parent>()(…)` | a record of items by key |
| `Page.link.collectionById(key, keyedWrapper, { id })` or `Link.collectionById<Parent>()(…)` | an array of items, in order |
| `outer.pipe(Link.andThen(inner))` | inside another placed child |
| `link.pipe(Link.when(predicate))` | gated by the parent |
| `Link.make({ read, write, wrapper, path })` | anywhere a lens can reach |

`Link.wrapper(tag, ChildMessage)` and `Link.keyedWrapper(tag, ChildMessage, key?)`
build the parent variants a Link carries; `Link.wrapper(Message.GotXMessage)`
takes one the parent's union already declares. When `rest` gives a placement's
top-level field, `placements.initial` keeps that value and skips its `init`, so
an optional child can start as `None`. A nested placement is always initialised,
inside whatever `rest` gave, and outer placements initialise before nested ones.
A `Link.make` whose `path` is one literal segment, `path: ['sidebar']`, names
that top-level field to `initial`, as `field` and `optional` do.

## Services

When the parent's own update needs services, name them on the scope:

```ts
// clockUpdate: (model: Model, message: Message) => Update.Return<Model, Message, Clock>
Page.withServices<Clock>()
  .assemble(Page.at(Dark, { args: { query: '(prefers-color-scheme: dark)' } }))
  .update(clockUpdate)
```

## Completeness: the wiring mistakes

`placements.complete(config)` turns each of these into a type error at the
property that is wrong:

| Mistake | Reported at |
| --- | --- |
| An `update` missing placement wrappers (such as a hand-written narrower union) | `update` |
| `subscriptions` not built with `placements.subscriptions(own)` | `subscriptions` |
| `managedResources` not built with `placements.resources(own)`, when a placement has resources | `managedResources` |
| `init` not returning `placements.initial(rest)`, when a wiring runs startup Commands | `init` |
| `url` not built with `placements.url(onUrlChange)`, when a wiring reads the URL | `url` |

`placements.runtime(input)` checks the same mistakes it can still make —
`update`, an unbranded init function, and `url` — and derives the rest:
`subscriptions` and `managedResources` default to the items', so an
application that adds none passes neither. Prefer it wherever the `update`
already routes every placement (route a narrow one with
`assembly.update(own)` first); keep `complete` for configs assembled by
hand.

**Annotate the parameters of callbacks written inline in the config.**
`makeApplication`'s `init: (url: Url) => …` and `routing.onUrlChange: (url: Url)
=> …` need their types written. TypeScript does not infer from an object literal
holding an unannotated callback until it has typed that callback, and the
runtime's config is overloaded, so nothing types it through `complete`: the
config falls back to what `complete` requires of any config, and every check
fails, beginning with `update`'s. The `update` error says so.

Pass the parent's own records through the same call:
`placements.subscriptions(ownSubscriptions)`. A duplicate key throws at startup,
as `Subscription.aggregate` does. A placement whose wrapper variant is missing from
the parent Message is reported earlier: at `Page.at`, `Page.place`, or `Page.each`,
or by `assemble`'s own type check.

`Page.assemble` also fails at startup when two items share a key, and, naming
both, when two claim one Message tag (two placements sharing a wrapper, or
two wirings handling one tag that neither declares `shared`) or a Managed
Resource tag. `placements.resources(own)` fails the same way when the
parent's own resource shares an item's tag.

## Lower-level API

The scope is sugar over these, which remain for code that composes by hand:

| Call | What it is |
| --- | --- |
| `Bundle.assemble<Model, Message, Services>()([...])` | `Page.assemble` without a scope |
| `placements.route(model, message)` | `update`'s routing, as an `Option` |
| `placements.init` | every single placement's init, then each wiring's, as one `Update.Step` |
| `declared.at<Model>()(config)`, `declaredEach.each<Model>()(config)` | a declaration placed without a scope |

## A union Model: a Link per branch

A Link is a lens, and a lens need not be a struct field. When the parent Model
is itself a union (`LoggedOut | LoggedIn`), each branch is a child that is
present only while the Model is on it. Write one `Link.make` per branch whose
`read` answers `Option.none()` on the other branches:

```ts standalone
import { Match, Option, Schema } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import { taggedStruct } from 'foldkit/schema'
import * as Update from 'foldkit/update'
import { Link } from 'foldkit-bundle'

const LoggedOut = taggedStruct('LoggedOut', { route: Schema.Literals(['Home', 'Login']) })
const LoggedIn = taggedStruct('LoggedIn', { session: Schema.String, draftName: Schema.String })
const Model = Schema.Union([LoggedOut, LoggedIn])
type Model = typeof Model.Type

const LoggedInMessage = defineMessageUnion({ ChangedName: { name: Schema.String } })
type LoggedInMessage = typeof LoggedInMessage.Type

const Message = defineMessageUnion({
  SucceededLogin: { session: Schema.String },
  RequestedLogout: {},
  GotLoggedInMessage: { message: LoggedInMessage },
})
type Message = typeof Message.Type

const loggedIn = Link.make({
  read: (model: Model) =>
    Match.value(model).pipe(
      Match.tagsExhaustive({
        LoggedOut: () => Option.none(),
        LoggedIn: branch => Option.some(branch),
      }),
    ),
  write: (_model: Model, branch: typeof LoggedIn.Type): Model => branch,
  wrapper: Link.wrapper(Message.GotLoggedInMessage),
  path: [],
})

const foldLoggedIn = Update.foldChild({
  ...loggedIn,
  update: (branch: typeof LoggedIn.Type, message: LoggedInMessage) =>
    LoggedInMessage.match<Update.Return<typeof LoggedIn.Type, LoggedInMessage>>(message, {
      ChangedName: ({ name }) => ({ model: { ...branch, draftName: name } }),
    }),
})

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    SucceededLogin: ({ session }) => ({ model: LoggedIn({ session, draftName: '' }) }),
    RequestedLogout: () => ({ model: LoggedOut({ route: 'Home' }) }),
    GotLoggedInMessage: ({ message }) => foldLoggedIn(model, message),
  })
```

- **Reading and writing happen only while the branch is active.** A
  `GotLoggedInMessage` that arrives on `LoggedOut` finds `read` empty, and
  `foldChild` returns the Model it was given, so a late Message from a signed-out
  page redraws nothing. `write` replaces the whole Model with the branch.
- **The transition initializes the branch, not the Link.** Login builds the
  `LoggedIn` Model from values only known then (here the session), and logout
  returns a fresh `LoggedOut`, which drops the signed-in Model and everything
  in it. `Link.foldInit` and `placements.initial(rest)` write a child into a
  field of a struct parent, so they have nothing to do here.
- **Lifecycle follows the branch.** The Link ignores Messages for an inactive
  branch; a Subscription that branch needs is declared on the parent and reads
  the same `Match` over the Model, so it stops when the Model leaves the
  branch. A `Link.make` whose `path` is empty names no top-level field.
- **Branch on the union through its match.** `Match.tagsExhaustive` (or the
  union's own `match`) makes a new variant a type error here; a
  `model._tag === 'LoggedIn'` ternary would not.

Nothing in this is a helper: it is the same `read`, `write` and
`toParentMessage` that `Update.foldChild` takes everywhere. The Foldkit
[auth port](../../examples/foldkit/auth) is this shape in full, with each
branch's OutMessages folding the login and logout transitions; a helper that
writes the `read` and `write` is worth adding only once a second adopter
repeats them.

## Limits

- **Managed Resources are provided by tag.** The Foldkit runtime provides a
  resource through its `ManagedResource.tag`, so two placements of one bundle
  that use the same tag would replace each other. `Page.assemble` refuses that.
  When a bundle with resources is placed more than once, make the bundle from a
  function that takes the tag, one tag per placement, as
  [`test/runtime.test.ts`](test/runtime.test.ts) does.
- **Collections restart item streams together.** Keeping other items' streams
  running while one is added needs a dependency-change signal from Foldkit's
  runtime.
- **Collections cannot hold resources**, for the tag reason above.

## Next

- Check placement ownership beside Sync and Remote: [`foldkit-bundle-surface`](../bundle-surface/README.md).
- Compare hand-wired Submodels with Bundles side by side: [Bundle versus Submodel](../../docs/bundle-vs-submodel.md).
- See a full settings page built from placements: [`examples/bundle`](../../examples/bundle/README.md).
- Wire Remote, Mirror, Sync, and Agent into one assembly: [Wiring](../../docs/wiring.md).
