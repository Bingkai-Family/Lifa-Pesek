/* ==========================================================
   BINGKAI FAMILY - ADMIN DASHBOARD LOGIC
   ----------------------------------------------------------
   Arsitektur (Spark plan / gratis):
     - Firebase Authentication : login admin (di login.html)
     - Realtime Database       : simpan foto sebagai base64 string
                                 + data generasi keluarga
     - Firebase Storage        : TIDAK DIPAKAI (butuh Blaze plan)

   Halaman ini hanya dashboard. Auth guard akan redirect ke
   login.html kalau user belum login.

   Fitur:
     1. Album Foto: upload foto + daftar foto + hapus
     2. Generasi Keluarga: CRUD generasi + anggota + milestone

   Optimasi upload:
     - Kompresi agresif (800px, JPEG q 0.5, max 400 KB)
     - Timeout 30 detik per upload
     - Pakai get() bukan onValue()
   ========================================================== */

import { initializeApp } from
  "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth,
  signOut,
  onAuthStateChanged,
  reauthenticateWithCredential,
  EmailAuthProvider,
  updateEmail,
  updatePassword
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getDatabase,
  ref,
  push,
  set,
  get,
  remove,
  query,
  orderByChild
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

import { firebaseConfig } from "./firebase-config.js";

// ---- Inisialisasi Firebase ----
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);

// ---- Elemen DOM ----
const adminUser      = document.getElementById("adminUser");
const btnLogout      = document.getElementById("btnLogout");

const uploadForm     = document.getElementById("uploadForm");
const dropZone       = document.getElementById("dropZone");
const fileInput      = document.getElementById("fileInput");
const filePreview    = document.getElementById("filePreview");
const photoCaption   = document.getElementById("photoCaption");
const btnUpload      = document.getElementById("btnUpload");
const uploadStatus   = document.getElementById("uploadStatus");
const uploadProgress = document.getElementById("uploadProgress");
const progressFill   = document.getElementById("progressFill");
const progressText   = document.getElementById("progressText");

const photoGrid      = document.getElementById("photoGrid");
const btnRefresh     = document.getElementById("btnRefresh");

// State file yang dipilih
let selectedFiles = [];
const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB sebelum kompresi
const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"];

// Setting kompresi (AGRESIF — supaya upload cepat di RTDB)
const COMPRESS_MAX_DIM = 800;       // maks dimensi piksel (turun dari 1024)
const COMPRESS_QUALITY = 0.5;       // JPEG quality 0-1 (turun dari 0.7)
const COMPRESS_FALLBACK_QUALITY = 0.35; // jika masih kebesaran
const MAX_COMPRESSED_SIZE = 400 * 1024; // 400 KB hard limit (turun dari 750 KB)

// Timeout untuk operasi database (ms)
const DB_TIMEOUT = 30000;

// =========================================================
// 1. AUTH GUARD
// =========================================================

onAuthStateChanged(auth, (user) => {
  if (!user) {
    // Belum login → balik ke halaman login
    window.location.replace("login.html");
    return;
  }

  // Sudah login → tampilkan email + load dashboard
  adminUser.hidden = false;
  adminUser.textContent = "👤 " + user.email;
  loadPhotos();
});

btnLogout.addEventListener("click", async () => {
  try {
    await signOut(auth);
    // onAuthStateChanged akan redirect ke login.html
  } catch (err) {
    console.error(err);
    alert("Gagal keluar: " + err.message);
  }
});

// =========================================================
// 2. PILIH FILE (DRAG & DROP + CLICK)
// =========================================================

dropZone.addEventListener("click", () => fileInput.click());
dropZone.addEventListener("keypress", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    fileInput.click();
  }
});

fileInput.addEventListener("change", (e) => {
  handleFiles(e.target.files);
});

["dragenter", "dragover"].forEach((evt) => {
  dropZone.addEventListener(evt, (e) => {
    e.preventDefault();
    dropZone.classList.add("dragover");
  });
});

["dragleave", "drop"].forEach((evt) => {
  dropZone.addEventListener(evt, (e) => {
    e.preventDefault();
    dropZone.classList.remove("dragover");
  });
});

dropZone.addEventListener("drop", (e) => {
  const files = e.dataTransfer.files;
  if (files && files.length) {
    handleFiles(files);
  }
});

function handleFiles(fileList) {
  selectedFiles = [];

  for (const file of fileList) {
    if (!ALLOWED_TYPES.includes(file.type)) {
      setUploadStatus("Format '" + file.name + "' tidak didukung.", "error");
      continue;
    }
    if (file.size > MAX_FILE_SIZE) {
      setUploadStatus("'" + file.name + "' melebihi 10 MB.", "error");
      continue;
    }
    selectedFiles.push(file);
  }

  renderPreview();
  btnUpload.disabled = selectedFiles.length === 0;
}

function renderPreview() {
  if (selectedFiles.length === 0) {
    filePreview.hidden = true;
    filePreview.innerHTML = "";
    return;
  }

  filePreview.hidden = false;
  filePreview.innerHTML = "";

  selectedFiles.forEach((file) => {
    const item = document.createElement("div");
    item.className = "file-preview-item";

    const img = document.createElement("img");
    img.alt = file.name;
    img.src = URL.createObjectURL(file);

    const name = document.createElement("div");
    name.className = "file-name";
    name.textContent = file.name;

    item.appendChild(img);
    item.appendChild(name);
    filePreview.appendChild(item);
  });
}

// =========================================================
// 3. KOMPRESI FOTO (CANVAS) — AGRESIF
// =========================================================

/**
 * Kompres file gambar jadi JPEG base64 string.
 * - Resize ke maks COMPRESS_MAX_DIM piksel (preserve aspect ratio)
 * - Output: data URL "data:image/jpeg;base64,..."
 *
 * Versi ini lebih agresif dari versi sebelumnya:
 * - Dimensi maks 800px (sebelumnya 1024px)
 * - Quality 0.5 (sebelumnya 0.7)
 * - Hard limit 400 KB (sebelumnya 750 KB)
 */
function compressImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;

        // Resize jika melebihi maks dimensi
        if (width > COMPRESS_MAX_DIM || height > COMPRESS_MAX_DIM) {
          if (width >= height) {
            height = Math.round((height / width) * COMPRESS_MAX_DIM);
            width = COMPRESS_MAX_DIM;
          } else {
            width = Math.round((width / height) * COMPRESS_MAX_DIM);
            height = COMPRESS_MAX_DIM;
          }
        }

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext("2d");
        // Background putih supaya PNG transparan tetap terlihat
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        // Coba quality utama dulu
        let dataUrl = canvas.toDataURL("image/jpeg", COMPRESS_QUALITY);
        let sizeBytes = estimateBase64Bytes(dataUrl);

        // Kalau masih kebesaran, coba quality lebih rendah
        if (sizeBytes > MAX_COMPRESSED_SIZE) {
          dataUrl = canvas.toDataURL("image/jpeg", COMPRESS_FALLBACK_QUALITY);
          sizeBytes = estimateBase64Bytes(dataUrl);
        }

        // Kalau masih kebesaran juga, turunkan dimensi
        if (sizeBytes > MAX_COMPRESSED_SIZE) {
          const ratio = Math.sqrt(
            MAX_COMPRESSED_SIZE / sizeBytes
          );
          const newW = Math.max(100, Math.round(width * ratio));
          const newH = Math.max(100, Math.round(height * ratio));

          canvas.width = newW;
          canvas.height = newH;
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, newW, newH);
          ctx.drawImage(img, 0, 0, newW, newH);

          dataUrl = canvas.toDataURL("image/jpeg", COMPRESS_FALLBACK_QUALITY);
          sizeBytes = estimateBase64Bytes(dataUrl);
        }

        if (sizeBytes > MAX_COMPRESSED_SIZE) {
          reject(new Error(
            "Foto terlalu kompleks setelah kompresi (" +
            Math.round(sizeBytes / 1024) + " KB). Coba foto lain atau " +
            "crop sebelum upload."
          ));
          return;
        }

        resolve({ dataUrl, size: sizeBytes });
      };
      img.onerror = () => reject(new Error("Gagal memuat gambar."));
      img.src = e.target.result;
    };

    reader.onerror = () => reject(new Error("Gagal membaca file."));
    reader.readAsDataURL(file);
  });
}

