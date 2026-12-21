# Lifeline POS (fast counter)

A fast, mobile-friendly POS/counter web app for an event. Built with Vite + React + TypeScript.

## Features
- **Products**: starts with Zobo (₦200/cup), Puff-Puff (₦50/piece), Pop-corn (₦200/pack), and Water (₦50 each, 3 for ₦100 auto-bundled). You can edit names, prices, units, and bundle deals from **Settings → Products**, and add/remove products.
- **Fast Sell screen**: big tap targets, qty steppers, running order total, one-tap checkout. Card layout adapts: 4 products = 2×2, 3 products = 3×1, 2 products = 2×1, 1 product = 1 column.
- **Per-customer sale record**: each completed sale gets an auto ID (`#1`, `#2`, …) and a timestamp.
- **Reports**: total revenue, total orders/items, totals per product, and a per-customer sales list (Today / All time).
- **Corrections**: undo last sale, delete a sale from history.
- **Costs / Profit screen**: enter manual cost elements per product + units produced to see total production cost, cost per produced unit, profit per unit (base price), and event profit (revenue − production cost).
- **Guide**: **Settings → Guide** explains the app in simple English.
- **Password gate (Supabase Auth)**: users must sign in before using the app. Multiple trusted users supported; sessions can stay signed in on a device.
- **Local-first**: data is saved on the device (`localStorage`) so it survives refresh and works offline.
- **On-demand multi-device sync**: a **Sync** button pushes/pulls products, sales, and cost sheets via Supabase (after sign-in).

## Local development

```bash
pnpm install
pnpm dev
```

Then open the printed local URL.

Build for production:

```bash
pnpm build
pnpm preview
```

## Authentication (Supabase)

Sign-in is **off by default** — the app opens straight into the counter. To require Supabase email/password sign-in (also needed for Sync), set `VITE_AUTH_ENABLED=true` in `.env` / Vercel and redeploy.

1. Create a free project at [supabase.com](https://supabase.com).
2. In **Authentication → Providers**, make sure **Email** is enabled.
3. In **Authentication → Users**, create accounts for the people who should use the app (multiple trusted users are supported).
4. In **Project Settings → API**, copy the **Project URL** and the **anon public** key (or the newer **publishable** key, `sb_publishable_...`).
5. Create a `.env` file (or set env vars in Vercel). Locally, use the `VITE_` prefix:

```env
VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_ANON_OR_PUBLISHABLE_KEY
```

   On Vercel, the Supabase integration's public values are mapped automatically, including project-prefixed names such as `LIFELINE_POS_NEW_PUBLIC_SUPABASE_URL` / `LIFELINE_POS_SUPABASE_ANON_KEY` / `LIFELINE_POS_NEW_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. No copy/paste needed. Service-role, secret, JWT and database values are never exposed to the browser.

6. Restart the dev server / redeploy. Users will need to sign in before using the app. Sessions are remembered on the device until they sign out.

## Multi-device sync (Supabase, on demand)

Sync uses the same Supabase project as sign-in. To enable shared data across devices:

1. In the Supabase dashboard, open **SQL Editor** and run the SQL in [`supabase/schema.sql`](./supabase/schema.sql). This creates the `sales`, `cost_sheets`, `products`, and `reconciliations` tables and authenticated access policies.
2. Make sure the app can see the project URL and anon/publishable key (Vercel's Supabase integration does this automatically).
3. Sign in on each device and press **Sync**. Sync pushes local records and pulls remote ones (sales merge by ID; products/cost sheets use last-write-wins).

> Note: the included SQL allows any **signed-in** user to read/write shared POS data. That fits a small trusted team. For stricter control, add role-based rules.

## Deploy (GitHub + Vercel)

1. Push this folder to a GitHub repository.
2. In [Vercel](https://vercel.com), **Add New Project** and import the repo.
3. Framework preset: **Vite** (auto-detected). The repo includes `vercel.json`:
   - Build command: `pnpm build`
   - Output directory: `dist`
   - SPA fallback rewrite to `/index.html`
4. The repo's `.env.production` already contains the public Supabase URL and publishable key as a fallback, so the deployed app is configured even without Vercel env vars. Vercel env vars (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_AUTH_ENABLED`) override them when set. Project-prefixed integration values (e.g. `LIFELINE_POS_*SUPABASE_*`) are also accepted.
5. Deploy.

## How pricing works

- Each product has a unit price. Optional bundle deals use “buy X for ₦Y”; the app automatically picks the best combination (example: Water = ₦50 each, 3 for ₦100 → `floor(qty/3) × 100 + (qty % 3) × 50`).
- Money is handled as whole Naira integers.

## Data notes
- Products, sales, and cost sheets are stored locally under `pos.v2` in `localStorage`.
- If you used an older version, `pos.v1` data is migrated automatically to `pos.v2`.
- "Today" filters by the device's local date.
- Clearing browser storage removes local data (sync first if you use Supabase).
