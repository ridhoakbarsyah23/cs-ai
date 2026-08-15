// ================================================================
// STATE
// ================================================================
var chatHistory = [];
var qrInterval = null;
var waStatusLoading = false;
var waStatusBackoffUntil = 0;

var pageTitles = {
  whatsapp: ["Koneksi WhatsApp","Hubungkan WhatsApp dan kelola QR login"],
  products: ["Produk","Basis pengetahuan produk untuk Closingin AI by MJO Labs"],
  faqs:     ["FAQ","Jawaban cepat untuk pertanyaan pelanggan"],
  testimonials: ["Testimoni","Kelola foto dan video bukti pelanggan"],
  "cs-templates": ["Template CS","Kelola template pesan cepat (canned responses)"],
  test:     ["Uji AI","Simulasikan percakapan dengan agen AI"],
  prompt:   ["Prompt Agent","Atur perilaku setiap agen AI"],
  leads:    ["Leads","Calon customer yang perlu difollow up"],
  orders:   ["Pesanan","Kelola pesanan pelanggan"],
  finance:  ["Pembayaran","Validasi bukti pembayaran pelanggan"],
  shipping: ["Ongkir","Kelola biaya kirim per wilayah"],
  "shipping-upload": ["Upload Resi Ekspedisi","Cocokkan resi ekspedisi dengan pesanan"],
  logs:     ["Analitik","Statistik dan riwayat percakapan"],
  "ai-system": ["Otak AI","Memory, learning, skill, review, scoring, handoff, dan human chat"],
  "developer-support": ["Bantuan","Laporkan kendala, kirim feedback, request fitur, dan chat dengan Developer."],
  settings: ["Pengaturan","Konfigurasi sistem dan integrasi"]
};