/**
 * Estimasi ukuran byte dari data URL base64.
 * data URL format: "data:image/jpeg;base64,XXXX..." — kita hitung
 * panjang base64 (setelah koma) × 0.75 untuk dapat byte asli.
 */
function estimateBase64Bytes(dataUrl) {
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx < 0) return 0;
  return Math.round((dataUrl.length - commaIdx - 1) * 0.75);
}

// =========================================================
// 3b. KOMPRESI FOTO PROFIL (SQUARE CROP)
// =========================================================

/**
 * Kompres file gambar jadi JPEG base64 dengan square crop
 * (center-crop ke persegi — bagus untuk foto profil).
 *
 * - Resize ke maks 400x400 px (atau lebih kecil jika foto asli lebih kecil)
 * - JPEG quality 0.75 (fallback 0.5 jika masih kebesaran)
 * - Hard limit 150 KB
 *
 * Lebih agresif dari compressImage album karena foto profil
 * tidak perlu resolusi besar.
 */
function compressProfilePhoto(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        // Center-crop ke persegi
        const minDim = Math.min(img.width, img.height);
        const sx = (img.width - minDim) / 2;
        const sy = (img.height - minDim) / 2;

        // Target: maks 400px, atau lebih kecil jika foto asli lebih kecil
        const targetSize = Math.min(400, minDim);

        const canvas = document.createElement("canvas");
        canvas.width = targetSize;
        canvas.height = targetSize;

        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, targetSize, targetSize);
        ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, targetSize, targetSize);

        // Coba quality utama
        let dataUrl = canvas.toDataURL("image/jpeg", 0.75);
        let sizeBytes = estimateBase64Bytes(dataUrl);

        // Kalau masih kebesaran, turunkan quality
        if (sizeBytes > 100 * 1024) {
          dataUrl = canvas.toDataURL("image/jpeg", 0.5);
          sizeBytes = estimateBase64Bytes(dataUrl);
        }

        if (sizeBytes > 150 * 1024) {
          reject(new Error(
            "Foto terlalu besar setelah kompresi (" +
            Math.round(sizeBytes / 1024) + " KB). Coba foto lain."
          ));
          return;
        }

        resolve(dataUrl);
      };
      img.onerror = () => reject(new Error("Gagal memuat gambar."));
      img.src = e.target.result;
    };

    reader.onerror = () => reject(new Error("Gagal membaca file."));
    reader.readAsDataURL(file);
  });
}

// =========================================================
// 4. UTIL: TIMEOUT WRAPPER
// =========================================================

function withTimeout(promise, ms, msg) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(msg)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// =========================================================
// 5. UPLOAD FOTO
// =========================================================

uploadForm.addEventListener("submit", async (e) => {
  e.preventDefault();

  if (selectedFiles.length === 0) {
    setUploadStatus("Pilih minimal satu foto.", "error");
    return;
  }

  const user = auth.currentUser;
  if (!user) {
    setUploadStatus("Sesi habis. Silakan login ulang.", "error");
    return;
  }

  btnUpload.disabled = true;
  btnUpload.textContent = "Mengunggah...";
  uploadProgress.hidden = false;

  const caption = photoCaption.value.trim();
  let successCount = 0;
  let failCount = 0;
  const errors = [];

  for (let i = 0; i < selectedFiles.length; i++) {
    const file = selectedFiles[i];
    const pctBase = Math.round((i / selectedFiles.length) * 100);
    const pctRange = Math.round(100 / selectedFiles.length);

    updateProgress(pctBase, "Memproses " + file.name);

    try {
      // 1) Kompres foto
      updateProgress(
        pctBase + Math.round(pctRange * 0.4),
        "Mengompres " + file.name
      );
      const { dataUrl, size } = await compressImage(file);

      // 2) Simpan ke Realtime Database (dengan timeout 30s)
      updateProgress(
        pctBase + Math.round(pctRange * 0.7),
        "Menyimpan " + file.name + " ke database"
      );

      const newPhotoRef = push(ref(db, "photos"));
      await withTimeout(
        set(newPhotoRef, {
          data: dataUrl,
          name: file.name,
          caption: caption,
          size: size,
          type: "image/jpeg",
          uploader: user.email,
          createdAt: Date.now()
        }),
        DB_TIMEOUT,
        "Timeout: penyimpanan ke database lebih dari " +
          (DB_TIMEOUT / 1000) + " detik. Periksa koneksi internet."
      );

      successCount++;
      updateProgress(pctBase + pctRange, "Selesai: " + file.name);
    } catch (err) {
      console.error("Upload error:", err);
      failCount++;
      errors.push(file.name + ": " + friendlyDbError(err));
    }
  }

  updateProgress(100, "Selesai");
  btnUpload.disabled = false;
  btnUpload.textContent = "Unggah Foto";

  if (failCount === 0) {
    setUploadStatus(
      successCount + " foto berhasil diunggah!", "success"
    );
  } else {
    setUploadStatus(
      successCount + " berhasil, " + failCount + " gagal. " +
      errors.join("; "),
      "error"
    );
  }

  setTimeout(() => {
    uploadProgress.hidden = true;
    updateProgress(0, "Mengunggah... 0%");
  }, 1500);

  selectedFiles = [];
  fileInput.value = "";
  photoCaption.value = "";
  renderPreview();
  btnUpload.disabled = true;

  // Refresh daftar foto
  loadPhotos();
});

function updateProgress(pct, text) {
  progressFill.style.width = pct + "%";
  progressText.textContent = text + " (" + pct + "%)";
}

function setUploadStatus(msg, type) {
  uploadStatus.textContent = msg;
  uploadStatus.className = "upload-status" + (type ? " " + type : "");
}

/**
 * Translate error Firebase Realtime Database ke pesan ramah pengguna.
 */
function friendlyDbError(err) {
  const msg = err.message || String(err);
  if (/permission denied/i.test(msg)) {
    return "Permission denied. Salin rules dari README-FIREBASE.md " +
      "ke Realtime Database > Rules, lalu Publish.";
  }
  if (/network|fetch|connection/i.test(msg)) {
    return "Gangguan jaringan. Periksa koneksi internet.";
  }
  if (/timeout/i.test(msg)) {
    return "Timeout. Koneksi terlalu lambat. Coba foto lebih kecil.";
  }
  if (/quota/i.test(msg)) {
    return "Kuota Realtime Database habis. Lihat README bagian " +
      "Catatan Kapasitas.";
  }
  return msg;
}

// =========================================================
// 6. DAFTAR FOTO (PAKAI get(), BUKAN onValue)
// =========================================================
//
// Penting: pakai get() supaya dashboard tidak re-download semua
// foto terus-menerus. Refresh manual via tombol "Muat Ulang"
// atau otomatis setelah upload selesai.

btnRefresh.addEventListener("click", loadPhotos);

async function loadPhotos() {
  photoGrid.innerHTML = '<div class="photo-empty">Memuat foto...</div>';

  try {
    const photosRef = query(
      ref(db, "photos"),
      orderByChild("createdAt")
    );

    const snapshot = await withTimeout(
      get(photosRef),
      DB_TIMEOUT,
      "Gagal memuat foto: timeout (koneksi lambat)."
    );

    if (!snapshot.exists()) {
      photoGrid.innerHTML =
        '<div class="photo-empty">Belum ada foto. Upload foto pertamamu!</div>';
      return;
   }

   // Reverse: terbaru di atas
    const items = [];
    snapshot.forEach((child) => {
      items.push({ id: child.key, ...child.val() });
    });
    items.reverse();

    photoGrid.innerHTML = "";
    items.forEach((data) => {
      const card = createPhotoCard(data.id, data);
      photoGrid.appendChild(card);
    });
  } catch (err) {
    console.error(err);
    photoGrid.innerHTML =
      '<div class="photo-empty">Gagal memuat foto: ' +
      friendlyDbError(err) + "</div>";
  }
}

