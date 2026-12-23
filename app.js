"use strict";
/* Aplikasi Bendahara Sekolah — versi publik (GitHub Pages + Supabase).
   Data tiap sekolah terisolasi lewat Row Level Security di Supabase.
   Foto struk/barang di bucket privat dengan signed URL. */

const cfg = window.APP_CONFIG || {};
const configured =
  cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY &&
  !cfg.SUPABASE_URL.includes("ISI_") && !cfg.SUPABASE_ANON_KEY.includes("ISI_");
const sb = configured ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY) : null;

const MONTHS = ["Januari","Februari","Maret","April","Mei","Juni","Juli","Agustus","September","Oktober","November","Desember"];
const BUCKET = "bendahara-lampiran";
const state = {
  user: null, profile: null, memberships: [], workspace: null, role: null,
  periods: [], periodId: null, budget: [], txns: [], members: [], invites: [], audit: [],
  tab: "beranda", authMode: "masuk", busy: false, photoUrls: {},
};

const $app = document.getElementById("app");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const rp = (n) => "Rp" + Math.round(Number(n) || 0).toLocaleString("id-ID");
const periodLabel = (p) => p ? `${MONTHS[p.month - 1]} ${p.year}` : "-";
const canEdit = () => state.role === "bendahara";
const curPeriod = () => state.periods.find((p) => p.id === state.periodId) || null;
const periodBudget = () => state.budget.filter((b) => b.period_id === state.periodId);
const periodTxns = () => state.txns.filter((t) => t.period_id === state.periodId);

function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg; t.hidden = false;
  setTimeout(() => { t.hidden = true; }, 3600);
}
function fail(e) {
  console.error(e);
  toast("Gagal: " + (e && e.message ? e.message : "terjadi kesalahan"));
}

/* ---------------- Layar penyiapan (config belum diisi) ---------------- */
function renderSetup() {
  $app.innerHTML = `
    <div class="hero">
      <h1>🌸 Aplikasi Bendahara Sekolah</h1>
      <p>LPJ dan RAB bulanan tanpa drama spreadsheet: catat pengeluaran, pilih masuk pos mana,
      realisasi dan saldo terhitung otomatis.</p>
    </div>
    <div class="card">
      <h2>Satu langkah penyiapan dulu ya</h2>
      <p>Aplikasi ini belum tersambung ke database Supabase. Pemilik aplikasi perlu:</p>
      <ol class="steps">
        <li>Buat proyek gratis di <a href="https://supabase.com" target="_blank" rel="noopener">supabase.com</a>.</li>
        <li>Buka <strong>SQL Editor</strong>, jalankan seluruh isi file <code>supabase/schema.sql</code> dari repositori ini.</li>
        <li>Buka <strong>Project Settings → API</strong>, salin <em>Project URL</em> dan <em>anon/publishable key</em>.</li>
        <li>Isi dua nilai itu di file <code>config.js</code>, lalu unggah ulang ke GitHub.</li>
      </ol>
      <p class="muted small">Panduan lengkapnya ada di README repositori. Jangan pernah menaruh
      <em>service_role key</em> di config — cukup anon key, data dijaga Row Level Security.</p>
    </div>`;
}

/* ---------------- Autentikasi ---------------- */
function renderAuth() {
  const masuk = state.authMode === "masuk";
  $app.innerHTML = `
    <div class="hero">
      <h1>🌸 Aplikasi Bendahara Sekolah</h1>
      <p>LPJ dan RAB bulanan tanpa drama spreadsheet. Setiap sekolah punya ruang kerjanya sendiri,
      bendahara mencatat, kepala sekolah melihat dan menyetujui.</p>
    </div>
    <div class="card" style="max-width:460px;margin:18px auto">
      <div class="tabs" style="margin-top:0">
        <button class="tab ${masuk ? "active" : ""}" id="tab-masuk">Masuk</button>
        <button class="tab ${!masuk ? "active" : ""}" id="tab-daftar">Daftar</button>
      </div>
      <form id="auth-form">
        ${masuk ? "" : `<label>Nama lengkap</label><input name="name" required autocomplete="name" placeholder="Nama Anda">`}
        <label>Email</label>
        <input name="email" type="email" required autocomplete="email" placeholder="nama@sekolah.sch.id">
        <label>Kata sandi</label>
        <input name="password" type="password" required minlength="8"
               autocomplete="${masuk ? "current-password" : "new-password"}"
               placeholder="Minimal 8 karakter">
        <div style="height:16px"></div>
        <button class="btn" style="width:100%" ${state.busy ? "disabled" : ""}>
          ${masuk ? "Masuk" : "Buat akun"}</button>
      </form>
      <p class="muted small">${masuk
        ? "Belum punya akun? Klik tab Daftar. Diundang bendahara sekolah Anda? Daftar dulu, lalu tukar kode undangannya."
        : "Setelah daftar, Anda bisa membuat ruang kerja sekolah Anda atau menukar kode undangan dari bendahara."}</p>
    </div>`;
  document.getElementById("tab-masuk").onclick = () => { state.authMode = "masuk"; renderAuth(); };
  document.getElementById("tab-daftar").onclick = () => { state.authMode = "daftar"; renderAuth(); };
  document.getElementById("auth-form").onsubmit = async (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.target);
    state.busy = true; renderAuth();
    try {
      if (masuk) {
        const { error } = await sb.auth.signInWithPassword({
          email: f.get("email"), password: f.get("password") });
        if (error) throw error;
      } else {
        const { data, error } = await sb.auth.signUp({
          email: f.get("email"), password: f.get("password"),
          options: { data: { display_name: f.get("name") } } });
        if (error) throw error;
        if (!data.session) {
          toast("Akun dibuat. Cek email Anda untuk konfirmasi, lalu masuk.");
          state.authMode = "masuk";
        } else {
          await sb.from("profiles").upsert({ id: data.user.id, display_name: f.get("name") });
        }
      }
    } catch (e) { fail(e); }
    state.busy = false;
    await boot();
  };
}

