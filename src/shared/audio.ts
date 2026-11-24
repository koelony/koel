/** Decodes a voice message (Opus in Ogg, AAC, MP3 …) to 16 kHz mono, the model's input. */
export const TARGET_RATE = 16000;

export async function decodeTo16kMono(data: ArrayBuffer): Promise<Float32Array> {
  // decodeAudioData resamples to the context's rate, so a 16 kHz context does the resampling.
  const ctx = new OfflineAudioContext(1, 1, TARGET_RATE);
  const buf = await ctx.decodeAudioData(data);
  if (buf.numberOfChannels === 1) return buf.getChannelData(0).slice();
  const out = new Float32Array(buf.length);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const ch = buf.getChannelData(c);
    for (let i = 0; i < out.length; i++) out[i] += ch[i] / buf.numberOfChannels;
  }
  return out;
}
