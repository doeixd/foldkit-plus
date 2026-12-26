/**
 * What `takers-read-once.test.ts` asks of the published functions, asked of
 * the functions those give back: a method of an answer (`intent(...).can`, a
 * prepared plan's `evaluate`), and an answer that is a function itself (a
 * compiled step). The checker finds them (`valueMethods`), so a new one is
 * asked with no edit here.
 */
import './support/lyingValue.js'
import { describe, expect, it } from 'vitest'
import { calls } from './support/methodsCalls.js'
import { UNREACHED_METHODS } from './support/methodsUnreached.js'
import { readOnceFindings } from './support/readOnce.js'
import { valueMethods } from './support/valueMethods.js'

const READS_TWICE: Readonly<Record<string, string>> = {
  'Prepared.step':
    'owed: asks a command which kind it is twice. `History.verify` gives it the commands of a history it has read',
}

const names = valueMethods().map(each => each.name)

describe('a function that a published function gives back', () => {
  it('says of a value that answers otherwise what it says of one that holds still', async () => {
    const own = async (name: string) => {
      const call = calls[name]
      return call === undefined ? [] : [call]
    }
    const files = {
      test: 'test/methods-read-once.test.ts',
      calls: 'test/support/methodsCalls.ts',
      unreached: 'test/support/methodsUnreached.ts',
    }
    expect(
      await readOnceFindings({
        names,
        tries: own,
        readsTwice: READS_TWICE,
        unreached: UNREACHED_METHODS,
        files,
      }),
    ).toEqual([])
  }, 180_000)

  it('is what each call here is of', () => {
    expect(Object.keys(calls).filter(name => !names.includes(name))).toEqual([])
  })
})
