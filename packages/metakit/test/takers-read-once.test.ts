/**
 * Every published function that takes a caller's value meets one that answers
 * otherwise when it is read again. What the function says must be what it says
 * of a value that holds still: a place read twice, with both readings acted
 * on, is two values (rule 35, row 298).
 *
 * The functions are the ones the checker finds a caller's value in the
 * parameters of (`valueTakers`), so a new export is asked with no edit here.
 * One no call reads a value of is in `UNREACHED` with why, compared exactly: a
 * new export no call reaches fails, and the list may only shrink. A method of a value a
 * function gives back (`intent(...).can`) is no export and is not asked.
 */
import { tried, type Call, type Tried } from './support/lyingValue.js'
import { describe, expect, it } from 'vitest'
import { calls, drawn, loaded } from './support/takersCalls.js'
import { UNREACHED } from './support/takersUnreached.js'
import { valueTakers } from './support/valueTakers.js'

/**
 * The functions that read a place twice and act on both readings, each with
 * why that decides nothing. Compared exactly.
 */
const READS_TWICE: Readonly<Record<string, string>> = {
  '/#Node.textIdentity':
    'gives back the value it was given where nothing in it changes, so its parts keep their identity; it is run on values a reader has copied',
  '/#Path.set':
    'keeps the rows it is given as they are, since a view tells rows apart by identity, and a program’s own state is what the program gives',
  '/conformance#bundleVectors':
    'owed: reads the slots and the step\u2019s answer of two readings of an environment, which a test of a host gives of its own',
  '/journal#encodePending':
    'reads the command again to check that its text reads back as it, and refuses where the two differ',
  '/lowered/observed#applyObserved':
    'owed: puts a write in the state as it was given, after comparing it with what stands there. A write parsed from JSON holds still',
  '/machine#applyObserved': 'owed, as the one of `./lowered/observed`',
  '/lowered#among': 'called by emitted code, on the copy its step made of what a caller gave',
  '/lowered#equals': 'as `among`',
  '/lowered#is': 'as `among`',
  '/lowered#isIn': 'as `among`',
}

const takers = valueTakers()

const summed = async (tries: ReadonlyArray<Call>): Promise<Tried> => {
  let read = false
  let unread = false
  let twice: string | undefined
  for (const call of tries) {
    const one = await tried(call)
    read ||= one.read
    unread ||= one.unread
    twice ??= one.twice
  }
  return { read, unread, twice }
}

describe('a published function that takes a value', () => {
  it('says of one that answers otherwise what it says of one that holds still', async () => {
    const unreached: Array<string> = []
    const answered = new Set<string>()
    const twice: Record<string, string> = {}
    for (const taker of takers) {
      const run = await loaded(taker)
      const own = calls[taker.name]
      const found = await summed([
        ...(own === undefined ? [] : [own]),
        ...taker.calls.flatMap(params => drawn(run, params)),
      ])
      if (!found.read) unreached.push(taker.name)
      if (found.unread) answered.add(taker.name)
      if (found.twice !== undefined) twice[taker.name] = found.twice
    }
    expect([
      ...Object.entries(twice)
        .filter(([name]) => !Object.hasOwn(READS_TWICE, name))
        .map(
          ([name, places]) =>
            `${name} answers by a second reading. Take the value once where it enters; only where the second reading decides nothing, add a row to READS_TWICE in test/takers-read-once.test.ts that says why. Read twice: ${places}`,
        ),
      ...Object.keys(READS_TWICE)
        .filter(name => !Object.hasOwn(twice, name))
        .map(
          name =>
            `${name} is not seen to read twice: delete its row of READS_TWICE in test/takers-read-once.test.ts`,
        ),
      ...unreached
        .filter(name => !Object.hasOwn(UNREACHED, name))
        .map(
          name =>
            `${name} takes a value and no call reads one and answers. Add a call to \`calls\` in test/support/takersCalls.ts, "'${name}': lie => …"; where it takes no data of a caller's, add the line "'${name}': '<why>'," to test/support/takersUnreached.ts, which says what each why means`,
        ),
      ...Object.keys(UNREACHED)
        .filter(name => !unreached.includes(name))
        .map(
          name =>
            `${name} is reached, or is no published taker of a value: delete its line of test/support/takersUnreached.ts`,
        ),
      ...Object.entries(UNREACHED)
        .filter(([name, why]) => why === 'tells' && !answered.has(name))
        .map(
          ([name]) =>
            `${name} is said to answer and read nothing of its value, and no call shows it: add one to \`calls\` in test/support/takersCalls.ts, or say another why in test/support/takersUnreached.ts`,
        ),
    ]).toEqual([])
  }, 180_000)

  it('is what each call here is of', () => {
    const names = new Set(takers.map(each => each.name))
    expect(Object.keys(calls).filter(name => !names.has(name))).toEqual([])
  })
})

/** What the question itself must tell apart. */
describe('a value read again', () => {
  type N = { readonly n: number }
  it.each<readonly [string, boolean, (given: N) => unknown]>([
    ['is read once', false, ({ n }) => [n, n]],
    ['is spread', false, given => ({ ...given })],
    [
      'is tested for a key, then read',
      false,
      given => ('n' in given && Object.hasOwn(given, 'n') ? given.n : 0),
    ],
    ['is checked in one reading and used in another', true, given => (given.n === 1 ? given.n : 0)],
    [
      'is checked by its descriptor and used by a get',
      true,
      given => [Object.getOwnPropertyDescriptor(given, 'n')?.value, given.n],
    ],
  ])('%s', async (_, caught, run) => {
    const { read, twice } = await tried(lie => run(lie({ n: 1 })))
    expect([read, twice !== undefined]).toEqual([true, caught])
  })
  it('is one argument of two', async () => {
    const same = (a: N, b: N) => a.n === b.n && a.n === b.n
    expect((await tried(lie => same(lie({ n: 1 }), lie({ n: 1 })))).twice).toBeDefined()
  })
})
