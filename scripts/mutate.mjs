/**
 * `pnpm mutate <spec>...`: checks that the tests named for each declared
 * mutation fail when it is applied. A spec is a module next to the tests
 * (`test/<area>.mutations.ts`) whose default export lists mutations:
 *
 *   { name, edits: [{ file, find, replace, all? }], tests: [paths], survives?, endless? }
 *
 * `file` is relative to the spec; `tests` are Vitest filters from the repo
 * root. Each `find` must occur exactly once in its file (every time with
 * `all`), must change it, and must leave a file that parses and declares or
 * imports what it names (`mutation-names.mjs`). The tests run once unmutated
 * first, and must pass. Each mutation is applied in memory by `mutation-plugin.mjs`, which
 * every test run loads, never to the file, so a crash leaves nothing mutated.
 *
 * A mutation is killed when a test fails with the same tests collected,
 * survived when every test passes, timed out when nothing failed but a time
 * limit, invalid when the run broke otherwise (a module that no longer loads,
 * a different collection), not applied when no module it edits was loaded, and
 * cut off when the run was ended from outside before it could report, which
 * says nothing of the mutation.
 * A time limit says as much of a loaded machine as of the mutation, so a run
 * that failed by nothing else runs once more with one worker and a longer limit,
 * and is judged by that. A run that does not finish in ten times the clean run
 * (at least two minutes) is stopped, since Vitest cannot time out code that
 * loops without yielding. Anything but killed fails the run, except a mutation
 * that says why it survives (`survives: 'reason'`) or why the code it
 * makes never returns (`endless: 'reason'`).
 * `--only <name>` runs one mutation; repeat the flag for several (one
 * Vitest start each, baselines shared; names contain commas, so no list). `--check` runs nothing: it checks every
 * spec's anchors, names and tests (or those of the specs named) and lists every
 * problem, which CI does, since the mutations themselves are too slow to. It
 * does not show that a mutation tests anything: an import of a name its module
 * does not export, a value of the wrong type and a throw as the module loads
 * are not seen, and only a run says `invalid` or `survived`.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readFlags, takeArguments } from './flags.mjs'
import { brokenBy } from './mutation-names.mjs'
import { everySpec, namesAny, textOf } from './spec-files.mjs'

const root = resolve(import.meta.dirname, '..')
// One directory per run, so two runs at once do not read each other's reports.
const work = join(root, '.tsbuild', 'mutate', String(process.pid))

const fail = message => {
  console.error(`pnpm mutate: ${message}`)
  rmSync(work, { recursive: true, force: true })
  process.exit(2)
}

/**
 * A spec's mutations, checked against their files and tests before anything
 * runs, with every problem found rather than the first.
 */
