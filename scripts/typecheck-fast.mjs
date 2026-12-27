/**
 * `pnpm typecheck:fast [project...]`: a fast look at type errors with tsrs,
 * Cloudflare's experimental Rust port of the TypeScript checker. It is a look,
 * not the verdict: `tsc -b` (`pnpm typecheck`) decides, and CI runs
 * `typecheck:force`.
 *
 * With no argument it checks the projects the working tree changed; with
 * arguments, those project folders (`packages/mixins`), whatever changed.
 * `--dependents` adds the projects that reference either, however far, and
 * `--since <ref>` counts what differs from that ref as changed too. The last
 * line says how many projects were checked. Any other flag, and `--since`
 * beside a named project, is refused with exit 2. Each project is checked alone against its
 * references' source: a temporary `tsconfig.fast.<pid>.json` beside the project's
 * (git-ignored, removed after) extends it with `references: []`, so tsrs
 * follows the `paths` maps to source and never reads a `.tsbuild` (through
 * a reference it did, and checked dependents against stale types, #877). A
 * project maps what it references itself; compiled from source, those import
 * what they reference in turn, so the config maps the whole closure.
 * Nothing is emitted, but `declaration` stays as the project has it: what no
 * declaration can say (an export whose inferred type cannot be named, TS2883)
 * is an error of `tsc -b`, and tsrs gives it only where it is on.
 *
 * tsrs is run from a pinned version through npx, not installed: it should
 * become a devDependency at the next lockfile change, and `VERSION` then goes
 * with it. Exit status: 0 clean, 1 errors, 2 could not run.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { changedProjects, root, withDependents } from './changed-projects.mjs'
import { readFlags, takeArguments } from './flags.mjs'

const VERSION = '7.1.0-rc.1'

/**
 * One error tsrs reports in a file that `tsc` 7.0.2 accepts: how TypeScript 7.1
 * types it, or the port's own reading. `why` says which and names the CI run
 * whose `tsc` accepted the file. It names one error, not a file, so another
 * mistake beside it still fails; `count` is how many places give it. An entry
 * its project no longer gives fails as well: the list only shrinks.
 *
 * @typedef {{ file: string, code: string, says: string, count: number, why: string }} Known
 */

/** @type {ReadonlyArray<Known>} */
const KNOWN = [
  {
    file: 'packages/mixins-ui/test/comboboxOptions.test-d.ts',
    code: 'TS2578',
    says: "Unused '@ts-expect-error' directive.",
    count: 1,
    why: 'TypeScript 7.1.0-beta reports it too (2026-11-18): the refusal lands on a line below; tsc accepted the file in CI run 50950420881',
  },
  {
    file: 'packages/mixins-ui/test/comboboxOptions.test-d.ts',
    code: 'TS2345',
    says: 'Argument of type \'HtmlBuilder<{ readonly _tag: "GotBox"; readonly message: ',
    count: 1,
    why: 'TypeScript 7.1.0-beta reports it too (2026-11-18): the refusal the directive above it expects; tsc accepted the file in CI run 50950420881',
  },
  {
    file: 'packages/mixins-ui/test/onInput.test-d.ts',
    code: 'TS2578',
    says: "Unused '@ts-expect-error' directive.",
    count: 1,
    why: 'TypeScript 7.1.0-beta reports it too (2026-11-18): the refusal lands on a line below; tsc accepted the file in CI run 50950420881',
  },
  {
    file: 'packages/mixins-ui/test/onInput.test-d.ts',
    code: 'TS2345',
    says: "Argument of type 'SlotAttributes<ForeignMessage>' is not assignable to parameter of type ",
    count: 1,
    why: 'TypeScript 7.1.0-beta reports it too (2026-11-18): the refusal the directive above it expects; tsc accepted the file in CI run 50950420881',
  },
  {
    file: 'packages/mixins-ui/test/onInput.test-d.ts',
    code: 'TS2345',
    says: "Argument of type 'HtmlBuilder<TestMessage>' is not assignable to parameter of type 'HtmlBuilder<ForeignMessage>'.",
    count: 1,
    why: 'TypeScript 7.1.0-beta reports it too (2026-11-18): the refusal the directive above it expects; tsc accepted the file in CI run 50950420881',
  },
  {
    file: 'packages/form-recipes/src/ui.ts',
    code: 'TS2322',
    says: "Type 'SlotBuilder<Message, Contract<{ readonly group: UnnamedSlot<",
    count: 1,
    why: 'the contract type parts at the slot builder, as the comment above the line says; tsc accepted the file in CI run 50950420881',
  },
]

