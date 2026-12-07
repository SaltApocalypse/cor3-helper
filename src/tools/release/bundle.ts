/**
 * Builds a release archive from `dist/`.
 *
 * Output (under `release-out/<version>/`):
 *   bundle.tar.gz     deterministic gzip'd ustar archive of the dist contents
 *   checksums.json    signed manifest: archive hash + per-file hashes
 *
 * `bundle.tar.gz` is what the updater installs. It is published to the `release`
 * branch rather than attached to the GitHub release: release assets redirect to
 * a host the extension has no permission to reach, and attaching the same bytes
 * twice would just be two names for one file. Users who want a manual download
 * take the zip, whose entries are the same `dist/` files. There is no manifest
 * *inside* the archive — the signed `checksums.json` is the only file list.
 *
 * tar.gz rather than zip on purpose: the client only needs
 * `DecompressionStream('gzip')` plus a 512-byte header reader, so the extension
 * ships no archive library at all.
 *
 * Usage:
 *   node dist-tools/bundle.cjs [--dist dist] [--out release-out] [--version <v>]
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { gzipSync } from 'node:zlib';

const BLOCK = 512;
/** Never shipped: build metadata that would make the archive self-referential. */
const EXCLUDED = new Set(['checksums.json', 'checksums.json.sig']);

export interface BundleFileEntry {
    readonly path: string;
    readonly sha256: string;
    readonly size: number;
}

export interface ReleaseChecksums {
    readonly schema: 1;
    readonly version: string;
    readonly archiveSha256: string;
    readonly archiveSize: number;
    readonly files: readonly BundleFileEntry[];
}

function sha256(bytes: Buffer): string {
    return createHash('sha256').update(bytes).digest('hex');
}

function writeOctal(buffer: Buffer, offset: number, length: number, value: number): void {
    buffer.write(value.toString(8).padStart(length - 1, '0'), offset, length - 1, 'ascii');
    buffer[offset + length - 1] = 0;
}

/** ustar splits long paths into a 155-byte prefix and a 100-byte name. */
function splitUstarPath(path: string): { prefix: string; name: string } {
    if (Buffer.byteLength(path) <= 100) return { prefix: '', name: path };
    for (let index = path.length - 1; index > 0; index -= 1) {
        if (path[index] !== '/') continue;
        const prefix = path.slice(0, index);
        const name = path.slice(index + 1);
        if (Buffer.byteLength(name) <= 100 && Buffer.byteLength(prefix) <= 155) return { prefix, name };
    }
    throw new Error(`path too long for ustar: ${path}`);
}

function tarHeader(path: string, size: number, mtimeSeconds: number): Buffer {
    const header = Buffer.alloc(BLOCK, 0);
    const { prefix, name } = splitUstarPath(path);
    header.write(name, 0, 100, 'utf8');
    writeOctal(header, 100, 8, 0o644);
    writeOctal(header, 108, 8, 0);
    writeOctal(header, 116, 8, 0);
    writeOctal(header, 124, 12, size);
    writeOctal(header, 136, 12, mtimeSeconds);
    header.write('        ', 148, 8, 'ascii');
    header[156] = '0'.charCodeAt(0);
    header.write('ustar\0', 257, 6, 'ascii');
    header.write('00', 263, 2, 'ascii');
    if (prefix.length > 0) header.write(prefix, 345, 155, 'utf8');

    let checksum = 0;
    for (const byte of header) checksum += byte;
    header.write(checksum.toString(8).padStart(6, '0'), 148, 6, 'ascii');
    header[154] = 0;
    header[155] = 0x20;
    return header;
}

/**
 * Deterministic archive: entries are written in the given order with fixed
 * ownership and mtime, so the same input always produces the same bytes and the
 * published checksums stay meaningful.
 */
