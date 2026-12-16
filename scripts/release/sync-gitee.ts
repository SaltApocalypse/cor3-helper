import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import { z } from 'zod';

const git = promisify(execFile);
const maxAttachmentSize = 100_000_000;
const githubReleaseSchema = z.object({
    tag_name: z.string(),
    name: z.string().nullable(),
    body: z.string().nullable(),
    draft: z.boolean(),
    prerelease: z.boolean(),
    html_url: z.string(),
    assets: z.array(z.object({
        id: z.number().int().positive(),
        name: z.string(),
        size: z.number().int().positive(),
        state: z.string(),
    })),
});
const releaseSchema = z.object({ id: z.number().int().positive(), tag_name: z.string() });
const attachmentsSchema = z.array(z.object({ name: z.string() }));

function requiredEnv(name: string): string {
    const value = process.env[name]?.trim();
    if (!value) throw new Error(`Configure ${name} before syncing the release.`);
    return value;
}

function repoName(variable: string): string {
    const value = requiredEnv(variable);
    if (!/^[\da-z][\da-z._-]*\/[\da-z][\da-z._-]*$/i.test(value)) {
        throw new Error(`${variable} must be in owner/repository form.`);
    }
    return value;
}

async function request(url: string, token: string | undefined, init: RequestInit = {}, timeoutMs = 60_000): Promise<Response> {
    const headers = new Headers(init.headers);
    if (token) headers.set('Authorization', `Bearer ${token}`);
    if (!headers.has('Accept')) headers.set('Accept', 'application/json');
    try {
        return await fetch(url, {
            ...init,
            headers,
            redirect: init.redirect ?? 'error',
            signal: AbortSignal.timeout(timeoutMs),
        });
    } catch (error) {
        const failure = error instanceof Error && error.name === 'TimeoutError'
            ? `timed out after ${timeoutMs / 1000} seconds` : 'failed';
        throw new Error(`${init.method ?? 'GET'} request to ${new URL(url).host} ${failure}.`);
    }
}

function requireSuccess(response: Response, operation: string): Response {
    if (!response.ok) throw new Error(`${operation} failed (HTTP ${response.status}).`);
    return response;
}

function resolveTagCommit(output: string, tag: string): string | null {
    const ref = `refs/tags/${tag}`;
    const refs = new Map(output.trim().split('\n').map((line) => {
        const [sha, name] = line.split(/\s+/);
        return [name, sha];
    }));
    return refs.get(`${ref}^{}`) ?? refs.get(ref) ?? null;
}

async function tagCommit(repoUrl: string, tag: string): Promise<string | null> {
    try {
        const ref = `refs/tags/${tag}`;
        const { stdout } = await git('git', ['ls-remote', '--tags', repoUrl, ref, `${ref}^{}`], {
            env: { ...process.env, GITHUB_TOKEN: undefined, GITEE_TOKEN: undefined, GIT_TERMINAL_PROMPT: '0' },
            timeout: 20_000,
        });
        return resolveTagCommit(stdout, tag);
    } catch {
        throw new Error(`Cannot read tags from ${new URL(repoUrl).host}; confirm the mirror is public and reachable.`);
    }
}

async function waitForMirror(githubRepo: string, giteeRepo: string, tag: string): Promise<string> {
    const githubCommit = await tagCommit(`https://github.com/${githubRepo}.git`, tag);
    if (!githubCommit) throw new Error(`GitHub is missing tag ${tag}.`);
    for (let attempt = 0; attempt < 18; attempt++) {
        const giteeCommit = await tagCommit(`https://gitee.com/${giteeRepo}.git`, tag);
        if (giteeCommit === githubCommit) return githubCommit;
        if (giteeCommit) throw new Error(`The Gitee tag ${tag} points to a different commit.`);
        if (attempt < 17) await wait(20_000);
    }
    throw new Error(`Gitee has not pulled ${tag}. Once the tag appears, rerun this workflow.`);
}

