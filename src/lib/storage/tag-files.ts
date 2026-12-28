import { randomBytes } from 'node:crypto';
import { chmod, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Kinds of the private files of a tag: remembered notice, remembered pages, areas of secret QR codes. */
export type TagFileKind = 'notice' | 'page' | 'qr';

/** Folder below the instance data folder. */
export const TAG_FILES_FOLDER = 'tags';

const HASH_KEY_FILE = 'hash.key';
const HASH_KEY_BYTES = 32;
const MOVED_FILE = /^([0-9A-F]{16})\.(notice|page)$/;

/** Files of the file storage `<namespace>.previews`, where versions up to 0.10.0-beta.4 kept the memories. */
export interface OldTagFiles {
    list(): Promise<string[]>;
    read(name: string): Promise<string>;
    remove(name: string): Promise<void>;
}

/**
 * What the adapter remembers per tag and must not be readable through the web server (parameters of layouts may hold a
 * password): files of the instance data folder, readable only for the user of ioBroker. A write goes to a second file
 * that is renamed, so an interrupted write leaves the old content whole.
 */
export class TagFiles {
    private readonly folder: string;
    private sequence = 0;

    /**
     * @param dataDir - instance data folder
     */
    public constructor(dataDir: string) {
        this.folder = join(dataDir, TAG_FILES_FOLDER);
    }

    /**
     * Text of a file, `undefined` when there is none.
     *
     * @param mac - tag MAC
     * @param kind - kind of the file
     */
    public async read(mac: string, kind: TagFileKind): Promise<string | undefined> {
        try {
            return await readFile(this.path(mac, kind), 'utf8');
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
                return undefined;
            }
            throw error;
        }
    }

    /**
     * @param mac - tag MAC
     * @param kind - kind of the file
     * @param text - new content
     */
    public async write(mac: string, kind: TagFileKind, text: string): Promise<void> {
        await this.writePath(this.path(mac, kind), text);
    }

    /**
     * @param mac - tag MAC
     * @param kind - kind of the file
     */
    public async remove(mac: string, kind: TagFileKind): Promise<void> {
        await rm(this.path(mac, kind), { force: true });
    }

    /**
     * MACs with a file of this kind.
     *
     * @param kind - kind of the file
     */
    public async macs(kind: TagFileKind): Promise<string[]> {
        const names = await readdir(this.folder).catch(() => [] as string[]);
        const pattern = new RegExp(`^[0-9A-F]{16}\\.${kind}$`);
        return names.filter(name => pattern.test(name)).map(name => name.slice(0, 16));
    }

    /**
     * Takes over the memories an older version kept in the file storage and deletes them there. A file found there is
     * always the newer one: this version leaves none, so an older version wrote it after a way back.
     *
     * @param old - file storage
     * @param failed - called with the name of a file that could not be taken over
     */
    public async takeOver(old: OldTagFiles, failed: (name: string) => void): Promise<void> {
        const names = await old.list().catch(() => [] as string[]);
        for (const name of names) {
            const match = MOVED_FILE.exec(name);
            if (!match) {
                continue;
            }
            try {
                await this.write(match[1], match[2] as TagFileKind, await old.read(name));
                await old.remove(name);
            } catch {
                failed(name);
            }
        }
    }

    /** Random key of this installation for comparison keys of contents with a secret; made on the first call. */
    public async hashKey(): Promise<Buffer> {
        const file = join(this.folder, HASH_KEY_FILE);
        const stored = Buffer.from(await readFile(file, 'utf8').catch(() => ''), 'hex');
        if (stored.length === HASH_KEY_BYTES) {
            return stored;
        }
        const key = randomBytes(HASH_KEY_BYTES);
        await this.writePath(file, key.toString('hex')).catch(() => undefined);
        return key;
    }

    private path(mac: string, kind: TagFileKind): string {
        if (!/^[0-9A-F]{16}$/.test(mac)) {
            throw new Error('invalid tag MAC');
        }
        return join(this.folder, `${mac}.${kind}`);
    }

    private async writePath(file: string, text: string): Promise<void> {
        await mkdir(this.folder, { recursive: true, mode: 0o700 });
        const temporary = `${file}.${process.pid}-${++this.sequence}.tmp`;
        try {
            await writeFile(temporary, text, { mode: 0o600 });
            await chmod(temporary, 0o600);
            await rename(temporary, file);
        } catch (error) {
            await rm(temporary, { force: true }).catch(() => undefined);
            throw error;
        }
    }
}