function createPhotoCard(id, data) {
  const card = document.createElement("article");
  card.className = "photo-item";

  const img = document.createElement("img");
  img.className = "photo-item-img";
  img.src = data.data; // base64 data URL
  img.alt = data.caption || data.name || "Foto keluarga";
  img.loading = "lazy";

  const body = document.createElement("div");
  body.className = "photo-item-body";

  const caption = document.createElement("div");
  caption.className = "photo-item-caption";
  caption.textContent = data.caption || "(tanpa caption)";

  const meta = document.createElement("div");
  meta.className = "photo-item-meta";
  meta.textContent = formatDate(data.createdAt) + " • " +
    formatBytes(data.size);

  body.appendChild(caption);
  body.appendChild(meta);

  const actions = document.createElement("div");
  actions.className = "photo-item-actions";

  const btnView = document.createElement("button");
  btnView.className = "btn-view";
  btnView.textContent = "Lihat";
  btnView.addEventListener("click", () => {
    const w = window.open("");
    if (w) {
      w.document.write(
        '<title>' + (data.caption || data.name) + '</title>' +
        '<body style="margin:0;background:#111;display:grid;place-items:center;height:100vh">' +
        '<img src="' + data.data + '" style="max-width:100%;max-height:100vh"></body>'
      );
    }
  });

  const btnDelete = document.createElement("button");
  btnDelete.className = "btn-delete";
  btnDelete.textContent = "Hapus";
  btnDelete.addEventListener("click", () => deletePhoto(id, data));

  actions.appendChild(btnView);
  actions.appendChild(btnDelete);

  card.appendChild(img);
  card.appendChild(body);
  card.appendChild(actions);

  return card;
}

async function deletePhoto(id, data) {
  if (!confirm("Hapus foto ini? Tindakan tidak bisa dibatalkan.")) return;

  try {
    await withTimeout(
      remove(ref(db, "photos/" + id)),
      DB_TIMEOUT,
      "Gagal menghapus: timeout."
    );
    loadPhotos();
  } catch (err) {
    console.error(err);
    alert("Gagal menghapus foto: " + friendlyDbError(err));
  }
}

// =========================================================
// 7. UTIL
// =========================================================

function formatDate(ms) {
  if (!ms) return "—";
  const d = new Date(ms);
  return d.toLocaleDateString("id-ID", {
    day: "numeric", month: "short", year: "numeric"
  });
}

function formatBytes(bytes) {
  if (!bytes) return "—";
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / 1024 / 1024).toFixed(1) + " MB";
}

// Tahun footer
const footerYear = document.getElementById("footerYear");
if (footerYear) {
  footerYear.textContent =
    "© " + new Date().getFullYear() + " BINGKAI FAMILY. All Rights Reserved.";
}

console.log("BINGKAI FAMILY Dashboard siap (RTDB mode, optimized).");

// =========================================================
// 8. TAB SWITCHING (Album ↔ Generasi)
// =========================================================

const tabBtns = document.querySelectorAll(".tab-btn");
const tabContents = document.querySelectorAll(".tab-content");

tabBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    const tab = btn.dataset.tab;
    tabBtns.forEach((b) => b.classList.toggle("active", b === btn));
    tabContents.forEach((c) => {
      const isActive = c.id === "tab-" + tab;
      c.classList.toggle("active", isActive);
      c.hidden = !isActive;
    });

    if (tab === "generasi") {
      loadGenerations();
    } else if (tab === "kalender") {
      loadEvents();
    } else if (tab === "sejarah") {
      loadArticles();
    }
  });
});

// =========================================================
// 9. GENERASI CRUD
// =========================================================

const genList = document.getElementById("genList");
const genListContainer = document.getElementById("genListContainer");
const genFormContainer = document.getElementById("genFormContainer");
const genForm = document.getElementById("genForm");
const genFormTitle = document.getElementById("genFormTitle");
const btnAddGen = document.getElementById("btnAddGen");
const btnAddMember = document.getElementById("btnAddMember");
const btnAddMilestone = document.getElementById("btnAddMilestone");
const btnCancelGen = document.getElementById("btnCancelGen");
const btnCancelGen2 = document.getElementById("btnCancelGen2");
const btnSaveGen = document.getElementById("btnSaveGen");
const genMembersContainer = document.getElementById("genMembersContainer");
const genMilestonesContainer = document.getElementById("genMilestonesContainer");

btnAddGen?.addEventListener("click", () => showGenForm(null));
btnCancelGen?.addEventListener("click", cancelGenForm);
btnCancelGen2?.addEventListener("click", cancelGenForm);
btnAddMember?.addEventListener("click", () => addGenMemberRow(null));
btnAddMilestone?.addEventListener("click", () => addGenMilestoneRow(null));

// Load daftar generasi
async function loadGenerations() {
  if (!genList) return;
  genList.innerHTML = '<div class="gen-empty">Memuat generasi...</div>';

  try {
    const snap = await withTimeout(
      get(query(ref(db, "generations"), orderByChild("order"))),
      DB_TIMEOUT,
      "Gagal memuat generasi: timeout."
    );

    if (!snap.exists()) {
      genList.innerHTML =
        '<div class="gen-empty">Belum ada generasi. Klik "+ Tambah Generasi" untuk membuat.</div>';
      return;
    }

    const gens = [];
    snap.forEach((child) => {
      gens.push({ id: child.key, ...child.val() });
    });

    genList.innerHTML = "";
    gens.forEach((g) => {
      const memberCount = g.members ? Object.keys(g.members).length : 0;
      const card = document.createElement("div");
      card.className = "gen-list-card";
      card.innerHTML = `
        <div class="gen-list-info">
          <strong>${escapeHtml(g.title || "(tanpa judul)")}</strong>
          ${g.subtitle ? `<span>${escapeHtml(g.subtitle)}</span>` : ""}
          <small>${escapeHtml(g.period || "")} • ${memberCount} anggota • ID: <code>${escapeHtml(g.id)}</code></small>
        </div>
        <div class="gen-list-actions">
          <button type="button" class="btn-edit">Edit</button>
          <button type="button" class="btn-delete">Hapus</button>
        </div>
      `;
      card.querySelector(".btn-edit").addEventListener("click", () => showGenForm(g));
      card.querySelector(".btn-delete").addEventListener("click", () => deleteGeneration(g.id, g.title));
      genList.appendChild(card);
    });
  } catch (err) {
    console.error("[Generasi] Load error:", err);
    genList.innerHTML =
      '<div class="gen-empty">Gagal memuat: ' + friendlyDbError(err) + "</div>";
  }
}

// Tampilkan form (empty untuk baru, filled untuk edit)
function showGenForm(gen) {
  genListContainer.hidden = true;
  genFormContainer.hidden = false;

  genFormTitle.textContent = gen
    ? "Edit Generasi"
    : "Tambah Generasi Baru";

  const idField = document.getElementById("genId");
  idField.value = gen ? gen.id : "";
  idField.readOnly = !!gen;

  document.getElementById("genTitle").value = gen ? (gen.title || "") : "";
  document.getElementById("genSubtitle").value = gen ? (gen.subtitle || "") : "";
  document.getElementById("genPeriod").value = gen ? (gen.period || "") : "";
  document.getElementById("genOrder").value = gen ? (gen.order || "") : "";
  document.getElementById("genStory").value = gen ? (gen.story || "") : "";
  document.getElementById("genQuote").value = gen ? (gen.quote || "") : "";
  document.getElementById("genQuoteAuthor").value = gen ? (gen.quoteAuthor || "") : "";

  // Render members
  genMembersContainer.innerHTML = "";
  if (gen && gen.members) {
    Object.entries(gen.members).forEach(([key, m]) => {
      addGenMemberRow({ ...m, _key: key });
    });
  }

  // Render milestones
  genMilestonesContainer.innerHTML = "";
  if (gen && gen.milestones) {
    Object.entries(gen.milestones).forEach(([key, ms]) => {
      addGenMilestoneRow({ ...ms, _key: key });
    });
  }
}

