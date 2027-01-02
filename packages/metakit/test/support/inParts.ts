/**
 * A long generated sweep as several tests, each with a limit of its own, and
 * a last one that asserts over all of them. The cases are drawn once and in
 * one order, so a seed gives the cases it gave in one test. A part leaves what
 * it found under its number when it is through, so one that is run again takes
 * the place of the first run and nothing is counted twice. The last test fails
 * unless every part is there and together they swept each case, in order.
 */
import { expect, it } from 'vitest'
import { declinedInAll, type declined } from './declined.js'

interface Sweep<Case, Found> {
  readonly name: string
  /** For each part, in milliseconds. */
  readonly timeout: number
  readonly parts: number
  /** How many cases there are: said apart from `cases`, which must draw as many. */
  readonly count: number
  /** Called once, in the first part that runs. */
  readonly cases: () => ReadonlyArray<Case>
  /** What the cases of one part give. It keeps nothing of its own from one call to the next. */
  readonly sweep: (part: ReadonlyArray<Case>) => Found | Promise<Found>
  /** Asserts over what every part found, in order. */
  readonly whole: (found: ReadonlyArray<Found>, cases: ReadonlyArray<Case>) => void
}

export const inParts = <Case, Found>({
  name,
  timeout,
  parts,
  count,
  cases,
  sweep,
  whole,
}: Sweep<Case, Found>): void => {
  let drawn: ReadonlyArray<Case> | undefined
  const all = () => (drawn ??= cases())
  const done = new Map<number, { readonly swept: ReadonlyArray<Case>; readonly found: Found }>()
  const numbers = Array.from({ length: parts }, (_, part) => part + 1)
  const endOf = (part: number) => Math.floor((count * part) / parts)

  for (const part of numbers) {
    it(`${name}, part ${part} of ${parts}`, { timeout }, async () => {
      const swept = all().slice(endOf(part - 1), endOf(part))
      const found = await sweep(swept)
      done.set(part, { swept, found })
    })
  }

  it(`${name}, all ${parts} parts together`, { timeout }, () => {
    expect(
      numbers.filter(part => !done.has(part)),
      'parts that did not finish',
    ).toEqual([])
    const kept = numbers.flatMap(part => done.get(part) ?? [])
    const swept = kept.flatMap(each => each.swept)
    expect(all(), 'the cases drawn').toHaveLength(count)
    expect(swept, 'the cases the parts swept').toHaveLength(count)
    expect(swept.findIndex((each, index) => each !== all()[index])).toBe(-1)
    whole(
      kept.map(each => each.found),
      all(),
    )
  })
}

/** One record of counts from several, each name the sum of what they give it. */
export const totalOf = <Name extends string>(
  counts: ReadonlyArray<Readonly<Record<Name, number>>>,
): Record<Name, number> =>
  counts.reduce((total, part) => {
    const next: Record<Name, number> = { ...total }
    for (const name in next) next[name] += part[name]
    return next
  })

/** What the parts of a sweep that holds a reader to its reference found, as one that ran them all would have. */
export const inAll = <Name extends string>(
  found: ReadonlyArray<{
    readonly failures: ReadonlyArray<string>
    readonly counts: Readonly<Record<Name, number>>
    readonly declines: ReturnType<typeof declined>
  }>,
) => ({
  failures: found.flatMap(part => part.failures),
  counts: totalOf(found.map(part => part.counts)),
  declines: declinedInAll(found.map(part => part.declines)),
})
