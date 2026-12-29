// @vitest-environment node
/**
 * The mutations CI runs for a push: which specs a range reaches, how they are
 * dealt over the shards, and from which commit the range starts.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test, vi } from 'vitest'
import { withoutGit } from '../rules-tree.mjs'
import { root as repository } from '../changed-projects.mjs'
import { mutatedText } from '../mutation-plugin.mjs'
import {
  BUDGET,
  CHUNK,
  askedIn,
  deal,
  ended,
  lastEnded,
  owedIn,
  planOf,
  reached,
  runJobs,
  verdictOf,
} from '../mutation-ci.mjs'

const spec = (path: string, count = 1, edit = `${path}.src.ts`, test = `${path}.test.ts`) => ({
  path,
  helpers: [] as string[],
  rank: 1,
  why: 'the spec changed',
  mutations: Array.from({ length: count }, (_, at) => ({
    name: `${path} ${at}`,
    edits: [edit],
    tests: [test],
  })),
})

const dealt = (plan: ReturnType<typeof deal>) =>
  plan.shards.flatMap(shard => shard.jobs.map(job => job.spec)).sort()

describe('a range of commits', () => {
  const root = mkdtempSync(join(tmpdir(), 'foldkit-mutation-ci-'))
  afterAll(() => vi.unstubAllEnvs())
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@b', ...args], {
      cwd: root,
      env: withoutGit(process.env),
      encoding: 'utf8',
    }).trim()
  const put = (path: string, text: string) => writeFileSync(join(root, path), text)
  const commit = (message: string) => {
    if (realpathSync(git('rev-parse', '--absolute-git-dir')) !== realpathSync(join(root, '.git')))
      throw new Error('the fixture must own its repository')
    git('add', '--', 'p/test', 'p/src')
    git('commit', '-q', '-m', message)
    return git('rev-parse', 'HEAD')
  }
  const mutations = (name: string, edit: string, check: string) =>
    put(
      `p/test/${name}.mutations.mjs`,
      `export default [{ name: '${name}', edits: [{ file: '../src/${edit}', find: 'a', replace: 'b' }], tests: ['p/test/${check}'] }]\n`,
    )

  test('reaches a spec by itself, by a file it edits, by a test it names, and by a message', async () => {
    mkdirSync(join(root, 'p/src'), { recursive: true })
    mkdirSync(join(root, 'p/test'), { recursive: true })
    git('init', '-q')
    for (const name of ['edited', 'kept', 'other']) put(`p/src/${name}.ts`, 'a\n')
    for (const name of ['named', 'kept']) put(`p/test/${name}.test.ts`, 'a\n')
    mutations('byEdit', 'edited.ts', 'kept.test.ts')
    mutations('byTest', 'kept.ts', 'named.test.ts')
    mutations('bySelf', 'kept.ts', 'kept.test.ts')
    mutations('byAsking', 'kept.ts', 'kept.test.ts')
    mutations('untouched', 'other.ts', 'kept.test.ts')
    const base = commit('first')
    put('p/src/edited.ts', 'aa\n')
    put('p/test/named.test.ts', 'aa\n')
    put('p/test/bySelf.mutations.mjs', `// changed\nexport default []\n`)
    const head = commit(
      'second\n\nMutate: p/test/byAsking.mutations.mjs\nMutate: $(touch pwned).mutations.ts',
    )

    // A hook can point Git at the enclosing repository even with a different cwd.
    vi.stubEnv('GIT_DIR', join(root, 'missing.git'))
    const plan = await planOf({ base, head }, root)
    expect(plan.found.map(found => [found.path.slice(7, -14), found.why])).toEqual([
      ['byAsking', 'asked for'],
      ['bySelf', 'the spec changed'],
      ['byEdit', 'an edited file changed'],
      ['byTest', 'a named test changed'],
    ])
    expect(plan.refused).toBe(1)
    expect(Object.values(plan.record.specs)).toEqual([1, 1, 1, 1])

    // Owed from an earlier run: planned again though nothing reaches it, after what changed.
    const owed = await planOf(
      { base, head, owed: ['p/test/untouched.mutations.mjs', 'p/test/gone.mutations.mjs'] },
      root,
    )
    expect(owed.found.map(found => [found.path.slice(7, -14), found.why]).at(-1)).toEqual([
      'untouched',
      'owed by an earlier run',
    ])
    expect(owed.found).toHaveLength(5)
  })
})

test('a helper beside a spec and a test folder it names reach it', () => {
  const helped = { ...spec('a'), helpers: ['shared.ts'] }
  const folder = spec('b', 1, 'x.ts', 'p/test/walks')
  expect(reached([helped, folder], ['shared.ts', 'p/test/walks/one.test.ts'])).toMatchObject([
    { path: 'a', rank: 1 },
    { path: 'b', rank: 3 },
  ])
})

test('a message asks only for a spec of the list', () => {
  const list = ['p/test/a.mutations.ts']
  const message = 'x\n\nMutate: p/test/a.mutations.ts\r\nMutate: ../etc; rm -rf /\n  Mutate: no'
  expect(askedIn(message, list)).toEqual({ asked: list, refused: 1 })
})

describe('dealing', () => {
  const sized = [spec('a', 30), spec('b', 20), spec('c', 10), spec('d', 5), spec('e', 1)]

  test('every spec goes to one shard, the biggest first to the least loaded', () => {
    const plan = deal(sized, { shards: 2, budget: 10_000, chunk: 10_000 })
    expect(dealt(plan)).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(plan.left).toEqual([])
    expect(plan.shards.map(shard => shard.jobs.map(job => job.spec))).toEqual([
      ['a', 'd'],
      ['b', 'c', 'e'],
    ])
  })

  test('each shard runs requests before changed and owed specs without moving the work', () => {
    const found = reached(sized, ['c'], ['d', 'e'], ['a', 'b'])
    const plan = deal(found, { shards: 2, budget: 10_000, chunk: 10_000 })
    expect(plan.shards.map(({ load, jobs }) => [load, jobs.map(job => job.spec)])).toEqual([
      [444, ['d', 'a']],
      [408, ['e', 'c', 'b']],
    ])
  })

  test('a spec too long for one job is split, and each mutation is named once', () => {
    const plan = deal([spec('long', 25)], { shards: 6, budget: 10_000, chunk: 132 })
    const jobs = plan.shards.flatMap(shard => shard.jobs)
    expect(jobs.length).toBeGreaterThan(1)
    expect(Math.max(...jobs.map(job => job.cost))).toBeLessThanOrEqual(132)
    expect(jobs.flatMap(job => job.only ?? []).sort()).toEqual(
      spec('long', 25)
        .mutations.map(mutation => mutation.name)
        .sort(),
    )
  })

  test.each([
    ['scripts/test/metakitBudgets.test.ts', 27, 1579],
    ['scripts/test/publishedBuild.test.ts', 26, 1718],
    ['packages/metakit/test/pairs-conformance.test.ts', 25, 1920],
    ['packages/guard/test/torture-rules.test.ts', 9, 1974],
    ['packages/remote-drizzle/test/columnUse.test.ts', 17, 1349],
    ['packages/metakit/test/kept-laws.test.ts', 8, 568],
    ['packages/metakit/test/conformance.test.ts', 10, 908],
    ['packages/metakit/test/transition-conformance.test.ts', 14, 1007],
    ['packages/metakit/test/transition-conformance.test.ts', 7, 792],
    ['packages/metakit/test/item3-soundness.test.ts', 16, 1304],
    ['packages/metakit/test/loadable-vite.test.ts', 16, 512],
    ['packages/metakit/test/option-takers.test.ts', 3, 102],
    ['packages/metakit/test/place-before.test.ts', 12, 208],
    ['packages/metakit/test/secret-lookalikes.test.ts', 12, 167],
  ] as const)(
    'reserves the measured runner time for %s, including each baseline',
    (file, count, seconds) => {
      const suite = spec('slow', count, 'x.ts', file)
      const plan = deal([suite])
      const jobs = plan.shards.flatMap(shard => shard.jobs)
      expect(plan.left).toEqual([])
      expect(jobs.reduce((sum, job) => sum + job.count, 0)).toBe(count)
      for (const job of jobs) {
        expect(job.cost).toBeGreaterThanOrEqual((seconds * (job.count + 1)) / (count + 1))
        expect(job.cost).toBeLessThanOrEqual(CHUNK)
      }
      if (seconds > BUDGET / 2) expect(plan.shards.length).toBeGreaterThan(1)
    },
  )

  test('a spec of a torture file is weighed by what its walk takes, not by its count', () => {
    const torture = spec('torture', 12, 'x.ts', 'p/test/torture-rows.test.ts')
    const plan = deal([torture, spec('many', 40)], { shards: 2, budget: 10_000, chunk: 10_000 })
    expect(plan.shards.map(shard => shard.jobs.map(job => job.spec))).toEqual([
      ['torture'],
      ['many'],
    ])
    expect(plan.shards[0]!.load).toBeGreaterThan(2 * plan.shards[1]!.load)
  })

  test('what does not fit is left out by name, and the earlier specs are kept', () => {
    const plan = deal([spec('first', 9), spec('big', 100), spec('small', 1)], {
      shards: 1,
      budget: 200,
      chunk: 10_000,
    })
    expect(dealt(plan)).toEqual(['first', 'small'])
    expect(plan.left.map(job => job.spec)).toEqual(['big'])
  })

  test('a split spec waits intact when only its tail fits, leaving room for a complete spec', () => {
    const limits = { shards: 2, budget: 60, chunk: 48 }
    const split = spec('split', 4)
    const plan = deal([spec('a', 2), spec('b', 2), split, spec('c')], limits)
    expect(dealt(plan)).toEqual(['a', 'b', 'c'])
    expect(plan.left.map(job => [job.spec, job.count])).toEqual([
      ['split', 3],
      ['split', 1],
    ])
    expect(dealt(deal([split], limits))).toEqual(['split', 'split'])
  })
})

test('a spec is owed until every job of it has passed', () => {
  const records = [
    { specs: { green: 1, red: 1, split: 2, halved: 2, left: 1 } },
    { passed: ['green', 'split'] },
    { passed: ['split', 'halved'] },
  ]
  expect(owedIn(records)).toEqual(['red', 'halved', 'left'])
})

test('the workflow names its jobs and steps as `ended` reads them, and no push cancels it', () => {
  const workflow = mutatedText(join(repository, '.github/workflows/mutations.yml'))
  const ran = (name: string, step: string) => ({
    name,
    steps: [{ name: step, conclusion: 'success' }],
  })
  const named = (pattern: RegExp) => pattern.exec(workflow)![1]!
  const plan = named(/^    name: (mutation plan.*)$/m)
  const shard = named(/^    name: (mutations.*)$/m).replace(/\$\{\{[^}]*\}\}/g, '1')
  expect(ended([ran(plan, named(/^      - name: (Nothing.*)$/m))])).toBe(true)
  expect(ended([ran(shard, named(/^      - name: (Run.*)$/m))])).toBe(true)
  expect(workflow).toMatch(/^  cancel-in-progress: false$/m)
})

describe('the start of the range', () => {
  const step = (name: string, conclusion: string) => ({ name, conclusion })
  const shard = (conclusion: string) => ({
    name: 'mutations (1/2)',
    steps: [step('Run the specs', conclusion)],
  })
  const nothing = (conclusion: string) => ({
    name: 'mutation plan',
    steps: [step('Nothing to run', conclusion)],
  })

  test.each([
    ['green shards', [shard('success'), shard('success')], true],
    ['a red shard', [shard('success'), shard('failure')], true],
    ['nothing planned', [nothing('success')], true],
    ['a cancelled shard', [shard('success'), shard('cancelled')], false],
    ['a shard not begun', [shard('skipped')], false],
    ['a plan with work and no shard', [nothing('skipped')], false],
    ['no mutation job', [{ name: 'lint' }], false],
  ])('%s: %#', (_, jobs, is) => expect(ended(jobs)).toBe(is))

  test('is the newest earlier run behind the head whose mutations ended', () => {
    const run = (id: number, head_sha: string) => ({
      id,
      head_sha,
      created_at: `2026-01-0${id}T00:00:00Z`,
    })
    const jobs: Record<number, ReturnType<typeof shard>[]> = {
      1: [shard('success')],
      2: [shard('failure')],
      3: [shard('cancelled')],
      4: [shard('success')],
      5: [shard('success')],
    }
    expect(
      lastEnded({
        runs: [run(1, 'a'), run(2, 'b'), run(3, 'c'), run(4, 'gone'), run(5, 'head')],
        head: 'head',
        runId: 6,
        ancestor: sha => sha !== 'gone',
        jobs: id => jobs[id] ?? [],
      })?.head_sha,
    ).toBe('b')
  })
})

describe('running a shard', () => {
  const job = (name: string) => ({ spec: name })

  test('goes on past a failing spec and names the mutations', () => {
    const output = 'ok   fine: killed\nFAIL weak: survived \n\n1 of 2 as expected\n'
    const results = runJobs([job('a'), job('b')], ({ spec }) =>
      spec === 'a' ? { status: 1, output } : { status: 0, output: '' },
    )
    expect(results.map(({ ok, say }) => [ok, say])).toEqual([
      [false, 'weak: survived'],
      [true, 'as expected'],
    ])
    const refused = 'pnpm mutate: the tests do not pass unmutated:\nadds: AssertionError\nnoise'
    expect(verdictOf({ status: 2, output: refused }).say).toBe(
      'pnpm mutate: the tests do not pass unmutated: adds: AssertionError',
    )
  })

  test('names what it had no time for', () => {
    let clock = 0
    const results = runJobs(
      [job('a'), job('b')],
      () => {
        clock += 11_000
        return { status: 0, output: '' }
      },
      { deadline: 10, now: () => clock },
    )
    expect(results[1]).toMatchObject({ ok: false, say: 'not run: the shard was out of time' })
  })
})
