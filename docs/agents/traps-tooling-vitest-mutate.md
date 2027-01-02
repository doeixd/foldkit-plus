# Traps: Vitest, pnpm mutate and local dev servers

Read before running Vitest or pnpm mutate, adding a Vitest config or alias, or driving a dev server and browser.

## Running Vitest

- **Run a test from the repo root, not from its package.**
  The root `vitest.config.ts` aliases every workspace package to its `src`; run from `examples/remote`, Vitest resolved `foldkit-remote` to a stale local build and a demo line that passed under `tsx` failed. `npx vitest run examples/remote` from the root tests the source.
- **The root Vitest config runs its own projects.**
  Its `projects` use workspace-wide globs, so a per-example `vitest.config.ts` never loads on a root run (`setupFiles` silently never ran and every test needing its env failed). Scope env and setup to what the test file imports (a factory with an explicit argument, `vi.stubEnv` before a dynamic import).
- **A `vi.mock` factory never imports a module that imports the mocked one.**
  `packages/entity/test/leanJudge.differential.test.ts`'s factory for `@doeixd/metakit/build` awaited `import('@doeixd/metakit/conformance')`, which imports `build.ts`; reached through `src/index.ts`, Vitest called the factory a second time, the two waited on each other, and the worker sat idle with no test started until CI's `unit (2/3)` hit its 20-minute job timeout (run 46381262007). A test timeout cannot catch it: nothing has started. Import what the factory's functions use statically at the top of the file and read it at call time; inside the factory use only `importOriginal`.
- **Read `Test Files`, not only `Tests`.**
  A file that fails to load (a module-level `window` read in a node test, or the machine running out of memory in a wide run: "22 failed" with every test passing) counts no failed test; a grep for `Tests` showed all green twice. Grep both lines. The root config sizes workers by memory free at start, so a wide run needs no `--maxWorkers`; pass a smaller one if something else is using memory.
- **A long sweep is split with `inParts`; its time limit is not raised.**
  `goal-conformance` took 62 to 71 s of its 60 s alone and went red with nothing wrong. `packages/metakit/test/support/inParts.ts` runs the same seeded cases as several tests, each with the whole limit, and a last test fails unless the parts swept every case; size a part to stay under half its limit on this machine, which takes about 2.4 times CI's time.
- **These tests stand over half their limit on this machine (2026-12-23), so a red one there may be the load: run it alone.**
  In `packages/metakit/test`: `guard-conformance`, `item3-soundness`, `pairs-conformance-lists-1` to `-4`, `kept-laws`, `soundness-footprints`, `policy-conformance`, `checker-precision`, `machine-each-review`; and `examples/site/test/guides.test.ts` ("name no design note or plan"). The shares are CI's times by 2.4, 52% to 73%. The next change that slows one splits it.
- **Find the tests a change can break by its imports, not by a name.**
  A run of the 98 test files that named the prover missed two that `343f58ec0` turned red; 270 reach it. `pnpm check:changed --dry <file>...` lists them (about two minutes), and without `--dry` runs them.
- **Vitest does not typecheck.**
  A demo line mapped over the dependencies of a `Data.subscriptions` entry (typed `any`) passed its test and failed `pnpm typecheck` with an implicit `any` after it was pushed. After editing an example run the root typecheck.
