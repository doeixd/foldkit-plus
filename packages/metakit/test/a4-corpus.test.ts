/**
 * The conformance corpus of `metakit/safe-int-k3@1` (W4 step A4): the
 * committed file is what the generator builds; every bundle in it decodes,
 * its fingerprint recomputed; and every call replays, from the bundle and its
 * slot values alone, to the answer the file records, by evaluation and by the
 * prepared interpreter. `UPDATE_CORPUS=1` writes the file (then format it).
 */
import { writeFileSync } from 'node:fs'
import { inspect } from 'node:util'
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Interpreter from '@doeixd/metakit/interpreter'
import { buildCorpus, corpusShapes } from './corpus/build.js'
import { corpusPath, decodeCase, profile, readCorpus, replay } from './corpus/replay.js'

const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(effect)
const file = readCorpus()

describe('the safe-int-k3 corpus', () => {
  it('is what the generator builds, drawing each of row 78 shapes a profile can hold', async () => {
    const { corpus, drawn, generated } = await run(buildCorpus)
    if (process.env['UPDATE_CORPUS'])
      writeFileSync(corpusPath, `${JSON.stringify(corpus, null, 2)}\n`)
    expect(drawn.missing(), inspect(drawn.report())).toEqual([])
    expect(corpusShapes.length).toBe(9)
    expect(generated).toBe(300)
    // The committed file is formatted; its JSON value is the one built.
    expect(JSON.stringify(file)).toBe(JSON.stringify(corpus))
  }, 30_000)

  it('names the profile A2 defines, and stays under 2 MB', async () => {
    expect(file.profile).toEqual({
      id: profile.id,
      operators: [...profile.operators].sort(),
      kinds: ['bool', 'int', 'text'],
      nodes: ['Call', 'If', 'Lit', 'Match', 'Path'],
      writes: ['add', 'set'],
      limits: { maxDepth: 64, maxNodes: 2048 },
    })
    expect(JSON.stringify(file).length).toBeLessThan(2_000_000)
  })

  it('replays every call to its recorded answer, by evaluation and the prepared interpreter', async () => {
    const failures: Array<string> = []
    let calls = 0
    for (const each of file.cases) {
      const decoded = await run(decodeCase(each))
      expect(decoded.bundle.fingerprint, each.name).toBe(each.fingerprint)
      const prepared = new Map(
        await Promise.all(
          [...decoded.roots].map(
            async ([index, expr]) => [index, await run(Interpreter.prepare(expr))] as const,
          ),
        ),
      )
      const root = (index: number) => decoded.roots.get(index)!
      for (const { slots, expected } of each.vectors) {
        calls++
        const reference = replay(decoded.bundle, slots, (index, env) =>
          Result.merge(Expr.evalResult(root(index), env)),
        )
        const viaPrepared = replay(decoded.bundle, slots, (index, env) =>
          prepared.get(index)!.evaluateSync(env),
        )
        for (const [reader, answer] of [
          ['evaluation', reference],
          ['prepared', viaPrepared],
        ] as const) {
          if (JSON.stringify(answer) !== JSON.stringify(expected)) {
            failures.push(`${each.name} by ${reader}: ${inspect({ slots, expected, answer })}`)
          }
        }
      }
    }
    expect(failures.slice(0, 5), `${failures.length} disagreements`).toEqual([])
    expect(calls).toBeGreaterThan(5_000)
  }, 30_000)

  it('refuses each bundle whose fingerprint is not the one its content gives', async () => {
    for (const each of file.cases.filter((_, index) => index % 25 === 0)) {
      const tampered = {
        ...each,
        bundle: {
          ...Schema.decodeUnknownSync(Artifact.PortableBundleV1)(each.bundle),
          fingerprint: `sha256:${'0'.repeat(64)}`,
        },
      }
      const error = await run(Effect.flip(decodeCase(tampered)))
      expect(error, each.name).toMatchObject({
        _tag: 'BundleRefusedError',
        refusals: [{ at: '$.fingerprint', reason: 'fingerprint' }],
      })
    }
  })

  it('holds, for each operator, a null and a refusal in every argument position', () => {
    const answers = (name: string) => file.cases.find(each => each.name === name)?.vectors ?? []
    for (const id of profile.operators) {
      const arity = answers(`op/${id}`)[0]!.slots.length
      for (let position = 0; position < arity; position++) {
        expect(
          answers(`op/${id}`).some(({ slots }) => slots[position] === null),
          `${id}: a null at ${position}`,
        ).toBe(true)
        expect(
          answers(`op/${id}/refused-${position}`).some(
            ({ expected }) => JSON.stringify(expected) === '{"refused":"unsafe-integer"}',
          ),
          `${id}: a refusal at ${position}`,
        ).toBe(true)
      }
    }
  })

  it('records the three answers worked out on paper from semantics.md', () => {
    const answer = (name: string, slots: ReadonlyArray<unknown>) =>
      Option.fromUndefinedOr(
        file.cases
          .find(each => each.name === name)
          ?.vectors.find(each => JSON.stringify(each.slots) === JSON.stringify(slots)),
      ).pipe(Option.map(each => each.expected))
    const MAX = Number.MAX_SAFE_INTEGER
    // Slots in order: input.msg._tag, .count, .delta, state.count, .limit, .status.
    // Open at 5 of 10, Add 2: the guard holds (0 <= 7 <= 10), count becomes 7, and 7 is not 5.
    expect(answer('counter/UpdateCounter', ['Add', null, 2, 5, 10, 'open'])).toEqual(
      Option.some({
        step: 'ok',
        writes: [7],
        emitted: [{ tag: 'CountChanged', fields: [5, 7] }],
      }),
    )
    // At the maximum, Add the maximum: the next count leaves the safe range in the guard,
    // and a refused guard does not hold.
    expect(answer('counter/UpdateCounter', ['Add', null, MAX, MAX, MAX, 'open'])).toEqual(
      Option.some({ step: 'guard', refused: 'unsafe-integer' }),
    )
    // A refusal decides before false: `bool.and(false, refused)` is refused, not false.
    expect(answer('trap/bool.and(false, refused)', [null, MAX])).toEqual(
      Option.some({ refused: 'unsafe-integer' }),
    )
  })
})
