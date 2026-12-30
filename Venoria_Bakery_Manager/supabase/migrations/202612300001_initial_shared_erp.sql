create extension if not exists pgcrypto;

create table if not exists public.businesses (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Venoria Enterprises',
  is_shared boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.businesses
  add column if not exists is_shared boolean not null default false;

create unique index if not exists businesses_single_shared_workspace_idx
  on public.businesses (is_shared)
  where is_shared;

insert into public.businesses (name, is_shared)
select 'Venoria Public Workspace', true
where not exists (select 1 from public.businesses where is_shared);

create table if not exists public.business_members (
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'admin' check (role in ('admin', 'staff')),
  created_at timestamptz not null default now(),
  primary key (business_id, user_id),
  unique (user_id)
);

create table if not exists public.business_records (
  business_id uuid not null references public.businesses(id) on delete cascade,
  kind text not null check (kind in (
    'product', 'category', 'customer', 'order', 'movement', 'supplier',
    'purchase', 'payment', 'invoice', 'custom_field', 'settings'
  )),
  record_id text not null,
  payload jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (business_id, kind, record_id)
);

create index if not exists business_records_kind_idx
  on public.business_records (business_id, kind);

create unique index if not exists business_invoice_number_idx
  on public.business_records (business_id, (payload ->> 'number'))
  where kind = 'invoice';

create table if not exists public.data_import_audits (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  imported_by uuid not null references auth.users(id),
  imported_at timestamptz not null default now(),
  row_counts jsonb not null
);

create or replace function public.current_business_id()
returns uuid
language sql
stable
security definer
set search_path = public, auth
as $$
  select business_id
  from public.business_members
  where user_id = auth.uid()
  limit 1
$$;

create or replace function public.bootstrap_venoria_business()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  new_business_id uuid;
begin
  if new.is_anonymous then
    select id into new_business_id
    from public.businesses
    where is_shared
    limit 1;
    if new_business_id is null then
      raise exception 'The Venoria public workspace has not been initialized.';
    end if;
  else
    insert into public.businesses (name) values ('Venoria Enterprises')
    returning id into new_business_id;
  end if;

  insert into public.business_members (business_id, user_id, role)
  values (new_business_id, new.id, 'admin');
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_venoria on auth.users;
create trigger on_auth_user_created_venoria
  after insert on auth.users
  for each row execute function public.bootstrap_venoria_business();

alter table public.businesses enable row level security;
alter table public.business_members enable row level security;
alter table public.business_records enable row level security;
alter table public.data_import_audits enable row level security;

drop policy if exists "business members can read their business" on public.businesses;
create policy "business members can read their business"
  on public.businesses for select to authenticated
  using (id = public.current_business_id());

drop policy if exists "users can read their membership" on public.business_members;
create policy "users can read their membership"
  on public.business_members for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "members can read business records" on public.business_records;
create policy "members can read business records"
  on public.business_records for select to authenticated
  using (business_id = public.current_business_id());

drop policy if exists "members can read import audit" on public.data_import_audits;
create policy "members can read import audit"
  on public.data_import_audits for select to authenticated
  using (business_id = public.current_business_id());

revoke all on public.businesses, public.business_members, public.business_records, public.data_import_audits from anon, authenticated;
grant select on public.businesses, public.business_members, public.business_records, public.data_import_audits to authenticated;

create or replace function public._put_venoria_record(p_kind text, p_id text, p_payload jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_business_id uuid := public.current_business_id();
begin
  if v_business_id is null then
    raise exception 'No Venoria business is linked to this account.';
  end if;
  insert into public.business_records (business_id, kind, record_id, payload, updated_at)
  values (v_business_id, p_kind, p_id, p_payload, now())
  on conflict (business_id, kind, record_id)
  do update set payload = excluded.payload, updated_at = excluded.updated_at;
end;
$$;

create or replace function public._record_venoria_movement(
  p_product_id text,
  p_product_name text,
  p_type text,
  p_added numeric,
  p_deducted numeric,
  p_previous numeric,
  p_new numeric,
  p_order_id text,
  p_remarks text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id text := 'MOV-' || gen_random_uuid()::text;
begin
  perform public._put_venoria_record(
    'movement',
    v_id,
    jsonb_build_object(
      'id', v_id,
      'date', now(),
      'productId', p_product_id,
      'productName', p_product_name,
      'type', p_type,
      'quantityAdded', p_added,
      'quantityDeducted', p_deducted,
      'previousStock', p_previous,
      'newStock', p_new,
      'relatedOrderId', p_order_id,
      'remarks', p_remarks
    )
  );
end;
$$;

create or replace function public.save_product(p_product jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id text := p_product ->> 'id';
  v_name text := p_product ->> 'name';
  v_old jsonb;
  v_stock numeric;
  v_initial numeric;
begin
  if v_id is null or coalesce(trim(v_name), '') = '' then
    raise exception 'Product ID and name are required.';
  end if;
  select payload into v_old
  from public.business_records
  where business_id = public.current_business_id() and kind = 'product' and record_id = v_id
  for update;

  if v_old is null then
    v_initial := greatest(0, coalesce((p_product ->> 'stock')::numeric, 0));
    perform public._put_venoria_record('product', v_id, jsonb_set(p_product, '{stock}', to_jsonb(v_initial), true));
    if v_initial > 0 then
      perform public._record_venoria_movement(v_id, v_name, 'Opening Stock', v_initial, 0, 0, v_initial, null, 'Opening or initial product stock');
    end if;
  else
    v_stock := coalesce((v_old ->> 'stock')::numeric, 0);
    perform public._put_venoria_record('product', v_id, jsonb_set(p_product, '{stock}', to_jsonb(v_stock), true));
  end if;
  if coalesce(trim(p_product ->> 'category'), '') <> '' then
    perform public._put_venoria_record(
      'category',
      'CAT-' || md5(lower(trim(p_product ->> 'category'))),
      jsonb_build_object('id', 'CAT-' || md5(lower(trim(p_product ->> 'category'))), 'name', trim(p_product ->> 'category'))
    );
  end if;
  if coalesce(trim(p_product ->> 'supplier'), '') <> '' then
    perform public._put_venoria_record(
      'supplier',
      'SUP-' || md5(lower(trim(p_product ->> 'supplier'))),
      jsonb_build_object('id', 'SUP-' || md5(lower(trim(p_product ->> 'supplier'))), 'name', trim(p_product ->> 'supplier'))
    );
  end if;
end;
$$;

create or replace function public.save_order(p_order jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_business_id uuid := public.current_business_id();
  v_id text := p_order ->> 'id';
  v_old jsonb;
  v_item jsonb;
  v_product jsonb;
  v_product_id text;
  v_qty numeric;
  v_stock numeric;
  v_new_order jsonb;
  v_advance numeric;
  v_payment_id text;
begin
  if v_business_id is null then raise exception 'No Venoria business is linked to this account.'; end if;
  if v_id is null or jsonb_typeof(p_order -> 'items') <> 'array' then
    raise exception 'Order ID and product items are required.';
  end if;

  select payload into v_old
  from public.business_records
  where business_id = v_business_id and kind = 'order' and record_id = v_id
  for update;

  if v_old is not null and coalesce((v_old ->> 'cancelled')::boolean, false) = false then
    for v_item in select value from jsonb_array_elements(coalesce(v_old -> 'items', '[]'::jsonb)) loop
      v_product_id := nullif(v_item ->> 'productId', '');
      v_qty := coalesce((v_item ->> 'quantity')::numeric, 0);
      if v_product_id is not null and v_qty > 0 then
        select payload into v_product
        from public.business_records
        where business_id = v_business_id and kind = 'product' and record_id = v_product_id
        for update;
        if v_product is not null then
          v_stock := coalesce((v_product ->> 'stock')::numeric, 0);
          perform public._put_venoria_record('product', v_product_id, jsonb_set(v_product, '{stock}', to_jsonb(v_stock + v_qty), true));
          perform public._record_venoria_movement(v_product_id, v_product ->> 'name', 'Order Cancellation / Stock Reversal', v_qty, 0, v_stock, v_stock + v_qty, v_id, 'Previous order quantity reversed before edit');
        end if;
      end if;
    end loop;
  end if;

  if coalesce((p_order ->> 'cancelled')::boolean, false) = false then
    for v_item in select value from jsonb_array_elements(p_order -> 'items') loop
      v_product_id := nullif(v_item ->> 'productId', '');
      v_qty := coalesce((v_item ->> 'quantity')::numeric, 0);
      if v_qty <= 0 then raise exception 'Order quantities must be greater than zero.'; end if;
      if v_product_id is not null then
        select payload into v_product
        from public.business_records
        where business_id = v_business_id and kind = 'product' and record_id = v_product_id
        for update;
        if v_product is null then raise exception 'Product % no longer exists.', coalesce(v_item ->> 'productName', v_product_id); end if;
        if coalesce(v_product ->> 'status', 'Active') <> 'Active' then raise exception 'Product % is inactive.', v_product ->> 'name'; end if;
        v_stock := coalesce((v_product ->> 'stock')::numeric, 0);
        if v_stock < v_qty then raise exception 'Insufficient stock for %. Available: % %.', v_product ->> 'name', v_stock, v_product ->> 'unit'; end if;
        perform public._put_venoria_record('product', v_product_id, jsonb_set(v_product, '{stock}', to_jsonb(v_stock - v_qty), true));
        perform public._record_venoria_movement(v_product_id, v_product ->> 'name', 'Order Sale / Stock Out', 0, v_qty, v_stock, v_stock - v_qty, v_id, 'Stock deducted when order was saved');
      end if;
    end loop;
  end if;

  v_new_order := p_order - 'cancelled';
  if coalesce((p_order ->> 'cancelled')::boolean, false) then
    v_new_order := jsonb_set(v_new_order, '{cancelled}', 'true'::jsonb, true);
  end if;
  perform public._put_venoria_record('order', v_id, v_new_order);

  if coalesce(trim(p_order ->> 'customer'), '') <> '' then
    perform public._put_venoria_record(
      'customer',
      coalesce(nullif(p_order ->> 'customerId', ''), 'CUS-' || md5(lower(p_order ->> 'customer'))),
      jsonb_build_object(
        'id', coalesce(nullif(p_order ->> 'customerId', ''), 'CUS-' || md5(lower(p_order ->> 'customer'))),
        'name', p_order ->> 'customer',
        'phone', coalesce(p_order ->> 'phone', ''),
        'location', coalesce(p_order ->> 'location', ''),
        'state', coalesce(p_order ->> 'state', ''),
        'notes', coalesce(p_order ->> 'customerNotes', '')
      )
    );
  end if;

  v_advance := greatest(0, coalesce((p_order ->> 'advance')::numeric, 0));
  v_payment_id := 'PAY-ADV-' || v_id;
  if v_advance > 0 then
    perform public._put_venoria_record(
      'payment',
      v_payment_id,
      jsonb_build_object(
        'id', v_payment_id, 'orderId', v_id, 'amount', v_advance,
        'mode', coalesce(p_order ->> 'paymentMode', 'Cash'),
        'date', coalesce(p_order ->> 'date', current_date::text),
        'remarks', 'Order advance payment'
      )
    );
  else
    delete from public.business_records
    where business_id = v_business_id and kind = 'payment' and record_id = v_payment_id;
  end if;
end;
$$;

create or replace function public.cancel_order(p_order_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_business_id uuid := public.current_business_id();
  v_order jsonb;
  v_item jsonb;
  v_product jsonb;
  v_product_id text;
  v_qty numeric;
  v_stock numeric;
begin
  select payload into v_order from public.business_records
  where business_id = v_business_id and kind = 'order' and record_id = p_order_id for update;
  if v_order is null then raise exception 'Order not found.'; end if;
  if coalesce((v_order ->> 'cancelled')::boolean, false) then return; end if;
  for v_item in select value from jsonb_array_elements(coalesce(v_order -> 'items', '[]'::jsonb)) loop
    v_product_id := nullif(v_item ->> 'productId', '');
    v_qty := coalesce((v_item ->> 'quantity')::numeric, 0);
    if v_product_id is not null and v_qty > 0 then
      select payload into v_product from public.business_records
      where business_id = v_business_id and kind = 'product' and record_id = v_product_id for update;
      if v_product is not null then
        v_stock := coalesce((v_product ->> 'stock')::numeric, 0);
        perform public._put_venoria_record('product', v_product_id, jsonb_set(v_product, '{stock}', to_jsonb(v_stock + v_qty), true));
        perform public._record_venoria_movement(v_product_id, v_product ->> 'name', 'Order Cancellation / Stock Reversal', v_qty, 0, v_stock, v_stock + v_qty, p_order_id, 'Stock restored on order cancellation');
      end if;
    end if;
  end loop;
  v_order := jsonb_set(v_order, '{cancelled}', 'true'::jsonb, true);
  v_order := jsonb_set(v_order, '{deliveryStatus}', '"Cancelled"'::jsonb, true);
  perform public._put_venoria_record('order', p_order_id, v_order);
end;
$$;

create or replace function public.delete_order(p_order_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_business_id uuid := public.current_business_id();
  v_order jsonb;
  v_item jsonb;
  v_product jsonb;
  v_product_id text;
  v_qty numeric;
  v_stock numeric;
begin
  select payload into v_order from public.business_records
  where business_id = v_business_id and kind = 'order' and record_id = p_order_id for update;
  if v_order is null then return; end if;
  if not coalesce((v_order ->> 'cancelled')::boolean, false) then
    for v_item in select value from jsonb_array_elements(coalesce(v_order -> 'items', '[]'::jsonb)) loop
      v_product_id := nullif(v_item ->> 'productId', '');
      v_qty := coalesce((v_item ->> 'quantity')::numeric, 0);
      if v_product_id is not null and v_qty > 0 then
        select payload into v_product from public.business_records
        where business_id = v_business_id and kind = 'product' and record_id = v_product_id for update;
        if v_product is not null then
          v_stock := coalesce((v_product ->> 'stock')::numeric, 0);
          perform public._put_venoria_record('product', v_product_id, jsonb_set(v_product, '{stock}', to_jsonb(v_stock + v_qty), true));
          perform public._record_venoria_movement(v_product_id, v_product ->> 'name', 'Order Cancellation / Stock Reversal', v_qty, 0, v_stock, v_stock + v_qty, p_order_id, 'Stock restored because order was deleted');
        end if;
      end if;
    end loop;
  end if;
  delete from public.business_records
  where business_id = v_business_id and kind = 'order' and record_id = p_order_id;
end;
$$;

create or replace function public.record_purchase(p_purchase jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_business_id uuid := public.current_business_id();
  v_product_id text := p_purchase ->> 'productId';
  v_product jsonb;
  v_qty numeric := coalesce((p_purchase ->> 'quantity')::numeric, 0);
  v_stock numeric;
  v_supplier text := nullif(trim(p_purchase ->> 'supplier'), '');
begin
  if v_qty <= 0 then raise exception 'Purchase quantity must be greater than zero.'; end if;
  if exists (
    select 1 from public.business_records
    where business_id = v_business_id and kind = 'purchase' and record_id = p_purchase ->> 'id'
  ) then
    return;
  end if;
  select payload into v_product from public.business_records
  where business_id = v_business_id and kind = 'product' and record_id = v_product_id for update;
  if v_product is null then raise exception 'Selected product no longer exists.'; end if;
  v_stock := coalesce((v_product ->> 'stock')::numeric, 0);
  perform public._put_venoria_record('product', v_product_id, jsonb_set(v_product, '{stock}', to_jsonb(v_stock + v_qty), true));
  perform public._put_venoria_record('purchase', p_purchase ->> 'id', p_purchase);
  perform public._record_venoria_movement(v_product_id, v_product ->> 'name', 'Purchase / Stock In', v_qty, 0, v_stock, v_stock + v_qty, null, coalesce(p_purchase ->> 'reference', 'Stock purchase'));
  if v_supplier is not null then
    perform public._put_venoria_record(
      'supplier',
      'SUP-' || md5(lower(v_supplier)),
      jsonb_build_object('id', 'SUP-' || md5(lower(v_supplier)), 'name', v_supplier)
    );
  end if;
end;
$$;

create or replace function public.adjust_stock(p_product_id text, p_stock numeric, p_remarks text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_business_id uuid := public.current_business_id();
  v_product jsonb;
  v_previous numeric;
begin
  if p_stock < 0 then raise exception 'Stock cannot be negative.'; end if;
  select payload into v_product from public.business_records
  where business_id = v_business_id and kind = 'product' and record_id = p_product_id for update;
  if v_product is null then raise exception 'Product no longer exists.'; end if;
  v_previous := coalesce((v_product ->> 'stock')::numeric, 0);
  perform public._put_venoria_record('product', p_product_id, jsonb_set(v_product, '{stock}', to_jsonb(p_stock), true));
  perform public._record_venoria_movement(p_product_id, v_product ->> 'name', 'Manual Adjustment', greatest(0, p_stock-v_previous), greatest(0, v_previous-p_stock), v_previous, p_stock, null, p_remarks);
end;
$$;

create or replace function public.save_profile(p_profile jsonb, p_custom_fields jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_business_id uuid := public.current_business_id();
  v_field jsonb;
begin
  perform public._put_venoria_record('settings', 'profile', jsonb_set(p_profile, '{id}', '"profile"'::jsonb, true));
  delete from public.business_records where business_id = v_business_id and kind = 'custom_field';
  for v_field in select value from jsonb_array_elements(coalesce(p_custom_fields, '[]'::jsonb)) loop
    if coalesce(v_field ->> 'id', '') = '' then raise exception 'Every custom field must have an ID.'; end if;
    perform public._put_venoria_record('custom_field', v_field ->> 'id', v_field);
  end loop;
end;
$$;

create or replace function public.create_invoice(p_invoice jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(p_invoice ->> 'number', '') = '' or coalesce(p_invoice ->> 'orderId', '') = '' then
    raise exception 'Invoice number and order are required.';
  end if;
  if exists (
    select 1 from public.business_records
    where business_id = public.current_business_id()
      and kind = 'invoice'
      and payload ->> 'number' = p_invoice ->> 'number'
      and record_id <> coalesce(p_invoice ->> 'id', '')
  ) then raise exception 'That invoice number already exists.'; end if;
  perform public._put_venoria_record('invoice', p_invoice ->> 'id', p_invoice);
end;
$$;

create or replace function public.import_local_backup(p_backup jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_business_id uuid := public.current_business_id();
  v_kind text;
  v_key text;
  v_rows jsonb;
  v_item jsonb;
  v_count integer := 0;
  v_counts jsonb := '{}'::jsonb;
begin
  if v_business_id is null then raise exception 'No Venoria business is linked to this account.'; end if;
  if p_backup ->> 'format' <> 'venoria-bakery-backup' then raise exception 'This is not a supported Venoria backup.'; end if;
  if exists (select 1 from public.business_records where business_id = v_business_id) then
    raise exception 'Cloud records already exist. Import was stopped to prevent overwriting existing business data.';
  end if;

  for v_kind, v_key in
    select * from (values
      ('product','products'), ('category','categories'), ('customer','customers'),
      ('order','orders'), ('movement','movements'), ('supplier','suppliers'),
      ('purchase','purchases'), ('payment','payments'), ('invoice','invoices'),
      ('custom_field','customFields'), ('settings','settings')
    ) as mapping(kind, backup_key)
  loop
    v_rows := coalesce(p_backup -> v_key, '[]'::jsonb);
    if jsonb_typeof(v_rows) <> 'array' then raise exception 'Backup section % must be an array.', v_key; end if;
    for v_item in select value from jsonb_array_elements(v_rows) loop
      if coalesce(v_item ->> 'id', '') = '' then raise exception 'A row in % has no ID.', v_key; end if;
      insert into public.business_records (business_id, kind, record_id, payload)
      values (v_business_id, v_kind, v_item ->> 'id', v_item);
      v_count := v_count + 1;
    end loop;
    v_counts := v_counts || jsonb_build_object(v_key, jsonb_array_length(v_rows));
  end loop;

  insert into public.data_import_audits (business_id, imported_by, row_counts)
  values (v_business_id, auth.uid(), v_counts);
  return jsonb_build_object('imported', v_count, 'counts', v_counts);
end;
$$;

revoke all on function public.current_business_id() from public, anon;
grant execute on function public.current_business_id() to authenticated;
revoke all on function public.bootstrap_venoria_business() from public, anon, authenticated;
revoke all on function public._put_venoria_record(text, text, jsonb) from public, anon, authenticated;
revoke all on function public._record_venoria_movement(text, text, text, numeric, numeric, numeric, numeric, text, text) from public, anon, authenticated;

revoke all on function public.save_product(jsonb) from public, anon;
revoke all on function public.save_order(jsonb) from public, anon;
revoke all on function public.cancel_order(text) from public, anon;
revoke all on function public.delete_order(text) from public, anon;
revoke all on function public.record_purchase(jsonb) from public, anon;
revoke all on function public.adjust_stock(text, numeric, text) from public, anon;
revoke all on function public.save_profile(jsonb, jsonb) from public, anon;
revoke all on function public.create_invoice(jsonb) from public, anon;
revoke all on function public.import_local_backup(jsonb) from public, anon;

grant execute on function public.save_product(jsonb) to authenticated;
grant execute on function public.save_order(jsonb) to authenticated;
grant execute on function public.cancel_order(text) to authenticated;
grant execute on function public.delete_order(text) to authenticated;
grant execute on function public.record_purchase(jsonb) to authenticated;
grant execute on function public.adjust_stock(text, numeric, text) to authenticated;
grant execute on function public.save_profile(jsonb, jsonb) to authenticated;
grant execute on function public.create_invoice(jsonb) to authenticated;
grant execute on function public.import_local_backup(jsonb) to authenticated;

do $$
begin
  alter publication supabase_realtime add table public.business_records;
exception when duplicate_object then
  null;
end;
$$;
