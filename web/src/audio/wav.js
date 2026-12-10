// Strict PCM16 little-endian WAV parser. Used instead of decodeAudioData so that
// the exact samples of the shared assets reach the AudioBuffer (no decoder
// variance); the AudioContext still resamples if its rate differs.

export function parseWav(arrayBuffer) {
  const v = new DataView(arrayBuffer);
  const tag = (o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (v.byteLength < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('not a WAVE file');
  let pos = 12, fmt = null, data = null;
  while (pos + 8 <= v.byteLength) {
    const kind = tag(pos), n = v.getUint32(pos + 4, true), body = pos + 8;
    if (body + n > v.byteLength) throw new Error(`truncated ${kind} chunk`);
    if (kind === 'fmt ') {
      fmt = {
        format: v.getUint16(body, true), channels: v.getUint16(body + 2, true),
        sampleRate: v.getUint32(body + 4, true), blockAlign: v.getUint16(body + 12, true),
        bitsPerSample: v.getUint16(body + 14, true),
      };
    } else if (kind === 'data') {
      data = { offset: body, bytes: n };
    }
    pos = body + n + (n & 1);
  }
  if (!fmt || !data) throw new Error('missing fmt or data chunk');
  if (fmt.format !== 1 || fmt.bitsPerSample !== 16 || fmt.blockAlign !== 2 * fmt.channels) {
    throw new Error(`unsupported WAV format ${JSON.stringify(fmt)}`);
  }
  const frames = Math.floor(data.bytes / fmt.blockAlign);
  const channels = Array.from({ length: fmt.channels }, () => new Float32Array(frames));
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < fmt.channels; c++) {
      channels[c][i] = v.getInt16(data.offset + (i * fmt.channels + c) * 2, true) / 32767; // inverse of the generator (+1.0 -> +32767)
    }
  }
  return { sampleRate: fmt.sampleRate, channels, frames, durationSec: frames / fmt.sampleRate };
}
