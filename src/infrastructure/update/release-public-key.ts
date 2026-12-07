/**
 * Ed25519 public key that release archives are signed with.
 *
 * The matching private key must never live in the repository: it belongs in the
 * CI secret store, and `src/tools/release/sign.ts` reads it from there. Rotating
 * the key means shipping a release with a new constant here, which is exactly
 * why the key is a compile-time constant rather than a fetched value — a
 * compromised release channel must not be able to swap the trust root.
 *
 * Raw 32-byte Ed25519 public key, base64.
 */
export const RELEASE_PUBLIC_KEY_BASE64 = 'DdeNDaSv5N/yZM0FPhgT1SN0rZPm9W2a6GoLjccSrLE=';

/**
 * The retired key, set to a value only while a rotation is in flight.
 *
 * Rotation cannot be done in one step: the release that first carries the new
 * public key still has to be signed by the *old* private key, because the only
 * clients able to install it are running code that only knows the old key. That
 * release is the bridge.
 *
 * This constant exists so `sign.ts` can sign the bridge without weakening its
 * "never sign with a key the client rejects" guard. The client deliberately does
 * NOT consult it — `bundle-codec.ts` verifies against `RELEASE_PUBLIC_KEY_BASE64`
 * alone. Accepting two keys at verification time would mean a compromised old
 * key stays valid forever, which is the opposite of what rotation is for.
 *
 * Set it, ship the bridge, then set it back to `null` in the very next release.
 * A non-null value here is the machine-readable record that a rotation is open.
 */
export const RELEASE_PREVIOUS_PUBLIC_KEY_BASE64: string | null = null;