export function createTarGz(entries: readonly { path: string; bytes: Buffer }[], mtimeSeconds: number): Buffer {
    const chunks: Buffer[] = [];
    for (const entry of entries) {
        chunks.push(tarHeader(entry.path, entry.bytes.byteLength, mtimeSeconds));
        chunks.push(entry.bytes);
        const padding = (BLOCK - (entry.bytes.byteLength % BLOCK)) % BLOCK;
        if (padding > 0) chunks.push(Buffer.alloc(padding, 0));
    }
    chunks.push(Buffer.alloc(BLOCK * 2, 0));
    return gzipSync(Buffer.concat(chunks), { level: 9 });
}

function walkDist(root: string, dir: string, out: string[]): void {
    for (const name of readdirSync(dir).sort()) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walkDist(root, path, out);
        else out.push(relative(root, path).replaceAll('\\', '/'));
    }
}

export interface BuildBundleOptions {
    readonly distDir: string;
    readonly outDir: string;
    readonly version?: string;
    /**
     * Entry mtime, in seconds. Defaults to 0 so the same input always yields the
     * same bytes; CI passes the commit timestamp to keep it meaningful.
     */
    readonly mtimeSeconds?: number;
}

export interface BuildBundleResult {
    readonly version: string;
    readonly archivePath: string;
    readonly checksumsPath: string;
    readonly archiveSha256: string;
    readonly archiveSize: number;
    readonly fileCount: number;
}

export function buildBundle(options: BuildBundleOptions): BuildBundleResult {
    const distDir = options.distDir;
    const manifestPath = join(distDir, 'manifest.json');
    if (!existsSync(manifestPath)) throw new Error(`dist manifest not found: ${manifestPath}`);

    const distManifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
        version?: unknown;
        version_name?: unknown;
    };
    const version =
        options.version ??
        (typeof distManifest.version_name === 'string' ? distManifest.version_name : undefined) ??
        (typeof distManifest.version === 'string' ? distManifest.version : undefined);
    if (!version) throw new Error('cannot determine the version to bundle');

    const paths: string[] = [];
    walkDist(distDir, distDir, paths);

    const files: BundleFileEntry[] = [];
    const entries: { path: string; bytes: Buffer }[] = [];
    for (const path of paths) {
        if (EXCLUDED.has(basename(path))) continue;
        const bytes = readFileSync(join(distDir, path));
        files.push({ path, sha256: sha256(bytes), size: bytes.byteLength });
        entries.push({ path, bytes });
    }
    if (!files.some((file) => file.path === 'manifest.json')) {
        throw new Error('dist has no manifest.json at its root');
    }

    const archive = createTarGz(entries, options.mtimeSeconds ?? 0);
    const checksums: ReleaseChecksums = {
        schema: 1,
        version,
        archiveSha256: sha256(archive),
        archiveSize: archive.byteLength,
        files,
    };

    const outDir = join(options.outDir, version);
    mkdirSync(outDir, { recursive: true });
    const archivePath = join(outDir, 'bundle.tar.gz');
    const checksumsPath = join(outDir, 'checksums.json');
    writeFileSync(archivePath, archive);
    writeFileSync(checksumsPath, `${JSON.stringify(checksums, null, 2)}\n`, 'utf8');

    return {
        version,
        archivePath,
        checksumsPath,
        archiveSha256: checksums.archiveSha256,
        archiveSize: checksums.archiveSize,
        fileCount: files.length,
    };
}

function main(): void {
    const args = process.argv.slice(2);
    const option = (name: string, fallback: string): string => {
        const index = args.indexOf(`--${name}`);
        return index >= 0 && args[index + 1] ? (args[index + 1] as string) : fallback;
    };
    const result = buildBundle({
        distDir: option('dist', 'dist'),
        outDir: option('out', 'release-out'),
        ...(option('version', '') ? { version: option('version', '') } : {}),
        ...(option('mtime', '') ? { mtimeSeconds: Number(option('mtime', '0')) } : {}),
    });
    console.log(`bundled ${result.version}: ${result.fileCount} files, ${result.archiveSize} bytes`);
    console.log(`  ${result.archivePath}`);
    console.log(`  ${result.checksumsPath}`);
    console.log(`  sha256 ${result.archiveSha256}`);
}

if (process.argv[1] && basename(process.argv[1]).startsWith('bundle')) main();
