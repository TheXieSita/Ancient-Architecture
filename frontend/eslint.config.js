import tseslint from 'typescript-eslint';
import hooks from 'eslint-plugin-react-hooks';

export default tseslint.config({
  files: ['src/**/*.{ts,tsx}'],
  languageOptions: {parser: tseslint.parser, parserOptions: {ecmaFeatures: {jsx: true}}},
  plugins: {'@typescript-eslint': tseslint.plugin, 'react-hooks': hooks},
  rules: {
    'react-hooks/rules-of-hooks': 'error',
    'react-hooks/exhaustive-deps': 'warn',
    '@typescript-eslint/no-explicit-any': 'warn',
    '@typescript-eslint/no-unused-vars': ['error', {argsIgnorePattern: '^_', caughtErrors: 'none'}],
    '@typescript-eslint/no-non-null-asserted-optional-chain': 'error',
    'no-constant-binary-expression': 'error',
    'no-debugger': 'error',
    'no-duplicate-imports': ['error', {allowSeparateTypeImports: true}],
  },
});
