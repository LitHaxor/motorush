import { defineConfig } from 'vite';

export default defineConfig({
  base: '/',
  // Several checkouts can share one node_modules, and two dev servers sharing one
  // cache throw each other's away and serve 504s. Point each somewhere of its own.
  cacheDir: process.env.VITE_CACHE_DIR ?? 'node_modules/.vite',
  optimizeDeps: { entries: ['index.html'] },
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: true,
    rollupOptions: {
      output: {
        manualChunks: {
          // Three is by far the biggest dependency; splitting it lets the
          // browser cache it across game-code deploys.
          three: ['three'],
        },
      },
    },
  },
  server: { port: 5173, host: true, watch: { ignored: ['**/.claude/**'] } },
  preview: { port: 4173, host: true },
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/sim/**/*.ts', 'src/render/models.ts'],
      exclude: ['src/sim/types.ts'],
      reporter: ['text', 'html', 'lcov'],
      thresholds: {
        lines: 80,
        functions: 80,
        branches: 75,
        statements: 80,
      },
    },
  },
});
