/** Registers the test that holds an example's client to its brotli ceiling. */
export declare const clientBudget: (options: {
  /** The example's name as the test title and the recorded figure show it. */
  readonly name: string
  /** The example's directory. */
  readonly dir: string
  /** Brotli bytes; the measure must also exceed 90% of it. */
  readonly ceiling: number
  /** Build in a child process, for a config that imports `foldkit-ssr/vite`. */
  readonly childProcess?: boolean
  /** Modules the page must not load at start, as `package/file` without an extension. */
  readonly absent?: ReadonlyArray<string>
  /** Packages none of whose modules the page may load at start, by package name. */
  readonly absentPackages?: ReadonlyArray<string>
  /** The modules of `absentPackages` the page does load at start, all of them, as `package/file` without an extension. */
  readonly allowed?: ReadonlyArray<string>
  /**
   * Build twice and require the two readings to agree. Defaults to true on
   * pushes to `main` and false on PRs/local runs so PRs do not double-build
   * every example.
   */
  readonly determinism?: boolean
}) => void
