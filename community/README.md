# Community Fork Directory

This directory lists community-maintained forks of COR3 Helper so users can discover them in one place.

It is intentionally a **static data file** (`community/registry.json`) plus a review workflow. Phase 1 does not add an in-extension UI.

## Not an official project

- The directory is maintained by community contributors. It is not the official COR3 Helper upstream project.
- Every listed fork is an independent community project.
- Each fork's code, features, release cadence and maintenance quality are the responsibility of that fork's maintainer.
- Being listed does not mean the project was certified, security-audited or quality-checked by the upstream project or by the maintainers of this fork.
- Before using a third-party fork, inspect its repository, code changes and release history yourself.
- You download, install and use third-party forks at your own risk.
- The maintainers of this directory and of COR3 Helper make no guarantees about a third-party fork's availability, security, data accuracy or potential losses.

## Links and security

- `repository` and `releases` link to third-party GitHub pages.
- Once you leave this project, the target site's policies apply.
- Do not assume a download is safe just because the project is listed here.
- Do not submit executable scripts, binaries, installers or any other remotely executed content to this directory.

## Data accuracy

- Entries are submitted by community members through pull requests.
- Information may be delayed, incorrect or out of date.
- `lastUpdated` records only the last valid change to the listing. It is not the last code commit date, the last release date, or a measure of project activity.
- A maintainer can request changes to or removal of their own entry.

## Registry file

`community/registry.json` is the only data source. It is a JSON object with a single `projects` array:

```json
{
  "projects": [
    {
      "id": "salta-fork",
      "branch": "v2",
      "maintainer": "SaltApocalypse",
      "repository": "https://github.com/SaltApocalypse/cor3-helper",
      "releases": "https://github.com/SaltApocalypse/cor3-helper/releases",
      "features": [
        "2.0 rewrite with a typed, layered architecture, a Preact side panel and detached window, a validated background bridge, and versioned local storage.",
        "Searchable in-extension FAQ page covering setup, automation behavior, and feedback."
      ],
      "lastUpdated": "2026-12-06"
    }
  ]
}
```

## Fields

Every project must contain exactly these seven fields:

| Field | Required | Rules |
|---|---|---|
| `id` | yes | Unique and stable. Lowercase letters, digits and single hyphens (for example `my-fork`). 1-64 characters. Do not change it after the project is listed. |
| `branch` | yes | Non-empty branch name to display. Maximum 100 characters. |
| `maintainer` | yes | Non-empty name or GitHub username. Maximum 80 characters. |
| `repository` | yes | A GitHub repository URL: `https://github.com/<owner>/<repo>`. |
| `releases` | yes | The matching GitHub Releases page: `https://github.com/<owner>/<repo>/releases`. |
| `features` | yes | At least one non-empty string, maximum 240 characters each. Describe real differences from upstream. There is no fixed count. |
| `lastUpdated` | yes | `YYYY-MM-DD`. Managed by automation. Do not edit it in a pull request. |

Do **not** add any other fields. In particular, do not add:

- `category`
- `status`
- `archived`
- `compatibility`
- `homepage`
- `avatar`
- `icon`
- `stars`
- `forks`
- `license`

Do not add images, avatars, icons or remote resources. Do not add executable content.

## What counts as a fork-specific feature?

A feature must be a real difference from the upstream project at <https://github.com/Femtoce11/cor3-helper>.

- Do not list a feature that already exists upstream.
- Do not describe the same feature twice.
- Use the number of entries that the implementation actually supports. Do not split one feature into several entries to reach a count.
- Do not invent planned or unverified features. A single real feature is better than several weak ones.
- Keep each description short and factual.
- If you cannot verify a difference, do not claim it.

## How to submit a new fork

1. Fork this repository.
2. Create a branch from `v2`.
3. Add one object to the `projects` array in `community/registry.json`.
4. Use a unique `id` and fill in `branch`, `maintainer`, `repository`, `releases` and one or more `features` (at least one, no fixed count).
5. For a new entry, put today's date in `lastUpdated` as a placeholder. The automation replaces it after merge.
6. Run the local check:

   ```bash
   npm run community:validate
   ```

7. Commit and open a pull request targeting `v2`. Select the **Community Registry** pull request template.
8. Wait for CI and a maintainer review. CI checks the structure, links, feature count and date format.
9. After merge, GitHub Actions updates `lastUpdated`.

Example commands:

```bash
git clone https://github.com/<your-account>/cor3-helper.git
cd cor3-helper
git checkout v2
git checkout -b community/add-my-fork

# Edit community/registry.json, then:
npm run community:validate
git add community/registry.json
git commit -m "community: add my-fork"
git push origin community/add-my-fork
```

