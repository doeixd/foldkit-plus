# Third revision of the MetaKit UI design, 2026-12-07

Answers [the third design review](./design-review-3-metakit-ui-2026-12-06.md). The pages `docs/design/metakit-ui-*.md` now carry "revised 2026-12-07 after the third design review". Every choice is a decision row (188 to 194, indexed in [the register](../decisions/README.md)); each older row it changes carries an "Amended 2026-12-07 by row N" line.

## Per finding

- **H1, the compiled path trusted `message.supplied` (code).** Row 188. The pages say the compiled step refuses a message that carries `supplied`, reads supplied values from the host's options only, and has a client-only form (`Compile.machineClient`) that drops answer and internal arms. Built in `56a988e92`.
- **H2, the fixed `.deriveIn` then `.wireIn` order blocked a parent from reading a child's needs-dependent derived members.** Row 189 (amends 163, 176). `.deriveIn`/`.derive` and `.wireIn`/`.wire` stages may now interleave, still in dependency order with no cycles. The views and core pages and the cart example use the interleaved spelling.
- **H3, six API errors in the second revision's snippets.** Row 190 (amends 166, 177, 178, 182). Each snippet now names an API that exists or is marked designed; `.needs` also exists on `Machine.Placed`, and `Ui.FormIntent<Roots, Input>` is the form's typed intent.
- **H4, one writer per part broke row 179's initial rows (code).** Row 191. Entering a state with initial `Machine.each` rows is accepted; appending a row outside its start state is refused. Built in `56a988e92`.
- **H5, no boundary kept a client from reading a server table, and no place for row and field policies.** Row 190. `ServerTable` is not an `Expr`; it opens only through `Server.query`; `Root.server({ tables })` carries `rowPolicy` and `fieldPolicies`.
- **M2 and M4, streams and the server edge.** Row 192. Opaque public streams register at startup; no-script POSTs check `Origin` and `Sec-Fetch-Site`; AEAD carries a `keyId`; `Journal.verify` redacts by instance place; `Live.none` coalesces `Buffer.frame`.
- **M3, an unbound `Cap` and a `Ui.local` token that TypeScript cannot make generative.** Row 193. `RefineNode<Roots, R>` is an opaque branded type; `Ui.local` brands a `LocalRoot<M, Id>`.
- **M5, Stage 2 deliverables sat in a Stage 1 item.** Row 194 (amends 151). `W12/item-52.md` keeps the pure `packages/metakit` parts; the HTTP, URL, storage and AEAD runtimes moved to `workstreams/W7-roots-http-storage.md`.
- **M1 and L1.** The built-status lines were updated after `604e5ceb4`, `5d7930789` and the row 175 passes.

`W7.md` step 1 holds the dated status line. Written by the integrator, who checked the index, the amendment lines and that every new snippet is marked designed or names a built API.
