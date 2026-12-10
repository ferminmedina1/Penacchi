create or replace function private.is_owner_target(p_restaurant uuid, p_user uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
      from public.memberships m
     where m.restaurant_id = p_restaurant
       and m.user_id = p_user
       and m.role = 'owner'
  )
$$;
revoke all on function private.is_owner_target(uuid, uuid) from public, anon;
grant execute on function private.is_owner_target(uuid, uuid) to authenticated;

drop policy if exists m_update on public.memberships;
create policy m_update on public.memberships for update to authenticated
  using (
    private.is_owner(restaurant_id)
    and not private.is_owner_target(restaurant_id, user_id)
  )
  with check (
    private.is_owner(restaurant_id)
    and role in ('admin','staff','kitchen')
  );

drop policy if exists m_delete on public.memberships;
create policy m_delete on public.memberships for delete to authenticated
  using (
    private.is_owner(restaurant_id)
    and user_id <> auth.uid()
    and not private.is_owner_target(restaurant_id, user_id)
  );
