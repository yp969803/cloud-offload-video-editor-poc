import { Input, Output, Conversion, BlobSource, BufferTarget, Mp4OutputFormat, ALL_FORMATS, canEncodeAudio } from 'mediabunny'

// Builds the audio proxy in the browser with WebCodecs (one continuous encode, so no seams).
// Returns null when this browser can't (no AudioEncoder, no audio track, error): the caller then lets the cloud do it.
// shortcut: whole proxy is held in memory (96 kbps, about 43 MB per hour); stream to the upload if that gets too big.
export async function encodeAudio(file) {
  try {
    const codec = (await canEncodeAudio('aac')) ? 'aac' : (await canEncodeAudio('opus')) ? 'opus' : null
    if (!codec) return null
    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
    const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() })
    const conv = await Conversion.init({ input, output, video: { discard: true }, audio: { codec, bitrate: 96_000 } })
    if (!conv.isValid) return null
    await conv.execute()
    return new Blob([output.target.buffer], { type: 'audio/mp4' })
  } catch { return null }
}
