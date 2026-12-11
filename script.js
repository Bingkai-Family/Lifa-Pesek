document.addEventListener("DOMContentLoaded", function () {

  const menuToggle = document.getElementById("menuToggle");
  const navigation = document.getElementById("navigation");

  if (menuToggle && navigation) {

    menuToggle.addEventListener("click", function () {

      const isOpen = navigation.classList.toggle("active");

      menuToggle.classList.toggle("is-open", isOpen);

      menuToggle.setAttribute("aria-expanded", String(isOpen));

      menuToggle.setAttribute(
        "aria-label",
        isOpen ? "Tutup menu" : "Buka menu"
      );

    });

    navigation.querySelectorAll("a").forEach(function (link) {

      link.addEventListener("click", function () {

        navigation.classList.remove("active");
        menuToggle.classList.remove("is-open");

        menuToggle.setAttribute("aria-expanded", "false");
        menuToggle.setAttribute("aria-label", "Buka menu");

      });

    });

  }

  const footerYear = document.querySelector(".footer small");

  if (footerYear) {
    footerYear.textContent =
      "© " + new Date().getFullYear() +
      " BINGKAI FAMILY. All Rights Reserved.";
  }

  console.log("BINGKAI FAMILY berhasil dimuat.");

});

// ==================================
// SERVICE WORKER REGISTRATION
// BINGKAI FAMILY
// ==================================

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {

    navigator.serviceWorker.register("./sw.js")
      .then((registration) => {
        console.log(
          "BINGKAI FAMILY: Service Worker aktif.",
          registration.scope
        );
      })
      .catch((error) => {
        console.error(
          "Service Worker gagal diaktifkan:",
          error
        );
      });

  });
}

// ==================================
// PWA INSTALL BUTTON (Mengambang)
// ==================================
//
// Tombol install mengambang di bawah-tengah layar.
// - Muncul saat beforeinstallprompt event fires (browser siap install)
// - Hilang saat user scroll, muncul lagi saat scroll berhenti
// - Hilang permanen setelah app terinstall
// - Muncul lagi kalau app di-uninstall (event fires lagi di visit berikutnya)
// - Tidak muncul kalau sudah jalan sebagai PWA (display-mode: standalone)

