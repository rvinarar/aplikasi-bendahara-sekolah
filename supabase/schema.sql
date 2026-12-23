-- ============================================================
-- Aplikasi Bendahara Sekolah — skema database Supabase
-- Jalankan SELURUH file ini sekali di Supabase Dashboard >
-- SQL Editor > New query > Run.
--
-- Keamanan: semua tabel memakai Row Level Security (RLS).
-- Setiap ruang kerja sekolah terisolasi: pengguna hanya bisa
-- membaca data ruang kerja tempat ia menjadi anggota, dan
-- hanya peran "bendahara" yang bisa mengubah data keuangan.
-- Peran "kepala_sekolah" hanya bisa melihat dan menyetujui LPJ.
-- Foto struk/barang tiap pengeluaran disimpan di bucket privat
-- "bendahara-lampiran" dengan path diawali id ruang kerja.
-- ============================================================

create extension if not exists pgcrypto;

-- ---------- Tabel ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  school_name text not null,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('bendahara','kepala_sekolah')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create table if not exists public.periods (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  month int not null check (month between 1 and 12),
  year int not null check (year between 2000 and 2100),
  opening_efficiency numeric(16,2) not null default 0 check (opening_efficiency >= 0),
  status text not null default 'draft' check (status in ('draft','approved')),
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (workspace_id, month, year)
);

