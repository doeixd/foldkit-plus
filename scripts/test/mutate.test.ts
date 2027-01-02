// @vitest-environment node
/**
 * `pnpm mutate` on a fixture: it refuses a spec it cannot apply before
 * running anything, refuses a red baseline, and sorts each mutation into
 * killed, survived, timed out, invalid, not applied or cut off, without touching the file.
 */
import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, expect, test } from 'vitest'
import { brokenBy } from '../mutation-names.mjs'

const root = resolve(import.meta.dirname, '../..')
const fixture = (file: string) =>
  resolve(import.meta.dirname, 'fixture', file)
    .split('\\')
    .join('/')
const sum = fixture('sum.ts')
const tests = ['scripts/test/fixture/sum.test.ts']
const directory = mkdtempSync(join(tmpdir(), 'foldkit-mutate-'))
afterAll(() => rmSync(directory, { recursive: true, force: true }))

/** Runs the runner over a spec of `mutations`; its exit status and what it printed. */
const mutate = (
  name: string,
  mutations: ReadonlyArray<unknown>,
  env: Record<string, string> = {},
  flags: ReadonlyArray<string> = [],
): Promise<{ readonly status: number | null; readonly output: string }> => {
  const spec = join(directory, `${name}.mutations.mjs`)
  writeFileSync(spec, `export default ${JSON.stringify(mutations)}\n`)
  // Fixture specs are plain `.mjs`, so invoke Node directly instead of `pnpm exec tsx`.
  return new Promise(done => {
    execFile(
      process.execPath,
      ['scripts/mutate.mjs', ...flags, spec],
      { cwd: root, env: { ...process.env, ...env }, encoding: 'utf8' },
      (error, stdout, stderr) => {
        const status = error === null ? 0 : typeof error.code === 'number' ? error.code : null
        done({ status, output: `${stdout}${stderr}` })
      },
    )
  })
}
const edit = (find: string, replace: string, file = sum) => ({ file, find, replace })

test.concurrent.each([
  ['an anchor that is not there', edit('a * b', 'a - b'), /the anchor is not in/],
  ['an edit that changes nothing', edit('a + b', 'a + b'), /changes nothing/],
  ['a file that does not exist', edit('a + b', 'a - b', fixture('gone.ts')), /does not exist/],
])(
  'refuses %s before running anything',
  async (_, wrong, message) => {
    const { status, output } = await mutate(`refused-${Math.random().toString(36).slice(2)}`, [
      { name: 'wrong', edits: [wrong], tests },
    ])
    expect(status).toBe(2)
    expect(output).toMatch(message)
    expect(output).not.toMatch(/as expected/)
  },
  60_000,
)

test.concurrent('refuses a file the spec does not spell, which the gate could not find it by', async () => {
  const spec = join(directory, 'pieces.mutations.mjs')
  const file = JSON.stringify(sum).replace('sum.ts', 'su" + "m.ts')
  writeFileSync(
    spec,
    `export default [{ name: 'flip', edits: [{ file: ${file}, find: 'a + b', replace: 'a - b' }], tests: ['scripts/test/mutate.test.ts'] }]\n`,
  )
  const output = await new Promise<string>(done => {
    execFile(
      process.execPath,
      ['scripts/mutate.mjs', '--check', spec],
      { cwd: root, encoding: 'utf8' },
      (_, stdout, stderr) => done(stdout + stderr),
    )
  })
  expect(output).toMatch(/flip: spell .*sum\.ts whole/)
  expect(output).toMatch(/1 problems in 1 specs/)
}, 60_000)

test.concurrent('refuses an anchor found twice unless told to take every one', async () => {
  const twice = edit('a', 'c')
  const { status, output } = await mutate('twice', [{ name: 'twice', edits: [twice], tests }])
  expect(status).toBe(2)
  expect(output).toMatch(/occurs \d+ times/)
}, 60_000)

const held = `import { type Kind, scale } from './scale.js'
export const area = (wide: number, high: number): number => {
  const whole = wide * high * ('flat' === kindOf ? 1 : 0)
  return scale(whole)
}
const kindOf = 'round'
export class Box { fits = (kind: Kind) => kind.name }
`
test.each<
  readonly [
    says: string,
    fault: string | undefined,
    edits: ReadonlyArray<readonly [string, string]>,
  ]
