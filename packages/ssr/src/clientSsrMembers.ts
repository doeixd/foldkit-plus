/** The members of the browser's `SSR`: the same functions as the server's, without its. */
export { hydrate } from './client.js'
export { plan, resume, serving, staticRegion as static, unbound } from './shared.js'