/* ---------------- Belum punya ruang kerja ---------------- */
function renderOnboarding() {
  $app.innerHTML = `
    ${topbar()}
    <div class="grid">
      <div class="card">
        <h2>Buat ruang kerja sekolah</h2>
        <p class="muted">Untuk bendahara yang memulai. Langsung dapat periode bulan ini
        dan template pos RAB contoh yang bisa diubah.</p>
        <form id="create-ws">
          <label>Nama sekolah</label>
          <input name="school" required placeholder="Contoh: SMP Contoh Sejahtera">
          <label>Nama Anda</label>
          <input name="name" required value="${esc(state.profile?.display_name || "")}" placeholder="Nama lengkap">
          <div style="height:14px"></div>
          <button class="btn" ${state.busy ? "disabled" : ""}>Buat ruang kerja</button>
        </form>
      </div>
      <div class="card">
        <h2>Punya kode undangan?</h2>
        <p class="muted">Bendahara sekolah Anda bisa memberi kode undangan sekali pakai
        dari menu Akun &amp; Tim.</p>
        <form id="redeem">
          <label>Kode undangan</label>
          <input name="code" required placeholder="Tempel kode di sini" autocomplete="off">
          <label>Nama Anda</label>
          <input name="name" required value="${esc(state.profile?.display_name || "")}" placeholder="Nama lengkap">
          <div style="height:14px"></div>
          <button class="btn-soft" ${state.busy ? "disabled" : ""}>Gabung ruang kerja</button>
        </form>
      </div>
    </div>`;
  bindTopbar();
  document.getElementById("create-ws").onsubmit = async (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.target);
    state.busy = true; renderOnboarding();
    const { error } = await sb.rpc("create_workspace", {
      p_school_name: f.get("school"), p_display_name: f.get("name"), p_template: true });
    state.busy = false;
    if (error) { fail(error); renderOnboarding(); return; }
    toast("Ruang kerja dibuat. Selamat mencatat!");
    await boot();
  };
  document.getElementById("redeem").onsubmit = async (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.target);
    state.busy = true; renderOnboarding();
    const { error } = await sb.rpc("redeem_invite", {
      p_code: f.get("code"), p_display_name: f.get("name") });
    state.busy = false;
    if (error) { fail(error); renderOnboarding(); return; }
    toast("Berhasil bergabung.");
    await boot();
  };
}

function topbar() {
  const wsOptions = state.memberships.map((m) =>
    `<option value="${m.workspace_id}" ${state.workspace && m.workspace_id === state.workspace.id ? "selected" : ""}>
       ${esc(m.workspaces.school_name)}</option>`).join("");
  return `
  <div class="topbar">
    <div>
      <div class="brand">🌸 Aplikasi Bendahara Sekolah</div>
      ${state.workspace ? `<div class="muted small">${esc(state.workspace.school_name)} ·
        Anda masuk sebagai <strong>${state.role === "bendahara" ? "Bendahara" : "Kepala Sekolah"}</strong></div>` : ""}
    </div>
    <div class="row narrow">
      ${state.memberships.length > 1 ? `<select id="ws-switch" class="narrow">${wsOptions}</select>` : ""}
      <button class="btn-ghost narrow" id="signout">Keluar</button>
    </div>
  </div>`;
}
function bindTopbar() {
  const so = document.getElementById("signout");
  if (so) so.onclick = async () => { await sb.auth.signOut(); state.workspace = null; await boot(); };
  const sw = document.getElementById("ws-switch");
  if (sw) sw.onchange = async () => { await loadWorkspace(sw.value); render(); };
}

/* ---------------- Hitungan LPJ ---------------- */
function totals() {
  const p = curPeriod();
  const items = periodBudget();
  const txns = periodTxns();
  const budgetTotal = items.reduce((s, b) => s + Number(b.budget), 0);
  const byItem = {};
  for (const t of txns) if (t.budget_item_id)
    byItem[t.budget_item_id] = (byItem[t.budget_item_id] || 0) + Number(t.amount);
  const sum = (src) => txns.filter((t) => t.funding_source === src)
    .reduce((s, t) => s + Number(t.amount), 0);
  const rabUse = sum("rab"), effUse = sum("efisiensi"), luarUse = sum("luar_rab");
  const totalUse = rabUse + effUse + luarUse;
  const opening = Number(p?.opening_efficiency || 0);
  const saldo = budgetTotal + opening - totalUse;
  const over = items.filter((b) => (byItem[b.id] || 0) > Number(b.budget));
  const noProof = txns.filter((t) => t.proof_status !== "ada" && !t.receipt_path);
  return { budgetTotal, byItem, rabUse, effUse, luarUse, totalUse, opening, saldo, over, noProof };
}

/* ---------------- Foto: kompres + upload + signed URL ---------------- */
async function compressImage(file) {
  const bmp = await createImageBitmap(file);
  const max = 1280;
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
}
async function uploadPhoto(txnId, kind, file) {
  const blob = await compressImage(file);
  const path = `${state.workspace.id}/${txnId}/${kind}-${Date.now()}.jpg`;
  const { error } = await sb.storage.from(BUCKET)
    .upload(path, blob, { contentType: "image/jpeg", upsert: false });
  if (error) throw error;
  return path;
}
async function refreshPhotoUrls() {
  const paths = [];
  for (const t of state.txns) {
    if (t.receipt_path) paths.push(t.receipt_path);
    if (t.item_photo_path) paths.push(t.item_photo_path);
  }
  state.photoUrls = {};
  if (!paths.length) return;
  const { data, error } = await sb.storage.from(BUCKET)
    .createSignedUrls(paths, 60 * 60);
  if (error) { console.error(error); return; }
  for (const row of data || []) if (row.signedUrl) state.photoUrls[row.path] = row.signedUrl;
}
function thumbs(t) {
  const parts = [];
  if (t.receipt_path && state.photoUrls[t.receipt_path])
    parts.push(`<a href="${state.photoUrls[t.receipt_path]}" target="_blank" rel="noopener"
      title="Foto struk/resi"><img class="thumb" src="${state.photoUrls[t.receipt_path]}" alt="Struk"></a>`);
  if (t.item_photo_path && state.photoUrls[t.item_photo_path])
    parts.push(`<a href="${state.photoUrls[t.item_photo_path]}" target="_blank" rel="noopener"
      title="Foto barang"><img class="thumb" src="${state.photoUrls[t.item_photo_path]}" alt="Barang"></a>`);
  if (!t.receipt_path)
    parts.push(t.proof_status === "ada"
      ? '<span class="badge ok">bukti ada</span>'
      : '<span class="badge warn">belum ada struk</span>');
  return `<div class="thumbs">${parts.join("")}</div>`;
}

