/**
 * The mutations CI runs for a push (the workflow `mutations.yml`).
 *
 *   tsx scripts/mutation-ci.mjs plan [--base <rev>] [--head <rev>]
 *   tsx scripts/mutation-ci.mjs run <shard>
 *
 * `plan` finds the specs a range of commits reaches (the spec changed, or a
 * file it edits, or a test it names), and those a `Mutate: <spec path>` line of
 * a commit message asks for, and deals them over shards. It writes the plan to
 * `mutation-plan.json`. `run` runs one shard of that file with `pnpm mutate`,
 * goes on past a failing spec, says of each how it went, and writes those that
 * passed to `mutation-passed-<shard>.json`.
 *
 * Without `--base` the range starts at the newest earlier commit of the branch
 * whose mutations ended: a run waiting its turn is dropped for a newer one, so
 * `event.before` alone would leave its specs unrun. A spec the run there planned
 * and did not pass (red, out of time, or left out of the shards) is owed: it is
 * planned again, until a run passes it.
 *
 * The environment `plan` reads: `HEAD_SHA`, `BEFORE_SHA`, `BASE_SHA` (a pull
 * request's base), `BRANCH`, `GITHUB_REPOSITORY`, `GITHUB_RUN_ID`, `GH_TOKEN`.
 */
