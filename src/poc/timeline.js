// Shared timeline model: one Yjs doc of flat maps (doc section 5). Runs in browser and Node.
import * as Y from 'yjs'

export const REPAIR = 'repair'

export const maps = (doc) => ({
  tracks: doc.getMap('tracks'), // id -> {order, type, name}
  clips: doc.getMap('clips'), // id -> {track, hash, start, dur, in}
  assets: doc.getMap('assets'), // hash -> {name, status, chunks}
  versions: doc.getMap('versions'), // id -> {name, ts, tracks, clips}
})

const byTrack = (clips) => {
  const m = {}
  for (const [id, c] of clips.entries()) (m[c.track] ??= []).push({ id, ...c })
  for (const t in m) m[t].sort((a, b) => a.start - b.start || (a.id < b.id ? -1 : 1))
  return m
}

// Invalid = two clips overlapping on one track, or a clip on a missing track.
export function validate(doc) {
  const { clips, tracks } = maps(doc)
  const errs = []
  const groups = byTrack(clips)
  for (const t in groups) {
    if (!tracks.has(t)) errs.push(`clip(s) on missing track ${t}`)
    const g = groups[t]
    for (let i = 1; i < g.length; i++)
      if (g[i].start < g[i - 1].start + g[i - 1].dur) errs.push(`overlap ${g[i - 1].id}/${g[i].id} on ${t}`)
  }
  return errs
}

// Deterministic repair: push the later clip to the end of the previous one; drop clips on missing tracks.
// Same input state gives the same writes on every peer, so concurrent repairs converge.
export function repair(doc) {
  const { clips, tracks } = maps(doc)
  const groups = byTrack(clips)
  doc.transact(() => {
    for (const t in groups) {
      if (!tracks.has(t)) {
        for (const c of groups[t]) clips.delete(c.id)
        continue
      }
      let end = 0
      for (const { id, ...c } of groups[t]) {
        const start = Math.max(c.start, end)
        if (start !== c.start) clips.set(id, { ...c, start })
        end = start + c.dur
      }
    }
  }, REPAIR)
}

// Run the validation pass after every edit that did not come from the repair itself.
export function guard(doc) {
  const h = (tx) => {
    if (tx.origin !== REPAIR && validate(doc).length) repair(doc)
  }
  doc.on('afterTransaction', h)
  return () => doc.off('afterTransaction', h)
}

export const snapshot = (doc, name) => {
  const { tracks, clips, versions } = maps(doc)
  const id = `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
  versions.set(id, { name, ts: Date.now(), tracks: tracks.toJSON(), clips: clips.toJSON() })
  return id
}

// Restore = overwrite the live maps with the stored copy, then record that as a new version.
export const restore = (doc, id) => {
  const { tracks, clips, versions } = maps(doc)
  const v = versions.get(id)
  if (!v) return
  doc.transact(() => {
    for (const k of [...tracks.keys()]) tracks.delete(k)
    for (const k of [...clips.keys()]) clips.delete(k)
    for (const [k, x] of Object.entries(v.tracks)) tracks.set(k, x)
    for (const [k, x] of Object.entries(v.clips)) clips.set(k, x)
  })
  snapshot(doc, `Restored: ${v.name}`)
}

export const addTrack = (doc, id, type = 'video') => {
  const { tracks } = maps(doc)
  tracks.set(id, { order: tracks.size, type, name: id })
}

export const addClip = (doc, id, c) => maps(doc).clips.set(id, c)
export const moveClip = (doc, id, start, track) => {
  const { clips } = maps(doc)
  const c = clips.get(id)
  if (c) clips.set(id, { ...c, start: Math.max(0, start), track: track ?? c.track })
}

// Per-clip look used by the compositor: {opacity 0..1, scale 0.1..1}.
export const setClip = (doc, id, patch) => {
  const { clips } = maps(doc)
  const c = clips.get(id)
  if (c) clips.set(id, { ...c, ...patch })
}

// Layers: a track is a layer; higher `order` is higher in the stack. hidden/locked are per-track flags.
export const setTrack = (doc, id, patch) => {
  const { tracks } = maps(doc)
  const t = tracks.get(id)
  if (t) tracks.set(id, { ...t, ...patch })
}

// dir -1 = down the stack, +1 = up. Swaps `order` with the neighbour (re-numbers first so orders are distinct).
export const moveTrack = (doc, id, dir) => {
  const { tracks } = maps(doc)
  const list = [...tracks.entries()].sort((a, b) => a[1].order - b[1].order || (a[0] < b[0] ? -1 : 1))
  const i = list.findIndex(([k]) => k === id), j = i + dir
  if (i < 0 || j < 0 || j >= list.length) return
  ;[list[i], list[j]] = [list[j], list[i]]
  doc.transact(() => list.forEach(([k, t], n) => tracks.set(k, { ...t, order: n })))
}

export { Y }