- **Vitest 5 caches transformed modules on disk, keyed without the environment.**
  `fsModuleCache` is on by default in 5.0.4 (5.0.1 ran without), so a plugin whose output depends on an environment variable (`pnpm mutate`'s edits) is skipped on a cached module: every mutation read "not applied" and a mutated run was served an earlier transform. `scripts/mutate.mjs` passes `--fsModuleCache=false`; any other env-driven transform must too. The cache also served a stale transform for a browser test file whose imports had changed (every test failed with "Failed to fetch dynamically imported module" while a renamed copy passed) and kept an `import.meta.glob`'s list (after the site gained `previews/disclosure.ts` a wide unit run failed twelve site files with "previews/disclosure.ts is missing" while the folder alone passed). Comparing two versions of `src` (archives of a parent and a commit) under Vitest is the same fault: every version silently loads whichever was cached first, so the comparison is invalid (row 291's perf lane, c259efc62); pass `--fsModuleCache=false` to each run. Run browser tests with `--fsModuleCache=false`, and the `unit` and `browser` projects in separate runs (`--project`): one run given a file of each failed to load the browser one.
- **Vite will not bundle `node:sqlite` for a jsdom test.**
  Vite 5 rewrote the static import to a bare `sqlite`; Vite 8 refuses it in the client environment jsdom tests run in. `vitest.config.ts` aliases `node:sqlite` to `test-support/sqlite.ts`, so a normal static import works in Vitest and tsx: do not reinstate per-file `createRequire` and do not drop the alias because Node-environment tests pass without it.
- **jsdom's `DOMParser` parses every inline stylesheet too.**
  The site's link check read 3,666 pages with it, each carrying 110 KB of CSS, and spent about a quarter of its eight minutes there; parse5 reads one such page in 4ms against jsdom's 18ms. Read links, ids and attributes of many pages with parse5; keep jsdom for the few a test queries.
- **Two sessions' browser tests collide on Vitest's default port.**
  A second run fails "Failed to fetch dynamically imported module" (the page URL shows the port it fell to). Give each its own with `--api.port=<port>`: `--browser.api.port` is deprecated in Vitest 5 and was ignored, so a run seemed to pass or fail by whether the other session's server was up. `pnpm mutate` takes no port, so its baseline fails (twice, so "rerun once" below does not help) while another session holds 63315: `netstat -ano | grep :63315`, and run the spec when it is free.

## pnpm mutate

- **`pnpm mutate` reaches what Node reads: modules Vitest loads, scripts a test starts, and files a test reads itself.** A census that reads `src` with `readFileSync`, or a TypeScript compiler host, sees the edited text with nothing to add; until 2026-12-26 it saw the file as it was, and each such mutation read "not applied" (`same-answer-laws`).
  A test's own Vite `build()` has no mutation plugin: pass `mutation()` from `scripts/mutation-plugin.mjs` in its `plugins` (a worker thread loads one too: `examples/site/test/prerender.worker.mjs` loads the site through a Vite server of its own with `mutation()` and `test-resolve.mjs`), or every mutation of what it bundles reads "not applied". A Worker esbuild bundles for miniflare is never mutated: a `Stack` takes the edits through `workerMutation` in its `plugins` (another esbuild-bundled stack needs the same). A script a test starts with Node takes the edits by itself (`scripts/mutation-child.mjs`), but a copy the test makes of a file does not: write the copy from `mutatedText` in `scripts/mutation-plugin.mjs`, or the mutation is lost in the copy (a mutation of `rules.mjs` read "survived" while its test ran an unmutated copy). Code a test builds from disk (`cli.test.ts` builds `src/cli.ts` with tsdown) is unreachable: mutate by hand (copy aside, edit, run, copy back) and say so in the spec, or move the logic to a module the tests import (`project.ts`, `docs.ts`).
- **`pnpm mutate`'s browser baseline sometimes fails on its first run.**
  It can stop at "Failed to fetch dynamically imported module" before any mutation runs and pass when run again unchanged. Rerun once; a second failure is real.
- **Repeat `--only` for several mutations; a comma list is not accepted.**
  `pnpm mutate <spec> --only "a" --only "b"` shares the baselines (fc7297ff4); names contain commas, so a list in one flag is refused, as is an unknown name.

## Dev servers and browsers

- **A tab left open across a dev-server restart hangs; a hidden tab shows its first frame for good.**
  The page waits on the old server and every browser tool times out ("page is busy"): close it and open a fresh tab. Foldkit renders on `requestAnimationFrame`, which a hidden tab never runs, so a page driven by the browser tools sat on "Loading…" while its Model had long filled and an hour went to a bug that was not there. Before calling a screen stuck check `document.visibilityState` and read the Model, not the DOM.
