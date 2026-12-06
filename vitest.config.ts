import { defineConfig } from 'vitest/config';

export default defineConfig({
  envDir: false,
  // Resolves the path aliases declared in tsconfig.json, including the ones
  // added by `nest g library`. Requires Vite 8, which ships this option.
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.spec.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.spec.ts', 'src/**/*.d.ts'],
      reporter: [
        ['text', { file: 'coverage.txt' }],
        'text-summary',
        'html',
        'json-summary',
        'lcov',
      ],
    },
  },
});
