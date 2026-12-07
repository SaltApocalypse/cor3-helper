/**
 * Signs `checksums.json` with the release Ed25519 key.
 *
 * The private key never lives in the repository. CI provides it as a base64
 * PKCS#8 blob (or a PEM) via a secret; `keygen` exists so a fresh pair can be
 * generated without any extra tooling. The key file is read as *text* and
 * base64-decoded here, so a secret holding that text is written through
 * verbatim — decoding it beforehand yields raw DER that this loader would then
 * try to base64-decode a second time.
 *
 * Usage:
 *   node dist-tools/sign.cjs keygen
 *   node dist-tools/sign.cjs rotate [--out <key-file>]
 *   node dist-tools/sign.cjs sign   <checksums.json> <private-key-file> [out.sig]
 *   node dist-tools/sign.cjs verify <checksums.json> <signature-file> <public-key-base64>
 */

import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import {
    RELEASE_PREVIOUS_PUBLIC_KEY_BASE64,
    RELEASE_PUBLIC_KEY_BASE64,
} from '../../infrastructure/update/release-public-key.js';

/**
 * Keys a signature may legitimately be produced with.
 *
 * The previous key is only present while a rotation is in flight — the bridge
 * release has to be signed by the retired key because the clients installing it
 * still run code that knows nothing else. See `release-public-key.ts`.
 */
export function trustedPublicKeys(): readonly string[] {
    return RELEASE_PREVIOUS_PUBLIC_KEY_BASE64 === null
        ? [RELEASE_PUBLIC_KEY_BASE64]
        : [RELEASE_PUBLIC_KEY_BASE64, RELEASE_PREVIOUS_PUBLIC_KEY_BASE64];
}

function loadPrivateKey(path: string) {
    const raw = readFileSync(path, 'utf8').trim();
    if (raw.includes('BEGIN')) return createPrivateKey(raw);
    return createPrivateKey({ key: Buffer.from(raw, 'base64'), format: 'der', type: 'pkcs8' });
}

export function publicKeyBase64Of(privateKeyFile: string): string {
    const spki = createPublicKey(loadPrivateKey(privateKeyFile)).export({ format: 'der', type: 'spki' });
    // An Ed25519 SPKI ends with the raw 32-byte key.
    return spki.subarray(spki.byteLength - 32).toString('base64');
}

export function signChecksums(checksumsPath: string, privateKeyFile: string, outPath?: string): string {
    // Hard stop, not a warning: a release signed by a key the extension does not
    // trust is unverifiable by every already-installed client, and the updater
    // would refuse it forever. Catching the mismatch here costs one command;
    // catching it after publishing costs a re-release plus a manual install.
    const derived = publicKeyBase64Of(privateKeyFile);
    const trusted = trustedPublicKeys();
    if (!trusted.includes(derived)) {
        throw new Error(
            'signing key is not the one the extension trusts\n' +
                `  derived from key file: ${derived}\n` +
                `  embedded in the build: ${RELEASE_PUBLIC_KEY_BASE64}\n` +
                (RELEASE_PREVIOUS_PUBLIC_KEY_BASE64 === null
                    ? '  no rotation is in flight, so no other key is accepted\n'
                    : `  rotation in flight, also accepting: ${RELEASE_PREVIOUS_PUBLIC_KEY_BASE64}\n`) +
                '  run `release:rotate-key` to start a rotation, or check which key the secret holds',
        );
    }
    const data = readFileSync(checksumsPath);
    const signature = sign(null, data, loadPrivateKey(privateKeyFile));
    const target = outPath ?? `${checksumsPath}.sig`;
    // Base64 text so the signature survives git and raw file serving unchanged.
    writeFileSync(target, `${signature.toString('base64')}\n`, 'utf8');
    return target;
}

export function verifyChecksums(checksumsPath: string, signaturePath: string, publicKeyBase64: string): boolean {
    const data = readFileSync(checksumsPath);
    const signature = Buffer.from(readFileSync(signaturePath, 'utf8').trim(), 'base64');
    const spkiPrefix = Buffer.from('302a300506032b6570032100', 'hex');
    const spki = Buffer.concat([spkiPrefix, Buffer.from(publicKeyBase64, 'base64')]);
    const key = createPublicKey({ key: spki, format: 'der', type: 'spki' });
    return verify(null, data, key, signature);
}

