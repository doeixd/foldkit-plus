// @vitest-environment node
/**
 * The rules gate (`pnpm rules`, W12 item 77): its table is held against the
 * plan's §4 and the gate, and each check it adds of its own (the design-document
 * lint, the commit message, the scoping and the quarantine) fails on a planted
 * violation.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { messagesIn, problemsOf as messageProblems } from '../commit-message-check.mjs'
import { CUTOFF, kindOf, problemsOf as docProblems } from '../design-docs-check.mjs'
import { root } from '../changed-projects.mjs'
import {
  batches,
  changeSet,
  checks,
  filesOf,
  plan,
  readQuarantine,
  rulesOf,
  verdict,
} from '../rules.mjs'
import { findingsOf, otherChange } from '../rules-attribute.mjs'
import { CI_ONLY, REVIEW_ONLY, rules } from '../rules-table.mjs'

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
  const ran = (paths: ReadonlyArray<string>) =>
    plan({ files: paths.map(file) }).steps.map(step => step.name)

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

  test('a deleted source file runs the censuses and the typecheck, and lints no text', () => {
    const steps = plan({
      files: [{ path: 'packages/metakit/src/gone.ts', exists: false }],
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
  ) => {
    const sets = { committed: new Set([ours]), foreign: new Set(foreign) }
    const exporters = (_: string, name: string) => exported[name] ?? []
    return otherChange({
      findings: findingsOf({ name, output, files, exporters, ...sets }),
      ...sets,
    })
  }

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

  test('a range is read from after the rule: a fix written before it is not judged', () => {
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
  })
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
    expect(format.command).toEqual(['npx', 'oxfmt', '--check'])
    expect(format.paths).toHaveLength(2500)
  })
})