const load = async path => {
  const absolute = resolve(path)
  const problems = []
  const { default: mutations } = await import(pathToFileURL(absolute).href)
  const text = textOf(absolute)
  if (!Array.isArray(mutations) || mutations.length === 0) {
    return { mutations: [], problems: [`${path} exports no mutations`] }
  }
  const checked = mutations.map(mutation => {
    const { name, edits, tests, survives, endless } = mutation ?? {}
    const where = `${path}: ${typeof name === 'string' ? name : '(unnamed)'}`
    if (typeof name !== 'string' || name === '') problems.push(`${where}: a mutation needs a name`)
    if (
      !Array.isArray(tests) ||
      tests.length === 0 ||
      !tests.every(test => typeof test === 'string')
    ) {
      problems.push(`${where}: name the tests that should fail`)
    } else {
      // A test file renamed away leaves the mutation nothing to fail.
      for (const test of tests)
        if (!existsSync(resolve(root, test)))
          problems.push(`${where}: the test ${test} does not exist`)
    }
    if (survives !== undefined && (typeof survives !== 'string' || survives === '')) {
      problems.push(`${where}: say why it survives`)
    }
    if (endless !== undefined && (typeof endless !== 'string' || endless === ''))
      problems.push(`${where}: say why the code never returns`)
    if (survives !== undefined && endless !== undefined)
      problems.push(`${where}: it survives or it never returns, not both`)
    if (!Array.isArray(edits) || edits.length === 0) {
      problems.push(`${where}: no edits`)
      return { name, edits: [], tests, survives, endless }
    }
    const applied = edits.flatMap(edit => {
      const { file, find, replace, all = false } = edit ?? {}
      if (typeof file !== 'string' || typeof find !== 'string' || typeof replace !== 'string') {
        problems.push(`${where}: an edit needs a file, a find and a replace`)
        return []
      }
      const target = resolve(dirname(absolute), file)
      if (!existsSync(target)) {
        problems.push(`${where}: ${file} does not exist`)
        return []
      }
      if (!namesAny([file])(text))
        problems.push(
          `${where}: spell ${file} whole, or the gate cannot tell that a change to it reaches this spec`,
        )
      const source = readFileSync(target, 'utf8')
      const count = source.split(find).length - 1
      if (count === 0)
        problems.push(`${where}: the anchor is not in ${file}: ${JSON.stringify(find)}`)
      if (count > 1 && !all)
        problems.push(
          `${where}: the anchor occurs ${count} times in ${file}; pass all: true or narrow it`,
        )
      if (find === replace) problems.push(`${where}: the edit changes nothing`)
      return [{ file: target, find, replace, all }]
    })
    if (applied.length === edits.length)
      for (const [target, made] of Map.groupBy(applied, edit => edit.file))
        for (const fault of brokenBy(target, readFileSync(target, 'utf8'), made))
          problems.push(
            `${where}: the edited ${basename(target)} ${fault}, so its tests fail whatever they check`,
          )
    return { name, edits: applied, tests, survives, endless }
  })
  return { mutations: checked, problems }
}

// A URL, so a space in the path does not split the option.
const childHook = pathToFileURL(join(root, 'scripts', 'mutation-child.mjs')).href

const vitestBin = join(root, 'node_modules', 'vitest', 'vitest.mjs')

/** Narrow Vitest to the project(s) matching `tests` so unit mutations never boot Chromium. */
const projectsFor = tests => {
  const projects = new Set()
  for (const test of tests) {
    if (test.endsWith('.e2e.ts')) return []
    if (test.includes('.touch.browser.')) projects.add('browser-touch')
    else if (test.includes('.browser.')) projects.add('browser')
    else if (test.startsWith('examples/foldkit/domains/')) projects.add('foldkit-domains')
    else projects.add('unit')
  }
  return [...projects].flatMap(name => ['--project', name])
}

/** For a run whose only failures were time limits: none beside it, and six times Vitest's own limit for a test. */
const PATIENT = ['--maxWorkers=1', '--testTimeout=30000', '--hookTimeout=30000']

/** A failure's message without its stack, cut to what a line of a log can hold. */
const saidBy = message => message.split(/\n\s+at /)[0].slice(0, 600)

const isTimeLimit = message => /^(?:\w*Error: )?(?:Test|Hook) timed out in \d+ms/.test(message)

/**
 * One Vitest run of `tests`, with the JSON report it wrote. Without the module
 * cache: Vitest 5 keeps transformed modules on disk, keyed without the edits,
 * so a run would reuse another's transform and never call the plugin.
 */
