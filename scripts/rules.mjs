/**
 * `pnpm rules`: every check that enforces a rule, on the files a change touches,
 * before the change lands (W12 item 77). The rules and what enforces each are in
 * `scripts/rules-table.mjs`; a failure prints the rules its check enforces.
 *
 *   pnpm rules [--changed]       the change being committed: the paths the index
 *                                differs from HEAD in, or, when nothing is staged,
 *                                what the working tree changed (as `check:changed`)
 *   pnpm rules --staged          the commit being made, as a hook runs it: the paths the
 *                                index differs from HEAD in, and nothing when none is
 *                                staged (an empty commit), never the working tree;
 *                                with `GIT_INDEX_FILE`, that index (the temporary-index
 *                                recipe's form)
 *   pnpm rules --files <path...> HEAD with these paths as the working tree holds
 *                                them: the commit `git commit -- <path...>` makes
 *   pnpm rules --all             every check over the whole tree (CI's `rules` job)
 *   --message <text> | --message-file <path>   also check a commit message
 *   --messages <a..b>            also check every commit message in a range
 *   --since <ref>                with --changed, count what differs from <ref> too
 *   --dry                        print the plan and run nothing
 *   --table                      print the rules table
 *
 * The change set comes from `changed-projects.mjs`, which `check:changed` and
 * `typecheck:fast` read too. A run that judges a commit (`--staged`, `--files`,
 * or `--changed` with something staged) runs every check in the commit's own
 * tree, checked out by `rules-tree.mjs`: the commit's files, and every other
 * file as HEAD holds it, so another session's uncommitted work cannot fail it.
 * That tree's own `rules.mjs` judges it (`gateOf`), so the list of checks is the
 * commit's too: a check another session is adding holds no other commit, and a
 * commit that changes the list is judged by the list it brings.
 * With nothing staged, `--changed` looks at the working tree in place. `--all`
 * runs the repo-wide checks through `lint:cached`'s cache (`scripts/cached.mjs`),
 * so one that passed on these inputs is skipped. Checks run in parallel
 * (`RULES_JOBS`, default 4).
 *
 * A check known to fail is quarantined in `scripts/rules-quarantine.json` with
 * its issue: reported, not failed. `--all` fails an entry whose check now
 * passes, and (with `gh`) one whose issue is closed. It runs on the Node
 * `pnpm-workspace.yaml` pins, whichever started it (`pinned-node.mjs`). Exit
 * status: 0 pass, 1 a check failed, 2 a bad call, or no such Node to be had.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { changedFiles, projectOf, root, stagedFiles, withAdded } from './changed-projects.mjs'
import { problemsOf as messageProblems } from './commit-message-check.mjs'
import { kindOf } from './design-docs-check.mjs'
import { readFlags, takeArguments } from './flags.mjs'
import { whose } from './rules-attribute.mjs'
import { agreementFor, WORKERS } from './agreement.mjs'
import { argumentsFor } from './lint-cached.mjs'
import { onPinnedNode } from './pinned-node.mjs'
import { rules } from './rules-table.mjs'
import { mirror, pathsIndex, stagedIndex, treeOf } from './rules-tree.mjs'
import { isSpec, namesAny, textOf } from './spec-files.mjs'

/**
 * The tools a check runs, by path from the root of the tree it runs in: the
 * commit's mirror has its own install, and a test must load the Vitest that runs it.
 */
const bin = {
  oxfmt: 'node_modules/oxfmt/bin/oxfmt',
  tsx: 'node_modules/tsx/dist/cli.mjs',
  vitest: 'node_modules/vitest/vitest.mjs',
}

const metakit = 'packages/metakit/'
const inMetakitSrc = path => path.startsWith(`${metakit}src/`)
const isCode = path => /\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/.test(path)
const isTs = path => /\.(?:ts|tsx)$/.test(path)
const formatted = path => /\.(?:ts|json|yaml)$/.test(path)

/**
 * A census: a test file whose suite holds a rule over a whole package, run when
 * a touched path is one it reads. `optional` is a census another piece of work is
 * writing; until its file exists it is skipped by name. `lists`, beside it, says
 * which paths it reads the names of and not the text: such a path runs it when the
 * file is new or gone (a moved one is both), and not when it is edited.
 */
const census = (file, reads, optional = false) => ({ kind: 'census', file, reads, optional })
const metakitSrcOr =
  (...more) =>
  path =>
    inMetakitSrc(path) || more.some(prefix => path === prefix || path.startsWith(prefix))

