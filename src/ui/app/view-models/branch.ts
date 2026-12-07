import type { BranchProject } from '../../../contracts/branch-registry.js';

/** Case-insensitive search over the fields shown on a branch card. */
export function filterBranchProjects(projects: readonly BranchProject[], query: string): readonly BranchProject[] {
    const needle = query.trim().toLocaleLowerCase();
    if (needle.length === 0) return projects;
    return projects.filter((project) => {
        const haystack = [project.branch, project.maintainer, ...project.features].join('\n').toLocaleLowerCase();
        return haystack.includes(needle);
    });
}

/** Defense in depth for links even though the bridge schema already validates them. */
export function isSafeGitHubUrl(value: string): boolean {
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && url.hostname.toLocaleLowerCase() === 'github.com';
    } catch {
        return false;
    }
}
