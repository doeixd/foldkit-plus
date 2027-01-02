/**
 * What `takers-read-once.test.ts` and `methods-read-once.test.ts` ask of a set
 * of functions that take a caller's value. A test that reads it imports
 * `lyingValue.ts` first.
 */
import { tried, type Call, type Tried } from './lyingValue.js'
import type { Unreached } from './takersUnreached.js'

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

/** The functions asked, and the files a failure names. */
interface Asked {
  readonly names: ReadonlyArray<string>
  readonly tries: (name: string) => Promise<ReadonlyArray<Call>>
  /** Those that read a place twice and act on both readings, each with why that decides nothing. */
  readonly readsTwice: Readonly<Record<string, string>>
  readonly unreached: Readonly<Record<string, Unreached>>
  readonly files: {
    readonly test: string
    readonly calls: string
    readonly unreached: string
  }
}

/** Each way the functions and the two lists, both compared exactly, disagree. */
export const readOnceFindings = async ({
  names,
  tries,
  readsTwice,
  unreached,
  files,
}: Asked): Promise<ReadonlyArray<string>> => {
  const unmet = new Set<string>()
  const answered = new Set<string>()
  const twice: Record<string, string> = {}
  for (const name of names) {
    const found = await summed(await tries(name))
    if (!found.read) unmet.add(name)
    if (found.unread) answered.add(name)
    if (found.twice !== undefined) twice[name] = found.twice
  }
  return [
    ...Object.entries(twice)
      .filter(([name]) => !Object.hasOwn(readsTwice, name))
      .map(
        ([name, places]) =>
          `${name} answers by a second reading. Take the value once where it enters; only where the second reading decides nothing, add a row to READS_TWICE in ${files.test} that says why. Read twice: ${places}`,
      ),
    ...Object.keys(readsTwice)
      .filter(name => !Object.hasOwn(twice, name))
      .map(
        name => `${name} is not seen to read twice: delete its row of READS_TWICE in ${files.test}`,
      ),
    ...[...unmet]
      .filter(name => !Object.hasOwn(unreached, name))
      .map(
        name =>
          `${name} takes a value and no call reads one and answers. Add a call to \`calls\` in ${files.calls}, "'${name}': lie => …"; where it takes no data of a caller's, add the line "'${name}': '<why>'," to ${files.unreached}; test/support/takersUnreached.ts says what each why means`,
      ),
    ...Object.keys(unreached)
      .filter(name => !unmet.has(name))
      .map(
        name => `${name} is reached, or takes no value now: delete its line of ${files.unreached}`,
      ),
    ...Object.entries(unreached)
      .filter(([name, why]) => why === 'tells' && !answered.has(name))
      .map(
        ([name]) =>
          `${name} is said to answer and read nothing of its value, and no call shows it: add one to \`calls\` in ${files.calls}, or say another why in ${files.unreached}`,
      ),
  ]
}
