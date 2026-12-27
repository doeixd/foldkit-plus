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
 * beside a named project, is refused with exit 2.
 *
 * `pnpm typecheck:fast <project...> --files <path...>` checks the named
 * projects as ever and reports, and exits by, only the errors in those files
 * (and those of no file), saying how many others it hid, so a commit can be
 * gated while other sessions' errors stand in the project. A path none of the
 * projects reads exits 2: it would pass unchecked.
 *
 * A composite project may read only its own file list and those of the projects
 * it references (`tsc -b`: TS6307, and TS6059 outside `rootDir`). With no
 * references tsrs cannot say so, so what it lists as read is judged here.
 *
 * Each project is checked alone against its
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
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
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

/**
 * What a run says of `files` alone: the errors in them and the stale entries of
 * them. An error that names no file is the project's own, and stays.
 *
 * @param {ReturnType<typeof readRun>} run
 * @param {ReadonlySet<string>} files
 */
export const narrowTo = ({ status, known, fresh, stale }, files) => {
  const kept = fresh.filter(line => {
    const [, file] = /^(.+?)\(\d+,\d+\): error TS/.exec(line) ?? []
    return file === undefined || files.has(file)
  })
  const mine = stale.filter(entry => files.has(entry.file))
  return {
    status: status === 2 ? 2 : kept.length + mine.length > 0 ? 1 : 0,
    known,
    fresh: kept,
    stale: mine,
    hidden: fresh.length - kept.length,
  }
}

/** A path as tsrs writes it in an error: from the repository's root, with `/`. */
const fromRoot = path => relative(root, resolve(root, path)).replaceAll('\\', '/')

/** Each error of `lines` with the indented lines under it. */
const withDetail = (output, lines) => {
  const all = output.split(/\r?\n/)
  return lines.map(line => {
    let end = all.indexOf(line) + 1
    while (/^\s/.test(all[end] ?? '')) end++
    return all.slice(all.indexOf(line), end).join('\n')
  })
}

/** A tsconfig as `tsc` takes it: what it says, over what it extends. */
const configAt = file => {
  const { extends: from, compilerOptions = {}, ...own } = JSON.parse(readFileSync(file, 'utf8'))
  const dir = dirname(file)
  // An option or a list of files is relative to the config that says it.
  const said = Object.fromEntries(
    ['include', 'files'].flatMap(key =>
      own[key] === undefined ? [] : [[key, own[key].map(entry => resolve(dir, entry))]],
    ),
  )
  const under =
    from === undefined || !from.startsWith('.')
      ? { compilerOptions: {} }
      : configAt(resolve(dir, from.endsWith('.json') ? from : `${from}.json`))
  const { rootDir } = compilerOptions
  return {
    ...under,
    ...said,
    references: own.references ?? [],
    compilerOptions: {
      ...under.compilerOptions,
      ...compilerOptions,
      ...(rootDir === undefined ? {} : { rootDir: resolve(dir, rootDir) }),
    },
  }
}

const within = (file, at) => file === at || file.startsWith(at.endsWith(sep) ? at : `${at}${sep}`)

/** Whether a config's file list takes `file`: a `files` entry, or under an `include` up to its first wildcard. */
const lists = ({ include, files }, dir, file) =>
  include === undefined && files === undefined
    ? within(file, dir)
    : [...(files ?? []), ...(include ?? [])].some(entry => {
        const at = entry.indexOf('*')
        return within(file, at === -1 ? entry : resolve(entry.slice(0, at)))
      })

/**
 * An error line for each of `listed`, the files a check of `project` read, that
 * `tsc -b` would refuse it. Declarations and installed packages are anyone's.
 *
 * @param {string} project
 * @param {ReadonlyArray<string>} listed
 * @param {string} [base]
 */
export const foreignFiles = (project, listed, base = root) => {
  const start = join(base, project, 'tsconfig.json')
  const own = configAt(start)
  if (own.compilerOptions.composite !== true) return []
  const referenced = []
  const seen = new Set([start])
  for (const file of seen) {
    const config = file === start ? own : configAt(file)
    if (file !== start) referenced.push([config, dirname(file)])
    for (const { path } of config.references) {
      const at = resolve(dirname(file), path)
      seen.add(at.endsWith('.json') ? at : join(at, 'tsconfig.json'))
    }
  }
  const { rootDir = dirname(start) } = own.compilerOptions
  return listed.flatMap(path => {
    const file = resolve(path)
    if (
      !within(file, resolve(base)) ||
      file.includes(`${sep}node_modules${sep}`) ||
      !/\.[cm]?tsx?$/.test(file) ||
      /\.d(\.[^./\\]+)?\.[cm]?ts$/.test(file) ||
      referenced.some(([config, dir]) => lists(config, dir, file))
    )
      return []
    const at = relative(base, file).replaceAll('\\', '/')
    const said = (code, why) => [`${at}(1,1): error ${code}: ${project} reads this file, ${why}`]
    if (!within(file, rootDir)) return said('TS6059', `which is not under its rootDir`)
    if (!lists(own, dirname(start), file))
      return said('TS6307', 'which neither it nor a project it references lists')
    return []
  })
}