## How to update an existing entry

1. Find your entry by `id`.
2. Change only your entry.
3. Do **not** change `lastUpdated`. The automation updates it when the entry's content actually changes.
4. Do not modify other projects.
5. Run `npm run community:validate`.
6. Open a pull request targeting `v2` with the Community Registry template.

## How to request removal

- Open a pull request that deletes your entry from `community/registry.json`.
- Issues are disabled in this repository, so a pull request is the supported path.
- If you cannot open a pull request, contact the maintainer through the repository's published channels.
- Maintainers may remove entries that are invalid, malicious, duplicated or no longer maintained.

## Data rules

- The file must be valid JSON.
- The root object must contain only the `projects` array.
- Every project must contain exactly the seven fields listed above.
- `id` values must be unique.
- Required strings must be non-empty and must not have leading or trailing whitespace.
- `repository` must be a GitHub repository URL.
- `releases` must be the matching GitHub Releases URL.
- `features` must contain at least one non-empty string. There is no fixed count.
- `lastUpdated` must be a real date in `YYYY-MM-DD` format.
- Unknown fields are rejected.
- Do not submit images, avatars, icons, remote resources or executable content.

Use two-space indentation and keep the trailing newline so diffs stay readable.

## Automation and review

- Pull request validation runs read-only. It does not receive write permission or secrets.
- The validator script is taken from the base branch, not from the pull request, so the pull request only supplies data. The bootstrap pull request that introduces the validator is the only exception: a maintainer-authored bootstrap pull request may use its own copy, and external pull requests fail until the validator exists on the base branch.
- After a merge to `v2`, a separate job compares the merged file with the previous version.
- New projects and projects whose other fields changed receive the merge date.
- Projects whose content did not change keep their existing `lastUpdated`.
- Other projects are never touched.
- The job uses the repository's `GITHUB_TOKEN`; no personal access token is required.
- `lastUpdated` is not a code-release date and does not prove that a project is active.

## Instructions for AI Agents

This section is for Codex, Claude Code and other coding agents. Follow it exactly.

### When to use it

Use it when the user asks you to register the current Fork in the Community Fork Directory.

### Required steps

1. Check the current Git repository and confirm the working tree is the intended fork.
2. Get the real GitHub Repository URL from the Git remote or repository metadata.
3. Get the branch that should be displayed in the directory.
4. Get the maintainer name or GitHub username from the repository metadata or user.
5. Compare the fork with the upstream project and confirm the real differences.
6. Summarize one or more fork-specific features based on the real implementation. Use the actual number of distinct changes; do not split features or invent content to reach a count. Do not copy upstream features.
7. Confirm the correct GitHub Releases URL for the same repository.
8. Read the existing `community/registry.json`.
9. Check whether the project is already listed by `id`.
10. Add or update only the current project's entry. Do not overwrite other entries.
11. Do not modify `lastUpdated`. The automation owns it.
12. Run the local validation:

    ```bash
    npm run community:validate
    ```

13. Create a pull request targeting `v2` only after the user authorizes it.

### Stop and ask the user if

- the GitHub Repository URL cannot be determined;
- the maintainer cannot be determined;
- the branch to display cannot be determined;
- the fork-specific differences cannot be verified;
- the Releases URL cannot be confirmed;
- the existing registry is missing or invalid in a way you cannot resolve safely.

Do not guess. Do not fill in plausible-looking data.

### Prohibited actions

- Do not fabricate project data.
- Do not fabricate fork-specific features.
- Do not split one feature into several entries or invent features to increase the count.
- Do not describe an upstream feature as a fork-specific feature.
- Do not overwrite other projects.
- Do not modify another project's `lastUpdated`.
- Do not push directly to `v2`.
- Do not create or merge a pull request without explicit user authorization.
- Do not auto-merge a pull request.
- Do not add remote avatars, icons or other resources.
- Do not modify unrelated project code to complete the registration.

Keep the diff minimal. The only intended data change is the current project's entry in `community/registry.json`.

## Pull request checklist

- [ ] This is a community listing, not an official certification.
- [ ] The repository URL is correct.
- [ ] The Releases URL is correct and matches the repository.
- [ ] The maintainer information is accurate.
- [ ] I added at least one real fork-specific feature, using the actual number of distinct changes without splitting or inventing content.
- [ ] I did not edit `lastUpdated` for an existing entry (new entries use today's date as a placeholder).
- [ ] I did not modify other projects.
- [ ] I have the right to submit this project information.
- [ ] I read the disclaimers above.
- [ ] `npm run community:validate` passes.
