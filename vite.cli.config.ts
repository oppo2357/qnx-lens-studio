import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    outDir: 'cli',
    emptyOutDir: false,
    lib: {
      entry: 'src/core/cliEntry.ts',
      formats: ['es'],
      fileName: () => 'core.bundle.mjs',
    },
    minify: false,
  },
});