/* ---------------- Tampilan utama ---------------- */
function render() {
  if (!state.user) return renderAuth();
  if (!state.workspace) return renderOnboarding();
  const p = curPeriod();
  const periodOptions = state.periods.map((x) =>
    `<option value="${x.id}" ${x.id === state.periodId ? "selected" : ""}>${periodLabel(x)}${x.status === "approved" ? " ✓ disetujui" : ""}</option>`).join("");
  $app.innerHTML = `
    ${topbar()}
    <div class="tabs">
      ${[["beranda","Beranda"],["lpj","LPJ & RAB"],["akun","Akun & Tim"]].map(([k, label]) =>
        `<button class="tab ${state.tab === k ? "active" : ""}" data-tab="${k}">${label}</button>`).join("")}
      <span style="flex:1"></span>
      <label style="margin:0" class="muted small">Periode</label>
      <select id="period-switch" style="width:auto">${periodOptions || '<option>Belum ada periode</option>'}</select>
      ${canEdit() ? `<button class="btn-soft" id="new-period">+ Periode</button>` : ""}
    </div>
    ${p && p.status === "approved" ? `<div class="okbox">LPJ ${periodLabel(p)} sudah disetujui kepala sekolah.
      Data periode ini terkunci${state.role === "kepala_sekolah" ? ` — <button class="btn-ghost" id="reopen">buka kembali</button>` : ""}.</div>` : ""}
    <div id="tab-body"></div>
    <dialog id="dlg"></dialog>`;
  bindTopbar();
  document.querySelectorAll("[data-tab]").forEach((b) =>
    b.onclick = () => { state.tab = b.dataset.tab; render(); });
  const ps = document.getElementById("period-switch");
  if (ps) ps.onchange = () => { state.periodId = ps.value; render(); };
  const np = document.getElementById("new-period");
  if (np) np.onclick = periodDialog;
  const ro = document.getElementById("reopen");
  if (ro) ro.onclick = async () => {
    const { error } = await sb.rpc("reopen_period", { p_period_id: p.id });
    if (error) return fail(error);
    toast("LPJ dibuka kembali."); await loadWorkspace(state.workspace.id); render();
  };
  ({ beranda: renderBeranda, lpj: renderLpj, akun: renderAkun }[state.tab])();
}

function renderBeranda() {
  const t = totals(); const p = curPeriod();
  const pct = t.budgetTotal > 0 ? Math.min(100, Math.round(t.rabUse / t.budgetTotal * 100)) : 0;
  document.getElementById("tab-body").innerHTML = `
    <h1>Beranda — ${periodLabel(p)}</h1>
    <div class="grid">
      <div class="stat"><div class="label">Saldo akhir</div><div class="value">${rp(t.saldo)}</div>
        <div class="sub">RAB ${rp(t.budgetTotal)} + efisiensi masuk ${rp(t.opening)} − penggunaan ${rp(t.totalUse)}</div></div>
      <div class="stat"><div class="label">Penggunaan RAB</div><div class="value">${rp(t.rabUse)}</div>
        <div class="sub">${pct}% dari RAB ${rp(t.budgetTotal)}</div></div>
      <div class="stat"><div class="label">Penggunaan efisiensi</div><div class="value">${rp(t.effUse)}</div>
        <div class="sub">dari efisiensi masuk ${rp(t.opening)}</div></div>
      <div class="stat"><div class="label">Di luar RAB</div><div class="value">${rp(t.luarUse)}</div>
        <div class="sub">${periodTxns().length} pengeluaran tercatat</div></div>
    </div>
    ${t.over.length ? `<div class="warnbox"><strong>Perhatian:</strong> ${t.over.length} pos melebihi RAB —
      ${t.over.map((b) => esc(b.name)).join(", ")}.</div>` : ""}
    ${t.noProof.length ? `<div class="warnbox">${t.noProof.length} pengeluaran belum ada bukti/struknya.
      Lengkapi foto struk atau nota/kwitansinya ya.</div>` : ""}
    ${canEdit() && p && p.status === "draft"
      ? `<div class="row" style="margin:16px 0"><button class="btn narrow" id="quick-txn">+ Catat pengeluaran</button></div>` : ""}
    <div class="card">
      <h2 style="margin-top:0">Pengeluaran terakhir</h2>
      ${txnTable(periodTxns().slice(0, 8), false)}
    </div>
    <div class="card">
      <h2 style="margin-top:0">Panduan singkat</h2>
      <ol class="steps">
        <li>Di <strong>LPJ &amp; RAB</strong>, isi nominal RAB tiap pos untuk periode ini.</li>
        <li>Klik <strong>Catat pengeluaran</strong>, pilih masuk pos mana — realisasi dan saldo langsung berubah.
            Sekalian upload <strong>foto struk</strong> dan <strong>foto barangnya</strong> agar jadi lampiran LPJ.</li>
        <li>Undang kepala sekolah dari <strong>Akun &amp; Tim</strong> agar bisa melihat dan menyetujui LPJ.</li>
        <li>Bulan berikutnya, buat periode baru dan isi efisiensi masuk dari saldo bulan sebelumnya.</li>
      </ol>
    </div>`;
  const q = document.getElementById("quick-txn");
  if (q) q.onclick = () => txnDialog();
}

