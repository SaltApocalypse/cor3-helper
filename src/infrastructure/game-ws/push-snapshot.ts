/**
 * A single "last pushed value" slot with its arrival time.
 *
 * The socket hub used to hold these as bare `unknown` fields, which made it
 * impossible to tell a fresh push from one that arrived before a reconnect, and
 * gave the domain state no home other than the transport object. Keeping the
 * timestamp with the value lets callers reason about staleness without guessing.
 */
export class PushSnapshot<T = unknown> {
    private value: T | null = null;
    private at = 0;

    constructor(private readonly now: () => number = () => Date.now()) {}

    set(value: T | null): void {
        this.value = value;
        this.at = value === null ? 0 : this.now();
    }

    get(): T | null {
        return this.value;
    }

    /** Milliseconds since the value arrived, or `null` when empty. */
    ageMs(): number | null {
        return this.value === null ? null : this.now() - this.at;
    }

    clear(): void {
        this.set(null);
    }
}