import { spawnSync } from 'node:child_process'
import {
  appendFileSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { readFlags, takeArguments } from './flags.mjs'
import { withoutGit } from './rules-tree.mjs'
import { besideOf, everySpec } from './spec-files.mjs'

const root = resolve(import.meta.dirname, '..')
const PLAN = 'mutation-plan.json'

export const SHARDS = 6
/** Seconds of estimated work a shard takes on, and the most one job of a spec may be. */
export const BUDGET = 25 * 60
// Leave room for a second large job on any shard, including its green baseline.
export const CHUNK = BUDGET / 2
/** A shard stops itself here, inside the job's `timeout-minutes`, and names what it did not run. */
const DEADLINE = 33 * 60
/** A shard is not opened for less than this: each costs an install. */
const WORTH_A_SHARD = 8 * 60

const posix = path => path.split(sep).join('/')

// Seconds per start on Actions, including the green run. The bundle suite
// took 1,579 s for 28 starts and exceeded the 1,980 s deadline on a slower run.
const measured = new Map([
  // These suites were still running at 1,718 s and 1,920 s respectively
  // when their shards stopped them. Split them before packing the shard.
  ['scripts/test/publishedBuild.test.ts', 90],
  ['packages/metakit/test/pairs-conformance.test.ts', 100],
  ['scripts/test/metakitBudgets.test.ts', 90],
  ['packages/guard/test/torture-rules.test.ts', 210],
  ['packages/remote-drizzle/test/columnUse.test.ts', 90],
  ['packages/metakit/test/kept-laws.test.ts', 75],
  ['packages/metakit/test/conformance.test.ts', 90],
  ['packages/metakit/test/transition-conformance.test.ts', 100],
  ['packages/metakit/test/item3-soundness.test.ts', 90],
  ['packages/metakit/test/loadable-vite.test.ts', 32],
  ['packages/metakit/test/option-takers.test.ts', 26],
  ['packages/metakit/test/place-before.test.ts', 16],
  ['packages/metakit/test/secret-lookalikes.test.ts', 13],
])

const secondsFor = test => {
  if (measured.has(test)) return measured.get(test)
  if (/(?:^|\/)torture-[^/]*\.test\.ts$/.test(test)) return 120
  if (test.endsWith('.e2e.ts')) return 60
  if (test.includes('.browser.')) return 30
  return 12
}

/** A Vitest start runs its files in parallel. Reserve at least the slowest file's time. */
export const secondsOf = tests => Math.max(12, ...tests.map(secondsFor))

/** One start per mutation, and one unmutated per distinct list of tests. */
export const costOf = mutations =>
  [
    ...mutations,
    ...new Map(mutations.map(mutation => [JSON.stringify(mutation.tests), mutation])).values(),
  ].reduce((sum, { tests }) => sum + secondsOf(tests), 0)

const needsBrowser = mutations =>
  mutations.some(({ tests }) =>
    tests.some(
      test =>
        /\.(?:browser\.test|e2e)\.ts$/.test(test) ||
        // The unit tests that launch Chromium themselves (`playwrightUnitTests`).
        /(?:mixins-data-grid\/test\/branded|plus\/test\/playwright)\.test\.ts$/.test(test),
    ),
  )

/** A spec as data: its mutations with the files they edit and the tests they name, from the root. */
export const readSpec = async (path, from = root) => {
  const absolute = resolve(from, path)
  const { default: mutations } = await import(pathToFileURL(absolute).href)
  const rooted = file => posix(relative(from, resolve(dirname(absolute), file)))
  return {
    path,
    helpers: besideOf(absolute).map(rooted),
    mutations: mutations.map(({ name, edits, tests }) => ({
      name,
      edits: edits.map(edit => rooted(edit.file)),
      tests,
    })),
  }
}

const REASONS = [
  'asked for',
  'the spec changed',
  'an edited file changed',
  'a named test changed',
  'owed by an earlier run',
]

/** The specs `changed`, `asked` or `owed` reach, the most directly reached first. */
export const reached = (specs, changed, asked = [], owed = []) => {
  const touched = new Set(changed)
  // A test may be named as a Vitest filter that is a folder.
  const under = test => touched.has(test) || changed.some(file => file.startsWith(`${test}/`))
  return specs
    .flatMap(spec => {
      const rank = asked.includes(spec.path)
        ? 0
        : [spec.path, ...spec.helpers].some(file => touched.has(file))
          ? 1
          : spec.mutations.some(({ edits }) => edits.some(file => touched.has(file)))
            ? 2
            : spec.mutations.some(({ tests }) => tests.some(under))
              ? 3
              : owed.includes(spec.path)
                ? 4
                : undefined
      return rank === undefined ? [] : [{ ...spec, rank, why: REASONS[rank] }]
    })
    .sort(
      (a, b) =>
        a.rank - b.rank || costOf(a.mutations) - costOf(b.mutations) || (a.path < b.path ? -1 : 1),
    )
}

/** A spec as jobs of at most `most` seconds each; a part names its mutations for `--only`. */
export const jobsOf = (spec, most = CHUNK) => {
  const job = (mutations, only) => ({
    spec: spec.path,
    why: spec.why,
    count: mutations.length,
    cost: costOf(mutations),
    browser: needsBrowser(mutations),
    ...(only && { only: [...new Set(mutations.map(mutation => mutation.name))] }),
  })
  if (costOf(spec.mutations) <= most) return [job(spec.mutations, false)]
  const parts = [[]]
  for (const mutation of spec.mutations) {
    const part = parts.at(-1)
    if (part.length > 0 && costOf([...part, mutation]) > most) parts.push([mutation])
    else part.push(mutation)
  }
  return parts.map(part => job(part, true))
}

/** `jobs` over `count` shards, the biggest first, each to the least loaded. */
const pack = (jobs, count) => {
  const shards = Array.from({ length: count }, () => ({ load: 0, jobs: [] }))
  for (const job of [...jobs].sort((a, b) => b.cost - a.cost)) {
    const least = shards.reduce((best, shard) => (shard.load < best.load ? shard : best))
    least.load += job.cost
    least.jobs.push(job)
  }
  return shards
}

const heaviest = shards => Math.max(0, ...shards.map(shard => shard.load))

/**
 * Admit whole specs in preference order. A partial pass earns no credit
 * in owedIn, so scheduling just the tail repeats that work on the next push.
 */
export const deal = (specs, { shards = SHARDS, budget = BUDGET, chunk = CHUNK } = {}) => {
  const taken = []
  const left = []
  for (const spec of specs) {
    const jobs = jobsOf(spec, chunk)
    if (heaviest(pack([...taken, ...jobs], shards)) <= budget) taken.push(...jobs)
    else left.push(...jobs)
  }
  if (taken.length === 0) return { shards: [], left }
  const total = taken.reduce((sum, job) => sum + job.cost, 0)
  let count = Math.min(shards, taken.length, Math.ceil(total / WORTH_A_SHARD))
  while (count < shards && heaviest(pack(taken, count)) > budget) count++
  // Cost decides placement. Under the deadline each shard spends its time on requests first.
  const packed = pack(taken, count)
  const rank = new Map(specs.map(spec => [spec.path, spec.rank]))
  for (const shard of packed) shard.jobs.sort((a, b) => rank.get(a.spec) - rank.get(b.spec))
  return { shards: packed, left }
}

/**
 * The specs the `Mutate: <path>` lines of commit messages ask for. A message is
 * anyone's text: only a path that is a spec of the list is taken, and `refused`
 * counts the rest without repeating them.
 */
export const askedIn = (messages, specs) => {
  const lines = [...messages.matchAll(/^Mutate:[ \t]*(.*?)[ \t\r]*$/gm)].map(([, path]) => path)
  const asked = [...new Set(lines.filter(path => specs.includes(path)))]
  return { asked, refused: lines.filter(path => !specs.includes(path)).length }
}

const PLAN_JOB = 'mutation plan'
const NOTHING_STEP = 'Nothing to run'
const RUN_STEP = 'Run the specs'
const concluded = step => step?.conclusion === 'success' || step?.conclusion === 'failure'

/**
 * Whether a run's mutations ended, by its jobs: it planned nothing, or every
 * shard's run step finished, green or red. A cancelled step did not.
 */
export const ended = jobs => {
  const step = (job, name) => job.steps?.find(each => each.name === name)
  if (jobs.some(job => job.name === PLAN_JOB && concluded(step(job, NOTHING_STEP)))) return true
  const shards = jobs.filter(job => job.name.startsWith('mutations ('))
  return shards.length > 0 && shards.every(job => concluded(step(job, RUN_STEP)))
}

/**
 * The specs still owed by a run, from the records it kept: its plan's count of
 * jobs for each spec, and the specs its shards passed, one for each job.
 */
export const owedIn = records => {
  const jobs = records.flatMap(record => Object.entries(record.specs ?? {}))
  const passed = records.flatMap(record => record.passed ?? [])
  return jobs
    .filter(([spec, count]) => passed.filter(each => each === spec).length < count)
    .map(([spec]) => spec)
}

/** The newest earlier run, behind `head`, whose mutations ended. */
export const lastEnded = ({ runs, head, runId, ancestor, jobs }) =>
  [...runs]
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .find(
      run =>
        String(run.id) !== String(runId) &&
        run.head_sha !== head &&
        ancestor(run.head_sha) &&
        ended(jobs(run.id)),
    )

const git = (args, from, env) => {
  const result = spawnSync('git', args, {
    cwd: from,
    env,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed:\n${result.stderr}`)
  return result.stdout
}

const gitSays = args => spawnSync('git', args, { cwd: root }).status === 0

const api = (path, query) => {
  const fields = Object.entries(query).flatMap(([key, value]) => ['-f', `${key}=${value}`])
  const result = spawnSync('gh', ['api', '-X', 'GET', path, ...fields], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  if (result.status !== 0) throw new Error(`gh api ${path} failed:\n${result.stderr}`)
  return JSON.parse(result.stdout)
}

/** The runs of a workflow on `branch`; none where GitHub does not know the workflow yet. */
const runsOf = (repo, workflow, branch) => {
  try {
    return api(`${repo}/workflows/${workflow}/runs`, { branch, per_page: 100 }).workflow_runs
  } catch (error) {
    if (error.message.includes('HTTP 404')) return []
    throw error
  }
}

/**
 * The base of the range, how it was chosen, and the run it came from. A failed
 * read of the API throws: a run planned on a guess would count as ended, and what
 * the earlier one owes would be forgotten.
 */
const baseOfEvent = head => {
  const { BEFORE_SHA, BASE_SHA, BRANCH, GITHUB_REPOSITORY, GITHUB_RUN_ID } = process.env
  const commit = rev => !!rev && gitSays(['cat-file', '-e', `${rev}^{commit}`])
  if (BRANCH && GITHUB_REPOSITORY) {
    const repo = `repos/${GITHUB_REPOSITORY}/actions`
    // ci.yml held these jobs, and answers until a run of mutations.yml has ended.
    for (const workflow of ['mutations.yml', 'ci.yml']) {
      const runs = runsOf(repo, workflow, BRANCH)
      const run = lastEnded({
        runs,
        head,
        runId: GITHUB_RUN_ID,
        ancestor: rev => commit(rev) && gitSays(['merge-base', '--is-ancestor', rev, head]),
        jobs: id => api(`${repo}/runs/${id}/jobs`, { per_page: 100 }).jobs,
      })
      if (run)
        return {
          base: run.head_sha,
          run: run.id,
          how: 'the last commit of this branch whose mutations ended',
        }
    }
  }
  if (commit(BEFORE_SHA)) return { base: BEFORE_SHA, how: `the commit before this push` }
  if (commit(BASE_SHA)) return { base: BASE_SHA, how: `the pull request's base` }
  return { base: `${head}~1`, how: `the head's parent` }
}

/**
 * What run `id` still owes, from its artifacts. It throws where they are there and
 * cannot be read, which fails the plan: a run planned without them would forget.
 */
const owedBy = id => {
  const repo = process.env['GITHUB_REPOSITORY']
  const { artifacts } = api(`repos/${repo}/actions/runs/${id}/artifacts`, { per_page: 100 })
  if (!artifacts.some(each => each.name === 'mutation-plan' && !each.expired)) return []
  const dir = mkdtempSync(join(tmpdir(), 'mutation-records-'))
  try {
    const result = spawnSync(
      'gh',
      ['run', 'download', String(id), '--repo', repo, '--pattern', 'mutation-*', '--dir', dir],
      { encoding: 'utf8' },
    )
    if (result.status !== 0) throw new Error(`gh run download ${id} failed:\n${result.stderr}`)
    return owedIn(
      readdirSync(dir, { recursive: true })
        .filter(file => file.endsWith('.json'))
        .map(file => JSON.parse(readFileSync(join(dir, file), 'utf8'))),
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const summary = text => {
  console.log(text)
  const file = process.env['GITHUB_STEP_SUMMARY']
  if (file) appendFileSync(file, `${text}\n`)
}

const minutes = seconds => `${(seconds / 60).toFixed(1)} min`
const named = job =>
  `\`${job.spec}\`${job.only ? ` (part: ${job.count} mutations)` : ''}, ${job.why}`

/** The plan of the range from `base` to `head`, read from the tree as checked out. */
export const planOf = async ({ base, head, owed = [] }, from = root) => {
  const env = from === root ? process.env : withoutGit(process.env)
  const paths = everySpec(from, env)
  const changed = git(['diff', '--name-only', '--no-renames', '-z', `${base}...${head}`], from, env)
    .split('\0')
    .filter(Boolean)
  const { asked, refused } = askedIn(
    git(['log', '--format=%B', `${base}..${head}`], from, env),
    paths,
  )
  const specs = await Promise.all(paths.map(path => readSpec(path, from)))
  const found = reached(specs, changed, asked, owed)
  const { shards, left } = deal(found)
  // How many jobs each spec is, run or left: it is owed until that many have passed.
  const jobs = Object.fromEntries(found.map(spec => [spec.path, jobsOf(spec).length]))
  return { found, refused, shards, left, record: { specs: jobs } }
}

const plan = async flags => {
  const head = flags.head ?? process.env['HEAD_SHA'] ?? 'HEAD'
  const { base, how, run } = flags.base ? { base: flags.base, how: 'as asked' } : baseOfEvent(head)
  const owed = run === undefined ? [] : owedBy(run)
  const { found, refused, shards, left, record } = await planOf({ base, head, owed })

  summary(`### Mutations: ${found.length} specs reached by \`${base}...${head}\``)
  summary(`The base is ${how}.`)
  shards.forEach((shard, at) => {
    summary(`\nShard ${at + 1} of ${shards.length}, about ${minutes(shard.load)}:`)
    for (const job of shard.jobs) summary(`- ${named(job)}, ${minutes(job.cost)}`)
  })
  if (left.length > 0) {
    summary(`\n**Not run: ${left.length} did not fit.** The next run owes them.`)
    for (const job of left) summary(`- ${named(job)}, ${job.count} mutations`)
  }
  if (refused > 0) summary(`\n${refused} \`Mutate:\` lines name no spec and were ignored.`)

  writeFileSync(
    join(root, PLAN),
    JSON.stringify({ ...record, shards: shards.map(shard => shard.jobs) }),
  )
  const matrix = shards.map((shard, at) => ({
    shard: at + 1,
    of: shards.length,
    browser: shard.jobs.some(job => job.browser),
  }))
  const output = process.env['GITHUB_OUTPUT']
  if (output) appendFileSync(output, `shards=${JSON.stringify(matrix)}\n`)
  return 0
}

/** One line a spec, of what `pnpm mutate` printed and its exit status. */
export const verdictOf = ({ status, output }) => {
  if (status === 0) return { ok: true, say: 'as expected' }
  const lines = output.split('\n')
  const wrong = lines.filter(line => line.startsWith('FAIL '))
  // A refusal to run says why on the lines after its own.
  const refused = lines.findIndex(line => line.startsWith('pnpm mutate:'))
  const say =
    wrong.length > 0
      ? wrong.map(line => line.slice(5).trim()).join('; ')
      : refused < 0
        ? `did not finish (exit ${status})`
        : lines.slice(refused, refused + 2).join(' ')
  return { ok: false, say }
}

/**
 * Runs each job with `pnpm mutate`, past a failing one, until `deadline`.
 * `start` runs one and gives its exit status and output.
 */
export const runJobs = (jobs, start, { deadline = DEADLINE, now = () => Date.now() } = {}) => {
  const began = now()
  return jobs.map(job => {
    const rest = deadline * 1000 - (now() - began)
    if (rest <= 0) return { job, ok: false, say: 'not run: the shard was out of time' }
    return { job, ...verdictOf(start(job, rest)) }
  })
}

const startMutate = (job, timeout) => {
  console.log(`\n== ${job.spec}`)
  const result = spawnSync(
    process.execPath,
    [
      join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs'),
      'scripts/mutate.mjs',
      ...(job.only ?? []).map(name => `--only=${name}`),
      job.spec,
    ],
    {
      cwd: root,
      encoding: 'utf8',
      timeout,
      maxBuffer: 256 * 1024 * 1024,
      // With `CI` set the root config leaves out the builds, the budgets and the
      // Playwright tests, and a spec naming one would find no test.
      env: { ...process.env, CI: undefined },
    },
  )
  const output = `${result.stdout}${result.stderr}`
  console.log(output)
  return { status: result.status ?? 'stopped', output }
}

const run = shard => {
  const jobs = JSON.parse(readFileSync(join(root, PLAN), 'utf8')).shards[shard - 1]
  if (jobs === undefined) throw new Error(`the plan has no shard ${shard}`)
  const results = runJobs(jobs, startMutate)
  writeFileSync(
    join(root, `mutation-passed-${shard}.json`),
    JSON.stringify({ passed: results.filter(result => result.ok).map(result => result.job.spec) }),
  )
  summary(`### Mutations, shard ${shard}`)
  for (const { job, ok, say } of results)
    summary(`- ${ok ? 'ok' : '**FAIL**'} ${named(job)}: ${say}`)
  return results.every(result => result.ok) ? 0 : 1
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { flags, names } = takeArguments('mutation-ci', args =>
    readFlags(args, { base: 'value', head: 'value' }, { least: 1, most: 2 }),
  )
  const [command, shard] = names
  if (command === 'plan' && shard === undefined) process.exit(await plan(flags))
  if (command === 'run' && Number.isInteger(Number(shard))) process.exit(run(Number(shard)))
  console.error('usage: mutation-ci plan [--base <rev>] [--head <rev>] | run <shard>')
  process.exit(2)
}
