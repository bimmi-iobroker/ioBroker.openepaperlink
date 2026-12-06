/**
 * Handles items one after the other per key. While an item of a key runs, only the newest further item of that key
 * waits; a newer one replaces it. An error of one item is passed to `onError` and does not stop the key.
 */
export class LatestQueue<T> {
    private readonly running = new Map<string, Promise<void>>();
    private readonly waiting = new Map<string, T>();

    /**
     * @param handle - handler of one item
     * @param onError - receives the error of a failing item
     */
    public constructor(
        private readonly handle: (key: string, item: T) => Promise<void>,
        private readonly onError: (error: unknown) => void = () => undefined,
    ) {}

    /**
     * Queues an item.
     *
     * @param key - key of the sequence (e.g. the AP)
     * @param item - item to handle
     * @returns a promise that settles when the key has nothing left to do
     */
    public push(key: string, item: T): Promise<void> {
        const running = this.running.get(key);
        if (running) {
            this.waiting.set(key, item);
            return running;
        }
        const run = this.drain(key, item);
        this.running.set(key, run);
        return run;
    }

    /**
     * Waits until the key has nothing left to do.
     *
     * @param key - key of the sequence
     */
    public idle(key: string): Promise<void> {
        return this.running.get(key) ?? Promise.resolve();
    }

    private async drain(key: string, first: T): Promise<void> {
        let item: T | undefined = first;
        let has = true;
        while (has) {
            try {
                await this.handle(key, item as T);
            } catch (error) {
                this.onError(error);
            }
            has = this.waiting.has(key);
            item = this.waiting.get(key);
            this.waiting.delete(key);
        }
        this.running.delete(key);
    }
}
