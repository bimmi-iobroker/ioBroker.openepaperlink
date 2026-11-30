import { native } from '../../io-package.json';

type _AdapterConfig = typeof native;

declare global {
    namespace ioBroker {
        interface AdapterConfig extends _AdapterConfig {}
    }
}

export {};
