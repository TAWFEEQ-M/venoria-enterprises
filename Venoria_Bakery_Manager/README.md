# Venoria Bakery Manager

Responsive bakery management app built with React, TypeScript and Vite. In local development without Supabase credentials, it runs in a device-local IndexedDB preview. The cloud mode silently creates a Supabase anonymous session and connects every visitor to one shared business workspace. There is no sign-in screen.

**Public workspace warning:** anyone who can reach the website can potentially view, add, change, or delete business records. Do not store confidential customer, payment, or other sensitive information in this workspace. The publishable key is not a secret and cannot protect public data.

## Before migrating existing data

Do not change database settings or switch to a different browser origin until you have exported and saved a backup. Browser storage is tied to the browser profile and origin, so `localhost`, a deployed Vercel URL, and a standalone `file://` page do not share records.

1. Open the existing app in the same browser profile and at the original URL where its data was entered.
2. For the current IndexedDB version, open **Reports & Analytics → Download backup** and save the JSON file somewhere safe. If the app is already configured for cloud access, **Export this device's IndexedDB** exports that local copy.
3. If the older app reports **Older browser data found**, first use **Download old browser backup**. The **Back up and import old browser records** option downloads another copy before adding missing records to IndexedDB; it does not delete the original localStorage entry.
4. Keep the backup untouched. The cloud import is insert-only and refuses to run if the cloud business already contains any records. The local source is not deleted.

If the original browser profile or origin is no longer available, its browser storage cannot be read by the new deployment. Do not assume the records migrated; locate the saved JSON backup first.

## 1. Create and configure Supabase

1. Create a project in the [Supabase dashboard](https://supabase.com/dashboard) and keep its database password private.
2. Back up any existing browser data before changing the database or switching origins. The migration creates a shared workspace but does not import local records.
3. In **SQL Editor**, open a new query, paste the complete file [`supabase/migrations/202612300001_initial_shared_erp.sql`](./supabase/migrations/202612300001_initial_shared_erp.sql), and run it. It creates the business tables, workspace trigger, Row Level Security policies and transactional order/stock functions. It does not drop or truncate tables.
4. In Supabase **Authentication** settings, enable **Anonymous Sign-Ins**. The app silently creates an anonymous Supabase session for each browser/device; the database trigger attaches these sessions to the same public workspace. No email/password account is required.
5. From **Project Settings → API**, copy the project URL and publishable key (or legacy anon key). The frontend uses only this public key. Do not put a service-role/secret key in the frontend.

RLS remains enabled, but anonymous visitors are intentionally granted access to the shared workspace. This is not a private or secure business database; anyone can change its records. Supabase anonymous accounts persist and are not automatically deleted, so consider abuse controls and account cleanup before broad public use.

## 2. Connect locally (optional)

Copy `.env.example` to `.env.local` and set:

```dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_SUPABASE_PUBLISHABLE_KEY
```

Do not put a Supabase **service-role/secret key** in `.env.local`, Vercel, or any frontend code. Vite embeds `VITE_` values in browser assets, so only the public anon/publishable key belongs there.

```powershell
npm.cmd install
npm.cmd run dev
```

Open the local URL printed by Vite. With Supabase configured and anonymous sign-ins enabled, it connects to the public shared workspace. Without credentials, development mode is a device-local preview and does not synchronize across devices.

## 3. Migrate the saved backup

After the schema exists and anonymous sign-ins are enabled, open the app. In **Reports & Analytics → Move existing records to Supabase**, select the JSON backup saved above and choose **Back up and migrate selected file**. Save the additional backup copy before confirming. The migration stops if the shared cloud workspace is nonempty; it does not merge, overwrite or delete cloud or source records.

Check that the expected products, customers, orders and inventory are visible before using the cloud version for new business activity. Keep your original backup.

## 4. Deploy on Vercel

1. Push this project to a Git repository and import that repository in [Vercel](https://vercel.com/).
2. Set Vercel's **Root Directory** to `Venoria_Bakery_Manager`, then use **Framework Preset** Vite (or auto-detect), **Build Command** `npm run build`, and **Output Directory** `dist`.
3. In Vercel **Project Settings → Environment Variables**, add `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` for Production (and Preview if required). Use the same public values as above; never add the service-role key.
4. Deploy or redeploy after setting environment variables. `vercel.json` routes page URLs such as `/orders` and `/inventory` back to the app, and sets no-cache headers for the service worker.
5. Open the production URL and verify your migrated records. Test a new order and stock change, then open the site from a second device and confirm the changes appear. Cloud synchronization and production deployment are not considered verified until this live test passes.

The production page deliberately shows a Supabase setup screen if its two public environment variables are absent. For older Supabase projects, `VITE_SUPABASE_ANON_KEY` is also accepted. Environment variable changes require a new Vercel deployment.

## 5. Open and install on Android

1. Open the deployed HTTPS Vercel URL in Chrome on the phone.
2. To install, open Chrome's menu and select **Install app** or **Add to Home screen**, then confirm.
3. Launch Venoria from its home-screen icon. It opens in a standalone app-style window.

The PWA caches the static app shell only. It does not cache business records or queue offline writes; business actions require a working connection and report failures instead of silently overwriting newer cloud data.

## Development and validation

```powershell
npm.cmd run build
npm.cmd run preview
```

The Supabase project, credentials and Vercel account are user-owned and are not included in this repository. Applying the SQL, authentication, cross-device real-time synchronization and hosted deployment must be tested against the user's live services.

## Included features

- Responsive navigation and layouts for phone, tablet and desktop
- Product and inventory management, stock purchases, manual adjustments and movement history
- Multi-product orders with product autocomplete and transactional stock updates in cloud mode
- Customers, invoices and print/save-as-PDF
- Reports, CSV and XLSX exports, custom order fields and business settings
- JSON backup, guarded local restore and insert-only cloud import
- Anonymous Supabase sessions, RLS and real-time record refresh for a public shared workspace
- Installable PWA with a static-shell cache
