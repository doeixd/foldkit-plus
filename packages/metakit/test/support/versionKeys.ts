/**
 * What holds a version that keys stored answers (a kept proof, a target's
 * identity, a content hash, a wire format) to the code whose answers it keys.
 * The version is set by hand; `test/version-keys.test.ts` hashes the code the
 * version stands for and fails when the code changed and the version did not.
 * The table of versions is `test/version-keys.table.ts`.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { buildGraph, reachableFrom } from './importGraph.js'

/** One recorded state of a version: the version, and the hash of its code when it was recorded. */
export interface VersionRecord {
  readonly version: string
  readonly hash: string
  /** Set where the code changed and the version did not: why no answer changed. Reviewed like a bump. */
  readonly unchanged?: string
}

export interface VersionKey {
  readonly id: string
  /** What the version keys: the stored answers a change of it retires. */
  readonly keys: string
  /** Modules whose code is hashed as they are, each by its path under `src`. */
  readonly files?: ReadonlyArray<string>
  /** Folders (each ending in `/`) whose every module is hashed, so one added later is held too. */
  readonly dirs?: ReadonlyArray<string>
  /** Modules whose code is hashed with every module they import at run time. */
  readonly roots?: ReadonlyArray<string>
  /** Versions whose closure this one rests on: their modules are left out, since their version stands for them. */
  readonly through?: ReadonlyArray<string>
  /** Where the version is written in `src`, as `scanSites` names it; its value is read from there. */
  readonly sites: ReadonlyArray<string>
  /** Oldest first. The last is the state the code and the version are held to. */
  readonly history: ReadonlyArray<VersionRecord>
}

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url))
const srcPrefix = 'packages/metakit/src/'

/**
 * MetaKit's `src` as the git index holds it: each file's content by its path
 * under `src`. A hook's commit index holds the commit's own files and every
 * other file at HEAD, and in CI the index is HEAD, so a hash over it is of the
 * tree being committed, whatever another session has changed and not staged.
 * One `ls-files` and one `cat-file --batch`, not a spawn per file.
 */
export const indexSources = (
  cwd: string,
  prefix: string,
  env: NodeJS.ProcessEnv = process.env,
): ReadonlyMap<string, string> => {
  const listed = spawnSync('git', ['ls-files', '-s', '-z', '--', prefix], {
    cwd,
    env,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
  })
  if (listed.status !== 0) throw new Error(`git ls-files failed: ${listed.stderr}`)
  const entries = listed.stdout
    .split(String.fromCharCode(0))
    .filter(Boolean)
    .flatMap(line => {
      const [meta = '', path = ''] = line.split(String.fromCharCode(9))
      const [mode, blob, stage] = meta.split(' ')
      return mode === '100644' && stage === '0' && path.endsWith('.ts')
        ? [{ blob: blob!, file: path.slice(prefix.length) }]
        : []
    })
  const batch = spawnSync('git', ['cat-file', '--batch'], {
    cwd,
    env,
    input: entries.map(entry => entry.blob).join(String.fromCharCode(10)) + String.fromCharCode(10),
    maxBuffer: 1 << 28,
  })
  if (batch.status !== 0) throw new Error(`git cat-file failed: ${String(batch.stderr)}`)
  const out = batch.stdout
  const texts = new Map<string, string>()
  let at = 0
  for (const entry of entries) {
    const end = out.indexOf(10, at)
    const size = Number(out.subarray(at, end).toString().split(' ')[2])
    texts.set(entry.file, out.subarray(end + 1, end + 1 + size).toString('utf8'))
    at = end + 1 + size + 1
  }
  return texts
}

let tree: ReadonlyMap<string, string> | undefined
const indexTree = () => (tree ??= indexSources(repoRoot, srcPrefix))

/** The text of `file` (its path under `src`) in the index. */
export const readSource = (file: string): string => {
  const text = indexTree().get(file)
  if (text === undefined) throw new Error(`${file} is not in the git index under src`)
  return text
}

/** A comment to its end, or a quoted or template text to its closing quote. */
const commentsAndQuoted =
  /\/\/[^\n]*|\/\*[^]*?(?:\*\/|$)|'(?:[^'\\]|\\[^])*'?|"(?:[^"\\]|\\[^])*"?|`(?:[^`\\]|\\[^])*`?/g

/**
 * `text` without its comments, with each run of whitespace as one space.
 * Quoted and template text is kept as it is, so a `//` inside one is not a
 * comment; a regular expression is read as code, which only means a change
 * inside one past a quote may be missed, never that code is dropped.
 */