/**
 * Whether `line` is TS2883 over an arrow function another project exports
 * (`export const close = (…) => …`). Here that project is read as source, and
 * tsrs asks for the function's name. `tsc -b` reads its declarations, where the
 * function's type is written out, and accepts the export (CI run 52098517906).
 * The name of a type, or anything of the project's own, `tsc` asks for too.
 *
 * @param {string} line
 * @param {string} [base]
 */
export const namesArrow = (line, base = root) => {
  const [, file, name, from] =
    /^(.+)\(\d+,\d+\): error TS2883: .* without a reference to '(\w+)' from '([^']*node_modules\/[^']+)'/.exec(
      line,
    ) ?? []
  if (file === undefined) return false
  const source = join(base, dirname(file), `${from.replace(/\.js$/, '')}.ts`)
  return (
    existsSync(source) &&
    new RegExp(`^export const ${name} = (?:async )?[(<]`, 'm').test(readFileSync(source, 'utf8'))
  )
}

/**
 * What one run says: `known`, the listed errors it printed and those
 * `namesArrow` answers for; `fresh`, the others; `stale`, the entries of
 * `project` it no longer gives as often as they say; and `status`, 0 with
 * nothing fresh or stale, 1 with either, 2 where it failed without naming an
 * error, so did not run.
 *
 * @param {{ project: string, status: number, output: string }} run
 * @param {ReadonlyArray<Known>} [list]
 */
export const readRun = ({ project, status, output }, list = KNOWN) => {
  const errors = output.split(/\r?\n/).filter(line => /\berror TS\d+: /.test(line))
  if (status !== 0 && errors.length === 0) return { status: 2, known: [], fresh: [], stale: [] }
  const left = new Map(list.map(entry => [entry, entry.count]))
  const known = []
  const fresh = []
  for (const line of errors) {
    if (namesArrow(line)) {
      known.push(line)
      continue
    }
    const [, file, code, says] = /^(.+)\(\d+,\d+\): error (TS\d+): (.*)$/.exec(line) ?? []
    const entry = list.find(
      each => each.file === file && each.code === code && says.startsWith(each.says),
    )
    const more = entry === undefined ? 0 : left.get(entry)
    if (more > 0) {
      left.set(entry, more - 1)
      known.push(line)
    } else fresh.push(line)
  }
  // A dependent sees some of an entry's file; only the project that owns it settles it.
  const stale = list.filter(entry => entry.file.startsWith(`${project}/`) && left.get(entry) > 0)
  return { status: fresh.length + stale.length > 0 ? 1 : 0, known, fresh, stale }
}

/** The `paths` of `project` and of every project it references, however far, relative to `project`; the nearest wins. */
export const closurePaths = (project, base = root) => {
  const start = join(base, project)
  const paths = {}
  // A set yields what is added while it is walked: each project once, nearest first.
  const dirs = new Set([start])
  for (const dir of dirs) {
    const file = join(dir, 'tsconfig.json')
    if (!existsSync(file)) continue
    const { compilerOptions, references = [] } = JSON.parse(readFileSync(file, 'utf8'))
    for (const [name, targets] of Object.entries(compilerOptions?.paths ?? {})) {
      paths[name] ??= targets.map(target => {
        const at = relative(start, join(dir, target)).replaceAll('\\', '/')
        return at.startsWith('.') ? at : `./${at}`
      })
    }
    for (const { path } of references) {
      const at = resolve(dir, path)
      dirs.add(path.endsWith('.json') ? dirname(at) : at)
    }
  }
  return paths
}

