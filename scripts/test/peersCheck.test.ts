/**
 * `scripts/peers-check.mjs` over manifests made here: which optional peers it
 * refuses, and that its list of exceptions only shrinks.
 *
 * Broken in turn: `pnpm mutate scripts/test/peersCheck.mutations.ts`.
 */
import { describe, expect, it } from 'vitest'
import { priorExceptions, problemsOf } from '../peers-check.mjs'

const optional = (name: string, ...peers: ReadonlyArray<string>) => ({
  name,
  peerDependencies: Object.fromEntries(peers.map(peer => [peer, '1.0.0'])),
  peerDependenciesMeta: Object.fromEntries(peers.map(peer => [peer, { optional: true }])),
})
const allowed = { 'ours-a vite': 'a reason' }

describe('an optional peer', () => {
  it('may be a package of ours', () => {
    expect(problemsOf([optional('ours-a', 'ours-b'), { name: 'ours-b' }], {}, [])).toEqual([])
  })

  it('is refused when somebody else publishes it', () => {
    const problems = problemsOf([optional('ours-a', 'drizzle-orm')], {}, [])
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('ours-a: the optional peer drizzle-orm is not a package of ours')
  })

  it.each([
    ['is required', { name: 'ours-a', peerDependencies: { vite: '1' } }],
    [
      'says it is not optional',
      { name: 'ours-a', peerDependenciesMeta: { vite: { optional: false } } },
    ],
    ['is of a package nobody installs', { ...optional('ours-a', 'vite'), private: true }],
  ])('passes when it %s', (_, manifest) => {
    expect(problemsOf([manifest], {}, [])).toEqual([])
  })
})

describe('an exception', () => {
  const held = [optional('ours-a', 'vite')]

  it.each([
    ['added after the base', {}, allowed],
    ['removed and restored', allowed, {}],
  ])('refuses an exception %s in one CI range', (_, base, middle) => {
    const file = 'scripts/peer-exceptions.json'
    const history = new Map([
      ['ls-tree base -- ' + file, file],
      ['rev-list --reverse --first-parent base..tip -- ' + file, 'middle\ntip'],
      ['show base:' + file, JSON.stringify(base)],
      ['show middle:' + file, JSON.stringify(middle)],
      ['show tip:' + file, JSON.stringify(allowed)],
    ])
    const before = priorExceptions('base..tip', (...args: string[]) => {
      const output = history.get(args.join(' '))
      if (output === undefined) throw new Error(args.join(' '))
      return output
    })
    expect(problemsOf(held, allowed, before)).toEqual([
      expect.stringContaining('"ours-a vite" is a new exception'),
    ])
  })

  it('lets its one peer through', () => {
    expect(problemsOf(held, allowed, ['ours-a vite'])).toEqual([])
    expect(problemsOf([optional('ours-c', 'vite'), ...held], allowed, ['ours-a vite'])).toEqual([
      expect.stringContaining('ours-c: the optional peer vite'),
    ])
  })

  it('is refused once no manifest holds it', () => {
    expect(problemsOf([{ name: 'ours-a' }], allowed, ['ours-a vite'])).toEqual([
      expect.stringContaining('no manifest holds "ours-a vite"'),
    ])
  })

  it('is refused when the last commit did not list it', () => {
    expect(problemsOf(held, allowed, [])).toEqual([
      expect.stringContaining('"ours-a vite" is a new exception'),
    ])
  })

  it('is not held to a list that does not exist yet', () => {
    expect(problemsOf(held, allowed, undefined)).toEqual([])
  })
})
