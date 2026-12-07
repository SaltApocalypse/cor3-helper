import { asBlobPart } from './bytes.js';

/**
 * Minimal `tar.gz` reader for release archives.
 *
 * Deliberately dependency-free: `DecompressionStream('gzip')` is a platform API
 * and a ustar header is a fixed 512-byte record, so a zip library (and its
 * central-directory/DEFLATE surface) is not needed. Only regular files are
 * supported — release archives never contain symlinks, devices or directories.
 */

const BLOCK = 512;
const textDecoder = new TextDecoder('utf-8');

export interface ArchiveEntry {
    readonly path: string;
    readonly bytes: Uint8Array;
}

function readString(block: Uint8Array, offset: number, length: number): string {
    const end = Math.min(offset + length, block.length);
    let cursor = offset;
    while (cursor < end && block[cursor] !== 0) cursor += 1;
    return textDecoder.decode(block.subarray(offset, cursor));
}

function readOctal(block: Uint8Array, offset: number, length: number): number {
    const text = readString(block, offset, length).trim();
    if (text.length === 0) return 0;
    const value = Number.parseInt(text, 8);
    return Number.isFinite(value) && value >= 0 ? value : 0;
}

function isZeroBlock(block: Uint8Array): boolean {
    for (const byte of block) {
        if (byte !== 0) return false;
    }
    return true;
}

/** Parses an uncompressed ustar archive. Throws on a truncated or malformed one. */
export function decodeTar(input: Uint8Array): ArchiveEntry[] {
    const entries: ArchiveEntry[] = [];
    let offset = 0;
    while (offset + BLOCK <= input.length) {
        const header = input.subarray(offset, offset + BLOCK);
        if (isZeroBlock(header)) break;

        const name = readString(header, 0, 100);
        const prefix = readString(header, 345, 155);
        const size = readOctal(header, 124, 12);
        const typeFlag = header[156] ?? 0;
        const type = typeFlag === 0 ? '0' : String.fromCharCode(typeFlag);
        const path = prefix.length > 0 ? `${prefix}/${name}` : name;

        offset += BLOCK;
        const dataEnd = offset + size;
        if (dataEnd > input.length) throw new Error(`tar archive truncated while reading ${path}`);

        if ((type === '0' || type === '') && path.length > 0) {
            entries.push({ path, bytes: input.subarray(offset, dataEnd) });
        }
        offset += Math.ceil(size / BLOCK) * BLOCK;
    }
    return entries;
}

export async function gunzip(input: Uint8Array): Promise<Uint8Array> {
    const stream = new Blob([asBlobPart(input)]).stream().pipeThrough(new DecompressionStream('gzip'));
    const buffer = await new Response(stream).arrayBuffer();
    return new Uint8Array(buffer);
}

/** Decompresses and unpacks a release archive. */
export async function decodeBundleArchive(input: Uint8Array): Promise<ArchiveEntry[]> {
    return decodeTar(await gunzip(input));
}
