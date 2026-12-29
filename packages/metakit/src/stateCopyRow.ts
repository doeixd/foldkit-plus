import { enclosing, lazyMarks } from './copyMarks.js'
import type { Copying } from './copyWalk.js'
import type { Marks } from './platform.js'

/**
 * Most rows hold scalars and lists of scalars. Keep the root and its
 * current child open directly. Only deeper descent needs a stack.
 */
export class RowFrame implements Copying, Marks {
  readonly open = this
  readonly fresh = lazyMarks()
  #child: object | undefined
  #deeper?: Marks

  constructor(readonly root: object) {}

  has(value: object): boolean {
    return value === this.root || value === this.#child || this.#deeper?.has(value) === true
  }

  add(value: object): void {
    if (this.#child === undefined) this.#child = value
    else {
      this.#deeper ??= enclosing()
      this.#deeper.add(value)
    }
  }

  delete(value: object): void {
    if (this.#child === value) this.#child = undefined
    else this.#deeper!.delete(value)
  }
}
