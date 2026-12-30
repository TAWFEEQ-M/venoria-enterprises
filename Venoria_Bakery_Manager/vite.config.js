import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
export default defineConfig({
    plugins: [
        react(),
        VitePWA({
            registerType: 'autoUpdate',
            injectRegister: 'script',
            includeAssets: ['venoria-icon.svg', 'venoria-192.png', 'venoria-512.png'],
            manifest: {
                name: 'Venoria Bakery Manager',
                short_name: 'Venoria',
                description: 'Shared bakery business and inventory management',
                theme_color: '#202d34',
                background_color: '#f8f6f1',
                display: 'standalone',
                orientation: 'any',
                start_url: '/',
                icons: [
                    { src: '/venoria-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
                    { src: '/venoria-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
                ],
            },
            workbox: {
                navigateFallback: '/index.html',
                globPatterns: ['**/*.{js,css,html,svg,ico,png,woff2}'],
                runtimeCaching: [],
            },
        }),
    ],
});
