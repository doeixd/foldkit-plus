import type { Plugin as EsbuildPlugin } from 'esbuild'
import type { Plugin } from 'vite'

/** `pnpm mutate`'s edits, applied to modules as Vite loads them; nothing without a mutation. */
export declare const mutation: () => Plugin

/** The same edits, for a TypeScript compiler host (it is changed in place and returned); nothing without a mutation. */
export declare const typescriptMutation: <
  Host extends { readFile: (path: string) => string | undefined },
>(
  host: Host,
) => Host

/** The same edits, for a Worker esbuild bundles; nothing without a mutation. */
export declare const workerMutation: () => EsbuildPlugin

/** Whether this run edits the file at `path`. */
export declare const isEdited: (path: string) => boolean

/** The text of the file at `path` (`code`, when the caller has read it) under the same edits, for a test that writes a copy of a source. */
export declare const mutatedText: (path: string, code?: string) => string
