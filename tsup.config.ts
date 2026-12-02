import { defineConfig } from 'tsup';

export default defineConfig([
  {
    entry: { cli: 'src/cli/index.ts' },
    format: ['esm'],
    target: 'node20',
    platform: 'node',
    bundle: true,
    splitting: false,
    clean: false,
    sourcemap: true,
    banner: {
      js: '#!/usr/bin/env node',
    },
    external: [
      'playwright',
      'playwright-core',
      '@modelcontextprotocol/sdk',
      'express',
      'commander',
      'picocolors',
      'zod',
    ],
  },
  {
    entry: { index: 'src/index.ts' },
    format: ['esm'],
    target: 'node20',
    platform: 'node',
    dts: true,
    bundle: true,
    splitting: false,
    clean: false,
    sourcemap: true,
    external: [
      'playwright',
      'playwright-core',
      '@modelcontextprotocol/sdk',
      'express',
      'commander',
      'picocolors',
      'zod',
    ],
  },
]);
