-- Total sales fetched from Seller Central (SP-API), for live TACOS.
-- One new table and three new functions. No existing table or data is changed.
begin;

create table public.sp_sales (
  user_id uuid not null references auth.users(id) on delete cascade,
  profile_id text not null,              -- each store has its own key and figures
  client_id text not null default '',
  has_key boolean not null default false,
  days jsonb not null default '{}',      -- store sales: {"2027-01-02": 1234.5}
  products jsonb not null default '{}',  -- {"ASIN": {"at": "...", "days": {...}}}
  requested_at timestamptz,
  synced_at timestamptz,
  last_error text,
  primary key (user_id, profile_id)
);
alter table public.sp_sales enable row level security;
revoke all on public.sp_sales from anon, authenticated;
-- The website can only look, and only at the profile in use. The secrets are not in this table.
grant select on public.sp_sales to authenticated;
grant select, insert, update, delete on public.sp_sales to service_role;
create policy own_read on public.sp_sales for select to authenticated
  using (user_id = (select auth.uid()) and profile_id = (select public.current_profile()));

-- A blank secret keeps the saved one.
create function public.save_sp_key(p_user_id uuid, p_profile_id text, p_client_id text, p_secret text, p_token text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  prefix text := 'spapi:' || p_user_id || ':' || p_profile_id || ':';
  kind text; val text; secret_id uuid;
begin
  if coalesce(p_profile_id, '') = '' or coalesce(p_client_id, '') = '' then raise exception 'Invalid key'; end if;
  foreach kind in array array['client_secret', 'refresh_token'] loop
    val := case kind when 'client_secret' then p_secret else p_token end;
    continue when coalesce(val, '') = '';
    select id into secret_id from vault.secrets where name = prefix || kind;
    if secret_id is null then perform vault.create_secret(val, prefix || kind, 'Dayparting Scheduler Seller Central key');
    else perform vault.update_secret(secret_id, val); end if;
  end loop;
  insert into public.sp_sales (user_id, profile_id) values (p_user_id, p_profile_id) on conflict (user_id, profile_id) do nothing;
  update public.sp_sales set client_id = p_client_id, requested_at = null, last_error = null,
    has_key = (select count(*) = 2 from vault.secrets where name in (prefix || 'client_secret', prefix || 'refresh_token'))
  where user_id = p_user_id and profile_id = p_profile_id;
end $$;

create function public.get_sp_secrets(p_user_id uuid, p_profile_id text) returns jsonb
language sql security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(split_part(name, ':', 4), decrypted_secret), '{}'::jsonb)
  from vault.decrypted_secrets
  where name in ('spapi:' || p_user_id || ':' || p_profile_id || ':client_secret', 'spapi:' || p_user_id || ':' || p_profile_id || ':refresh_token')
$$;

-- Removes the key and the figures of that store.
create function public.clear_sp_key(p_user_id uuid, p_profile_id text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from vault.secrets where name in ('spapi:' || p_user_id || ':' || p_profile_id || ':client_secret', 'spapi:' || p_user_id || ':' || p_profile_id || ':refresh_token');
  delete from public.sp_sales where user_id = p_user_id and profile_id = p_profile_id;
end $$;

revoke execute on function public.save_sp_key(uuid, text, text, text, text), public.get_sp_secrets(uuid, text), public.clear_sp_key(uuid, text)
  from public, anon, authenticated;
grant execute on function public.save_sp_key(uuid, text, text, text, text), public.get_sp_secrets(uuid, text), public.clear_sp_key(uuid, text)
  to service_role;

commit;
