// @vitest-environment node
/** A torture run its time limit ended says what had ended, and claims neither a pass nor a failure. */
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { root } from '../changed-projects.mjs'
import { mutatedText } from '../mutation-plugin.mjs'
import { cutOff } from '../torture-cut.mjs'

const colored = (mark: string, rest: string) =>
  ` \u001b[32m${mark}\u001b[39m \u001b[43m unit \u001b[49m ${rest}`
const log = [
  colored('✓', 'p/test/torture-a.test.ts (3 tests) 900ms'),
  '     ✓ one of its tests 40ms',
  colored('❯', 'p/test/torture-b.test.ts (14 tests | 1 failed) 155711ms'),
  '     × two at once end as one order of them does 77177ms',
  'stdout | p/test/torture-c.test.ts > still walking',
].join('\r\n')

test('names the files that ended, those that did not, and what had failed', () => {
  expect(
    cutOff(log, [
      'p/test/torture-a.test.ts',
      'p/test/torture-b.test.ts',
      'p/test/torture-c.test.ts',
    ]),
  ).toBe(
    [
      '**Cut off by the time limit: neither passed nor failed.**',
      '',
      'Files that had ended:',
      '',
      '- `p/test/torture-a.test.ts` (3 tests)',
      '- `p/test/torture-b.test.ts` (14 tests | 1 failed)',
      '',
      'Files that had not:',
      '',
      '- `p/test/torture-c.test.ts`',
      '',
      'Tests that had failed by then, their errors not yet printed:',
      '',
      '- two at once end as one order of them does',
    ].join('\n'),
  )
})

test('the two runners are given every torture file once', () => {
  const workflow = mutatedText(join(root, '.github/workflows/ci.yml'))
  const long = /^          long=(\S+)$/m.exec(workflow)![1]!
  const listed = /files=\$\(git ls-files (.+?) \| grep -vxF "\$long"/.exec(workflow)![1]!
  const all = execFileSync(
    'git',
    ['ls-files', ...listed.split(' ').map(path => path.replaceAll("'", ''))],
    {
      cwd: root,
      encoding: 'utf8',
    },
  )
    .split('\n')
    .filter(Boolean)
  expect(all).toContain(long)
  expect(all.length).toBeGreaterThan(1)
  expect(workflow).toContain('shard: [1, 2]')
})
