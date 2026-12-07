import { releaseChecksumsSchema, type InstallError } from '../../contracts/update-install.js';
import type { Result } from '../../kernel/result.js';
import { err, ok } from '../../kernel/result.js';
import type { BundleCodecPort, DecodedBundle, ReleasePayload } from '../../application/update/ports.js';
import { decodeBundleArchive } from './bundle-decoder.js';
import { asBufferSource } from './bytes.js';
import { RELEASE_PUBLIC_KEY_BASE64 } from './release-public-key.js';

/**
 * Verifies and unpacks a release archive.
 *
 * Trust chain: signature over `checksums.json` → archive hash → per-file hashes.
 * Hashing alone proves nothing about authenticity (the hashes travel over the
 * same channel as the bytes), so the Ed25519 signature is the actual gate and it
 * runs first.
 *
 * There is no manifest inside the archive: `checksums.json` is the only file
 * list, so the signed data and the installed data cannot disagree.
 *
 * Only `RELEASE_PUBLIC_KEY_BASE64` is accepted here, never the "previous" key
 * that `sign.ts` honours during a rotation. Verification has to stay single-key:
 * accepting a retired key would keep it valid forever, which is the opposite of
 * what rotating a trust root is supposed to achieve.
 */

const textDecoder = new TextDecoder('utf-8');

function toHex(buffer: ArrayBuffer): string {
    let out = '';
    for (const byte of new Uint8Array(buffer)) out += byte.toString(16).padStart(2, '0');
    return out;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', asBufferSource(bytes));
    return toHex(digest);
}

function base64ToBytes(value: string): Uint8Array {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
}

function failure(code: InstallError['code'], message: string, detail?: string): InstallError {
    return detail === undefined ? { code, message } : { code, message, detail };
}

/** Accepts archives packed with `tar -C dist .`, which prefixes entries with `./`. */
function normalizeEntryPath(path: string): string {
    return path.startsWith('./') ? path.slice(2) : path;
}

export class WebCryptoBundleCodec implements BundleCodecPort {
    private keyPromise: Promise<CryptoKey> | null = null;

    constructor(private readonly publicKeyBase64: string = RELEASE_PUBLIC_KEY_BASE64) {}

    private publicKey(): Promise<CryptoKey> {
        this.keyPromise ??= crypto.subtle.importKey(
            'raw',
            asBufferSource(base64ToBytes(this.publicKeyBase64)),
            { name: 'Ed25519' },
            false,
            ['verify'],
        );
        return this.keyPromise;
    }

    async verifySignature(checksumsBytes: Uint8Array, signatureBytes: Uint8Array): Promise<boolean> {
        try {
            const key = await this.publicKey();
            return await crypto.subtle.verify(
                { name: 'Ed25519' },
                key,
                asBufferSource(signatureBytes),
                asBufferSource(checksumsBytes),
            );
        } catch {
            return false;
        }
    }

    async verifyAndDecode(payload: ReleasePayload): Promise<Result<DecodedBundle, InstallError>> {
        const signatureOk = await this.verifySignature(payload.checksumsBytes, payload.signatureBytes);
        if (!signatureOk) {
            return err(failure('SIGNATURE_INVALID', 'The release signature does not match the published checksums'));
        }

        let checksums;
        try {
            const parsed = releaseChecksumsSchema.safeParse(JSON.parse(textDecoder.decode(payload.checksumsBytes)));
            if (!parsed.success) {
                return err(failure('BUNDLE_INVALID', 'checksums.json has an unexpected shape'));
            }
            checksums = parsed.data;
        } catch {
            return err(failure('BUNDLE_INVALID', 'checksums.json is not valid JSON'));
        }

        if (checksums.version !== payload.version) {
            return err(
                failure(
                    'BUNDLE_INVALID',
                    'checksums.json describes a different version',
                    `checksums=${checksums.version} requested=${payload.version}`,
                ),
            );
        }

        const archiveSha256 = await sha256Hex(payload.archiveBytes);
        if (archiveSha256 !== checksums.archiveSha256) {
            return err(
                failure(
                    'CHECKSUM_MISMATCH',
                    'Downloaded archive does not match the signed checksum',
                    `expected=${checksums.archiveSha256} actual=${archiveSha256}`,
                ),
            );
        }

        let entries;
        try {
            entries = await decodeBundleArchive(payload.archiveBytes);
        } catch (error) {
            return err(failure('BUNDLE_INVALID', 'Archive could not be unpacked', String(error)));
        }

        const byPath = new Map(entries.map((entry) => [normalizeEntryPath(entry.path), entry.bytes]));
        const contents = new Map<string, Uint8Array>();
        for (const file of checksums.files) {
            const bytes = byPath.get(file.path);
            if (!bytes) {
                return err(failure('BUNDLE_INVALID', `Archive is missing ${file.path}`));
            }
            if (bytes.byteLength !== file.size) {
                return err(
                    failure(
                        'CHECKSUM_MISMATCH',
                        `Size mismatch for ${file.path}`,
                        `expected=${file.size} actual=${bytes.byteLength}`,
                    ),
                );
            }
            const actual = await sha256Hex(bytes);
            if (actual !== file.sha256) {
                return err(
                    failure(
                        'CHECKSUM_MISMATCH',
                        `Hash mismatch for ${file.path}`,
                        `expected=${file.sha256} actual=${actual}`,
                    ),
                );
            }
            contents.set(file.path, bytes);
        }

        return ok({ checksums, contents });
    }
}