>([
  ['a name from nowhere', 'names gauge', [['scale(whole)', 'gauge(whole)']]],
  ['a name in a shorthand', 'names gauge', [['scale(whole)', 'scale({ gauge })']]],
  ['a name in a template', 'names gauge', [['scale(whole)', '`${gauge}`']]],
  [
    'a name exported',
    'names gauge',
    [
      ['  return', 'return'],
      ['.name }\n', '.name }\nexport { gauge }\n'],
    ],
  ],
  ['an import taken out', 'names scale', [['Kind, scale', 'Kind']]],
  ['a name said in a string it takes the place of', 'names flat', [["('flat' ===", '(flat ===']]],
  [
    'a value taken out',
    'names whole',
    [["  const whole = wide * high * ('flat' === kindOf ? 1 : 0)\n", '']],
  ],
  ['a value read outside its scope', 'names whole', [['=> kind.name', '=> whole']]],
  ['a type read as a value', 'names Kind', [['scale(whole)', 'scale(Kind)']]],
  ['text that does not parse', 'does not parse', [['scale(whole)', 'scale(whole']]],
  ['another name it holds', undefined, [['scale(whole)', 'scale(high)']]],
  [
    'a value it brings along',
    undefined,
    [
      ['  return', '  const gauge = high\n  return'],
      ['(whole)', '(gauge)'],
    ],
  ],
  ['a member by a new name', undefined, [['kind.name', 'kind.gauge']]],
  ['a type by a new name', undefined, [['wide: number', 'wide: Gauge']]],
  ['a global of Node', undefined, [['scale(whole)', 'scale(Math.abs(whole))']]],
  ['a function of a page', undefined, [['scale(whole)', 'scale(getComputedStyle(whole))']]],
  ['a class of a page', undefined, [['whole)', 'whole instanceof Text)']]],
  ['a variable of a page, a likelier slip', 'names parent', [['scale(whole)', 'scale(parent)']]],
])('says of a mutated file whether it can run: %s', (_, fault, edits) => {
  const found = brokenBy(
    'area.ts',
    held,
    edits.map(([find, replace]) => ({ file: 'area.ts', find, replace, all: false })),
  )
  expect(edits.every(([find]) => held.split(find).length === 2)).toBe(true)
  expect(found).toHaveLength(fault === undefined ? 0 : 1)
  if (fault !== undefined) expect(found[0]).toContain(fault)
})

test('blames an edit for no fault the file had before it', () => {
  expect(
    brokenBy('page.ts', 'document.title = 1\n', [
      { find: 'document.title = 1', replace: 'const one = 1\ndocument.title = one', all: false },
    ]),
  ).toEqual([])
})

test.concurrent('refuses an edit whose file could not run, before running anything', async () => {
  const spec = [{ name: 'unbound', edits: [edit('a + b', 'a + c')], tests }]
  for (const flags of [[], ['--check']]) {
    const { status, output } = await mutate(`unbound${flags.length}`, spec, {}, flags)
    expect(status).not.toBe(0)
    expect(output).toMatch(
      /unbound: the edited sum\.ts names c, which it neither declares nor imports/,
    )
    expect(output).not.toMatch(/as expected|killed/)
  }
}, 60_000)

test.concurrent('checks every anchor and test without running one, and names each problem', async () => {
  const [{ status, output }, clean] = await Promise.all([
    mutate(
      'checked',
      [
        { name: 'gone anchor', edits: [edit('a * b', 'a - b')], tests },
        {
          name: 'gone test',
          edits: [edit('a + b', 'a - b')],
          tests: ['scripts/test/fixture/gone.test.ts'],
        },
        { name: 'fine', edits: [edit('a + b', 'a - b')], tests },
      ],
      {},
      ['--check'],
    ),
    mutate('clean', [{ name: 'fine', edits: [edit('a + b', 'a - b')], tests }], {}, ['--check']),
  ])
  expect(status).toBe(1)
  expect(output).toMatch(/gone anchor: the anchor is not in/)
  expect(output).toMatch(
    /gone test: the test scripts\/test\/fixture\/gone\.test\.ts does not exist/,
  )
  expect(output).toMatch(/2 problems in 1 specs/)
  expect(output).not.toMatch(/as expected|killed/)

  expect(clean.status).toBe(0)
  expect(clean.output).toMatch(/1 specs, 1 mutations: every anchor and test found/)
}, 60_000)

