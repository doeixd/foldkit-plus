/**
 * Type-checks the TypeScript blocks of the published docs: each package's
 * README, `docs/*.md` and the posts in `docs/blog/` (not `docs/design/`) and the
 * `foldkit-plus` skill (#229).
 * A block is a claim a reader copies, so it compiles against the workspace's
 * packages by their published names, as the skill's snippet rule asks.
 *
 * A document reads top to bottom, so its blocks are one module: a block may
 * use what a block above it imported or declared. Three marks change that:
 *
 * - ```ts sketch       a mental model or pseudocode; not compiled.
 * - ```ts standalone   starts a module of its own (an alternative to the
 *                      block above); the blocks after it continue it.
 * - <!-- docs-check    hidden code the reader is assumed to have written
 *    declare const model: Model
 *    -->               (an application's Model, its `h`), compiled in place.
 *                      `<!-- docs-check standalone` also starts a module.
 * - <!-- docs-check define app   a hidden fixture compiled in place and named,
 *                      so a later module can take it again without copying it:
 *   <!-- docs-check standalone use app -->  starts a module with `app` (`use
 *                      a b` takes several, in order). A use before its define
 *                      is an error; an error in a used fixture names its line.
 *
 * Every block must parse. A document in `pending` below has blocks that do
 * not compile yet: its type errors are not failures, but once it compiles it
 * must leave the list, so the list only shrinks.
 *
 * The modules are written to `node_modules/.docs-check/<pid>` (a run of its
 * own, so two sessions' runs do not delete each other's), which references
 * every package, so `tsc -b` reads what `pnpm typecheck` built.
 *
 *   node scripts/docs-check.mjs              check every document
 *   node scripts/docs-check.mjs <file.md>    check these, pending or not
 */
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFlags, takeArguments } from './flags.mjs'

/** Documents whose blocks do not all compile yet (#229). Remove one once it does. */
const pending = new Set([
])

const root = fileURLToPath(new URL('..', import.meta.url))
const posix = path => path.split(sep).join('/')
const check = join(root, 'node_modules', '.docs-check', String(process.pid))

const tracked = spawnSync('git', ['ls-files', '-z', '--', '*.md'], { cwd: root, encoding: 'utf8' })
  .stdout.split('\0')
  .filter(
    file =>
      // A package's README, a subpath's README (`foldkit-primitives/dom`), and package task guides (`packages/*/docs/*.md`).
      /^packages\/[^/]+\/(?:(?!test\/)[^/]+\/)?README\.md$/.test(file) ||
      /^packages\/[^/]+\/docs\/[^/]+\.md$/.test(file) ||
      /^docs\/(?:blog\/)?[^/]+\.md$/.test(file) ||
      file.startsWith('skills/foldkit-plus/'),
  )
const only = takeArguments('docs-check', args => readFlags(args, {})).names.map(file =>
  posix(relative(root, resolve(file))),
)
const unread = only.filter(file => !tracked.includes(file))
if (unread.length > 0) {
  console.error(`docs-check: no document this checks: ${unread.join(', ')}`)
  process.exit(2)
}
const documents = only.length === 0 ? tracked : tracked.filter(file => only.includes(file))
const isPending = document => only.length === 0 && pending.has(document)

