import { describe, expect, it } from 'vitest';
import { createTarGz } from '../../tools/release/bundle.js';
import { decodeBundleArchive, decodeTar, gunzip } from './bundle-decoder.js';

function bytesOf(text: string): Buffer {
    return Buffer.from(text, 'utf8');
}

describe('decodeTar', () => {
    it('round-trips entries written by the release packer', async () => {
        const archive = createTarGz(
            [
                { path: 'manifest.json', bytes: bytesOf('{"version":"2.1.2"}') },
                { path: 'background.js', bytes: bytesOf('console.log(1)') },
                { path: 'icon/favicon16.png', bytes: Buffer.from([0, 1, 2, 3, 255]) },
            ],
            1_700_000_000,
        );

        const entries = await decodeBundleArchive(new Uint8Array(archive));
        expect(entries.map((entry) => entry.path)).toEqual(['manifest.json', 'background.js', 'icon/favicon16.png']);
        expect(new TextDecoder().decode(entries[0]?.bytes)).toBe('{"version":"2.1.2"}');
        expect([...(entries[2]?.bytes ?? [])]).toEqual([0, 1, 2, 3, 255]);
    });

    it('handles a file whose size is an exact block multiple', async () => {
        const archive = createTarGz([{ path: 'block.bin', bytes: Buffer.alloc(512, 7) }], 1_700_000_000);
        const entries = await decodeBundleArchive(new Uint8Array(archive));
        expect(entries).toHaveLength(1);
        expect(entries[0]?.bytes.byteLength).toBe(512);
    });

    it('rejects a truncated archive instead of returning partial data', async () => {
        const archive = createTarGz([{ path: 'a.txt', bytes: Buffer.alloc(2048, 9) }], 1_700_000_000);
        const tar = await gunzip(new Uint8Array(archive));
        // Header is intact but the payload is cut short, which must not silently
        // yield a shorter file.
        expect(() => decodeTar(tar.subarray(0, 700))).toThrow();
    });

    it('ignores the trailing zero blocks', async () => {
        const archive = createTarGz([{ path: 'a.txt', bytes: bytesOf('x') }], 1_700_000_000);
        expect(await decodeBundleArchive(new Uint8Array(archive))).toHaveLength(1);
    });
});