function txnTable(txns, withActions) {
  if (!txns.length) return `<p class="muted">Belum ada pengeluaran pada periode ini.</p>`;
  const itemName = (id) => state.budget.find((b) => b.id === id)?.name || "Di luar RAB";
  const srcLabel = { rab: "RAB", efisiensi: "Efisiensi", luar_rab: "Luar RAB" };
  return `<div style="overflow-x:auto"><table>
    <thead><tr><th>Tanggal</th><th>Pengeluaran</th><th class="hide-sm">Pos</th><th>Sumber</th>
    <th>Bukti</th><th class="num">Nominal</th>${withActions ? "<th></th>" : ""}</tr></thead>
    <tbody>${txns.map((t) => `<tr>
      <td>${esc(t.txn_date)}</td>
      <td>${esc(t.description)}${t.executor ? `<div class="muted small">${esc(t.executor)}</div>` : ""}</td>
      <td class="hide-sm">${esc(itemName(t.budget_item_id))}</td>
      <td><span class="badge soft">${srcLabel[t.funding_source]}</span></td>
      <td>${thumbs(t)}</td>
      <td class="num">${rp(t.amount)}</td>
      ${withActions && canEdit() && curPeriod()?.status === "draft" ? `<td style="white-space:nowrap">
        <button class="btn-ghost" data-edit-txn="${t.id}">Ubah</button>
        <button class="btn-ghost" data-del-txn="${t.id}">Hapus</button></td>` : withActions ? "<td></td>" : ""}
    </tr>`).join("")}</tbody></table></div>`;
}

function renderLpj() {
  const t = totals(); const p = curPeriod(); const items = periodBudget();
  const draft = p && p.status === "draft";
  const withPhotos = periodTxns().filter((x) => x.receipt_path || x.item_photo_path);
  let lampNo = 0;
  const lampiran = withPhotos.map((x) => {
    const figs = [];
    if (x.item_photo_path && state.photoUrls[x.item_photo_path])
      figs.push(`<figure class="lampiran"><img src="${state.photoUrls[x.item_photo_path]}" alt="Foto barang">
        <figcaption><strong>Lampiran ${++lampNo} — Foto barang.</strong>
        ${esc(x.description)} · ${esc(x.txn_date)} · ${rp(x.amount)}</figcaption></figure>`);
    if (x.receipt_path && state.photoUrls[x.receipt_path])
      figs.push(`<figure class="lampiran"><img src="${state.photoUrls[x.receipt_path]}" alt="Foto struk">
        <figcaption><strong>Lampiran ${++lampNo} — Struk/resi.</strong>
        ${esc(x.description)} · ${esc(x.txn_date)} · ${rp(x.amount)}</figcaption></figure>`);
    return figs.join("");
  }).join("");
  document.getElementById("tab-body").innerHTML = `
    <h1>LPJ &amp; RAB — ${periodLabel(p)}</h1>
    ${canEdit() && draft ? `<div class="row" style="margin:10px 0">
      <button class="btn narrow" id="add-txn">+ Catat pengeluaran</button>
      <button class="btn-soft narrow" id="add-item">+ Pos RAB</button>
      <button class="btn-soft narrow" id="edit-period">Ubah efisiensi masuk</button>
      <span style="flex:1"></span>
      <button class="btn-ghost narrow" id="export">Unduh CSV</button>
      <button class="btn-ghost narrow" onclick="window.print()">Cetak</button>
    </div>` : ""}
    ${state.role === "kepala_sekolah" && draft
      ? `<div class="card"><strong>Persetujuan LPJ.</strong> Periksa rekap di bawah, lalu
         <button class="btn" id="approve">Setujui LPJ ${periodLabel(p)}</button></div>` : ""}
    <div class="card">
      <h2 style="margin-top:0">Rekap per pos</h2>
      <div style="overflow-x:auto"><table>
        <thead><tr><th>Kategori</th><th>Pos RAB</th><th class="num">Anggaran</th>
        <th class="num">Realisasi</th><th class="num">Sisa</th>${canEdit() && draft ? "<th></th>" : ""}</tr></thead>
        <tbody>
        ${items.map((b) => {
          const real = t.byItem[b.id] || 0; const sisa = Number(b.budget) - real;
          return `<tr><td class="muted">${esc(b.category)}</td><td>${esc(b.name)}
            ${sisa < 0 ? ' <span class="badge warn">melebihi RAB</span>' : ""}</td>
            <td class="num">${rp(b.budget)}</td><td class="num">${rp(real)}</td>
            <td class="num" ${sisa < 0 ? 'style="color:var(--warn);font-weight:700"' : ""}>${rp(sisa)}</td>
            ${canEdit() && draft ? `<td style="white-space:nowrap">
              <button class="btn-ghost" data-edit-item="${b.id}">Ubah</button>
              <button class="btn-ghost" data-del-item="${b.id}">Hapus</button></td>` : ""}</tr>`;
        }).join("") || '<tr><td colspan="6" class="muted">Belum ada pos RAB.</td></tr>'}
        <tr class="total"><td colspan="2">Total RAB</td><td class="num">${rp(t.budgetTotal)}</td>
          <td class="num">${rp(t.rabUse + t.effUse)}</td><td class="num">${rp(t.budgetTotal - t.rabUse - t.effUse)}</td>
          ${canEdit() && draft ? "<td></td>" : ""}</tr>
        </tbody></table></div>
      <table style="margin-top:10px"><tbody>
        <tr><td>Bagian F — efisiensi bulan sebelumnya masuk</td><td class="num">${rp(t.opening)}</td></tr>
        <tr><td>Penggunaan dana efisiensi</td><td class="num">− ${rp(t.effUse)}</td></tr>
        <tr><td>Pengadaan di luar RAB</td><td class="num">− ${rp(t.luarUse)}</td></tr>
        <tr class="total"><td>Saldo akhir ${periodLabel(p)}</td><td class="num">${rp(t.saldo)}</td></tr>
      </tbody></table>
    </div>
    <div class="card">
      <h2 style="margin-top:0">Rincian pengeluaran</h2>
      ${txnTable(periodTxns(), true)}
    </div>
    ${lampiran ? `<div class="page-break"></div>
    <div class="card">
      <h2 style="margin-top:0">Lampiran Foto Barang dan Struk</h2>
      <p class="muted">LPJ ${periodLabel(p)} — ${esc(state.workspace.school_name)}</p>
      <div class="lampiran-grid">${lampiran}</div>
    </div>` : ""}`;
  const on = (id, fn) => { const el = document.getElementById(id); if (el) el.onclick = fn; };
  on("add-txn", () => txnDialog());
  on("add-item", () => itemDialog());
  on("edit-period", () => periodDialog(p));
  on("export", exportCsv);
  on("approve", async () => {
    if (!confirm(`Setujui LPJ ${periodLabel(p)}? Data periode ini akan terkunci.`)) return;
    const { error } = await sb.rpc("approve_period", { p_period_id: p.id });
    if (error) return fail(error);
    toast("LPJ disetujui."); await loadWorkspace(state.workspace.id); render();
  });
  document.querySelectorAll("[data-edit-txn]").forEach((b) => b.onclick = () =>
    txnDialog(state.txns.find((x) => x.id === b.dataset.editTxn)));
  document.querySelectorAll("[data-del-txn]").forEach((b) => b.onclick = async () => {
    const txn = state.txns.find((x) => x.id === b.dataset.delTxn);
    if (!confirm(`Hapus pengeluaran "${txn?.description || ""}" beserta foto lampirannya?`)) return;
    const paths = [txn?.receipt_path, txn?.item_photo_path].filter(Boolean);
    if (paths.length) await sb.storage.from(BUCKET).remove(paths);
    const { error } = await sb.from("transactions").delete().eq("id", b.dataset.delTxn);
    if (error) return fail(error);
    toast("Pengeluaran dihapus."); await loadWorkspace(state.workspace.id); render();
  });
  document.querySelectorAll("[data-edit-item]").forEach((b) => b.onclick = () =>
    itemDialog(state.budget.find((x) => x.id === b.dataset.editItem)));
  document.querySelectorAll("[data-del-item]").forEach((b) => b.onclick = async () => {
    if (!confirm("Hapus pos RAB ini? Pengeluaran yang terhubung menjadi di luar RAB.")) return;
    const { error } = await sb.from("budget_items").delete().eq("id", b.dataset.delItem);
    if (error) return fail(error);
    toast("Pos dihapus."); await loadWorkspace(state.workspace.id); render();
  });
}

