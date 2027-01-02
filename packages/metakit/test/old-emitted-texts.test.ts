/**
 * Logs written while an emitted record held its values as they are stored. A
 * log whose emitted records are spelled as they are now is compared as it was.
 * One spelled otherwise is refused by name, and is never said to differ: the
 * step has not changed, only how its record is written.
 */
import { Effect, Option, Result } from 'effect'
import { describe, expect, it } from 'vitest'
import * as History from '@doeixd/metakit/history'
import * as Journal from '@doeixd/metakit/journal'
import { armTexts, authoredTexts, emittedTexts } from './support/emittedTexts.js'
import { arms } from './support/oldArms.js'
import { cases, state } from './support/oldEmitted.js'

type Machines = ReturnType<(typeof cases)[keyof typeof cases] | (typeof arms)[keyof typeof arms]>
type Verdict = 'compared' | 'differs' | 'refused'

const limits = { maxBytes: 100_000, maxDepth: 64 }
const old = Journal.stream('old')
const said = (error: unknown) =>
  typeof error === 'string' ? error : error instanceof Error ? error.message : JSON.stringify(error)

/** What a refusal of an old spelling tells: which entry, of which arm, why, and what to do. */
const refusal = (error: unknown): Verdict => {
  const text = said(error)
  for (const part of [
    'entry 0',
    'of arm "Go"',
    'spelled otherwise',
    'before the format changed',
    'checkpoint',
  ])
    expect(text).toContain(part)
  expect(text).not.toContain('entry 1')
  return 'refused'
}

const history = async (machine: Machines, text: string): Promise<Verdict> => {
  const read = await Effect.runPromise(
    Effect.result(
      Effect.gen(function* () {
        const held = yield* History.decode(machine, text, limits)
        return (yield* History.verify(machine, held, History.runner)).run
      }),
    ),
  )
  if (Result.isFailure(read)) return refusal(read.failure)
  if (read.success._tag === 'SpelledOtherwise') return refusal(read.success.detail)
  if (read.success._tag === 'Agreed') {
    expect(read.success.compared).toBe(1)
    return 'compared'
  }
  expect(JSON.stringify(read.success)).toContain('Differs')
  return 'differs'
}

const journal = async (machine: Machines, text: string) => {
  const store = await Effect.runPromise(Journal.makeMemoryStore)
  await Effect.runPromise(store.create(await Effect.runPromise(Journal.restore(text, limits))))
  const inStore = <A, E>(effect: Effect.Effect<A, E, Journal.JournalStore>) =>
    Effect.runPromise(Effect.result(Effect.provideService(effect, Journal.JournalStore, store)))
  return {
    verified: async (entries: number): Promise<Verdict> => {
      const report = await inStore(
        Journal.verify(old, machine, { budget: { steps: 50, evaluations: 500 } }),
      )
      if (Result.isFailure(report)) return refusal(report.failure)
      const { identity, run } = report.success.segments[0]!.verification
      if (run._tag === 'SpelledOtherwise') return refusal(run.detail)
      if (run._tag === 'Differs') return 'differs'
      // The recorded transition predates domain 8. Replay can agree without certifying its identity.
      expect(identity).toMatchObject({ _tag: 'Drifted', arms: ['Go'], foreign: [] })
      expect(Journal.passed(report.success)).toBe(false)
      expect(run).toMatchObject({ _tag: 'Agreed', fidelity: 'full' })
      expect(report.success.totalCompared).toBe(entries)
      return 'compared'
    },
    /** A state is folded from the writes alone, so a log no verifier reads is still appended to. */
    append: async () => {
      const added = await inStore(Journal.append(old, machine, { _tag: 'Go', input: {} }))
      expect(Result.getOrThrow(added)).toMatchObject({ revision: 2, state: { n: 1 } })
      const held = Result.getOrThrow(await inStore(store.read(old)))
      expect(JSON.parse(Journal.encode(held))).toHaveProperty('format', 'metakit-journal@4')
    },
  }
}

describe('a log written before a record emitted held logical values', () => {
  const names = Object.keys(emittedTexts) as ReadonlyArray<keyof typeof emittedTexts>

  it.each(names)('its step emitting %s', async name => {
    const { respelled, ...texts } = emittedTexts[name]
    const want = respelled ? 'refused' : 'compared'
    expect(await history(cases[name](), texts.history)).toBe(want)
    const log = await journal(cases[name](), texts.journal)
    expect(await log.verified(1)).toBe(want)
    // Each entry is asked by what it holds: an old one is found beside a new one, which is not blamed.
    await log.append()
    expect(await log.verified(2)).toBe(want)
  })
})