const run = (tests, env, timeout, flags = []) => {
  mkdirSync(work, { recursive: true })
  const report = join(work, 'report.json')
  rmSync(report, { force: true })
  const started = Date.now()
  const result = spawnSync(
    process.execPath,
    [
      vitestBin,
      'run',
      ...projectsFor(tests),
      ...tests,
      ...flags,
      '--fsModuleCache=false',
      '--reporter=json',
      // The JSON report says nothing of an error outside a test; this one does.
      '--reporter=default',
      `--outputFile=${report}`,
    ],
    {
      cwd: root,
      env: { ...process.env, ...env },
      encoding: 'utf8',
      timeout,
      killSignal: 'SIGKILL',
      // A run that loops forever can print without end; keep the report, not the output.
      maxBuffer: 64 * 1024 * 1024,
    },
  )
  const json = existsSync(report) ? JSON.parse(readFileSync(report, 'utf8')) : undefined
  const suites = json?.testResults ?? []
  const cases = suites.flatMap(suite => suite.assertionResults)
  // A hook that fails is said of its file, and its tests as not run.
  const messages = [
    ...cases.flatMap(test => (test.status === 'failed' ? test.failureMessages : [])),
    ...suites.flatMap(({ status, message }) => (status === 'failed' && message ? [message] : [])),
  ]
  const faults = [
    ...cases.flatMap(test =>
      test.status === 'failed'
        ? [`${test.fullName}: ${saidBy(test.failureMessages[0] ?? '')}`]
        : [],
    ),
    ...suites.flatMap(({ name, status, message }) =>
      status === 'failed' && message ? [`${relative(root, name)}: ${saidBy(message)}`] : [],
    ),
  ]
  return {
    faults,
    stopped: result.error?.code === 'ETIMEDOUT',
    // Vitest writes its report last, whatever failed.
    unreported: json === undefined,
    byTimeOnly: messages.length > 0 && messages.every(isTimeLimit),
    duration: Date.now() - started,
    status: result.status,
    output: `${result.stdout}${result.stderr}`,
    collected: new Set(cases.map(test => test.fullName)),
    failed: cases.filter(test => test.status === 'failed').map(test => test.fullName),
  }
}

const sameSet = (a, b) => a.size === b.size && [...a].every(item => b.has(item))

/** What a mutated run says of the mutation, against the run without it. */
const outcomeOf = (edits, applied, result, baseline) => {
  if (result.unreported && !result.stopped) return 'cut off'
  if (applied.size < edits.length) return 'not applied'
  if (result.stopped) return 'timed out'
  // A different collection is a module that broke, not a test that caught it.
  if (!sameSet(result.collected, baseline.collected)) return 'invalid'
  if (result.byTimeOnly) return 'timed out'
  if (result.failed.length > 0) return 'killed'
  return result.status === 0 ? 'survived' : 'invalid'
}

/** What a run that judged nothing says: what failed, or `otherwise`, then the end of its output. */
const saidOf = ({ faults, output }, otherwise, tail) =>
  [...(faults.length > 0 ? faults.slice(0, 10) : [otherwise]), output.slice(-tail)].join('\n')

/** Why the line says what it says: which test killed it, or why it may survive. */
const reasonOf = ({ mutation, outcome, failed }) => {
  if (outcome === 'timed out')
    return mutation.endless === undefined
      ? 'and nothing else failed: say why the code never returns (`endless`), or test what it gives'
      : `as declared: ${mutation.endless}`
  if (outcome === 'killed')
    return `by ${failed[0]}${failed.length > 1 ? ` and ${failed.length - 1} more` : ''}`
  if (outcome === 'survived' && mutation.survives !== undefined)
    return `as declared: ${mutation.survives}`
  return ''
}

// `--only` is repeatable, never a comma list: mutation names contain commas.
const { flags, names: named } = takeArguments('pnpm mutate', args =>
  readFlags(args, { only: 'values', check: 'switch' }),
)
const { only = [], check: checkOnly = false } = flags
if (checkOnly && only.length > 0)
  fail('--check reads every mutation of a spec and --only picks some: pass one or the other')