function exportCsv() {
  const p = curPeriod();
  const itemName = (id) => state.budget.find((b) => b.id === id)?.name || "Di luar RAB";
  const rows = [["Tanggal","Pengeluaran","Pos RAB","Sumber dana","Pelaksana","Bukti","Nominal","Catatan","Ada foto struk","Ada foto barang"]];
  for (const t of periodTxns())
    rows.push([t.txn_date, t.description, itemName(t.budget_item_id), t.funding_source,
               t.executor, t.proof_status, t.amount, t.note,
               t.receipt_path ? "ya" : "tidak", t.item_photo_path ? "ya" : "tidak"]);
  const csv = rows.map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv" }));
  a.download = `LPJ-${MONTHS[p.month - 1]}-${p.year}.csv`;
  a.click(); URL.revokeObjectURL(a.href);
}

/* ---------------- Akun & Tim ---------------- */
function renderAkun() {
  const nameOf = (m) => m.profiles?.display_name || "(tanpa nama)";
  document.getElementById("tab-body").innerHTML = `
    <h1>Akun &amp; Tim</h1>
    <div class="card">
      <h2 style="margin-top:0">Anggota ${esc(state.workspace.school_name)}</h2>
      <table><thead><tr><th>Nama</th><th>Peran</th><th>Bergabung</th>${canEdit() ? "<th></th>" : ""}</tr></thead>
      <tbody>${state.members.map((m) => `<tr>
        <td>${esc(nameOf(m))}${m.user_id === state.user.id ? ' <span class="badge soft">Anda</span>' : ""}</td>
        <td>${m.role === "bendahara" ? "Bendahara" : "Kepala Sekolah"}</td>
        <td>${esc(String(m.created_at).slice(0, 10))}</td>
        ${canEdit() ? `<td>${m.user_id !== state.user.id
          ? `<button class="btn-ghost" data-remove-member="${m.user_id}">Keluarkan</button>` : ""}</td>` : ""}
      </tr>`).join("")}</tbody></table>
    </div>
    ${canEdit() ? `<div class="card">
      <h2 style="margin-top:0">Undang anggota</h2>
      <p class="muted">Buat kode undangan sekali pakai (berlaku 7 hari), lalu kirimkan ke orangnya.
      Mereka daftar akun dulu, lalu menukar kode ini. Kode hanya ditampilkan sekali di sini —
      yang tersimpan di database hanya sidik jarinya (hash).</p>
      <form id="invite-form"><div class="row">
        <select name="role" class="narrow">
          <option value="kepala_sekolah">Kepala Sekolah (lihat + setujui)</option>
          <option value="bendahara">Bendahara (bisa mengubah)</option>
        </select>
        <button class="btn narrow">Buat kode undangan</button>
      </div></form>
      <div id="invite-result"></div>
      ${state.invites.filter((i) => !i.used_at).length ? `
        <h3>Undangan aktif</h3>
        <table><thead><tr><th>Peran</th><th>Dibuat</th><th>Kedaluwarsa</th><th></th></tr></thead><tbody>
        ${state.invites.filter((i) => !i.used_at).map((i) => `<tr>
          <td>${i.role === "bendahara" ? "Bendahara" : "Kepala Sekolah"}</td>
          <td>${esc(String(i.created_at).slice(0, 10))}</td>
          <td>${esc(String(i.expires_at).slice(0, 10))}</td>
          <td><button class="btn-ghost" data-del-invite="${i.id}">Batalkan</button></td></tr>`).join("")}
        </tbody></table>` : ""}
    </div>` : ""}
    <div class="card">
      <h2 style="margin-top:0">Jejak perubahan</h2>
      <p class="muted">Catatan otomatis setiap data ditambah, diubah, atau dihapus di ruang kerja ini.</p>
      ${state.audit.length ? `<table><thead><tr><th>Waktu</th><th>Aksi</th><th>Data</th><th class="hide-sm">Keterangan</th></tr></thead>
      <tbody>${state.audit.slice(0, 30).map((a) => `<tr>
        <td>${esc(new Date(a.created_at).toLocaleString("id-ID"))}</td>
        <td>${esc({ insert: "Ditambah", update: "Diubah", delete: "Dihapus", create: "Dibuat", approve: "Disetujui", reopen: "Dibuka kembali" }[a.action] || a.action)}</td>
        <td>${esc({ periods: "Periode LPJ", budget_items: "Pos RAB", transactions: "Pengeluaran", workspaces: "Ruang kerja", workspace_members: "Anggota tim", invites: "Undangan", profiles: "Profil" }[a.entity] || a.entity)}</td>
        <td class="hide-sm muted">${esc(a.detail?.label || "")}</td></tr>`).join("")}</tbody></table>`
      : '<p class="muted">Belum ada perubahan tercatat.</p>'}
    </div>
    <div class="card">
      <h2 style="margin-top:0">Ruang kerja lain</h2>
      <p class="muted">Punya sekolah lain, atau diundang ke ruang kerja lain?</p>
      <div class="row">
        <button class="btn-soft narrow" id="goto-onboard">Buat / gabung ruang kerja</button>
      </div>
    </div>`;
  const go = document.getElementById("goto-onboard");
  if (go) go.onclick = () => { state.workspace = null; render(); };
  document.querySelectorAll("[data-remove-member]").forEach((b) => b.onclick = async () => {
    if (!confirm("Keluarkan anggota ini dari ruang kerja?")) return;
    const { error } = await sb.from("workspace_members").delete()
      .eq("workspace_id", state.workspace.id).eq("user_id", b.dataset.removeMember);
    if (error) return fail(error);
    toast("Anggota dikeluarkan."); await loadWorkspace(state.workspace.id); render();
  });
  document.querySelectorAll("[data-del-invite]").forEach((b) => b.onclick = async () => {
    const { error } = await sb.from("invites").delete().eq("id", b.dataset.delInvite);
    if (error) return fail(error);
    toast("Undangan dibatalkan."); await loadWorkspace(state.workspace.id); render();
  });
  const form = document.getElementById("invite-form");
  if (form) form.onsubmit = async (ev) => {
    ev.preventDefault();
    const role = new FormData(ev.target).get("role");
    const code = [...crypto.getRandomValues(new Uint8Array(18))]
      .map((b) => "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789"[b % 55]).join("");
    const hashBuf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code));
    const codeHash = [...new Uint8Array(hashBuf)].map((b) => b.toString(16).padStart(2, "0")).join("");
    const { error } = await sb.from("invites").insert({
      workspace_id: state.workspace.id, role, code_hash: codeHash, created_by: state.user.id });
    if (error) return fail(error);
    await loadWorkspace(state.workspace.id);
    render();
    const box = document.getElementById("invite-result");
    if (box) box.innerHTML = `<div class="okbox">Kode undangan ${role === "bendahara" ? "Bendahara" : "Kepala Sekolah"}:
      <br><code style="font-size:1.05rem">${esc(code)}</code>
      <br><span class="small">Salin dan kirimkan sekarang — kode ini tidak akan ditampilkan lagi.</span></div>`;
  };
}