test.concurrent('--only is repeatable, runs just those, and refuses a name that is not there', async () => {
  const spec = [
    { name: 'flip,sign', edits: [edit('a + b', 'a - b')], tests },
    { name: 'breakit', edits: [edit('a + b', `a + b\nthrow new Error('as it loads')`)], tests },
    { name: 'flipagain', edits: [edit('a + b', 'a * b')], tests },
  ]
  const [two, one, gone] = await Promise.all([
    mutate('only', spec, {}, ['--only', 'flip,sign', '--only', 'flipagain']),
    mutate('only-one', spec, {}, ['--only', 'breakit']),
    mutate('only-gone', spec, {}, ['--only', 'flipagain', '--only', 'nope']),
  ])
  expect(two.status).toBe(0)
  expect(two.output).toMatch(/ok {3}flip,sign: killed/)
  expect(two.output).toMatch(/ok {3}flipagain: killed/)
  expect(two.output).not.toMatch(/breakit/)
  expect(two.output).toMatch(/2 of 2 as expected/)

  expect(one.status).toBe(1)
  expect(one.output).toMatch(/FAIL breakit: invalid/)
  expect(one.output).toMatch(/0 of 1 as expected/)
  expect(one.output).not.toMatch(/flip/)

  expect(gone.status).toBe(2)
  expect(gone.output).toMatch(/no mutation named nope/)
  expect(gone.output).not.toMatch(/as expected/)
}, 300_000)

test.concurrent('refuses a flag it does not know, and --only beside --check, before running anything', async () => {
  const spec = [{ name: '-0 flips', edits: [edit('a + b', 'a - b')], tests }]
  const [misspelt, both, dashed] = await Promise.all([
    mutate('misspelt', spec, {}, ['--chekc']),
    mutate('both', spec, {}, ['--check', '--only', '-0 flips']),
    mutate('dashed', spec, {}, ['--only', '-0 is gone']),
  ])
  expect(misspelt).toEqual({
    status: 2,
    output: 'pnpm mutate: there is no flag --chekc; there is --only <value>, --check\n',
  })
  expect(both.status).toBe(2)
  expect(both.output).toMatch(/one or the other/)
  expect(dashed.status).toBe(2)
  expect(dashed.output).toMatch(/no mutation named -0 is gone/)
}, 60_000)

test.concurrent('refuses to judge mutations against tests already red', async () => {
  const { status, output } = await mutate(
    'red',
    [{ name: 'flip', edits: [edit('a + b', 'a - b')], tests }],
    { FIXTURE_RED: '1' },
  )
  expect(status).toBe(2)
  expect(output).toMatch(/do not pass unmutated \(.*\):\nadds: AssertionError/)
}, 120_000)

test.concurrent.each([
  [
    'FIXTURE_UNLOADABLE',
    /\nscripts[\\/]test[\\/]fixture[\\/]sum\.test\.ts: .*the fixture does not load/,
  ],
  ['FIXTURE_REJECTS', /Unhandled Rejection[\s\S]*the fixture rejects late/],
])(
  'says why tests that %s are red before any mutation',
  async (fault, why) => {
    const { status, output } = await mutate(
      fault,
      [{ name: 'flip', edits: [edit('a + b', 'a - b')], tests }],
      { [fault]: '1' },
    )
    expect(status).toBe(2)
    expect(output).toMatch(why)
  },
  120_000,
)

test.concurrent('says that a run was ended before it reported, and judges nothing by it', async () => {
  const flip = [{ name: 'flip', edits: [edit('a + b', 'a - b')], tests }]
  const [mutated, always] = await Promise.all([
    mutate('cut-mutated', flip, { FIXTURE_CUT: 'mutated' }),
    mutate('cut-always', flip, { FIXTURE_CUT: 'always' }),
  ])
  expect(mutated.output).toMatch(/FAIL flip: cut off/)
  expect(mutated.output).not.toMatch(/not applied/)
  expect(mutated.status).toBe(1)
  expect(always.output).toMatch(/do not pass unmutated .*\n.*cut off before it could report/)
  expect(always.status).toBe(2)
}, 120_000)

test.concurrent('applies an edit of a test file, as of any module the run loads', async () => {
  const file = fixture('sum.test.ts')
  const { status, output } = await mutate('test-edit', [
    { name: 'the test expects another sum', edits: [edit('toBe(3)', 'toBe(4)', file)], tests },
  ])
  expect(output).toMatch(/ok {3}the test expects another sum: killed by adds/)
  expect(status).toBe(0)
}, 120_000)

