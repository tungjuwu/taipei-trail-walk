import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: '台北散步地圖導覽',
        short_name: '散步導覽',
        lang: 'zh-Hant',
        description: '走到景點，手機自動說故事給你聽的台北散步導覽',
        theme_color: '#f7f5ef',
        background_color: '#f7f5ef',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,mjs,css,html,json,svg,png}'],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/wmts\.nlsc\.gov\.tw\/.*/,
            handler: 'CacheFirst',
            options: { cacheName: 'nlsc-tiles', expiration: { maxEntries: 6000 } },
          },
        ],
      },
    }),
  ],
})