/**
 * Every check of the gate. `also` names what it enforces beyond the plan's §4
 * (the table says which §4 rules it holds). A process check's `plan` returns the
 * command for a change set (an array, or `{ command, paths }` where it takes the
 * paths of the change, which run in batches), or `undefined` when
 * nothing it reads was touched; `whole` is its form over the tree (`--all`), or a
 * `cached` name of `lint:cached`. `plan` reads file content under `base`, the
 * folder holding the tree being judged.
 */
export const checks = {
  typecheck: {
    also: 'AGENTS.md: a commit is gated on typecheck:fast',
    plan: ({ projects }) =>
      projects.length === 0 ? undefined : ['node', 'scripts/typecheck-fast.mjs', ...projects],
    whole: { skip: "CI's typecheck job runs tsc -b on every project; it is the verdict" },
  },
  agreement: {
    also: 'row 302 B: a shared meaning changes in every reader at once',
    plan: ({ touched, base }) => {
      const tests = agreementFor({ touched, base })
      return tests.length === 0
        ? undefined
        : [
            'node',
            bin.vitest,
            'run',
            '--project',
            'unit',
            ...tests,
            `--maxWorkers=${WORKERS}`,
            '--testTimeout=60000',
            '--hookTimeout=60000',
          ]
    },
    whole: { skip: "CI's unit job runs every one of its tests" },
  },
  format: {
    also: 'AGENTS.md: format with pnpm format',
    plan: ({ present }) => {
      const files = present.filter(formatted)
      return files.length === 0
        ? undefined
        : { command: ['node', bin.oxfmt, '--check'], paths: files }
    },
    whole: { cached: 'format' },
  },
  tags: {
    also: 'AGENTS.md: tag branching the checker cannot see',
    plan: ({ present }) => {
      const projects = [
        ...new Set(
          present
            .filter(isTs)
            // The check reads each project's src, and refuses a project that has none.
            .flatMap(
              path => /^((?:packages|examples(?:\/foldkit)?)\/[^/]+)\/src\//.exec(path)?.[1] ?? [],
            ),
        ),
      ].sort()
      return projects.length === 0 ? undefined : ['node', 'scripts/tags-check.mjs', ...projects]
    },
    whole: { cached: 'tags' },
  },
  comments: {
    also: 'AGENTS.md: comments explain why (no issue, row or rule labels in MetaKit source)',
    plan: ({ present }) =>
      present.some(path => inMetakitSrc(path) || path === 'scripts/comment-labels-check.mjs')
        ? ['node', 'scripts/comment-labels-check.mjs']
        : undefined,
    whole: { cached: 'comments' },
  },
  namespaces: {
    plan: ({ present }) =>
      present.some(
        path =>
          (isTs(path) && /^(?:packages|examples)\//.test(path)) ||
          path === 'scripts/namespaces-check.mjs',
      )
        ? ['node', 'scripts/namespaces-check.mjs']
        : undefined,
    whole: { cached: 'namespaces' },
  },
  evidence: {
    // A new finding is a call of `issuer`, so only a file that mentions it can add one.
    plan: ({ present, base }) =>
      present.some(
        path =>
          path === 'scripts/evidence-check.mjs' ||
          (isCode(path) && readFileSync(join(base, path), 'utf8').includes('issuer')),
      )
        ? ['node', 'scripts/evidence-check.mjs']
        : undefined,
    whole: { cached: 'evidence' },
  },
  mutate: {
    also: 'AGENTS.md: every test can fail',
    plan: ({ present, touched, base }) => {
      const specs = specsTouching(present, touched, base)
      return specs.length === 0
        ? undefined
        : { command: ['node', bin.tsx, 'scripts/mutate.mjs', '--check'], paths: specs }
    },
    whole: { cached: 'mutate' },
  },
  inventory: {
    plan: ({ touched }) =>
      touched.some(
        path =>
          inMetakitSrc(path) ||
          path.startsWith(`${metakit}docs/`) ||
          path === `${metakit}package.json` ||
          path === 'scripts/metakit-inventory.mjs',
      )
        ? ['node', 'scripts/metakit-inventory.mjs', '--check']
        : undefined,
    whole: { command: ['node', 'scripts/metakit-inventory.mjs', '--check'] },
  },
  'design-docs': {
    plan: ({ present }) => {
      const files = present.filter(path => kindOf(path) !== undefined)
      return files.length === 0
        ? undefined
        : { command: ['node', 'scripts/design-docs-check.mjs'], paths: files }
    },
    whole: { command: ['node', 'scripts/design-docs-check.mjs', '--all'] },
  },
  changelog: {
    also: 'what a release said does not change after it: an entry for a later change goes under Unreleased',
    plan: ({ touched }) =>
      touched.includes('CHANGELOG.md') || touched.includes('scripts/changelog-check.mjs')
        ? ['node', 'scripts/changelog-check.mjs']
        : undefined,
    whole: { command: ['node', 'scripts/changelog-check.mjs'] },
  },
  'commit-message': {
    also: 'AGENTS.md "Fixing a finding": remove the class, not the instance',
    plan: ({ message, messages }) =>
      message !== undefined
        ? () => {
            const found = messageProblems(message)
            return { status: found.length === 0 ? 0 : 1, output: found.join('\n'), seconds: 0 }
          }
        : messages !== undefined
          ? ['node', 'scripts/commit-message-check.mjs', '--range', messages]
          : undefined,
  },
  'rules-table': {
    also: 'W12 item 77: every rule of §4 has its check, and review-only does not grow',
    ...census(
      'scripts/test/rules.test.ts',
      path =>
        path === 'docs/design/metakit-PLAN.md' ||
        path === '.github/workflows/ci.yml' ||
        /^scripts\/(?:rules|spec-files|design-docs-check|commit-message-check)/.test(path) ||
        path === 'scripts/test/rules.test.ts',
    ),
    lists: path => path.endsWith('.test.ts'),
  },
  'census:exports': census(
    `${metakit}test/exports-census.test.ts`,
    path =>
      path.startsWith(`${metakit}src/`) ||
      path.startsWith(`${metakit}test/`) ||
      path === `${metakit}package.json`,
  ),
  'census:type-composition': census(
    `${metakit}test/type-composition-census.test.ts`,
    path => path.startsWith(`${metakit}src/`) || path.startsWith(`${metakit}test/`),
  ),
  'census:value-printers': census(`${metakit}test/value-printers-census.test.ts`, metakitSrcOr()),
  'census:equality-kernel': census(`${metakit}test/equality-kernel.test.ts`, metakitSrcOr()),
  'census:base-boundary': census(
    `${metakit}test/base-boundary.test.ts`,
    metakitSrcOr(`${metakit}docs/inventory.md`, `${metakit}package.json`),
  ),
  'census:import-graph': census(
    `${metakit}test/import-graph.test.ts`,
    metakitSrcOr(`${metakit}package.json`, `${metakit}test/support/valuesAndReaders.ts`),
  ),
  'census:file-size': census(`${metakit}test/file-size.test.ts`, metakitSrcOr()),
  'census:entry-closures': census(
    `${metakit}test/entry-closures.test.ts`,
    metakitSrcOr(`${metakit}package.json`),
  ),
  'census:semantics-claims': {
    ...census(
      `${metakit}test/semantics-claims.test.ts`,
      metakitSrcOr(`${metakit}docs/semantics.md`),
    ),
    files: [
      'semantics-claims.test.ts',
      'semantics-claims-hashes.test.ts',
      'semantics-claims-kept.test.ts',
      'semantics-claims-readers.test.ts',
      'semantics-claims-step.test.ts',
    ].map(name => `${metakit}test/${name}`),
  },
  'census:absence-table': census(
    `${metakit}test/absence-table.test.ts`,
    metakitSrcOr(`${metakit}docs/semantics.md`),
  ),
  'census:version-keys': census(
    `${metakit}test/version-keys.test.ts`,
    metakitSrcOr(
      `${metakit}test/version-keys.table.ts`,
      `${metakit}test/version-keys.outside.ts`,
      `${metakit}test/support/versionKeys.ts`,
    ),
  ),
  'census:absence-boundary': census(
    `${metakit}test/absence-boundary.test.ts`,
    metakitSrcOr(`${metakit}test/support/`),
  ),
  'census:abstract-equality-kernel': census(
    `${metakit}test/abstract-equality-kernel.test.ts`,
    metakitSrcOr(),
  ),
  'census:check-builtins': {
    also: 'rows 243 and 244: no module a step runs calls a built-in a caller can replace mid-step',
    ...census(
      `${metakit}test/check-builtins.test.ts`,
      metakitSrcOr(`${metakit}test/support/builtinGuard.ts`),
    ),
  },
  'census:check-identity-boundary': {
    also: 'a check identity is read in one place (schemaChecks.ts), by the table of rule 38',
    ...census(`${metakit}test/check-identity-boundary.test.ts`, metakitSrcOr()),
  },
  'census:seams-map': census(
    `${metakit}test/seams-map.test.ts`,
    metakitSrcOr(`${metakit}docs/seams.md`),
    true,
  ),
  'census:transition-algebra': {
    also: 'row 298 / W12 item 80 (a): closed transition obligation algebra with no ad-hoc Transition spreads outside transitionPreserve.ts',
    ...census(`${metakit}test/transition-algebra-census.test.ts`, metakitSrcOr()),
  },
  'census:read-once-boundary': {
    also: 'row 298 / W12 item 80 (c): a caller’s value and options are read once',
    ...census(`${metakit}test/read-once-boundary.test.ts`, metakitSrcOr(`${metakit}package.json`)),
  },
  'census:unknown-tags': {
    also: 'a table read by the tag of a value is read through entryOf, or says why no tag from outside reaches it',
    ...census(`${metakit}test/unknown-tags.test.ts`, metakitSrcOr()),
  },
  'census:schedule-step': {
    also: 'docs/semantics.md §6: the order of the stages of a step has one definition',
    ...census(`${metakit}test/schedule-step.test.ts`, metakitSrcOr(`${metakit}docs/semantics.md`)),
  },
  'census:sql-null': {
    also: 'src/sqlNull.ts is the one place that asks whether a lowered term is null',
    ...census(`${metakit}test/sql-null-census.test.ts`, metakitSrcOr()),
  },
  'census:effect-values': {
    also: 'src/effectValue.ts is the one place that tells a value Effect made',
    ...census(`${metakit}test/effect-values.test.ts`, metakitSrcOr()),
  },
  'census:handed-over': {
    also: 'a function a caller wrote is handed no value it can change',
    ...census(`${metakit}test/handed-over.test.ts`, metakitSrcOr()),
  },
  'census:global-marks': {
    also: 'every registered symbol of src has a row that says what a forged one does',
    ...census(`${metakit}test/global-marks.test.ts`, metakitSrcOr()),
  },
  'census:held-option': {
    also: 'heldOption.ts is the one place that asks whether a held value is an Option',
    ...census(`${metakit}test/held-option.test.ts`, metakitSrcOr()),
  },
  'census:members-dropping-checks': {
    also: 'each module that asks for members without their checks says why it may',
    ...census(`${metakit}test/members-dropping-checks.test.ts`, metakitSrcOr()),
  },
  'census:annotation-reads': {
    also: 'each annotation a reader answers from is on the list a Schema is frozen by',
    ...census(`${metakit}test/annotation-reads.test.ts`, metakitSrcOr(`${metakit}test/support/`)),
  },
  'census:made-makers': {
    also: 'row 305: each module that records a thing as made by MetaKit is named, and no caller reaches one that takes a thing as given',
    ...census(`${metakit}test/made-makers.test.ts`, metakitSrcOr(`${metakit}package.json`)),
  },
  'census:pass-front': {
    also: 'no target canonicalizes a literal itself: the front of the pipeline does',
    ...census(`${metakit}test/pass-front.test.ts`, metakitSrcOr()),
  },
  'census:shape-guard': {
    also: 'what a Schema bounds is read in one place, passes/shapeSchema.ts',
    ...census(`${metakit}test/shape-guard.test.ts`, metakitSrcOr()),
  },
  'census:read-forms-makers': {
    also: 'a path node built by hand takes its read forms from the makers',
    ...census(`${metakit}test/read-forms-makers.test.ts`, metakitSrcOr()),
  },
  'census:seeded-draws': {
    also: 'a test draws by the whole of a seeded number, not by its low bits, which repeat',
    ...census(`${metakit}test/seeded-draws-census.test.ts`, path =>
      path.startsWith(`${metakit}test/`),
    ),
  },
  'census:str-surrogate': {
    also: 'row 296 (#904, Decision 4): dynamic str.* surrogate well-formedness & congruence census',
    ...census(`${metakit}test/str-surrogate-census.test.ts`, metakitSrcOr()),
  },
  'census:kept-map': {
    also: 'each export that can give an Option or a set back says so, and types the row of a last map as the view holds it',
    ...census(`${metakit}test/kept-map-census.test.ts`, metakitSrcOr()),
  },
  'census:opened-in-terms': {
    also: 'no reader of a term opens a stored form itself: a read has given the value by its Schema',
    ...census(`${metakit}test/opened-in-terms.test.ts`, metakitSrcOr()),
  },
  'census:place-readers': {
    also: 'a page of loaded definitions holds no reader of Schemas, and who names one is listed',
    ...census(`${metakit}test/place-readers.test.ts`, metakitSrcOr()),
  },
  'census:record-makers': {
    also: 'each module that makes a record says what it does with a field given nothing, and names the test that draws it',
    ...census(`${metakit}test/record-makers.test.ts`, metakitSrcOr(`${metakit}test/`)),
  },
  'census:what-leaves-a-term': {
    also: 'each way a value leaves a term says in what form, by one table',
    ...census(`${metakit}test/what-leaves-a-term.test.ts`, metakitSrcOr()),
  },
  'census:who-stores-a-term': {
    also: 'each module that stores the value of a term refuses what the place would lose',
    ...census(`${metakit}test/who-stores-a-term.test.ts`, metakitSrcOr()),
  },
  'census:writes-take-given': {
    also: 'each module that stores by a hold plan takes the value as it was held',
    ...census(`${metakit}test/writes-take-given.test.ts`, metakitSrcOr()),
  },
}

/** The test files a census check runs (most run their one file). */
export const filesOf = check => check.files ?? [check.file]

/** The mutation specs a change can break: those it holds, and those that edit, or run, a file it touches. */
const specsTouching = (present, touched, base) => {
  const specs = []
  const walk = dir => {
    for (const entry of readdirSync(join(base, dir), { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
      const path = `${dir}/${entry.name}`
      if (entry.isDirectory()) walk(path)
      else if (isSpec(path)) specs.push(path)
    }
  }
  for (const top of ['packages', 'examples', 'scripts']) if (existsSync(join(base, top))) walk(top)
  const held = new Set(present.filter(isSpec))
  const files = touched.filter(path => !isSpec(path))
  const reached = files.length === 0 ? () => false : namesAny(files)
  return specs.filter(spec => held.has(spec) || reached(textOf(join(base, spec))))
}

/** The §4 rules each check enforces, from the table. */
export const rulesOf = name =>
  Object.entries(rules)
    .filter(([, entry]) => entry.checks?.includes(name))
    .map(([rule]) => Number(rule))

const enforces = name => {
  const numbers = rulesOf(name)
  const parts =
    numbers.length === 0 ? [] : [`plan rule${numbers.length > 1 ? 's' : ''} ${numbers.join(', ')}`]
  if (checks[name].also !== undefined) parts.push(checks[name].also)
  return parts.join('; ')
}

/**
 * What to run for a change set: `{ name, command }` for each process check,
 * `{ name, files }` for each census, and `{ name, why }` for each left out.
 */
export const plan = ({ files, all = false, message, messages, base = root }) => {
  // A deleted file changes what a census, a typecheck or a mutation spec reads; it has no text to lint.
  const touched = files.map(file => file.path)
  const present = files.filter(file => file.exists).map(file => file.path)
  // A document or a fixture inside a project does not change what it compiles.
  const compiled = path => isCode(path) || /(?:^|\/)(?:tsconfig[\w.]*|package)\.json$/.test(path)
  const projects = [
    ...new Set(touched.filter(compiled).flatMap(path => projectOf(path) ?? [])),
  ].sort()
  const context = { present, touched, projects, message, messages, base }
  const steps = []
  const skipped = []
  for (const [name, check] of Object.entries(checks)) {
    if (check.kind === 'census') {
      if (check.optional && !existsSync(join(base, check.file))) {
        skipped.push({ name, why: `${check.file} does not exist yet` })
      } else if (
        all ||
        touched.some(path => check.reads(path) || filesOf(check).includes(path)) ||
        files.some(file => (file.added || !file.exists) && check.lists?.(file.path))
      ) {
        steps.push({ name, files: filesOf(check) })
      } else {
        skipped.push({ name, why: 'the change touches nothing it reads' })
      }
      continue
    }
    const whole = all ? check.whole : undefined
    if (whole?.skip !== undefined) skipped.push({ name, why: whole.skip })
    else if (whole?.cached !== undefined)
      steps.push({ name, command: ['node', ...argumentsFor(whole.cached)] })
    else if (whole?.command !== undefined) steps.push({ name, command: whole.command })
    else {
      const command = check.plan(context)
      if (command === undefined) {
        skipped.push({
          name,
          why:
            name === 'commit-message'
              ? 'no message given (--message, --messages)'
              : 'the change touches nothing it reads',
        })
      } else if (typeof command === 'function' || typeof command[0] === 'string') {
        steps.push({ name, command })
      } else steps.push({ name, ...command })
    }
  }
  return { steps, skipped }
}

/**
 * The gate's verdict over the results (`{ name, status, output }`) and the
 * quarantine: each line to print, and whether the gate fails.
 */
export const verdict = ({ results, quarantine, all = false, closed = new Set() }) => {
  const lines = []
  let failed = false
  for (const { name, status, seconds, other } of results) {
    const held = quarantine.find(entry => entry.check === name)
    const time = seconds === undefined ? '' : ` (${seconds.toFixed(1)}s)`
    if (status === 0 && held !== undefined && all) {
      failed = true
      lines.push(
        `  FAIL  ${name}${time}: passes, but is quarantined under #${held.issue}; remove its entry from scripts/rules-quarantine.json`,
      )
    } else if (status === 0) {
      lines.push(`  ok    ${name}${time}`)
    } else if (held !== undefined) {
      lines.push(
        `  QUAR  ${name}${time}: fails, quarantined under #${held.issue} (${held.why}); enforces ${enforces(name)}`,
      )
    } else if (other !== undefined) {
      lines.push(
        `  OTHER ${name}${time}: belongs to an uncommitted change in ${other.join(', ')}, not this commit`,
      )
    } else {
      failed = true
      lines.push(`  FAIL  ${name}${time}: enforces ${enforces(name)}`)
    }
  }
  for (const entry of quarantine) {
    if (!Object.hasOwn(checks, entry.check)) {
      failed = true
      lines.push(`  FAIL  quarantine names ${entry.check}, which is no check`)
    }
    if (closed.has(entry.issue)) {
      failed = true
      lines.push(
        `  FAIL  quarantine of ${entry.check}: issue #${entry.issue} is closed; fix the check or reopen the issue`,
      )
    }
  }
  return { lines, failed }
}

export const readQuarantine = () =>
  JSON.parse(readFileSync(join(root, 'scripts', 'rules-quarantine.json'), 'utf8')).entries

const windows = process.platform === 'win32'
const quote = arg => (/[\s"&|<>^()%!]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg)

/** Under cmd.exe's 8,191-character line, with room for the shell's own prefix. */
const LINE_LIMIT = 6000

/**
 * `command` followed by `paths`, as lines each no longer than `limit`: a long
 * list of paths (a working tree of thousands of files) overflows the command
 * line (ENAMETOOLONG). The tools take paths as arguments only (`oxfmt` reads no list file).
 */
export const batches = (command, paths, limit = LINE_LIMIT) => {
  const lines = []
  let current = []
  let length = command.map(quote).join(' ').length
  for (const path of paths) {
    const added = quote(path).length + 1
    if (current.length > 0 && length + added > limit) {
      lines.push([...command, ...current])
      current = []
      length = command.map(quote).join(' ').length
    }
    current.push(path)
    length += added
  }
  if (current.length > 0 || lines.length === 0) lines.push([...command, ...current])
  return lines
}

/** The files a run is about: with `staged` (a commit's hook), what is staged and only that; otherwise what is staged, or, with nothing, the working tree's (read only then). */
export const changeSet = ({ staged, commit, working }) =>
  commit || staged.length > 0 ? staged : working()

/** Where a step runs: the working tree in place, unless it judges a commit (a mirror of its tree). */
const inPlace = { cwd: root, env: process.env }

/** Runs `command` over `paths` in batches, the output kept; the first failing status is the result. */
const exec = async (command, paths = [], at = inPlace) => {
  let status = 0
  let output = ''
  let seconds = 0
  for (const line of batches(command, paths)) {
    const done = await run(line, at)
    if (status === 0) status = done.status
    output += done.output
    seconds += done.seconds
  }
  return { status, output, seconds }
}

/** Runs one command, its output kept; resolves to its status and output. */
const run = (command, { cwd, env }) =>
  new Promise(done => {
    const started = Date.now()
    const child = spawn(
      windows ? command.map(quote).join(' ') : command[0],
      windows ? [] : command.slice(1),
      { cwd, shell: windows, env: { ...env, FORCE_COLOR: '0', NO_COLOR: '1' } },
    )
    let output = ''
    child.stdout.on('data', chunk => (output += chunk))
    child.stderr.on('data', chunk => (output += chunk))
    child.on('close', status =>
      done({ status: status ?? 1, output, seconds: (Date.now() - started) / 1000 }),
    )
    child.on('error', error => done({ status: 2, output: String(error), seconds: 0 }))
  })

/** Runs census files that share a place in one Vitest start, and reads which files failed from its JSON report. */
const runCensuses = async (steps, at) => {
  const dir = mkdtempSync(join(tmpdir(), 'rules-'))
  const report = join(dir, 'vitest.json')
  const files = [...new Set(steps.flatMap(step => step.files))]
  const run = await exec(
    [
      'node',
      bin.vitest,
      'run',
      '--project',
      'unit',
      ...files,
      '--reporter=default',
      '--reporter=json',
      `--outputFile.json=${report}`,
      // The gate runs beside other checks on a shared machine: a slow census is not a failed one.
      '--testTimeout=60000',
      '--hookTimeout=60000',
    ],
    [],
    at,
  )
  const json = existsSync(report) ? JSON.parse(readFileSync(report, 'utf8')) : { testResults: [] }
  rmSync(dir, { recursive: true, force: true })
  const statusOf = new Map(
    json.testResults.map(result => [
      result.name
        .split(sep)
        .join('/')
        .replace(`${at.cwd.split(sep).join('/')}/`, ''),
      result.status,
    ]),
  )
  return steps.map(step => {
    // A file Vitest never reported did not load: that fails too.
    const bad = step.files.filter(file => statusOf.get(file) !== 'passed')
    return {
      name: step.name,
      status: bad.length === 0 ? 0 : 1,
      output: bad.length === 0 ? '' : run.output,
      seconds: run.seconds,
      bad,
      at,
    }
  })
}

const pool = async (tasks, size) => {
  const results = []
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(size, tasks.length) }, async () => {
      while (next < tasks.length) {
        const index = next++
        results[index] = await tasks[index]()
      }
    }),
  )
  return results
}

/** `gh`'s answer for each quarantined issue: the set that is closed, or why it could not ask. */
const closedIssues = async quarantine => {
  const closed = new Set()
  for (const { issue } of quarantine) {
    const result = await exec([
      'gh',
      'issue',
      'view',
      String(issue),
      '--json',
      'state',
      '--jq',
      '.state',
    ])
    if (result.status !== 0) return { closed, unknown: result.output.trim() }
    if (result.output.trim() === 'CLOSED') closed.add(issue)
  }
  return { closed }
}

const printTable = () => {
  for (const [rule, entry] of Object.entries(rules)) {
    const parts = [
      ...(entry.checks ?? []).map(name => `check ${name}`),
      ...(entry.ci === undefined ? [] : [`CI ${entry.ci.job}: ${entry.ci.tests.join(', ')}`]),
      ...(entry.review === undefined ? [] : [`review only: ${entry.review}`]),
    ]
    console.log(`${String(rule).padStart(2)}  ${parts.join('; ')}`)
  }
}

/**
 * What a run is asked: which change to judge, by one flag at most, and what
 * beside it; or the `problem` with it. A misspelt `--staged` read as no flag
 * would judge the working tree in place of the commit.
 */
export const readArguments = args => {
  const { problem, flags, names } = readFlags(args, {
    changed: 'switch',
    staged: 'switch',
    files: 'switch',
    all: 'switch',
    table: 'switch',
    message: 'value',
    'message-file': 'value',
    messages: 'value',
    since: 'value',
    dry: 'switch',
  })
  if (problem !== undefined) return { problem }
  const modes = ['changed', 'staged', 'files', 'all', 'table'].filter(name => flags[name])
  if (modes.length > 1)
    return { problem: `pass one of ${modes.map(name => `--${name}`).join(' and ')}` }
  if (flags.files && names.length === 0) return { problem: '--files needs paths' }
  if (!flags.files && names.length > 0)
    return { problem: `paths are judged with --files: ${names.join(' ')}` }
  if (flags.since !== undefined && modes.some(name => name !== 'changed'))
    return { problem: `--since widens --changed, not --${modes[0]}` }
  if (flags.message !== undefined && flags['message-file'] !== undefined)
    return { problem: 'pass one of --message and --message-file' }
  return { ...flags, paths: names }
}

const main = async () => {
  const asked = takeArguments('rules', readArguments)
  if (asked.table) {
    printTable()
    return 0
  }
  const { all, staged: commit, dry, messages } = asked
  const message =
    asked['message-file'] === undefined
      ? asked.message
      : readFileSync(asked['message-file'], 'utf8')
  let files
  let source
  // The commit's tree, as an index: HEAD with the named paths (removed after), or
  // the one a commit made now would write (a hook's, or the temporary-index
  // recipe's `GIT_INDEX_FILE`). With none, the working tree is looked at in place.
  let index
  let own = false
  if (all) {
    files = []
    source = 'the whole tree'
  } else if (asked.files) {
    files = asked.paths.map(path => {
      const posix = path.replaceAll('\\', '/')
      return { path: posix, exists: existsSync(join(root, posix)) }
    })
    source = `${files.length} named files`
    index = pathsIndex({ root, env: process.env, paths: files.map(file => file.path) })
    own = true
  } else {
    const staged = stagedFiles()
    files = changeSet({ staged, commit, working: () => changedFiles({ since: asked.since }) })
    source =
      staged.length > 0
        ? `${files.length} staged files`
        : commit
          ? 'nothing staged'
          : `${files.length} changed files in the working tree`
    if (staged.length > 0) index = stagedIndex({ root, env: process.env })
  }

  let held
  try {
    const { steps, skipped } = plan({ files: withAdded(files), all, message, messages })
    const started = Date.now()
    const runs = steps.some(step => typeof step.command !== 'function')
    if (index !== undefined && runs && !dry) {
      const tree = treeOf({ root, env: process.env, index })
      held = mirror({ root, env: process.env, tree })
      const gate = await gateOf(held.dir)
      console.log(
        `rules: judging the commit's tree by its own checks, checked out in ${relative(root, held.dir)} (${((Date.now() - started) / 1000).toFixed(1)}s)`,
      )
      return await gate.judgeCommit({
        files: files.map(file => file.path),
        source,
        message,
        messages,
        at: { cwd: held.dir, env: held.env },
        started,
        shared: { root, changed: changedFiles },
      })
    }
    report({ steps, skipped, source })
    if (dry) return 0
    return await judge({ steps, files, all, started })
  } finally {
    held?.release()
    if (own) rmSync(index, { force: true })
  }
}

const report = ({ steps, skipped, source }) => {
  console.log(`rules: ${source}`)
  for (const step of steps) console.log(`  run   ${step.name}`)
  for (const skip of skipped) console.log(`  skip  ${skip.name}: ${skip.why}`)
}

/** The gate the tree in `dir` holds; a throw where it holds none, or none that checks its own list. */
export const gateOf = async dir => {
  const file = join(dir, 'scripts', 'rules.mjs')
  const gate = existsSync(file) ? await import(pathToFileURL(file).href) : {}
  if (gate.judgeCommit === undefined || gate.checks?.['rules-table'] === undefined) {
    throw new Error(
      "rules: the commit's own scripts/rules.mjs is what judges it, and it has no judgeCommit or no rules-table check",
    )
  }
  return gate
}

/**
 * Judges a commit whose tree is checked out in `at.cwd`, by the checks of this
 * module: the caller runs the one that tree holds. `shared` is the tree the
 * sessions share, whose uncommitted changes a failure may belong to. Every
 * version of this module calls every other's, so a change to what it takes is
 * read by commits on both sides of it.
 */
export const judgeCommit = async ({ files, source, message, messages, at, started, shared }) => {
  const held = withAdded(files.map(path => ({ path, exists: existsSync(join(at.cwd, path)) })))
  const { steps, skipped } = plan({ files: held, message, messages, base: at.cwd })
  // One place, shared by every step: the censuses run in one Vitest start.
  for (const step of steps) step.at = at
  report({ steps, skipped, source })
  return await judge({ steps, files: held, all: false, started, shared })
}

/** Runs the steps and prints the verdict; the exit status. */
const judge = async ({ steps, files, all, started, shared = { root, changed: changedFiles } }) => {
  const groups = Map.groupBy(
    steps.filter(step => step.files !== undefined),
    step => step.at ?? inPlace,
  )
  const processes = steps.filter(step => step.command !== undefined)
  const jobs = Number(process.env['RULES_JOBS'] ?? 4)
  const tasks = [
    ...[...groups].map(
      ([at, censuses]) =>
        () =>
          runCensuses(censuses, at),
    ),
    ...processes.map(step => async () => [
      {
        name: step.name,
        at: step.at,
        ...(typeof step.command === 'function'
          ? step.command()
          : await exec(step.command, step.paths, step.at)),
      },
    ]),
  ]
  const results = (await pool(tasks, jobs)).flat()
  const quarantine = readQuarantine()

  // A failure in the commit's tree is the commit's. Only a file a check read
  // from the working tree, outside it (a workspace package reached through
  // `node_modules`), can be another session's: a failure every finding of which
  // is such a file of another session's uncommitted change is reported as
  // theirs. `--all` judges the tree.
  if (!all && results.some(result => result.status !== 0)) {
    const committed = new Set(files.map(file => file.path))
    const foreign = new Set(
      shared
        .changed()
        .map(file => file.path)
        .filter(path => !committed.has(path)),
    )
    for (const result of results) {
      if (result.status === 0) continue
      result.other = whose({
        name: result.name,
        output: result.output,
        files: result.bad,
        committed,
        foreign,
        tree: result.at === undefined || result.at === inPlace ? undefined : result.at.cwd,
        root: shared.root,
      })
    }
  }

  for (const result of results.filter(result => result.status !== 0)) {
    const label = result.bad === undefined ? '' : ` (${result.bad.join(', ')})`
    console.log(`\n== ${result.name}${label}: enforces ${enforces(result.name)}`)
    // A census run's output is shared by its files: print it once.
    if (
      result.bad === undefined ||
      result ===
        results.find(
          other => other.bad !== undefined && other.status !== 0 && other.at === result.at,
        )
    ) {
      console.log(result.output.trimEnd().split('\n').slice(-80).join('\n'))
    }
  }

  let closed = new Set()
  if (all && quarantine.length > 0) {
    const asked = await closedIssues(quarantine)
    closed = asked.closed
    if (asked.unknown !== undefined) {
      console.log(`\nrules: could not ask gh about quarantined issues: ${asked.unknown}`)
      if (process.env['CI'] !== undefined) return 1
    }
  }
  const { lines, failed } = verdict({ results, quarantine, all, closed })
  console.log(`\nrules summary (${((Date.now() - started) / 1000).toFixed(1)}s)`)
  for (const line of lines) console.log(line)
  return failed ? 1 : 0
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  onPinnedNode({ name: 'rules', root })
  process.exit(await main())
}
