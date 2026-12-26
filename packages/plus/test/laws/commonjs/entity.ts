import { Entity } from 'foldkit-entity'
import shared from '../writes.js'

// Imported by name, so this file asks for the library itself.
if (typeof Entity.define !== 'function') throw new Error('no foldkit-entity')

export default shared