function cancelGenForm() {
  genListContainer.hidden = false;
  genFormContainer.hidden = true;
}

// Tambah row anggota generasi
function addGenMemberRow(member) {
  const row = document.createElement("div");
  row.className = "sub-form-row member-row";
  row.dataset.subId = member && member._key
    ? member._key
    : "m" + Date.now() + Math.random().toString(36).slice(2, 6);

  const birthMonth = member ? (member.birthMonth || "") : "";
  const birthDay = member ? (member.birthDay || "") : "";

  const monthOptions = buildMonthOptions(birthMonth);
  const dayOptions = buildDayOptions(birthDay);

  row.innerHTML = `
    <div class="member-photo-field">
      <div class="member-photo-preview">👤</div>
      <div class="member-photo-actions">
        <button type="button" class="btn-upload-photo">📷 Upload Foto</button>
        <button type="button" class="btn-clear-photo">Hapus Foto</button>
        <input type="file" class="m-photo-file" accept="image/*" hidden>
      </div>
      <div class="member-order-buttons">
        <button type="button" class="btn-move-up" title="Pindah ke atas">↑</button>
        <button type="button" class="btn-move-down" title="Pindah ke bawah">↓</button>
      </div>
    </div>
    <input type="text" class="m-photo" placeholder="Atau ketik emoji (👴) atau URL foto"
      value="${escapeAttr(member ? member.photo : "")}">
    <input type="text" class="m-name" placeholder="Nama panggilan"
      value="${escapeAttr(member ? member.name : "")}">
    <input type="text" class="m-fullname" placeholder="Nama lengkap"
      value="${escapeAttr(member ? member.fullName : "")}">
    <input type="text" class="m-birth-year" placeholder="Tahun lahir (1925)"
      value="${escapeAttr(member ? member.birthYear : "")}">
    <input type="text" class="m-death-year" placeholder="Tahun wafat (kosongkan jika masih hidup)"
      value="${escapeAttr(member ? member.deathYear : "")}">
    <div class="m-birthday-field">
      <label><span>🎂 Bulan Lahir</span>
        <select class="m-birth-month">
          <option value="">— (opsional) —</option>
          ${monthOptions}
        </select>
      </label>
      <label><span>Tanggal</span>
        <select class="m-birth-day">
          <option value="">—</option>
          ${dayOptions}
        </select>
      </label>
    </div>
    <textarea class="m-bio" placeholder="Bio singkat">${escapeHtml(member ? (member.bio || "") : "")}</textarea>
    <button type="button" class="btn-remove-row">Hapus Anggota</button>
  `;

  // Wire up photo upload
  const photoInput = row.querySelector(".m-photo");
  const photoFile = row.querySelector(".m-photo-file");
  const preview = row.querySelector(".member-photo-preview");

  row.querySelector(".btn-upload-photo").addEventListener("click", () => {
    photoFile.click();
  });

  photoFile.addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      alert("File harus berupa gambar.");
      e.target.value = "";
      return;
    }

    try {
      const dataUrl = await compressProfilePhoto(file);
      photoInput.value = dataUrl;
      updateMemberPhotoPreview(preview, dataUrl);
    } catch (err) {
      alert("Gagal upload foto: " + err.message);
    }

    e.target.value = "";
  });

  row.querySelector(".btn-clear-photo").addEventListener("click", () => {
    photoInput.value = "";
    updateMemberPhotoPreview(preview, "");
  });

  photoInput.addEventListener("input", () => {
    updateMemberPhotoPreview(preview, photoInput.value);
  });

  row.querySelector(".btn-remove-row").addEventListener("click", () => row.remove());

  // Tombol move up: pindahkan row ke atas (swap dengan row sebelumnya)
  row.querySelector(".btn-move-up").addEventListener("click", () => {
    const prev = row.previousElementSibling;
    if (prev && prev.classList.contains("sub-form-row")) {
      genMembersContainer.insertBefore(row, prev);
    }
  });

  // Tombol move down: pindahkan row ke bawah (swap dengan row setelahnya)
  row.querySelector(".btn-move-down").addEventListener("click", () => {
    const next = row.nextElementSibling;
    if (next && next.classList.contains("sub-form-row")) {
      genMembersContainer.insertBefore(next, row);
    }
  });

  // Initial preview dari data yang sudah ada
  updateMemberPhotoPreview(preview, member ? (member.photo || "") : "");

  genMembersContainer.appendChild(row);
}

/**
 * Update preview foto anggota di form admin.
 * - Kalau photoValue kosong → tampilkan placeholder 👤
 * - Kalau photoValue URL/data URL → tampilkan sebagai <img>
 * - Kalau photoValue emoji/text → tampilkan sebagai text
 */
function updateMemberPhotoPreview(previewEl, photoValue) {
  if (!photoValue) {
    previewEl.innerHTML = "👤";
    return;
  }

  if (photoValue.startsWith("http://") ||
      photoValue.startsWith("https://") ||
      photoValue.startsWith("data:")) {
    previewEl.innerHTML = '<img src="' + photoValue + '" alt="Preview">';
  } else {
    // Emoji atau text
    previewEl.innerHTML = escapeHtml(photoValue);
  }
}

// Tambah row milestone
function addGenMilestoneRow(milestone) {
  const row = document.createElement("div");
  row.className = "sub-form-row";
  row.dataset.subId = milestone && milestone._key
    ? milestone._key
    : "ms" + Date.now() + Math.random().toString(36).slice(2, 6);

  row.innerHTML = `
    <input type="text" class="ms-year" placeholder="Tahun (contoh: 1945)"
      value="${escapeAttr(milestone ? milestone.year : "")}">
    <input type="text" class="ms-event" placeholder="Event / milestone"
      value="${escapeAttr(milestone ? milestone.event : "")}">
    <button type="button" class="btn-remove-row">Hapus Milestone</button>
  `;

  row.querySelector(".btn-remove-row").addEventListener("click", () => row.remove());

genMilestonesContainer.appendChild(row);
}

