import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { federation } from '@module-federation/vite';
import { moduleFederationShared } from '@iobroker/gui-components/modulefederation.admin.config';
import pack from './package.json' with { type: 'json' };
import { thirdPartyNotice } from './third-party-notice.mts';

const shared = Object.fromEntries(
    Object.entries(moduleFederationShared({ dependencies: {}, devDependencies: pack.devDependencies })).map(
        ([name, config]) => [name, { ...config, import: false as const }],
    ),
);

export default defineConfig({
    plugins: [
        federation({
            manifest: true,
            name: 'ConfigCustomOpenepaperlinkSet',
            filename: 'customComponents.js',
            exposes: {
                './Components': './custom/Components.tsx',
            },
            dts: false,
            remotes: {},
            shared,
        }),
        react(),
        thirdPartyNotice(),
    ],
    base: './',
    build: {
        target: 'chrome89',
        outDir: './node_modules/.oepl-build/custom',
        emptyOutDir: true,
        chunkSizeWarningLimit: 4000,
    },
});