/* ---------------- Dialog ---------------- */
function openDialog(html) {
  const d = document.getElementById("dlg");
  d.innerHTML = html;
  d.showModal();
  const cancel = d.querySelector("[data-cancel]");
  if (cancel) cancel.onclick = () => d.close();
  return d;
}


/* Pilihan foto: kamera belakang HP langsung atau galeri.
   Input kamera memakai capture="environment"; di desktop biasanya
   membuka pemilih file biasa. */
function photoPickerHtml(field) {
  return `<div class="photo-actions">
      <label class="photo-btn photo-btn-camera">📷 Ambil foto
        <input class="photo-input" name="${field}_camera" type="file"
          accept="image/*" capture="environment"></label>
      <label class="photo-btn">Pilih dari galeri
        <input class="photo-input" name="${field}" type="file" accept="image/*"></label>
    </div>
    <p class="muted small photo-chosen" id="chosen-${field}"></p>`;
}
function bindPhotoPicker(root, field) {
  const inputs = [root.querySelector(`[name="${field}_camera"]`),
                  root.querySelector(`[name="${field}"]`)];
  const preview = root.querySelector(`#preview-${field}`);
  const chosen = root.querySelector(`#chosen-${field}`);
  for (const input of inputs) {
    if (!input) continue;
    input.onchange = () => {
      const file = input.files && input.files[0];
      for (const other of inputs) if (other && other !== input) other.value = "";
      if (chosen) chosen.textContent = file ? `Foto terpilih: ${file.name || "hasil kamera"}` : "";
      if (!preview) return;
      if (!file) { preview.hidden = true; return; }
      preview.src = URL.createObjectURL(file);
      preview.hidden = false;
    };
  }
}
function pickedPhoto(formData, field) {
  return [formData.get(`${field}_camera`), formData.get(field)]
    .find((file) => file && file.size > 0) || null;
}

