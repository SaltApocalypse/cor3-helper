#!/usr/bin/env node
/**
 * Fails when `manifest.json` declares a permission the baseline does not have.
 *
 * Why this exists: Chrome marks an unpacked extension as disabled the moment an
 * update adds a permission (`disable_reasons |= DISABLE_PERMISSIONS_INCREASE`).
 * For an extension that updates itself, that means one careless `"downloads"` in
 * a commit silently turns every existing install into a dead extension that the
 * user has to re-enable by hand. The self-updater cannot add permissions, so the
 * build must not either.
 *
 * Additions fail. Removals warn — shrinking the surface is always safe, it just
 * means the baseline is now stale.
 *
 * Usage:
 *   node scripts/check-permissions.mjs [--manifest manifest.json] [--baseline .github/permissions-baseline.json]
 */

import { readFileSync } from 'node:fs';

const FIELDS = ['permissions', 'optional_permissions', 'host_permissions'];

function arg(name, fallback) {
    const index = process.argv.indexOf(`--${name}`);
    const value = index >= 0 ? process.argv[index + 1] : undefined;
    return value ?? fallback;
}

const manifestPath = arg('manifest', 'manifest.json');
const baselinePath = arg('baseline', '.github/permissions-baseline.json');

function readJson(path) {
    try {
        return JSON.parse(readFileSync(path, 'utf8'));
    } catch (error) {
        console.error(`::error::cannot read ${path}: ${error.message}`);
        process.exit(2);
    }
}

const manifest = readJson(manifestPath);
const baseline = readJson(baselinePath);

let failed = false;
let warned = false;

for (const field of FIELDS) {
    const declared = [...new Set(manifest[field] ?? [])].sort();
    const allowed = new Set(baseline[field] ?? []);

    const added = declared.filter((entry) => !allowed.has(entry));
    const removed = [...allowed].filter((entry) => !declared.includes(entry)).sort();

    if (added.length > 0) {
        failed = true;
        console.error(`::error::manifest.json adds ${field}: ${added.join(', ')}`);
        console.error('  An update that increases permissions disables the extension on every');
        console.error('  existing install. If this is intentional, add the same entries to');
        console.error(`  ${baselinePath} in the same commit — and ship them before any`);
        console.error('  release that depends on them.');
    }
    if (removed.length > 0) {
        warned = true;
        console.warn(`::warning::manifest.json no longer declares ${field}: ${removed.join(', ')}`);
        console.warn(`  Safe, but ${baselinePath} is now stale. Remove them there too.`);
    }
}

if (failed) process.exit(1);

const summary = FIELDS
    .map((field) => `${field}=${(manifest[field] ?? []).length}`)
    .join(' ');
console.log(`permission surface unchanged (${summary})${warned ? ' — baseline is stale' : ''}`);
