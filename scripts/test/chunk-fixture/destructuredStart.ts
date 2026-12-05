import { Kit } from './namespaceKit.js'
import { twice } from './namespaceShared.js'

const { step } = Kit
console.log(step(twice(1)))
setTimeout(() => void import('./destructuredRoute.js').then(route => route.run()), 0)
