import config from '@iobroker/eslint-config';

export default [
    ...config,
    {
        ignores: [
            '.dev-server/',
            'docs/',
            '.vscode/',
            '*.test.js',
            'test/**/*.js',
            '*.config.mjs',
            'build',
            'dist',
            'admin/words.js',
            'admin/admin.d.ts',
            'admin/blockly.js',
            '**/adapter-config.d.ts',
            'widgets/**/*.js',
            'admin/tab/',
            'admin/tab.html',
            'admin/custom/',
            'src-admin/node_modules/',
            'src-admin/copy.mjs',
            '**/.__mf__temp/',
        ],
    },
    {
        rules: {
            'jsdoc/require-jsdoc': 'off',
        },
    },
    {
        files: [
            'test/**/*.ts',
            'src/**/*.test.ts',
            'packages/*/src/**/*.test.ts',
            'src-admin/**/*.test.ts',
            'src-blockly/**/*.test.ts',
        ],
        rules: {
            'jsdoc/require-jsdoc': 'off',
            'jsdoc/require-param': 'off',
            'jsdoc/require-returns': 'off',
        },
    },
];
