-- Popai Moho Tools: licence keys.
--
-- The installer (public) may only call popai_redeem_key. Everything else needs the admin password.
-- The tables have row-level security on and no policies, so nobody can read them through the API.
-- Set the admin password once (in the SQL editor, never in a file):
--   select popai_set_admin_password('<the password>');

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.popai_keys (
  key        text primary key,
  label      text not null default '',
  created_at timestamptz not null default now(),
  used_at    timestamptz,
  used_by    text,            -- one-way hash of the PC that used the key
  used_pc    text,            -- that PC's name, for your list
  revoked    boolean not null default false,
  tools      text not null default '*'   -- '*' = every tool, or a comma list of tool ids
);
alter table public.popai_keys enable row level security;

create table if not exists public.popai_private (
  name  text primary key,
  value text not null
);
alter table public.popai_private enable row level security;

-- Every install attempt, so you can see who uses the tools.
create table if not exists public.popai_installs (
  id       bigint generated always as identity primary key,
  at       timestamptz not null default now(),
  key      text not null,
  ok       boolean not null,
  result   text not null,     -- installed / reinstalled / used / revoked / unknown
  machine  text,
  pc       text,
  win_user text,
  version  text
);
alter table public.popai_installs enable row level security;

-- The package key: made once, here, and never leaves the database except to a valid key or the admin.
insert into public.popai_private (name, value)
values ('package_secret', encode(extensions.gen_random_bytes(32), 'base64'))
on conflict (name) do nothing;

