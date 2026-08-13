# CS Assistant Roadmap & Customer Context

Dokumen ini menjadi pegangan pengembangan bertahap CS AI Sukumba. Target awal adalah **CS Assistant**: sistem yang membantu admin/CS menjawab chat, menjaga konteks customer, membantu order, dan memberi sinyal handoff.

CRM dan sales pipeline tetap menjadi arah jangka panjang, tetapi bukan scope utama fase awal.

## Tujuan Fase Awal

- Membantu CS menjawab pertanyaan berulang dengan cepat dan konsisten.
- Menjaga konteks dasar customer agar admin tidak membaca chat dari nol.
- Membantu alur konsultasi awal tanpa klaim berlebihan.
- Membantu customer mengisi order form dengan format yang jelas.
- Memberi tanda jika percakapan perlu diambil alih admin.
- Menyediakan analytics dasar untuk evaluasi pilot.

## Prinsip

- AI adalah asisten, bukan pengganti penuh admin.
- Admin tetap bisa mengambil alih percakapan kapan pun.
- Sistem harus aman untuk brand health/herbal: hindari klaim medis berlebihan.
- Knowledge produk, FAQ, testimoni, dan template harus bisa dirapikan dari admin panel.
- CRM/pipeline dibangun setelah workflow CS Assistant stabil.

## Customer Context Fase Awal

Fase awal tidak wajib memakai pipeline status lengkap. Yang dibutuhkan adalah konteks sederhana agar chat lebih mudah dipahami.

| Context | Arti | Sumber | Dipakai Untuk |
| --- | --- | --- | --- |
| `phone` | Nomor WhatsApp customer | WA Gateway | Identitas utama |
| `name` | Nama customer jika sudah diketahui | Order/chat/admin | Form order dan admin context |
| `last_intent` | Intent terakhir | AI Service | Ringkasan chat |
| `active_flow` | Flow aktif: product, consultation, order, handoff | AI Service | Routing balasan |
| `complaint` | Keluhan utama | Konsultasi/chat | Rekomendasi dan handoff |
| `package_interest` | Minat 1 box/2 box | Chat/order | Order assist |
| `payment_interest` | COD/TRF jika disebut | Chat/order | Order assist |
| `handoff_reason` | Alasan perlu admin | AI/Admin | Prioritas admin |
| `last_contact_at` | Waktu chat terakhir | Sistem | Monitoring dan follow-up manual |
| `notes` | Catatan admin | Admin | Operasional CS |

## Assistant States

Gunakan state ringan untuk kebutuhan CS Assistant. Ini bukan pipeline CRM penuh.

| State | Arti | Trigger Umum | Aksi |
| --- | --- | --- | --- |
| `conversation` | Chat umum/sapaan | Halo, salam, terima kasih | Jawab natural, arahkan ringan |
| `product_info` | Customer tanya produk | Harga, manfaat, komposisi, testimoni | Jawab dari knowledge/template |
| `consultation` | Customer konsultasi keluhan | Pegal, stamina, vitalitas, asam lambung | Tanya bertahap dan aman |
| `order_assist` | Customer ingin order | Mau order, pilih paket, COD/TRF | Kirim/prefill form order |
| `order_confirmation` | Data order perlu dikonfirmasi | Form lengkap masuk | Minta konfirmasi customer |
| `handoff_needed` | Perlu admin | Komplain, pembayaran, sensitif, marah | Tandai untuk admin |
| `post_order` | Setelah order | Konfirmasi/order sukses | Instruksi lanjutan dan closing |

## Human Handoff Rules

Chat perlu admin jika ada:

- Komplain produk, paket, pembayaran, atau pengiriman.
- Customer marah atau menunjukkan ketidakpuasan tinggi.
- Pertanyaan medis sensitif atau kondisi berat.
- Bukti transfer/payment issue.
- AI confidence rendah atau jawaban berpotensi salah.
- Customer meminta admin/manusia.

Minimal yang perlu ditampilkan ke admin:

- Nomor customer.
- Ringkasan pesan terakhir.
- Alasan handoff.
- Waktu terakhir chat.
- Link/akses ke riwayat percakapan.

## Order Assist Standard

Format order yang dipakai fase awal:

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

Prinsip order assist:

- Jika customer baru ingin order umum, bantu dengan form jelas.
- Jika customer sudah menyebut paket/pembayaran, gunakan sebagai prefill context.
- Jika data order lengkap, minta konfirmasi sebelum final.
- Jika data kurang lengkap, tanyakan bagian yang kurang.

## Follow-up Fase Awal

Follow-up fase awal bersifat manual atau reminder ringan, belum otomatis penuh.

| Kondisi | Rekomendasi Follow-up |
| --- | --- |
| Customer tanya harga tetapi belum order | Follow-up edukasi/manfaat setelah beberapa jam |
| Customer berhenti di tengah konsultasi | Follow-up tanya keluhan masih ingin dibantu |
| Form order sudah dikirim tapi belum diisi | Follow-up bantu isi form |
| Order menunggu konfirmasi | Follow-up minta konfirmasi |
| Komplain/handoff | Admin follow-up segera |

## Analytics Fase Awal

Metric yang cukup untuk CS Assistant:

- Total chat/pesan.
- Chat hari ini.
- Unique users/leads.
- Total closing.
- Total handoff.
- Conversion rate sederhana.
- Top active users.
- Error/retry WA jika tersedia.

Metric CRM seperti drop-off per pipeline, lead scoring, dan repeat order rate masuk fase lanjutan.

## Implementasi Bertahap

### Phase 1: Stabilize CS Assistant

- Pertahankan AI regression tests tetap hijau.
- Rapikan template produk/order/konsultasi.
- Pastikan health check AI dan WA Gateway mudah dipantau.
- Pastikan order form standar konsisten.
- Buat daftar handoff mudah dilihat admin.

### Phase 2: Admin Workflow Improvements

- Tambah ringkasan customer sederhana di chat detail.
- Tambah quick reply/template suggestions.
- Tambah notes admin per customer.
- Tambah filter chat: perlu dibalas, handoff, order, komplain.

### Phase 3: Follow-up Assistant

- Tambah reminder follow-up manual.
- Tambah template follow-up per kondisi.
- Tambah daftar customer yang perlu follow-up.
- Admin tetap approve/mengirim manual.

### Phase 4: CRM Foundation

- Tambah `lead_status` sederhana.
- Tambah audit trail perubahan status.
- Tambah pipeline view dasar.
- Tambah customer profile yang lebih lengkap.

### Phase 5: Sales Pipeline & Scale

- Pipeline lead lengkap.
- Lead scoring.
- Repeat order workflow.
- Integrasi payment/shipping.
- PostgreSQL, queue, monitoring, dan alert untuk scale.

## First Implementation Slice

Implementasi terdekat yang disarankan untuk target CS Assistant:

1. Tambah ringkasan customer di layar chat/admin.
2. Buat daftar handoff yang jelas.
3. Tambah notes admin per customer.
4. Tambah quick reply/template suggestion.
5. Tambah follow-up reminder manual sederhana.

Slice ini menjaga scope tetap realistis: membantu kerja CS harian dulu, baru naik ke CRM dan sales pipeline.