describe('a test an author wrote before a record emitted held logical values', () => {
  const names = Object.keys(authoredTexts) as ReadonlyArray<keyof typeof authoredTexts>

  it.each(names)('expecting %s', async name => {
    const { respelled, exact, admitted } = authoredTexts[name]
    const want = respelled ? 'refused' : 'compared'
    for (const text of [exact, admitted]) {
      expect(await history(cases[name](), text)).toBe(want)
      // A raw command names its arm by the message it carries, and what that arm emits has the same Schema.
      const raw = JSON.parse(text)
      const { arm, input } = raw.entries[0].command
      raw.entries[0].command = { _tag: 'Raw', message: { _tag: arm, input } }
      expect(await history(cases[name](), JSON.stringify(raw))).toBe(want)
    }
  })
})

/**
 * A runner outside this process answers with its emitted records as JSON. One
 * built before the change spells them as they were stored. That is a live
 * answer and no old entry, so nothing is said of when it was written: it is no
 * answer this version can read.
 */
describe('a runner that spells what it emitted as before', () => {
  const Some = { _tag: 'Some', value: 5 }
  const None = { _tag: 'None' }
  const spellings = [
    ['a record holding a some', { id: 1, note: Some }, { id: 1, note: 5 }],
    ['a record holding a none', { id: 2, note: None }, { id: 2, note: null }],
    [
      'a list of such records',
      [
        { id: 1, note: Some },
        { id: 2, note: None },
      ],
      [
        { id: 1, note: 5 },
        { id: 2, note: null },
      ],
    ],
    ['a record, its optional key left out', { a: 1 }, { a: 1, spare: null }],
  ] as const

  const answered = async (name: (typeof spellings)[number][0], out: unknown) => {
    const machine = cases[name]()
    const { start } = JSON.parse(emittedTexts[name].history)
    const host = History.fromHost({
      name: 'elsewhere',
      fidelity: 'full',
      target: Option.none(),
      run: () =>
        Effect.succeed({
          _tag: 'Admitted',
          next: { ...start, n: 1 },
          emitted: [{ _tag: 'Told', out }],
        }),
    })
    const observation = Result.getOrThrow(History.recording(machine, state))
    const { recording } = Result.getOrThrow(History.record(observation, { _tag: 'Go', input: {} }))
    const recorded = await Effect.runPromise(History.finish(recording))
    return (await Effect.runPromise(History.verify(machine, recorded, host))).run
  }

  it.each(spellings)('%s', async (name, before, now) => {
    expect(await answered(name, before)).toMatchObject({
      _tag: 'Failed',
      entry: 0,
      reason: 'invalid-answer',
    })
    expect(await answered(name, now)).toMatchObject({ _tag: 'Agreed', compared: 1 })
  })
})

/**
 * A field that is one of two terms, the first with a key the second does not
 * know. Left out, it reads as the second's record, so no reading of the record
 * finds it. The comparison does: the step gives null for a key the log leaves
 * out, and nothing else is apart.
 */
describe('a record whose Schema takes it with a key left out and without the key', () => {
  const names = Object.keys(armTexts) as ReadonlyArray<keyof typeof armTexts>
  const asked = async (
    name: keyof typeof armTexts,
    change: (text: string) => string = text => text,
  ) => [
    await history(arms[name](), change(armTexts[name].history)),
    await (await journal(arms[name](), change(armTexts[name].journal))).verified(1),
  ]
  /** `text` with `from` replaced, which it must hold once. */
  const changed = (from: string, to: string) => (text: string) => {
    expect(text.split(from)).toHaveLength(2)
    return text.replace(from, to)
  }

  it.each(names)('%s: refused by the same name', async name => {
    expect(await asked(name)).toEqual(['refused', 'refused'])
  })

  it.each(names)('%s: names the arm a raw command is given to', async name => {
    const { format, mode, start, entries } = JSON.parse(armTexts[name].history)
    const [{ command, outcome }] = entries
    const authored = {
      _tag: 'Authored',
      format,
      mode,
      start,
      invariants: [],
      entries: [
        {
          command: { _tag: 'Raw', message: { _tag: command.arm, input: command.input } },
          expect: { _tag: 'Exact', outcome },
        },
      ],
    }
    expect(await history(arms[name](), JSON.stringify(authored))).toBe('refused')
  })

  // The one case it cannot tell: the step took the second term then, and takes the first now.
  it('a log of today is refused too where the step has changed its arm', async () => {
    const today = (text: string) =>
      text
        .replace('metakit-history@2', 'metakit-history@3')
        .replace('metakit-journal@3', 'metakit-journal@4')
    expect(await asked('when', today)).toEqual(['refused', 'refused'])
  })

  it('a key the log holds as null and the step leaves out differs', async () => {
    const other = (text: string) =>
      changed('"out":{"b":0}', '"out":{"a":null,"b":5}')(changed('"on":"x"', '"on":"y"')(text))
    expect(await asked('when', other)).toEqual(['differs', 'differs'])
  })

  it('a key left out and another value besides differ', async () => {
    expect(await asked('when', changed('"out":{"b":0}', '"out":{"b":1}'))).toEqual([
      'differs',
      'differs',
    ])
    const deep = changed('"out":{"in":[{"b":0}]}', '"out":{"in":[{"b":1}]}')
    expect(await asked('a list inside a record', deep)).toEqual(['differs', 'differs'])
  })
})