(function () {
  // Jangan jalankan di halaman admin/login (tidak perlu install di sana)
  // Hanya tampilkan di halaman publik: index, generasi, pohon, anggota, album, kalender, sejarah, privasi

  // Cek apakah sudah jalan sebagai PWA (installed)
  if (window.matchMedia("(display-mode: standalone)").matches) {
    console.log("[Install] App sudah terinstall (standalone mode), tombol install tidak ditampilkan");
    return;
  }

  // Cek apakah browser support beforeinstallprompt
  // iOS Safari tidak support — di iOS user harus manual "Add to Home Screen"
  if (!("BeforeInstallPromptEvent" in window) && !window.beforeinstallprompt) {
    // Mungkin iOS — kita bisa tampilkan tooltip nanti kalau perlu
    console.log("[Install] Browser tidak support beforeinstallprompt (mungkin iOS)");
    // Tetap lanjut untuk deteksi runtime
  }

  let deferredPrompt = null;
  let isInstalled = false;
  let scrollTimeout = null;
  let isScrolling = false;
  let buttonVisible = false;

  // Buat tombol install
  const installBtn = document.createElement("button");
  installBtn.id = "pwaInstallBtn";
  installBtn.className = "pwa-install-btn pwa-hidden"; // hidden by default
  installBtn.innerHTML = "📱 Install Aplikasi";
  installBtn.setAttribute("aria-label", "Install aplikasi BINGKAI FAMILY");

  // Tambah ke body setelah DOM ready
  function addButton() {
    if (!document.body.contains(installBtn)) {
      document.body.appendChild(installBtn);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", addButton);
  } else {
    addButton();
  }

  // Show / hide button functions
  function showButton() {
    if (isInstalled || !deferredPrompt) return;
    if (buttonVisible) return;
    installBtn.classList.remove("pwa-hidden");
    buttonVisible = true;
  }

  function hideButton() {
    if (!buttonVisible) return;
    installBtn.classList.add("pwa-hidden");
    buttonVisible = false;
  }

  // Capture beforeinstallprompt event
  window.addEventListener("beforeinstallprompt", (e) => {
    // Cegah browser tampilkan prompt default (kita pakai tombol custom)
    e.preventDefault();
    deferredPrompt = e;
    console.log("[Install] beforeinstallprompt fired — tombol install siap");

    // Tampilkan tombol (dengan delay kecil supaya smooth)
    setTimeout(showButton, 500);
  });

  // Listen appinstalled event — hide permanently
  window.addEventListener("appinstalled", () => {
    isInstalled = true;
    deferredPrompt = null;
    hideButton();
    console.log("[Install] App berhasil terinstall — tombol disembunyikan");
  });

  // Click handler untuk tombol install
  installBtn.addEventListener("click", async () => {
    if (!deferredPrompt) {
      console.log("[Install] deferredPrompt tidak ada");
      return;
    }

    // Sembunyikan tombol saat diklik
    hideButton();

    // Tampilkan install prompt
    deferredPrompt.prompt();

    // Tunggu user choice
    const choiceResult = await deferredPrompt.userChoice;
    console.log("[Install] User choice:", choiceResult.outcome);

    if (choiceResult.outcome === "accepted") {
      isInstalled = true;
      console.log("[Install] User accepted install");
    } else {
      console.log("[Install] User dismissed install");
      // Tampilkan lagi tombol setelah 2 detik kalau user dismiss
      // (beforeinstallprompt tidak fire lagi di page load yang sama,
      //  jadi tombol tidak akan muncul lagi sampai reload)
    }

    deferredPrompt = null;
  });

  // Scroll detection: hide saat scroll, show saat scroll berhenti
  function handleScroll() {
    if (!buttonVisible || isInstalled) return;

    // Sembunyikan saat mulai scroll
    if (!isScrolling) {
      isScrolling = true;
      hideButton();
    }

    // Clear timeout sebelumnya
    clearTimeout(scrollTimeout);

    // Set timeout — kalau tidak scroll selama 400ms, anggap scroll berhenti
    scrollTimeout = setTimeout(() => {
      isScrolling = false;
      // Tampilkan lagi kalau belum installed dan deferredPrompt masih ada
      if (!isInstalled && deferredPrompt) {
        showButton();
      }
    }, 400);
  }

  // Pasang scroll listener (passive supaya tidak block scroll)
  window.addEventListener("scroll", handleScroll, { passive: true });

  // Kalau user berhenti scroll lalu idle, tetap tampilkan
  // (sudah dihandle oleh timeout di handleScroll)

  console.log("[Install] PWA install button script siap");
})();

// ==================================
// SHARE BUTTON
// ==================================

(function () {
  const shareBtn = document.getElementById("shareBtn");
  const sharePopup = document.getElementById("sharePopup");
  const shareOverlay = document.getElementById("shareOverlay");
  const shareClose = document.getElementById("shareClose");
  const shareNative = document.getElementById("shareNative");
  const shareOptions = document.querySelectorAll(".share-option");

  if (!shareBtn || !sharePopup) return;

  // Share data
  const shareData = {
    title: "BINGKAI FAMILY",
    text: "Satu Keluarga, Sejuta Kenangan. Kunjungi pohon keluarga digital kami!",
    url: window.location.href
  };

  // Cek apakah browser support native share
  if (navigator.share && shareNative) {
    shareNative.hidden = false;
  }

  // Buka popup saat tombol share diklik
  shareBtn.addEventListener("click", function (e) {
    e.preventDefault();
    sharePopup.classList.add("active");
    sharePopup.hidden = false;
  });

  // Tutup popup
  function closeSharePopup() {
    sharePopup.classList.remove("active");
    setTimeout(() => { sharePopup.hidden = true; }, 300);
  }

  shareClose.addEventListener("click", closeSharePopup);
  shareOverlay.addEventListener("click", closeSharePopup);

  // ESC untuk tutup
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && sharePopup.classList.contains("active")) {
      closeSharePopup();
    }
  });

  // Build share URLs untuk setiap platform
  function getShareUrl(platform) {
    const url = encodeURIComponent(shareData.url);
    const text = encodeURIComponent(shareData.text);

    switch (platform) {
      case "whatsapp":
        return "https://wa.me/?text=" + text + "%20" + url;
      case "facebook":
        return "https://www.facebook.com/sharer/sharer.php?u=" + url;
      case "twitter":
        return "https://twitter.com/intent/tweet?url=" + url + "&text=" + text;
      case "telegram":
        return "https://t.me/share/url?url=" + url + "&text=" + text;
      case "email":
        return "mailto:?subject=" + encodeURIComponent(shareData.title) +
               "&body=" + text + "%0A%0A" + url;
      default:
        return "#";
    }
  }

  // Wire setiap share option
  shareOptions.forEach(function (option) {
    option.addEventListener("click", function (e) {
      e.preventDefault();
      const platform = option.dataset.platform;

      if (platform === "copy") {
        // Salin link ke clipboard
        if (navigator.clipboard) {
          navigator.clipboard.writeText(shareData.url).then(function () {
            option.querySelector("small").textContent = "✅ Tersalin!";
            setTimeout(function () {
              option.querySelector("small").textContent = "Salin Link";
              closeSharePopup();
            }, 1500);
          }).catch(function () {
            alert("Gagal salin link. Copy manual: " + shareData.url);
          });
        } else {

        // Fallback untuk browser lama
          var textarea = document.createElement("textarea");
          textarea.value = shareData.url;
          document.body.appendChild(textarea);
          textarea.select();
          document.execCommand("copy");
          document.body.removeChild(textarea);
          option.querySelector("small").textContent = "✅ Tersalin!";
          setTimeout(function () {
          option.querySelector("small").textContent = "Salin Link";

          closeSharePopup();
          }, 1500);
        }
      } else {
        // Buka share URL di tab baru
        var shareUrl = getShareUrl(platform);
        window.open(shareUrl, "_blank", "noopener,noreferrer,width=600,height=500");
      }
    });
  });

  // Native share button (kalau browser support)
  if (shareNative) {
    shareNative.addEventListener("click", async function () {
      try {
        await navigator.share(shareData);

      closeSharePopup();
      } catch (err) {
        if (err.name !== "AbortError") {
          console.error("[Share] Native share error:", err);
        }
      }
    });
  }

  console.log("[Share] Share button siap");
})();

