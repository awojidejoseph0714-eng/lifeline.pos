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

-- Simple open policies for anon key (suitable for a private event tool).
-- For tighter control, replace with authenticated policies.
create policy "anon select sales" on public.sales for select to anon using (true);
create policy "anon insert sales" on public.sales for insert to anon with check (true);
create policy "anon update sales" on public.sales for update to anon using (true) with check (true);

create policy "anon select cost_sheets" on public.cost_sheets for select to anon using (true);
create policy "anon insert cost_sheets" on public.cost_sheets for insert to anon with check (true);
create policy "anon update cost_sheets" on public.cost_sheets for update to anon using (true) with check (true);

create policy "anon select products" on public.products for select to anon using (true);
create policy "anon insert products" on public.products for insert to anon with check (true);
create policy "anon update products" on public.products for update to anon using (true) with check (true);
