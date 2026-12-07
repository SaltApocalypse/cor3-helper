/**
 * Bridges the typed-array variance gap between TypeScript 7 and the DOM APIs.
 *
 * TS 7 parameterises `Uint8Array` by its backing buffer, so a view produced by
 * `subarray()` is `Uint8Array<ArrayBufferLike>` and no longer assignable to
 * `BufferSource` / `BlobPart` / `FileSystemWriteChunkType`. The values are the
 * same at runtime; these helpers keep the cast in one documented place instead
 * of scattering `as unknown as` through the adapters.
 */

export function asBufferSource(value: Uint8Array): BufferSource {
    return value as unknown as BufferSource;
}

export function asBlobPart(value: Uint8Array): BlobPart {
    return value as unknown as BlobPart;
}

export function asWriteChunk(value: Uint8Array): FileSystemWriteChunkType {
    return value as unknown as FileSystemWriteChunkType;
}
