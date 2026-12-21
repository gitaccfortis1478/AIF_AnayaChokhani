begin;

-- The service role can run this scoped operation, without a general user DELETE grant.
-- First call returns the complete project list. Only the second call, after
-- object cleanup, can remove records. Revalidate the session on both calls.
create function public.myspace_delete_account(
    owner_id text, session_hash text, expected_projects jsonb default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
    owned jsonb;
begin
    perform 1 from public.yourspace_users u
    join public.yourspace_sessions s on u.id = s.user_id
    where u.id = owner_id and s.token_hash = session_hash and s.expires_at > now()
    for update of u, s;
    if not found then
        raise exception 'Session no longer valid';
    end if;

    select coalesce(jsonb_agg(p.project_id order by p.project_id), '[]'::jsonb)
    into owned from public.yourspace_projects p where p.user_id = owner_id;
    if expected_projects is null then
        return jsonb_build_object('projects', owned);
    end if;
    if expected_projects <> owned then
        raise exception 'Project list changed during deletion';
    end if;

    -- Existing foreign keys cascade to designs and all account sessions.
    delete from public.yourspace_projects where user_id = owner_id;
    delete from public.yourspace_users where id = owner_id;
    return jsonb_build_object('deleted', true);
end;
$$;

revoke all on function public.myspace_delete_account(text, text, jsonb)
    from public, anon, authenticated;
grant execute on function public.myspace_delete_account(text, text, jsonb) to service_role;
commit;