/** A document's TypeScript blocks and hidden fixtures, each with the line its code starts on. */
const itemsOf = (text, document) => {
  const lines = text.split(/\r?\n/)
  const items = []
  for (let i = 0; i < lines.length; i++) {
    const fixture = /^\s*<!--\s*docs-check\b(.*)$/.exec(lines[i])
    if (fixture !== null) {
      const close = lines.findIndex((line, j) => j >= i && line.includes('-->'))
      const end = close === -1 ? lines.length - 1 : close
      // `standalone`, then `define <name>` or `use <names>`; with none, the rest of the line is code.
      const header = /^\s*(standalone\b)?\s*(?:(define|use)\s+([\w\s-]*?))?\s*(-->.*)?$/.exec(fixture[1])
      const standalone = header?.[1] !== undefined
      const marked = header !== null && (standalone || header[2] !== undefined)
      const code = [marked ? '' : fixture[1], ...lines.slice(i + 1, end + 1)]
      code[code.length - 1] = code.at(-1).replace(/-->.*$/, '')
      const names = marked && header[3] !== undefined ? header[3].split(/\s+/).filter(Boolean) : []
      items.push({
        line: i + 1,
        code: code.join('\n'),
        words: new Set(standalone ? ['standalone'] : []),
        define: header?.[2] === 'define' ? names[0] : undefined,
        uses: header?.[2] === 'use' ? names : [],
      })
      i = end
      continue
    }
    const open = /^(\s*)(`{3,}|~{3,})\s*(\S*)(.*)$/.exec(lines[i])
    if (open === null) continue
    const [, indent, fence, lang, meta] = open
    const close = lines.findIndex(
      (line, j) => j > i && line.trim().startsWith(fence) && /^(`+|~+)$/.test(line.trim()),
    )
    const end = close === -1 ? lines.length : close
    if (['ts', 'typescript', 'tsx'].includes(lang))
      items.push({
        line: i + 2,
        tsx: lang === 'tsx',
        words: new Set(meta.trim().split(/\s+/)),
        code: lines
          .slice(i + 1, end)
          .map(line => (line.startsWith(indent) ? line.slice(indent.length) : line.trimStart()))
          .join('\n'),
      })
    i = end
  }
  // A use takes the fixtures it names again, at their own lines, before its own code.
  const defined = new Map()
  const expanded = []
  for (const item of items) {
    if (item.define !== undefined) {
      if (defined.has(item.define))
        throw new Error(`${document}:${item.line}: "${item.define}" is defined twice`)
      defined.set(item.define, item)
    }
    const used = (item.uses ?? []).map(name => {
      const fixture = defined.get(name)
      if (fixture === undefined)
        throw new Error(`${document}:${item.line}: "${name}" is used before it is defined`)
      return { ...fixture, words: new Set(), define: undefined }
    })
    if (used.length > 0 && item.words.has('standalone')) {
      used[0].words.add('standalone')
      item.words.delete('standalone')
    }
    expanded.push(...used, item)
  }
  return expanded
}

// Each workspace package's specifiers, to the source its `foldkit-plus:source`
// condition names, as `scripts/workspace-paths.mjs` maps them.
const packages = []
for (const name of readdirSync(join(root, 'packages'))) {
  const dir = join(root, 'packages', name)
  const manifest = join(dir, 'package.json')
  if (!existsSync(manifest)) continue
  const pkg = JSON.parse(readFileSync(manifest, 'utf8'))
  const specifiers = Object.entries(pkg.exports ?? {})
    .filter(([, entry]) => typeof entry === 'object' && entry?.['foldkit-plus:source'])
    .map(([subpath, entry]) => [
      subpath === '.' ? pkg.name : pkg.name + subpath.slice(1),
      resolve(dir, entry['foldkit-plus:source']),
    ])
  packages.push({ name: pkg.name, dir, specifiers })
}
const ours = new Set(packages.map(pkg => pkg.name))
const packageName = specifier =>
  specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0]