function txnDialog(txn) {
  const p = curPeriod(); const items = periodBudget(); const t = totals();
  if (!canEdit() || !p || p.status !== "draft") return;
  const d = openDialog(`
    <h2 style="margin-top:0">${txn ? "Ubah" : "Catat"} pengeluaran</h2>
    <form id="txn-form">
      <label>Pengeluaran</label>
      <input name="description" required value="${esc(txn?.description || "")}" placeholder="Contoh: Bayar listrik bulan ini">
      <div class="row">
        <div><label>Tanggal</label>
          <input name="txn_date" type="date" required value="${esc(txn?.txn_date || new Date().toISOString().slice(0,10))}"></div>
        <div><label>Nominal (Rp)</label>
          <input name="amount" type="number" min="1" step="1" required value="${txn?.amount || ""}" placeholder="750000"></div>
      </div>
      <label>Masuk pos RAB mana?</label>
      <select name="budget_item_id" id="txn-pos">
        ${items.map((b) => {
          const sisa = Number(b.budget) - (t.byItem[b.id] || 0);
          return `<option value="${b.id}" ${txn?.budget_item_id === b.id ? "selected" : ""}>
            ${esc(b.name)} — sisa ${rp(sisa)}</option>`;
        }).join("")}
        <option value="" ${txn && !txn.budget_item_id ? "selected" : ""}>Di luar RAB (tanpa pos)</option>
      </select>
      <div class="row">
        <div><label>Sumber dana</label>
          <select name="funding_source">
            <option value="rab" ${txn?.funding_source === "rab" ? "selected" : ""}>RAB</option>
            <option value="efisiensi" ${txn?.funding_source === "efisiensi" ? "selected" : ""}>Dana efisiensi</option>
            <option value="luar_rab" ${txn?.funding_source === "luar_rab" ? "selected" : ""}>Di luar RAB</option>
          </select></div>
        <div><label>Bukti</label>
          <select name="proof_status">
            <option value="ada" ${txn?.proof_status === "ada" ? "selected" : ""}>Sudah ada</option>
            <option value="belum" ${!txn || txn.proof_status === "belum" ? "selected" : ""}>Belum ada</option>
          </select></div>
      </div>
      <label>Pelaksana / penerima</label>
      <input name="executor" value="${esc(txn?.executor || "")}" placeholder="Nama pelaksana (boleh kosong)">
      <label>Catatan</label>
      <input name="note" value="${esc(txn?.note || "")}" placeholder="Boleh kosong">
      <label>Foto struk/resi (boleh kosong)</label>
      ${txn?.receipt_path && state.photoUrls[txn.receipt_path]
        ? `<img class="photo-preview" src="${state.photoUrls[txn.receipt_path]}" alt="Struk saat ini">
           <label class="small"><input type="checkbox" name="del_receipt" style="width:auto"> Hapus foto struk ini</label>` : ""}
      ${photoPickerHtml("receipt")}
      <img class="photo-preview" id="preview-receipt" alt="Pratinjau foto struk" hidden>
      <label>Foto barang (boleh kosong)</label>
      ${txn?.item_photo_path && state.photoUrls[txn.item_photo_path]
        ? `<img class="photo-preview" src="${state.photoUrls[txn.item_photo_path]}" alt="Foto barang saat ini">
           <label class="small"><input type="checkbox" name="del_item" style="width:auto"> Hapus foto barang ini</label>` : ""}
      ${photoPickerHtml("item")}
      <img class="photo-preview" id="preview-item" alt="Pratinjau foto barang" hidden>
      <p class="muted small">Foto otomatis diperkecil sebelum diupload agar hemat kuota,
      dan hanya bisa dilihat anggota ruang kerja sekolah ini. Mengunggah foto struk
      otomatis menandai bukti sudah ada.</p>
      <div id="txn-warn"></div>
      <div class="row" style="margin-top:18px">
        <button type="button" class="btn-soft narrow" data-cancel>Batal</button>
        <button class="btn narrow" id="txn-save">${txn ? "Simpan perubahan" : "Catat ke LPJ"}</button>
      </div>
    </form>`);
  const warn = () => {
    const amount = Number(d.querySelector("[name=amount]").value) || 0;
    const posId = d.querySelector("#txn-pos").value;
    const box = d.querySelector("#txn-warn");
    if (!posId || !amount) { box.innerHTML = ""; return; }
    const b = items.find((x) => x.id === posId);
    const already = (t.byItem[posId] || 0) - (txn?.budget_item_id === posId ? Number(txn.amount) : 0);
    const sisaAfter = Number(b.budget) - already - amount;
    box.innerHTML = sisaAfter < 0
      ? `<div class="warnbox">Pos <strong>${esc(b.name)}</strong> akan melebihi RAB sebesar ${rp(-sisaAfter)}.</div>`
      : `<div class="okbox">Sisa pos <strong>${esc(b.name)}</strong> setelah ini: ${rp(sisaAfter)}.</div>`;
  };
  d.querySelector("[name=amount]").oninput = warn;
  d.querySelector("#txn-pos").onchange = warn;
  warn();
  bindPhotoPicker(d, "receipt");
  bindPhotoPicker(d, "item");
  d.querySelector("#txn-form").onsubmit = async (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.target);
    const saveBtn = d.querySelector("#txn-save");
    saveBtn.disabled = true; saveBtn.textContent = "Menyimpan…";
    const payload = {
      workspace_id: state.workspace.id, period_id: p.id,
      budget_item_id: f.get("budget_item_id") || null,
      txn_date: f.get("txn_date"), description: f.get("description"),
      amount: Number(f.get("amount")), funding_source: f.get("funding_source"),
      proof_status: f.get("proof_status"), executor: f.get("executor"), note: f.get("note"),
    };
    let row;
    try {
      const q = txn
        ? sb.from("transactions").update(payload).eq("id", txn.id).select().single()
        : sb.from("transactions").insert({ ...payload, created_by: state.user.id }).select().single();
      const { data, error } = await q;
      if (error) throw error;
      row = data;
    } catch (e) {
      fail(e);
      saveBtn.disabled = false;
      saveBtn.textContent = txn ? "Simpan perubahan" : "Catat ke LPJ";
      return;
    }
    try {
      const patch = {};
      const removePaths = [];
      for (const [field, kind, delName] of [
          ["receipt", "struk", "del_receipt"], ["item", "barang", "del_item"]]) {
        const col = field === "receipt" ? "receipt_path" : "item_photo_path";
        const file = pickedPhoto(f, field);
        if (file && file.size > 0) {
          patch[col] = await uploadPhoto(row.id, kind, file);
          if (row[col]) removePaths.push(row[col]);
          if (col === "receipt_path") patch.proof_status = "ada";
        } else if (f.get(delName) && row[col]) {
          patch[col] = null;
          removePaths.push(row[col]);
        }
      }
      if (Object.keys(patch).length) {
        const { error } = await sb.from("transactions").update(patch).eq("id", row.id);
        if (error) throw error;
      }
      if (removePaths.length) await sb.storage.from(BUCKET).remove(removePaths);
      d.close(); toast("Pengeluaran tercatat ke LPJ.");
    } catch (e) {
      console.error(e);
      d.close();
      toast("Pengeluaran tercatat, tapi foto gagal diunggah. Pastikan supabase/tambah-foto-struk.sql sudah dijalankan, lalu ubah pengeluaran ini untuk mengunggah fotonya.");
    }
    await loadWorkspace(state.workspace.id); render();
  };
}

