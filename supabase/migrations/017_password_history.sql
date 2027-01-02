-- The last 10 passwords of each user, kept only as salted hashes, so they cannot be used again.
-- Only the account Edge Function (service_role) can reach them.
create extension if not exists pgcrypto with schema extensions;

create table public.password_history (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  hash text not null
);
alter table public.password_history enable row level security;
revoke all on public.password_history from public, anon, authenticated;

create function public.password_used(p_user_id uuid, p_password text) returns boolean
language sql security definer set search_path = '' as $$
  select exists (select 1 from public.password_history
    where user_id = p_user_id and hash = extensions.crypt(p_password, hash))
$$;

create function public.remember_password(p_user_id uuid, p_password text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.password_used(p_user_id, p_password) then
    insert into public.password_history (user_id, hash)
    values (p_user_id, extensions.crypt(p_password, extensions.gen_salt('bf')));
  end if;
  delete from public.password_history where user_id = p_user_id and id not in
    (select id from public.password_history where user_id = p_user_id order by id desc limit 10);
end $$;

revoke execute on function public.password_used(uuid, text), public.remember_password(uuid, text) from public, anon, authenticated;
grant execute on function public.password_used(uuid, text), public.remember_password(uuid, text) to service_role;