create table if not exists public.budget_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  period_id uuid not null references public.periods(id) on delete cascade,
  category text not null default 'Umum',
  name text not null,
  budget numeric(16,2) not null default 0 check (budget >= 0),
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  period_id uuid not null references public.periods(id) on delete cascade,
  budget_item_id uuid references public.budget_items(id) on delete set null,
  txn_date date not null default current_date,
  description text not null,
  amount numeric(16,2) not null check (amount > 0),
  funding_source text not null default 'rab' check (funding_source in ('rab','efisiensi','luar_rab')),
  executor text not null default '',
  proof_status text not null default 'belum' check (proof_status in ('ada','belum')),
  receipt_path text,
  item_photo_path text,
  note text not null default '',
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.invites (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  role text not null check (role in ('bendahara','kepala_sekolah')),
  code_hash text not null unique,
  expires_at timestamptz not null default (now() + interval '7 days'),
  used_by uuid references auth.users(id),
  used_at timestamptz,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.audit_log (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  actor_id uuid,
  action text not null,
  entity text not null,
  entity_id text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_members_user on public.workspace_members(user_id);
create index if not exists idx_periods_ws on public.periods(workspace_id, year, month);
create index if not exists idx_budget_period on public.budget_items(period_id);
create index if not exists idx_txn_period on public.transactions(period_id, txn_date);
create index if not exists idx_audit_ws on public.audit_log(workspace_id, created_at desc);

-- ---------- Fungsi pembantu (security definer agar RLS tidak rekursif) ----------
create or replace function public.is_member(ws uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.workspace_members
                 where workspace_id = ws and user_id = auth.uid());
$$;

create or replace function public.member_role(ws uuid)
returns text language sql stable security definer set search_path = public as $$
  select role from public.workspace_members
  where workspace_id = ws and user_id = auth.uid();
$$;

create or replace function public.can_edit(ws uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.member_role(ws) = 'bendahara';
$$;

create or replace function public.shares_workspace(other uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.workspace_members a
    join public.workspace_members b on a.workspace_id = b.workspace_id
    where a.user_id = auth.uid() and b.user_id = other);
$$;

create or replace function public.period_is_draft(pid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.periods where id = pid and status = 'draft');
$$;

-- Ambil id ruang kerja dari path foto "workspace_id/transaksi_id/berkas.jpg"
-- dengan aman (null bila formatnya tidak dikenal).
create or replace function public.bendahara_path_workspace(p text)
returns uuid language plpgsql stable security definer set search_path = public as $$
begin
  return split_part(p, '/', 1)::uuid;
exception when others then
  return null;
end;
$$;

-- Foto boleh ditulis/dihapus hanya oleh bendahara ruang kerja
-- pemiliknya, untuk pengeluaran yang benar-benar ada di ruang
-- kerja itu, dan selama periode LPJ-nya belum disetujui.
create or replace function public.bendahara_photo_writable(p text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare
  ws uuid;
  txn uuid;
begin
  ws := split_part(p, '/', 1)::uuid;
  txn := split_part(p, '/', 2)::uuid;
  return public.can_edit(ws)
     and exists (select 1
                 from public.transactions t
                 join public.periods pe on pe.id = t.period_id
                 where t.id = txn
                   and t.workspace_id = ws
                   and pe.status = 'draft');
exception when others then
  return false;
end;
$$;

-- ---------- Aktifkan RLS ----------
alter table public.profiles enable row level security;
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.periods enable row level security;
alter table public.budget_items enable row level security;
alter table public.transactions enable row level security;
alter table public.invites enable row level security;
alter table public.audit_log enable row level security;

-- ---------- Kebijakan RLS ----------
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.shares_workspace(id));
drop policy if exists profiles_insert on public.profiles;
create policy profiles_insert on public.profiles for insert to authenticated
  with check (id = auth.uid());
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists workspaces_select on public.workspaces;
create policy workspaces_select on public.workspaces for select to authenticated
  using (public.is_member(id));
drop policy if exists workspaces_update on public.workspaces;
create policy workspaces_update on public.workspaces for update to authenticated
  using (public.can_edit(id)) with check (public.can_edit(id));
-- Insert ruang kerja hanya lewat RPC create_workspace (security definer).

drop policy if exists members_select on public.workspace_members;
create policy members_select on public.workspace_members for select to authenticated
  using (public.is_member(workspace_id));
drop policy if exists members_update on public.workspace_members;
create policy members_update on public.workspace_members for update to authenticated
  using (public.can_edit(workspace_id)) with check (public.can_edit(workspace_id));
drop policy if exists members_delete on public.workspace_members;
create policy members_delete on public.workspace_members for delete to authenticated
  using (public.can_edit(workspace_id) and user_id <> auth.uid());
-- Insert anggota hanya lewat RPC create_workspace / redeem_invite.

drop policy if exists periods_select on public.periods;
create policy periods_select on public.periods for select to authenticated
  using (public.is_member(workspace_id));
drop policy if exists periods_insert on public.periods;
create policy periods_insert on public.periods for insert to authenticated
  with check (public.can_edit(workspace_id) and created_by = auth.uid() and status = 'draft');
drop policy if exists periods_update on public.periods;
create policy periods_update on public.periods for update to authenticated
  using (public.can_edit(workspace_id) and status = 'draft')
  with check (public.can_edit(workspace_id) and status = 'draft');
drop policy if exists periods_delete on public.periods;
create policy periods_delete on public.periods for delete to authenticated
  using (public.can_edit(workspace_id) and status = 'draft');

drop policy if exists budget_select on public.budget_items;
create policy budget_select on public.budget_items for select to authenticated
  using (public.is_member(workspace_id));
drop policy if exists budget_write on public.budget_items;
create policy budget_write on public.budget_items for insert to authenticated
  with check (public.can_edit(workspace_id) and public.period_is_draft(period_id));
drop policy if exists budget_update on public.budget_items;
create policy budget_update on public.budget_items for update to authenticated
  using (public.can_edit(workspace_id) and public.period_is_draft(period_id))
  with check (public.can_edit(workspace_id) and public.period_is_draft(period_id));
drop policy if exists budget_delete on public.budget_items;
create policy budget_delete on public.budget_items for delete to authenticated
  using (public.can_edit(workspace_id) and public.period_is_draft(period_id));

drop policy if exists txn_select on public.transactions;
create policy txn_select on public.transactions for select to authenticated
  using (public.is_member(workspace_id));
drop policy if exists txn_insert on public.transactions;
create policy txn_insert on public.transactions for insert to authenticated
  with check (public.can_edit(workspace_id) and created_by = auth.uid()
              and public.period_is_draft(period_id));
drop policy if exists txn_update on public.transactions;
create policy txn_update on public.transactions for update to authenticated
  using (public.can_edit(workspace_id) and public.period_is_draft(period_id))
  with check (public.can_edit(workspace_id) and public.period_is_draft(period_id));
drop policy if exists txn_delete on public.transactions;
create policy txn_delete on public.transactions for delete to authenticated
  using (public.can_edit(workspace_id) and public.period_is_draft(period_id));

drop policy if exists invites_select on public.invites;
create policy invites_select on public.invites for select to authenticated
  using (public.can_edit(workspace_id));
drop policy if exists invites_insert on public.invites;
create policy invites_insert on public.invites for insert to authenticated
  with check (public.can_edit(workspace_id) and created_by = auth.uid()
              and used_by is null and used_at is null);
drop policy if exists invites_delete on public.invites;
create policy invites_delete on public.invites for delete to authenticated
  using (public.can_edit(workspace_id) and used_at is null);
-- Penukaran kode hanya lewat RPC redeem_invite.

drop policy if exists audit_select on public.audit_log;
create policy audit_select on public.audit_log for select to authenticated
  using (public.is_member(workspace_id));
-- Insert audit hanya lewat trigger/RPC (security definer).

-- ---------- Jejak perubahan otomatis ----------
create or replace function public.log_audit()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  ws uuid;
  eid text;
begin
  if tg_op = 'DELETE' then
    ws := old.workspace_id; eid := old.id::text;
  else
    ws := new.workspace_id; eid := new.id::text;
  end if;
  insert into public.audit_log (workspace_id, actor_id, action, entity, entity_id, detail)
  values (ws, auth.uid(), lower(tg_op), tg_table_name, eid,
          jsonb_build_object('label', coalesce(
            (case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end) ->> 'description',
            (case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end) ->> 'name',
            '')));
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

drop trigger if exists audit_periods on public.periods;
create trigger audit_periods after insert or update or delete on public.periods
  for each row execute function public.log_audit();
drop trigger if exists audit_budget on public.budget_items;
create trigger audit_budget after insert or update or delete on public.budget_items
  for each row execute function public.log_audit();
drop trigger if exists audit_txn on public.transactions;
create trigger audit_txn after insert or update or delete on public.transactions
  for each row execute function public.log_audit();

-- ---------- RPC: buat ruang kerja + template ----------
create or replace function public.create_workspace(p_school_name text, p_display_name text, p_template boolean default true)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  ws uuid;
  pid uuid;
  m int := extract(month from current_date)::int;
  y int := extract(year from current_date)::int;
begin
  if auth.uid() is null then raise exception 'Belum masuk'; end if;
  if length(trim(p_school_name)) = 0 then raise exception 'Nama sekolah wajib diisi'; end if;

  insert into public.profiles (id, display_name) values (auth.uid(), coalesce(p_display_name,''))
  on conflict (id) do update set display_name = excluded.display_name
    where public.profiles.display_name = '';

  insert into public.workspaces (school_name, created_by)
  values (trim(p_school_name), auth.uid()) returning id into ws;

  insert into public.workspace_members (workspace_id, user_id, role)
  values (ws, auth.uid(), 'bendahara');

  insert into public.periods (workspace_id, month, year, created_by)
  values (ws, m, y, auth.uid()) returning id into pid;

  if p_template then
    insert into public.budget_items (workspace_id, period_id, category, name, budget, sort_order) values
      (ws, pid, 'Operasional', 'Gaji guru dan karyawan', 0, 1),
      (ws, pid, 'Operasional', 'Konsumsi guru, karyawan, dan siswa', 0, 2),
      (ws, pid, 'Operasional', 'Listrik dan air', 0, 3),
      (ws, pid, 'Operasional', 'Internet dan pulsa', 0, 4),
      (ws, pid, 'Operasional', 'BPJS', 0, 5),
      (ws, pid, 'Operasional', 'Transport', 0, 6),
      (ws, pid, 'Operasional', 'ATK dan keperluan kantor', 0, 7),
      (ws, pid, 'Operasional', 'Kebersihan dan UKS', 0, 8),
      (ws, pid, 'Kegiatan', 'Kegiatan sekolah', 0, 9),
      (ws, pid, 'Kegiatan', 'Pengembangan dan pelatihan', 0, 10),
      (ws, pid, 'Pemeliharaan', 'Pemeliharaan sarana prasarana', 0, 11);
  end if;

  insert into public.audit_log (workspace_id, actor_id, action, entity, entity_id, detail)
  values (ws, auth.uid(), 'create', 'workspaces', ws::text,
          jsonb_build_object('label', trim(p_school_name)));
  return ws;
end;
$$;

-- ---------- RPC: tukar kode undangan ----------
create or replace function public.redeem_invite(p_code text, p_display_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  inv public.invites%rowtype;
  h text := encode(digest(trim(p_code), 'sha256'), 'hex');
begin
  if auth.uid() is null then raise exception 'Belum masuk'; end if;
  select * into inv from public.invites
  where code_hash = h and used_at is null and expires_at > now()
  for update;
  if not found then raise exception 'Kode undangan tidak valid atau sudah kedaluwarsa'; end if;

  insert into public.profiles (id, display_name) values (auth.uid(), coalesce(p_display_name,''))
  on conflict (id) do update set display_name = excluded.display_name
    where public.profiles.display_name = '';

  insert into public.workspace_members (workspace_id, user_id, role)
  values (inv.workspace_id, auth.uid(), inv.role)
  on conflict (workspace_id, user_id) do nothing;

  update public.invites set used_by = auth.uid(), used_at = now() where id = inv.id;

  insert into public.audit_log (workspace_id, actor_id, action, entity, entity_id, detail)
  values (inv.workspace_id, auth.uid(), 'join', 'workspace_members', auth.uid()::text,
          jsonb_build_object('label', inv.role));
  return inv.workspace_id;
end;
$$;

-- ---------- RPC: setujui / buka kembali LPJ ----------
create or replace function public.approve_period(p_period_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare p public.periods%rowtype;
begin
  select * into p from public.periods where id = p_period_id;
  if not found then raise exception 'Periode tidak ditemukan'; end if;
  if public.member_role(p.workspace_id) <> 'kepala_sekolah' then
    raise exception 'Hanya kepala sekolah yang bisa menyetujui LPJ';
  end if;
  update public.periods
     set status = 'approved', approved_by = auth.uid(), approved_at = now()
   where id = p_period_id;
end;
$$;

create or replace function public.reopen_period(p_period_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare p public.periods%rowtype;
begin
  select * into p from public.periods where id = p_period_id;
  if not found then raise exception 'Periode tidak ditemukan'; end if;
  if public.member_role(p.workspace_id) <> 'kepala_sekolah' then
    raise exception 'Hanya kepala sekolah yang bisa membuka kembali LPJ';
  end if;
  update public.periods
     set status = 'draft', approved_by = null, approved_at = null
   where id = p_period_id;
end;
$$;

-- ---------- Bucket foto privat ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('bendahara-lampiran', 'bendahara-lampiran', false, 5242880,
        array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

drop policy if exists bendahara_lampiran_select on storage.objects;
create policy bendahara_lampiran_select on storage.objects for select to authenticated
  using (bucket_id = 'bendahara-lampiran'
         and public.is_member(public.bendahara_path_workspace(name)));
drop policy if exists bendahara_lampiran_insert on storage.objects;
create policy bendahara_lampiran_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'bendahara-lampiran'
              and public.bendahara_photo_writable(name));
drop policy if exists bendahara_lampiran_update on storage.objects;
create policy bendahara_lampiran_update on storage.objects for update to authenticated
  using (bucket_id = 'bendahara-lampiran'
         and public.bendahara_photo_writable(name))
  with check (bucket_id = 'bendahara-lampiran'
              and public.bendahara_photo_writable(name));
drop policy if exists bendahara_lampiran_delete on storage.objects;
create policy bendahara_lampiran_delete on storage.objects for delete to authenticated
  using (bucket_id = 'bendahara-lampiran'
         and public.bendahara_photo_writable(name));

-- ---------- Izin eksekusi ----------
-- Akses dasar tabel untuk pengguna yang sudah login.
-- Row Level Security di atas tetap yang menentukan baris mana
-- yang boleh dilihat/diubah tiap pengguna.
grant select, insert, update, delete on public.profiles to authenticated;
grant select, insert, update, delete on public.workspaces to authenticated;
grant select, insert, update, delete on public.workspace_members to authenticated;
grant select, insert, update, delete on public.periods to authenticated;
grant select, insert, update, delete on public.budget_items to authenticated;
grant select, insert, update, delete on public.transactions to authenticated;
grant select, insert, update, delete on public.invites to authenticated;
grant select, insert, update, delete on public.audit_log to authenticated;

revoke all on function public.bendahara_path_workspace(text) from public, anon;
revoke all on function public.bendahara_photo_writable(text) from public, anon;
grant execute on function public.bendahara_path_workspace(text) to authenticated;
grant execute on function public.bendahara_photo_writable(text) to authenticated;
revoke all on function public.create_workspace(text,text,boolean) from public, anon;
revoke all on function public.redeem_invite(text,text) from public, anon;
revoke all on function public.approve_period(uuid) from public, anon;
revoke all on function public.reopen_period(uuid) from public, anon;
grant execute on function public.create_workspace(text,text,boolean) to authenticated;
grant execute on function public.redeem_invite(text,text) to authenticated;
grant execute on function public.approve_period(uuid) to authenticated;
grant execute on function public.reopen_period(uuid) to authenticated;
