-- Supabase schema for the Lifeline POS app
-- Run this in the Supabase SQL editor (Dashboard -> SQL Editor -> New query).

create table if not exists public.sales (
  id text primary key,                 -- client-generated UUID
  sale_no integer not null,
  timestamp timestamptz not null,
  items jsonb not null default '[]',   -- [{productId,name,qty,lineTotal}]
  total integer not null,
  device_id text not null default '',
  deleted boolean not null default false
);

create index if not exists sales_timestamp_idx on public.sales (timestamp desc);

create table if not exists public.cost_sheets (
  product_id text primary key,         -- product id
  units_produced integer not null default 0,
  elements jsonb not null default '[]', -- [{id,name,amount}]
  updated_at timestamptz not null default now()
);

-- Products (for multi-device sync of product names/prices/bundle deals)
create table if not exists public.products (
  id text primary key,
  name text not null,
  unit text not null default 'piece',
  unit_price integer not null default 0,
  bundle_qty integer,
  bundle_price integer,
  updated_at timestamptz not null default now()
);

-- Enable Row Level Security
alter table public.sales enable row level security;
alter table public.cost_sheets enable row level security;
alter table public.products enable row level security;

-- Authenticated-only policies (recommended).
-- This means users must sign in before the app can read/write synced data.
drop policy if exists "anon select sales" on public.sales;
drop policy if exists "anon insert sales" on public.sales;
drop policy if exists "anon update sales" on public.sales;
drop policy if exists "authenticated select sales" on public.sales;
drop policy if exists "authenticated insert sales" on public.sales;
drop policy if exists "authenticated update sales" on public.sales;
create policy "authenticated select sales" on public.sales for select to authenticated using (true);
create policy "authenticated insert sales" on public.sales for insert to authenticated with check (true);
create policy "authenticated update sales" on public.sales for update to authenticated using (true) with check (true);

drop policy if exists "anon select cost_sheets" on public.cost_sheets;
drop policy if exists "anon insert cost_sheets" on public.cost_sheets;
drop policy if exists "anon update cost_sheets" on public.cost_sheets;
drop policy if exists "authenticated select cost_sheets" on public.cost_sheets;
drop policy if exists "authenticated insert cost_sheets" on public.cost_sheets;
drop policy if exists "authenticated update cost_sheets" on public.cost_sheets;
create policy "authenticated select cost_sheets" on public.cost_sheets for select to authenticated using (true);
create policy "authenticated insert cost_sheets" on public.cost_sheets for insert to authenticated with check (true);
create policy "authenticated update cost_sheets" on public.cost_sheets for update to authenticated using (true) with check (true);

drop policy if exists "anon select products" on public.products;
drop policy if exists "anon insert products" on public.products;
drop policy if exists "anon update products" on public.products;
drop policy if exists "authenticated select products" on public.products;
drop policy if exists "authenticated insert products" on public.products;
drop policy if exists "authenticated update products" on public.products;
create policy "authenticated select products" on public.products for select to authenticated using (true);
create policy "authenticated insert products" on public.products for insert to authenticated with check (true);
create policy "authenticated update products" on public.products for update to authenticated using (true) with check (true);

-- Cash-up / reconciliation records (one row per local day)
create table if not exists public.reconciliations (
  date text primary key,               -- YYYY-MM-DD (local day)
  lines jsonb not null default '[]',   -- [{id,method,label,amount}]
  updated_at timestamptz not null default now()
);

alter table public.reconciliations enable row level security;

drop policy if exists "anon select reconciliations" on public.reconciliations;
drop policy if exists "anon insert reconciliations" on public.reconciliations;
drop policy if exists "anon update reconciliations" on public.reconciliations;
drop policy if exists "authenticated select reconciliations" on public.reconciliations;
drop policy if exists "authenticated insert reconciliations" on public.reconciliations;
drop policy if exists "authenticated update reconciliations" on public.reconciliations;
create policy "authenticated select reconciliations" on public.reconciliations for select to authenticated using (true);
create policy "authenticated insert reconciliations" on public.reconciliations for insert to authenticated with check (true);
create policy "authenticated update reconciliations" on public.reconciliations for update to authenticated using (true) with check (true);
