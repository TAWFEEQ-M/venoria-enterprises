# Venoria Bakery Manager

Venoria is a responsive bakery-management app built with React, TypeScript and Vite. It stores business records in the browser's IndexedDB on the device where the app is used. The app does not require an account, database credentials, or a server-side data service.

## Device-local storage

- Each browser profile/device keeps a separate copy of Venoria's records. Data does not automatically sync between a laptop and phone.
- The deployed HTTPS website and its installed PWA use browser storage for that origin. Do not clear the site's data or uninstall the browser/PWA without first saving a backup.
- Use **Reports & Analytics → Download backup** to export this device's records as JSON. Keep the file somewhere safe; it may contain customer and business information.
- On another device, open Venoria and use **Reports & Analytics → Restore backup** to import the file. Restore replaces the records in that browser after confirmation.
- If **Older browser data found** appears, download its backup first, then use **Back up and import old browser records**. Existing IndexedDB records and the original localStorage entry are preserved.

Local browser storage is not a cloud backup and does not protect against device loss, browser-data clearing, or hardware failure. Export backups regularly and store them securely.

## Development

```powershell
npm.cmd install
npm.cmd run dev
```

Vite prints the local development URL. Records created there belong to that browser profile and origin.

## Deploy on Vercel

1. Import this repository in Vercel.
2. Set **Root Directory** to `Venoria_Bakery_Manager`.
3. Use the Vite build command `npm run build` and output directory `dist`.
4. Deploy, then open the HTTPS deployment on each device.

No Supabase URL, API key, database migration, or authentication provider is required. Vercel hosts the app files; business records remain in each user's browser.

## Install on Android

1. Open the deployed HTTPS URL in Chrome.
2. Open Chrome's menu and choose **Install app** or **Add to Home screen**.
3. Launch Venoria from the new home-screen icon.

The PWA caches the static app shell. IndexedDB stores business records locally. The first visit/install requires internet access to download the site; after the app shell has been cached, the app can work offline in that browser.

## Included features

- Responsive navigation and layouts for phone, tablet and desktop
- Product and inventory management, stock purchases, manual adjustments and movement history
- Multi-product orders with product autocomplete and local stock deduction/reversal
- Customers, invoices and print/save-as-PDF
- Reports, CSV and XLSX exports, custom order fields and business settings
- JSON backup/restore and legacy browser-data import
- Installable PWA with a static-shell cache

## Build and preview

```powershell
npm.cmd run build
npm.cmd run preview
```
