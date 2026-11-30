import * as utils from '@iobroker/adapter-core';

class Openepaperlink extends utils.Adapter {
    public constructor(options: Partial<utils.AdapterOptions> = {}) {
        super({ ...options, name: 'openepaperlink' });
        this.on('ready', this.onReady.bind(this));
        this.on('unload', this.onUnload.bind(this));
    }

    private async onReady(): Promise<void> {
        await this.setState('info.connection', false, true);
    }

    private onUnload(callback: () => void): void {
        callback();
    }
}

if (require.main !== module) {
    module.exports = (options: Partial<utils.AdapterOptions> | undefined) => new Openepaperlink(options);
} else {
    (() => new Openepaperlink())();
}
