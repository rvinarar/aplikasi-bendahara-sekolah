-- ============================================================
-- Aplikasi Bendahara Sekolah — TAMBAHAN fitur foto struk &
-- foto barang untuk instalasi yang SUDAH berjalan.
--
-- Cara pakai: Supabase Dashboard > SQL Editor > New query >
-- tempel SELURUH file ini > Run. Cukup dijalankan SEKALI.
-- Aman: tidak mengubah/menghapus data atau tabel yang ada,
-- hanya menambah dua kolom, satu bucket foto privat, dan
-- aturan keamanannya. Instalasi baru tidak perlu file ini
-- karena supabase/schema.sql sudah mencakup semuanya.
--
-- Foto disimpan di bucket privat "bendahara-lampiran" dengan
-- path "workspace_id/transaksi_id/struk-....jpg". Hanya
-- anggota ruang kerja yang bisa melihat foto; hanya
-- bendahara yang bisa mengunggah/mengganti/menghapus, dan
-- itu pun hanya selama periode LPJ-nya masih draft (belum
-- disetujui kepala sekolah).
-- ============================================================

-- ---------- Kolom path foto pada pengeluaran ----------
alter table public.transactions
  add column if not exists receipt_path text;
alter table public.transactions
  add column if not exists item_photo_path text;

-- ---------- Fungsi pembantu path foto ----------
-- Ambil id ruang kerja dari path "workspace_id/transaksi_id/berkas.jpg"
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

revoke all on function public.bendahara_path_workspace(text) from public, anon;
revoke all on function public.bendahara_photo_writable(text) from public, anon;
grant execute on function public.bendahara_path_workspace(text) to authenticated;
grant execute on function public.bendahara_photo_writable(text) to authenticated;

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

-- Izin dasar tabel transactions untuk pengguna login sudah ada
-- dari schema.sql; baris ini hanya memastikan (tidak berbahaya
-- dijalankan ulang). RLS tetap menentukan baris yang boleh diakses.
grant select, insert, update, delete on public.transactions to authenticated;
