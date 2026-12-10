drop policy if exists m_update on public.memberships;
create policy m_update on public.memberships for update to authenticated
  using (
    exists (
      select 1 from public.memberships caller
       where caller.restaurant_id = memberships.restaurant_id
         and caller.user_id = auth.uid()
         and caller.role = 'owner'
    )
    and not exists (
      select 1 from public.memberships target
       where target.restaurant_id = memberships.restaurant_id
         and target.user_id = memberships.user_id
         and target.role = 'owner'
    )
  )
  with check (
    exists (
      select 1 from public.memberships caller
       where caller.restaurant_id = memberships.restaurant_id
         and caller.user_id = auth.uid()
         and caller.role = 'owner'
    )
    and role in ('admin','staff','kitchen')
  );

drop policy if exists m_delete on public.memberships;
create policy m_delete on public.memberships for delete to authenticated
  using (
    exists (
      select 1 from public.memberships caller
       where caller.restaurant_id = memberships.restaurant_id
         and caller.user_id = auth.uid()
         and caller.role = 'owner'
    )
    and user_id <> auth.uid()
    and not exists (
      select 1 from public.memberships target
       where target.restaurant_id = memberships.restaurant_id
         and target.user_id = memberships.user_id
         and target.role = 'owner'
    )
  );
