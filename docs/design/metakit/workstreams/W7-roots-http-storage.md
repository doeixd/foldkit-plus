# W7 Stage 2 split from W12 item 52: Host, HTTP, storage, and AEAD root adapters

Companion specification to [W7](./W7.md) (Cuts A–C, `packages/metakit-ui`), split out of Stage 1 [W12 item 52](./W12/item-52.md) on 2026-12-07 per [decision row 194](../decisions/194.md) (amending [row 151](../decisions/151.md); third independent design review M5).

**Why split.** `packages/metakit` (Stage 1 / W12) owns pure expressions, transitions, machines, wire Schemas, footprints, pure installations, and pure `Root`/`App.make` data graphs with zero HTTP, DOM, WebCrypto, or browser-storage I/O. Every runtime adapter below lives in Stage 2 `packages/metakit-ui` and depends on `W12/item-52.md` for pure root descriptors, root-tagged `PathNode`s, client-only `Machine.messages`, and `Machine.dispatchClient`.

---

## Deliverables by W7 Cut

### Cut A–B (`packages/metakit-ui/src/route*.ts`, `storage*.ts`)
1. **Pure `Route.tree` URL codec and `Root.url` browser adapter (rows 172, 177, 190).**
   - `Route.tree` / `Route.branch` / `Route.leaf` / `Route.fallback` bidirectional URL `(pathname, search)` <-> nested tagged-union Schema codec (held to round-trip laws), validating at definition time that every `params` and `search` Schema is URL-string-decodable (e.g. `Schema.FiniteFromString`, `Schema.FiniteFromString.check(Schema.isInt())`, `Schema.Literals`, `Schema.String`, or `Route.intParam` sugar; refusing non-string-decodable Schemas per Plan rule 11).
   - Typed route constructors (`Routes.Catalog.Item({ category, sku })`, Plan rule 22), branch/leaf-scoped `send.SetSearch(patch)` transitions, and tree-structured `Route.view` lowering to nested `Ui.match` nodes (layouts declared once in `Route.view`, never in `Route.tree`; zero `'Catalog/List'` magic strings).
   - Browser `Root.url` adapter mirroring `Navigate` / `SetSearch` to `history.pushState` / `replaceState` and delivering Back/Forward `popstate` events as installations.
2. **Browser `Root.storage` runtime adapter (row 173).**
   - Implements the browser I/O side of `Root.storage(Machine, { area: 'local' | 'session' | 'indexed', key })` (replacing standalone `Storage.watch`).
   - Loads `localStorage`/`sessionStorage` synchronously at boot; starts `IndexedDB` roots at `Machine.start` and delivers the loaded record as an async installation.
   - Persists commits automatically; catches `QuotaExceededError` / private-browsing refusal without crashing the commit, emitting a typed `StorageWriteFailed` inspection event (and optional `onPersistError` installation).
   - Delivers cross-tab `storage` / `BroadcastChannel` updates as installations on that root.

### Cut C (`packages/metakit-ui/src/server*.ts`, `http*.ts`)
3. **Server request pipeline, `App.make` `http` config, and `ServerTable` policy execution (rows 173, 177, 178, 190, 192).**
   - Fixed server request order: decode URL via `Route.tree` -> authenticate principal -> evaluate `App.make`'s `http.redirects` (`Route.redirect(when, targetRoute, { status: 302 | 303 })`) -> evaluate demand and run ready `Server.query` reads in parallel against `Root.server({ tables })` enforcing each `ServerTable`'s `rowPolicy` and `fieldPolicies` -> hold first flush only for reads reaching `<head>` or `http.status` -> render once into the sink.
   - Compute SSR `Cache-Control` from the union of all rendered roots' and `ServerTable` `rowPolicy`/`fieldPolicies` `principal`/`session` footprints (`Cache-Control: private, no-store` whenever any principal/session read, opaque policy, or streamed handoff is present; public caching keyed by `(url, buildHash)` only when provably principal-free).
   - Enforce startup-only registration on `App.make` / `Root.server` for opaque `shared: 'public'` stream handlers (built once at startup, never passed dynamically per request, in addition to excluding `Principal | Session` from Effect `R`, row 192).
4. **No-script POST handling, CSRF verification, and stateless AEAD `'signed-hidden'` (rows 173, 180, 183, 188, 192).**
   - Decode posted forms via `Machine.messages`, step via `Machine.dispatchClient(machine, state, message, { supplied })` (or `Compile.machineClient` when compiled), and render refused posts using strict zero-oracle `Transition.refusal` (never `Transition.explain`).
   - Verify `Origin` / `Sec-Fetch-Site` headers on every cookie-authenticated no-script POST endpoint before decoding or stepping (rejecting cross-site state-changing posts, row 192).
   - Implement strictly **stateless AEAD** `'signed-hidden'` persistence over WebCrypto: random per-encryption IV (never tracked server-side), a `keyId` prefix authenticated in AAD for graceful key rotation mid-TTL, AAD binding `(keyId, principalOrSessionId, routePath, buildHash, issuedAt, expiresAt)`, short TTL, and exclusion of `Schema.Redacted` fields. Document and emit a `plan.report` warning whenever a `'signed-hidden'` root declares transitions marked anti-replay or mutating side effects (which require `persist: 'server'`).
   - Lower branch-scoped `SetSearch` `Ui.form`s to `<form method="get">` working identically with and without script.

---

## Done when (checked in W7 Cuts A–C)

- `Route.tree` round-trips every generated route value through `(pathname, search)`, refuses non-string-decodable Schemas at definition time, keeps ancestor layouts mounted across sibling leaf navigations in `Route.view`, and infers branch-scoped `SetSearch` forms cleanly.
- `Root.storage` loads synchronously (`local`/`session`) and asynchronously (`indexed`), propagates cross-tab updates as installations, and emits `StorageWriteFailed` without crashing commits on quota failure.
- Server requests enforce `ServerTable` `rowPolicy`/`fieldPolicies`, derive `Cache-Control` from policy + root footprints, execute `http.redirects` and `http.status` in fixed order, and reject per-request opaque `shared: 'public'` handlers.
- Stateless AEAD `'signed-hidden'` verifies tag, `keyId` rotation across active/retired keys, expiry, principal/session, route, and build hash (excluding `Schema.Redacted`) with zero server nonce store; cookie-authenticated cross-origin POSTs are rejected by `Origin`/`Sec-Fetch-Site` CSRF checks; and `plan.report` warns when anti-replay transitions use `'signed-hidden'`.
