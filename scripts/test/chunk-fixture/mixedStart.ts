import { cheap } from './mixed.js'

console.log(cheap(1))
setTimeout(() => void import('./mixedRoute.js').then(route => route.run()), 0)
