import { createHash } from 'node:crypto';

/**
 * buildingSMART IFC4 64-character Base64 alphabet used for compressed 22-char `IfcGloballyUniqueId`.
 * Characters: '0'-'9' (0..9), 'A'-'Z' (10..35), 'a'-'z' (36..61), '_' (62), '$' (63).
 */
export const IFC_BASE64_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';

/** DNS-rooted fixed Vanto OpenBIM namespace seed for deterministic RFC 4122 UUIDv5 derivation. */
const VANTO_ROOT_NAMESPACE_BYTES = Buffer.from('6ba7b8109dad11d180b400c04fd430c8', 'hex');

export const IFC_GLOBAL_ID_REGEX = /^[0-3][0-9A-Za-z_$]{21}$/;

/** Returns true iff `id` is a syntactically valid 22-char IFC4 Base64 GlobalId. */
export function isValidIfcGlobalId(id: string): boolean {
  return IFC_GLOBAL_ID_REGEX.test(id);
}

/**
 * Generates an RFC 4122 UUIDv5 16-byte buffer from a 16-byte namespace UUID and a UTF-8 name.
 * Version nibble (octet 6 high nibble) = 0x5, RFC 4122 variant (octet 8 top 2 bits) = 0b10.
 */
export function uuidv5Bytes(namespaceBytes: Uint8Array, canonicalKey: string): Buffer {
  const digest = createHash('sha1')
    .update(namespaceBytes)
    .update(Buffer.from(canonicalKey, 'utf8'))
    .digest();
  const out = Buffer.from(digest.subarray(0, 16));
  out[6] = (out[6]! & 0x0f) | 0x50; // UUID version 5
  out[8] = (out[8]! & 0x3f) | 0x80; // RFC 4122 variant 10xx
  return out;
}

/** Formats 16 UUID bytes into standard lowercase hyphenated UUID string. */
export function formatUuidBytes(bytes: Uint8Array): string {
  const hex = Buffer.from(bytes.subarray(0, 16)).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** Parses a hyphenated or compact 32-hex UUID string into 16 bytes. */
export function parseUuidToBytes(uuid: string): Buffer {
  const clean = uuid.replace(/-/g, '');
  if (!/^[0-9a-fA-F]{32}$/.test(clean)) {
    return uuidv5Bytes(VANTO_ROOT_NAMESPACE_BYTES, uuid);
  }
  return Buffer.from(clean, 'hex');
}

/**
 * Derives a stable, deterministic project-level RFC 4122 UUIDv5 string from a stable
 * project or building identifier. Survives geometry edits, wall moves, and floor additions.
 */
export function deriveProjectNamespaceUuid(projectOrBuildingId: string): string {
  const nsBytes = uuidv5Bytes(VANTO_ROOT_NAMESPACE_BYTES, `vanto:openbim:project:${projectOrBuildingId || 'default'}`);
  return formatUuidBytes(nsBytes);
}

/**
 * Compresses a 128-bit UUID (16 bytes) into buildingSMART's lossless 22-character IFC Base64 GlobalId.
 * Exact bit-packing:
 * - Chars 0..1 encode byte[0] as `[b0 >> 6, b0 & 63]` -> leading char is strictly '0'|'1'|'2'|'3'.
 * - Chars 2..21 encode bytes[1..15] in 5 groups of 3 bytes (24 bits -> 4 Base64 chars each).
 */
export function compressUuidBytesToIfcGlobalId(bytes: Uint8Array): string {
  if (bytes.length < 16) {
    throw new Error(`Expected 16 UUID bytes, got ${bytes.length}`);
  }
  const b0 = bytes[0]!;
  let result = IFC_BASE64_CHARS[(b0 >> 6) & 0x03]! + IFC_BASE64_CHARS[b0 & 0x3f]!;
  for (let i = 1; i < 16; i += 3) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    result +=
      IFC_BASE64_CHARS[(n >> 18) & 0x3f]! +
      IFC_BASE64_CHARS[(n >> 12) & 0x3f]! +
      IFC_BASE64_CHARS[(n >> 6) & 0x3f]! +
      IFC_BASE64_CHARS[n & 0x3f]!;
  }
  return result;
}

/**
 * Deterministic UUIDv5 -> 22-character IFC4 `GlobalId` converter.
 * Given the same `namespaceUuid` and `canonicalKey`, always returns the exact same 22-char ID.
 */
export function uuidv5ToIfcGlobalId(namespaceUuid: string, canonicalKey: string): string {
  const nsBytes = parseUuidToBytes(namespaceUuid);
  const entityBytes = uuidv5Bytes(nsBytes, canonicalKey);
  return compressUuidBytesToIfcGlobalId(entityBytes);
}

/**
 * Deterministic 22-char IFC4 `GlobalId` helper backed by RFC 4122 UUIDv5.
 * When `namespaceKey` is supplied, derives `deriveProjectNamespaceUuid(namespaceKey)` first.
 */
export function deterministicGlobalId(canonicalKey: string, namespaceKey = 'vanto-default-project'): string {
  const projectNs = deriveProjectNamespaceUuid(namespaceKey);
  return uuidv5ToIfcGlobalId(projectNs, canonicalKey);
}
