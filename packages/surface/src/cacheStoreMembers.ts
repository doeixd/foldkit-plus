/** The members of `CacheStore`: a store in this process's memory (for Node, a dev server and tests), over a Workers `Cache`, or over a Workers KV namespace. */
export { kv, memory, workers } from './edgeCache.js'
