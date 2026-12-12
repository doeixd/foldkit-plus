// @vitest-environment node
/**
 * The client's size budget: the brotli JavaScript the page loads at start, from
 * a build against the packages' `dist` as an installed application gets it
 * (`scripts/bundle-report.mjs`, which prints the table by package).
 */
import { resolve } from 'node:path'
import { clientBudget } from '../../../scripts/bundle-budget.mjs'

// Brotli bytes. Never raise it without saying here what the growth bought.
// 243.6 kB (243,616 bytes) measured on 2026-11-11; 249.5 kB (249,539) the same
// day with column filters (#144): about 4 kB of it the grid's, which any grid
// pays whether a column filters or not (see examples/data-grid's budget), and
// the rest the page's filter input and price bounds. The ceiling is the
// measure plus about 2%, rounded up to the next 500 bytes.
// 2026-11-14, U-WP1 (#551, #556, #531): foldkit-mixins' resolver.js grew 814
// bytes minified (both contributors named in every ownership diagnostic, and a
// child attribute's Mount composed through its own boundary) and behavior.js
// 406 (each Behavior's attachment metadata, which describe reads), measured by
// minifying the two sources before and after. The page then measured 255,014.
// 2026-11-14, the editor reads each member an invariant reads in a Selection
// of its own (#560 review): foldkit-crud's index.js grew 685 bytes minified,
// and the page measured 255,583 against 255,497 from the same tree with the
// editor before it, in fresh builds of each.
// +619 bytes for the law graph (#537), measured by building the page with and without it in one tree on 2026-11-14: the page calls `Module.manifest`, whose findings are
// `Module.validate`'s and reach the graph's three rules. Ceiling raised by that, rounded up. When the graph took over deriving each contract's
// laws from their declarations (#537 review), the page, which reaches that path, measured +175 bytes in one tree (Sync's facts left it,
// `lawFactsOf` and the derivation came in); the ceiling was not raised for it.
// +1191 bytes for row revisions and read-after tokens on Remote's wire (#544), measured by building the page with and without them in one tree on 2026-11-14: the wire's schemas, the token in each coalesced read, the floors and revisions in the store and reducer. Ceiling raised by that, rounded up.
// -2,389 bytes: the law graph left `Module` for `Graph` (#537 review), and the page, which calls
// only `Module.manifest`, keeps none of it (`absent` below): 259,242 before and 256,853 after,
// measured in one tree on 2026-11-14. The +619 raised for the graph is taken back; the rest of
// the drop paid for growth the ceiling was never raised for (U-WP1, the editor's Selections above).
// +276 bytes for a live stream naming the revisions it holds (A-WP9), measured by building the page with and without it
// in one tree on 2026-11-14 (256,853 and 257,129): `LiveRequirement.revisions` on the wire, the held revisions the live
// capability works out and the live entry asks for, and the field passed on by the RPC client. Ceiling raised by that, rounded up.
// +199 bytes for `policies` on `Data.wiring` (#236), measured in one tree on 2026-11-14 with
// and without it (257,263 and 257,462): every subscriptions call goes through one function
// taking each key's policy, and the wiring checks the keys it is given. Ceiling raised by that,
// rounded up.
// 257,640 bytes on CI on 2026-11-15, 40 over, after the UI SDK work: the page draws Input,
// Alert and Card, which gained the form options (`name`, `required`, `readOnly`, `attributes`),
// the live description, `recoveryPart` and Card's `headingLevel`. Not measured module by
// module; the ceiling is that reading plus about 200 bytes.
// 2026-11-15, three causes, each measured in the one tree with `scripts/bundle-report.mjs`:
// (1) the grid packages' new exports (`reveal`, `rangeSize`, `filterCount`, `hasFilters`,
// `Copied`; `DataGrid.make` returns them as one object, so a page keeps them whether it calls
// them or not): 258,080 against the 257,850 ceiling, +230 by timing right after the grid
// commits, not bisected. Re-measured at the end of the round with the round's source files
// taken out, the page read 257,421: other agents' package changes since had taken it back.
// (2) The device's connection strip, apart from its button (the status line and its dot,
// the copy announcement, the live notices): 259,196, +1,775 over 257,421.
// (3) The button, `Button.view` with its recipe and `ButtonSlots`: 260,555, +1,359 over (2),
// of which the widget's view with its press handling is 581 and its recipe and slots the rest.
// Loading "How this page works" as a chunk of its own was tried and measured worse (259,576
// against 258,080 in that tree): its chunk is 1.5 kB and the split cost more than it saved.
// Ceiling: the measure plus about 450 bytes.
// +350 on 2026-11-17 (261,332, against a ceiling of 261,000; CI read 257,640 on 2026-11-15): the causes measured in chirp, whose page
// holds the same code, each commit built in its own tree: `recipe.add` on every recipe and the
// default look's theme text (+145 there) and #593's `runtimeJson`, Remote's Model schema (+447).
// Nothing from mixins-ui's bundles, choice, configure, calendar, combobox or fileUpload modules is in
// the page; `foldkit-bundle` was already. Ceiling raised to the reading, rounded up.
// +650 on 2026-11-19: 261,734 measured after recipe `.style` (0.42.0) and `Expr.add`/`sub`/`implies`,
// `Entity.transition`, `decrement`, row-reading `when` and `Mutation.update`'s `input` (#600).
// +300 on 2026-11-21: CI read 262,178. The same Remote growth as examples/reference: a read answered
// under a pending write is read again when the late answer disagrees (6782b2e93, +73 here), the
// store's key bookkeeping and the read-entry plan reuse (30d7a5fe0). Sync's transition processing
// was moved out of the page first (2e00752f3, about -285).
// +7,797 on 2026-11-21 (step 5 of the metakit unification plan: entity's judge on metakit through a
// translation layer), -426 the same day (the lean judge).
// -1,511 on 2026-11-22, permanent: 267,860 measured (269,570 before, in one tree) after step 10. Entity's
// constructors build metakit nodes, the translation layer is deleted, `Expr`, `Query` and `Order` are
// namespaces, and metakit's reading of related rows arrives only with an `Expr.exists` (foldkit-entity
// 77,933 to 73,413 minified, metakit 20,617 to 16,634). What stays over the pre-step-5 262,300 (5,560) is
// metakit's evaluator and judge on every page that reaches entity (16.6 kB minified, `node`,
// `ops/judge`, `ops/laws`, `ops/eval`, `ops/kind` and the operation modules), accepted by the maintainer on
// 2026-11-21. Ceiling: the reading plus 300.
// +571 on 2026-11-22 (Phase 5 item 10 of the unification plan): 268,431 measured (268,022 before).
// One rule replays a pending write over a newer value (`foldkit-remote/replay.js`, which replaces
// `keeping.js`, and metakit's `ops/ways.js` rows for `set` and `add`): about 710 bytes minified,
// on every page with writes. Ceiling: the reading plus 300.
// +2,569 on 2026-11-26 (CI read 270,866): metakit's core evaluator and judge grew with Sets,
// Domain.Id/Ordinal and Pipeable/Inspectable, and foldkit-remote gained IVM fixes and Effect
// Clock/Random integration. Ceiling: CI's reading plus ~400, rounded up.
// +423 bytes over the last ceiling: MetaKit's W2 toolkit fixes (2026-11-28: contracts kept by default, guarded expansion, SQL refusal conditions).
// 271,814 bytes after MetaKit W3 B3(b) and K29 (2026-11-28: binders as identities, claims gated at every reader).
// +325 bytes over the last ceiling: MetaKit W3 steps since 93aeacf0d (2026-11-29: Expr.lit's PlainLiteral descriptor walk, a Rows node's fold descriptor, the node.ts split, one wellFormed/isPlainObject, frozen arms).
// 2026-12-04: 272,600 to 272,900 (272,810 measured): W12 items 25(b), 25(d), 28(b) and two soundness fixes in the kernel; see ledger P21.
// 2026-12-04: CI's build reads 272,982 where a local one reads 272,810; the ceiling follows CI's.
const CEILING = 273_000

clientBudget({
  name: 'registry',
  dir: resolve(import.meta.dirname, '..'),
  ceiling: CEILING,
  // The page reads `Module`, never `Graph`: none of the law graph's modules may come with it.
  absent: [
    'foldkit-surface/graph',
    'foldkit-entity/laws',
    'foldkit-entity/lawIds',
    'foldkit-metadata/evidence',
  ],
})