/* ==========================================================
   IKON DINAMIS - Favicon & Manifest PWA dari Database
   ----------------------------------------------------------
   1. Pasang instan dari cache localStorage (tanpa fetch besar)
   2. Cek versi terbaru via "appIcon/meta.json" (kecil, hemat kuota)
   3. Terapkan ke: favicon tab, apple-touch-icon (iOS),
      dan manifest dinamis -> install BARU langsung dapat ikon baru
   Catatan: HP yang SUDAH terinstall tetap memakai ikon lama
   sampai di-install ulang / Android menyegarkan WebAPK-nya.
   ========================================================== */

(function () {
  // Kalau suatu hari ganti project Firebase, ganti URL ini
  var DB_BASE = "https://family-lifa-pesek-default-rtdb.asia-southeast1.firebasedatabase.app";
  var CACHE_KEY = "bfAppIconCache";

  function applyDynamicIcon(i192, i512) {
    // Favicon tab browser
    var fav = document.querySelector('link[rel="icon"]');
    if (!fav) {
      fav = document.createElement("link");
      fav.rel = "icon";
      document.head.appendChild(fav);
    }
    fav.href = i192;

    // Ikon home screen iOS (sebisanya - iOS punya batasan sendiri)
    var apple = document.querySelector('link[rel="apple-touch-icon"]');
    if (!apple) {
      apple = document.createElement("link");
      apple.rel = "apple-touch-icon";
      document.head.appendChild(apple);
    }
    apple.href = i192;

    // Manifest dinamis: install BARU langsung dapat ikon baru.
    // start_url & scope ABSOLUT, tanpa "id" - supaya identitas
    // aplikasi yang sudah terinstall tidak berubah/dobel.
    var baseDir = location.origin + location.pathname.replace(/[^/]*$/, "");
    var manifest = {
      name: "BINGKAI FAMILY",
      short_name: "Bingkai Family",
      description: "Satu Keluarga, Sejuta Kenangan.",
      start_url: baseDir,
      scope: baseDir,
      display: "standalone",
      orientation: "portrait",
      background_color: "#faf8f1",
      theme_color: "#263d35",
      lang: "id",
      categories: ["lifestyle", "social"],
      icons: [
        { src: i192, sizes: "192x192", type: "image/png", purpose: "any" },
        { src: i192, sizes: "192x192", type: "image/png", purpose: "maskable" },
        { src: i512, sizes: "512x512", type: "image/png", purpose: "any" },
        { src: i512, sizes: "512x512", type: "image/png", purpose: "maskable" }
      ]
    };

    var blob = new Blob([JSON.stringify(manifest)], { type: "application/manifest+json" });
    var mLink = document.querySelector('link[rel="manifest"]');
    if (!mLink) {
      mLink = document.createElement("link");
      mLink.rel = "manifest";
      document.head.appendChild(mLink);
    }
    mLink.href = URL.createObjectURL(blob);
    console.log("[AppIcon] Favicon & manifest dinamis dipasang");
  }

  async function checkLatest() {
    var metaRes = await fetch(DB_BASE + "/appIcon/meta.json");
    var meta = await metaRes.json();
    if (!meta || !meta.v) return;

    var cached = null;
    try { cached = JSON.parse(localStorage.getItem(CACHE_KEY) || "null"); } catch (e) {}
    if (cached && cached.v === meta.v) return;

    var fullRes = await fetch(DB_BASE + "/appIcon.json");
    var full = await fullRes.json();
    if (full && full["192"] && full["512"]) {
      var payload = { v: meta.v, i192: full["192"], i512: full["512"] };
      localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
      applyDynamicIcon(payload.i192, payload.i512);
    }
  }

  // 1) Instan dari cache (favicon langsung pas, tanpa menunggu jaringan)
  try {
    var cached = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
    if (cached && cached.i192 && cached.i512) applyDynamicIcon(cached.i192, cached.i512);
  } catch (e) {}

  // 2) Cek pembaruan di belakang (gagal = diam saja)
  checkLatest().catch(function (err) {
    console.warn("[AppIcon] Cek ikon dilewati:", err && err.message ? err.message : err);
  });
})();