async function sync(): Promise<void> {
    const tag = requiredEnv('RELEASE_TAG');
    if (!/^v2\.\d+\.\d+-salta$/.test(tag)) throw new Error('Expected a v2 release tag such as v2.2.6-salta.');
    const githubRepo = repoName('GITHUB_REPOSITORY');
    const githubToken = requiredEnv('GITHUB_TOKEN');
    const giteeRepo = repoName('GITEE_REPOSITORY');
    const giteeToken = requiredEnv('GITEE_TOKEN');
    const githubReleases = `https://api.github.com/repos/${githubRepo}/releases`;
    const giteeReleases = `https://gitee.com/api/v5/repos/${giteeRepo}/releases`;
    const releasePath = `tags/${encodeURIComponent(tag)}`;
    const source = githubReleaseSchema.parse(await requireSuccess(
        await request(`${githubReleases}/${releasePath}`, githubToken), 'Reading the GitHub release',
    ).json());
    if (source.draft || source.tag_name !== tag) throw new Error('The GitHub release must be published.');

    const asset = source.assets.find((entry) => entry.state === 'uploaded'
        && [`COR3.Helper.${tag}.zip`, `COR3 Helper ${tag}.zip`].includes(entry.name));
    if (!asset) throw new Error('The published GitHub release is missing the extension ZIP.');
    if (asset.size > maxAttachmentSize) throw new Error('The extension ZIP exceeds the Gitee attachment limit.');

    const commit = await waitForMirror(githubRepo, giteeRepo, tag);
    const blob = await requireSuccess(await request(`${githubReleases}/assets/${asset.id}`, githubToken, {
        headers: { Accept: 'application/octet-stream' },
        redirect: 'follow',
    }), 'Downloading the GitHub ZIP').blob();
    if (blob.size !== asset.size) throw new Error('The downloaded ZIP size differs from the GitHub release asset.');

    const current = await request(`${giteeReleases}/${releasePath}`, giteeToken);
    // Gitee may return HTTP 200 with JSON null for a tag with no release.
    const saved = current.status === 404 ? null : releaseSchema.nullable().parse(
        await requireSuccess(current, 'Looking up the Gitee release').json(),
    );
    const metadata = {
        tag_name: tag,
        name: source.name ?? tag,
        body: `${source.body ?? ''}\n\n[GitHub Release](${source.html_url})`,
        prerelease: source.prerelease,
    };
    const release = releaseSchema.parse(await requireSuccess(await request(
        saved ? `${giteeReleases}/${saved.id}` : giteeReleases,
        giteeToken,
        {
            method: saved ? 'PATCH' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(saved ? metadata : { ...metadata, target_commitish: commit }),
        },
    ), 'Saving the Gitee release').json());

    const attachmentsUrl = `${giteeReleases}/${release.id}/attach_files`;
    const attachments = attachmentsSchema.parse(await requireSuccess(
        await request(attachmentsUrl, giteeToken), 'Listing Gitee attachments',
    ).json());
    if (attachments.some((attachment) => attachment.name === asset.name)) {
        const downloadUrl = `https://gitee.com/${giteeRepo}/releases/download/${tag}/${encodeURIComponent(asset.name)}`;
        const response = requireSuccess(await request(downloadUrl, undefined, {
            headers: { Accept: 'application/octet-stream' },
            redirect: 'follow',
        }), 'Reading the existing Gitee attachment');
        const digest = (bytes: ArrayBuffer) => createHash('sha256').update(new Uint8Array(bytes)).digest('hex');
        if (digest(await response.arrayBuffer()) !== digest(await blob.arrayBuffer())) {
            throw new Error('Gitee already has an attachment with that name and different contents.');
        }
    } else {
        const form = new FormData();
        form.set('access_token', giteeToken);
        form.set('file', blob, asset.name);
        console.log(`Uploading ${asset.name} to Gitee release ${release.id}.`);
        requireSuccess(await request(attachmentsUrl, undefined, { method: 'POST', body: form }, 180_000), 'Uploading the Gitee ZIP');
    }
    console.log(`Synced ${tag}: https://gitee.com/${giteeRepo}/releases/tag/${tag}`);
}

void sync().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Release sync failed.');
    process.exitCode = 1;
});
