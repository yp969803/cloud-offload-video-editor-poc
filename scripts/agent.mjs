// Stand-in for an AI agent: edits the same shared doc a person edits. Open /#poc, run this, watch a clip move.
import WebSocket from 'ws'
import { Y, maps, moveClip, snapshot } from '../src/poc/timeline.js'
import { connect } from '../src/poc/sync.js'

const doc = new Y.Doc()
const stop = connect(doc, 'ws://localhost:8787/sync', WebSocket)
await new Promise((r) => setTimeout(r, 1000))
const { clips } = maps(doc)
const [id, c] = [...clips.entries()][0] ?? []
if (!id) { console.log('no clips; upload one in the browser first'); process.exit(1) }
snapshot(doc, 'Before agent edit') // every agent action is a version, so it can be undone in one click
moveClip(doc, id, c.start + 5)
console.log(`agent moved ${id} by +5s and saved a version`)
await new Promise((r) => setTimeout(r, 500))
stop(); process.exit(0)
