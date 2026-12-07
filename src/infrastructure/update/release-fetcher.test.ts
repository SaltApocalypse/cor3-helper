import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { DEFAULT_RELEASE_BASE_URL, RawReleaseFetcher } from './release-fetcher.js';

/**
 * A fetch double that can stall mid-body and honours `Range`, so the resume path
 * is exercised the way a flaky connection would exercise it.
 *
 * Attempts are counted per URL, because the three release files are fetched
 * concurrently and a shared counter would hand each of them the other's state.
 */

interface Call {
    readonly url: string;
    readonly range: string | null;
}

interface Plan {
    /** Bytes the archive is made of. */
    readonly body: Uint8Array;
    /** Per attempt at the archive: bytes to deliver before failing, or `null` to finish. */
    readonly attempts: ReadonlyArray<number | null>;
    /** Ignore `Range` and always answer 200 with the whole body. */
    readonly ignoreRange?: boolean;
}

const ARCHIVE_SUFFIX = 'bundle.tar.gz';

function bytes(text: string): Uint8Array {
    return new TextEncoder().encode(text);
}

/** `Uint8Array<ArrayBufferLike>` is not a `BodyInit` under TS7's variance rules. */
function bodyInit(data: Uint8Array): BodyInit {
    const copy = new ArrayBuffer(data.byteLength);
    new Uint8Array(copy).set(data);
    return copy;
}

function archiveCalls(calls: readonly Call[]): readonly Call[] {
    return calls.filter((call) => call.url.endsWith(ARCHIVE_SUFFIX));
}

function fakeFetch(plan: Plan, calls: Call[]) {
    const counts = new Map<string, number>();
    return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const url = String(input);
        const range = new Headers(init?.headers).get('range');
        calls.push({ url, range });

        const attempt = counts.get(url) ?? 0;
        counts.set(url, attempt + 1);

        // Sidecars are small and always succeed; only the archive misbehaves.
        if (!url.endsWith(ARCHIVE_SUFFIX)) {
            return new Response(url.endsWith('.sig') ? 'AA==' : '{}', { status: 200 });
        }

        const limit = plan.attempts[attempt] ?? null;

        if (plan.ignoreRange === true && range !== null) {
            return new Response(bodyInit(plan.body), { status: 200 });
        }

        const start = range === null ? 0 : Number(/bytes=(\d+)-/.exec(range)?.[1] ?? '0');
        const remainder = plan.body.subarray(start);
        const status = range === null ? 200 : 206;

        if (limit === null) return new Response(bodyInit(remainder), { status });

        const delivered = remainder.subarray(0, limit);
        const stream = new ReadableStream<Uint8Array>({
            start(controller) {
                if (delivered.byteLength > 0) controller.enqueue(delivered);
                // Error on a later task: erroring synchronously after `enqueue`
                // discards the queued chunk, so the reader would never see the
                // bytes this attempt is supposed to have delivered.
                setTimeout(() => controller.error(new Error('connection reset')), 0);
            },
        });
        return new Response(stream, { status });
    };
}

function fetcher(plan: Plan, calls: Call[], attempts = 3) {
    return new RawReleaseFetcher({
        baseUrl: 'https://example.test/bundles',
        fetchImpl: fakeFetch(plan, calls) as unknown as typeof fetch,
        attempts,
        backoffMs: 0,
        sleep: async () => undefined,
    });
}

