// @vitest-environment node
/** The one reading of a script's arguments: what it takes, and what it refuses by name. */
import { expect, test } from 'vitest'
import { readFlags } from '../flags.mjs'

const kinds = { check: 'switch', since: 'value', only: 'values' }

test.each([
  ['nothing', [], {}, []],
  ['names, in order', ['b', 'a'], {}, ['b', 'a']],
  ['a switch between names', ['a', '--check', 'b'], { check: true }, ['a', 'b']],
  ['a value, which is no name', ['--since', 'main', 'a'], { since: 'main' }, ['a']],
  ['a value after =, with an = in it', ['--since=a=b'], { since: 'a=b' }, []],
  ['a repeated flag', ['--only', 'x', '--only', 'y,z'], { only: ['x', 'y,z'] }, []],
  ['a value that starts with a dash', ['--only', '-0 is 0'], { only: ['-0 is 0'] }, []],
  ['a value that starts with two, after =', ['--only=--x'], { only: ['--x'] }, []],
])('takes %s', (_, args, flags, names) => {
  expect(readFlags(args, kinds)).toEqual({ flags, names })
})

test.each([
  [
    'a flag it does not know',
    ['a', '--chekc'],
    'there is no flag --chekc; there is --check, --since <value>, --only <value>',
  ],
  ['an unknown flag with a value', ['--sinse=main'], /^there is no flag --sinse;/],
  ['one dash before a flag it knows', ['-xcheck'], /^there is no flag -xcheck;/],
  ['a separator', ['--', 'a'], /^there is no flag --;/],
  ['a name every object has', ['--toString'], /^there is no flag --toString;/],
  ['a value left out', ['--since'], '--since needs a value'],
  ['a flag where the value should be', ['--since', '--check'], '--since needs a value'],
  ['an empty value', ['--since', ''], '--since needs a value'],
  ['an empty value after =', ['--only='], '--only needs a value'],
  ['a value for a switch', ['--check=no'], '--check takes no value'],
  ['one value twice', ['--since', 'a', '--since', 'b'], '--since is given twice'],
  ['an empty name', ['a', ''], /^a name is empty/],
])('refuses %s', (_, args, problem) => {
  const read = readFlags(args, kinds)
  expect(read).toEqual({ problem: expect.stringMatching(problem) })
  if (typeof problem === 'string') expect(read.problem).toBe(problem)
})
