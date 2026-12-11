// Mesh and the MPF library expect Node globals. Imported first in main.tsx.
import { Buffer } from 'buffer'
import process from 'process'

Object.assign(globalThis, { Buffer, process, global: globalThis })
