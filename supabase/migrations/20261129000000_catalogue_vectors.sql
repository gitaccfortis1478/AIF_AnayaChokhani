begin;

create schema if not exists extensions;
create extension if not exists vector with schema extensions;

create table if not exists public.yourspace_catalogue_vectors (
    item_id text primary key,
    category text not null,
    width_cm double precision not null check (width_cm > 0),
    depth_cm double precision not null check (depth_cm > 0),
    height_cm double precision not null,
    price_inr integer not null,
    metadata jsonb not null,
    embedding extensions.vector(384) not null
);

alter table public.yourspace_catalogue_vectors enable row level security;
revoke all on public.yourspace_catalogue_vectors from public, anon, authenticated;
grant select, insert, update on public.yourspace_catalogue_vectors to service_role;

-- The curated catalogue is small enough for exact ranking after applying the fit filters.
create or replace function public.yourspace_match_catalogue(
    query_embedding extensions.vector(384),
    category_filter text,
    width_limit double precision,
    depth_limit double precision,
    height_limit double precision,
    price_limit integer,
    match_count integer
)
returns table (metadata jsonb, distance double precision)
language sql stable security invoker
set search_path = ''
as $$
    select item.metadata,
           power(item.embedding operator(extensions.<->) query_embedding, 2) as distance
    from public.yourspace_catalogue_vectors as item
    where (category_filter is null or item.category = category_filter)
      and (width_limit is null or item.width_cm <= width_limit)
      and (depth_limit is null or item.depth_cm <= depth_limit)
      and (height_limit is null or item.height_cm <= height_limit)
      and (price_limit is null or item.price_inr <= price_limit)
    order by distance, item.item_id
    limit greatest(match_count, 0);
$$;

revoke all on function public.yourspace_match_catalogue(extensions.vector, text, double precision, double precision, double precision, integer, integer)
    from public, anon, authenticated;
grant execute on function public.yourspace_match_catalogue(extensions.vector, text, double precision, double precision, double precision, integer, integer)
    to service_role;

commit;
