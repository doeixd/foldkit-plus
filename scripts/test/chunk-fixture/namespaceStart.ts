import { Kit } from './namespaceKit.js'
import { twice } from './namespaceShared.js'

console.log(Kit.step(twice(1)))
setTimeout(() => void import('./namespaceRoute.js').then(route => route.run()), 0)
