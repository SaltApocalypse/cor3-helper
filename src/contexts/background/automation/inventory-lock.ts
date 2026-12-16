/** Coordinates warehouse operations and lets Auto Mail wait while one is active. */
export class InventoryOperationLock {
    private busy = false;

    isBusy(): boolean {
        return this.busy;
    }

    async run<T>(operation: () => Promise<T>): Promise<T | null> {
        if (this.busy) return null;
        this.busy = true;
        try {
            return await operation();
        } finally {
            this.busy = false;
        }
    }
}
