# 🌸 Aplikasi Bendahara Sekolah

Aplikasi web gratis untuk bendahara sekolah: **LPJ dan RAB bulanan** tanpa drama spreadsheet.

- Catat pengeluaran, **pilih masuk pos RAB mana**, langsung tercatat ke LPJ.
- **Upload foto struk/resi dan foto barang** di tiap pengeluaran, bisa
  diambil langsung dengan **kamera HP** (tombol 📷 Ambil foto) atau dipilih
  dari galeri; fotonya jadi
  thumbnail di daftar pengeluaran dan lampiran bernomor saat LPJ dicetak.
- Realisasi tiap pos, total penggunaan, dan **saldo akhir terhitung otomatis**.
- Peringatan bila pos melebihi RAB atau bukti/struk pengeluaran belum ada.
- Setiap sekolah punya **ruang kerja sendiri** yang terisolasi; bendahara bisa mengubah,
  kepala sekolah hanya melihat dan menyetujui LPJ.
- Undangan anggota lewat kode sekali pakai, lengkap dengan jejak perubahan.
- Unduh CSV dan cetak rekap LPJ.

Tampilannya pink peach lembut, bahasanya Indonesia, dan bisa dibuka dari HP maupun laptop.

## Cara memasang (sekitar 10 menit)

Aplikasi ini terdiri dari dua bagian gratis:

| Bagian | Layanan | Fungsi |
|---|---|---|
| Halaman aplikasi | GitHub Pages | Menampilkan aplikasi ke publik |
| Akun + database | Supabase | Login, data tiap sekolah, keamanan |

### 1. Buat proyek Supabase

1. Daftar/masuk di [supabase.com](https://supabase.com), klik **New project**, beri nama
   misalnya `aplikasi-bendahara-sekolah`, buat kata sandi database (simpan baik-baik), pilih region terdekat (Singapore).
2. Setelah proyek jadi, buka menu **SQL Editor → New query**.
3. Salin **seluruh** isi file [`supabase/schema.sql`](supabase/schema.sql), tempel, klik **Run**.
   Ini membuat tabel, aturan keamanan (Row Level Security), bucket foto privat
   untuk struk/barang, dan template pos RAB.
4. (Disarankan) Di **Authentication → Providers → Email**, matikan *Confirm email*
   bila ingin pengguna langsung bisa masuk setelah daftar; atau biarkan menyala agar
   email pengguna terverifikasi dulu.

### 2. Isi config.js

1. Di Supabase buka **Project Settings → API**.
2. Salin **Project URL** dan **anon / publishable key**.
3. Buka file [`config.js`](config.js) di repositori ini, ganti dua nilai placeholder-nya:

   ```js
   window.APP_CONFIG = {
     SUPABASE_URL: "https://xxxxxxxx.supabase.co",
     SUPABASE_ANON_KEY: "eyJ...",
   };
   ```

4. Simpan/commit perubahan itu ke GitHub.

> ⚠️ **Jangan pernah** menaruh `service_role key` di config.js atau di mana pun di
> repositori. Kunci itu bisa membuka semua data. Anon key memang dirancang untuk
> dipakai di browser; data dijaga oleh Row Level Security di database.

### 3. Aktifkan GitHub Pages

1. Di repositori GitHub ini buka **Settings → Pages**.
2. Pada *Build and deployment*, pilih **Deploy from a branch**.
3. Pilih branch **main** dan folder **/ (root)**, klik **Save**.
4. Tunggu 1–2 menit. Aplikasi Anda hidup di
   `https://<username-github>.github.io/aplikasi-bendahara-sekolah/`.

### 4. Pakai aplikasinya

1. Buka alamat GitHub Pages di atas, klik **Daftar**, buat akun bendahara.
2. Klik **Buat ruang kerja sekolah**, isi nama sekolah — periode bulan ini dan
   template pos RAB langsung dibuatkan.
3. Di **LPJ & RAB**, isi nominal RAB tiap pos.
4. Klik **Catat pengeluaran**, pilih masuk pos mana, sekalian upload **foto struk**
   dan **foto barangnya** — selesai, saldo langsung berubah dan fotonya jadi lampiran LPJ.
5. Undang kepala sekolah dari **Akun & Tim → Buat kode undangan**, kirim kodenya.
   Kepala sekolah daftar akun lalu menukar kode itu; ia bisa melihat dan menyetujui LPJ,
   tapi tidak bisa mengubah angka.

## Keamanan

- Semua tabel memakai **Row Level Security**: pengguna hanya bisa membaca data ruang
  kerja tempat ia menjadi anggota. Sekolah lain tidak bisa mengintip, walau tahu alamat aplikasinya.
- Hanya peran **bendahara** yang bisa menambah/mengubah/menghapus data keuangan.
- Foto struk/barang disimpan di bucket **privat** dan hanya bisa dilihat anggota
  ruang kerja sekolah itu lewat tautan bertanda tangan (signed URL) yang kedaluwarsa.
- LPJ yang sudah disetujui kepala sekolah **terkunci**, termasuk foto lampirannya;
  hanya kepala sekolah yang bisa membukanya kembali.
- Kode undangan berlaku 7 hari, sekali pakai, dan yang disimpan di database hanya
  hash-nya — kode aslinya hanya tampil sekali saat dibuat.
- Setiap perubahan data tercatat di **jejak perubahan** (menu Akun & Tim).
- Kata sandi pengguna dikelola Supabase Auth (terenkripsi), tidak pernah disimpan aplikasi ini.

## Struktur file

```
index.html          halaman aplikasi
styles.css          tampilan pink peach
app.js              logika aplikasi (tanpa build step)
config.js           URL + anon key Supabase Anda (isi sendiri)
supabase/schema.sql skema database + keamanan (jalankan sekali di Supabase)
supabase/tambah-foto-struk.sql tambahan fitur foto untuk instalasi lama
```

## Sudah memasang versi lama?

Fitur foto struk/barang butuh dua kolom dan bucket foto baru di database.
Buka **SQL Editor → New query** di proyek Supabase Anda, tempel seluruh isi
[`supabase/tambah-foto-struk.sql`](supabase/tambah-foto-struk.sql), klik **Run**
sekali saja. Data yang sudah ada tidak diubah atau dihapus.

## Pengembangan lokal

Tidak perlu build. Jalankan server statis apa pun, misalnya:

```bash
python3 -m http.server 8000
# buka http://localhost:8000
```

Tanpa config terisi, aplikasi menampilkan layar penyiapan.

## Lisensi

MIT — silakan pakai, ubah, dan sebarkan untuk sekolah Anda.