// `--check`: every anchor and test of every spec (or of those named), and no
// test run, so a spec whose code moved under it says so before anyone needs it.
if (checkOnly) {
  const specs = named.length === 0 ? everySpec(root) : named
  const loaded = await Promise.all(specs.map(load))
  const problems = loaded.flatMap(spec => spec.problems)
  for (const problem of problems) console.error(`pnpm mutate: ${problem}`)
  const count = loaded.reduce((sum, spec) => sum + spec.mutations.length, 0)
  console.log(
    problems.length === 0
      ? `${specs.length} specs, ${count} mutations: every anchor and test found`
      : `\n${problems.length} problems in ${specs.length} specs`,
  )
  process.exit(problems.length === 0 ? 0 : 1)
}

if (named.length === 0) fail('name a spec: pnpm mutate <path/to/area.mutations.ts>')
const loaded = await Promise.all(named.map(load))
const [problem] = loaded.flatMap(spec => spec.problems)
if (problem !== undefined) fail(problem)
const everyMutation = loaded.flatMap(spec => spec.mutations)
const missing = only.filter(name => !everyMutation.some(m => m.name === name))
if (missing.length > 0) fail(`no mutation named ${missing.join(', ')}`)
const mutations = everyMutation.filter(m => only.length === 0 || only.includes(m.name))

// A mutation killed by a test that was already red proves nothing.
const baselines = new Map()
for (const tests of new Set(mutations.map(m => JSON.stringify(m.tests)))) {
  const once = run(JSON.parse(tests), {})
  const flags = once.byTimeOnly ? PATIENT : []
  const baseline = once.byTimeOnly ? run(JSON.parse(tests), {}, undefined, flags) : once
  if (baseline.status !== 0 || baseline.collected.size === 0) {
    const counts = baseline.unreported
      ? `the run was cut off before it could report, exit ${baseline.status}`
      : `no test failed; ${baseline.collected.size} collected, exit ${baseline.status}`
    fail(`the tests do not pass unmutated (${tests}):\n${saidOf(baseline, counts, 4000)}`)
  }
  baselines.set(tests, { ...baseline, flags })
}

const results = mutations.map(mutation => {
  const marker = join(work, 'applied.txt')
  rmSync(marker, { force: true })
  const baseline = baselines.get(JSON.stringify(mutation.tests))
  // Generous, so a loaded machine is not read as a hang: ten times the clean
  // run, and never under two minutes.
  const timeout = Math.max(120_000, baseline.duration * 10)
  const env = {
    FOLDKIT_MUTATION: JSON.stringify(mutation.edits),
    FOLDKIT_MUTATION_MARKER: marker,
    NODE_OPTIONS: `${process.env['NODE_OPTIONS'] ?? ''} --import=${childHook}`.trim(),
  }
  const once = run(mutation.tests, env, timeout, baseline.flags)
  const result =
    once.byTimeOnly && baseline.flags !== PATIENT
      ? run(mutation.tests, env, timeout, PATIENT)
      : once
  const applied = existsSync(marker)
    ? new Set(readFileSync(marker, 'utf8').split('\n').filter(Boolean))
    : new Set()
  const outcome = outcomeOf(mutation.edits, applied, result, baseline)
  const declared =
    mutation.survives !== undefined
      ? 'survived'
      : mutation.endless !== undefined
        ? 'timed out'
        : 'killed'
  const expected = outcome === declared
  return {
    mutation,
    outcome,
    expected,
    failed: result.failed,
    faults: result.faults,
    output: result.output,
  }
})

for (const result of results) {
  const mark = result.expected ? 'ok  ' : 'FAIL'
  console.log(`${mark} ${result.mutation.name}: ${result.outcome} ${reasonOf(result)}`.trimEnd())
}
const unexpected = results.filter(result => !result.expected)
for (const result of unexpected.filter(r => ['invalid', 'cut off'].includes(r.outcome))) {
  const said = saidOf(result, 'no test failed, and the run broke', 1500)
  console.log(`\n${result.mutation.name} (${result.outcome}):\n${said}`)
}
console.log(`\n${results.length - unexpected.length} of ${results.length} as expected`)
rmSync(work, { recursive: true, force: true })
process.exit(unexpected.length === 0 ? 0 : 1)
