import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self' https://api.up.com.au",
  "manifest-src 'self'",
  "worker-src 'self'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');

// Build-only so dev-server HMR (inline scripts, ws) isn't strangled.
function cspPlugin(): Plugin {
  return {
    name: 'viceroy-csp',
    apply: 'build',
    transformIndexHtml(html) {
      return {
        html,
        tags: [
          {
            tag: 'meta',
            attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP },
            injectTo: 'head-prepend',
          },
        ],
      };
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [
    react(),
    cspPlugin(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'script',
      includeAssets: ['icons/icon-180.png'],
      manifest: {
        name: 'Viceroy',
        short_name: 'Viceroy',
        description: 'Your Up money, Monarch-style.',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#0E0F13',
        theme_color: '#0E0F13',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg,woff2}'],
        navigateFallback: 'index.html',
        // The Hermes bridge (serve.mjs) is a live API, not part of the app shell.
        navigateFallbackDenylist: [/\/api\//],
        // Never cache banking or Hermes-bridge responses.
        runtimeCaching: [
          { urlPattern: /^https:\/\/api\.up\.com\.au\//, handler: 'NetworkOnly' },
          { urlPattern: /\/api\/hermes/, handler: 'NetworkOnly' },
        ],
      },
    }),
  ],
});
