import { describe, expect, it } from 'vitest'
import { walkUntil } from './support/walkUntil.js'

describe('walkUntil', () => {
  const walked = (rounds: number, meets: (round: number) => boolean, least: number) => {
    let met = 0
    const walk = walkUntil(rounds, () => ({ it: [met, least] }))
    let last = -1
    for (const round of walk) {
      last = round
      if (meets(round)) met++
    }
    return { rounds: last + 1, short: walk.short() }
  }

  it('ends after its rounds where all was met, however early', () =>
    expect(walked(10, () => true, 2)).toEqual({ rounds: 10, short: [] }))

  it('walks on until the last is met, and no further', () =>
    expect(walked(10, round => round % 7 === 0, 3)).toEqual({ rounds: 15, short: [] }))

  it('gives up at three times its rounds, and says what is short', () =>
    expect(walked(10, round => round === 4, 2)).toEqual({ rounds: 30, short: ['it: 1 of 2'] }))
})
