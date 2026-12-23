-- Perbaikan izin tabel (jalankan sekali di Supabase SQL Editor)
-- Tabel yang dibuat lewat SQL tidak otomatis terbuka untuk pengguna
-- yang sudah login. Perintah ini membuka akses dasarnya; data tetap
-- dijaga Row Level Security, jadi tiap sekolah hanya bisa melihat
-- dan mengubah datanya sendiri.
grant select, insert, update, delete on public.profiles to authenticated;
grant select, insert, update, delete on public.workspaces to authenticated;
grant select, insert, update, delete on public.workspace_members to authenticated;
grant select, insert, update, delete on public.periods to authenticated;
grant select, insert, update, delete on public.budget_items to authenticated;
grant select, insert, update, delete on public.transactions to authenticated;
grant select, insert, update, delete on public.invites to authenticated;
grant select, insert, update, delete on public.audit_log to authenticated;
