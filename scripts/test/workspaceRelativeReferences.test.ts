// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, expect, test } from 'vitest'
import { referenceChecker } from '../workspace-relative-references.mjs'

const base = mkdtempSync(join(tmpdir(), 'workspace-relative-references-'))
const library = join(base, 'library')
const consumer = join(base, 'consumer')
const file = join(consumer, 'test', 'reader.ts')
const src = join(library, 'src', 'value.ts')
const support = join(library, 'test', 'helper.ts')
const write = (path: string, content: string) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}
const config = (
  path: string,
  include: ReadonlyArray<string>,
  references: ReadonlyArray<string> = [],
) =>
  write(
    path,
    JSON.stringify({
      compilerOptions: { composite: true, module: 'ESNext', moduleResolution: 'bundler' },
      include,
      references: references.map(path => ({ path })),
    }),
  )

write(src, 'export const value = 1')
write(support, 'export type Helper = number')
write(file, 'export {}')
config(join(library, 'tsconfig.json'), ['src/**/*.ts', 'test/**/*.ts'])
config(join(library, 'tsconfig.build.json'), ['src/**/*.ts'])
config(join(consumer, 'tsconfig.json'), ['test/**/*.ts'], ['../library'])
config(
  join(consumer, 'tsconfig.build-only.json'),
  ['test/**/*.ts'],
  ['../library/tsconfig.build.json'],
)
config(join(consumer, 'tsconfig.unreferenced.json'), ['test/**/*.ts'])
const missing = referenceChecker([library, consumer])

afterAll(() => rmSync(base, { recursive: true, force: true }))

test.each(['tsconfig.json', 'tsconfig.build-only.json'])(
  'accepts a source file referenced by %s',
  name => {
    expect(
      missing(join(consumer, name), file, "import { value } from '../../library/src/value.js'"),
    ).toEqual([])
  },
)

test.each([
  "import type { Helper } from '../../library/test/helper.js'",
  "type Helper = import('../../library/test/helper.js').Helper",
  "export type { Helper } from '../../library/test/helper.js'",
  "import('../../library/test/helper.js')",
])('checks actual referenced files for %s', source => {
  expect(missing(join(consumer, 'tsconfig.json'), file, source)).toEqual([])
  for (const name of ['tsconfig.build-only.json', 'tsconfig.unreferenced.json']) {
    expect(missing(join(consumer, name), file, source)).toEqual([
      {
        specifier: '../../library/test/helper.js',
        target: expect.stringMatching(/library[\\/]test[\\/]helper\.ts$/),
      },
    ])
  }
})
