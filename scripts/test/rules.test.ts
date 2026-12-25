// @vitest-environment node
/**
 * The rules gate (`pnpm rules`, W12 item 77): its table is held against the
 * plan's §4 and the gate, and each check it adds of its own (the design-document
 * lint, the commit message, the scoping and the quarantine) fails on a planted
 * violation.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterAll, describe, expect, test, vi } from 'vitest'
import { messagesIn, problemsOf as messageProblems } from '../commit-message-check.mjs'
import { CUTOFF, kindOf, notesAtCutoff, problemsOf as docProblems } from '../design-docs-check.mjs'
import { root, withAdded } from '../changed-projects.mjs'
import {
  batches,
  changeSet,
  checks,
  filesOf,
  gateOf,
  plan,
  readQuarantine,
  rulesOf,
  verdict,
} from '../rules.mjs'
import { outsideTree, whose as attributed } from '../rules-attribute.mjs'
import { agreementFor, agreementTests, loadedBy } from '../agreement.mjs'
import { mutatedText } from '../mutation-plugin.mjs'
import { CI_ONLY, REVIEW_ONLY, rules } from '../rules-table.mjs'
import { mirror, pathsIndex, stagedIndex, treeOf, withoutGit } from '../rules-tree.mjs'
import { withPnpm } from './support/fakePnpm.js'

/** Room for a test that builds a repository: tens of git processes, on a machine other sessions use. */
const BUILDS_A_REPOSITORY = { timeout: 120_000 }

const read = (path: string) => readFileSync(join(root, path), 'utf8').replaceAll('\r\n', '\n')

/** The numbered rules of the plan's §4, from the document. */
const planRules = () => {
  const section = read('docs/design/metakit-PLAN.md')
    .split('\n## 4. The rules\n')[1]!
    .split('\n## ')[0]!
  return [...section.matchAll(/^(\d+)\. /gm)].map(([, n]) => Number(n)).sort((a, b) => a - b)
}

type Entry = {
  readonly checks?: ReadonlyArray<string>
  readonly ci?: { readonly job: string; readonly tests: ReadonlyArray<string> }
  readonly review?: string
}
const table: Readonly<Record<string, Entry>> = rules

