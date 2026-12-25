import { defineConfig } from 'vite'

export default defineConfig({
  server: { host: '127.0.0.1', proxy: { '/api': 'http://127.0.0.1:8787' } },
  worker: { format: 'es' },
  build: {
    target: 'es2022', chunkSizeWarningLimit: 900,
    // three rarely changes: on its own it stays in the browser's cache from one release to the next
    rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'three', test: /node_modules[\\/]three/ }] } } },
  },
})