function itemDialog(item) {
  const d = openDialog(`
    <h2 style="margin-top:0">${item ? "Ubah" : "Tambah"} pos RAB</h2>
    <form id="item-form">
      <label>Kategori</label>
      <input name="category" required value="${esc(item?.category || "Operasional")}">
      <label>Nama pos</label>
      <input name="name" required value="${esc(item?.name || "")}" placeholder="Contoh: Listrik dan air">
      <label>Anggaran RAB (Rp)</label>
      <input name="budget" type="number" min="0" step="1" required value="${item?.budget ?? 0}">
      <div class="row" style="margin-top:18px">
        <button type="button" class="btn-soft narrow" data-cancel>Batal</button>
        <button class="btn narrow">Simpan</button>
      </div>
    </form>`);
  d.querySelector("#item-form").onsubmit = async (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.target);
    const payload = {
      workspace_id: state.workspace.id, period_id: state.periodId,
      category: f.get("category"), name: f.get("name"), budget: Number(f.get("budget")),
    };
    const q = item
      ? sb.from("budget_items").update(payload).eq("id", item.id)
      : sb.from("budget_items").insert({ ...payload, sort_order: periodBudget().length + 1 });
    const { error } = await q;
    if (error) return fail(error);
    d.close(); toast("Pos RAB disimpan.");
    await loadWorkspace(state.workspace.id); render();
  };
}

function periodDialog(existing) {
  const now = new Date();
  const prev = state.periods[0];
  const d = openDialog(`
    <h2 style="margin-top:0">${existing ? "Ubah periode" : "Periode baru"}</h2>
    <form id="period-form">
      ${existing ? "" : `<div class="row">
        <div><label>Bulan</label><select name="month">
          ${MONTHS.map((m, i) => `<option value="${i + 1}" ${i === now.getMonth() ? "selected" : ""}>${m}</option>`).join("")}
        </select></div>
        <div><label>Tahun</label><input name="year" type="number" required value="${now.getFullYear()}"></div>
      </div>
      <label><input type="checkbox" name="copy" checked style="width:auto">
        Salin pos RAB dari periode terakhir (${prev ? periodLabel(prev) : "-"})</label>`}
      <label>Efisiensi masuk dari bulan sebelumnya (Rp)</label>
      <input name="opening_efficiency" type="number" min="0" step="1"
             value="${existing?.opening_efficiency ?? 0}">
      <div class="row" style="margin-top:18px">
        <button type="button" class="btn-soft narrow" data-cancel>Batal</button>
        <button class="btn narrow">Simpan</button>
      </div>
    </form>`);
  d.querySelector("#period-form").onsubmit = async (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.target);
    try {
      if (existing) {
        const { error } = await sb.from("periods")
          .update({ opening_efficiency: Number(f.get("opening_efficiency")) })
          .eq("id", existing.id);
        if (error) throw error;
      } else {
        const { data, error } = await sb.from("periods").insert({
          workspace_id: state.workspace.id,
          month: Number(f.get("month")), year: Number(f.get("year")),
          opening_efficiency: Number(f.get("opening_efficiency")),
          created_by: state.user.id,
        }).select().single();
        if (error) throw error;
        if (f.get("copy") && prev) {
          const src = state.budget.filter((b) => b.period_id === prev.id);
          if (src.length) {
            const { error: e2 } = await sb.from("budget_items").insert(src.map((b) => ({
              workspace_id: state.workspace.id, period_id: data.id,
              category: b.category, name: b.name, budget: b.budget, sort_order: b.sort_order })));
            if (e2) throw e2;
          }
        }
        state.periodId = data.id;
      }
      d.close(); toast("Periode disimpan.");
      await loadWorkspace(state.workspace.id, true); render();
    } catch (e) { fail(e); }
  };
}

/* ---------------- Muat data ---------------- */
async function loadWorkspace(wsId, keepPeriod) {
  const ws = state.memberships.find((m) => m.workspace_id === wsId);
  state.workspace = ws.workspaces; state.role = ws.role;
  const [periods, budget, txns, members, invites, audit] = await Promise.all([
    sb.from("periods").select("*").eq("workspace_id", wsId).order("year", { ascending: false }).order("month", { ascending: false }),
    sb.from("budget_items").select("*").eq("workspace_id", wsId).order("sort_order"),
    sb.from("transactions").select("*").eq("workspace_id", wsId).order("txn_date", { ascending: false }).order("created_at", { ascending: false }),
    sb.from("workspace_members").select("*, profiles(display_name)").eq("workspace_id", wsId).order("created_at"),
    sb.from("invites").select("*").eq("workspace_id", wsId).order("created_at", { ascending: false }),
    sb.from("audit_log").select("*").eq("workspace_id", wsId).order("created_at", { ascending: false }).limit(50),
  ]);
  for (const r of [periods, budget, txns, members, invites, audit])
    if (r.error) throw r.error;
  state.periods = periods.data; state.budget = budget.data; state.txns = txns.data;
  state.members = members.data; state.invites = invites.data; state.audit = audit.data;
  await refreshPhotoUrls();
  if (!keepPeriod || !state.periods.some((p) => p.id === state.periodId))
    state.periodId = state.periods[0]?.id || null;
}

async function boot() {
  if (!configured) return renderSetup();
  try {
    const { data: { session } } = await sb.auth.getSession();
    state.user = session?.user || null;
    if (!state.user) return renderAuth();
    const [{ data: profile }, { data: memberships, error }] = await Promise.all([
      sb.from("profiles").select("*").eq("id", state.user.id).maybeSingle(),
      sb.from("workspace_members").select("*, workspaces(*)").eq("user_id", state.user.id).order("created_at"),
    ]);
    if (error) throw error;
    state.profile = profile; state.memberships = memberships || [];
    if (!state.memberships.length) { state.workspace = null; return renderOnboarding(); }
    const keep = state.workspace && state.memberships.some((m) => m.workspace_id === state.workspace.id)
      ? state.workspace.id : state.memberships[0].workspace_id;
    await loadWorkspace(keep);
    render();
  } catch (e) {
    fail(e);
    $app.innerHTML = `<div class="card"><h2>Ada kendala memuat data</h2>
      <p class="muted">${esc(e.message || "")}</p>
      <p class="muted small">Periksa config.js dan pastikan supabase/schema.sql sudah dijalankan.</p>
      <button class="btn" onclick="location.reload()">Coba lagi</button></div>`;
  }
}

if (configured) sb.auth.onAuthStateChange((event) => {
  if (event === "SIGNED_IN" || event === "SIGNED_OUT") boot();
});
boot();
