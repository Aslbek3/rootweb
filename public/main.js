// main.js — service worker, instance config, ishga tushirish
// (app.js bo'lib chiqarilgan; umumiy holat va funksiyalar window.App orqali)
(() => {
  const App = window.App;
  const { connect, fetchProjects, startProjectsPolling } = App;

  // ================= K: service worker (PWA) =================
  // Ilova qobigi keshlanadi — internetsiz ham ochiladi va qayta yuklash
  // sezilarli tez boladi. API va HTML hech qachon keshdan berilmaydi
  // (sw.js ichidagi izohga qara).
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch((err) => {
        // SW ixtiyoriy — royxatdan otmasa ilova odatdagidek ishlayveradi.
        console.warn('Service worker royxatdan otmadi:', err && err.message);
      });
    });
  }


  // ================= instansiya sozlamalari =================
  // Bitta kod ikki xil o'rnatmada ishlaydi (root / sandbox) — qaysi
  // funksiyalar ko'rinishini server `/api/config` orqali aytadi.
  App.instanceConfig = { instanceMode: 'root', isRoot: true };

  async function loadInstanceConfig() {
    try {
      const res = await fetch('/api/config');
      if (!res.ok) return;
      App.instanceConfig = await res.json();
    } catch { /* tarmoq xatosi — standart qiymatlar qoladi */ }
    document.documentElement.dataset.instance = App.instanceConfig.instanceMode;
  }

  loadInstanceConfig();

  fetchProjects();
  startProjectsPolling();
  connect();
})();
