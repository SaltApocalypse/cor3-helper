import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildBundle, type BuildBundleResult } from '../../tools/release/bundle.js';
import type { ReleasePayload } from '../../application/update/ports.js';
import { WebCryptoBundleCodec } from './bundle-codec.js';

const VERSION = '2.1.2-salta';

function makeKeyPair() {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const spki = publicKey.export({ format: 'der', type: 'spki' });
    return { privateKey, publicKeyBase64: spki.subarray(spki.byteLength - 32).toString('base64') };
}

function writeDist(root: string, name: string, marker: string): string {
    const dist = join(root, name);
    mkdirSync(join(dist, 'icon'), { recursive: true });
    writeFileSync(
        join(dist, 'manifest.json'),
        JSON.stringify({ manifest_version: 3, version: '2.1.2', version_name: VERSION }),
    );
    writeFileSync(join(dist, 'background.js'), marker);
    writeFileSync(join(dist, 'icon', 'favicon16.png'), Buffer.from([1, 2, 3, 4]));
    return dist;
}

describe('WebCryptoBundleCodec', () => {
    let root: string;
    let built: BuildBundleResult;
    let keys: ReturnType<typeof makeKeyPair>;

    beforeEach(() => {
        root = mkdtempSync(join(tmpdir(), 'cor3-codec-'));
        built = buildBundle({
            distDir: writeDist(root, 'dist', 'console.log("hi");'),
            outDir: join(root, 'out'),
            version: VERSION,
        });
        keys = makeKeyPair();
    });

    afterEach(() => {
        rmSync(root, { recursive: true, force: true });
    });

    function payload(overrides: Partial<ReleasePayload> = {}): ReleasePayload {
        const checksumsBytes = new Uint8Array(readFileSync(built.checksumsPath));
        const signatureBytes = new Uint8Array(sign(null, checksumsBytes, keys.privateKey));
        return {
            version: VERSION,
            archiveBytes: new Uint8Array(readFileSync(built.archivePath)),
            checksumsBytes,
            signatureBytes,
            ...overrides,
        };
    }

    it('accepts a correctly signed archive and exposes every file', async () => {
        const codec = new WebCryptoBundleCodec(keys.publicKeyBase64);
        const result = await codec.verifyAndDecode(payload());
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.value.checksums.version).toBe(VERSION);
        expect([...result.value.contents.keys()].sort()).toEqual([
            'background.js',
            'icon/favicon16.png',
            'manifest.json',
        ]);
        expect(new TextDecoder().decode(result.value.contents.get('background.js'))).toBe('console.log("hi");');
    });

    it('rejects a signature made with a different key', async () => {
        const other = makeKeyPair();
        const codec = new WebCryptoBundleCodec(other.publicKeyBase64);
        const result = await codec.verifyAndDecode(payload());
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.code).toBe('SIGNATURE_INVALID');
    });

    it('rejects an archive that does not match the signed checksum', async () => {
        const other = buildBundle({
            distDir: writeDist(root, 'dist2', 'console.log("different");'),
            outDir: join(root, 'out2'),
            version: VERSION,
        });
        const codec = new WebCryptoBundleCodec(keys.publicKeyBase64);
        const result = await codec.verifyAndDecode(
            payload({
                archiveBytes: new Uint8Array(readFileSync(other.archivePath)),
            }),
        );
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.code).toBe('CHECKSUM_MISMATCH');
    });

    it('rejects a payload whose version does not match the request', async () => {
        const codec = new WebCryptoBundleCodec(keys.publicKeyBase64);
        const result = await codec.verifyAndDecode(payload({ version: '9.9.9' }));
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.code).toBe('BUNDLE_INVALID');
    });

    it('is byte-for-byte reproducible for the same input', () => {
        const again = buildBundle({
            distDir: writeDist(root, 'dist3', 'console.log("hi");'),
            outDir: join(root, 'out3'),
            version: VERSION,
        });
        expect(again.archiveSha256).toBe(built.archiveSha256);
    });
});