describe('RawReleaseFetcher retry and resume', () => {
    it('resumes from the last received byte after a mid-stream failure', async () => {
        const calls: Call[] = [];
        const instance = fetcher({ body: bytes('0123456789'), attempts: [4, null] }, calls);

        const result = await instance.fetch('2.1.2-salta');

        expect(result.ok).toBe(true);
        if (result.ok) expect(new TextDecoder().decode(result.value.archiveBytes)).toBe('0123456789');
        const archive = archiveCalls(calls);
        expect(archive[0]?.range).toBeNull();
        // The second attempt asks only for what is missing.
        expect(archive[1]?.range).toBe('bytes=4-');
    });

    it('restarts from zero when the server ignores the Range header', async () => {
        const calls: Call[] = [];
        const instance = fetcher({ body: bytes('abcdefgh'), attempts: [3, null], ignoreRange: true }, calls);

        const result = await instance.fetch('2.1.2-salta');

        expect(result.ok).toBe(true);
        // A 200 answer means the partial bytes are discarded, not appended to.
        if (result.ok) expect(new TextDecoder().decode(result.value.archiveBytes)).toBe('abcdefgh');
        expect(archiveCalls(calls)[1]?.range).toBe('bytes=3-');
    });

    it('gives up after the configured number of attempts', async () => {
        const calls: Call[] = [];
        const instance = fetcher({ body: bytes('0123456789'), attempts: [1, 1, 1] }, calls, 3);

        const result = await instance.fetch('2.1.2-salta');

        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.error.code).toBe('DOWNLOAD_FAILED');
            expect(result.error.message).toBe('Release asset download failed');
            expect(result.error.detail).toContain('connection reset');
        }
        expect(archiveCalls(calls)).toHaveLength(3);
    });

    it('does not retry a 404', async () => {
        const calls: Call[] = [];
        const instance = new RawReleaseFetcher({
            baseUrl: 'https://example.test/bundles',
            fetchImpl: (async (input: RequestInfo | URL) => {
                calls.push({ url: String(input), range: null });
                return new Response('missing', { status: 404 });
            }) as unknown as typeof fetch,
            attempts: 3,
            backoffMs: 0,
            sleep: async () => undefined,
        });

        const result = await instance.fetch('2.1.2-salta');

        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.message).toContain('HTTP 404');
        // One attempt per file: a 4xx will not get better by asking again.
        expect(calls).toHaveLength(3);
    });

    it('retries a 5xx and then succeeds', async () => {
        let archiveAttempts = 0;
        const instance = new RawReleaseFetcher({
            baseUrl: 'https://example.test/bundles',
            fetchImpl: (async (input: RequestInfo | URL) => {
                const url = String(input);
                if (!url.endsWith(ARCHIVE_SUFFIX)) {
                    return new Response(url.endsWith('.sig') ? 'AA==' : '{}');
                }
                archiveAttempts += 1;
                if (archiveAttempts === 1) return new Response('busy', { status: 503 });
                return new Response(bodyInit(bytes('archive')));
            }) as unknown as typeof fetch,
            attempts: 3,
            backoffMs: 0,
            sleep: async () => undefined,
        });

        const result = await instance.fetch('2.1.2-salta');

        expect(result.ok).toBe(true);
        expect(archiveAttempts).toBe(2);
    });

    it('refuses an invalid version before touching the network', async () => {
        const calls: Call[] = [];
        const instance = fetcher({ body: bytes('x'), attempts: [null] }, calls);

        const result = await instance.fetch('not a version');

        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.code).toBe('VERSION_NOT_NEWER');
        expect(calls).toHaveLength(0);
    });
});

describe('release host', () => {
    /**
     * The release URL is the one string that can silently break the updater in a
     * way no other check catches: pointing it at a host the manifest does not
     * grant turns every install into a permission increase, which disables the
     * extension. The CI permission gate only reads manifest.json, so it cannot
     * see this — hence the assertion here.
     */
    function matchesPattern(url: string, pattern: string): boolean {
        const escaped = pattern.split('*').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
        return new RegExp(`^${escaped.join('.*')}$`).test(url);
    }

    it('stays inside the host permissions the manifest already grants', () => {
        const manifest = JSON.parse(readFileSync('manifest.json', 'utf8')) as {
            host_permissions?: readonly string[];
        };
        const allowed = manifest.host_permissions ?? [];
        expect(allowed.length).toBeGreaterThan(0);
        expect(allowed.some((pattern) => matchesPattern(DEFAULT_RELEASE_BASE_URL, pattern))).toBe(true);
    });

    it('does not point at a release asset, which redirects to an ungranted host', () => {
        expect(DEFAULT_RELEASE_BASE_URL).not.toContain('/releases/download/');
        expect(DEFAULT_RELEASE_BASE_URL).not.toContain('objects.githubusercontent.com');
        expect(DEFAULT_RELEASE_BASE_URL).not.toContain('release-assets.githubusercontent.com');
    });
});

describe('RawReleaseFetcher error detail', () => {
    it('puts the HTTP status where the UI can show it', async () => {
        const instance = new RawReleaseFetcher({
            baseUrl: 'https://example.test/bundles',
            fetchImpl: (async (_input: RequestInfo | URL) =>
                new Response('missing', { status: 404, statusText: 'Not Found' })) as unknown as typeof fetch,
            attempts: 2,
            backoffMs: 0,
            sleep: async () => undefined,
        });

        const result = await instance.fetch('2.1.2-salta');

        expect(result.ok).toBe(false);
        if (!result.ok) {
            // `message` is English and never rendered; the page shows `detail`.
            expect(result.error.message).toContain('HTTP 404');
            expect(result.error.detail).toContain('HTTP 404');
            expect(result.error.detail).toContain('Not Found');
            expect(result.error.detail).toContain('bundle.tar.gz');
        }
    });
});
