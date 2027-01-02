# Venoria Bakery Manager

Venoria is a responsive bakery-management app built with React, TypeScript and Vite. It stores business records in the browser's IndexedDB on the device where the app is used. The app does not require an account, database credentials, or a server-side data service.

## Device-local storage

- Each browser profile/device keeps a separate copy of Venoria's records. Data does not automatically sync between a laptop and phone.
- The deployed HTTPS website and its installed PWA use browser storage for that origin. Do not clear the site's data or uninstall the browser/PWA without first saving a backup.
- The browser database (IndexedDB) remains the working store. In a browser that supports file access, use **Reports & Analytics → Connect backup file** and grant permission to a JSON file in a device folder. Venoria then updates that file after saved changes. The app shows permission, write, and file-conflict problems instead of silently claiming the file was updated.
- The app's database upgrade only adds metadata for the connected file; it does not clear or replace existing business tables.
- Some mobile browsers do not support keeping a file connected, and browser permission may need to be granted again. Use **Download backup** as a fallback; keep the file somewhere safe because it may contain customer and business information.
- On another device, open Venoria and upload the JSON file under **Reports & Analytics**. Import merges records by ID: existing records on the destination device are kept when IDs conflict, and no existing records are deleted. The uploaded file can also be connected there for future automatic file updates if supported.
- If **Older browser data found** appears, download its backup first, then use **Back up and import old browser records**. Existing IndexedDB records and the original localStorage entry are preserved.

Local browser storage and the connected file are not cloud synchronization. The file is a portable backup you must transfer yourself; two devices do not continuously share changes. Local browser storage does not protect against device loss, browser-data clearing, or hardware failure. Keep a separate backup copy and store it securely.

## Product weights, stock and selling prices

- For packaged products, choose a selling unit, enter the weight of one piece/package in grams, then enter the opening count. For example, 150 g per cookie × 10 cookies is stored as 1,500 g of stock.
- Enter the selling price either per piece/package or per gram. The form previews the total stock and its estimated selling value. Purchase costs are not collected or displayed.
- Order items can use pieces/packages or grams for weighted products. Venoria converts the order quantity to inventory grams and converts the configured price basis so stock deductions and order totals use the selected unit.
- The “Add item” button keeps multiple products in one order. Order quantities show their inventory impact; editing a weighted product's package weight preserves its on-hand stock in grams.
- Orders can export matching order summaries to Excel or print/save them as PDF, with totals for amount received and balance due. Inventory products can be deleted once their stock is zero and no active order uses them; historical orders and movement records are retained.
- Reports & Analytics can clear stock movement history for this browser. This leaves stock quantities and other business records unchanged; download a backup first if the movement history may be needed later.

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
- JSON backup/export, connected-file backup where supported, merge import and legacy browser-data import
- Installable PWA with a static-shell cache

## Build and preview

```powershell
npm.cmd run build
npm.cmd run preview
```
