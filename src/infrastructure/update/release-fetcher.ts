import type { InstallError } from '../../contracts/update-install.js';
import type { Result } from '../../kernel/result.js';
import { err, ok } from '../../kernel/result.js';
import { isValidVersion } from '../../kernel/version.js';
import type { ReleasePayload, ReleasePort } from '../../application/update/ports.js';

/**
 * Fetches the archive, the signed checksums and the signature for a version.
 *
 * Hosted on the release branch, served by `raw.githubusercontent.com`, which the
 * manifest already grants for this repository on *any* branch — adding a new
 * host here would trigger a permission increase, and a permission increase
 * disables the extension instead of updating it. Release assets are not an
 * option for the same reason: they redirect to `release-assets.githubusercontent.com`,
 * which is not permitted and sends no CORS header.
 *
 * Downloads are retried with exponential backoff and resume from the last byte
 * received via a `Range` request. The archive is ~1.5 MB over a host that
 * occasionally stalls mid-body, and restarting from zero each time is the
 * difference between "the update works on a flaky connection" and "it never
 * finishes" — a half-read body is still useful, so it is kept.
 */

export const DEFAULT_RELEASE_BASE_URL = 'https://raw.githubusercontent.com/SaltApocalypse/cor3-helper/v2/bundles';

export const RELEASE_ARCHIVE_FILE = 'bundle.tar.gz';
export const RELEASE_CHECKSUMS_FILE = 'checksums.json';
export const RELEASE_SIGNATURE_FILE = 'checksums.json.sig';

/** Total attempts per file, including the first one. */
export const DEFAULT_ATTEMPTS = 3;
/** Base delay for the exponential backoff between attempts. */
export const DEFAULT_BACKOFF_MS = 400;

export interface ReleaseFetcherOptions {
    readonly baseUrl?: string;
    readonly fetchImpl?: typeof fetch;
    readonly timeoutMs?: number;
    readonly attempts?: number;
    readonly backoffMs?: number;
    /** Injected so tests do not wait. */
    readonly sleep?: (ms: number) => Promise<void>;
}

function failure(code: InstallError['code'], message: string, detail?: string): InstallError {
    return detail === undefined ? { code, message } : { code, message, detail };
}

/** Decodes the base64 signature body into raw bytes. */
export function decodeSignatureText(text: string): Uint8Array {
    const binary = atob(text.trim());
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
}

function concatChunks(chunks: readonly Uint8Array[], size: number): Uint8Array {
    if (chunks.length === 0) return new Uint8Array(0);
    if (chunks.length === 1) return chunks[0] ?? new Uint8Array(0);
    const out = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return out;
}

export class RawReleaseFetcher implements ReleasePort {
    private readonly baseUrl: string;
    private readonly fetchImpl: typeof fetch;
    private readonly timeoutMs: number;
    private readonly attempts: number;
    private readonly backoffMs: number;
    private readonly sleep: (ms: number) => Promise<void>;

    constructor(options: ReleaseFetcherOptions = {}) {
        this.baseUrl = (options.baseUrl ?? DEFAULT_RELEASE_BASE_URL).replace(/\/+$/, '');
        // Chrome's fetch requires the global receiver; storing the bare function
        // and calling it as a method throws "Illegal invocation".
        const fetchImpl = options.fetchImpl ?? globalThis.fetch;
        this.fetchImpl = (input, init) => fetchImpl.call(globalThis, input, init);
        this.timeoutMs = options.timeoutMs ?? 30_000;
        this.attempts = Math.max(1, options.attempts ?? DEFAULT_ATTEMPTS);
        this.backoffMs = Math.max(0, options.backoffMs ?? DEFAULT_BACKOFF_MS);
        this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    }

    /**
     * Downloads `url`, resuming from whatever arrived before a failure.
     *
     * Resumption is only trusted when the server answers `206`; a `200` means it
     * ignored the `Range` header and the accumulated bytes are discarded, so a
     * server that does not support ranges still produces a correct download.
     */
    private async download(url: string): Promise<Result<Uint8Array, InstallError>> {
        let chunks: Uint8Array[] = [];
        let received = 0;
        let lastError: InstallError | null = null;

        for (let attempt = 0; attempt < this.attempts; attempt += 1) {
            if (attempt > 0) await this.sleep(this.backoffMs * 2 ** (attempt - 1));

            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), this.timeoutMs);
            try {
                const headers: Record<string, string> = {};
                if (received > 0) headers.Range = `bytes=${received}-`;

                const response = await this.fetchImpl(url, {
                    cache: 'no-store',
                    signal: controller.signal,
                    headers,
                });

                // The range start is past the end of the file: the partial bytes
                // no longer describe this resource, so start clean.
                if (response.status === 416) {
                    chunks = [];
                    received = 0;
                    lastError = failure('DOWNLOAD_FAILED', 'Release asset range was rejected', `HTTP 416 · ${url}`);
                    continue;
                }
                if (!response.ok) {
                    // The status goes into `detail` as well as the message: the
                    // update page renders `detail` under a translated heading, so
                    // leaving it out there is why "HTTP 404" never reached the user.
                    lastError = failure(
                        'DOWNLOAD_FAILED',
                        `Release asset request failed (HTTP ${response.status})`,
                        `HTTP ${response.status} ${response.statusText || ''} · ${url}`.replace('  ', ' '),
                    );
                    // A 4xx will not get better by asking again.
                    if (response.status >= 400 && response.status < 500) return err(lastError);
                    continue;
                }

                if (received > 0 && response.status !== 206) {
                    chunks = [];
                    received = 0;
                }

                const body = response.body;
                if (!body) {
                    const whole = new Uint8Array(await response.arrayBuffer());
                    chunks.push(whole);
                    received += whole.byteLength;
                    return ok(concatChunks(chunks, received));
                }

                const reader = body.getReader();
                for (;;) {
                    const step = await reader.read();
                    if (step.done) break;
                    if (step.value) {
                        chunks.push(step.value);
                        received += step.value.byteLength;
                    }
                }
                return ok(concatChunks(chunks, received));
            } catch (error) {
                // Whatever arrived before the failure stays in `chunks`, so the
                // next attempt asks only for the remainder.
                lastError = failure(
                    'DOWNLOAD_FAILED',
                    controller.signal.aborted ? 'Release asset download timed out' : 'Release asset download failed',
                    `${url}: ${String(error)}`,
                );
            } finally {
                clearTimeout(timer);
            }
        }

        return err(lastError ?? failure('DOWNLOAD_FAILED', 'Release asset download failed', url));
    }

    async fetch(version: string): Promise<Result<ReleasePayload, InstallError>> {
        if (!isValidVersion(version)) {
            return err(failure('VERSION_NOT_NEWER', `Refusing to fetch an invalid version string: ${version}`));
        }
        const base = `${this.baseUrl}/${encodeURIComponent(version)}`;
        const [archive, checksums, signature] = await Promise.all([
            this.download(`${base}/${RELEASE_ARCHIVE_FILE}`),
            this.download(`${base}/${RELEASE_CHECKSUMS_FILE}`),
            this.download(`${base}/${RELEASE_SIGNATURE_FILE}`),
        ]);
        if (!archive.ok) return archive;
        if (!checksums.ok) return checksums;
        if (!signature.ok) return signature;

        return ok({
            version,
            archiveBytes: archive.value,
            checksumsBytes: checksums.value,
            // The `.sig` asset is base64 text so it survives git and raw serving.
            signatureBytes: decodeSignatureText(new TextDecoder().decode(signature.value)),
        });
    }
}
