/** Answers in `WAIT` milliseconds: a test's own time limit is what a mutation of it may meet. */
export const WAIT = 1
export const answer = (): Promise<string> =>
  new Promise(done => {
    setTimeout(() => done('yes'), WAIT)
  })
