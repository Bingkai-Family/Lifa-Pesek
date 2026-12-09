/* ==========================================================
   BINGKAI FAMILY - ALBUM (DUAL MODE)
   ----------------------------------------------------------
   File ini dipakai di 2 halaman:
   1. index.html → #albumGrid → load 1 foto terbaru (preview)
   2. album.html → #albumMasonry → load SEMUA foto + lightbox + search

   Otomatis detect halaman berdasarkan element yang ada.
   Foto selalu diurutkan: terbaru di atas (sort di JS, bukan RTDB).
   ========================================================== */

import { initializeApp } from
  "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getDatabase,
  ref,
  get
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

import { firebaseConfig } from "./firebase-config.js";

const app = initializeApp(firebaseConfig);
const db = getDatabase(app);

console.log("[Album] album.js dimuat. Mendeteksi halaman...");

// =========================================================
// DETEKSI HALAMAN
// =========================================================

const albumGrid = document.getElementById("albumGrid");       // index.html
const albumMasonry = document.getElementById("albumMasonry"); // album.html
const albumSearch = document.getElementById("albumSearch");   // album.html
const albumStats = document.getElementById("albumStats");     // album.html

if (albumGrid) {
  // Mode 1: Preview di beranda (index.html) — 1 foto terbaru saja
  console.log("[Album] Mode: beranda preview (#albumGrid)");
  loadAlbumPreview();
} else if (albumMasonry) {
  // Mode 2: Full gallery (album.html) — semua foto
  console.log("[Album] Mode: full gallery (#albumMasonry)");
  loadFullAlbum();
}

// =========================================================
// UTIL: Ambil semua foto dari RTDB, sort di JS
// =========================================================

/**
 * Ambil semua foto dari RTDB tanpa query complex (tidak pakai
 * orderByChild/limitToLast yang bisa timeout untuk data besar).
 * Sort by createdAt descending (terbaru di atas) di JavaScript.
 */
async function fetchAllPhotos() {
  const snap = await get(ref(db, "photos"));
  if (!snap.exists()) return [];

  const photos = [];
  snap.forEach((child) => {
    const val = child.val();
    if (val) {
      // Pastikan ada createdAt untuk sorting
      if (!val.createdAt) val.createdAt = 0;
      photos.push(val);
    }
  });

  // Sort: terbaru di atas (descending by createdAt)
  photos.sort((a, b) => {
    const ta = a.createdAt || 0;
    const tb = b.createdAt || 0;
    if (typeof ta === "number" && typeof tb === "number") {
      return tb - ta;
    }
    // Fallback: string comparison
    return String(tb).localeCompare(String(ta));
  });

  return photos;
}

// =========================================================
// MODE 1: PREVIEW DI BERANDA (1 foto terbaru saja)
// =========================================================

async function loadAlbumPreview() {
  if (!albumGrid) return;

  albumGrid.innerHTML = '<div class="album-empty">Memuat foto keluarga...</div>';

  try {
    console.log("[Album] Mengambil 1 foto terbaru untuk preview beranda...");

    const allPhotos = await fetchAllPhotos();

    if (allPhotos.length === 0) {
      albumGrid.innerHTML =
        '<div class="album-empty">' +
        'Belum ada foto. <a href="login.html" style="color:var(--gold);font-weight:600">' +
        'Masuk Admin</a> untuk menambah foto pertama.</div>';
      return;
    }

    // Ambil hanya 1 foto terbaru
    const latestPhoto = allPhotos[0];
    console.log("[Album] Preview dimuat: 1 foto terbaru");

    // Render 1 foto saja
    albumGrid.innerHTML = "";
    const photo = createPreviewPhoto(latestPhoto);
    albumGrid.appendChild(photo);
  } catch (err) {
    console.error("[Album] Error preview:", err);
    albumGrid.innerHTML =
      '<div class="album-empty">Gagal memuat foto. ' +
      escapeHtml(friendlyError(err)) + "</div>";
  }
}

/**
 * Buat 1 elemen foto untuk preview di beranda.
 * Klik foto → buka album.html (full gallery)
 */
function createPreviewPhoto(data) {
  const a = document.createElement("a");
  a.className = "album-photo";
  a.href = "album.html"; // klik → ke halaman full gallery
  a.style.cursor = "pointer";

  const img = document.createElement("img");
  img.src = data.data; // base64 data URL
  img.alt = data.caption || data.name || "Foto keluarga";
  img.loading = "lazy";

  const caption = document.createElement("div");
  caption.className = "album-caption";
  caption.textContent = data.caption || "";

  a.appendChild(img);
  if (data.caption) a.appendChild(caption);

  return a;
}

// =========================================================
// MODE 2: FULL GALLERY (album.html) + LIGHTBOX + SEARCH
// =========================================================

let allPhotos = [];
let currentLightboxIdx = 0;

// Lightbox elements (hanya ada di album.html)
const lightbox = document.getElementById("lightbox");
const lightboxImg = document.getElementById("lightboxImg");
const lightboxCaption = document.getElementById("lightboxCaption");
const lightboxClose = document.getElementById("lightboxClose");
const lightboxPrev = document.getElementById("lightboxPrev");
const lightboxNext = document.getElementById("lightboxNext");

