import type { Rolldown } from 'tsdown'

/** Rewrites a built file's imports from Effect's root to the modules they name; fails the build on one it cannot. */
export declare const effectByPath: () => Rolldown.Plugin
