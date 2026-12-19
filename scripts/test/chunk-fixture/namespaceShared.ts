// The start page calls `twice`. `unused` is dropped, but its import of the route's package stays a
// static import record, which Rolldown's runtime placement reads as the start page reaching it.
import { label } from './namespaceRemote.js'

export const twice = (value: number) => value * 2
export const unused = (text: string) => label(text)