export const codeOf = (text: string): string => {
  const code = text.replace(commentsAndQuoted, part => {
    if (part.startsWith('//')) return ''
    return part.startsWith('/*') ? ' ' : part
  })
  return code.replace(/\s+/g, ' ').trim()
}

let graph: Map<string, string[]> | undefined
const importGraph = () => (graph ??= buildGraph(indexTree()))

/** The modules a version's code is: its files, every module of its folders, and the import closure of its roots minus what the versions it rests on stand for. */
export const modulesOf = (
  key: VersionKey,
  all: ReadonlyArray<VersionKey>,
  imports: ReadonlyMap<string, ReadonlyArray<string>> = importGraph(),
): ReadonlyArray<string> => {
  const own = new Set(key.files ?? [])
  for (const root of key.roots ?? []) for (const file of reachableFrom(imports, root)) own.add(file)
  for (const file of imports.keys()) if (key.dirs?.some(dir => file.startsWith(dir))) own.add(file)
  for (const id of key.through ?? []) {
    const lower = all.find(other => other.id === id)
    if (lower === undefined)
      throw new Error(`version key ${key.id} rests on ${id}, which is not in the table`)
    for (const file of modulesOf(lower, all, imports)) own.delete(file)
  }
  return [...own].sort()
}

/**
 * The modules a file of `key` loads that it does not account for: not in the key, not under a
 * version it rests on, and not in `outside`, which says of a module why the key need not move
 * with it. A key made of `roots` alone has none, since its code is what they import. One taken
 * into the key brings its own imports to be asked about.
 */
export const unheldImports = (
  key: VersionKey,
  all: ReadonlyArray<VersionKey>,
  outside: Readonly<Record<string, unknown>> = {},
  imports: ReadonlyMap<string, ReadonlyArray<string>> = importGraph(),
): ReadonlyArray<string> => {
  const held = new Set(modulesOf(key, all, imports))
  const below = new Set(
    all
      .filter(({ id }) => key.through?.includes(id))
      .flatMap(lower => modulesOf(lower, all, imports)),
  )
  const loaded = new Set([...held].flatMap(file => imports.get(file) ?? []))
  return [...loaded]
    .filter(file => !held.has(file) && !below.has(file) && !Object.hasOwn(outside, file))
    .sort()
}

/** The hash of `key`'s code, each module's text read by `read` (by its path under `src`). */
export const codeHash = (
  key: VersionKey,
  all: ReadonlyArray<VersionKey>,
  read: (file: string) => string = readSource,
  imports?: ReadonlyMap<string, ReadonlyArray<string>>,
): string => {
  const hash = createHash('sha256')
  for (const file of modulesOf(key, all, imports)) {
    hash.update(file)
    hash.update('\0')
    hash.update(codeOf(read(file)))
    hash.update('\0')
  }
  return hash.digest('hex')
}

/** The first record of `key` that repeats the version before it and says nothing about why. */
const repeatedWithoutReason = (key: VersionKey): VersionRecord | undefined =>
  key.history.find(
    (record, at) => at > 0 && record.version === key.history[at - 1]!.version && !record.unchanged,
  )

/** Why a record of `key` is wrong (none, a repeated version, or a version the code does not have), apart from its code. */
const recordProblem = (key: VersionKey, read?: (file: string) => string): string | undefined => {
  const last = key.history.at(-1)
  if (last === undefined) return `${key.id} has no record`
  const bare = repeatedWithoutReason(key)
  if (bare !== undefined) {
    return `${key.id} records ${bare.version} twice without saying in "unchanged" why no stored answer changed`
  }
  const now = valueOf(key, read)
  if (now !== last.version) {
    return `${key.id} is ${now} in the code and ${last.version} in the table: add a record for ${now} with the hash of its code`
  }
  return undefined
}

/**
 * Why `key` is not held to its code, or `undefined` when it is: the version
 * is not the last recorded, the code is not, or a record repeats a version
 * without saying why no answer changed.
 */
export const staleness = (
  key: VersionKey,
  all: ReadonlyArray<VersionKey>,
  read?: (file: string) => string,
): string | undefined => {
  const problem = recordProblem(key, read)
  if (problem !== undefined) return problem
  const last = key.history.at(-1)!
  const hash = codeHash(key, all, read)
  if (hash !== last.hash) {
    return `The code ${key.id} stands for changed since ${last.version} (it keys ${key.keys}). If the change can change an answer stored under it, bump the version in the code, so those answers are not served, and add a record for the new version. If no answer changes, add a record with the same version, the new hash ${hash} and an "unchanged" reason a reviewer can check.`
  }
  return undefined
}

