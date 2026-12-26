/**
 * Whose failure is it? `pnpm rules` runs a commit's checks in the commit's own
 * tree (`rules-tree.mjs`), so a failure there is the commit's. What a check
 * still reads from the working tree other sessions share (a workspace package
 * reached through `node_modules`, `outsideTree`) can hold a file another session
 * has changed and not committed. This reads a failed check's output into
 * findings, each the repository paths it names, and attributes the failure:
 *
 * - a finding is the other change's when it names a file that change holds
 *   (modified or new in the working tree, not in this commit) and no file of
 *   this commit;
 * - a failure is the other change's only when every finding is, and there is
 *   at least one. A finding that names no file, or only files nobody changed
 *   (an unmodified file the commit's change breaks), is this commit's.
 *
 * The readers, by the shape of their output:
 *
 * - a line check (typecheck, format, tags, comments, namespaces, evidence,
 *   design-docs) prints one finding per line, starting with its file
 *   (`path(3,1): error`, `path:3  …`, `path: …`, `path (1ms)`);
 * - `mutate --check` prints `pnpm mutate: <spec>: <name>: … not in <file>: …`,
 *   the file relative to the spec;
 * - a census (Vitest) prints a block per failed test, ` FAIL  |unit| <file> > …`,
 *   with the received value's lines (`+ …`) naming the offending modules, often
 *   by their path under the package's `src`. A block of a census file the other
 *   change holds is that change's whole;
 * - a census line that is one quoted name (`+   "sameLawAnswer",`), and the
 *   inventory's "of no export: a, b", name exports: the finding is every file
 *   of the package's `src` that exports the name, and a name nobody exports is
 *   this commit's.
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { isAbsolute, join, posix, relative, resolve, sep } from 'node:path'
import { root } from './changed-projects.mjs'

const pathToken = /[\w@.\\/-]*[\w-]\.(?:ts|tsx|mts|cts|mjs|cjs|js|json|yaml|md)\b/g

/** The repository path a token from output names, trying each base in order. */
const resolveToken = (token, bases, known) => {
  const path = token.replaceAll('\\', '/')
  for (const base of bases) {
    const candidate = posix.normalize(posix.join(base, path))
    if (!candidate.startsWith('..') && known(candidate)) return candidate
  }
  return undefined
}

/** The bases a census's tokens are read against: the repository, then its package's folders. */
const basesOf = file => {
  const at = /^((?:packages|examples)\/[^/]+)\//.exec(file)
  return at === null ? [''] : ['', `${at[1]}/src`, `${at[1]}`, `${at[1]}/test`, `${at[1]}/docs`]
}

/**
 * The files under `src` that export `name` (declared, or re-exported by name),
 * as the working tree holds them, new files included.
 */
export const exportersIn = (src, name) => {
  if (!/^[A-Za-z_$][\w$]*$/.test(name)) return []
  const found = spawnSync(
    'git',
    [
      'grep',
      '--untracked',
      '-l',
      '-E',
      `^export .*\\b${name.replaceAll('$', '\\$')}\\b`,
      '--',
      src,
    ],
    { cwd: root, encoding: 'utf8' },
  )
  return found.status === 0 ? found.stdout.split('\n').filter(Boolean) : []
}

// Stands in a finding for a name no file could be found for: never theirs.
const UNKNOWN = '(no file found)'

/** A finding from export names: the files exporting them, or `UNKNOWN` when a name has no exporter. */
const byExports = (names, src, exporters) => {
  const files = names.map(name => exporters(src, name))
  return files.some(each => each.length === 0) ? [UNKNOWN] : [...new Set(files.flat())]
}

// `metakit-inventory.mjs`'s refusal: "… without a class, or classes of no export: a, b".
const inventoryFindings = (output, exporters) =>
  output.split('\n').flatMap(line => {
    const at = /of no export: (.+)$/.exec(line)
    return at === null
      ? []
      : [
          byExports(
            at[1].split(/,\s*/).map(name => name.trim()),
            'packages/metakit/src',
            exporters,
          ),
        ]
  })

