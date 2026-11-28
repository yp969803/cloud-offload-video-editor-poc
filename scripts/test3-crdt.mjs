// Test 3 (doc section 9): 5 users, random concurrent edits on a 2,000-clip timeline; timeline must stay valid.
import assert from 'node:assert/strict'
import { Y, addTrack, addClip, maps, validate, repair } from '../src/poc/timeline.js'

const USERS = 5, CLIPS = 2000, TRACKS = 10, ROUNDS = 20, EDITS = 40
let seed = 42
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
const pick = (a) => a[Math.floor(rnd() * a.length)]

const docs = Array.from({ length: USERS }, (_, i) => {
  const d = new Y.Doc()
  d.clientID = i + 1
  return d
})
const sync = () => {
  for (const a of docs) for (const b of docs) if (a !== b) Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)))
}

const seedDoc = docs[0]
for (let t = 0; t < TRACKS; t++) addTrack(seedDoc, `t${t}`)
const per = CLIPS / TRACKS
for (let t = 0; t < TRACKS; t++) for (let i = 0; i < per; i++) addClip(seedDoc, `c${t}_${i}`, { track: `t${t}`, hash: 'h', start: i * 10, dur: 10, in: 0 })
sync()
assert.equal(maps(docs[1]).clips.size, CLIPS)

let invalidBefore = 0, n = CLIPS
for (let r = 0; r < ROUNDS; r++) {
  // each user edits offline (concurrently), then everyone merges
  for (const d of docs) {
    const { clips, tracks } = maps(d)
    for (let e = 0; e < EDITS; e++) {
      const ids = [...clips.keys()], op = rnd()
      const id = pick(ids), c = clips.get(id)
      if (!c) continue
      if (op < 0.5) clips.set(id, { ...c, start: Math.floor(rnd() * per * 10) }) // move (can collide)
      else if (op < 0.7) clips.set(id, { ...c, dur: 1 + Math.floor(rnd() * 25) }) // trim (can overlap neighbor)
      else if (op < 0.85) clips.set(`n${n++}_${d.clientID}`, { ...c, track: pick([...tracks.keys()]), start: Math.floor(rnd() * per * 10) }) // add
      else clips.delete(id) // delete
    }
  }
  sync()
  if (docs.some((d) => validate(d).length)) invalidBefore++
  for (const d of docs) repair(d) // the validation pass
  sync()
  for (const d of docs) assert.deepEqual(validate(d), [], `round ${r}: invalid after repair`)
}
const canon = (d) => JSON.stringify(Object.entries(maps(d).clips.toJSON()).sort(([a], [b]) => (a < b ? -1 : 1)))
const ref = canon(docs[0])
for (const d of docs) assert.ok(canon(d) === ref, 'peers diverged')
console.log(`OK: ${ROUNDS} rounds x ${USERS} users x ${EDITS} edits, ${maps(docs[0]).clips.size} clips.`)
console.log(`Merges that produced an invalid timeline before repair: ${invalidBefore}/${ROUNDS}; after repair: 0. Peers converged.`)
