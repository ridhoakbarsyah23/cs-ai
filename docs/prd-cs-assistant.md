# PRD: CS AI Sukumba - CS Assistant

## 1. Ringkasan

Target awal CS AI Sukumba adalah menjadi **CS Assistant** untuk membantu tim customer service menangani chat WhatsApp dengan lebih cepat, konsisten, dan rapi.

Produk ini belum ditargetkan sebagai CRM penuh pada fase awal. Fokus utama adalah membantu admin/CS dalam pekerjaan harian:

- Menjawab pertanyaan umum customer.
- Membantu konsultasi awal secara aman.
- Menyarankan template jawaban yang sesuai.
- Menyusun ringkasan konteks customer.
- Membantu proses order dan form order.
- Memberi sinyal kapan chat perlu diambil alih manusia.
- Menyimpan riwayat chat, order, dan closing agar admin tidak kehilangan konteks.

Progress terakhir project:

- Admin Panel, AI Service, dan WA Gateway sudah berjalan sebagai tiga service utama.
- WhatsApp gateway sudah connected dan ready.
- Health check AI dan WA Gateway sehat.
- Format order form sudah distandarkan ke `Pembayaran: COD/TRF`.
- Regression AI sudah hijau: 155 test OK.
- Admin analytics mulai memuat metrik bisnis seperti leads, closings, handoffs, dan conversion rate.
- WA Gateway sudah diperkuat dengan retry delivery dan structured order parsing.

## 2. Masalah

Tim CS menghadapi beberapa masalah operasional:

- Banyak pertanyaan customer berulang: harga, manfaat, komposisi, testimoni, COD, ongkir, cara konsumsi.
- CS perlu menjaga tone yang konsisten dan tetap sesuai arahan brand.
- Customer sering berpindah dari tanya produk ke konsultasi, lalu ke order; konteks mudah hilang.
- Form order sering tidak lengkap atau formatnya berbeda-beda.
- Chat tertentu perlu human handoff, terutama komplain, pembayaran, atau pertanyaan sensitif.
- Admin membutuhkan dashboard untuk melihat riwayat, order, closing, dan performa dasar.

CS Assistant bertugas mengurangi beban repetitif, bukan menggantikan penuh keputusan manusia.

## 3. Tujuan Produk

Tujuan fase awal:

- Mempercepat respons CS untuk pertanyaan umum.
- Membantu AI memberi jawaban yang konsisten dengan template dan knowledge Sukumba.
- Membantu customer masuk ke alur order tanpa membuat admin kehilangan kendali.
- Memberikan ringkasan dan status percakapan yang mudah dibaca admin.
- Menjaga human handoff untuk kasus sensitif.
- Membuat sistem cukup stabil untuk presentasi, uji operasional, dan pilot internal.

Target keberhasilan fase awal:

- CS bisa memakai sistem sebagai asisten kerja harian.
- AI membantu mayoritas pertanyaan rutin.
- Admin tetap bisa mengambil alih chat saat diperlukan.
- Order form lebih konsisten dan mudah diproses.

## 4. Non-Goals Fase Awal

Fase awal **tidak** menargetkan:

- CRM pipeline penuh.
- Sales automation penuh.
- Multi-brand.
- Multi-channel selain WhatsApp.
- Payment gateway.
- Tracking pengiriman otomatis penuh.
- Follow-up otomatis tanpa approval admin.
- Lead scoring kompleks.
- Migrasi database ke PostgreSQL.
- Training AI otomatis dari chat tanpa review manusia.

Hal-hal tersebut masuk roadmap jangka panjang setelah CS Assistant stabil.

## 5. Pengguna

### Admin/CS

Kebutuhan:

- Melihat chat customer.
- Mendapat bantuan jawaban.
- Menggunakan template CS.
- Mengecek produk, FAQ, testimoni, dan order.
- Mengambil alih percakapan jika AI tidak cocok.
- Memproses order dan closing.

### Owner/Manager

Kebutuhan:

- Melihat performa dasar CS.
- Mengetahui jumlah chat, leads, closing, dan handoff.
- Memastikan jawaban AI sesuai arahan brand.
- Mengevaluasi kualitas operasional sebelum scale.

### Customer

Kebutuhan:

- Mendapat jawaban cepat.
- Bisa bertanya produk dan konsultasi awal.
- Bisa order dengan form yang jelas.
- Bisa dibantu manusia saat kasusnya butuh perhatian khusus.

## 6. Scope MVP CS Assistant

