-- Lets the Edge Functions (service_role only) read the saved Amazon secrets.
-- The browser roles cannot execute it, so secrets never reach the website.
create function public.get_amazon_secrets(p_user_id uuid) returns jsonb
language sql security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(split_part(name, ':', 3), decrypted_secret), '{}'::jsonb)
  from vault.decrypted_secrets
  where name in ('amazon:' || p_user_id || ':client_secret', 'amazon:' || p_user_id || ':refresh_token')
$$;

revoke execute on function public.get_amazon_secrets(uuid) from public, anon, authenticated;
grant execute on function public.get_amazon_secrets(uuid) to service_role;
