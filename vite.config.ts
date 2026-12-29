import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Megaplex frontend. Talks to our own backend (megaplex/server) on :3200 in dev
// via the /api and /img proxies below, so the browser never sees a token and
// there's no CORS to fight. In prod the backend serves the built files itself.
//
// NO service worker. A precaching SW (vite-plugin-pwa) permanently froze the app on
// old builds: Cloudflare cached sw.js immutably, so the worker could never update and
// every deploy was invisible. The app is always online over the tunnel, so offline
// caching bought nothing. index.html is served no-cache and assets are content-hashed,
// so the browser always loads the latest build. iOS still installs it standalone from
// the manifest + apple-mobile-web-app meta tags — no worker needed.
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
  ],
  build: {
    rollupOptions: {
      output: {
        // Split the stable libraries into their own content-hashed chunks. They change
        // only when the dependency itself changes, so a routine deploy (which only touches
        // app code) no longer busts them — a reopen right after a push re-fetches just the
        // small app shell instead of the whole ~160KB entry. The heavy player-only libs
        // (hls.js, epubjs, jszip) stay out of the entry — they ride their lazy route chunks.
        manualChunks(id) {
          if (!id.includes("node_modules")) return;
          // The animation library (framer-motion + its motion-dom / motion-utils halves) is NOT
          // forced into a named chunk: named, it also swallowed the bundler's shared runtime
          // helper, so EVERY page had to download it first — and motion-dom was landing in the
          // startup "vendor" chunk. Left to the bundler it becomes a shared chunk that only the
          // pages which animate will load.
          if (/[\/]node_modules[\/](framer-motion|motion-dom|motion-utils)[\/]/.test(id)) return;
          if (id.includes("@tanstack")) return "query";
          if (/[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/.test(id)) return "react-vendor";
          if (id.includes("hls.js") || id.includes("epubjs") || id.includes("jszip")) return;  // keep with their lazy route
          return "vendor";
        },
      },
    },
  },
  server: {
    host: true, // reachable on the LAN so you can open it on iPad/phone too
    port: 5173,
    proxy: {
      "/api": { target: "http://127.0.0.1:3200", changeOrigin: true },
      "/img": { target: "http://127.0.0.1:3200", changeOrigin: true },
      "/logos": { target: "http://127.0.0.1:3200", changeOrigin: true },
      "/bg": { target: "http://127.0.0.1:3200", changeOrigin: true },
      "/thumb": { target: "http://127.0.0.1:3200", changeOrigin: true },
      "/stream": { target: "http://127.0.0.1:3200", changeOrigin: true },
      "/hls": { target: "http://127.0.0.1:3200", changeOrigin: true },
      "/trailer": { target: "http://127.0.0.1:3200", changeOrigin: true },
    },
  },
});
