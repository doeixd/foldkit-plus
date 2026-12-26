import { defineConfig } from 'tsdown'
import { effectByPath } from '../../scripts/effect-by-path.mjs'

export default defineConfig({
  entry: [
    'src/index.ts',
    'src/host.ts',
    'src/events.ts',
    'src/html.ts',
    'src/toolbar.ts',
    'src/view.ts',
    'src/editor.ts',
    'src/editor-bundle.ts',
    'src/input.ts',
  ],
  format: ['esm'],
  dts: true,
  clean: true,
  target: 'es2022',
  plugins: [effectByPath()],
  deps: { neverBundle: ['effect', /^foldkit(\/.*)?$/, 'foldkit-richtext'] },
})