export function keygen(): { publicKeyBase64: string; privateKeyBase64: string } {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const pkcs8 = privateKey.export({ format: 'der', type: 'pkcs8' });
    const spki = publicKey.export({ format: 'der', type: 'spki' });
    return {
        publicKeyBase64: spki.subarray(spki.byteLength - 32).toString('base64'),
        privateKeyBase64: pkcs8.toString('base64'),
    };
}

const ROTATION_STEPS = `
Rotation is a three-release dance. Doing it in one step locks every client out,
because the release carrying the new key would have to be signed by that same
new key, and the only clients able to install it still trust the old one.

  1. THIS COMMIT — no release yet
       a. Keep RELEASE_PUBLIC_KEY_BASE64 as it is.
       b. Set RELEASE_PREVIOUS_PUBLIC_KEY_BASE64 = <current key>.
       c. Set RELEASE_PUBLIC_KEY_BASE64 = <new key above>.
       d. Store the new private key as the RELEASE_SIGNING_KEY CI secret.
          The old private key is still the one that signs, so the secret must
          keep holding it until step 2 has shipped.
       e. The old private key file is what \`release:sign\` is given for now.

  2. BRIDGE RELEASE — sign with the OLD private key
       Ships code that trusts the new key, signed by the old key. Every install
       that can still update ends up running this. Nothing verifies with the new
       key yet, so the secret and the key file stay on the old pair.

  3. CUT OVER — next release
       a. Swap RELEASE_SIGNING_KEY to the new private key.
       b. Set RELEASE_PREVIOUS_PUBLIC_KEY_BASE64 back to null.
       c. Release. Clients from step 2 accept it; nobody else does.

Anyone who skipped the bridge release can no longer update and has to reinstall
by hand. That is inherent to rotating a trust root without a signature chain,
so publish the bridge release widely before cutting over.
`.trim();

function main(): void {
    const [command, ...rest] = process.argv.slice(2);
    if (command === 'keygen') {
        const pair = keygen();
        console.log('public key (paste into src/infrastructure/update/release-public-key.ts):');
        console.log(`  ${pair.publicKeyBase64}`);
        console.log('private key (store as the RELEASE_SIGNING_KEY CI secret, never commit):');
        console.log(`  ${pair.privateKeyBase64}`);
        return;
    }
    if (command === 'rotate') {
        const outIndex = rest.indexOf('--out');
        const outPath = (outIndex >= 0 ? rest[outIndex + 1] : undefined) ?? 'release-out/release-signing-key.pkcs8.b64';
        const pair = keygen();
        writeFileSync(outPath, `${pair.privateKeyBase64}\n`, { encoding: 'utf8', mode: 0o600 });
        console.log(`new private key written to ${outPath} (mode 600, never commit this)`);
        console.log('');
        console.log(`new public key: ${pair.publicKeyBase64}`);
        console.log(`currently trusted: ${trustedPublicKeys().join(', ')}`);
        console.log('');
        console.log(ROTATION_STEPS);
        return;
    }
    if (command === 'sign') {
        const [checksums, keyFile, out] = rest;
        if (!checksums || !keyFile) throw new Error('sign requires <checksums.json> <private-key-file>');
        console.log(`public key: ${publicKeyBase64Of(keyFile)}`);
        console.log(`signed -> ${signChecksums(checksums, keyFile, out)}`);
        return;
    }
    if (command === 'verify') {
        const [checksums, signature, publicKey] = rest;
        if (!checksums || !signature || !publicKey) {
            throw new Error('verify requires <checksums.json> <signature-file> <public-key-base64>');
        }
        const ok = verifyChecksums(checksums, signature, publicKey);
        console.log(ok ? 'signature OK' : 'signature INVALID');
        if (!ok) process.exitCode = 1;
        return;
    }
    console.log('usage: sign.cjs <keygen|rotate|sign|verify> ...');
}

if (process.argv[1] && existsSync(process.argv[1]) && basename(process.argv[1]).startsWith('sign')) main();
