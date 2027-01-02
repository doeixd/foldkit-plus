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
      'foldkit',
      'foldkit-entity',
      'foldkit-form',
      'foldkit-metadata',
      'foldkit-remote',
    ],
  },
})