/* ==========================================================
   NAMA KELUARGA DINAMIS (bagian "Suami & Istri" di beranda)
   ----------------------------------------------------------
   Diatur dari Dashboard Admin > tab "Tampilan".
   Data disimpan di Realtime Database node "familyNames"
   dan dibaca lewat REST API (publik) — pola yang sama
   dengan blok IKON DINAMIS di atas.
   ========================================================== */

(function () {
  // Kalau suatu hari ganti project Firebase, ganti URL ini
  var DB_BASE = "https://family-lifa-pesek-default-rtdb.asia-southeast1.firebasedatabase.app";

  // Hanya jalan di halaman yang punya elemen familyNames (index.html)
  var el = document.getElementById("familyNames");
  if (!el) return;

  // Gaya huruf yang bisa dipilih di dashboard
  var FONT_MAP = {
    dancing:  '"Dancing Script", cursive',
    vibes:    '"Great Vibes", cursive',
    playfair: '"Playfair Display", serif',
    pacifico: '"Pacifico", cursive',
    poppins:  '"Poppins", sans-serif'
  };

  // Ukuran teks yang bisa dipilih di dashboard
  var SIZE_MAP = {
    kecil:       "clamp(19px, 4.5vw, 28px)",
    sedang:      "clamp(22px, 5vw, 33px)",
    besar:       "clamp(25px, 6vw, 39px)",
    sangatbesar: "clamp(31px, 7.5vw, 50px)"
  };

  function adaTeks(v) {
    return typeof v === "string" && v.trim() !== "";
  }

  function hexAman(v) {
    return typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v) ? v : null;
  }

  function applyFamilyNames(data) {
    // Tampilkan / sembunyikan
    if (data.visible === false) {
      el.style.display = "none";
      return;
    }

    var h = el.querySelector(".fn-h");
    var a = el.querySelector(".amp");
    var w = el.querySelector(".fn-w");
    if (!h || !a || !w) return;

    // Isi teks (kalau ada di database; kalau tidak, teks HTML lama dipakai)
    if (adaTeks(data.husband)) h.textContent = data.husband.trim();
    if (adaTeks(data.amp))     a.textContent = data.amp;
    if (adaTeks(data.wife))    w.textContent = data.wife.trim();

    // Susunan: "mendatar" (1 baris) atau "vertikal" (3 baris)
    if (data.layout === "mendatar") {
      el.classList.remove("fn-vertikal");
    } else {
      el.classList.add("fn-vertikal");
    }

    // Warna (hex yang sah saja)
    var cH = hexAman(data.colorHusband);
    var cA = hexAman(data.colorAmp);
    var cW = hexAman(data.colorWife);
    if (cH) el.style.setProperty("--fn-h", cH);
    if (cA) el.style.setProperty("--fn-a", cA);
    if (cW) el.style.setProperty("--fn-w", cW);

    // Gaya huruf & ukuran
    if (FONT_MAP[data.font]) el.style.setProperty("--fn-font", FONT_MAP[data.font]);
    if (SIZE_MAP[data.size]) el.style.setProperty("--fn-size", SIZE_MAP[data.size]);

    console.log("[FamilyNames] Nama keluarga diterapkan dari database");
  }

  // Baca pengaturan (publik, tanpa login)
  fetch(DB_BASE + "/familyNames.json")
    .then(function (r) { return r.json(); })
    .then(function (data) {
      if (data && typeof data === "object") applyFamilyNames(data);
    })
    .catch(function (err) {
      console.warn("[FamilyNames] Gagal memuat:", err && err.message ? err.message : err);
    });

  console.log("[FamilyNames] Modul nama keluarga siap");
})();
