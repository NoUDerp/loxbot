// ESLint 9 flat config. Equivalent to the previous .eslintrc.json:
// eslint:recommended + @typescript-eslint/recommended for TypeScript sources.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default tseslint.config(
  { ignores: ['dist/', 'node_modules/', '.claude/', '.claude-config/', '.mcp-memory/', '.superpowers/'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.node },
    },
  },
);