async function loadFullAlbum() {
  if (!albumMasonry) return;

  try {
    console.log("[Album] Mengambil semua foto untuk full gallery...");

    allPhotos = await fetchAllPhotos();

    console.log("[Album] Full gallery dimuat:", allPhotos.length, "foto");

    if (allPhotos.length === 0) {
      albumMasonry.innerHTML = `
        <div class="feature-empty">
          <p>Belum ada foto di album.</p>
          <a href="login.html">Masuk Admin untuk Upload</a>
        </div>`;
      return;
    }

    // Update stats
    if (albumStats) {
      albumStats.innerHTML =
        '<div class="feature-stat"><strong>' + allPhotos.length + '</strong><small>FOTO</small></div>';
    }

    renderMasonry();
  } catch (err) {
    console.error("[Album] Error full gallery:", err);
    albumMasonry.innerHTML = `
      <div class="feature-empty">
        <p>Gagal memuat album.</p>
        <small>${escapeHtml(friendlyError(err))}</small>
      </div>`;
  }
}

function renderMasonry() {
  if (!albumMasonry) return;

  const term = (albumSearch && albumSearch.value || "").toLowerCase().trim();

  let filtered = allPhotos;
  if (term) {
    filtered = allPhotos.filter((p) => {
      const caption = (p.caption || "").toLowerCase();
      const name = (p.name || "").toLowerCase();
      return caption.includes(term) || name.includes(term);
    });
  }

  if (filtered.length === 0) {
    albumMasonry.innerHTML = `
      <div class="feature-empty">
        <p>Tidak ada foto yang cocok.</p>
      </div>`;
    return;
  }

  albumMasonry.innerHTML = filtered.map((p, idx) => `
    <div class="album-item" data-idx="${idx}">
      <img src="${escapeAttr(p.data)}" alt="${escapeAttr(p.caption || p.name || "Foto keluarga")}" loading="lazy">
      ${p.caption ? `<div class="album-item-caption">${escapeHtml(p.caption)}</div>` : ""}
    </div>
  `).join("");

  // Wire click → lightbox
  albumMasonry.querySelectorAll(".album-item").forEach((item) => {
    item.addEventListener("click", () => {
      const idx = parseInt(item.dataset.idx);
      openLightbox(filtered, idx);
    });
  });
}

function openLightbox(photos, idx) {
  currentLightboxIdx = idx;
  showLightboxPhoto(photos);
  if (lightbox) lightbox.classList.add("active");
}

function showLightboxPhoto(photos) {
  const p = photos[currentLightboxIdx];
  if (!p) return;
  if (lightboxImg) lightboxImg.src = p.data;
  if (lightboxCaption) lightboxCaption.textContent = p.caption || p.name || "";
}

// Lightbox navigation (hanya jika elements ada)
if (lightboxClose) {
  lightboxClose.addEventListener("click", () => {
    if (lightbox) lightbox.classList.remove("active");
  });
}

if (lightboxPrev) {
  lightboxPrev.addEventListener("click", () => {
    currentLightboxIdx = (currentLightboxIdx - 1 + allPhotos.length) % allPhotos.length;
    showLightboxPhoto(allPhotos);
  });
}

if (lightboxNext) {
  lightboxNext.addEventListener("click", () => {
    currentLightboxIdx = (currentLightboxIdx + 1) % allPhotos.length;
    showLightboxPhoto(allPhotos);
  });
}

if (lightbox) {
  lightbox.addEventListener("click", (e) => {
    if (e.target === lightbox) lightbox.classList.remove("active");
  });
}

document.addEventListener("keydown", (e) => {
  if (!lightbox || !lightbox.classList.contains("active")) return;
  if (e.key === "Escape") lightbox.classList.remove("active");
  if (e.key === "ArrowLeft" && lightboxPrev) lightboxPrev.click();
  if (e.key === "ArrowRight" && lightboxNext) lightboxNext.click();
});

// Search (hanya jika search input ada)
if (albumSearch) {
  albumSearch.addEventListener("input", renderMasonry);
}

// =========================================================
// UTIL
// =========================================================

function friendlyError(err) {
  const msg = err.message || String(err);
  if (/index not defined/i.test(msg)) {
    return 'Rules butuh .indexOn untuk "createdAt". Lihat README.';
  }
  if (/permission denied/i.test(msg)) {
    return "Permission denied. Periksa Realtime Database Rules.";
  }
  if (/timeout/i.test(msg)) {
    return "Timeout. Koneksi lambat atau data terlalu besar.";
  }
  return msg;
}

function escapeHtml(str) {
  if (str == null) return "";
  return String(str)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function escapeAttr(str) { return escapeHtml(str); }

// Footer year
const footerYear = document.getElementById("footerYear");
if (footerYear) {
  footerYear.textContent =
    "© " + new Date().getFullYear() + " BINGKAI FAMILY. All Rights Reserved.";
}

console.log("[Album] album.js siap.");
