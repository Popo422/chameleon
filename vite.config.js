import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { cloudflare } from '@cloudflare/vite-plugin';

// The Cloudflare plugin runs the Worker + Durable Object inside workerd during
// `vite dev`, so the whole stack (SPA + API + WebSockets) is one command.
export default defineConfig({
  plugins: [react(), cloudflare()],
  // Pinned so E2E (Playwright) hits a known port. `host: true` lets phones on
  // the same Wi-Fi open the dev server for real multi-device testing.
  server: { port: 5180, strictPort: true, host: true },
  preview: { port: 5180, strictPort: true, host: true },
});