// Submit form generasi
genForm?.addEventListener("submit", async (e) => {
  e.preventDefault();

  const id = document.getElementById("genId").value.trim();
  if (!id) {
    alert("ID generasi wajib diisi (misal: gen1, gen2).");
    return;
  }
  if (!/^[a-zA-Z0-9\-]+$/.test(id)) {
    alert("ID hanya boleh huruf, angka, dan tanda hubung. Tanpa spasi.");
    return;
  }
  const title = document.getElementById("genTitle").value.trim();
  if (!title) {
    alert("Judul wajib diisi.");
    return;
  }

  // Kumpulkan data
  const data = {
    title: title,
    subtitle: document.getElementById("genSubtitle").value.trim(),
    period: document.getElementById("genPeriod").value.trim(),
    order: parseInt(document.getElementById("genOrder").value) || 1,
    story: document.getElementById("genStory").value.trim(),
    quote: document.getElementById("genQuote").value.trim(),
    quoteAuthor: document.getElementById("genQuoteAuthor").value.trim(),
    members: {},
    milestones: {}
  };

  // Kumpulkan members — urutan row di form menentukan order anggota
  let memberOrder = 0;
  genMembersContainer.querySelectorAll(".sub-form-row").forEach((row) => {
    const subId = row.dataset.subId;
    const birthMonthVal = row.querySelector(".m-birth-month") ? row.querySelector(".m-birth-month").value : "";
    const birthDayVal = row.querySelector(".m-birth-day") ? row.querySelector(".m-birth-day").value : "";

    const memberData = {
      name: row.querySelector(".m-name").value.trim(),
      fullName: row.querySelector(".m-fullname").value.trim(),
      photo: row.querySelector(".m-photo").value.trim(),
      birthYear: row.querySelector(".m-birth-year").value.trim(),
      deathYear: row.querySelector(".m-death-year").value.trim(),
      bio: row.querySelector(".m-bio").value.trim(),
      order: memberOrder  // nomor urut berdasarkan posisi di form
    };

    // Hanya simpan birthday kalau diisi (untuk auto-populate kalender)
    if (birthMonthVal) {
      memberData.birthMonth = parseInt(birthMonthVal);
    }
    if (birthDayVal) {
      memberData.birthDay = parseInt(birthDayVal);
    }

    data.members[subId] = memberData;
    memberOrder++;
  });

      // Kumpulkan milestones
  genMilestonesContainer.querySelectorAll(".sub-form-row").forEach((row) => {
    const subId = row.dataset.subId;
    data.milestones[subId] = {
      year: row.querySelector(".ms-year").value.trim(),
      event: row.querySelector(".ms-event").value.trim()
    };
  });

  // Save
  btnSaveGen.disabled = true;
  btnSaveGen.textContent = "Menyimpan...";

  try {
    await withTimeout(
      set(ref(db, "generations/" + id), data),
      DB_TIMEOUT,
      "Timeout menyimpan generasi."
    );
    alert("Generasi berhasil disimpan!");
    cancelGenForm();
    loadGenerations();
  } catch (err) {
    console.error("[Generasi] Save error:", err);
    alert("Gagal menyimpan: " + friendlyDbError(err));
  } finally {
    btnSaveGen.disabled = false;
    btnSaveGen.textContent = "Simpan Generasi";
  }
});

// Hapus generasi
async function deleteGeneration(id, title) {
  if (!confirm('Hapus generasi "' + (title || id) + '"? Tindakan tidak bisa dibatalkan.')) return;

  try {
    await withTimeout(
      remove(ref(db, "generations/" + id)),
      DB_TIMEOUT,
      "Gagal menghapus: timeout."
    );
    loadGenerations();
  } catch (err) {
    console.error("[Generasi] Delete error:", err);
    alert("Gagal menghapus: " + friendlyDbError(err));
  }
}

// =========================================================
// 10. UTIL HTML ESCAPE
// =========================================================