MVP CS Assistant mencakup:

1. WhatsApp gateway untuk menerima dan mengirim pesan.
2. AI response untuk pertanyaan produk, konsultasi awal, order, COD, ongkir, testimoni, dan closing.
3. Admin panel untuk data produk, FAQ, template, testimoni, order, closing, analytics, dan riwayat chat.
4. Order form standar dengan format `Pembayaran: COD/TRF`.
5. Human handoff signal untuk kasus yang perlu admin.
6. Test AI langsung dari admin panel.
7. Health check dan status WA connection.
8. Analytics dasar: total chat, hari ini, unique users/leads, closings, handoffs, conversion rate.

## 7. Functional Requirements

### 7.1 WhatsApp Assistant

Sistem harus bisa menerima pesan WhatsApp, meneruskannya ke AI/admin service, dan mengirim balasan kembali ke customer.

Acceptance criteria:

- WA Gateway menunjukkan status connected/ready.
- Pesan customer tersimpan sebagai history.
- Balasan AI/template dikirim ke customer.
- Jika pengiriman gagal retryable, sistem mencoba retry.

### 7.2 Product Q&A

AI harus membantu menjawab pertanyaan umum tentang Sukumba:

- Harga.
- Promo.
- Manfaat.
- Komposisi.
- Cara konsumsi.
- Testimoni.
- Keamanan/kondisi kesehatan tertentu.
- COD/transfer.
- Ongkir.

Acceptance criteria:

- Jawaban memakai tone CS Syifa.
- Jawaban tidak membuat klaim medis berlebihan.
- Jawaban mengarahkan customer ke langkah berikutnya secara natural.
- Jawaban produk penting bisa diuji lewat regression test.

### 7.3 Consultation Assist

AI harus membantu konsultasi awal dengan mengumpulkan konteks:

- Keluhan utama.
- Lokasi keluhan.
- Durasi.
- Pemicu.
- Red flag ringan untuk menentukan apakah perlu hati-hati/handoff.

Acceptance criteria:

- AI tidak langsung memaksa order di awal konsultasi.
- AI bertanya bertahap dan tidak terlalu panjang.
- AI memberi rekomendasi produk hanya setelah konteks cukup.
- Kasus sensitif diarahkan ke admin/handoff.

### 7.4 Order Assist

AI dan WA Gateway harus membantu proses order.

Format order final:

```text
Nama:
Alamat Jalan:
Patokan:
RT:
RW:
Desa/Kelurahan:
Kecamatan:
Kab/Kota:
Provinsi:
No. Hp:
Pembayaran: COD/TRF
Paket: 1 box / 2 box
Keluhan:
```

Acceptance criteria:

- Customer yang ingin order mendapat form yang jelas.
- Jika customer menyebut paket dan pembayaran, sistem prefill konteks.
- Form order yang lengkap bisa diparse.
- Customer diminta konfirmasi sebelum order final.
- Regression order flow tetap hijau.

### 7.5 Human Handoff

Sistem harus memberi sinyal jika chat perlu admin manusia.

Trigger awal:

- Komplain.
- Customer marah.
- Pembayaran bermasalah.
- Pertanyaan medis sensitif.
- Confidence rendah.
- Customer meminta admin/manusia.

Acceptance criteria:

- Handoff tercatat di analytics.
- Admin bisa melihat chat yang perlu perhatian.
- AI tidak memaksakan jawaban untuk kasus yang sebaiknya manusia.

### 7.6 Admin Knowledge Management

Admin panel harus membantu mengelola pengetahuan yang dipakai CS Assistant:

- Produk.
- FAQ.
- Testimoni.
- Template CS.
- Payment info.
- Pengaturan AI.

Acceptance criteria:

- Admin bisa mengubah data tanpa edit kode.
- AI/template memakai data yang tersedia.
- Perubahan penting tetap dapat diuji lewat test/manual preview.

### 7.7 Conversation History & Context

Sistem harus menyimpan riwayat chat agar admin dan AI punya konteks.

Acceptance criteria:

- Chat user dan assistant tersimpan.
- Admin bisa melihat histori percakapan.
- AI bisa menggunakan history untuk menjaga konteks order/konsultasi.

### 7.8 Analytics Dasar

Dashboard harus memberi gambaran operasional awal.

Metric MVP:

- Total pesan/chat.
- Chat hari ini.
- Unique users/leads.
- Total closings.
- Total handoffs.
- Conversion rate sederhana.
- Top users.

