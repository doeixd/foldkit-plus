/**
 * A claim holds only where every part of it was compared, in every checker.
 * `claimCheckers` lists them. Each is run on a claim it holds, then again with
 * each part its count was opened over made to compare nothing: it may hold the
 * claim then only where it excused that part with a reason. A count it never
 * settles fails too, but where the list says why. A checker that is not in the
 * list fails "the list of checkers".
 */
import { readFileSync, readdirSync } from 'node:fs'
import { Result } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as Conformance from '@doeixd/metakit/conformance'
import * as Pairs from '@doeixd/metakit/pairs'
import { Law } from '@doeixd/metakit/pass/laws'
import * as Store from '@doeixd/metakit/store/check'
import * as Syntax from '@doeixd/metakit/syntax'
import * as Temporal from '@doeixd/metakit/temporal'
import type { ClaimCount } from '../src/comparedCases.js'
import { answersOfNoChecker, claimCheckers, exportsOfNoChecker } from './support/claimCheckers.js'

/** The parts opened since the last reset, in order, and the one made to compare nothing. */
const count = vi.hoisted(() => ({
  opened: new Array<{ readonly name: string; excused: boolean; settled: boolean }>(),
  muted: -1,
}))

vi.mock('../src/comparedCases.js', async importOriginal => {
  const real = await importOriginal<typeof import('../src/comparedCases.js')>()
  return {
    ...real,
    claimOf: <Part>(parts: ReadonlyArray<Part>): ClaimCount<Part> => {
      const claim = real.claimOf(parts)
      const first = count.opened.length
      count.opened.push(
        ...parts.map(part => ({
          name: typeof part === 'string' ? part : 'a part',
          excused: false,
          settled: false,
        })),
      )
      return {
        ...claim,
        compared: at => {
          if (first + at !== count.muted) claim.compared(at)
        },
        excuse: (at, reason) => {
          const part = count.opened[first + at]
          if (part !== undefined) part.excused = true
          claim.excuse(at, reason)
        },
        settle: () => {
          for (const part of count.opened.slice(first, first + parts.length)) part.settled = true
          return claim.settle()
        },
      }
    },
  }
})

const says = async (answer: () => boolean | Promise<boolean>, muted = -1) => {
  count.opened.length = 0
  count.muted = muted
  const held = await answer()
  return { held, opened: [...count.opened] }
}

beforeEach(() => {
  count.muted = -1
})

describe('a claim one part of which compared nothing', () => {
  for (const [name, checker] of Object.entries(claimCheckers)) {
    // What it says with every part compared: one run, which both tests below read.
    let whole: ReturnType<typeof says> | undefined
    const saysWhole = () => (whole ??= says(checker.holds))

    it(`is held by ${name} with every part compared`, async () => {
      const { held, opened } = await saysWhole()
      expect(held).toBe(true)
      expect(opened).not.toEqual([])
    })

    it(`is held by ${name} only where it excused the part`, async () => {
      const { opened } = await saysWhole()
      const wrong: Array<string> = []
      for (const [at, { name: part, settled }] of opened.entries()) {
        if (!settled) {
          if (checker.unsettled === undefined) wrong.push(`${at}: ${part} was never settled`)
          continue
        }
        const muted = await says(checker.holds, at)
        if (muted.held && muted.opened[at]?.excused !== true) wrong.push(`${at}: ${part}`)
      }
      expect(wrong).toEqual([])
    })

    it.each(Object.entries(checker.hidden))(`is not held by ${name}: %s`, async (_, answer) => {
      expect((await says(answer)).held).toBe(false)
    })
  }
})

describe('the list of checkers', () => {
  const src = new URL('../src/', import.meta.url)
  /** A report's verdict, a walk or claim said to hold, evidence issued, or a count opened. */
  const answer =
    /readonly (?:ok|passed): boolean|\.(?:Held|Tested)\(|\b(?:heldOver|issueForeignEvidence|claimOf)\(/
  const answering = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .map(file => file.replaceAll('\\', '/'))
    .filter(file => file.endsWith('.ts') && answer.test(readFileSync(new URL(file, src), 'utf8')))
  const listed = Object.values(claimCheckers).flatMap(({ files }) => files)

  it('holds each file of src that says a claim holds', () => {
    const known = new Set([...listed, ...Object.keys(answersOfNoChecker)])
    expect(answering.filter(file => !known.has(file))).toEqual([])
  })

  it('names no file that says nothing', () => {
    const silent = Object.keys(answersOfNoChecker).filter(file => !answering.includes(file))
    expect(silent).toEqual([])
  })

  it('holds each function the checkers’ modules export', () => {
    const modules = {
      conformance: Conformance,
      laws: Law,
      pairs: Pairs,
      temporal: Temporal,
      syntax: Syntax,
      store: Store,
    }
    const exported = Object.entries(modules).flatMap(([module, members]) =>
      Object.entries(members).flatMap(([member, value]) =>
        typeof value === 'function' ? [`${module}.${member}`] : [],
      ),
    )
    const known = [
      ...Object.values(claimCheckers).flatMap(({ exports }) => exports),
      ...Object.entries(exportsOfNoChecker).flatMap(([module, members]) =>
        members.map(member => `${module}.${member}`),
      ),
    ].filter(name => !name.startsWith('build.'))
    expect([...known].sort()).toEqual([...exported].sort())
  })
})

describe('claimOf', () => {
  it('counts two parts of one name apart', async () => {
    const { claimOf } = await import('../src/comparedCases.js')
    const claim = claimOf(['A', 'A'])
    claim.compared(0)
    claim.compared(0)
    expect(claim.settle()).toEqual(Result.fail([{ at: 1, part: 'A' }]))
    claim.compared(1)
    expect(Result.map(claim.settle(), ({ cases }) => cases)).toEqual(Result.succeed(3))
  })

  it('settles over an excused part only beside one compared, and keeps its reason', async () => {
    const { claimOf } = await import('../src/comparedCases.js')
    const claim = claimOf(['a', 'b'])
    claim.excuse(1, 'nothing reaches it')
    expect(Result.isFailure(claim.settle())).toBe(true)
    claim.excuse(0, 'nor this')
    expect(Result.isFailure(claim.settle())).toBe(true)
    claim.compared(0)
    expect(Result.map(claim.settle(), ({ excused }) => excused)).toEqual(
      Result.succeed([{ part: 'b', reason: 'nothing reaches it' }]),
    )
  })

  it('settles over no parts never, and refuses a part it does not have', async () => {
    const { claimOf } = await import('../src/comparedCases.js')
    expect(Result.isFailure(claimOf([]).settle())).toBe(true)
    expect(() => claimOf(['a']).compared(1)).toThrow(/has 1 parts, and none at 1/)
  })
})