function escapeHtml(str) {
  if (str == null) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeAttr(str) {
  return escapeHtml(str);
}

// Helper: build <option> untuk dropdown bulan (1-12)
function buildMonthOptions(selected) {
  const months = [
    "Januari","Februari","Maret","April","Mei","Juni",
    "Juli","Agustus","September","Oktober","November","Desember"
  ];
  let html = "";
  for (let i = 0; i < 12; i++) {
    const val = i + 1;
    const sel = String(selected) === String(val) ? " selected" : "";
    html += `<option value="${val}"${sel}>${months[i]}</option>`;
  }
  return html;
}

// Helper: build <option> untuk dropdown tanggal (1-31)
function buildDayOptions(selected) {
  let html = "";
  for (let i = 1; i <= 31; i++) {
    const sel = String(selected) === String(i) ? " selected" : "";
    html += `<option value="${i}"${sel}>${i}</option>`;
  }
  return html;
}

console.log("BINGKAI FAMILY Dashboard: modul generasi siap.");

// =========================================================
// 11. EVENTS CRUD (Kalender Keluarga)
// =========================================================

const eventList = document.getElementById("eventList");
const eventListContainer = document.querySelector("#tab-kalender .gen-list-container");
const eventFormContainer = document.getElementById("eventFormContainer");
const eventForm = document.getElementById("eventForm");
const eventFormTitle = document.getElementById("eventFormTitle");
const btnAddEvent = document.getElementById("btnAddEvent");
const btnCancelEvent = document.getElementById("btnCancelEvent");
const btnCancelEvent2 = document.getElementById("btnCancelEvent2");
const btnSaveEvent = document.getElementById("btnSaveEvent");

let editingEventId = null;

btnAddEvent?.addEventListener("click", () => showEventForm(null));
btnCancelEvent?.addEventListener("click", cancelEventForm);
btnCancelEvent2?.addEventListener("click", cancelEventForm);

async function loadEvents() {
  if (!eventList) return;
  eventList.innerHTML = '<div class="gen-empty">Memuat acara...</div>';

  try {
    const snap = await get(ref(db, "events"));

    if (!snap.exists()) {
      eventList.innerHTML =
        '<div class="gen-empty">Belum ada acara. Klik "+ Tambah Acara" untuk membuat.</div>';
      return;
    }

    const events = [];
    snap.forEach((child) => {
      events.push({ id: child.key, ...child.val() });
    });

    // Sort by date
    events.sort((a, b) => {
      const da = a.date || "";
      const db = b.date || "";
      return da.localeCompare(db);
    });

    eventList.innerHTML = "";
    events.forEach((e) => {
      const card = document.createElement("div");
      card.className = "gen-list-card";
      const typeLabel = {
        birthday: "🎂 Ulang Tahun",
        anniversary: "💍 Anniversary",
        reunion: "👨‍👩‍👧‍👦 Reuni",
        other: "📅 Acara"
      }[e.type] || "📅 Acara";

      card.innerHTML = `
        <div class="gen-list-info">
          <strong>${escapeHtml(e.title || "(tanpa judul)")}</strong>
          <span>${escapeHtml(e.date || "")} • ${escapeHtml(typeLabel)}</span>
          <small>${e.yearly ? "Ulang tahunan • " : ""}${escapeHtml(e.description || "")}</small>
        </div>
        <div class="gen-list-actions">
          <button type="button" class="btn-edit">Edit</button>
          <button type="button" class="btn-delete">Hapus</button>
        </div>
      `;
      card.querySelector(".btn-edit").addEventListener("click", () => showEventForm(e));
      card.querySelector(".btn-delete").addEventListener("click", () => deleteEvent(e.id, e.title));
      eventList.appendChild(card);
    });
  } catch (err) {
    console.error("[Events] Load error:", err);
    eventList.innerHTML =
      '<div class="gen-empty">Gagal memuat: ' + friendlyDbError(err) + "</div>";
  }
}

function showEventForm(event) {
  if (eventListContainer) eventListContainer.hidden = true;
  eventFormContainer.hidden = false;

  eventFormTitle.textContent = event ? "Edit Acara" : "Tambah Acara Baru";
  editingEventId = event ? event.id : null;

  document.getElementById("eventDate").value = event ? (event.date || "") : "";
  document.getElementById("eventType").value = event ? (event.type || "other") : "other";
  document.getElementById("eventTitle").value = event ? (event.title || "") : "";
  document.getElementById("eventDesc").value = event ? (event.description || "") : "";
  document.getElementById("eventYearly").checked = event ? !!event.yearly : false;
}

function cancelEventForm() {
  if (eventListContainer) eventListContainer.hidden = false;
  eventFormContainer.hidden = true;
  editingEventId = null;
}

eventForm?.addEventListener("submit", async (e) => {
  e.preventDefault();

  const data = {
    date: document.getElementById("eventDate").value,
    type: document.getElementById("eventType").value,
    title: document.getElementById("eventTitle").value.trim(),
    description: document.getElementById("eventDesc").value.trim(),
    yearly: document.getElementById("eventYearly").checked,
    createdAt: Date.now()
  };

  if (!data.date || !data.title) {
    alert("Tanggal dan judul wajib diisi.");
    return;
  }

  btnSaveEvent.disabled = true;
  btnSaveEvent.textContent = "Menyimpan...";

  try {
    if (editingEventId) {
      await set(ref(db, "events/" + editingEventId), data);
    } else {
      const newRef = push(ref(db, "events"));
      await set(newRef, data);
    }
    alert("Acara berhasil disimpan!");
    cancelEventForm();
    loadEvents();
  } catch (err) {
    alert("Gagal menyimpan: " + friendlyDbError(err));
  } finally {
    btnSaveEvent.disabled = false;
    btnSaveEvent.textContent = "Simpan Acara";
  }
});

async function deleteEvent(id, title) {
  if (!confirm('Hapus acara "' + (title || id) + '"?')) return;
  try {
    await remove(ref(db, "events/" + id));
    loadEvents();
  } catch (err) {
    alert("Gagal menghapus: " + friendlyDbError(err));
  }
}

// =========================================================
// 12. HISTORY ARTICLES CRUD (Sejarah Keluarga)
// =========================================================

const articleList = document.getElementById("articleList");
const articleListContainer = document.querySelector("#tab-sejarah .gen-list-container");
const articleFormContainer = document.getElementById("articleFormContainer");
const articleForm = document.getElementById("articleForm");
const articleFormTitle = document.getElementById("articleFormTitle");
const btnAddArticle = document.getElementById("btnAddArticle");
const btnCancelArticle = document.getElementById("btnCancelArticle");
const btnCancelArticle2 = document.getElementById("btnCancelArticle2");
const btnSaveArticle = document.getElementById("btnSaveArticle");

let editingArticleId = null;

btnAddArticle?.addEventListener("click", () => showArticleForm(null));
btnCancelArticle?.addEventListener("click", cancelArticleForm);
btnCancelArticle2?.addEventListener("click", cancelArticleForm);

async function loadArticles() {
  if (!articleList) return;
  articleList.innerHTML = '<div class="gen-empty">Memuat artikel...</div>';

  try {
    const snap = await get(ref(db, "history"));

    if (!snap.exists()) {
      articleList.innerHTML =
        '<div class="gen-empty">Belum ada artikel. Klik "+ Tambah Artikel" untuk membuat.</div>';
      return;
    }

    const articles = [];
    snap.forEach((child) => {
      articles.push({ id: child.key, ...child.val() });
    });

    articles.sort((a, b) => {
      const ta = a.createdAt || 0;
      const tb = b.createdAt || 0;
      return tb - ta;
    });

    articleList.innerHTML = "";
    articles.forEach((a) => {
      const card = document.createElement("div");
      card.className = "gen-list-card";
      const dateStr = a.createdAt
        ? new Date(a.createdAt).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" })
        : "";

      card.innerHTML = `
        <div class="gen-list-info">
          <strong>${escapeHtml(a.title || "(tanpa judul)")}</strong>
          ${a.category ? `<span>${escapeHtml(a.category)}</span>` : ""}
          <small>${escapeHtml(dateStr)} • ${escapeHtml(a.excerpt || "").slice(0, 60)}${(a.excerpt || "").length > 60 ? "..." : ""}</small>
        </div>
        <div class="gen-list-actions">
          <button type="button" class="btn-edit">Edit</button>
          <button type="button" class="btn-delete">Hapus</button>
        </div>
      `;
      card.querySelector(".btn-edit").addEventListener("click", () => showArticleForm(a));
      card.querySelector(".btn-delete").addEventListener("click", () => deleteArticle(a.id, a.title));
      articleList.appendChild(card);
    });
  } catch (err) {
    console.error("[Articles] Load error:", err);
    articleList.innerHTML =
      '<div class="gen-empty">Gagal memuat: ' + friendlyDbError(err) + "</div>";
  }
}

function showArticleForm(article) {
  if (articleListContainer) articleListContainer.hidden = true;
  articleFormContainer.hidden = false;

  articleFormTitle.textContent = article ? "Edit Artikel" : "Tambah Artikel Baru";
  editingArticleId = article ? article.id : null;

  document.getElementById("articleTitle").value = article ? (article.title || "") : "";
  document.getElementById("articleCategory").value = article ? (article.category || "asal-usul") : "asal-usul";
  document.getElementById("articleExcerpt").value = article ? (article.excerpt || "") : "";
  document.getElementById("articleBody").value = article ? (article.body || "") : "";
}

function cancelArticleForm() {
  if (articleListContainer) articleListContainer.hidden = false;
  articleFormContainer.hidden = true;
  editingArticleId = null;
}

articleForm?.addEventListener("submit", async (e) => {
  e.preventDefault();

  const user = auth.currentUser;
  const data = {
    title: document.getElementById("articleTitle").value.trim(),
    category: document.getElementById("articleCategory").value,
    excerpt: document.getElementById("articleExcerpt").value.trim(),
    body: document.getElementById("articleBody").value.trim(),
    author: user ? user.email : "admin",
    createdAt: Date.now()
  };

  if (!data.title || !data.body) {
    alert("Judul dan isi artikel wajib diisi.");
    return;
  }

  btnSaveArticle.disabled = true;
  btnSaveArticle.textContent = "Menyimpan...";

  try {
    if (editingArticleId) {
      await set(ref(db, "history/" + editingArticleId), data);
    } else {
      const newRef = push(ref(db, "history"));
      await set(newRef, data);
    }
    alert("Artikel berhasil disimpan!");
    cancelArticleForm();
    loadArticles();
  } catch (err) {
    alert("Gagal menyimpan: " + friendlyDbError(err));
  } finally {
    btnSaveArticle.disabled = false;
    btnSaveArticle.textContent = "Simpan Artikel";
  }
});

async function deleteArticle(id, title) {
  if (!confirm('Hapus artikel "' + (title || id) + '"?')) return;
  try {
    await remove(ref(db, "history/" + id));
    loadArticles();
  } catch (err) {
     alert("Gagal menghapus: " + friendlyDbError(err));
  }
}

console.log("BINGKAI FAMILY Dashboard: modul events + sejarah siap.");

// =========================================================
// 13. ACCOUNT SETTINGS — Ubah Email & Password Admin
// =========================================================

const currentEmailEl = document.getElementById("currentEmail");
const currentUidEl = document.getElementById("currentUid");
const changeEmailForm = document.getElementById("changeEmailForm");
const changePasswordForm = document.getElementById("changePasswordForm");
const btnChangeEmail = document.getElementById("btnChangeEmail");
const btnChangePassword = document.getElementById("btnChangePassword");
const emailChangeStatus = document.getElementById("emailChangeStatus");
const passwordChangeStatus = document.getElementById("passwordChangeStatus");

// Update info akun saat auth state berubah
onAuthStateChanged(auth, (user) => {
  if (user && currentEmailEl) {
    currentEmailEl.textContent = user.email || "(tidak ada email)";
    if (currentUidEl) currentUidEl.textContent = user.uid;
  }
});

// =========================================================
// UBAH PASSWORD
// =========================================================

changePasswordForm?.addEventListener("submit", async (e) => {
  e.preventDefault();

  const user = auth.currentUser;
  if (!user) {
    setPasswordStatus("Sesi habis. Silakan login ulang.", "error");
    return;
  }

  const currentPassword = document.getElementById("passCurrentPassword").value;
  const newPasswordVal = document.getElementById("newPassword").value;
  const confirmPassword = document.getElementById("confirmNewPassword").value;

  if (!currentPassword || !newPasswordVal || !confirmPassword) {
    setPasswordStatus("Semua field wajib diisi.", "error");
    return;
  }

  if (newPasswordVal.length < 6) {
    setPasswordStatus("Password baru minimal 6 karakter.", "error");
    return;
  }

   if (newPasswordVal !== confirmPassword) {
    setPasswordStatus("Password baru dan konfirmasi tidak cocok.", "error");
    return;
  }

  if (newPasswordVal === currentPassword) {
    setPasswordStatus("Password baru tidak boleh sama dengan password saat ini.", "error");
    return;
  }

  btnChangePassword.disabled = true;
  btnChangePassword.textContent = "Mengubah...";
  setPasswordStatus("Memverifikasi password...", "");

  try {
    // 1) Re-authenticate dengan password saat ini
    const credential = EmailAuthProvider.credential(user.email, currentPassword);
    await reauthenticateWithCredential(user, credential);
    setPasswordStatus("Password terverifikasi. Mengubah password...", "");

    // 2) Update password
    await updatePassword(user, newPasswordVal);

    setPasswordStatus("✅ Password berhasil diubah! Login berikutnya pakai password baru.", "success");

   changePasswordForm.reset();
  } catch (err) {
    console.error("[Akun] Change password error:", err);
    setPasswordStatus("❌ " + friendlyAuthError(err.code || err.message), "error");
  } finally {
    btnChangePassword.disabled = false;
    btnChangePassword.textContent = "Ubah Password";
  }
});

function setEmailStatus(msg, type) {
  if (!emailChangeStatus) return;

emailChangeStatus.textContent = msg;
  emailChangeStatus.className = "upload-status" + (type ? " " + type : "");
}

function setPasswordStatus(msg, type) {
  if (!passwordChangeStatus) return;
  passwordChangeStatus.textContent = msg;
  passwordChangeStatus.className = "upload-status" + (type ? " " + type : "");
}

/**
 * Translate Firebase Auth error code ke pesan Indonesia.
 */
function friendlyAuthError(code) {
  const map = {
    "auth/wrong-password": "Password saat ini salah.",
    "auth/invalid-credential": "Password saat ini salah.",
    "auth/invalid-email": "Format email tidak valid.",
    "auth/email-already-in-use": "Email baru sudah dipakai akun lain.",
    "auth/weak-password": "Password baru terlalu lemah (minimal 6 karakter).",
     "auth/requires-recent-login": "Sesi sudah lama. Login ulang lalu coba lagi.",
    "auth/too-many-requests": "Terlalu banyak percobaan. Coba lagi nanti.",
    "auth/network-request-failed": "Gangguan jaringan. Periksa koneksi internet.",
    "auth/user-not-found": "Akun tidak ditemukan.",
    "auth/user-disabled": "Akun dinonaktifkan.",
    "auth/operation-not-allowed": "Operasi tidak diizinkan.",
  };
  return map[code] || code || "Terjadi kesalahan.";
}

console.log("BINGKAI FAMILY Dashboard: modul akun siap.");

/* ==========================================================
   IKON APLIKASI (Favicon & Ikon Install PWA)
   ----------------------------------------------------------
   Admin pilih 1 gambar -> otomatis dibuat versi 192px & 512px
   (PNG, dipotong persegi dari tengah) -> disimpan base64 ke
   Realtime Database node "appIcon".
   ========================================================== */

const appIconInput   = document.getElementById("appIconInput");
const appIconForm    = document.getElementById("appIconForm");
const appIconImg     = document.getElementById("appIconImg");
const appIconPreview = document.getElementById("appIconPreview");
const appIconStatus  = document.getElementById("appIconStatus");
const btnSaveIcon    = document.getElementById("btnSaveIcon");

let appIconFile = null;

function setAppIconStatus(msg, type) {
  if (!appIconStatus) return;
  appIconStatus.textContent = msg;
  appIconStatus.className = "upload-status" + (type ? " " + type : "");
}

// Potong gambar jadi persegi (dari tengah) lalu jadikan PNG data-URL
function makeIconDataUrl(file, size) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const side = Math.min(img.naturalWidth, img.naturalHeight);
        const sx = (img.naturalWidth - side) / 2;
        const sy = (img.naturalHeight - side) / 2;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL("image/png"));
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Gambar tidak bisa dibaca"));
    };
    img.src = url;
  });
}

