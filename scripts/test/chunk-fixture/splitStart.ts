import { cheap } from './cheap.js'

console.log(cheap(1))
setTimeout(() => void import('./splitRoute.js').then(route => route.run()), 0)
