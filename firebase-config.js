/* ==========================================================
   BINGKAI FAMILY - FIREBASE CONFIGURATION
   ----------------------------------------------------------
   Arsitektur yang dipakai (Spark plan / gratis):
     - Firebase Authentication  : login admin (email/password)
     - Realtime Database        : simpan metadata + foto (base64)
     - Firebase Storage         : TIDAK DIPAKAI (butuh Blaze plan)

   Konfigurasi project: family-lifa-pesek
   Lihat README-FIREBASE.md untuk panduan mendapatkan
   nilai-nilai ini dari Firebase Console.

   Pakai Firebase Modular SDK v10+ (via ESM CDN).
   ========================================================== */

const firebaseConfig = {
  apiKey: "AIzaSyCjKb8Vx-Gm88DvanGvqgvtE3AZ33RPSKw",
  authDomain: "family-lifa-pesek.firebaseapp.com",
  databaseURL: "https://family-lifa-pesek-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "family-lifa-pesek",
  storageBucket: "family-lifa-pesek.firebasestorage.app",
  messagingSenderId: "631290658318",
  appId: "1:631290658318:web:f41023b97fab76b3ff465f"
};

export { firebaseConfig };