const importPattern =
  /^import\s+(?:(type)\s+)?(?:([\s\S]*?)\s+from\s+)?(['"])([^'"\n]+)\3;?[^\S\n]*(?:\/\/[^\n]*)?$/gm

/** One import statement per binding, keyed by what it binds, so repeated imports merge. */
const bindingsOf = (typeOnly, clause, specifier) => {
  if (clause === undefined) return [{ key: specifier, text: `import '${specifier}'`, type: false }]
  const bindings = []
  const rest = clause
    .replace(/\{[\s\S]*\}/, '')
    .replace(/,/g, ' ')
    .trim()
  const namespace = /^\*\s+as\s+([\w$]+)$/.exec(rest)
  if (namespace !== null) bindings.push([`* as ${namespace[1]}`, typeOnly])
  else if (rest !== '') bindings.push([rest, typeOnly])
  for (const element of /\{([\s\S]*)\}/.exec(clause)?.[1].split(',') ?? []) {
    const [, elementType, imported, local = imported] =
      /^\s*(type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(element) ?? []
    if (imported !== undefined)
      bindings.push([
        `{ ${imported === local ? local : `${imported} as ${local}`} }`,
        typeOnly || elementType !== undefined,
      ])
  }
  return bindings.map(([binding, type]) => ({
    key: `${binding} from '${specifier}'`,
    text: `import ${type ? 'type ' : ''}${binding} from '${specifier}'`,
    type,
  }))
}

rmSync(check, { recursive: true, force: true })
mkdirSync(join(check, 'node_modules'), { recursive: true })

const modules = []
const foreign = new Set()
let blockCount = 0
for (const document of documents) {
  const items = itemsOf(readFileSync(join(root, document), 'utf8'), document).filter(
    item => !item.words.has('sketch'),
  )
  const groups = []
  for (const item of items)
    if (groups.length === 0 || item.words.has('standalone')) groups.push([item])
    else groups.at(-1).push(item)
  blockCount += items.filter(item => item.tsx !== undefined).length

  groups.forEach((group, index) => {
    // Imports go first, one line per binding; a binding used as a value
    // anywhere is imported as one.
    const imports = new Map()
    const bodies = group.map(item => ({
      item,
      code: item.code.replace(importPattern, (statement, typeOnly, clause, _, specifier, at) => {
        const line = item.line + item.code.slice(0, at).split('\n').length - 1
        for (const binding of bindingsOf(typeOnly, clause, specifier)) {
          const known = imports.get(binding.key)
          if (known === undefined || (known.type && !binding.type))
            imports.set(binding.key, { ...binding, line: known?.line ?? line })
        }
        if (
          /^[^./]/.test(specifier) &&
          !specifier.includes(':') &&
          !ours.has(packageName(specifier))
        )
          foreign.add(packageName(specifier))
        return statement.replace(/[^\n]/g, '')
      }),
    }))
    const lines = [...imports.values()].map(({ text }) => text)
    const origins = [...imports.values()].map(({ line }) => line)
    for (const { item, code } of bodies)
      code.split('\n').forEach((text, i) => {
        lines.push(text)
        origins.push(item.line + i)
      })
    lines.push('export {}')
    origins.push(group.at(-1).line)
    const file = `${document.replace(/[/.]/g, '_')}_${index + 1}.${group.some(item => item.tsx) ? 'tsx' : 'ts'}`
    writeFileSync(join(check, file), `${lines.join('\n')}\n`)
    modules.push({ file, document, origins })
  })
}

// A dependency the root does not install is linked from the first workspace
// project that does, with its `@types` package if it has one (react's), so a
// block imports it as an application would.
const installers = [
  root,
  ...['packages', 'examples'].flatMap(folder =>
    readdirSync(join(root, folder))
      .map(name => join(root, folder, name))
      .filter(dir => statSync(dir).isDirectory()),
  ),
]
const typesOf = name => `@types/${name.replace(/^@/, '').replace('/', '__')}`
for (const name of [...foreign, ...[...foreign].map(typesOf)]) {
  const found = installers.map(dir => join(dir, 'node_modules', name)).find(existsSync)
  if (found === undefined) continue
  mkdirSync(dirname(join(check, 'node_modules', name)), { recursive: true })
  symlinkSync(realpathSync(found), join(check, 'node_modules', name), 'junction')
}

// Two programs: TypeScript reports no type error while any file of a program
// fails to parse, so a pending document must not hide a checked one's.
const projects = [
  ['tsconfig.json', modules.filter(({ document }) => !isPending(document))],
  ['tsconfig.pending.json', modules.filter(({ document }) => isPending(document))],
].filter(([, members]) => members.length > 0)
for (const [name, members] of projects)
  writeFileSync(
    join(check, name),
    JSON.stringify({
      extends: posix(relative(check, join(root, 'tsconfig.base.json'))),
      compilerOptions: {
        noEmit: true,
        // A reader's application emits no declarations, so naming a type its
        // export does not reach (TS2883) is no fault of a snippet.
        declaration: false,
        declarationMap: false,
        jsx: 'preserve',
        lib: ['ES2022', 'DOM', 'DOM.Iterable'],
        paths: Object.fromEntries(
          packages
            .flatMap(pkg => pkg.specifiers)
            .map(([specifier, file]) => [specifier, [posix(relative(check, file))]]),
        ),
      },
      files: members.map(({ file }) => file),
      references: packages
        .filter(pkg => existsSync(join(pkg.dir, 'tsconfig.json')))
        .map(pkg => ({ path: posix(relative(check, pkg.dir)) })),
    }),
  )

const started = Date.now()
// Named no project, `tsc -b` builds the whole repository.
const nothing = { status: 0, stdout: '', stderr: '' }
const built = () =>
  spawnSync(
    process.execPath,
    [
      join(root, 'node_modules', 'typescript', 'bin', 'tsc'),
      '-b',
      ...projects.map(([name]) => join(check, name)),
      '--pretty',
      'false',
    ],
    { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 },
  )
const tsc = projects.length === 0 ? nothing : built()
const seconds = ((Date.now() - started) / 1000).toFixed(1)
rmSync(check, { recursive: true, force: true })

// Each diagnostic, read back to the Markdown line it is about.
const byFile = new Map(modules.map(module => [module.file, module]))
const diagnostics = []
for (const line of `${tsc.stdout}${tsc.stderr}`.split(/\r?\n/)) {
  const at = /^(.+?)\((\d+),(\d+)\): error (TS(\d+): .*)$/.exec(line)
  if (at === null) {
    if (/^\s/.test(line) && diagnostics.length > 0) diagnostics.at(-1).lines.push(line.trim())
    else if (line.trim() !== '') diagnostics.push({ lines: [line] })
    continue
  }
  const module = byFile.get(posix(relative(check, resolve(root, at[1]))))
  diagnostics.push({
    document: module?.document,
    syntax: Number(at[5]) < 2000,
    lines: [
      module === undefined
        ? `${posix(relative(root, resolve(root, at[1])))}:${at[2]}: ${at[4]}`
        : `${module.document}:${module.origins[Number(at[2]) - 1]}: ${at[4]}`,
    ],
  })
}
// A program that fails to parse reports nothing else, so a pending program
// whose every error is below TS2000 may hide type errors and fails; with a type
// error beside them, they are the checker's grammar errors (a `yield` outside a
// generator, in a block that is a generator's body), which pending excuses.
const ofPending = diagnostics.filter(({ document }) => isPending(document))
const unparsed = ofPending.length > 0 && ofPending.every(({ syntax }) => syntax)
// A fixture taken again by `use` reports its error once per module; say it once.
const failures = [
  ...new Map(
    diagnostics
      .filter(({ document }) => document === undefined || !isPending(document) || unparsed)
      .map(diagnostic => [diagnostic.lines.join('\n'), diagnostic]),
  ).values(),
]
const failing = new Set(diagnostics.map(({ document }) => document))
const settled =
  unparsed || only.length > 0
    ? []
    : [...pending].filter(document => !failing.has(document) || !documents.includes(document))

if (failures.length > 0 || settled.length > 0 || (tsc.status !== 0 && diagnostics.length === 0)) {
  console.error(failures.map(({ lines }) => lines.join('\n  ')).join('\n'))
  for (const document of settled)
    console.error(`${document} is pending in scripts/docs-check.mjs, but compiles: remove it`)
  console.error(
    `\ndocs-check: ${failures.length} errors (${seconds}s). Fix the snippet, or mark a mental ` +
      'model ```ts sketch; see scripts/docs-check.mjs.',
  )
  process.exit(1)
}
console.log(
  `docs-check: ${blockCount} blocks in ${documents.length} documents (${pending.size} pending) compile (${seconds}s)`,
)