-- Slows down guessing: every wrong password or unknown key costs two seconds.
create or replace function public.popai_fail(p_kind text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform pg_sleep(2);
end $$;

create or replace function public.popai_check_admin(p_password text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare h text;
begin
  select value into h from popai_private where name = 'admin_password';
  if h is null or p_password is null or extensions.crypt(p_password, h) <> h then
    perform popai_fail('admin');
    raise exception 'popai: Wrong admin password.';
  end if;
end $$;

create or replace function public.popai_set_admin_password(p_password text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if length(coalesce(p_password, '')) < 10 then raise exception 'popai: Use at least 10 characters.'; end if;
  insert into popai_private (name, value) values ('admin_password', extensions.crypt(p_password, extensions.gen_salt('bf', 10)))
  on conflict (name) do update set value = excluded.value;
end $$;

-- Installer: use up a key on this PC. The same PC may redeem its own key again.
create or replace function public.popai_redeem_key(p_key text, p_machine text, p_pc text, p_user text, p_version text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare k popai_keys; nk text := upper(trim(coalesce(p_key, ''))); outcome text;
begin
  select * into k from popai_keys where key = nk for update;
  if not found then outcome := 'unknown';
  elsif k.revoked then outcome := 'revoked';
  elsif k.used_at is not null and k.used_by is distinct from p_machine then outcome := 'used';
  elsif k.used_at is not null then outcome := 'reinstalled';
  else
    outcome := 'installed';
    update popai_keys set used_at = now(), used_by = left(p_machine, 64), used_pc = left(coalesce(p_pc, ''), 100) where key = k.key;
  end if;
  insert into popai_installs (key, ok, result, machine, pc, win_user, version)
  values (left(nk, 40), outcome in ('installed', 'reinstalled'), outcome, left(p_machine, 64), left(coalesce(p_pc, ''), 100), left(coalesce(p_user, ''), 100), left(coalesce(p_version, ''), 40));
  if outcome = 'unknown' then perform pg_sleep(2); end if;
  if outcome not in ('installed', 'reinstalled') then return jsonb_build_object('ok', false, 'reason', outcome); end if;
  return jsonb_build_object('ok', true, 'tools', k.tools, 'label', k.label,
    'secret', (select value from popai_private where name = 'package_secret'));
end $$;

-- You: the package key, for making an installer.
create or replace function public.popai_admin_secret(p_password text) returns text
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform popai_check_admin(p_password);
  return (select value from popai_private where name = 'package_secret');
end $$;

-- You: make a key, e.g. select popai_admin_new_key('<password>', 'For Tendai');
create or replace function public.popai_admin_new_key(p_password text, p_label text, p_tools text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare
  alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; -- no 0/O or 1/I mix-ups
  raw bytea; k text; i int;
begin
  perform popai_check_admin(p_password);
  loop
    raw := extensions.gen_random_bytes(16);
    k := 'POPAI';
    for i in 0..15 loop
      if i % 4 = 0 then k := k || '-'; end if;
      k := k || substr(alphabet, (get_byte(raw, i) % 32) + 1, 1);
    end loop;
    exit when not exists (select 1 from popai_keys where key = k);
  end loop;
  insert into popai_keys (key, label, tools) values (k, left(coalesce(p_label, ''), 100), coalesce(nullif(trim(p_tools), ''), '*'));
  return k;
end $$;

-- You: rename, cancel / allow again, free a key for a new PC, or delete it.
-- p_label / p_revoked / p_tools: null = leave as it is.
create or replace function public.popai_admin_update_key(p_password text, p_key text, p_label text, p_revoked boolean, p_free boolean, p_tools text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform popai_check_admin(p_password);
  update popai_keys set
    label   = coalesce(left(p_label, 100), label),
    revoked = coalesce(p_revoked, revoked),
    tools   = coalesce(nullif(trim(p_tools), ''), tools),
    used_at = case when p_free then null else used_at end,
    used_by = case when p_free then null else used_by end,
    used_pc = case when p_free then null else used_pc end
  where key = upper(trim(p_key));
end $$;

create or replace function public.popai_admin_delete_key(p_password text, p_key text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform popai_check_admin(p_password);
  delete from popai_keys where key = upper(trim(p_key));
end $$;

create or replace function public.popai_admin_change_password(p_password text, p_new text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform popai_check_admin(p_password);
  perform popai_set_admin_password(p_new);
end $$;

create or replace function public.popai_admin_keys(p_password text)
returns table (key text, label text, created_at timestamptz, used_at timestamptz, used_pc text, revoked boolean, tools text)
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform popai_check_admin(p_password);
  return query select k.key, k.label, k.created_at, k.used_at, k.used_pc, k.revoked, k.tools from popai_keys k order by k.created_at desc;
end $$;

-- You: everyone who tried to install, newest first, with who the key was for.
create or replace function public.popai_admin_installs(p_password text)
returns table (at timestamptz, key text, label text, ok boolean, result text, pc text, win_user text, version text)
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform popai_check_admin(p_password);
  return query select i.at, i.key, coalesce(k.label, ''), i.ok, i.result, i.pc, i.win_user, i.version
    from popai_installs i left join popai_keys k on k.key = i.key order by i.at desc limit 1000;
end $$;

-- The list of tools in the latest installer (id, name), so the admin app can show tick boxes.
create or replace function public.popai_admin_set_catalog(p_password text, p_catalog text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform popai_check_admin(p_password);
  insert into popai_private (name, value) values ('catalog', p_catalog)
  on conflict (name) do update set value = excluded.value;
end $$;

create or replace function public.popai_admin_catalog(p_password text) returns text
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform popai_check_admin(p_password);
  return coalesce((select value from popai_private where name = 'catalog'), '');
end $$;

-- Only these may be called through the API; helpers and the password setter stay private.
revoke all on function public.popai_fail(text), public.popai_check_admin(text), public.popai_set_admin_password(text),
  public.popai_redeem_key(text, text, text, text, text), public.popai_admin_secret(text), public.popai_admin_new_key(text, text, text),
  public.popai_admin_update_key(text, text, text, boolean, boolean, text), public.popai_admin_delete_key(text, text),
  public.popai_admin_change_password(text, text), public.popai_admin_keys(text), public.popai_admin_installs(text),
  public.popai_admin_set_catalog(text, text), public.popai_admin_catalog(text)
  from public, anon, authenticated;
grant execute on function public.popai_redeem_key(text, text, text, text, text), public.popai_admin_secret(text),
  public.popai_admin_new_key(text, text, text), public.popai_admin_update_key(text, text, text, boolean, boolean, text),
  public.popai_admin_delete_key(text, text), public.popai_admin_change_password(text, text),
  public.popai_admin_keys(text), public.popai_admin_installs(text),
  public.popai_admin_set_catalog(text, text), public.popai_admin_catalog(text) to anon, authenticated;
