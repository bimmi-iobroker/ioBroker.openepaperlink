import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
    plugins: [react()],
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
