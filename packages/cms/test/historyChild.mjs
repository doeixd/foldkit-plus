/**
 * Prints `historyRender.ts`'s markup beside this process's default locale and
 * zone, for `history.test.ts`. It loads through a Vite server resolved as
 * Vitest resolves, with `pnpm mutate`'s plugin, so a mutation of the card
 * reaches this process.
 *
 * The default locale is `LANG`'s. Node on Windows takes it from the system and no
 * variable or flag of it says otherwise, so there each formatter that is given
 * no locale is given that one.
 */
import { createServer, createServerModuleRunner } from 'vite'

import { mutation } from '../../../scripts/mutation-plugin.mjs'
import { alias, inNode } from '../../../scripts/test-resolve.mjs'

const asked = process.env.LANG.replace(/\..*$/, '').replace('_', '-')
if (new Intl.DateTimeFormat().resolvedOptions().locale !== asked) {
  for (const name of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']) {
    const format = Date.prototype[name]
    Date.prototype[name] = function (locale = asked, options) {
      return format.call(this, locale, options)
    }
  }
  const { DateTimeFormat } = Intl
  Intl.DateTimeFormat = class extends DateTimeFormat {
    constructor(locale = asked, options) {
      super(locale, options)
    }
  }
}

const server = await createServer({
  configFile: false,
  root: import.meta.dirname,
  logLevel: 'error',
  appType: 'custom',
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
  plugins: [mutation()],
  resolve: { conditions: inNode, alias },
  ssr: { resolve: { conditions: inNode } },
})
const runner = createServerModuleRunner(server.environments.ssr, { hmr: false })
try {
  const { render } = await runner.import('./historyRender.ts')
  const defaults = new Intl.DateTimeFormat().resolvedOptions()
  process.stdout.write(
    JSON.stringify({ locale: defaults.locale, timeZone: defaults.timeZone, html: await render() }),
  )
} finally {
  await runner.close()
  await server.close()
}
