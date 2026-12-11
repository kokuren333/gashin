import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';

export default defineConfig({
  site: 'https://gashin.slophilia.com',
  output: 'server',
  adapter: cloudflare({ imageService: 'passthrough', workerEntryPoint: { path: './src/worker-entry.ts' } }),
  trailingSlash: 'ignore',
  // No Astro sessions: an explicit no-op driver stops @astrojs/cloudflare from requiring a SESSION KV binding.
  session: { driver: 'null' },
  build: { format: 'directory', inlineStylesheets: 'auto' },
  compressHTML: true,
  devToolbar: { enabled: false },
  vite: { build: { assetsInlineLimit: 0 } },
});