Acceptance criteria:

- Data kosong tidak membuat UI error.
- Angka analytics bisa dipakai untuk presentasi dan evaluasi pilot.

## 8. UX Requirements

Admin panel harus terasa sebagai alat kerja CS:

- Informasi mudah discan.
- Tidak terlalu banyak dekorasi.
- Chat/order/analytics mudah ditemukan.
- Status WA dan QR mudah dipantau.
- Test AI mudah dijalankan.
- Form/template mudah diedit.

Prioritas layar:

1. Dashboard ringkas.
2. Riwayat chat.
3. Order/closing.
4. Template/FAQ/testimoni.
5. WhatsApp status.
6. Analytics.

## 9. Data Requirements Fase Awal

Data yang penting untuk CS Assistant:

- `conversation_history`
- customer/user number
- profile sederhana
- order sessions
- order/closing records
- FAQ/product/testimonial/template records
- handoff records
- analytics counts

Field CRM lanjutan seperti `lead_status`, `lead_score`, dan `next_follow_up_at` belum wajib untuk fase awal, tetapi boleh disiapkan sebagai extension point.

## 10. Success Metrics

Fase awal dianggap berhasil jika:

- AI regression test tetap hijau.
- WA Gateway connected dan stabil saat demo/pilot.
- Admin bisa test AI dari dashboard.
- Pertanyaan umum produk bisa dijawab konsisten.
- Order form standar muncul dengan benar.
- Admin bisa melihat order, closing, handoff, dan riwayat chat.
- CS merasa sistem membantu, bukan menambah pekerjaan.

Metric kuantitatif awal:

- Response success rate.
- Jumlah chat yang berhasil dibalas.
- Handoff count.
- Order form sent count.
- Closing count.
- Conversion rate sederhana.
- Error send/retry count.

## 11. Rollout Plan

### Step 1: Stabilize CS Assistant

- Pertahankan health check.
- Pastikan order/consultation regression tests hijau.
- Latihan skenario demo dan pilot.
- Rapikan template dan knowledge.

### Step 2: Pilot Internal

- Gunakan untuk tim internal/nomor CS terbatas.
- Catat pertanyaan yang AI belum jawab baik.
- Catat kasus handoff.
- Review order flow.

### Step 3: Improve Admin Workflow

- Perbaiki tampilan chat/order/analytics berdasarkan feedback CS.
- Tambah quick actions dan template suggestions jika dibutuhkan.
- Tambah ringkasan customer sederhana.

### Step 4: Prepare CRM Foundation

- Setelah CS Assistant stabil, mulai tambah status customer sederhana.
- Masuk ke roadmap customer lifecycle.
- Buat follow-up manual sebelum automation.

## 12. Risks

| Risiko | Dampak | Mitigasi |
| --- | --- | --- |
| AI menjawab terlalu percaya diri | Risiko brand/medis | Template safety dan handoff |
| WhatsApp disconnect | Chat tidak terlayani | Status WA, QR monitor, alert |
| Template tidak konsisten | Jawaban membingungkan | Standarisasi template dan regression test |
| Order form tidak lengkap | Order sulit diproses | Form standar dan parser |
| Admin terlalu bergantung pada AI | Kasus sensitif terlewat | Handoff dan admin review |
| Analytics terlalu sederhana | Insight bisnis terbatas | Cukup untuk fase awal, lanjut ke CRM roadmap |

## 13. Roadmap Lanjutan

Setelah CS Assistant stabil, pengembangan dapat masuk ke:

- Customer lifecycle.
- Lead status.
- Follow-up manual.
- Pipeline view.
- CRM customer profile.
- Lead scoring.
- Repeat order workflow.
- Payment/shipping integrations.
- Multi-channel.
- PostgreSQL dan queue untuk scale.

Detail roadmap lanjutan ada di `docs/customer-lifecycle-roadmap.md`.

## 14. First Build Recommendation

Untuk saat ini, fokus berikutnya:

1. Rapikan pengalaman admin saat membaca chat dan order.
2. Tambah ringkasan customer sederhana di chat detail.
3. Tambah daftar handoff yang mudah dipantau.
4. Tambah quick reply/template suggestion untuk admin.
5. Tambah logging retry/error WA yang mudah dibaca.
6. Pertahankan test AI hijau sebagai guardrail.

Ini menjaga target awal tetap realistis: CS Assistant yang membantu kerja harian dulu, baru berkembang menjadi CRM penuh.
