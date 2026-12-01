/** Connection used by the components: AdminConnection of gui-components or the socket of a jsonConfig custom element. */
export interface UiSocket {
    sendTo(instance: string, command: string, data?: unknown): Promise<any>;
    subscribeState(id: string, cb: ioBroker.StateChangeHandler): Promise<void>;
    unsubscribeState(id: string, cb?: ioBroker.StateChangeHandler): void;
}

/** Everything a component gets from its shell (tab or instance settings). */
export interface UiContext {
    socket: UiSocket;
    instance: number;
    themeType: 'light' | 'dark';
    lang: ioBroker.Languages;
    t: (key: string, ...args: (string | number)[]) => string;
    /** Protection limits of the instance configuration, when the shell knows them. */
    limits?: { minIntervalMin?: number; maxSendsPerDay?: number };
}