/** What the arguments ask for (`projectsToCheck`'s input), or the `problem` with them. */
export const readArguments = args => {
  // Every argument after `--files` is a path, so it comes last.
  const at = args.indexOf('--files')
  const {
    problem,
    flags,
    names: named,
  } = readFlags(at === -1 ? args : args.slice(0, at), { dependents: 'switch', since: 'value' })
  const files = at === -1 ? undefined : args.slice(at + 1)
  if (problem !== undefined) return { problem }
  const { dependents = false, since } = flags
  if (since !== undefined && named.length > 0)
    return {
      problem:
        '--since widens what changed, and a named project is checked whatever changed: pass one or the other',
    }
  if (files === undefined) return { named, since, dependents }
  if (files.length === 0 || files.some(file => file === '' || file.startsWith('-')))
    return { problem: '--files comes last, and every argument after it is a path' }
  if (named.length === 0)
    return { problem: '--files reports on named projects: name them before it' }
  return { named, since, dependents, files: files.map(fromRoot) }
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
  const command = `npx -y tsrs@${VERSION} -p ${project}/${name} --noEmit --listFiles`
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
  const said = `${result.stdout}${result.stderr}`.split(/\r?\n/)
  const listed = said.filter(line => isAbsolute(line))
  const foreign = foreignFiles(project, listed)
  const status = result.status ?? 2
  return {
    project,
    status: status === 0 && foreign.length > 0 ? 1 : status,
    seconds: (Date.now() - started) / 1000,
    output: [...said.filter(line => !isAbsolute(line)), ...foreign].join('\n').trim(),
    listed,
  }
}

/** Runs every project in turn and prints each; the worst status. */
export const checkAll = (projects, files) => {
  console.log(`typecheck:fast: a look with tsrs ${VERSION}, not the verdict; \`tsc -b\` decides.`)
  let worst = 0
  let letThrough = 0
  let hidden = 0
  const unread = new Set(files)
  for (const project of projects) {
    if (!existsSync(join(root, project, 'tsconfig.json'))) {
      console.error(`typecheck:fast: ${project} has no tsconfig.json`)
      return 2
    }
    const { status: exit, seconds, output, listed } = check(project)
    const run = readRun({ project, status: exit, output })
    for (const path of listed) unread.delete(fromRoot(path))
    const {
      status,
      known,
      fresh,
      stale,
      hidden: others = 0,
    } = files === undefined ? run : narrowTo(run, new Set(files))
    hidden += others
    const said = [
      `${seconds.toFixed(1)}s`,
      ...(fresh.length > 0 ? [`${fresh.length} errors`] : []),
      ...(known.length > 0 ? [`${known.length} known to pass tsc`] : []),
    ]
    console.log(`${status === 0 ? 'ok  ' : 'FAIL'} ${project} (${said.join(', ')})`)
    // With `--files` the whole output is what was asked to be left out.
    if (files === undefined ? exit !== 0 : status === 2) console.log(output)
    else if (files !== undefined) for (const error of withDetail(output, fresh)) console.log(error)
    if (status === 2)
      console.log(`${project}: tsrs exited ${exit} and named no error: it did not run`)
    for (const line of fresh) console.log(`error to fix: ${line}`)
    if (others > 0) console.log(`${project}: ${others} errors in files not named, hidden`)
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
  if (files !== undefined)
    console.log(`typecheck:fast: ${files.length} named files judged, ${hidden} errors hidden`)
  if (unread.size > 0) {
    console.error(`typecheck:fast: no named project reads ${[...unread].join(', ')}`)
    return 2
  }
  return worst
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const asked = takeArguments('typecheck:fast', readArguments)
  const projects = projectsToCheck(asked)
  if (projects.length === 0) {
    console.log('typecheck:fast: no changed project to check')
    process.exit(0)
  }
  process.exit(checkAll(projects, asked.files))
}
