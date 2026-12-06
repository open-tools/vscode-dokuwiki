import tseslint from 'typescript-eslint';

export default tseslint.config(
    { ignores: ['dist/**', 'out/**', '.vscode-test/**', '.vscode-test-web/**', 'node_modules/**'] },
    ...tseslint.configs.recommended,
    {
        rules: {
            '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
        },
    },
    {
        // The parser must run in Node, browsers and unit tests: no VS Code API.
        files: ['src/parser/**/*.ts'],
        rules: {
            'no-restricted-imports': ['error', { paths: ['vscode'] }],
        },
    },
);
