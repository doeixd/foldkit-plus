// @vitest-environment node
/**
 * The client's size budget: the brotli JavaScript the page loads at start, from
 * a build against the packages' `dist` as an installed application gets it
 * (`scripts/bundle-report.mjs`, which prints the table by package).
 */
import { resolve } from 'node:path'
import { clientBudget } from '../../../scripts/bundle-budget.mjs'

// Brotli bytes. Never raise it without saying here what the growth bought.
// 152.1 kB measured on 2026-11-15; the ceiling is that plus about 2%, rounded up to the next 500
// bytes. The editor and the sections added for the newer primitives load when they near the
// window (`src/entry.ts`), so the start chunk holds the first five sections and no Remote, agent or
// Entity (92.9 kB brotli, in lazy chunks this budget leaves out). Before, with every section in
// the page: 206.8 kB on 2026-11-14, 208.8 kB with the list's later changes. Lazy sections alone,
// with the editor still in the start chunk, measured 219.8 kB: more chunks cost brotli its shared
// dictionary, so the editor's 64 kB was the part worth moving.
// 2026-12-04: 155,500 to 154,500 (151,286 measured; 217,315 in CI at e981dcba7). Entity's `rowOrder`
// destructured `Collation`, so the lazy editor built a namespace object, Rolldown put its
// `__exportAll` helper in the editor's shared chunk, and the start chunk loaded Remote and Entity to
// reach it; it reads `Collation.foldAscii` now, and the sections read `Behaviors.Keys` by member
// (-1.0 kB: the start chunk builds no namespace object either). `absent` pins Remote and Entity out.
// Ceiling: the reading plus about 2%, rounded up to the next 500.
const CEILING = 154_500

clientBudget({
  name: 'authoring',
  dir: resolve(import.meta.dirname, '..'),
  ceiling: CEILING,
  absent: ['foldkit-remote/client', 'foldkit-entity/rowOrder'],
})
