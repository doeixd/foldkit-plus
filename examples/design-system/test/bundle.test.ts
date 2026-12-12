// @vitest-environment node
/**
 * The client's size budget: the brotli JavaScript the page loads at start, from
 * a build against the packages' `dist` as an installed application gets it
 * (`scripts/bundle-report.mjs`, which prints the table by package).
 */
import { resolve } from 'node:path'
import { clientBudget } from '../../../scripts/bundle-budget.mjs'

// Brotli bytes. Never raise it without saying here what the growth bought.
// 184.2 kB (184,173 bytes) measured on 2026-11-12, after `style.ts` moved to
// `foldkit-mixins/vite`'s `modules` and the page stopped loading the style
// compiler (220.7 kB before); the ceiling is that plus about 2%, rounded up to
// the next 500 bytes.
// 191.0 kB on 2026-11-14, after the UI SDK work: the page draws most of the
// catalog, which gained the Dialog's focus fallback and inert exit, the form
// options on Input and its siblings, NumberField's locale parsing, the toast's
// focus and live regions, Command's key routes and the tree's typeahead. The
// ceiling is that plus about 1%.
// 195.3 kB (195,275 bytes) on 2026-11-14, after merging main: +4.3 kB over the reading above. The
// page draws most of the catalog, and the merged tree's widgets carry main's `Keys` routes,
// `FocusRecovery` and `Presence` behaviors beside this branch's kept widget work (SearchField,
// the larger WindowList, Resizable, Sidebar); not bisected between the two. The ceiling is that
// plus about 1%.
// 149.8 kB (149,848 bytes) on 2026-11-15, after the catalog moved into islands (`src/islands.ts`,
// `src/sections/*.ts`): the page loads the theme studio, its specimen and the static sections, and
// each other section's code, 91.8 kB brotli in 25 lazy chunks, arrives as it nears the window. It was
// 205.9 kB with everything at start. The ceiling is that plus about 1%; `absent` pins the modules that
// only an island uses, so one imported from the start code again fails here.
// +900 on 2026-11-26 (CI read 151,959): foldkit-bundle's placement machine-lifting symbol path and
// foldkit-surface diagnostics updates. Ceiling: CI's reading plus ~400, rounded up.
// +467 bytes over the last ceiling: MetaKit's W1 correctness fixes (2026-11-28: the checker's drop log, the NUL and NaN screens, throw-free refusal text, the literal domain check, the safe-range SQL guard).
// 153,217 bytes after MetaKit W3 B3(a) and decisions 44/45 (2026-11-28: Rows readings on the node, temporal evidence as values).
// 153,955 bytes after MetaKit W3 B3(b) and K29 (2026-11-28: binders as identities, claims gated at every reader).
// 154,038 bytes after MetaKit W3 B3 (c)-(e) (2026-11-29: no hidden module state in the kernel).
// 154,564 bytes in CI at a4d12d0c7 (+464 over the last ceiling): 2026-12-01's MetaKit fixes in modules the page runs (697c7dff3, f2d138224: `variantWrite` and the variant checks in `transitionRun`; `path`). Ceiling: CI's reading plus ~400, rounded up.
// 2026-12-04: 155,000 to 155,600 (155,598 measured): W12 items 25(b), 25(d), 28(b) and two soundness fixes in the kernel; see ledger P21.
// 2026-12-04: 155,600 to 157,600 (157,117 measured, CI 157,241): W12 item 41 (i) (61da4af6a), a
// transition records what its step reads, and this page builds its transitions, so it runs the
// reading. Against the packages' dist at 759c65044 (155,598), only @doeixd/metakit moved, +1.4 kB
// brotli: checkOf, valueCheck, pathSchema, pathStore, schemaNumericChecks, transitionAssemble,
// intCheck and flatChecks are new to the start chunk (24.6 kB of source), path, transitionRun and
// transitionShape shrank (5.5 kB). Ceiling: the reading plus ~500, rounded up.
const CEILING = 157_600

clientBudget({
  name: 'design-system',
  dir: resolve(import.meta.dirname, '..'),
  ceiling: CEILING,
  absent: [
    'combobox',
    'datePicker',
    'calendar',
    'listbox',
    'menu',
    'tagsInput',
    'searchField',
    'patterns',
    'table',
    'toast',
    'tabs',
    'fileDrop',
    'radioGroup',
  ].map(name => `foldkit-mixins-ui/${name}`),
})