// Tampilkan ikon yang sudah tersimpan saat dashboard dibuka
async function loadCurrentIcon() {
  try {
    const snap = await get(ref(db, "appIcon"));
    if (snap.exists()) {
      const val = snap.val();
      if (val && val["192"]) {
        appIconImg.src = val["192"];
        appIconPreview.hidden = false;
      }
    }
  } catch (err) {
    console.warn("[AppIcon] Gagal memuat ikon tersimpan:", err);
  }
}

// Pengaman: kalau kartu ikon belum ada di admin.html, lewati saja
if (appIconForm && appIconInput && btnSaveIcon) {

  appIconInput.addEventListener("change", () => {
    appIconFile = appIconInput.files && appIconInput.files[0] ? appIconInput.files[0] : null;
    if (!appIconFile) {
      btnSaveIcon.disabled = true;
      appIconPreview.hidden = true;
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      appIconImg.src = reader.result;
      appIconPreview.hidden = false;
    };
    reader.readAsDataURL(appIconFile);
    btnSaveIcon.disabled = false;
    setAppIconStatus("Gambar siap. Klik \"Simpan Ikon\" untuk menyimpan.", "");
  });

  appIconForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!appIconFile) return;

    btnSaveIcon.disabled = true;
    setAppIconStatus("Memproses gambar & menyimpan...", "");

    try {
      const i192 = await makeIconDataUrl(appIconFile, 192);
      const i512 = await makeIconDataUrl(appIconFile, 512);
      const version = Date.now();

      await set(ref(db, "appIcon"), {
        "192": i192,
        "512": i512,
        meta: { v: version }
      });

      // Terapkan juga di halaman dashboard ini tanpa reload
      const fav = document.querySelector('link[rel="icon"]');
      if (fav) fav.href = i192;

      setAppIconStatus(
        "Ikon tersimpan! Favicon tab browser berubah di kunjungan berikutnya. " +
        "Ikon di HP yang sudah terinstall lama menyusul saat install ulang.",
        "success"
      );
    } catch (err) {
      console.error("[AppIcon] Error:", err);
      setAppIconStatus("Gagal menyimpan ikon: " + (err && err.message ? err.message : err), "error");
      btnSaveIcon.disabled = false;
    }
  });

  loadCurrentIcon();

  console.log("BINGKAI FAMILY Dashboard: modul ikon aplikasi siap.");

} // akhir pengaman if (appIconForm)

/* ==========================================================
   NAMA KELUARGA (tab Tampilan)
   ----------------------------------------------------------
   Menyimpan pengaturan teks "Suami & Istri" di beranda ke
   Realtime Database node "familyNames".
   Halaman beranda membacanya lewat blok "NAMA KELUARGA
   DINAMIS" di script.js.

   Ada 10 pengaturan yang bisa diubah bebas:
     1. Nama Suami          6. Warna Nama Suami
     2. Nama Istri          7. Warna Simbol Tengah
     3. Simbol Tengah       8. Warna Nama Istri
     4. Susunan Teks        9. Gaya Huruf
     5. Ukuran Teks        10. Tampilkan / sembunyikan
   ========================================================== */

const fnHusbandInput  = document.getElementById("fnHusband");
const fnWifeInput     = document.getElementById("fnWife");
const fnAmpSelect     = document.getElementById("fnAmp");
const fnLayoutSelect  = document.getElementById("fnLayout");
const fnFontSelect    = document.getElementById("fnFont");
const fnSizeSelect    = document.getElementById("fnSize");
const fnVisibleCheck  = document.getElementById("fnVisible");
const fnSwatchHusband = document.getElementById("swatchHusband");
const fnSwatchAmp     = document.getElementById("swatchAmp");
const fnSwatchWife    = document.getElementById("swatchWife");
const fnForm          = document.getElementById("familyNamesForm");
const fnPreviewEl     = document.getElementById("fnPreview");
const fnSaveBtn       = document.getElementById("btnSaveFamilyNames");
const fnStatus        = document.getElementById("familyNamesStatus");

