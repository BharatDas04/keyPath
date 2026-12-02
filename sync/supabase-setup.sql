-- KeyPath song sync. Paste all of this into Supabase: SQL Editor -> New query -> Run.
-- Songs are stored per "sync code" (a long random secret the app makes). Nobody can list
-- or read songs without knowing the code: the table is closed and only these two functions open it.

create sequence if not exists public.kp_seq;

create table if not exists public.kp_songs (
  code       text    not null,
  id         text    not null,
  data       jsonb,
  deleted    boolean not null default false,
  updated_at bigint  not null,              -- when the device changed it (ms)
  seq        bigint  not null default nextval('public.kp_seq'),
  primary key (code, id)
);
create index if not exists kp_songs_code_seq on public.kp_songs (code, seq);
alter table public.kp_songs enable row level security;  -- no policies: no direct access
revoke all on public.kp_songs from anon, authenticated;

-- Everything changed since `since` (a seq number from an earlier pull).
create or replace function public.kp_pull(p_code text, p_since bigint default 0)
returns table (id text, data jsonb, deleted boolean, updated_at bigint, seq bigint)
language plpgsql security definer set search_path = public as $$
begin
  if p_code !~ '^[A-Za-z0-9_-]{24,64}$' then raise exception 'bad sync code'; end if;
  return query select s.id, s.data, s.deleted, s.updated_at, s.seq
    from public.kp_songs s where s.code = p_code and s.seq > coalesce(p_since, 0) order by s.seq;
end $$;

-- Save changed songs: [{"id", "data", "deleted", "updated_at"}, ...]. The newest change wins.
create or replace function public.kp_push(p_code text, p_songs jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare n integer := 0; r jsonb;
begin
  if p_code !~ '^[A-Za-z0-9_-]{24,64}$' then raise exception 'bad sync code'; end if;
  if jsonb_typeof(p_songs) <> 'array' or jsonb_array_length(p_songs) > 200 then raise exception 'bad songs'; end if;
  if (select count(*) from public.kp_songs where code = p_code) > 3000 then raise exception 'library full'; end if;
  for r in select * from jsonb_array_elements(p_songs) loop
    if length(r::text) > 3000000 then raise exception 'song too big'; end if;
    insert into public.kp_songs as s (code, id, data, deleted, updated_at)
    values (p_code, r->>'id', case when (r->>'deleted')::boolean then null else r->'data' end,
            coalesce((r->>'deleted')::boolean, false), (r->>'updated_at')::bigint)
    on conflict (code, id) do update
      set data = excluded.data, deleted = excluded.deleted, updated_at = excluded.updated_at, seq = nextval('public.kp_seq')
      where s.updated_at < excluded.updated_at;
    if found then n := n + 1; end if;
  end loop;
  return n;
end $$;

revoke all on function public.kp_pull(text, bigint) from public;
revoke all on function public.kp_push(text, jsonb) from public;
grant execute on function public.kp_pull(text, bigint) to anon, authenticated;
grant execute on function public.kp_push(text, jsonb) to anon, authenticated;