test.concurrent('reaches a script a test starts as a process, and a copy a test makes of it', async () => {
  const child = fixture('child.mjs')
  const { status, output } = await mutate('child', [
    {
      name: 'the script says another word',
      edits: [edit("'yes'", "'no'", child)],
      tests: ['scripts/test/fixture/child.test.ts'],
    },
    {
      name: 'the script says the same in another way',
      edits: [edit("'yes'", '"yes"', child)],
      tests: ['scripts/test/fixture/child.test.ts'],
      survives: 'one word, two quotes',
    },
  ])
  expect(output).toMatch(/another word: killed by a script run from the disk says yes and 1 more/)
  expect(output).toMatch(/2 of 2 as expected/)
  expect(status).toBe(0)
}, 300_000)

test.concurrent('reaches a source a test reads from the disk, and edits it once', async () => {
  // Its replacement holds what it replaces, so a second edit of what was read would show in the sum.
  const { status, output } = await mutate('disk', [
    {
      name: 'adds one more',
      edits: [edit('a + b', 'a + b + 1')],
      tests: ['scripts/test/fixture/disk.test.ts'],
    },
  ])
  expect(output).toMatch(/adds one more: killed by the source read as text adds and 4 more/)
  expect(status).toBe(0)
}, 300_000)

/** The fixture's answer after `wait` milliseconds, past the five seconds Vitest gives a test. */
const late = (name: string, wait: string, more: object = {}) => ({
  name,
  edits: [edit('WAIT = 1', `WAIT = ${wait}`, fixture('slow.ts'))],
  tests: ['scripts/test/fixture/slow.test.ts'],
  ...more,
})

test.concurrent('does not take a time limit for a kill: it runs again with a longer one', async () => {
  const wrong = late('answers late, and no', '6_000')
  const { status, output } = await mutate('late', [
    late('answers late', '6_000'),
    { ...wrong, edits: [...wrong.edits, edit("'yes'", "'no'", fixture('slow.ts'))] },
  ])
  expect(output).toMatch(/FAIL answers late: survived/)
  expect(output).toMatch(/ok {3}answers late, and no: killed by answers yes/)
  expect(status).toBe(1)
}, 300_000)

test.concurrent('fails a mutation only a time limit stops, unless it says the code never returns', async () => {
  const { status, output } = await mutate('never', [
    late('never answers', '60_000'),
    late('never answers, as it says', '60_000', { endless: 'the answer does not come' }),
  ])
  expect(output).toMatch(/FAIL never answers: timed out/)
  expect(output).toMatch(/ok {3}never answers, as it says: timed out as declared/)
  expect(output).toMatch(/1 of 2 as expected/)
  expect(status).toBe(1)
}, 300_000)

test.concurrent('reads the time limit of a hook as one', async () => {
  const { output } = await mutate('hook', [late('never opens', '60_000')], { FIXTURE_HOOK: '1' })
  expect(output).toMatch(/FAIL never opens: timed out/)
}, 300_000)

test.concurrent('sorts each mutation, and leaves the file as it was', async () => {
  const before = readFileSync(sum, 'utf8')
  const { status, output } = await mutate('sorted', [
    { name: 'flips the sign', edits: [edit('a + b', 'a - b')], tests },
    {
      name: 'reorders the sum',
      edits: [edit('a + b', 'b + a')],
      tests,
      survives: 'addition commutes',
    },
    { name: 'reorders it undeclared', edits: [edit('a + b', 'b + a')], tests },
    {
      name: 'breaks the module',
      edits: [edit('a + b', `a + b\nthrow new Error('as it loads')`)],
      tests,
    },
    { name: 'edits a file no test loads', edits: [edit('= 1', '= 2', fixture('other.ts'))], tests },
  ])
  expect(status).toBe(1)
  expect(output).toMatch(/ok {3}flips the sign: killed by/)
  expect(output).toMatch(/ok {3}reorders the sum: survived as declared: addition commutes/)
  expect(output).toMatch(/FAIL reorders it undeclared: survived/)
  expect(output).toMatch(/FAIL breaks the module: invalid/)
  expect(output).toMatch(/breaks the module \(invalid\):\n.*sum\.test\.ts: .*as it loads/)
  expect(output).toMatch(/FAIL edits a file no test loads: not applied/)
  expect(output).toMatch(/2 of 5 as expected/)
  expect(readFileSync(sum, 'utf8')).toBe(before)
}, 300_000)
