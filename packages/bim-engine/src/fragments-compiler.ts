import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import * as flatbuffers from 'flatbuffers';
import { IfcImporter, Model } from '@thatopen/fragments';

export interface FragmentsCompilationResult {
  readonly fragBytes: Uint8Array;
  readonly compressedByteLength: number;
  readonly rawByteLength: number;
  readonly compressionRatio: number;
  readonly format: 'thatopen-fragments-3.6';
  readonly metadata: {
    readonly guidCount: number;
    readonly localIdCount: number;
    readonly categoryCount: number;
    readonly representationCount: number;
    readonly sampleCount: number;
  };
}

function resolveWebIfcWasmDir(): string {
  const candidates: string[] = [
    // Packaged backends may start outside the project directory.
    ...(typeof __dirname === 'string' ? [__dirname] : []),
    path.join(process.cwd(), 'packages', 'backend', 'dist-server'),
    path.join(process.cwd(), 'dist-server'),
    path.join(process.cwd(), 'packages', 'frontend', 'public', 'wasm'),
    path.join(process.cwd(), 'packages', 'bim-engine', 'node_modules', 'web-ifc'),
    path.join(process.cwd(), 'node_modules', 'web-ifc'),
  ];
  try {
    const req = createRequire(import.meta.url);
    candidates.unshift(path.dirname(req.resolve('web-ifc')));
  } catch {
    // Ignore when bundled into CJS dist-server where dist-server itself hosts web-ifc.wasm
  }
  for (const dir of candidates) {
    if (existsSync(path.join(dir, 'web-ifc-node.wasm'))) {
      return dir.endsWith(path.sep) ? dir : `${dir}${path.sep}`;
    }
  }
  throw new Error('Missing web-ifc-node.wasm. Rebuild the backend with its Web IFC assets.');
}

/**
 * Inspects a binary FlatBuffers `.frag` buffer (`@thatopen/fragments@3.6.x`) without external CDN calls.
 */
export function inspectFragmentsBuffer(fragBytes: Uint8Array): FragmentsCompilationResult['metadata'] & {
  rawByteLength: number;
  compressedByteLength: number;
} {
  let raw: Uint8Array;
  // Zlib stream header (0x78 ...) compressed by IfcImporter (raw: false)
  if (fragBytes.length >= 2 && fragBytes[0] === 0x78) {
    raw = new Uint8Array(inflateSync(fragBytes));
  } else {
    raw = fragBytes;
  }
  const bb = new flatbuffers.ByteBuffer(raw);
  const model = Model.getRootAsModel(bb);
  const meshes = model.meshes();
  return {
    compressedByteLength: fragBytes.length,
    rawByteLength: raw.length,
    guidCount: model.guidsLength(),
    localIdCount: model.localIdsLength(),
    categoryCount: model.categoriesLength(),
    representationCount: meshes ? meshes.representationsLength() : 0,
    sampleCount: meshes ? meshes.samplesLength() : 0,
  };
}

/**
 * Pre-compiles an IFC4 STEP string server-side into compact binary FlatBuffers `.frag`
 * via `@thatopen/fragments` + self-hosted `web-ifc` WASM (`0` browser runtime `.ifc` parsing needed).
 */
export async function compileIfcToFragments(ifcStepContent: string): Promise<FragmentsCompilationResult> {
  const importer = new IfcImporter();
  importer.wasm = { path: resolveWebIfcWasmDir(), absolute: true };
  importer.parseOnce = true;

  const bytes = new TextEncoder().encode(ifcStepContent);
  const fragBytes = await importer.process({ bytes, raw: false });
  const stats = inspectFragmentsBuffer(fragBytes);

  const compressionRatio =
    bytes.length > 0 ? Math.round((fragBytes.length / bytes.length) * 1000) / 1000 : 1;

  return {
    fragBytes,
    compressedByteLength: stats.compressedByteLength,
    rawByteLength: stats.rawByteLength,
    compressionRatio,
    format: 'thatopen-fragments-3.6',
    metadata: {
      guidCount: stats.guidCount,
      localIdCount: stats.localIdCount,
      categoryCount: stats.categoryCount,
      representationCount: stats.representationCount,
      sampleCount: stats.sampleCount,
    },
  };
}
