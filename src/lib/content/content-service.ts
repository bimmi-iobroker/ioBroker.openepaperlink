import type { RequestAttempt } from '../ap/http-queue';
import type { TagRecord } from '../ap/types';
import type { MergedTag } from '../tags/tag-registry';

export class ContentService {
    public constructor(private readonly adapter: unknown) {}

    public async init(): Promise<void> {}

    public stop(): void {}

    public onAttempt(_apKey: string, _attempt: RequestAttempt): void {}

    public isSending(_mac: string): boolean {
        return false;
    }

    public async onTagUpdate(_merged: MergedTag, _apKey: string, _record: TagRecord): Promise<void> {}

    public async onTransferComplete(_mac: string, _apKey: string): Promise<void> {}

    public async onTransferTimeout(_mac: string): Promise<void> {}

    public async tick(): Promise<void> {}

    public lastSentJson(_mac: string): Promise<string | undefined> {
        return Promise.resolve(undefined);
    }

    public async uploadTo(_mac: string, _apKey: string, _json: string): Promise<void> {}

    public sendAssigned(_mac: string): Promise<{ ok: boolean; error?: string }> {
        return Promise.resolve({ ok: false, error: 'not implemented' });
    }

    public render(_mac: string, _message: Record<string, unknown>): Promise<Record<string, unknown>> {
        return Promise.resolve({ ok: false, error: 'not implemented' });
    }
}
