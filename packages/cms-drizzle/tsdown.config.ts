import { defineConfig } from 'tsdown'
import { effectByPath } from '../../scripts/effect-by-path.mjs'

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  dts: true,
  clean: true,
  target: 'es2022',
  plugins: [effectByPath()],
  deps: {
    neverBundle: [
      'effect',
      'drizzle-orm',
      'foldkit-cms',
      'foldkit-entity',
      'foldkit-guard',
      'foldkit-remote',
      'foldkit-remote-drizzle',
      'foldkit-remote-server',
    ],
  },
})
