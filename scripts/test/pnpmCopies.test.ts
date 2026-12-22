// @vitest-environment node
import { describe, expect, test } from 'vitest'
import { copiesOf, notOneCopy } from '../pnpm-copies.mjs'

const lock = (snapshots: string) => `lockfileVersion: '9.0'

packages:

  '@doeixd/metakit@0.1.0':
    peerDependencies:
      effect: ^4.1.0

  effect@4.2.0:
    resolution: {integrity: sha512-x}

snapshots:

${snapshots}
`

describe('the copies of a package a pnpm lockfile installs', () => {
  // CI, 2026-12-22: the two lines naming this one copy were read as `4.2.0` and `4.2.0:`, and refused.
  test('one with no dependencies is one, though the file names it twice', () => {
    const one = lock('  effect@4.2.0: {}')
    expect(one.match(/^  effect@4\.2\.0:.*$/gm)).toEqual(['  effect@4.2.0:', '  effect@4.2.0: {}'])
    expect(copiesOf(one, 'effect')).toEqual(['4.2.0'])
    expect(notOneCopy(one, 'effect')).toBeUndefined()
  })

  test('two versions are refused, and so is none', () => {
    const two = lock('  effect@4.1.0: {}\n\n  effect@4.2.0: {}')
    expect(notOneCopy(two, 'effect')).toBe('2 copies of effect: 4.1.0, 4.2.0')
    expect(notOneCopy(two, 'foldkit')).toContain('0 copies of foldkit')
  })

  test('one version beside two sets of peers is two', () => {
    const two = lock(`  '@doeixd/metakit@0.1.0(effect@4.2.0)':
    dependencies:
      effect: 4.2.0

  '@doeixd/metakit@0.1.0(effect@4.2.0)(vite@8.4.1)':
    dependencies:
      effect: 4.2.0`)
    expect(copiesOf(two, '@doeixd/metakit')).toEqual([
      '0.1.0(effect@4.2.0)',
      '0.1.0(effect@4.2.0)(vite@8.4.1)',
    ])
    expect(notOneCopy(two, '@doeixd/metakit')).toContain('2 copies')
  })

  test('a tarball, a key too long for one line, and Windows line ends are read', () => {
    const long = `foldkit@0.170.0(${'x'.repeat(1100)}@1.0.0)`
    const file = lock(`  '@doeixd/metakit@file:../t/doeixd-metakit-0.1.0.tgz(effect@4.2.0)':
    dependencies:
      effect: 4.2.0

  ? ${long}
  : dependencies:
      effect: 4.2.0`).replaceAll('\n', '\r\n')
    expect(copiesOf(file, '@doeixd/metakit')).toEqual([
      'file:../t/doeixd-metakit-0.1.0.tgz(effect@4.2.0)',
    ])
    expect(copiesOf(file, 'foldkit')).toEqual([long.slice('foldkit@'.length)])
  })

  test('a package whose name begins the same, and a dependency of another, are not copies', () => {
    const other = lock(`  foldkit-entity@0.1.0:
    dependencies:
      foldkit: 0.170.0`)
    expect(copiesOf(other, 'foldkit')).toEqual([])
  })

  test('a file that is no pnpm lockfile is refused, not counted as none', () => {
    expect(() => copiesOf('{}', 'effect')).toThrow('no snapshots')
  })
})
