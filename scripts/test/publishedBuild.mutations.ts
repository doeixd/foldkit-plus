/**
 * Each package's build, linked again:
 * `pnpm mutate scripts/test/publishedBuild.mutations.ts`.
 */
import { readFileSync } from 'node:fs'

const tests = ['scripts/test/publishedBuild.test.ts']

const config = (name: string) => `../../packages/${name}/tsdown.config.ts`

/** Keep every published entry resolvable while removing both ways a build keeps modules apart. */
const linked = (name: string) => {
  const file = config(name)
  const url = new URL(file, import.meta.url)
  const build = readFileSync(url, 'utf8')
  const manifest: { exports: Record<string, { 'foldkit-plus:source'?: string }> } = JSON.parse(
    readFileSync(new URL('package.json', url), 'utf8'),
  )
  const entries = Object.values(manifest.exports).flatMap(
    entry => entry['foldkit-plus:source']?.replace(/^\.\//, '') ?? [],
  )
  const edits = [
    { file, find: "  entry: ['src/**/*.ts'],", replace: `  entry: ${JSON.stringify(entries)},` },
  ]
  const relative = '/^\\.\\.?\\//'
  if (build.includes(relative)) edits.push({ file, find: relative, replace: '/^$/' })
  if (build.includes('unbundle: true'))
    edits.push({ file, find: 'unbundle: true', replace: 'unbundle: false' })
  return { name: `the published ${name} links its modules into its entries`, edits, tests }
}

/** Links relative imports, so `export * as` becomes an object again. */
const namespacesLinked = (name: string) => ({
  name: `the published ${name} links its namespaces into objects`,
  edits: [{ file: config(name), find: '/^\\.\\.?\\//, ', replace: '' }],
  tests,
})

export default [
  ...[
    'entity',
    'metadata',
    'crud',
    'form',
    'ssr',
    'remote',
    'surface',
    'builder',
    'mixins-builder',
    'mixins-data-grid',
    'mixins-richtext',
    'mixins-surface',
    'react',
    'remote-drizzle',
    'richtext',
    'richtext-markdown',
    'composition',
    'data-grid',
    'durable',
    'mixins-crud',
    'sync',
  ].map(linked),
  ...['mixins', 'bundle', 'media', 'primitives'].map(namespacesLinked),
  {
    name: "a Remote Model asks more of metakit than whether a value is Effect's",
    edits: [
      {
        file: '../../packages/remote/src/runtimeJson.ts',
        find: "import { isEffectOption, isEffectRedacted } from '@doeixd/metakit/build'",
        // isPlainObject now lives in platform, already kept by effectValue.
        replace:
          "import { isEffectOption, isEffectRedacted, isRowObject } from '@doeixd/metakit/build'",
      },
      {
        file: '../../packages/remote/src/runtimeJson.ts',
        find: 'if (isEffectOption(value))',
        replace: 'if (isEffectOption(value) && !isRowObject(value))',
      },
    ],
    tests,
  },
]