// Warna dasar yang bisa dipilih (3 warna aplikasi + 13 warna dasar)
const FN_PALETTE = [
  { hex: "#b23a3a", nama: "Merah aplikasi" },
  { hex: "#c5a15d", nama: "Emas aplikasi" },
  { hex: "#263d35", nama: "Hijau aplikasi" },
  { hex: "#000000", nama: "Hitam" },
  { hex: "#ffffff", nama: "Putih" },
  { hex: "#6b7280", nama: "Abu-abu" },
  { hex: "#ef4444", nama: "Merah" },
  { hex: "#f97316", nama: "Oranye" },
  { hex: "#eab308", nama: "Kuning" },
  { hex: "#22c55e", nama: "Hijau" },
  { hex: "#15803d", nama: "Hijau tua" },
  { hex: "#3b82f6", nama: "Biru" },
  { hex: "#1e3a8a", nama: "Biru navy" },
  { hex: "#8b5cf6", nama: "Ungu" },
  { hex: "#ec4899", nama: "Pink" },
  { hex: "#92400e", nama: "Coklat" }
];

// Harus sama dengan FONT_MAP & SIZE_MAP di script.js
const FN_FONT_MAP = {
  dancing:  '"Dancing Script", cursive',
  vibes:    '"Great Vibes", cursive',
  playfair: '"Playfair Display", serif',
  pacifico: '"Pacifico", cursive',
  poppins:  '"Poppins", sans-serif'
};

const FN_SIZE_MAP = {
  kecil:       "clamp(19px, 4.5vw, 28px)",
  sedang:      "clamp(22px, 5vw, 33px)",
  besar:       "clamp(25px, 6vw, 39px)",
  sangatbesar: "clamp(31px, 7.5vw, 50px)"
};

// Warna terpilih (default = tampilan sekarang)
let fnWarnaH = "#b23a3a";
let fnWarnaA = "#c5a15d";
let fnWarnaW = "#b23a3a";

function setFnStatus(msg, type) {
  if (!fnStatus) return;
  fnStatus.textContent = msg;
  fnStatus.className = "upload-status" + (type ? " " + type : "");
}

function hexValid(v) {
  return typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);
}

// Bangun deretan kotak warna
function buildSwatches(container, currentHex, onPick) {
  if (!container) return;
  container.innerHTML = "";
  FN_PALETTE.forEach(function (c) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "fn-swatch" +
      (c.hex.toLowerCase() === String(currentHex).toLowerCase() ? " active" : "");
    btn.style.backgroundColor = c.hex;
    btn.title = c.nama;
    btn.setAttribute("aria-label", "Warna " + c.nama);
    btn.addEventListener("click", function () {
      container.querySelectorAll(".fn-swatch").forEach(function (b) {
        b.classList.remove("active");
      });
      btn.classList.add("active");
      onPick(c.hex);
    });
    container.appendChild(btn);
  });
}

// Terapkan isi form ke kotak pratinjau (tanpa menyimpan)
function updateFnPreview() {
  if (!fnPreviewEl) return;
  const h = fnPreviewEl.querySelector(".fn-h");
  const a = fnPreviewEl.querySelector(".amp");
  const w = fnPreviewEl.querySelector(".fn-w");

  if (h) h.textContent = fnHusbandInput.value.trim() || "Nama Suamimu";
  if (a) a.textContent = fnAmpSelect.value;
  if (w) w.textContent = fnWifeInput.value.trim() || "Lifa Pesek";

  fnPreviewEl.classList.toggle("fn-vertikal", fnLayoutSelect.value !== "mendatar");

  fnPreviewEl.style.setProperty("--fn-h", fnWarnaH);
  fnPreviewEl.style.setProperty("--fn-a", fnWarnaA);
  fnPreviewEl.style.setProperty("--fn-w", fnWarnaW);

  if (FN_FONT_MAP[fnFontSelect.value]) {
    fnPreviewEl.style.setProperty("--fn-font", FN_FONT_MAP[fnFontSelect.value]);
  }
  if (FN_SIZE_MAP[fnSizeSelect.value]) {
    fnPreviewEl.style.setProperty("--fn-size", FN_SIZE_MAP[fnSizeSelect.value]);
  }
}

// Pengaman: kalau kartu belum ada di admin.html, lewati saja
if (fnForm && fnHusbandInput && fnWifeInput && fnSaveBtn) {

  // Kotak warna awal
  buildSwatches(fnSwatchHusband, fnWarnaH, function (hex) { fnWarnaH = hex; updateFnPreview(); });
  buildSwatches(fnSwatchAmp,     fnWarnaA, function (hex) { fnWarnaA = hex; updateFnPreview(); });
  buildSwatches(fnSwatchWife,    fnWarnaW, function (hex) { fnWarnaW = hex; updateFnPreview(); });

  // Muat pengaturan yang sudah tersimpan (kalau ada)
  (async function loadFamilyNames() {
    try {
      const snap = await get(ref(db, "familyNames"));
      if (snap.exists()) {
        const v = snap.val();
        if (typeof v.husband === "string") fnHusbandInput.value = v.husband;
        if (typeof v.wife === "string") fnWifeInput.value = v.wife;
        const opts = Array.from(fnAmpSelect.options).map(function (o) { return o.value; });
        if (opts.indexOf(v.amp) !== -1) fnAmpSelect.value = v.amp;
        if (v.layout === "vertikal" || v.layout === "mendatar") fnLayoutSelect.value = v.layout;
        if (FN_FONT_MAP[v.font]) fnFontSelect.value = v.font;
        if (FN_SIZE_MAP[v.size]) fnSizeSelect.value = v.size;
        if (typeof v.visible === "boolean") fnVisibleCheck.checked = v.visible;
        if (hexValid(v.colorHusband)) fnWarnaH = v.colorHusband;
        if (hexValid(v.colorAmp))     fnWarnaA = v.colorAmp;
        if (hexValid(v.colorWife))    fnWarnaW = v.colorWife;
        // Kotak warna dibangun ulang sesuai warna tersimpan
        buildSwatches(fnSwatchHusband, fnWarnaH, function (hex) { fnWarnaH = hex; updateFnPreview(); });
        buildSwatches(fnSwatchAmp,     fnWarnaA, function (hex) { fnWarnaA = hex; updateFnPreview(); });
        buildSwatches(fnSwatchWife,    fnWarnaW, function (hex) { fnWarnaW = hex; updateFnPreview(); });
      }
    } catch (err) {
      console.warn("[FamilyNames] Gagal memuat pengaturan:", err);
    }
    updateFnPreview();
  })();

  // Pratinjau langsung saat form berubah
  [fnHusbandInput, fnWifeInput, fnAmpSelect, fnLayoutSelect,
   fnFontSelect, fnSizeSelect, fnVisibleCheck].forEach(function (el) {
    el.addEventListener("input", updateFnPreview);
    el.addEventListener("change", updateFnPreview);
  });

  // Simpan ke database
  fnForm.addEventListener("submit", async (e) => {
    e.preventDefault();

    const husband = fnHusbandInput.value.trim();
    const wife = fnWifeInput.value.trim();
    if (!husband || !wife) {
      setFnStatus("Nama suami dan nama istri wajib diisi.", "error");
      return;
    }

    fnSaveBtn.disabled = true;
    setFnStatus("Menyimpan...", "");

    try {
      await withTimeout(
        set(ref(db, "familyNames"), {
          husband: husband,
          wife: wife,
          amp: fnAmpSelect.value,
          layout: fnLayoutSelect.value,
          font: fnFontSelect.value,
          size: fnSizeSelect.value,
          colorHusband: fnWarnaH,
          colorAmp: fnWarnaA,
          colorWife: fnWarnaW,
          visible: fnVisibleCheck.checked
        }),
        DB_TIMEOUT,
        "Timeout menyimpan pengaturan."
      );

      setFnStatus(
        "Tersimpan! Buka beranda lalu refresh (Ctrl+Shift+R) untuk melihat hasilnya.",
        "success"
      );
    } catch (err) {
      console.error("[FamilyNames] Error:", err);
      setFnStatus("Gagal menyimpan: " + friendlyDbError(err), "error");
    } finally {
      fnSaveBtn.disabled = false;
    }
  });

  console.log("BINGKAI FAMILY Dashboard: modul nama keluarga siap.");

} // akhir pengaman if (fnForm)
