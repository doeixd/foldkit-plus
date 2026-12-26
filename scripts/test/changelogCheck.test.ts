// @vitest-environment node
/**
 * The changelog's released sections read as they do at their tags, and an
 * entry for a later change is sent to Unreleased.
 */
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, test } from 'vitest'
import { digestOf, problemsOf, releasedIn, verdictOf } from '../changelog-check.mjs'
import { checks } from '../rules.mjs'

const changelog = (sections: Readonly<Record<string, string>>) =>
  `# Changelog\n\n${Object.entries(sections)
    .map(([name, body]) => `## ${name}\n\n${body}\n\n`)
    .join('')}`
const one = '### Fixed\n\n- the first fix'
const two = `${one}\n- a later fix`
const released = new Map([
  ['0.2.0', changelog({ '0.2.0': one, '0.1.0': 'first' })],
  ['0.1.0', changelog({ '0.1.0': 'first' })],
])
const asReleased = { Unreleased: '- next', '0.2.0': one, '0.1.0': 'first' }

describe('problemsOf', () => {
  test.each([
    ['every section as its tag has it', asReleased],
    ['a section written for a version with no tag yet', { '0.3.0': '- next', ...asReleased }],
  ])('passes %s', (_, sections) => {
    expect(problemsOf(changelog(sections), released, {})).toEqual([])
  })

  test('passes a released section that differs in its line endings alone', () => {
    expect(problemsOf(changelog(asReleased).replaceAll('\n', '\r\n'), released, {})).toEqual([])
  })

  test('refuses an entry written into a released section, and says where it belongs', () => {
    const [problem, ...more] = problemsOf(changelog({ ...asReleased, '0.2.0': two }), released, {})
    expect(more).toEqual([])
    expect(problem).toContain('the section of 0.2.0 does not read as it was released')
    expect(problem).toContain('new here: - a later fix')
    expect(problem).not.toContain('the first fix')
    expect(problem).toContain('belongs under "## Unreleased"')
    expect(problem).toContain(digestOf(two))
  })

  test.each([
    ['a line taken out of one', { ...asReleased, '0.2.0': '### Fixed' }, 'does not read as'],
    [
      'a section gone',
      { Unreleased: '- next', '0.1.0': 'first' },
      '0.2.0, which is released, is gone',
    ],
  ])('refuses %s', (_, sections, says) => {
    expect(problemsOf(changelog(sections), released, {})).toEqual([expect.stringContaining(says)])
  })

  test('refuses a second section under a released name', () => {
    const text = `${changelog(asReleased)}## 0.2.0\n\n- a later fix\n`
    expect(problemsOf(text, released, {})).toHaveLength(1)
  })

  test('refuses a section written under a version whose tag has none', () => {
    const text = changelog({ ...asReleased, '0.1.1': '- late' })
    const tags = new Map([...released, ['0.1.1', changelog({ '0.1.0': 'first' })]])
    expect(problemsOf(text, tags, {})).toHaveLength(1)
    expect(problemsOf(changelog(asReleased), tags, {})).toEqual([])
  })

  test('a listed correction passes as it was listed and no further', () => {
    const corrected = { '0.2.0': { digest: digestOf(two), why: 'the first fix was two' } }
    const holding = (body: string) =>
      problemsOf(changelog({ ...asReleased, '0.2.0': body }), released, corrected)
    expect(holding(two)).toEqual([])
    expect(holding(`${two}\n- another`)).toHaveLength(1)
    expect(holding(one)).toEqual([expect.stringContaining('remove it from CORRECTED')])
  })
})

test('ends with 1 for a refusal, and with 0 where all is well or no tag is there to read', () => {
  const late = changelog({ ...asReleased, '0.2.0': two })
  expect(verdictOf(changelog(asReleased), released)).toMatchObject({ status: 0 })
  expect(verdictOf(late, released)).toMatchObject({ status: 1 })
  expect(verdictOf(late, new Map())).toEqual({
    status: 0,
    said: [expect.stringContaining('nothing checked')],
  })
})

describe('in a repository', () => {
  /** A repository holding the script and a changelog, with what `then` does to it. */
  const inRepository = <A>(body: (at: string, git: (...args: Array<string>) => void) => A): A => {
    const at = mkdtempSync(join(tmpdir(), 'changelog-'))
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
    )
    const git = (...args: Array<string>) => {
      const who = ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false']
      const run = spawnSync('git', [...who, ...args], { cwd: at, env, encoding: 'utf8' })
      expect(run.stderr + run.status).toMatch(/0$/)
    }
    try {
      mkdirSync(join(at, 'scripts'))
      copyFileSync(
        resolve(import.meta.dirname, '../changelog-check.mjs'),
        join(at, 'scripts/changelog-check.mjs'),
      )
      git('init', '-q', '-b', 'main')
      git('commit', '-q', '--allow-empty', '-m', 'before the changelog')
      return body(at, git)
    } finally {
      rmSync(at, { recursive: true, force: true })
    }
  }
  const run = (at: string) => {
    const { status, stdout, stderr } = spawnSync('node', ['scripts/changelog-check.mjs'], {
      cwd: at,
      encoding: 'utf8',
    })
    return { status, said: stdout + stderr }
  }

  test('reads the changelog at each version tag, and no other tag', () => {
    inRepository((at, git) => {
      git('tag', 'v0.0.1')
      for (const [version, text] of [...released].reverse()) {
        writeFileSync(join(at, 'CHANGELOG.md'), text)
        git('add', 'CHANGELOG.md')
        git('commit', '-q', '-m', version)
        git('tag', '-a', `v${version}`, '-m', version)
      }
      git('tag', 'v0.2.0-draft')
      expect([...releasedIn(at)].sort()).toEqual([...released].sort())
    })
  })

  test('fails an entry in a released section, and checks nothing where no tag is', () => {
    inRepository((at, git) => {
      writeFileSync(join(at, 'CHANGELOG.md'), changelog({ '9.0.0': one }))
      git('add', 'CHANGELOG.md')
      git('commit', '-q', '-m', 'release')
      expect(run(at)).toEqual({ status: 0, said: expect.stringContaining('nothing checked') })
      git('tag', 'v9.0.0')
      expect(run(at)).toMatchObject({ status: 0, said: expect.stringContaining('1 released') })
      writeFileSync(join(at, 'CHANGELOG.md'), changelog({ '9.0.0': two }))
      expect(run(at)).toMatchObject({ status: 1, said: expect.stringContaining('- a later fix') })
    })
  })
})

test('the gate asks it when a commit holds the changelog, and not otherwise', () => {
  const plan = (touched: string) =>
    checks.changelog.plan({ touched: [touched], present: [touched], projects: [], base: '.' })
  expect(plan('CHANGELOG.md')).toEqual(['node', 'scripts/changelog-check.mjs'])
  expect(plan('README.md')).toBeUndefined()
})
