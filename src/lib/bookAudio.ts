import { Mp3Encoder } from "@breezystack/lamejs";
import type { BookmakerBook } from "./bookmaker";
import { resolveAudiobookUrls } from "./bookmakerApi";

/** Max upload size for KudiPlace product files (200 MB). */
const MAX_AUDIO_BYTES = 200 * 1024 * 1024;
/** MP3 bitrate for spoken audio. */
const MP3_KBPS = 64;

function readAscii(bytes: Uint8Array, start: number, length: number): string {
  let out = "";
  for (let i = 0; i < length; i += 1) out += String.fromCharCode(bytes[start + i] ?? 0);
  return out;
}

interface WavParts {
  fmt: Uint8Array;
  data: Uint8Array;
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  bytesPerSecond: number;
}

function parseWav(bytes: Uint8Array): WavParts {
  if (bytes.length < 12 || readAscii(bytes, 0, 4) !== "RIFF" || readAscii(bytes, 8, 4) !== "WAVE") {
    throw new Error("A narration file is not a valid WAV file. Please narrate the book again.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  let fmt: Uint8Array | null = null;
  let data: Uint8Array | null = null;
  while (offset + 8 <= bytes.length) {
    const id = readAscii(bytes, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const start = offset + 8;
    const end = Math.min(start + size, bytes.length);
    if (id === "fmt " && !fmt) fmt = bytes.slice(offset, Math.min(end, bytes.length));
    if (id === "data" && !data) data = bytes.slice(start, end);
    offset = start + size + (size % 2);
  }
  if (!fmt || !data || fmt.length < 24) {
    throw new Error("A narration file is incomplete. Please narrate the book again.");
  }
  const fmtView = new DataView(fmt.buffer, fmt.byteOffset, fmt.byteLength);
  const channels = fmtView.getUint16(10, true);
  const sampleRate = fmtView.getUint32(12, true);
  const bitsPerSample = fmtView.getUint16(22, true);
  const bytesPerSecond = Math.max(1, channels * sampleRate * (bitsPerSample / 8));
  return { fmt, data, channels, sampleRate, bitsPerSample, bytesPerSecond };
}

/** Join WAV clips without re-encoding, preserving the first clip's format. */
function concatWav(parts: Uint8Array[], gapSeconds = 0): Uint8Array {
  const parsed = parts.map(parseWav);
  if (parsed.length === 0) throw new Error("There is no narration to combine.");
  const first = parsed[0];
  const gapBytes = gapSeconds > 0 ? Math.floor(first.bytesPerSecond * gapSeconds) : 0;
  const totalBytes =
    parsed.reduce((total, part) => total + part.data.length, 0) +
    gapBytes * Math.max(0, parsed.length - 1);
  const data = new Uint8Array(totalBytes);
  const silence = first.bitsPerSample === 8 ? 128 : 0;
  let offset = 0;
  parsed.forEach((part, index) => {
    data.set(part.data, offset);
    offset += part.data.length;
    if (index < parsed.length - 1 && gapBytes > 0) {
      data.fill(silence, offset, offset + gapBytes);
      offset += gapBytes;
    }
  });
  const fmt = first.fmt;
  const fmtPadded = fmt.length % 2 === 0 ? fmt : new Uint8Array([...fmt, 0]);
  const header = new Uint8Array(12 + fmtPadded.length + 8);
  const headerView = new DataView(header.buffer);
  const encoder = new TextEncoder();
  header.set(encoder.encode("RIFF"), 0);
  headerView.setUint32(4, 4 + fmtPadded.length + 8 + data.length, true);
  header.set(encoder.encode("WAVE"), 8);
  header.set(fmtPadded, 12);
  header.set(encoder.encode("data"), 12 + fmtPadded.length);
  headerView.setUint32(12 + fmtPadded.length + 4, data.length, true);
  const output = new Uint8Array(header.length + data.length);
  output.set(header, 0);
  output.set(data, header.length);
  return output;
}

async function fetchWav(url: string, label: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not read the narration for ${label}.`);
  return new Uint8Array(await response.arrayBuffer());
}

/** Encode PCM WAV bytes to a smaller MP3 so the upload fits storage limits. */
async function encodeMp3(wav: Uint8Array): Promise<Uint8Array> {
  const parsed = parseWav(wav);
  if (parsed.bitsPerSample !== 16) {
    throw new Error("The narration audio format is not supported for publishing.");
  }
  const channels = parsed.channels >= 2 ? 2 : 1;
  const samples = new Int16Array(
    parsed.data.buffer,
    parsed.data.byteOffset,
    Math.floor(parsed.data.length / 2),
  );
  const frames = Math.floor(samples.length / channels);
  const encoder = new Mp3Encoder(channels, parsed.sampleRate, channels > 1 ? MP3_KBPS * 2 : MP3_KBPS);
  const chunks: Uint8Array[] = [];
  const blockFrames = 1152;
  for (let start = 0; start < frames; start += blockFrames) {
    const count = Math.min(blockFrames, frames - start);
    let left: Int16Array;
    let right: Int16Array | undefined;
    if (channels > 1) {
      left = new Int16Array(count);
      right = new Int16Array(count);
      for (let i = 0; i < count; i += 1) {
        const frame = (start + i) * channels;
        left[i] = samples[frame];
        right[i] = samples[frame + 1];
      }
    } else {
      left = samples.subarray(start, start + count);
    }
    const out = encoder.encodeBuffer(left, right);
    if (out.length > 0) chunks.push(new Uint8Array(out));
    // Let the page repaint so the publish spinner keeps moving on long books.
    if (start > 0 && start % (blockFrames * 200) === 0) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  const tail = encoder.flush();
  if (tail.length > 0) chunks.push(new Uint8Array(tail));
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

/**
 * Builds one audio file (WAV) for a narrated book so it can be uploaded to
 * KudiPlace. Uses the assembled file when it exists; otherwise joins the
 * chapter narrations on the client.
 */
export async function buildBookAudioFile(
  book: BookmakerBook,
  fileNameBase: string,
): Promise<File> {
  const audiobook = book.audiobook;
  const chapters = [...(audiobook?.chapters ?? [])]
    .filter((chapter) => chapter.path)
    .sort((a, b) => Number(a.number) - Number(b.number));
  if (chapters.length === 0) {
    throw new Error("Narrate the audiobook first, then publish the audio.");
  }

  const urls = await resolveAudiobookUrls(audiobook);
  let bytes: Uint8Array;

  if (audiobook?.full?.path && urls[audiobook.full.path]) {
    bytes = await fetchWav(urls[audiobook.full.path], "the full audiobook");
  } else {
    const parts: Uint8Array[] = [];
    for (const chapter of chapters) {
      const url = chapter.path ? urls[chapter.path] : undefined;
      if (!url) throw new Error(`Could not read chapter ${chapter.number} audio.`);
      parts.push(await fetchWav(url, `chapter ${chapter.number}`));
    }
    bytes = concatWav(parts, 0.5);
  }

  const mp3 = await encodeMp3(bytes);
  if (mp3.byteLength > MAX_AUDIO_BYTES) {
    throw new Error(
      "This audiobook is too large to publish (over 200 MB). Try a shorter book or fewer chapters.",
    );
  }

  return new File([mp3], `${fileNameBase}.mp3`, { type: "audio/mpeg" });
}