/** What the arguments ask for (`projectsToCheck`'s input), or the `problem` with them. */
export const readArguments = args => {
  const { problem, flags, names: named } = readFlags(args, {
    dependents: 'switch',
    since: 'value',
  })
  if (problem !== undefined) return { problem }
  const { dependents = false, since } = flags
  if (since !== undefined && named.length > 0)
    return {
      problem:
        '--since widens what changed, and a named project is checked whatever changed: pass one or the other',
    }
  return { named, since, dependents }
}

/**
 * The projects a run checks: the named ones, or with none the changed ones,
 * and with `dependents` every project that references one of them. A tree
 * with nothing changed (a mirror of a commit) still has dependents.
 */
export const projectsToCheck = ({ named, since, dependents = false }, graph) => {
  if (named.length === 0) return changedProjects({ since, dependents }).projects
  const projects = named.map(project => project.replace(/\\/g, '/').replace(/\/$/, ''))
  return dependents ? withDependents(projects, graph) : projects
}

/** Checks one project; its errors, and its exit status. */
export const check = project => {
  // One name per run: two sessions checking one project at once each removed the other's config.
  const name = `tsconfig.fast.${process.pid}.json`
  const config = join(root, project, name)
  // rootDir reaches the repository root: with no references, a referenced
  // package's source is a file of this program and `rootDir: "."` refuses it.
  writeFileSync(
    config,
    JSON.stringify({
      extends: './tsconfig.json',
      compilerOptions: {
        composite: false,
        noEmit: true,
        emitDeclarationOnly: false,
        declarationMap: false,
        rootDir: relative(join(root, project), root).replaceAll('\\', '/') || '.',
        paths: closurePaths(project),
      },
      references: [],
    }),
  )
  const command = `npx -y tsrs@${VERSION} -p ${project}/${name} --noEmit`
  const started = Date.now()
  const result = (() => {
    try {
      return spawnSync(command, {
        cwd: root,
        encoding: 'utf8',
        shell: true,
        maxBuffer: 64 * 2 ** 20,
      })
    } finally {
      rmSync(config, { force: true })
    }
  })()
  return {
    project,
    status: result.status ?? 2,
    seconds: (Date.now() - started) / 1000,
    output: `${result.stdout}${result.stderr}`.trim(),
  }
}

/** Runs every project in turn and prints each; the worst status. */
export const checkAll = projects => {
  console.log(`typecheck:fast: a look with tsrs ${VERSION}, not the verdict; \`tsc -b\` decides.`)
  let worst = 0
  let letThrough = 0
  for (const project of projects) {
    if (!existsSync(join(root, project, 'tsconfig.json'))) {
      console.error(`typecheck:fast: ${project} has no tsconfig.json`)
      return 2
    }
    const { status: exit, seconds, output } = check(project)
    const { status, known, fresh, stale } = readRun({ project, status: exit, output })
    const said = [
      `${seconds.toFixed(1)}s`,
      ...(fresh.length > 0 ? [`${fresh.length} errors`] : []),
      ...(known.length > 0 ? [`${known.length} known to pass tsc`] : []),
    ]
    console.log(`${status === 0 ? 'ok  ' : 'FAIL'} ${project} (${said.join(', ')})`)
    if (exit !== 0) console.log(output)
    if (status === 2)
      console.log(`${project}: tsrs exited ${exit} and named no error: it did not run`)
    for (const line of fresh) console.log(`error to fix: ${line}`)
    for (const { file, code, says } of stale)
      console.log(
        `${file} no longer gives ${code} "${says}" as often as KNOWN says: remove it or lower its count in scripts/typecheck-fast.mjs`,
      )
    letThrough += known.length
    worst = Math.max(worst, status)
  }
  console.log(
    `typecheck:fast: ${projects.length} ${projects.length === 1 ? 'project' : 'projects'} checked, ${letThrough} known errors let through (KNOWN and namesArrow, scripts/typecheck-fast.mjs)`,
  )
  return worst
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const projects = projectsToCheck(takeArguments('typecheck:fast', readArguments))
  if (projects.length === 0) {
    console.log('typecheck:fast: no changed project to check')
    process.exit(0)
  }
  process.exit(checkAll(projects))
}
