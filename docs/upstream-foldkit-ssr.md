# Upstream plan: what `foldkit-ssr` asks of Foldkit

**Status:** proposals 1 and 2 filed on 2026-09-24 as
[foldkit#1447](https://github.com/foldkit/foldkit/issues/1447) and
[foldkit#1448](https://github.com/foldkit/foldkit/issues/1448), and
proposal 3 as the question
[foldkit#1449](https://github.com/foldkit/foldkit/issues/1449), filed early at
the owner's request rather than after `foldkit-ssr` is published. On
2026-09-29 the envelope moved onto the stamped root, so a resumed page is a
`Rendered` result with no upstream change, and proposal 2 now asks for a
per-request head channel instead of JSON payloads; the issue needs a comment
to that effect. Checked against Foldkit `main` at `95fed7fdaf`
(2026-09-23) and the published 0.163.0.

`foldkit-ssr` works on Foldkit 0.165 with no upstream change: every phase of
[its plan](./design/ssr-PLAN.md) is built on public API plus behaviour Foldkit
already tests. This document is the short list of changes that would remove a
workaround or close an integration gap, ordered by how likely each is to be
merged, with the evidence each one needs and the drafts to send.

## What Foldkit will expect

These come from Foldkit's `CONTRIBUTING.md` and `AGENTS.md`. A proposal that
misses one gets review comments about it before anyone reads the idea.

- **A concrete framework-level use case.** Foldkit's `AGENTS.md` says to
  weigh the external consumer base but "not invoke hypothetical consumers to
  justify speculative complexity". Each proposal below names the code in this
  repository that needs it today, and the Foldkit users who would hit the
  same gap.
- **Elm Architecture first.** Maintainers push back on anything that weakens
  unidirectional data flow, Messages as facts, the Model as single source of
  truth, or side effects confined to Commands. Nothing below adds state
  outside the Model or a second way to dispatch.
- **An issue before a pull request** for anything that shapes API. The recent
  outside contribution #1433 closed an issue, #1432, that stated the need
  first. Proposal 1 is small enough to go straight to a pull request; 2 and 3
  start as issues.
- **The change is whole.** A public export carries TSDoc. The docs page,
  `packages/website/src/page/core/serverRendering.md`, changes in the same
  pull request, with any example as a snippet under
  `packages/website/src/snippet/`, never a fence in the page. A changeset
  ships with it: `minor` for a new export or option, since Foldkit is pre-1.0;
  renamed to describe the change; written as release notes with each
  paragraph on one line.
- **Their style, not ours.** `Readonly<{...}>` for inline object types,
  Schema types, `Option` for absence, no bracket indexing, no `switch`, no
  comments except TSDoc and a sparing `// NOTE:`. No em dashes anywhere,
  including the changeset and the pull request.
- **Their commits.** Conventional Commits scoped by package directory:
  `feat(foldkit): ...`, with a subject that names the mechanism and a body
  that says what was wrong before what changed. Prose wraps at 80 columns.
  No AI co-author trailer and no mention of an assistant: the commit-msg hook
  rejects one, and `CONTRIBUTING.md` forbids the other. This repository's
  `Claude-Session` line must not reach an upstream commit.
- **Their checks.** `pnpm pre-push` runs what CI runs: build, typecheck,
  every test, lint, `check:dead-code` (no unused exports), the changeset
  checks, and a Chromium pass over the website. A pull request goes up only
  after it passes locally.

## Proposal 1: export the build attribute

**Ask.** Export `FOLDKIT_BUILD_ATTRIBUTE`, the `data-foldkit-build` stamp,
from `foldkit/experimental/server`, beside `FOLDKIT_APP_ATTRIBUTE` and
`FOLDKIT_FLAGS_ATTRIBUTE`.

**Why Foldkit would want it.** The build id is the first thing any hydration
handoff checks, and Foldkit's own docs tell users to rely on the attribute: "a
browser test can wait for `[data-foldkit-build]` to disappear". Today that
test has to spell the string, while the other two stamps are importable. The
constant already exists internally as `HYDRATION_BUILD_ATTRIBUTE` in
`src/buildToken.ts`; the change is one export under the public naming.

**Why we need it.** `foldkit-ssr` compares the stamp with its own build id
before it reads its envelope, in the order Foldkit checks a page. It hard-codes
`'data-foldkit-build'` in `packages/ssr/src/index.ts` and keeps a test that
pins the string to what Foldkit stamps.

**The change.**

- `src/hydrationMarker.ts`: add `FOLDKIT_BUILD_ATTRIBUTE` with TSDoc in the
  style of its neighbours: what the stamp holds, who writes it, who reads and
  removes it, and that a refused handoff keeps it. Have `buildToken.ts` use
  it, so there is one definition.
- `src/experimental/server/public.ts` and its `index.ts`: export it beside the
  other two.
- A test that a hydratable `renderToString` stamps the root under the
  exported name, and that `Runtime.hydrate` removes it on adoption. The
  second may already exist under the literal; switch it to the constant.
- Docs: in "The hydration handoff", name the constant where the attribute is
  described, and use it in the snippet that waits for adoption if there is
  one.
- Changeset `export-build-attribute.md`, `'foldkit': minor`:

  > `foldkit/experimental/server` now exports `FOLDKIT_BUILD_ATTRIBUTE`, the `data-foldkit-build` attribute a hydratable render stamps on the application root. It sits beside `FOLDKIT_APP_ATTRIBUTE` and `FOLDKIT_FLAGS_ATTRIBUTE`, so code that reads the hydration handoff, such as a browser test waiting for the client to take the page over, no longer spells the attribute by hand.
  >
  > The attribute and its behaviour have not changed. The client still removes it when it adopts the root, and a refused handoff still keeps it.

- Commit: `feat(foldkit): export FOLDKIT_BUILD_ATTRIBUTE from the server
  module`, with a body saying the other two stamps were importable and this
  one had to be spelled.

**Route.** Straight to a pull request. It is one export of an existing
constant under an existing naming scheme, and the docs already describe the
attribute as something to rely on.

**Afterwards, here.** Replace the local constant with the import and delete
the pinning test.

## Proposal 2: let a `Rendered` result carry the entry's own head markup

**Ask.** A way for a server entry to add its own per-request `<head>` markup
(a plan's `meta` tags, the CSS its markup uses) while still returning
`Rendered`, so `toResponse`, `handleRequest` and the built-in `prerender`
place it with the same safety they give the `Document` head fields.

**History.** This proposal started as JSON payloads beside the root, for the
resume envelope: a `Rendered` result then had no room for per-request data, so
an entry with any had to answer `Responded`, which `prerender` refuses, and
`foldkit-ssr` shipped its own `SSR.generate` for that reason alone. The
envelope has since moved onto the stamped root as an attribute, beside
Foldkit's own app and build stamps, which `injectIntoTemplate` accepts and
hydration adopts: a resumed page is a `Rendered` result today, with no
upstream change. What still has no channel is the head: `meta` and per-page
styles stay behind in `SSR.generate`, which owns its template, and a served
page goes without them.

**The gap.** A `Rendered` result holds a `RenderedApplication` plus status and
headers. `injectIntoTemplate` accepts, beside the root, only Foldkit's own
`Document` head fields and Flags script, so an entry with any other per-request
head markup has nowhere to put it. That costs two things:

- **Static generation.** `foldkit-ssr`'s `SSR.generate` owns its template and
  writes `meta` and per-page styles into the head. A served page carries its
  styles in its root (`styles`) but goes without `meta`: the script brings
  what the first paint needs, and crawlers never see the tags.
- **The checks.** Whatever channel carries the markup should get the
  parser-stability checks `injectIntoTemplate` gives the root and the head
  fields.

**Who has such markup.** Anything the page says of itself beyond `Document`:
in this repository, `foldkit-ssr`'s plan `meta` (description, Open Graph, link
previews, structured data) and the CSS its markup uses (`Style.usedIn`).

**API sketch, for the issue.** Extend the `RenderedApplication` head contract
the way the body already works: the entry returns head markup with the render,
and `injectIntoTemplate` places it before `</head>` with the same
parser-stability check it gives the root. The issue should ask for a shape
rather than decide one: whether the option is markup or structured fields,
and how it composes with the template's own head.

**Route.** An issue first, titled for the gap: "A server entry cannot add its
own head markup without leaving `Rendered`". Lead with the served-page
consequence, which is Foldkit's own feature. Build the pull request only once
a maintainer agrees on a shape.

**Afterwards, here.** `SSR.entry` takes `head` again and `SSR.generate`
becomes one head writer beside the host's, instead of the only one. Until
then, `docs/design/ssr-dynamic-head-DESIGN.md` carries `meta` in the root and
has the host move it with `SSR.headed`; that wrapper retires once this lands.

**Built on our side (2026-11-10).** The workaround shows what the channel
must cover, which is evidence for the issue:
- The entry writes the markup at the rendered root's end, between two
  marker comments, and `SSR.headed` moves it before the template's
  `</head>`.
- It reads the markup only from that position, because a view can draw the
  same marker comments verbatim inside a `<style>`.
- It refuses a root a parser would not keep `<meta>` in (a table's, `svg`,
  raw text) as `RootRefusesHead`.
- A page answering a posted form carries the markup too.
- Without the wrapper, `SSR.hydrate` removes the markup from the body and
  reports `HeadNotMoved`.
- `examples/reference` serves through it, and its e2e test reads each served
  description.

All of this is parser bookkeeping that `injectIntoTemplate` already does for
the root, which is the case for moving it upstream. foldkit#1448 should get
a comment saying so.

## Proposal 3: hydrate from a Model the server hands over

**Ask, as a question.** Would Foldkit accept a hydrating boot that starts from
a Model the page carries, decoded through the application's `Model` Schema,
instead of rerunning `init` from Flags?

**What we do today, and what it costs.** `SSR.hydrate` calls `Runtime.hydrate`
with a copy of the config whose `init` returns the resumed Model and the
plan's boot Commands. It works, and a test pins that the Flags half of the
workaround stays safe. The costs:

- The copied config must drop its `Flags` key entirely, since
  `Runtime.hydrate` requires a Flags payload whenever the config declares
  Flags. Setting it to `undefined` is not enough, and
  `packages/ssr/test/flagsTrap.test.ts` exists to pin exactly that.
- The substituted `init` hides from DevTools and any tooling that reads the
  config that this boot did not run the application's `init`.
- Validating the handed-over Model is ours to do. Foldkit already decodes a
  preserved Model through the `Model` Schema's JSON codec on the model
  preservation path, and would do it the same way here.

**Why it might fit.** The runtime already has this path internally. A Model
restored after a development reload is decoded through the `Model` Schema and
skips `init` (`runtime.ts`, the `preservedModel` branch). What it does not do
is adopt the server's DOM: a restored Model "skips adoption and gets a fresh
patch against the stamped root" (`hydrationHandoff.ts`). The ask is that
combination: a decoded Model, no `init`, adoption as `hydrate` does it, and
the Commands the application names for that boot.

**Why it might not.** Foldkit's server rendering is built on "the same `init`
on both sides", with Flags as the bridge, and the docs present that as the
model. A second handoff kind is a real addition to explain. Only one library
needs it today, and ours works without it.

**Route.** An issue in the form of a question, and only after proposal 1 has
merged and `foldkit-ssr` is published with users of its own. Until then it is
the kind of ask Foldkit's `AGENTS.md` tells maintainers to decline. The issue
shows the workaround, the three costs, and the existing preserved-Model path,
and asks whether a design along those lines would be welcome. No pull request
unless the answer is yes.

## Proposal 4: expose the compiled build id

**Ask.** Export the build id `@foldkit/vite-plugin` compiles into Foldkit, so
code outside Foldkit can read the one value `renderToString` stamps and
`Runtime.hydrate` compares. For example `buildId(): string | undefined` from
`foldkit/runtime`, returning what `src/buildToken.ts` already holds as the
internal `injectedBuildId`.

**Why Foldkit would want it.** Since 0.164.0 a coordinated Vite build gets one
identity without the application forwarding anything, which is the point of
that release. Anything that also checks a page before handing it to Foldkit,
or names the deployment in its own output (a cache key, a health endpoint, a
log line), still needs the value, and today must set `FOLDKIT_BUILD_ID` by
hand and pass it explicitly to get one it can see. The explicit path then
overrides the compiled identity on both sides, so the 0.164.0 feature does
nothing for it.

**Why we need it.** `foldkit-ssr`'s client compares the served page's build
with its own before it reads the page's payload, so a Model serialized by
another deployment is never decoded (`packages/ssr/src/client.ts`). It cannot
leave that comparison to `Runtime.hydrate`, which runs after the payload is
read. So `SSR.render`, `SSR.hydrate`, and the static-site build require a
`buildId`, and every application built on `foldkit-ssr` must set
`FOLDKIT_BUILD_ID`, even though plugin 0.26.0 would otherwise generate one.
Checked against Foldkit 0.165.0 and `@foldkit/vite-plugin` 0.26.0: the
compiled id is `@internal`, and no public entry exports it.

**The change.**

- `src/buildToken.ts`: keep `injectedBuildId` internal; add a public reader
  documented with what it returns in each case (the explicit id the plugin
  was configured with, the generated one for a coordinated build,
  `'development'` under the dev server, `undefined` outside the plugin).
- Export it from `foldkit/runtime` and `foldkit/experimental/server`, so a
  server and a client read it the same way.
- A test that a build with no configured id compiles one value the reader
  returns in both artifacts, and that `renderToString` stamps that value.

**Route.** An issue first: the name and the module it lives in are Foldkit's
call, and the issue can point at 0.164.0's changeset for the motivation.

**Afterwards, here.** Make `buildId` optional in `SSR.render`,
`SSR.hydrate`, `SSR.entry`, and `generateStaticSite`, defaulting to the
compiled id, and drop `FOLDKIT_BUILD_ID` from the examples' setup.

## Proposal 5: let an application choose its Effect 4

Not an SSR change, but every application on these packages meets it
(#200, #205). Foldkit 0.169 and its tooling named one Effect release exactly
(`4.0.0`). Foldkit 0.170 partly answered this: its packages now take one
Effect minor, patch releases included.

| Package | 0.170 asks for |
| --- | --- |
| `foldkit` | peers `effect` and `@effect/platform-browser` `~4.1.0` |
| `@foldkit/ui` | peers `effect` `~4.1.0` |
| `@foldkit/devtools` | peers `effect` and `@effect/platform-browser` `~4.1.0` |
| `@foldkit/vite-plugin` | peers `effect` `~4.1.0`; depends on `@effect/platform-node` and `@effect/platform-node-shared` `~4.1.0` |

Every `@effect/*` package peers on an `effect` at least its own version
(`@effect/sql-sqlite-node` 4.1.0 on `^4.1.0`), so an application that adds
one at the next minor, or a library that needs it, cannot also satisfy
Foldkit's peers until Foldkit's next release. npm refuses the install
(`ERESOLVE`); pnpm, Yarn and Bun warn. Our workaround still pins every Effect
package to the release this repository tests: `overrides` in
`pnpm-workspace.yaml` here, and the fields `npx foldkit-plus setup` prints for
an application (npm `overrides`, with the application's own Effect
dependencies set to the same release).

**What is left of the ask:** `^4.1.0` instead of `~4.1.0`, so a later minor
installs beside Foldkit. Upstream declined that for 0.170: an Effect minor
can change APIs (4.1 removed `effect/Crypto`), so each one is reviewed
before Foldkit accepts it. Until that changes, `setup` keeps the pins:
`pinsOf` in `packages/plus/src/setup.ts` and the fields in the root README.
Upstream has since stopped, so the ask will not be answered: the workspace
runs Effect 4.2.0 beside Foldkit 0.170, whose `~4.1.0` peers
`peerDependencyRules.allowedVersions` in `pnpm-workspace.yaml` widens.

**The ssg scaffold leaves a peer floating.** `create-foldkit-app` pins every
package it names from its release manifest, but its ssg template names no
`@foldkit/ui`, which `@foldkit/devtools` peers on at `>=0.167.0` (0.169.0 and
0.170.0 alike). npm installs a missing peer at its newest release, and once
Foldkit 0.170 shipped that was `@foldkit/ui` 0.170.0, which peers `effect:
~4.1.0`; so 0.40.0's `--rendering ssg --package-manager npm` failed its own
install with `ERESOLVE` against its `effect` 4.0.0 (#229's `scaffold` CI job,
from 2026-10-30). The spa and ssr templates name `@foldkit/ui` at the release, so
they install. The ask: name `@foldkit/ui` in the ssg template too, or have
`@foldkit/devtools` peer on its own release (`~0.170.0`) rather than every
later one. `create-foldkit-app` 0.41.0 (Foldkit 0.170) still leaves it
floating: its install passes today only because the newest `@foldkit/ui` is
0.170.0, and the next Effect minor breaks it again. Our workaround, in
`setup`: npm's ssg scaffold command is `npx --force create-foldkit-app…`,
since npx hands its config to the install the scaffold runs, which then
takes the newest `@foldkit/ui` with a warning; step 2 adds `@foldkit/ui` at
Foldkit's release to a project that names `@foldkit/devtools` without it.
`--legacy-peer-deps` is no substitute: npx's own install of the scaffolder
then skips its peers, and in an empty npm cache it fails to load
(`Cannot find package 'redis'`, a peer of `@effect/platform-node`).

**The scaffold's own tree goes invalid at an Effect patch.** Every template
pins `effect` at the release (`4.1.0`), while `@foldkit/vite-plugin` depends
on `@effect/platform-node` and `-shared` at `~4.1.0`, which npm resolves to
the newest patch. Once Effect 4.1.1 shipped, a fresh npm scaffold nested
`@effect/platform-node` 4.1.1 under the plugin, and its peer `effect: ^4.1.1`
is not the root's 4.1.0: `npm ls` exits with `ELSPROBLEMS` before anything
is added (the `scaffold (spa|ssg, npm)` CI jobs from 2026-10-30). npm then
keeps that locked copy rather than move it down to an override, so pins at
4.1.0 left it invalid. The ask: name `effect` and `@effect/platform-browser`
in the templates at the same `~4.1.0` the plugin takes, or have the plugin
peer on the platform packages instead of depending on them. Our workaround,
in `setup`: `effectRelease` pins the newest patch of the tested minor that
the project's npm lockfile already holds (`locked`, read by `projectIn`), so
the pins meet that copy instead of contradicting it.

## Proposal 6: leave a control the person changed alone at hydration

**Ask.** An opt-in on `Runtime.hydrate` (and the adoption it shares with
`hydrate` from `foldkit/runtime`) naming elements whose current control state
the first patch leaves as it is: for example `preserveControlState?:
(element: Element) => boolean`. For such an element, adoption would seed the
clone's `value` (or `checked`, `selected`) from the element instead of
marking it stale, so the first patch writes nothing there.

**Why Foldkit would want it.** Re-asserting a controlled value over what the
person typed is deliberate and tested ("re-asserts controlled input values
over user edits"), and right by default: the Model is the source of truth.
But every server-rendered Foldkit page is editable before its script runs,
and on a slow connection a search box loses its first keystrokes at
hydration. Upstream's `foldkit-domains` keeps them with an inline script and
a handoff Command, and [foldkit#1784](https://github.com/foldkit/foldkit/issues/1784)
(open, P2) asks for framework support. With the opt-in, an application can
send the typed value as an ordinary Message right after hydrating and the
field is never written, so the caret and an IME composition survive.

**Why we need it.** `rh.KeepTyped()` (#356) reads each marked field when the
script runs and replays it as the field's Message. The first patch still
writes the served value, so `foldkit-ssr` saves the field's value and
selection, lets the patch run, and writes them back in the same task
(`packages/ssr/src/keep.ts`). Nothing paints between, and the caret is put
back, but the write ends an IME composition in progress. Folding the
Messages into the starting Model instead would avoid the write only when the
typed value changes nothing else: where it does (a clear button drawn beside
the field), adoption clears the parent's children and rebuilds the field.
Checked against Foldkit 0.170.0 (`hydrate.js`, `isControlledCurrentState`
and `seedReflectedProperties`).

**The change.**

- `hydrate.ts`: take the predicate through `seedAdoptedState`; for a matching
  element, seed each controlled property from the element's current state.
- A test that a matching input keeps its typed value, selection and a
  composition through hydration, and that a non-matching one is still
  re-asserted, as today.

**Route.** A comment on foldkit#1784, which asks for the whole contract
(which controls take part, final values or replayed events, a bootstrap
script): this is the smallest piece of it, and the rest is what `KeepTyped`
already does above Foldkit, with no script.

**Afterwards, here.** `KeepTyped` passes the marked fields as the predicate
and drops `hold` and `restore`; the README's limit on IME composition goes.

**Not covered, and not ours to build (#372).** Answering the typing before
the bundle runs (upstream's `bootstrap.ts` writes `?q=` and fills pending
cards) needs code in the page before the bundle: an inline script, which a
page under a Content Security Policy can run only with a nonce or hash the
document carries. Foldkit's `renderDocument` owns that document, so the
nonce belongs with proposal 2's head channel, and the contract (which
controls, which effects, how the bundle retires the script) with
foldkit#1784. `foldkit-ssr` answers as soon as its script runs, whatever the
plan's `start`, and starts a page recorded for its path from a URL such a
script wrote; nothing earlier is in its reach.

## Proposal 7: support for foldkit#1657 (the server checks its own output)

**Ask.** Raise [foldkit#1657](https://github.com/foldkit/foldkit/issues/1657)
(P2) to P1 with our measurement, and offer the pull request for its next step:
`injectIntoTemplate` stops validating again the HTML `renderToString` already
validated, under the acceptance criteria the issue lists. Its suggestion 4,
a production mode with fewer checks, is a separate question for the
maintainer, because it trades safety for speed.

**Why we need it.** Foldkit re-parses its own server output with parse5 on
every request. We shrank what it parses (#413): the stylesheet is a linked file
(#419), only the first screen is rendered (#415), only what interactive regions
read is resumed (#436), and static regions are prerendered (#434). A
never-seen domains-plus search fell from about 362 KB to 69 KB, and parse5 from
about 175 ms to 41 ms. What is left of the 41 ms is Foldkit's checks alone:

| Check (0.170.0, `server/`) | ms per search |
| --- | --: |
| `escapesDocumentStructure` (`server.js`) | 14 |
| `parseFragmentModes` (`fragment.js`) | 13 |
| `closesCleanly` (`server.js`) | 8 |
| `assertInjectionIsFaithful` (`template.js`) | 5 |
| `renderedShapes` (`template.js`) | 5 |

Measured 2026-11-09 under Node on Linux (a V8 profile of 20 warm searches,
with `?q=` new each time so no kept page answers). The whole request is
about 119 ms. The rest of Foldkit is 25 ms, garbage collection 11 and Effect
7, and our packages and the application together about 12. Against the
Workers free plan's 10 ms, the checks are the largest single part that
remains, and nothing on our side reaches them.

**Route.** A comment on foldkit#1657 with the table above and the blocked
deployment (107 of 117 benchmark loads failed with error 1102 on 2026-11-02),
then the pull request if the maintainer accepts the offer.

**Afterwards, here.** Bump Foldkit, re-measure `/?q=` with
`examples/foldkit/domains-plus/test/cpu.test.ts`, and lower its budget.

## Proposal 8: pass the Worker's `env` and `ctx` to `renderPage`

**Not posted.** From the Site tree and host note
([235-236-438-site-host-DESIGN.md](./design/235-236-438-site-host-DESIGN.md),
its Issue actions).

**Ask.** The server build's generated `fetch.js` exports `fetch(request)` and
calls `handleRequest(request, { renderPage, renderDocument })`, so on a Worker
a page never sees `env` or `ctx` (`@foldkit/vite-plugin` 0.28.0,
`dist/build.js:258-264`). Could the generated handler be
`fetch(request, env, ctx)` and pass both on, as a second argument to
`renderPage` (`renderPage(request, { env, ctx })`)? Existing `renderPage`
functions ignore an extra argument, so it should not break anyone.

**Why we need it.** An application that needs a binding in `renderPage` (a
database to read the page from, a KV page cache) has two choices today:
bundle the page into a Worker entry of its own and give up the generated one,
or reach the binding through `import('cloudflare:workers')` hidden from the
bundler. It also cannot put a route such as an API endpoint in front of pages
except inside `renderPage`. `SSR.requestContext` already makes the page code
the consumer once the argument exists.

**Route.** An issue, in the form of the question above.

**Afterwards, here.** Nothing waits on it: `SSR.requestContext` keeps page
code the same either way, and the host bundles the page into its own Worker
meanwhile. With the ask accepted, domains-plus's two workarounds
(`examples/foldkit/domains-plus/src/server/entry.ts:119-126` and
`src/server/cache.ts:47-59`) can go.

## What we are not asking for

These were on this repository's list and are dropped or held after this
check:

- **A guarantee that `hydrate` commits synchronously.** Deferred boot relies
  on the first render, listeners included, landing inside the event that
  boots the page. Foldkit already offers `Render.afterCommit`, which "waits
  for that patch and nothing else". `foldkit-ssr` can yield it in its replay
  Subscription entry, and re-dispatch an unanswered event there, instead of
  asking Foldkit to promise the timing. That is our change to make.
- **Pinning the other two hydration behaviours** we rely on. Foldkit already
  tests both: `hydrate.test.ts` has "removes stale server attributes,
  classes, and styles the client view drops" and "re-asserts controlled input
  values over user edits". Nothing to send.
- **Subscriptions that start while the view waits**, which would replace the
  deferrable declarations. It needs a runtime that boots without its first
  render, a large change with no user outside `foldkit-ssr`.
- **Externally owned children and a renderer per subtree**, which opaque
  boundaries and Surface-level hydration would need. Both are large renderer
  changes, and no application here needs either yet.
- **A Vite hook to drop static-region code from the client bundle.** Worth
  asking only once static regions are in real use and the bytes are measured.

## Order

1. Our side first: move deferred boot onto `Render.afterCommit`, so nothing
   we do depends on commit timing. This belongs in the SSR plan's Phase G.
2. Proposal 1 as a pull request.
3. Proposal 2 as an issue, then a pull request on the agreed shape. It is
   filed as foldkit#1448; it needs the comment above, that the head now has a
   working wrapper here, `SSR.headed`, which the issue would retire.
4. Proposal 3 as a question, after `foldkit-ssr` is published and in use.
5. Proposal 4 as an issue, any time: it needs nothing from the others.
6. Proposal 5 as an issue, any time: it needs nothing from the others.
7. Proposal 6 as an issue, any time: it needs nothing from the others.
8. Proposal 7 as a comment on foldkit#1657, now: our half is done.
9. The leave that ends before it is drawn (below): filed as
   [foldkit#1927](https://github.com/foldkit/foldkit/issues/1927).
10. Proposal 8 as an issue, any time: it needs nothing from the others. Not
    posted.

Each upstream change is followed here by removing the workaround it replaces,
with the SSR plan and README updated in the same commit.

## Other Foldkit behaviour we work around

Beyond SSR, this repository works around the behaviour below. Eight
`@foldkit/ui` gaps and three core ones are filed (listed at the end). The rest are not filed
yet: each is a candidate once it has the use case Foldkit asks for. The
working detail of each is a trap in `AGENTS.md`, named here by its title.

Runtime and view:

- **A node returned by a different function is replaced, in a workspace
  build.** `foldkit:view-identity` (the Vite plugin) brands each node with the
  function that returned it, and the differ replaces a node whose brand
  changed. A focused button returned from one arrow while a form is shut and
  from another while it is open is replaced when the form opens, and loses
  focus. An installed package is not branded, and a test project that does
  not run the plugin never shows it. We return such a control from one
  function whatever the state, and test it on a Vite server with the plugin
  (`packages/mixins-data-grid/test/branded.test.ts`). Asking for: nothing
  yet; it is the plugin's intended behaviour, and the cost is ours to know.
- **`RequestedClose` on a closed, animated `@foldkit/ui` Dialog returns a new,
  equal Model**, so Foldkit renders for a dismissal that changed nothing. Our
  `Dialog.update` returns the Model it was given when the dialog is closed.
  Asking for: a no-op that keeps identity.
- **The dev-tools relay has been seen to reject a `File` in a Model or
  Message** (`SchemaError: Expected JSON value`, an unhandled rejection under
  `vite dev`; `devTools/webSocketBridge.js` encodes each frame synchronously).
  Seen in a full e2e run of `examples/widgets`' file input, not reproduced
  alone, so it is not filed; that e2e ignores exactly that message. The relay
  runs only under `import.meta.hot`, so a production build is not affected.
- **An element holds one Mount** (`OnMount` replaces the vnode's `insert`
  hook), while `addDataOn` chains every `On…` handler. A second Mount, such as
  one a Slot adds beside `@foldkit/ui`'s anchor, silently drops the first.
  Asking for: chain Mounts the way handlers are chained, or refuse the second.
- **Two `Class` (or `Style`) attributes on one element keep the later one**
  (`setModuleData`), so two Slots' attributes on one element lose a class.
  The same happens within one Slot when a component wraps its own class in a
  child attribute (`childAttributes`). A popup's `itemsScrollClassName` and
  the FileDrop input's `sr-only` each dropped the recipe's class; since
  2026-11-10 the mixins resolver merges a child attribute's class.
  Asking for: merge them, as the mixins resolver does within one Slot.
- **Mount args are read once, at insert**: no update hook, so a Mount cannot
  follow the Model. We key the element or use a Command.
- **A Mount runs outside the application's `resources`**, so a reporter given
  there never sees `MountFailed` (#333 on our side).
- **`h.submodel` throws on a function below the top level of `viewInputs`.**
- **Lazy slots throw outside a runtime render**, with no way to ask first; the
  Renderer catches the throw. `inertHtml` is also every view's `h`, so it
  cannot tell inert drawing apart.
- **`Update.foldChild` writes the child back unconditionally**, so a child
  no-op still makes a new root Model and a full render.
- **A container with no id fails asynchronously, before rendering.**
  `useFoldkitElement` and `Sync.mount` give or require one.
- **A failed boot is logged with `console.log` and still paints**; a runtime
  disposed before its Subscriptions start never ends their streams.
- **Subscriptions start after the first render**, so what the first frame
  shows goes through `flags`.
- **`Subscription.lift` wraps each entry's dependencies** in
  `{ maybeDependencies }`, gated or not.
- **The slow-render warning logs the whole Model**, which a browser test pays
  to format.
- **Upstream's leave can end on a read made before the leave is drawn**:
  `Dom.waitForAnimationSettled` reads one frame after it is asked, not after
  the render's commit, so a frame put off behind the queue skips the fade.
  The Menu, Listbox and Combobox bundles wait for the commit first; Popover,
  whose `update` an application calls straight from upstream, cannot. Asking for: `yield* afterCommit` before
  the read, as `detectElementMovement` does.

Routing and the build:

- **The `string` route segment neither encodes nor decodes.** We route such
  text through `schemaSegment` with an encoding Schema.
- **`pushUrl` and `replaceUrl` come back as `UrlChanged`** for the address the
  Model already shows.
- **Head tags are filled into the template, never added.**
- **`@foldkit/vite-plugin` defines `FOLDKIT_BUILD_ID` only for an id it was
  given** (#210, and proposal 4 above).
- **The workspace build brands each view with its module path**
  (`foldkit:view-identity`), which skews a workspace bundle measurement.

Testing:

- **Scene does not model keys**, and resolves every Mount a view draws with a
  Message, so a Mount that sends none cannot be on by default.

`@foldkit/ui`:

- **The anchor portals its node by default** (`portal ?? true`) and burns time
  without layout; we pass `portal: false`. Upstream's Menu, Listbox and
  Combobox portal their panel, so a knob set on the wrapper never reaches it;
  ours draw the panel in place unless an application passes
  `anchor: { portal: true }`.
- **The VirtualList draws only its slice.** It slices `items` by the scroll
  offset and offers no way to draw a row outside that slice, so a row holding
  focus is removed when it scrolls out, focus falls to the body, and the next
  Tab restarts after the list. It needs a `keep` input: indices drawn beside
  the window, with the spacer arithmetic split around them, as our
  `WindowList` does (`Model.held`). Until then
  `packages/mixins-ui/test/virtualListFocus.browser.test.ts` holds a
  `test.fails` that goes red the day upstream keeps the row.
- **`closeDialog` refocuses the opener only if it is still connected**
  (`releaseDialogHygieneById` in `foldkit/dom`), with no fallback, so a dialog
  whose trigger was removed while it was open leaves focus on the body. A
  closed `<dialog>` that was the only focus target also stays
  `document.activeElement`. `Dialog.update({ focusFallback })` and
  `Sheet.init({ focusFallback })` cover both from outside; a fallback id on
  `closeDialog` would retire them.
- **A leaving Dialog's controls still act.** Upstream disables its own close
  button and backdrop during the leave, and its render info says nothing of
  the leave, so a view cannot gate its own controls: a press or Enter on a
  button in the panel mid-exit still fires. We read the Model's transition
  state (`Dialog.isLeaving`) and draw the panel inert; an `isLeaving` in the
  render info, or an inert panel while leaving, would retire that.
- **A second `ShowDialog` for a dialog already held is a no-op**, so reopening
  one mid-exit restores no focus. `Dialog.open` and `Dialog.update` put it back
  after the commit (`Dialog.RestoreFocus`).
- **The Checkbox toggles on Enter.** It draws a `button` with
  `role="checkbox"`, so the browser's native Enter click toggles it. The APG
  checkbox lists Space alone, and a native `input[type=checkbox]` ignores
  Enter (and submits its form). Foldkit has no Message-free way to prevent a
  key's default: `OnKeyDownPreventDefault` prevents only when its handler
  returns a Message, so a wrapper cannot swallow Enter without inventing one.
  Upstream needs to draw a native checkbox, or prevent Enter's default on the
  checkbox element (calling `form.requestSubmit()` to keep implicit
  submission) without sending a Message. Until then
  `packages/mixins-ui/test/keyboardMaps.browser.test.ts` holds it as a
  `test.fails`.
- **The Combobox's and Listbox's key Messages take an absolute index**, worked
  out in the view from the last drawn active item, so two keys pressed inside
  one frame compute the same target. Our Combobox view keeps a record per
  drawing and continues from it; a relative move in upstream's Message
  (`next`, `previous`) would let `update` continue from the Model.
- **HoverIntent has no leave state**, so a hover card cannot animate out: the
  panel is removed at once. It also closes on Escape only from the trigger or
  the panel, not while the pointer alone rests on the card and focus is
  elsewhere, which WCAG 1.4.13 asks for.
- **The Menu clicks a row for you** on a release over 200ms and 5px after a
  press on the trigger, beside the browser's own click.
- **A disabled Button is only `aria-disabled`**, which keeps it focusable, so
  a `type: 'submit'` one still submits its form, on Enter or on a press.
  Deliberate upstream; documented on `Button.view` (#496), and an
  application refuses such a submit in `update`, as the waitlist does.
- Combobox keyboard behaviour: [upstream-combobox-keyboard.md](./upstream-combobox-keyboard.md).

Filed against `@foldkit/ui`, each with the workaround it would retire
(`docs/design/ui-polish-DESIGN.md`, "Needs `@foldkit/ui`"):

- [foldkit#1686](https://github.com/foldkit/foldkit/issues/1686): a
  non-modal Dialog, `InitConfig.isModal?` passed to `showDialog` and
  `AcquireResources`, so a Sheet can leave the page usable.
- [foldkit#1687](https://github.com/foldkit/foldkit/issues/1687): the
  Tooltip's arrow, an `arrowId(id)` and an `arrow` bundle in its
  `RenderInfo`, so `PlaceArrow` and its `!important` override can go.
- [foldkit#1688](https://github.com/foldkit/foldkit/issues/1688): collision
  inside a top-layer ancestor, a `boundary`/`rootBoundary` in `AnchorConfig`
  or a top layer the anchor owns (after foldkit#1683).
- [foldkit#1689](https://github.com/foldkit/foldkit/issues/1689): a modal
  `<dialog>` in the top layer, an opt-in beside `show()`, which upstream
  keeps for DevTools, so a transformed ancestor no longer captures it.
- [foldkit#1936](https://github.com/foldkit/foldkit/issues/1936): the
  Checkbox toggling on Enter, its Enter default prevented without a Message,
  so the `test.fails` in `keyboardMaps.browser.test.ts` turns around.
- [foldkit#1937](https://github.com/foldkit/foldkit/issues/1937): a leaving
  Dialog's panel controls, an `inert` panel or `isLeaving` in `RenderInfo`,
  so `Dialog.isLeaving` and our inert panel can go.
- [foldkit#1939](https://github.com/foldkit/foldkit/issues/1939): Escape on
  hover-opened Tooltip and HoverIntent content while focus is elsewhere (WCAG
  1.4.13), a document listener while open.
- [foldkit#1940](https://github.com/foldkit/foldkit/issues/1940): the
  VirtualList dropping a focused row, a view input of indices kept drawn, so
  `WindowList`'s `Model.held` and the `test.fails` in
  `virtualListFocus.browser.test.ts` can go.

Filed against `foldkit`, each with the workaround it would retire:

- [foldkit#1938](https://github.com/foldkit/foldkit/issues/1938): a
  `focusFallback` on `closeDialog` for an opener that is gone, so
  `Dialog.update({ focusFallback })` and `Sheet.init({ focusFallback })`
  can go.
- [foldkit#1941](https://github.com/foldkit/foldkit/issues/1941): `Class`
  and `Style` merging instead of keeping the last, so the mixins resolver's
  class merge within a Slot is no longer needed.
- [foldkit#1942](https://github.com/foldkit/foldkit/issues/1942):
  `Route.string` percent-decoding and encoding, so slugs no longer need
  `schemaSegment` with an encoding Schema.