describe('the rules table', () => {
  test('lists every rule of §4, and only those', () => {
    const listed = Object.keys(table)
      .map(Number)
      .sort((a, b) => a - b)
    expect(planRules().length).toBeGreaterThan(40)
    expect(listed).toEqual(planRules())
  })

  test('every entry says what enforces it, and names only checks the gate has', () => {
    for (const [rule, entry] of Object.entries(table)) {
      expect(
        (entry.checks?.length ?? 0) > 0 || entry.ci !== undefined || entry.review !== undefined,
        `rule ${rule}`,
      ).toBe(true)
      for (const name of entry.checks ?? [])
        expect(Object.keys(checks), `rule ${rule}`).toContain(name)
    }
  })

  test('a CI entry names a job of ci.yml and test files that exist', () => {
    const ci = read('.github/workflows/ci.yml')
    for (const [rule, entry] of Object.entries(table)) {
      if (entry.ci === undefined) continue
      expect(ci, `rule ${rule}: job ${entry.ci.job}`).toMatch(
        new RegExp(`^  ${entry.ci.job}:$`, 'm'),
      )
      for (const file of entry.ci.tests)
        expect(existsSync(join(root, file)), `rule ${rule}: ${file}`).toBe(true)
    }
  })

  test('"review only" does not grow, and its recorded count falls with it', () => {
    const reviewOnly = Object.values(table).filter(
      entry => entry.checks === undefined && entry.ci === undefined,
    )
    expect(
      reviewOnly.length,
      'lower REVIEW_ONLY in rules-table.mjs when a rule gains a check',
    ).toBe(REVIEW_ONLY)
  })

  test('every census the gate runs exists, unless it is marked as being written', () => {
    for (const [name, check] of Object.entries(checks)) {
      if (!('kind' in check) || check.optional === true) continue
      for (const file of filesOf(check))
        expect(existsSync(join(root, file)), `${name}: ${file}`).toBe(true)
    }
  })

  test('a test file named like a census is a gate check or a recorded CI-only entry', () => {
    const named =
      /census|boundary|ratchet|closures|seams|version-keys|kernel|^check-|file-size|import-graph|absence-table|semantics-claims/
    const found = [
      ...readdirSync(join(root, 'packages')).map(pkg => `packages/${pkg}/test`),
      'scripts/test',
    ]
      .filter(dir => existsSync(join(root, dir)))
      .flatMap(dir =>
        readdirSync(join(root, dir))
          .filter(
            name =>
              name.endsWith('.test.ts') && !name.endsWith('.browser.test.ts') && named.test(name),
          )
          .map(name => `${dir}/${name}`),
      )
    const gated = new Set(
      Object.values(checks).flatMap(check => ('kind' in check ? filesOf(check) : [])),
    )
    expect(found.length).toBeGreaterThan(20)
    const unaccounted = found.filter(file => !gated.has(file) && !(file in CI_ONLY))
    expect(
      unaccounted,
      'add a census check to rules.mjs, or a CI_ONLY entry with its reason',
    ).toEqual([])
    for (const file of Object.keys(CI_ONLY)) {
      expect(existsSync(join(root, file)), `CI_ONLY ${file} exists`).toBe(true)
      expect(gated.has(file), `${file} is gated, so it is not CI-only`).toBe(false)
      expect(CI_ONLY[file as keyof typeof CI_ONLY].length, `${file} says why`).toBeGreaterThan(10)
    }
  })

  test('a MetaKit test that lists a folder is a gate check or a recorded CI-only entry, whatever its name', () => {
    const dir = 'packages/metakit/test'
    const lists = /\b(?:readdir|readdirSync|globSync)\(|'ls-files'/
    const named = (folder: string) =>
      readdirSync(join(root, folder)).filter(name => name.endsWith('.ts'))
    // A helper that lists the source for a test: the test walks it too.
    const helpers = named(`${dir}/support`)
      .filter(name => lists.test(read(`${dir}/support/${name}`)))
      .map(name => `./support/${name.replace(/\.ts$/, '.js')}'`)
    const found = named(dir)
      .filter(name => name.endsWith('.test.ts'))
      .map(name => `${dir}/${name}`)
      .filter(file => {
        const text = read(file)
        return lists.test(text) || helpers.some(helper => text.includes(helper))
      })
    const gated = new Set(
      Object.values(checks).flatMap(check => ('kind' in check ? filesOf(check) : [])),
    )
    expect(helpers).toContain("./support/importGraph.js'")
    expect(found.length).toBeGreaterThan(20)
    expect(
      found.filter(file => !gated.has(file) && !(file in CI_ONLY)),
      'nothing that changes in src loads such a test: add a census check to rules.mjs, or a CI_ONLY entry with its reason and time',
    ).toEqual([])
  })

  test('every check the table names enforces a rule the gate can print', () => {
    expect(rulesOf('census:import-graph')).toEqual([26, 27, 28])
    expect(rulesOf('commit-message')).toEqual([42])
  })

  test('the quarantine names checks of the gate, each with an issue and a reason', () => {
    for (const entry of readQuarantine()) {
      expect(Object.keys(checks)).toContain(entry.check)
      expect(Number.isInteger(entry.issue)).toBe(true)
      expect(entry.why.length).toBeGreaterThan(10)
    }
  })
})

describe('scoping', () => {
  const file = (path: string) => ({ path, exists: true })
  // A tree of the changed files alone: these ask which checks a change names, and a plan reads every spec its tree holds.
  const small = mkdtempSync(join(tmpdir(), 'rules-small-'))
  afterAll(() => rmSync(small, { recursive: true, force: true }))
  const held = (path: string) => {
    mkdirSync(join(small, path, '..'), { recursive: true })
    writeFileSync(join(small, path), '')
    return file(path)
  }
  const ran = (paths: ReadonlyArray<string>) =>
    plan({ files: paths.map(held), base: small }).steps.map(step => step.name)

  test('a MetaKit source file runs its project typecheck, format, and the censuses that read source', () => {
    const steps = ran(['packages/metakit/src/absence.ts'])
    expect(steps).toEqual(
      expect.arrayContaining([
        'typecheck',
        'format',
        'comments',
        'inventory',
        'census:import-graph',
        'census:file-size',
      ]),
    )
    expect(steps).not.toContain('design-docs')
  })

  test('a design document runs the design lint and no census', () => {
    expect(ran(['docs/design/metakit/decisions/293.md'])).toEqual(['design-docs'])
  })

  test('a plan edit runs the rules table', () => {
    expect(ran(['docs/design/metakit-PLAN.md'])).toContain('rules-table')
  })

  test('a test file that is new or gone runs the rules table, which reads their names, and an edited one does not', () => {
    const { path } = held('packages/metakit/test/file-size.test.ts')
    const runs = (file: { exists: boolean; added?: boolean }) =>
      plan({ files: [{ path, ...file }], base: small }).steps.some(
        step => step.name === 'rules-table',
      )
    expect(runs({ exists: true, added: true })).toBe(true)
    expect(runs({ exists: false })).toBe(true)
    expect(runs({ exists: true, added: false })).toBe(false)
  })

  test('a file is new when HEAD does not hold it', () => {
    const files = [
      { path: 'package.json', exists: true },
      { path: 'packages/metakit/test/zz-some-boundary.test.ts', exists: true },
      { path: 'packages/metakit/test/zz-gone.test.ts', exists: false },
    ]
    expect(withAdded(files).map(file => file.added)).toEqual([false, true, false])
  })

  test('a deleted source file runs the censuses and the typecheck, and lints no text', () => {
    const steps = plan({
      files: [{ path: 'packages/metakit/src/gone.ts', exists: false }],
      base: small,
    }).steps.map(step => step.name)
    expect(steps).toEqual(
      expect.arrayContaining(['typecheck', 'census:import-graph', 'census:file-size']),
    )
    expect(steps).not.toContain('format')
  })

  test('a document inside a project runs what reads it, not the typecheck', () => {
    const steps = ran(['packages/metakit/docs/semantics.md'])
    expect(steps).toEqual(expect.arrayContaining(['inventory', 'census:semantics-claims']))
    expect(steps).not.toContain('typecheck')
  })

  test('a message is checked only when given', () => {
    expect(ran([])).not.toContain('commit-message')
    expect(plan({ files: [], message: 'fix: x' }).steps.map(step => step.name)).toContain(
      'commit-message',
    )
  })

  test('--all runs every census and skips the typecheck with its reason', () => {
    const { steps, skipped } = plan({ files: [], all: true })
    expect(steps.map(step => step.name)).toContain('census:exports')
    expect(skipped.map(skip => skip.name)).toContain('typecheck')
  })
})

describe('whose failure it is: this commit, or another session’s uncommitted change', () => {
  const theirs = 'packages/metakit/test/zz-their-census.test.ts'
  const census = 'packages/metakit/test/file-size.test.ts'
  const ours = 'packages/metakit/src/zz-ours.ts'
  // A real, unmodified file: a failure there is the commit's.
  const clean = 'packages/metakit/src/absence.ts'
  const block = (file: string, received: string) =>
    ` FAIL  |unit| ${file} > a census\nAssertionError: expected [ …(1) ] to deeply equal []\n\n- Expected\n+ Received\n\n- []\n+ [\n${received}\n+ ]\n`
  const whose = (
    name: string,
    output: string,
    foreign: ReadonlyArray<string>,
    files?: ReadonlyArray<string>,
    exported: Readonly<Record<string, ReadonlyArray<string>>> = {},
  ) =>
    attributed({
      name,
      output,
      files,
      committed: new Set([ours]),
      foreign: new Set(foreign),
      exporters: (_: string, name: string) => exported[name] ?? [],
    })

  test.each([
    ['an export only their file declares is theirs', { sameLawAnswer: [theirs] }, [theirs]],
    ['an export an unmodified file declares is ours', { sameLawAnswer: [clean] }, undefined],
    ['an export nobody declares is ours', {}, undefined],
  ])('%s', (_, exported, expected) => {
    const output = block(census, '+   "sameLawAnswer",')
    expect(whose('census:base-boundary', output, [theirs], [census], exported)).toEqual(expected)
    const inventory =
      'Error: Kernel exports of @doeixd/metakit/build without a class, or classes of no export: sameLawAnswer\r\n    at x\r\n'
    expect(whose('inventory', inventory, [theirs], undefined, exported)).toEqual(expected)
  })

  test.each([
    [
      'a type error in their file is theirs',
      'typecheck',
      `${theirs}(636,9): error TS2304: Cannot find name 'x'.\n  more`,
      [theirs],
      [theirs],
    ],
    [
      'a type error in a committed file is ours',
      'typecheck',
      `${ours}(1,1): error TS1: x`,
      [],
      undefined,
    ],
    [
      'a type error in an unmodified file is ours',
      'typecheck',
      `${clean}(1,1): error TS1: x`,
      [theirs],
      undefined,
    ],
    [
      'their file and an unmodified one: ours',
      'tags',
      `${theirs}:5  ternary on a tag\n${clean}:7  ternary on a tag`,
      [theirs],
      undefined,
    ],
    [
      'output naming no file is ours',
      'inventory',
      'inventory.generated.md is stale',
      [theirs],
      undefined,
    ],
    [
      'a spec whose anchor moved in their file is theirs',
      'mutate',
      'pnpm mutate: packages/metakit/test/a.mutations.ts: m: the anchor is not in ../src/zz-their.ts: "x"',
      ['packages/metakit/src/zz-their.ts'],
      ['packages/metakit/src/zz-their.ts'],
    ],
  ])('%s', (_, name, output, foreign, expected) => {
    expect(whose(name, output, foreign)).toEqual(expected)
  })

  test('their export beside one nobody exports is ours', () => {
    const inventory =
      'Error: Kernel exports of x without a class, or classes of no export: sameLawAnswer, ghost'
    expect(
      whose('inventory', inventory, [theirs], undefined, { sameLawAnswer: [theirs] }),
    ).toBeUndefined()
  })

  test('a census naming their module by its path under src is theirs', () => {
    const output = block(census, '+   "zz-their.ts: 20102 characters",')
    expect(
      whose('census:file-size', output, ['packages/metakit/src/zz-their.ts'], [census]),
    ).toEqual(['packages/metakit/src/zz-their.ts'])
  })

  test('a census naming a committed module is ours, even beside theirs', () => {
    const output = block(census, '+   "zz-their.ts → zz-ours.ts: X",')
    expect(
      whose('census:file-size', output, ['packages/metakit/src/zz-their.ts'], [census]),
    ).toBeUndefined()
  })

  test('a census failure naming no module is ours', () => {
    const output = ` FAIL  |unit| ${census} > a census\nAssertionError: expected 0 to be greater than 0\n`
    expect(whose('census:file-size', output, [theirs], [census])).toBeUndefined()
  })

  test('a census failing once for their module and once naming nothing is ours', () => {
    const output = `${block(census, '+   "zz-their.ts: 20102 characters",')} FAIL  |unit| ${census} > another\nAssertionError: expected 0 to be greater than 0\n`
    expect(
      whose('census:file-size', output, ['packages/metakit/src/zz-their.ts'], [census]),
    ).toBeUndefined()
  })

  test('a census whose own test file is their uncommitted change is theirs', () => {
    const output = ` FAIL  |unit| ${theirs} > a census\nAssertionError: expected 0 to be greater than 0\n`
    expect(whose('census:x', output, [theirs], [theirs])).toEqual([theirs])
  })

  test('a failure attributed to another change does not fail the gate, and says whose it is', () => {
    const { failed, lines } = verdict({
      results: [{ name: 'tags', status: 1, other: [theirs] }],
      quarantine: [],
    })
    expect(failed).toBe(false)
    expect(lines.join('\n')).toContain(
      `belongs to an uncommitted change in ${theirs}, not this commit`,
    )
  })
})

describe('the verdict and the quarantine', () => {
  const held = [{ check: 'census:file-size', issue: 1, why: 'a planted quarantine entry' }]

  test('an unquarantined failure fails, naming the rules it enforces', () => {
    const { failed, lines } = verdict({
      results: [{ name: 'census:file-size', status: 1 }],
      quarantine: [],
    })
    expect(failed).toBe(true)
    expect(lines.join('\n')).toContain('plan rules 17, 34')
  })

  test('a quarantined failure is reported and does not fail', () => {
    const { failed, lines } = verdict({
      results: [{ name: 'census:file-size', status: 1 }],
      quarantine: held,
    })
    expect(failed).toBe(false)
    expect(lines.join('\n')).toContain('quarantined under #1')
  })

  test('a quarantined check that passes fails --all, so the entry is removed', () => {
    expect(
      verdict({ results: [{ name: 'census:file-size', status: 0 }], quarantine: held, all: true })
        .failed,
    ).toBe(true)
    expect(
      verdict({ results: [{ name: 'census:file-size', status: 0 }], quarantine: held }).failed,
    ).toBe(false)
  })

  test('an entry whose issue is closed fails', () => {
    expect(verdict({ results: [], quarantine: held, all: true, closed: new Set([1]) }).failed).toBe(
      true,
    )
  })

  test('an entry naming no check fails', () => {
    expect(
      verdict({ results: [], quarantine: [{ check: 'nope', issue: 2, why: 'x' }] }).failed,
    ).toBe(true)
  })
})

describe('the design-document lint (rule 47)', () => {
  const seams = '**Seams** (rule 47). The map.\n'
  const row = `# Decision 300\n\n## Decision\n\n**decided 2026-12-20 by the coordinator.**\n\n${seams}`

  test('covers rows and items from the cutoff on, and design notes new since it', () => {
    expect(kindOf(`docs/design/metakit/decisions/${CUTOFF.row}.md`)).toBe('decision')
    expect(kindOf(`docs/design/metakit/decisions/${CUTOFF.row - 1}.md`)).toBeUndefined()
    expect(kindOf(`docs/design/metakit/workstreams/W12/item-${CUTOFF.item}.md`)).toBe('item')
    expect(kindOf(`docs/design/metakit/workstreams/W12/item-${CUTOFF.item - 1}.md`)).toBeUndefined()
    // From a folder of the checkout too, as the commit gate asks.
    const old = notesAtCutoff(import.meta.dirname)
    expect(old).toContain('docs/design/metakit-journal-DESIGN.md')
    expect(() => notesAtCutoff(import.meta.dirname, '0'.repeat(40))).toThrow(
      'cannot list the notes',
    )
    expect(kindOf('docs/design/new-DESIGN.md', () => false)).toBe('note')
    expect(kindOf('docs/design/old-DESIGN.md', () => true)).toBeUndefined()
  })

  test.each([
    ['a row with both', 'decision', row, 0],
    ['a row without Seams', 'decision', row.replace(seams, ''), 1],
    ['a row without its decided line', 'decision', row.replace('**decided', 'decided'), 1],
    ['an item with both', 'item', `**Status.** Decided in [row 293](x).\n\n${seams}`, 0],
    ['an item naming no row', 'item', `**Status.** Not started.\n\n## Seams\n`, 1],
    ['a note with both', 'note', `**Status:** Design note for [row 287](x).\n\n## Seams\n`, 0],
    ['a note with no status', 'note', `# Note\n\n## Seams\n`, 1],
    [
      'a draft for review, its row in the head, a numbered Seams section',
      'note',
      `# Note\n\nDecided in [row 293](x).\n\n**Status (2026-12-19).** Draft for the design review.\n\n## 5. Seams (rule 47)\n`,
      0,
    ],
    [
      'a note whose row is named only after its first section',
      'note',
      `# Note\n\n**Status:** Draft.\n\n## 1. Seams\n\nRow 293.\n`,
      1,
    ],
    [
      'a reviewed note without its review',
      'note',
      `**Status:** Revised after review, row 290.\n\n## Seams\n`,
      1,
    ],
    [
      'a reviewed note linking its review',
      'note',
      `**Status:** Revised after [review](./probes/design-review-x.md), row 290.\n\n- *Seams* (rule 47): none.\n`,
      0,
    ],
  ])('%s', (_, kind, text, problems) => {
    expect(docProblems(kind, text)).toHaveLength(problems)
  })
})

describe('the commit message (AGENTS.md "Fixing a finding", rule 42)', () => {
  test.each([
    ['a feature', 'feat(metakit): a thing\n\nBody.', 0],
    ['a fix with neither line', 'fix(metakit): null write\n\nBody.', 1],
    [
      'a fix with a class removed by construction',
      'fix: x\n\nClass: rule 30; construction: the write carries its descriptor.',
      0,
    ],
    [
      'a fix with a class held by a named guard',
      'fix: x\n\nClass: rule 24; a guard,\n  packages/metakit/test/x-conformance.test.ts draws the shape.',
      0,
    ],
    ['a fix with a guard named by no test', 'fix: x\n\nClass: rule 24; a guard.', 1],
    ['a fix whose class says no way', 'fix: x\n\nClass: rule 24.', 1],
    ['a fix that is a slip', 'fix: typo\n\nSlip: a misspelt word in one message.', 0],
    ['a slip with no reason', 'fix: typo\n\nSlip: typo', 1],
    ['a fixup is not a fix', 'fixup! feat: a thing', 0],
    ['Git comments are not read', '# fix: not the subject\nfeat: a thing\n', 0],
  ])('%s', (_, message, problems) => {
    expect(messageProblems(message)).toHaveLength(problems)
  })

  test(
    'a range is read from after the rule: a fix written before it is not judged',
    BUILDS_A_REPOSITORY,
    () => {
      const repo = mkdtempSync(join(tmpdir(), 'rules-range-'))
      // Under a hook Git exports GIT_DIR and GIT_INDEX_FILE: inherited, they
      // aimed these commits at the repository being committed to.
      const env = Object.fromEntries(
        Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
      )
      // Another session may commit meanwhile, so the check is that no fixture commit reached it.
      const realSubjects = () =>
        execFileSync('git', ['log', '-8', '--format=%s'], { cwd: root, encoding: 'utf8', env })
      try {
        const git = (...args: ReadonlyArray<string>) =>
          execFileSync(
            'git',
            [
              '-c',
              'user.name=t',
              '-c',
              'user.email=t@t',
              '-c',
              'commit.gpgsign=false',
              '-c',
              'core.hooksPath=',
              ...args,
            ],
            { cwd: repo, encoding: 'utf8', env },
          ).trim()
        const commit = (message: string) => {
          git('commit', '--allow-empty', '-q', '-m', message)
          return git('rev-parse', 'HEAD')
        }
        git('init', '-q')
        const base = commit('feat: the base')
        commit('fix: before the rule')
        const rule = commit('feat: the rule')
        commit('fix: after the rule')
        expect(messagesIn(`${base}..HEAD`, rule, repo).map(({ text }) => text.trim())).toEqual([
          'fix: after the rule',
        ])
        expect(realSubjects()).not.toMatch(
          /^(feat: the base|fix: before the rule|feat: the rule|fix: after the rule)$/m,
        )
      } finally {
        rmSync(repo, { recursive: true, force: true })
      }
    },
  )
})

describe('a commit with nothing staged, and a change of thousands of files', () => {
  const file = (path: string) => ({ path, exists: true })

  test('a hook checks what is staged, and an empty commit reads no working tree', () => {
    let read = 0
    const working = () => {
      read += 1
      return [file('a.ts')]
    }
    expect(changeSet({ staged: [], commit: true, working })).toEqual([])
    expect(read).toBe(0)
    expect(changeSet({ staged: [file('b.ts')], commit: true, working })).toEqual([file('b.ts')])
    expect(changeSet({ staged: [], commit: false, working })).toEqual([file('a.ts')])
    expect(read).toBe(1)
  })

  test('the pre-commit hook asks for the commit, not the working tree', () => {
    expect(read('.githooks/pre-commit')).toContain('rules.mjs --staged')
  })

  test('batches hold every path once, in order, each line within the limit', () => {
    const paths = Array.from({ length: 3000 }, (_, at) => `packages/metakit/src/module${at}.ts`)
    const command = ['npx', 'oxfmt', '--check']
    const lines = batches(command, paths, 4000)
    expect(lines.length).toBeGreaterThan(10)
    expect(lines.flatMap(line => line.slice(command.length))).toEqual(paths)
    for (const line of lines) {
      expect(line.slice(0, command.length)).toEqual(command)
      expect(line.join(' ').length).toBeLessThanOrEqual(4000)
    }
  })

  test('no paths is one run of the command alone', () => {
    expect(batches(['node', 'x.mjs'], [])).toEqual([['node', 'x.mjs']])
  })

  test('the format check takes its paths apart from its command', () => {
    const files = Array.from({ length: 2500 }, (_, at) => file(`docs/zz/m${at}.json`))
    const format = plan({ files }).steps.find(step => step.name === 'format')!
    expect(format.command).toEqual(['node', 'node_modules/oxfmt/bin/oxfmt', '--check'])
    expect(format.paths).toHaveLength(2500)
  })
})

describe('the agreement check (row 302 B, rule 48)', () => {
  test('runs every test comparing readers when a commit touches a file they load, and none otherwise', () => {
    const tests = agreementTests(root)
    expect(tests).toEqual(expect.arrayContaining(rules[48].ci?.tests ?? []))
    expect(tests).toContain('packages/metakit/test/reader-agreement.test.ts')
    // The walk of every import is long: asked once here for each file, and below by the check itself.
    const loaded = loadedBy(root, tests)
    for (const path of [
      'packages/metakit/src/ops/eval.ts',
      'packages/metakit/src/loweredStep.ts',
      'packages/metakit/src/prove/transition.ts',
      'packages/metakit/src/sqlLowering.ts',
      'packages/metakit/test/support/smallTerms.ts',
      'packages/metakit/test/spec-step.test.ts',
      'packages/metakit/package.json',
    ])
      expect(loaded.has(path), path).toBe(true)
    for (const path of [
      'packages/metakit/src/vite.ts',
      'packages/metakit/test/file-size.test.ts',
      'packages/entity/src/index.ts',
    ])
      expect(loaded.has(path), path).toBe(false)
    const asked = (path: string) => agreementFor({ touched: ['docs/a.md', path], base: root })
    expect(asked('packages/metakit/src/ops/eval.ts')).toEqual(tests)
    expect(asked('packages/metakit/src/vite.ts')).toEqual([])
  })

  test('follows what a file loads: relative, exported and dynamic imports, not a type’s', () => {
    const base = mkdtempSync(join(tmpdir(), 'agreement-'))
    const write = (path: string, text: string) => {
      mkdirSync(join(base, 'packages/metakit', path, '..'), { recursive: true })
      writeFileSync(join(base, 'packages/metakit', path), text)
    }
    try {
      write(
        'package.json',
        JSON.stringify({
          name: '@x/kit',
          exports: { './step': { 'foldkit-plus:source': './src/step.ts' } },
        }),
      )
      write(
        'test/spec-step.test.ts',
        [
          "import { it } from 'vitest'",
          "import {\n  a,\n  type B,\n} from './support/a.js'",
          "import * as Step from '@x/kit/step'",
          "import type { T } from './support/types.js'",
        ].join('\n'),
      )
      write('test/support/a.ts', "export * from './b.js'\nconst c = await import('./c.js')")
      write('test/support/b.ts', "import './a.js'")
      write('test/support/c.ts', '')
      write('test/support/types.ts', '')
      write('src/step.ts', "export { x } from './run.js'")
      write('src/run.ts', '')
      write('src/unread.ts', '')
      expect(agreementTests(base)).toEqual(['packages/metakit/test/spec-step.test.ts'])
      expect(
        [...loadedBy(base, agreementTests(base))]
          .map(path => path.slice('packages/metakit/'.length))
          .sort(),
      ).toEqual([
        'package.json',
        'src/run.ts',
        'src/step.ts',
        'test/spec-step.test.ts',
        'test/support/a.ts',
        'test/support/b.ts',
        'test/support/c.ts',
      ])
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })

  test('runs its tests on a fixed number of workers', () => {
    const tests = agreementTests(root)
    const command = checks.agreement.plan({
      touched: ['packages/metakit/src/ops/eval.ts'],
      base: root,
    })
    expect(command).toEqual(expect.arrayContaining([...tests, '--maxWorkers=5']))
    expect(checks.agreement.plan({ touched: ['docs/a.md'], base: root })).toBeUndefined()
  })
})

describe('a commit is judged on its own tree (#918)', BUILDS_A_REPOSITORY, () => {
  // The test's own git, and what the gate's functions are given: under the
  // pre-commit hook Git exports GIT_DIR and GIT_INDEX_FILE, so they get
  // variables pointing at nothing, which they must not follow.
  const env = withoutGit(process.env)
  const hostile = { ...env, GIT_DIR: join(tmpdir(), 'no-such-git'), GIT_INDEX_FILE: 'no-index' }
  const git = (repo: string, ...args: ReadonlyArray<string>) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@t',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'core.hooksPath=',
        ...args,
      ],
      { cwd: repo, encoding: 'utf8', env },
    ).trim()
  /** A repository whose HEAD holds a.txt and b.txt, both "ok". */
  const repository = () => {
    const repo = mkdtempSync(join(tmpdir(), 'rules-tree-'))
    git(repo, 'init', '-q')
    writeFileSync(join(repo, 'a.txt'), 'ok')
    writeFileSync(join(repo, 'b.txt'), 'ok')
    git(repo, 'add', 'a.txt', 'b.txt')
    git(repo, 'commit', '-q', '-m', 'base')
    return repo
  }
  // A check that fails on a red b.txt in the folder it runs in.
  const red = (dir: string) =>
    spawnSync(
      process.execPath,
      ['-e', "process.exit(require('fs').readFileSync('b.txt', 'utf8').includes('RED') ? 1 : 0)"],
      { cwd: dir, env },
    ).status
  /** The check's status and a.txt, run in a mirror of what `index` holds. */
  const judged = (repo: string, index: string) => {
    const tree = treeOf({ root: repo, env: hostile, index })
    const held = mirror({ root: repo, env: hostile, tree })
    try {
      return [red(held.dir), readFileSync(join(held.dir, 'a.txt'), 'utf8')]
    } finally {
      held.release()
    }
  }

  test('a red uncommitted file elsewhere does not fail the commit; the same file staged does', () => {
    const repo = repository()
    try {
      writeFileSync(join(repo, 'a.txt'), 'ours')
      writeFileSync(join(repo, 'b.txt'), 'RED')
      // The working tree is red: a check run in place fails.
      expect(red(repo)).toBe(1)
      // `--files a.txt`: HEAD with a.txt as the working tree holds it.
      const mine = pathsIndex({ root: repo, env: hostile, paths: ['a.txt'] })
      expect(judged(repo, mine)).toEqual([0, 'ours'])
      // The recipe's form: GIT_INDEX_FILE names the commit's index.
      expect(stagedIndex({ root: repo, env: { ...env, GIT_INDEX_FILE: mine } })).toBe(mine)
      const both = pathsIndex({ root: repo, env: hostile, paths: ['a.txt', 'b.txt'] })
      expect(judged(repo, both)).toEqual([1, 'ours'])
      // A hook's commit: what is staged, nothing else.
      git(repo, 'add', 'b.txt')
      expect(judged(repo, stagedIndex({ root: repo, env }))).toEqual([1, 'ok'])
      expect(judged(repo, mine)).toEqual([0, 'ours'])
      // Nothing the gate did reached the working tree or the shared index.
      expect(readFileSync(join(repo, 'b.txt'), 'utf8')).toBe('RED')
      expect(git(repo, 'diff', '--cached', '--name-only')).toBe('b.txt')
      expect(git(repo, 'diff', '--name-only')).toBe('a.txt')
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })

  test('a mirror is the commit’s tree each run, its git reads it, and two runs at once take two', () => {
    const repo = repository()
    try {
      writeFileSync(join(repo, 'a.txt'), 'ours')
      const tree = treeOf({
        root: repo,
        env: hostile,
        index: pathsIndex({ root: repo, env: hostile, paths: ['a.txt'] }),
      })
      const first = mirror({ root: repo, env: hostile, tree })
      writeFileSync(join(first.dir, 'left-behind.txt'), 'x')
      writeFileSync(join(first.dir, 'a.txt'), 'changed by a check')
      const second = mirror({ root: repo, env: hostile, tree })
      expect(second.dir).not.toBe(first.dir)
      second.release()
      first.release()
      const again = mirror({ root: repo, env: hostile, tree })
      try {
        expect(again.dir).toBe(first.dir)
        expect(existsSync(join(again.dir, 'left-behind.txt'))).toBe(false)
        expect(readFileSync(join(again.dir, 'a.txt'), 'utf8')).toBe('ours')
        const inMirror = (...args: ReadonlyArray<string>) =>
          execFileSync('git', args, { cwd: again.dir, env: again.env, encoding: 'utf8' }).trim()
        expect(inMirror('ls-files')).toBe('a.txt\nb.txt')
        // The commit changes a.txt from HEAD; the folder is exactly the commit, nothing beside it.
        expect(inMirror('status', '--porcelain', '--untracked-files=all')).toBe('M  a.txt')
      } finally {
        again.release()
      }
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })

  test('a slot whose run is gone is taken again', () => {
    const repo = repository()
    try {
      const store = join(repo, git(repo, 'rev-parse', '--git-path', 'rules-tree'))
      mkdirSync(join(store, 'root-0.lock'), { recursive: true })
      // A pid no process has: Windows and Linux hand out far smaller ones.
      writeFileSync(join(store, 'root-0.lock', 'pid'), '2147483646')
      const tree = git(repo, 'rev-parse', 'HEAD^{tree}')
      const held = mirror({ root: repo, env: hostile, tree })
      held.release()
      expect(held.dir).toBe(join(repo, '.rules-tree-0'))
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })

  /** A repository with a lockfile, and a `pnpm` whose install a loaded file stops in the folders `stops` matches. */
  const stopping = (stops: RegExp, use: (repo: string, take: () => string) => void) => {
    const repo = repository()
    const bin = mkdtempSync(join(tmpdir(), 'rules-pnpm-'))
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      writeFileSync(join(repo, 'pnpm-lock.yaml'), 'lockfileVersion: "9.0"\n')
      git(repo, 'add', 'pnpm-lock.yaml')
      const install = `import { mkdirSync } from 'node:fs'
if (${String(stops)}.test(process.cwd())) {
  console.log(" EPERM  EPERM: operation not permitted, unlink 'node_modules/esbuild.exe'")
  process.exit(1)
}
mkdirSync('node_modules')`
      const tree = treeOf({ root: repo, env, index: stagedIndex({ root: repo, env }) })
      use(repo, () => {
        const held = mirror({ root: repo, env: withPnpm(bin, install, env), tree })
        held.release()
        return held.dir
      })
    } finally {
      said.mockRestore()
      rmSync(repo, { recursive: true, force: true })
      rmSync(bin, { recursive: true, force: true })
    }
  }
  const unlinked = "EPERM: operation not permitted, unlink 'node_modules/esbuild.exe'"

  test('a slot whose install a file stops is given back, and the next is taken', () => {
    stopping(/tree-0$/, (repo, take) => {
      expect(take()).toBe(join(repo, '.rules-tree-1'))
      expect(vi.mocked(console.error).mock.calls).toEqual([
        [`rules: no install in .rules-tree-0, trying the next: ${unlinked}`],
      ])
      const store = join(repo, git(repo, 'rev-parse', '--git-path', 'rules-tree'))
      expect(existsSync(join(store, 'root-0.lock'))).toBe(false)
    })
  })

  test('a run fails where a file stops the install in every slot, and names each', () => {
    stopping(/tree-\d+$/, (_, take) => {
      expect(take).toThrow(
        `rules: no mirror slot could be used; 0 are in use, and a file stopped the install in
.rules-tree-0: ${unlinked}`,
      )
      expect(console.error).toHaveBeenCalledTimes(16)
    })
  })

  test('which checks run is read from the commit’s tree, not the working tree', () => {
    const base = mkdtempSync(join(tmpdir(), 'rules-base-'))
    try {
      const path = 'packages/zz-gone/src/a.ts'
      const spec = 'packages/zz-gone/test/a.mutations.ts'
      mkdirSync(join(base, 'packages/zz-gone/src'), { recursive: true })
      mkdirSync(join(base, 'packages/zz-gone/test'), { recursive: true })
      writeFileSync(join(base, spec), "export default [{ file: '../src/a.ts' }]")
      const steps = () => plan({ files: [{ path, exists: true }], base }).steps
      writeFileSync(join(base, path), `Evidence.${'issuer'}('x')`)
      expect(steps().map(step => step.name)).toContain('evidence')
      expect(steps().find(step => step.name === 'mutate')?.paths).toEqual([spec])
      writeFileSync(join(base, path), 'export const a = 1')
      expect(steps().map(step => step.name)).not.toContain('evidence')
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })

  test('the mutate step takes each spec left out of the commit that edits a file the commit touches', () => {
    const base = mkdtempSync(join(tmpdir(), 'rules-specs-'))
    try {
      const at = 'packages/zz-gone/test'
      mkdirSync(join(base, at), { recursive: true })
      const write = (name: string, text: string) => writeFileSync(join(base, at, name), text)
      write('whole.mutations.ts', "export default [{ file: '../src/solve.ts' }]")
      write(
        'helper.mutations.ts',
        "const at = (f: string) => `../src/${f}.ts`\nexport default [at('solve')]",
      )
      write('beside.mutations.ts', "import { at } from './places.js'\nexport default [at()]")
      write('places.ts', "export const at = () => ['../src/' + 'solve']")
      write('text.mutations.ts', "export default [{ file: '../solve.json' }]")
      write(
        'other.mutations.ts',
        "import { resolve } from 'node:path'\nexport default ['pre-solve']",
      )
      const specs = (path: string, exists = true) =>
        plan({ files: [{ path, exists }], base })
          .steps.find(step => step.name === 'mutate')
          ?.paths?.map(spec => spec.slice(at.length + 1))
          .sort()
      const source = 'packages/zz-gone/src/solve.ts'
      mkdirSync(join(base, 'packages/zz-gone/src'))
      writeFileSync(join(base, source), 'export const a = 1')
      const editing = ['beside', 'helper', 'text', 'whole'].map(name => `${name}.mutations.ts`)
      expect(specs(source)).toEqual(editing)
      expect(specs(source, false)).toEqual(editing)
      writeFileSync(join(base, 'packages/zz-gone/solve.json'), '{}')
      expect(specs('packages/zz-gone/solve.json')).toEqual(['text.mutations.ts'])
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })

  test('the list of checks is the commit’s: one not committed holds no other commit, and one the commit brings holds it', () => {
    const repo = repository()
    const gate = join(repo, 'scripts', 'rules.mjs')
    const run = () => {
      const done = spawnSync(process.execPath, [gate, '--staged'], {
        cwd: repo,
        encoding: 'utf8',
        env,
      })
      return { status: done.status, output: done.stdout + done.stderr }
    }
    try {
      mkdirSync(join(repo, 'scripts'))
      for (const name of readdirSync(join(root, 'scripts')))
        if (/\.mjs$|^rules-quarantine\.json$/.test(name))
          writeFileSync(join(repo, 'scripts', name), mutatedText(join(root, 'scripts', name)))
      git(repo, 'add', 'scripts')
      git(repo, 'commit', '-q', '-m', 'the gate')
      const committed = readFileSync(gate, 'utf8')
      const withProbe = committed.replace(
        /^export const checks = \{$/m,
        "$&\n  probe: { also: 'a planted check', plan: () => ['node', '-e', 'process.exit(1)'] },",
      )
      expect(withProbe).not.toBe(committed)

      // Another session's check, not committed: this commit does not hold it.
      writeFileSync(gate, withProbe)
      writeFileSync(join(repo, 'a.txt'), 'changed')
      git(repo, 'add', 'a.txt')
      const other = run()
      expect(other.output).toContain('by its own checks')
      expect(other.output).not.toContain('probe')
      expect(other.status).toBe(0)

      // The same check, in the commit: it is run, and fails it.
      git(repo, 'add', 'scripts/rules.mjs')
      writeFileSync(gate, committed)
      const brought = run()
      expect(brought.output).toMatch(/FAIL {2}probe .*a planted check/)
      expect(brought.status).toBe(1)
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })

  test('a commit whose gate does not check its own list is refused', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rules-gate-'))
    try {
      await expect(gateOf(dir)).rejects.toThrow('no rules-table check')
      mkdirSync(join(dir, 'scripts'))
      writeFileSync(
        join(dir, 'scripts', 'rules.mjs'),
        'export const checks = {}; export const judgeCommit = () => 0',
      )
      await expect(gateOf(dir)).rejects.toThrow('no rules-table check')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test.each(['scripts/rules.mjs', 'scripts/rules-table.mjs'])(
    'a commit that touches %s runs the test of the list, which holds what leaves it',
    path => {
      const { steps } = plan({ files: [{ path, exists: true }] })
      expect(steps.map(step => step.name)).toContain('rules-table')
    },
  )

  test('a mirror installs the commit’s own packages: each finds what it depends on, and only that', () => {
    const repo = repository()
    const write = (path: string, value: object) => {
      mkdirSync(join(repo, path, '..'), { recursive: true })
      writeFileSync(join(repo, path), JSON.stringify(value))
    }
    const lib = (dependencies: object) =>
      write('packages/lib/package.json', { name: 'lib', version: '1.0.0', dependencies })
    const pnpm = (args: string) => {
      const done = spawnSync(`pnpm ${args}`, { cwd: repo, env, shell: true, encoding: 'utf8' })
      expect(done.status, `${done.stdout}${done.stderr}`).toBe(0)
    }
    /** What `name` is to a file of `packages/<from>` in the mirror `dir`. */
    const found = (dir: string, from: string, name: string) => {
      const { resolve } = createRequire(join(dir, 'packages', from, 'index.js'))
      try {
        return relative(realpathSync(dir), resolve(`${name}/package.json`)).replaceAll('\\', '/')
      } catch {
        return 'not found'
      }
    }
    const installed = (dir: string) => statSync(join(dir, 'node_modules/.modules.yaml')).mtimeMs
    const commit = () => {
      git(repo, 'add', 'package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml', 'packages')
      const held = mirror({
        root: repo,
        env: hostile,
        tree: treeOf({ root: repo, env: hostile, index: join(repo, '.git/index') }),
      })
      held.release()
      return held.dir
    }
    try {
      // The root's script would write into the tree being judged, as `prepare` sets hooks here.
      write('package.json', {
        name: 'top',
        private: true,
        scripts: { prepare: 'echo ran > ran.txt' },
      })
      writeFileSync(join(repo, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n')
      write('packages/app/package.json', {
        name: 'app',
        version: '1.0.0',
        dependencies: { lib: 'workspace:*' },
      })
      for (const name of ['solver', 'other'])
        write(`packages/${name}/package.json`, { name, version: '1.0.0' })
      lib({ solver: 'workspace:*' })
      pnpm('install --lockfile-only --offline --ignore-scripts')
      const dir = commit()
      expect(found(dir, 'app', 'lib')).toBe('packages/lib/package.json')
      expect(found(dir, 'lib', 'solver')).toBe('packages/solver/package.json')
      // `app` does not depend on `solver`, so no source of its own may import it.
      expect(found(dir, 'app', 'solver')).toBe('not found')
      expect(existsSync(join(dir, 'ran.txt'))).toBe(false)
      expect(existsSync(join(repo, 'node_modules'))).toBe(false)
      // Another commit of the same packages installs nothing.
      const before = installed(dir)
      writeFileSync(join(repo, 'packages/app/index.js'), '')
      expect(commit()).toBe(dir)
      expect(installed(dir)).toBe(before)
      // One that changes them is judged with its own.
      lib({ solver: 'workspace:*', other: 'workspace:*' })
      pnpm('install --lockfile-only --offline --ignore-scripts')
      expect(found(commit(), 'lib', 'other')).toBe('packages/other/package.json')
      // A manifest its lockfile does not know is a commit that would not install.
      lib({ solver: 'workspace:*' })
      expect(commit).toThrow('pnpm install of the commit')
      // So it would in every slot: no other was tried.
      expect(existsSync(join(repo, '.rules-tree-1'))).toBe(false)
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })

  test('every project a commit touches is typechecked in one run', () => {
    const { steps } = plan({
      files: ['packages/metakit/src/absence.ts', 'packages/entity/src/index.ts'].map(path => ({
        path,
        exists: true,
      })),
    })
    expect(steps.filter(step => step.name === 'typecheck')).toEqual([
      {
        name: 'typecheck',
        command: ['node', 'scripts/typecheck-fast.mjs', 'packages/entity', 'packages/metakit'],
      },
    ])
  })

  test('only a file read from outside the mirror can be another session’s', () => {
    const tree = join(root, '.rules-tree-0')
    const output = [
      'packages/metakit/src/a.ts(1,1): error TS1: x',
      '../packages/remote/src/b.ts(2,2): error TS1: y',
    ].join('\n')
    const read = outsideTree({ output, tree, root })
    expect([...read.paths]).toEqual(['packages/remote/src/b.ts'])
    expect(read.output).toBe(
      'packages/metakit/src/a.ts(1,1): error TS1: x\npackages/remote/src/b.ts(2,2): error TS1: y',
    )
    const judge = (line: string, foreign: ReadonlyArray<string>) =>
      attributed({
        name: 'typecheck',
        output: line,
        committed: new Set(['packages/metakit/src/mine.ts']),
        foreign: new Set(foreign),
        tree,
        root,
      })
    // In the mirror the file is HEAD's, so its error is the commit's, though another session changed it.
    expect(judge(output.split('\n')[0]!, ['packages/metakit/src/a.ts'])).toBeUndefined()
    expect(judge(output.split('\n')[1]!, ['packages/remote/src/b.ts'])).toEqual([
      'packages/remote/src/b.ts',
    ])
  })
})
