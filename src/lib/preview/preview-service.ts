export class PreviewService {
    public constructor(private readonly adapter: unknown) {}

    public async onTransferComplete(_mac: string): Promise<void> {}
}
