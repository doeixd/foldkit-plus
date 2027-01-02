/**
 * What a release said does not change after it: the section of a version in
 * `CHANGELOG.md` reads as it does at that version's tag. An entry for a later
 * change belongs under "## Unreleased"; written into a released section it is
 * in no release's notes.
 *
 * A version whose tag is not made yet is not compared, so a release can be
 * written before it is tagged. A clone that fetched no tags checks nothing, and
 * says so.
 *
 *   node scripts/changelog-check.mjs
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(import.meta.dirname, '..')

/** Sections corrected after their release: why, and the digest of the section as corrected. */
export const CORRECTED = {
  '0.39.0': { digest: 'e10eedd5f95f', why: 'it claimed more than the release refused (#523)' },
  '0.12.0': { digest: 'db1ee78a84f4', why: 'the example it names was moved' },
  '0.7.0': {
    digest: 'c584588eda58',
    why: 'foldkit-admin, which it announces, was renamed foldkit-crud',
  },
  '0.4.1': {
    digest: '9d1d659de1d8',
    why: 'its notes were written under 0.4.0 and split out after the tag',
  },
  '0.4.0': { digest: '0426d9732531', why: 'the notes of 0.4.1 were split out of it' },
}

/** Each `## ` section of a changelog, by its heading. */
const sectionsOf = text => {
  const sections = new Map()
  for (const part of text.replaceAll('\r\n', '\n').split(/^## /m).slice(1)) {
    const [heading, ...lines] = part.split('\n')
    const name = heading.trim()
    sections.set(name, `${sections.get(name) ?? ''}${lines.join('\n')}`.trim())
  }
  return sections
}

export const digestOf = section => createHash('sha256').update(section).digest('hex').slice(0, 12)

/** What is wrong with a changelog, given the changelog each tagged version was released with. */
export const problemsOf = (text, released, corrected = CORRECTED) => {
  const now = sectionsOf(text)
  return [...released].flatMap(([version, then]) => {
    const [section, tagged] = [now.get(version), sectionsOf(then).get(version)]
    const listed = corrected[version]
    if (section === tagged) {
      return listed === undefined
        ? []
        : [`${version} reads as released: remove it from CORRECTED (scripts/changelog-check.mjs)`]
    }
    if (section === undefined) return [`the section of ${version}, which is released, is gone`]
    const digest = digestOf(section)
    if (listed?.digest === digest) return []
    const before = new Set((tagged ?? '').split('\n'))
    const added = section.split('\n').filter(line => !before.has(line))
    return [
      [
        `the section of ${version} does not read as it was released (tag v${version}).`,
        ...added.slice(0, 5).map(line => `  new here: ${line.slice(0, 120)}`),
        '  An entry for a change made since belongs under "## Unreleased", below its heading there (### Added, ### Fixed, ...).',
        `  To correct what a released note says, list the section in CORRECTED (scripts/changelog-check.mjs) with the reason and this digest: ${digest}`,
      ].join('\n'),
    ]
  })
}

/** The changelog at the tag of each version, by version, in two calls of Git however many tags there are. */
export const releasedIn = (cwd = root) => {
  // A hook's GIT_DIR would read the committing repository whatever `cwd` says.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
  )
  const git = (args, input) => {
    const { status, stdout, stderr } = spawnSync('git', args, {
      cwd,
      env,
      input,
      maxBuffer: 2 ** 30,
    })
    if (status !== 0) throw new Error(`git ${args.join(' ')}: ${String(stderr).trim()}`)
    return stdout
  }
  const versions = String(git(['tag', '--list', 'v*']))
    .split('\n')
    .filter(tag => /^v\d+\.\d+\.\d+$/.test(tag))
    .map(tag => tag.slice(1))
  const released = new Map()
  if (versions.length === 0) return released
  const out = git(
    ['cat-file', '--batch'],
    versions.map(version => `v${version}:CHANGELOG.md\n`).join(''),
  )
  let at = 0
  for (const version of versions) {
    const end = out.indexOf('\n', at)
    const size = / blob (\d+)$/.exec(String(out.subarray(at, end)))?.[1]
    at = end + 1
    // A tag from before the changelog was written answers with one line, "missing".
    if (size === undefined) continue
    released.set(version, String(out.subarray(at, at + Number(size))))
    at += Number(size) + 1
  }
  return released
}

/** What the script says of a changelog, and the status it ends with. */
export const verdictOf = (text, released) => {
  if (released.size === 0) {
    return { status: 0, said: ['nothing checked, for this clone holds no version tag'] }
  }
  const problems = problemsOf(text, released)
  return problems.length > 0
    ? { status: 1, said: problems }
    : { status: 0, said: [`${released.size} released versions, each as its tag has it`] }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { status, said } = verdictOf(readFileSync(join(root, 'CHANGELOG.md'), 'utf8'), releasedIn())
  for (const line of said) (status === 0 ? console.log : console.error)(`changelog: ${line}`)
  process.exit(status)
}
