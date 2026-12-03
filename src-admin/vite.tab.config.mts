import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { thirdPartyNotice } from './third-party-notice.mts';

export default defineConfig({
    plugins: [react(), thirdPartyNotice()],
    root: 'tab',
    base: './',
    resolve: {
        dedupe: ['react', 'react-dom', 'react/jsx-runtime'],
    },
    build: {
        target: 'chrome89',
        outDir: '../node_modules/.oepl-build/tab',
        emptyOutDir: true,
        chunkSizeWarningLimit: 4000,
    },
});