const gitLines = (args: ReadonlyArray<string>): ReadonlyArray<string> => {
  const done = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' })
  return done.status === 0 ? done.stdout.split(String.fromCharCode(10)).filter(Boolean) : []
}

/** The repository paths under MetaKit's `src` the index holds differently from HEAD: what a commit changes. */
const differingFromHead = (): ReadonlySet<string> =>
  new Set(gitLines(['diff', '--cached', '--name-only', 'HEAD', '--', srcPrefix]))

/**
 * The modules of `key`'s code the index holds differently from HEAD (staged),
 * as repository paths, when what is wrong with `key` is in its code or the
 * version it writes there; none when the table's own record is wrong, or no
 * module differs, which is a change at HEAD. The gate reads these paths to
 * attribute a failure to the commit that stages them.
 */
export const uncommittedCode = (
  key: VersionKey,
  all: ReadonlyArray<VersionKey>,
  differing: ReadonlySet<string> = differingFromHead(),
): ReadonlyArray<string> => {
  if (staleness(key, all) === undefined) return []
  if (key.history.length === 0 || repeatedWithoutReason(key) !== undefined) return []
  return modulesOf(key, all)
    .map(file => srcPrefix + file)
    .filter(path => differing.has(path))
}

const tagLiteral = /(['"`])([a-z][a-z0-9/.-]*@\d+)\1/g
const readerVersion = /\+([a-z0-9-]+)@\d+/g
const versionLiteral = /\bversion: (?:\d+|'\d+')/g
const versionConstant = /\b(?:const|let) ([A-Z][A-Z_]*(?:VERSION|FORMAT)[A-Z_]*)\b/g
const domainMade = /\bmakeDomain\('([a-z-]+)'/g

/** Every place in `src` a version is written, named `file#what` (comments left out). */
export const scanSites = (
  files: ReadonlyArray<string>,
  read: (file: string) => string = readSource,
): ReadonlySet<string> => {
  const found = new Set<string>()
  for (const file of files) {
    const code = codeOf(read(file))
    for (const [, , tag] of code.matchAll(tagLiteral))
      found.add(`${file}#${tag!.replace(/\d+$/, '')}`)
    for (const [, name] of code.matchAll(readerVersion)) found.add(`${file}#+${name}@`)
    for (const [, name] of code.matchAll(versionConstant)) found.add(`${file}#${name}`)
    for (const [, kind] of code.matchAll(domainMade)) found.add(`${file}#domain:${kind}`)
    if (versionLiteral.test(code)) found.add(`${file}#version-literal`)
    versionLiteral.lastIndex = 0
  }
  return found
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** What the site `file#what` writes now: a number, a tag or the reader version it ends in. */
export const siteValue = (site: string, read: (file: string) => string = readSource): string => {
  const hash = site.indexOf('#')
  const [file, what] = [site.slice(0, hash), site.slice(hash + 1)]
  const code = codeOf(read(file))
  const take = (pattern: RegExp): string => {
    const found = [...code.matchAll(pattern)].map(match => match[1]!)
    if (found.length === 0) throw new Error(`version site ${site} is not in the code`)
    return found.join(',')
  }
  if (what === 'version-literal') return take(/\bversion: (\d+|'\d+')/g)
  if (what.startsWith('domain:')) {
    return take(new RegExp(`makeDomain\\('${escaped(what.slice(7))}', (\\d+)\\)`, 'g'))
  }
  if (what.endsWith('@') && !what.startsWith('+')) {
    // A tag written twice in one file is one version.
    return take(new RegExp(`['"\`]((?:${escaped(what)})\\d+)['"\`]`, 'g')).split(',')[0]!
  }
  if (what.startsWith('+')) return take(new RegExp(`(${escaped(what)}\\d+)`, 'g'))
  if (/^[A-Z]/.test(what)) {
    return take(new RegExp(`\\b(?:const|let) ${what}(?::[^=]+)? = ('[^']*'|"[^"]*"|\\d+)`, 'g'))
  }
  return what
}

/** The versions `key` stands for, as its sites write them now. */
export const valueOf = (key: VersionKey, read?: (file: string) => string): string =>
  key.sites.map(site => siteValue(site, read)).join(' ')

/** Every module under `src`, by its path. */
export const sourceFiles = (): ReadonlyArray<string> => [...importGraph().keys()].sort()
