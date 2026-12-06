import * as flatbuffers from 'flatbuffers';
import { Model } from '@thatopen/fragments';

export interface FragStreamWorkerRequest {
  readonly requestId: number;
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface FragStreamWorkerResponse {
  readonly requestId: number;
  readonly ok: boolean;
  readonly compressedByteLength: number;
  readonly rawByteLength: number;
  readonly guidCount: number;
  readonly categoryCount: number;
  readonly representationCount: number;
  readonly sampleCount: number;
  readonly sampleGuids: readonly string[];
  readonly elapsedMs: number;
  readonly error?: string;
}

async function inflateZlibBytes(compressed: Uint8Array): Promise<Uint8Array> {
  // @thatopen/fragments compresses .frag buffers with zlib (0x78 header)
  if (compressed.length < 2 || compressed[0] !== 0x78) {
    return compressed;
  }
  const ds = new DecompressionStream('deflate');
  const writer = ds.writable.getWriter();
  const ab = compressed.buffer.slice(compressed.byteOffset, compressed.byteOffset + compressed.byteLength) as ArrayBuffer;
  const writePromise = writer.write(new Uint8Array(ab)).then(() => writer.close());
  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  await writePromise;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const ch of chunks) {
    out.set(ch, offset);
    offset += ch.byteLength;
  }
  return out;
}

self.addEventListener('message', async (ev: MessageEvent<FragStreamWorkerRequest>) => {
  const { requestId, url, headers } = ev.data;
  const t0 = performance.now();
  try {
    const res = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      headers: headers ? { ...headers } : undefined,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const buf = new Uint8Array(await res.arrayBuffer());
    const raw = await inflateZlibBytes(buf);
    const bb = new flatbuffers.ByteBuffer(raw);
    const fbModel = Model.getRootAsModel(bb);
    const meshes = fbModel.meshes();

    const guidCount = fbModel.guidsLength();
    const sampleGuids: string[] = [];
    for (let i = 0; i < Math.min(8, guidCount); i++) {
      const g = fbModel.guids(i);
      if (typeof g === 'string' && g) sampleGuids.push(g);
    }

    const payload: FragStreamWorkerResponse = {
      requestId,
      ok: true,
      compressedByteLength: buf.byteLength,
      rawByteLength: raw.byteLength,
      guidCount,
      categoryCount: fbModel.categoriesLength(),
      representationCount: meshes ? meshes.representationsLength() : 0,
      sampleCount: meshes ? meshes.samplesLength() : 0,
      sampleGuids,
      elapsedMs: Math.round(performance.now() - t0),
    };
    self.postMessage(payload);
  } catch (err) {
    const payload: FragStreamWorkerResponse = {
      requestId,
      ok: false,
      compressedByteLength: 0,
      rawByteLength: 0,
      guidCount: 0,
      categoryCount: 0,
      representationCount: 0,
      sampleCount: 0,
      sampleGuids: [],
      elapsedMs: Math.round(performance.now() - t0),
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(payload);
  }
});