const censusFindings = (output, files, known, foreign, exporters) =>
  output.split(/\n(?= FAIL {2}\|\w+\| )/).flatMap(block => {
    const head = /^ FAIL {2}\|\w+\| (\S+)/.exec(block)
    if (head === null) return []
    const file = head[1].replaceAll('\\', '/')
    if (!files.includes(file)) return []
    if (foreign.has(file)) return [[file]]
    const bases = basesOf(file)
    const named = block
      .split('\n')
      .filter(line => /^\+(?!\s*Received)/.test(line.trimStart()))
      .map(line => {
        const paths = [...line.matchAll(pathToken)].flatMap(
          ([token]) => resolveToken(token, bases, known) ?? [],
        )
        if (paths.length > 0) return paths
        // A received line that is one quoted name (`+   "sameLawAnswer",`) names an export.
        const name = /^\+\s*"([A-Za-z_$][\w$]*)",?\s*$/.exec(line.trimStart())?.[1]
        const src = bases[1]
        return name === undefined
          ? []
          : src === undefined
            ? [UNKNOWN]
            : byExports([name], src, exporters)
      })
      .filter(paths => paths.length > 0)
    // A failed test naming no file cannot be attributed: it is this commit's.
    return named.length === 0 ? [[]] : named
  })

const mutateFindings = (output, known) =>
  output.split('\n').flatMap(line => {
    const at = /^pnpm mutate: (\S+?\.mutations\.ts): /.exec(line)
    if (at === null) return []
    const spec = at[1].replaceAll('\\', '/')
    const anchor = / not in (\S+?):/.exec(line)
    const edited =
      anchor === null ? undefined : resolveToken(anchor[1], [posix.dirname(spec)], known)
    return [[spec, ...(edited === undefined ? [] : [edited])]]
  })

const lineFindings = (output, known) =>
  output.split('\n').flatMap(line => {
    const first = /^\s*([\w@.\\/-]+\.(?:ts|tsx|mts|cts|mjs|cjs|js|json|yaml|md))(?=[\s:(]|$)/.exec(
      line,
    )
    const path = first === null ? undefined : resolveToken(first[1], [''], known)
    return path === undefined ? [] : [[path]]
  })

/**
 * A failed check's findings: for a census, `files` are its test files; for
 * `mutate`, its spec lines; for any other, its lines that start with a file.
 */
export const findingsOf = ({
  name,
  output: raw,
  files,
  committed,
  foreign,
  exporters = exportersIn,
}) => {
  // A Windows child writes CRLF, and `.` does not cross the CR.
  const output = raw.replaceAll('\r\n', '\n')
  const known = path => committed.has(path) || foreign.has(path) || existsSync(join(root, path))
  if (files !== undefined) return censusFindings(output, files, known, foreign, exporters)
  if (name === 'mutate') return mutateFindings(output, known)
  if (name === 'inventory') return inventoryFindings(output, exporters)
  return lineFindings(output, known)
}

const anyPath = /(?:[A-Za-z]:)?[\w@.\\/-]*[\w-]\.(?:ts|tsx|mts|cts|mjs|cjs|js|json|yaml|md)\b/g

const within = (base, full) => {
  const path = relative(base, full)
  return path !== '' && !path.startsWith('..') && !isAbsolute(path)
}

/**
 * A check run in a mirror of the commit's tree (`rules-tree.mjs`) names its
 * files relative to the mirror, and those are the commit's. A file it names
 * outside the mirror and inside the repository (`../../../packages/x/src/a.ts`,
 * or an absolute path) it read from the working tree. This returns the output
 * with each such file written as its repository path, and those paths: the
 * only files another session's change can hold.
 */
export const outsideTree = ({ output, tree, root }) => {
  const paths = new Set()
  const rewritten = output.replace(anyPath, token => {
    const full = resolve(tree, token)
    if (!within(root, full) || within(tree, full)) return token
    const path = relative(root, full).split(sep).join('/')
    paths.add(path)
    return path
  })
  return { output: rewritten, paths }
}

/**
 * Whose a failed check's output is: the other change's files, or `undefined`
 * for this commit's. With `tree` (the check ran in a mirror of the commit's
 * tree), only a file it read from outside the mirror can be the other change's.
 */
export const whose = ({ name, output, files, committed, foreign, tree, root, exporters }) => {
  const read = tree === undefined ? { output, paths: foreign } : outsideTree({ output, tree, root })
  const theirs = new Set([...foreign].filter(path => read.paths.has(path)))
  const findings = findingsOf({
    name,
    output: read.output,
    files,
    committed,
    foreign: theirs,
    exporters,
  })
  return otherChange({ findings, committed, foreign: theirs })
}

/**
 * The files of the other change a failure belongs to, when every finding is
 * that change's; `undefined` when the failure is this commit's.
 */
export const otherChange = ({ findings, committed, foreign }) => {
  if (findings.length === 0) return undefined
  const held = new Set()
  for (const paths of findings) {
    if (paths.some(path => committed.has(path))) return undefined
    const theirs = paths.filter(path => foreign.has(path))
    if (theirs.length === 0) return undefined
    for (const path of theirs) held.add(path)
  }
  return [...held].sort()
}
