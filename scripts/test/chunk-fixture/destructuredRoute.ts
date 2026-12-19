import { Remote, label } from './namespaceRemote.js'

const { fold } = Remote
export const run = () => console.log(label(fold('note')))
