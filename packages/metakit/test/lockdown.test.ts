import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'
import { beforeAll, describe, expect, it } from 'vitest'

// Row 246: a step never produces a state its Schema rejects, provided the platform's intrinsics
// are not modified while a check runs. Hardened JavaScript holds that proviso: under SES's
// `lockdown()` every intrinsic is frozen, so code that runs during a check (a proxy's trap, a
// getter) cannot replace one. `lockdown()` freezes the realm for the whole process, so the suite
// runs in a `node` of its own (`lockdown.probe.ts`, bundled), after `lockdown()` and, as the
// control that shows the attacks are real, without it.
const probe = fileURLToPath(new URL('./lockdown.probe.ts', import.meta.url))
// Beside the package, so `effect` and `ses` resolve from its `node_modules`.
const cache = fileURLToPath(new URL('../node_modules/.cache/metakit-lockdown/', import.meta.url))

type Answers = Readonly<Record<string, unknown>>

const answers: { locked?: Answers; open?: Answers } = {}

beforeAll(async () => {
  mkdirSync(cache, { recursive: true })
  await esbuild.build({
    entryPoints: [probe],
    bundle: true,
    platform: 'node',
    format: 'esm',
    external: ['effect'],
    outfile: `${cache}probe.mjs`,
    logLevel: 'silent',
  })
  // `lockdown()` runs before Effect or MetaKit loads, as hardened JavaScript asks.
  writeFileSync(`${cache}locked.mjs`, "import 'ses'\nlockdown()\nawait import('./probe.mjs')\n")
  writeFileSync(`${cache}open.mjs`, "await import('./probe.mjs')\n")
  const run = (file: string): Answers =>
    JSON.parse(execFileSync('node', [`${cache}${file}`], { encoding: 'utf8' }))
  answers.locked = run('locked.mjs')
  answers.open = run('open.mjs')
}, 120_000)

const suite = {
  step: 'admitted',
  'step, untrimmed': 'refused',
  'step, outside the rule': 'refused',
  'step, a NUL': 'refused',
  'step from a state a step made': 'admitted',
  'a key two rows hold': 'threw Refusal',
  oracle: 'admitted',
  'oracle, a broken class field': 'refused',
  stepCheckOf: 'admitted',
  'machine dispatch': 'admitted',
  lowered: true,
  'lowered, a broken field': false,
}

describe('under lockdown', () => {
  it('MetaKit and Effect load, and every step and check answers as without it', () => {
    expect([answers.locked?.['suite'], answers.open?.['suite']]).toEqual([suite, suite])
  })

  it('H-1: replacing a built-in an Effect filter calls fails at the swap, and the step refuses', () => {
    expect([
      answers.locked?.['H-1, before the step'],
      answers.locked?.['H-1, by a trap in the input'],
      answers.locked?.['H-1, the other built-ins Effect calls'],
    ]).toEqual([
      { swap: 'threw TypeError', step: 'refused' },
      { swap: 'threw TypeError', step: 'refused' },
      Array(4).fill('threw TypeError'),
    ])
  })

  it('H-2: defining a key on Object.prototype fails, and the step refuses', () => {
    expect(answers.locked?.['H-2']).toEqual({ define: 'threw TypeError', step: 'refused' })
  })
})

describe('a Schema MetaKit takes is frozen, with lockdown and without (row 247)', () => {
  it.each(['locked', 'open'] as const)(
    '%s: replacing a filter or a check fails, and the step refuses',
    run => {
      expect([
        answers[run]?.['F1, a filter of a Schema the program made'],
        answers[run]?.['F2, a check of Schema.Int'],
      ]).toEqual([
        { mutated: 'threw TypeError', step: 'refused' },
        { mutated: 'threw TypeError', step: 'refused' },
      ])
    },
  )
})

describe('without lockdown, the control', () => {
  it('H-1: the swap succeeds and fools the step: outside the claim, which lockdown keeps', () => {
    expect([
      answers.open?.['H-1, before the step'],
      answers.open?.['H-1, the other built-ins Effect calls'],
    ]).toEqual([{ swap: 'swapped', step: 'admitted' }, Array(4).fill('swapped')])
  })

  it('H-2: the key is defined, and the parse, which reads no inherited option, still refuses', () => {
    expect(answers.open?.['H-2']).toEqual({ define: 'defined', step: 'refused' })
  })
})
