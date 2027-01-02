export interface Edit {
  readonly find: string
  readonly replace: string
  readonly all?: boolean
}

/** What stops `file`, whose text is `source`, from running once `edits` are made in it, and did not before. */
export const brokenBy: (
  file: string,
  source: string,
  edits: ReadonlyArray<Edit>,
) => ReadonlyArray<string>
