# Closingin AI by MJO Labs Sukumba

Closingin AI adalah sistem customer service otomatis untuk brand Sukumba. Repository ini menggabungkan admin panel, AI service, dan WhatsApp gateway agar percakapan customer di WhatsApp bisa ditangani otomatis, sementara tim admin tetap bisa mengelola produk, FAQ, testimoni, order, bukti transfer, ongkir, template CS, human handoff, dan konfigurasi AI dari dashboard.

## Ringkasan Service

| Service | Folder | Port lokal | Teknologi | Fungsi utama |
| --- | --- | ---: | --- | --- |
| Admin Panel | `admin-panel/` | `9101` | Flask, SQLite | Dashboard admin, katalog, order, payment proof, ongkir, analytics, chat history, Telegram, proxy WA/AI |
| AI Service | `ai-service/` | `6001` | Flask, Waitress | Orkestrasi jawaban AI, deteksi intent, konsultasi, order flow, parsing closing, notifikasi order |
| WA Gateway | `wa-gateway/` | `8001` | Node.js, Express, Baileys | Koneksi WhatsApp, QR login, inbound/outbound message, recovery pending reply, handoff ke AI |

Data persisten utama memakai SQLite dan file lokal di `data/`. Saat memakai Docker, folder ini di-bind ke container supaya rebuild tidak menghapus database dan session WhatsApp.

## Fitur Utama

- Dashboard admin dengan login password.
- Manajemen produk, FAQ, testimoni, template CS, dan setting operasional.
- Test AI langsung dari admin panel.
- Integrasi WhatsApp via Baileys dengan QR, reconnect, reset session, dan health check.
- AI chat dengan customer memory, conversation history, state order, konsultasi, dan reply safety.
- Deteksi intent untuk produk, harga, order, status pesanan, konsultasi, komplain, payment proof, dan eskalasi ke admin.
- Order flow WhatsApp dengan penyimpanan ke database.
- Upload dan pencocokan bukti transfer.
- Ongkir manual, import, bulk generate, dan integrasi RajaOngkir/Komerce.
- Parsing closing manual/bulk dan export data.
- Analytics, lead tracking, log percakapan, developer ticket, learning bank, review approval, conversation scoring, dan human handoff.
- Integrasi Telegram untuk notifikasi/order alert.
- Proteksi endpoint internal memakai `INTERNAL_API_KEY`.

## Arsitektur Singkat

Alur percakapan WhatsApp:

```text
Customer WhatsApp
  -> WA Gateway (Baileys)
  -> Admin Panel API untuk data publik, history, profile, order, ongkir
  -> AI Service untuk intent, konsultasi, dan jawaban
  -> WA Gateway mengirim balasan ke customer
```

Alur dashboard:

```text
Admin Browser
  -> Admin Panel
  -> SQLite database di data/admin_panel.db
  -> WA Gateway untuk status/kirim pesan/QR
  -> AI Service untuk test chat dan parsing closing
```

## Struktur Folder

```text
.
|-- admin-panel/
|   |-- app.py
|   |-- admin_core/
|   |-- routes/
|   |-- static/
|   |-- templates/
|   `-- requirements.txt
|-- ai-service/
|   |-- ai_service_v2.py
|   |-- sukumba_core/
|   |-- tests/
|   `-- requirements.txt
|-- wa-gateway/
|   |-- index.js
|   |-- src/
|   |-- scripts/
|   `-- package.json
|-- docs/
|-- tools/
|-- data/                    # lokal/ignored, dibuat saat runtime
|-- docker-compose.yml
|-- Makefile
`-- README.md
```

File `admin-panel/static/data/regions-id.json` dipakai frontend ongkir. Jangan hapus file ini walaupun aturan `.gitignore` memiliki pola `data/`.

## Prasyarat

Untuk mode Docker:

- Docker Desktop
- Docker Compose

Untuk mode manual:

- Python 3.11+
- Node.js 22 atau versi kompatibel dengan dependency Baileys
- npm
- API key LLM jika fitur AI ingin memakai provider eksternal

## Setup Cepat dengan Docker

1. Buat file environment dari contoh:

```powershell
Copy-Item admin-panel\.env.example admin-panel\.env
Copy-Item ai-service\.env.example ai-service\.env
Copy-Item wa-gateway\.env.example wa-gateway\.env
```

2. Isi variable penting di masing-masing `.env`.

Nilai `INTERNAL_API_KEY` harus sama di semua service:

```env
INTERNAL_API_KEY=isi_key_rahasia_yang_sama
```

Minimal nilai yang biasanya perlu diganti:

```env
SECRET_KEY=isi_random_secret_minimal_32_karakter
ADMIN_PASSWORD=password_login_admin
INTERNAL_API_KEY=isi_key_rahasia_yang_sama
GROQ_API_KEY=isi_api_key_groq
ADMIN_WA=628xxxxxxxxxx
```

3. Build dan jalankan service:

```powershell
docker compose up --build
```

4. Buka dashboard:

```text
http://localhost:9101
```

Login memakai password dari `ADMIN_PASSWORD`.

5. Scan QR WhatsApp dari menu WhatsApp di admin panel.

## URL Lokal

| Service | URL |
| --- | --- |
| Admin Panel | `http://localhost:9101` |
| Admin Panel Health | `http://localhost:9101/health` |
| AI Service Health | `http://localhost:6001/health` |
| WA Gateway Health | `http://localhost:8001/health` |
| WA Gateway Status | `http://localhost:8001/wa-status` |

Di dalam Docker network, service saling memanggil memakai nama container:

```text
http://admin-panel-docker:9101
http://ai-service-docker:6001
http://wa-gateway-docker:8001
```

## Konfigurasi Environment

### `admin-panel/.env`

| Variable | Wajib | Keterangan |
| --- | --- | --- |
| `SECRET_KEY` | Ya | Secret Flask session. Pakai string random panjang. |
| `ADMIN_PASSWORD` | Ya | Password login admin panel. |
| `INTERNAL_API_KEY` | Ya | Key internal antar service. Harus sama di semua service. |
| `ALLOW_INTERNAL_AUTH_IP_BYPASS` | Tidak | Set `1` hanya untuk dev lokal yang benar-benar dipercaya. |
| `DB_PATH` | Ya | Path SQLite. Docker: `/app/data/admin_panel.db`. Manual: `../data/admin_panel.db`. |
| `AI_URL` | Ya | URL AI service. Docker: `http://ai-service-docker:6001`. |
| `WA_GATEWAY_URL` | Ya | URL WA gateway. Docker: `http://wa-gateway-docker:8001`. |
| `ADMIN_WA` | Disarankan | Nomor admin format Indonesia, contoh `62812...`. |
| `TELEGRAM_BOT_TOKEN` | Tidak | Token bot Telegram. |
| `TELEGRAM_CHAT_ID` | Tidak | Chat ID target notifikasi. |
| `RAJAONGKIR_API_KEY` / `KOMERCE_API_KEY` | Tidak | Key ongkir. Isi sesuai provider yang dipakai. |
| `RAJAONGKIR_MODE` | Tidak | Default `komerce`. |
| `RAJAONGKIR_ORIGIN_ID_*` | Tidak | Origin ID gudang Bogor, Medan, Makassar, Surabaya. |
| `RAJAONGKIR_DEFAULT_WEIGHT` | Tidak | Berat default gram. |
| `RAJAONGKIR_DEFAULT_COURIER` | Tidak | Kurir default. |
| `SHIPPING_MARKUP` | Tidak | Markup ongkir. |
| `COD_FEE_RATE` | Tidak | Persentase fee COD. |
| `COD_FEE_ROUNDING` | Tidak | Pembulatan fee COD. |

### `ai-service/.env`

| Variable | Wajib | Keterangan |
| --- | --- | --- |
| `INTERNAL_API_KEY` | Ya | Key internal antar service. |
| `ALLOW_INTERNAL_AUTH_IP_BYPASS` | Tidak | Set `1` hanya untuk dev lokal yang benar-benar dipercaya. |
| `ADMIN_URL` | Ya | URL admin panel. Docker: `http://admin-panel-docker:9101`. |
| `WA_GATEWAY_URL` | Tidak | URL WA gateway untuk kebutuhan notifikasi. |
| `GROQ_API_KEY` | Ya untuk AI eksternal | API key Groq. |
| `LLM_API_KEY` | Opsional | Key provider LLM generik. Jika kosong, kode mencoba `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, lalu `GROQ_API_KEY`. |
| `LLM_API_URL` | Ya untuk AI eksternal | Endpoint chat completion. Default contoh memakai Groq-compatible endpoint. |
| `LLM_MODEL` | Ya untuk AI eksternal | Model LLM, contoh `llama-3.3-70b-versatile`. |
| `TELEGRAM_BOT_TOKEN` | Tidak | Token bot Telegram. |
| `TELEGRAM_CHAT_ID` | Tidak | Chat ID target notifikasi. |
| `DEFAULT_SHIPPING_COURIER` | Tidak | Default kurir fallback AI. |
| `DEFAULT_SHIPPING_SERVICE` | Tidak | Default layanan ongkir fallback AI. |
| `DEFAULT_SHIPPING_WEIGHT` | Tidak | Default berat fallback AI. |
| `DEFAULT_PRODUCT_SUBTOTAL` | Tidak | Default subtotal fallback AI. |

### `wa-gateway/.env`

| Variable | Wajib | Keterangan |
| --- | --- | --- |
| `INTERNAL_API_KEY` | Ya | Key internal antar service. |
| `ADMIN_URL` | Ya | URL admin panel. Docker: `http://admin-panel-docker:9101`. |
| `AI_URL` | Ya | URL AI service. Docker: `http://ai-service-docker:6001`. |
| `WA_GATEWAY_PORT` | Ya | Port HTTP gateway, default `8001`. |
| `ADMIN_WA` | Disarankan | Nomor admin untuk escalation/notifikasi. |
| `EXPECTED_WA_NUMBER` | Tidak | Nomor WA yang diharapkan, untuk validasi session. |
| `MAX_HISTORY` | Tidak | Jumlah riwayat chat yang dikirim ke AI. |
| `PAYMENT_INFO_FALLBACK` | Tidak | Info pembayaran fallback jika setting dashboard tidak tersedia. |
| `WA_CONNECT_WATCHDOG_MS` | Tidak | Timeout watchdog koneksi WA. |
| `WA_RECONNECT_BACKOFF_MS` | Tidak | Daftar backoff reconnect, dipisah koma. |
| `WA_QR_TIMEOUT_MS` | Tidak | Timeout QR login. |
| `WA_PENDING_INBOUND_FILE` | Tidak | File recovery inbound reply pending. Docker: `/app/data/pending_inbound_replies.json`. |
| `WA_PENDING_INBOUND_TTL_MS` | Tidak | TTL pending inbound. |
| `WA_PENDING_INBOUND_MAX_ATTEMPTS` | Tidak | Maksimum retry pending inbound. |
| `TELEGRAM_BOT_TOKEN` | Tidak | Token bot Telegram untuk alert gateway. |
| `TELEGRAM_CHAT_ID` | Tidak | Chat ID target alert gateway. |

## Menjalankan Manual Tanpa Docker

Gunakan mode ini untuk development source langsung. Jalankan setiap service di terminal terpisah.

### Admin Panel

```powershell
cd admin-panel
python -m venv venv
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
python app.py
```

Untuk manual mode, sesuaikan:

```env
DB_PATH=../data/admin_panel.db
AI_URL=http://localhost:6001
WA_GATEWAY_URL=http://localhost:8001
```

### AI Service

```powershell
cd ai-service
python -m venv venv
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
python ai_service_v2.py
```

Untuk manual mode, sesuaikan:

```env
ADMIN_URL=http://localhost:9101
WA_GATEWAY_URL=http://localhost:8001
```

### WA Gateway

```powershell
cd wa-gateway
npm install
Copy-Item .env.example .env
node index.js
```

Untuk manual mode, sesuaikan:

```env
ADMIN_URL=http://localhost:9101
AI_URL=http://localhost:6001
```

## Endpoint Penting

Endpoint internal AI dan WA gateway memakai header berikut saat `INTERNAL_API_KEY` diisi:

```http
X-Internal-Key: isi_key_rahasia_yang_sama
```

### Admin Panel

| Method | Endpoint | Fungsi |
| --- | --- | --- |
| `GET` | `/` | Dashboard admin |
| `GET/POST` | `/login` | Login admin |
| `GET` | `/health` | Health check admin panel |
| `GET/POST` | `/api/settings` | Ambil/simpan setting |
| `GET/POST` | `/api/products` | List/tambah produk |
| `GET/POST` | `/api/faqs` | List/tambah FAQ |
| `GET/POST` | `/api/testimonials` | List/tambah testimoni |
| `GET/POST` | `/api/cs-templates` | List/tambah template CS |
| `GET` | `/api/public/products` | Data produk untuk gateway/AI |
| `GET` | `/api/public/faqs` | Data FAQ untuk gateway/AI |
| `GET` | `/api/public/testimonials` | Data testimoni untuk gateway/AI |
| `GET` | `/api/wa/status` | Status koneksi WhatsApp via proxy admin |
| `GET` | `/api/wa/qr` | QR WhatsApp via proxy admin |
| `POST` | `/api/wa/reconnect` | Reconnect WhatsApp via proxy admin |
| `POST` | `/api/wa/reset-session` | Reset session WhatsApp via proxy admin |
| `POST` | `/api/chat-proxy` | Test chat ke AI service |
| `GET/POST` | `/api/orders` | List/tambah order |
| `GET` | `/api/orders/export` | Export order |
| `GET/POST` | `/api/payment-proofs` | List/upload bukti transfer |
| `GET` | `/api/payment-proofs/export` | Export bukti transfer |
| `GET/POST` | `/api/shipping-rates` | List/tambah ongkir manual |
| `POST` | `/api/calculate-shipping` | Hitung ongkir |
| `GET` | `/api/analytics` | Ringkasan analytics |
| `GET` | `/api/logs` | Log percakapan |
| `GET/POST` | `/api/closings` | List/tambah closing |
| `GET` | `/api/closings/export` | Export closing |
| `POST` | `/api/parse-manual` | Parse satu closing |
| `POST` | `/api/parse-bulk` | Parse banyak closing |
| `GET/POST` | `/api/telegram-users` | Kelola user Telegram |
| `GET/POST` | `/api/ai-system/learning-bank` | Kelola learning bank |
| `GET/POST` | `/api/ai-system/skills` | Kelola AI skills |
| `GET` | `/api/ai-system/human-handoff` | List human handoff |
| `GET` | `/api/ai-system/knowledge-context` | Knowledge context untuk gateway |

### AI Service

| Method | Endpoint | Fungsi |
| --- | --- | --- |
| `POST` | `/ai-chat` | Generate jawaban AI untuk chat customer |
| `POST` | `/detect-intent` | Deteksi intent pesan |
| `POST` | `/parse-closing` | Parse closing menjadi JSON |
| `POST` | `/parse-bulk` | Parse banyak closing |
| `POST` | `/notify-order` | Kirim notifikasi order |
| `GET` | `/health` | Health check service |

### WA Gateway

| Method | Endpoint | Fungsi |
| --- | --- | --- |
| `POST` | `/send-message` | Kirim pesan WhatsApp |
| `GET` | `/wa-status` | Status koneksi WhatsApp |
| `GET` | `/wa-qr` | Ambil QR login |
| `POST` | `/wa-disconnect` | Disconnect WhatsApp |
| `POST` | `/wa-reconnect` | Reconnect WhatsApp |
| `POST` | `/wa-reset-session` | Reset session WhatsApp |
| `GET` | `/health` | Health check gateway |

## Data Persisten

| Path | Fungsi | Catatan Git |
| --- | --- | --- |
| `data/admin_panel.db` | Database SQLite utama | Ignored, jangan commit |
| `data/order_sessions.json` | Session order aktif WA gateway | Ignored |
| `data/auth_info_baileys/` | Session login WhatsApp | Ignored, perlakukan seperti credential |
| `data/pending_inbound_replies.json` | Recovery pesan inbound pending | Ignored |
| `admin-panel/static/uploads/` | Upload produk/media/testimoni | Sebagian bisa runtime data |
| `admin-panel/static/uploads/payment_proofs/` | Bukti transfer customer | Ignored, jangan commit |
| `admin-panel/static/data/regions-id.json` | Dataset wilayah untuk ongkir frontend | Runtime penting |

Admin panel membuat dan memigrasikan tabel saat start melalui `init_db()`.

Tabel utama meliputi:

- `settings`
- `products`
- `faqs`
- `testimonials`
- `cs_templates`
- `conversation_logs`
- `conversation_history`
- `customer_profiles`
- `orders`
- `payment_proofs`
- `shipping_rates`
- `closings`
- `telegram_users`
- `developer_tickets`
- `developer_ticket_threads`
- `developer_ticket_logs`
- `leads`
- `lead_events`
- `conversation_scores`
- `learning_bank`
- `ai_skills`
- `human_handoffs`

## Test dan Validasi

Jalankan test AI service lewat Docker dari root repository:

```powershell
make test-ai
```

Jalankan subset test AI:

```powershell
make test-ai AI_SERVICE_PATTERN=test_service_routes.py
```

Jalankan test admin panel:

```powershell
make test-admin
```

Jalankan test WA gateway:

```powershell
cd wa-gateway
npm test
```

Health check manual:

```powershell
Invoke-RestMethod http://localhost:9101/health
Invoke-RestMethod http://localhost:6001/health
Invoke-RestMethod http://localhost:8001/health
```

## Perintah Docker

Build dan jalankan:

```powershell
docker compose up --build
```

Jalankan di background:

```powershell
docker compose up -d --build
```

Lihat log semua service:

```powershell
docker compose logs -f
```

Lihat log satu service:

```powershell
docker compose logs -f admin-panel-docker
docker compose logs -f ai-service-docker
docker compose logs -f wa-gateway-docker
```

Restart:

```powershell
docker compose restart
```

Stop:

```powershell
docker compose down
```

## Menambahkan Testimoni dari File

Jika file testimoni sudah ada di `admin-panel/static/uploads/testimoni/`, daftarkan ke database dengan:

```powershell
python tools\register_testimonials.py
```

Script ini menambahkan file gambar/video ke tabel `testimonials` di `data/admin_panel.db`.

## Operasional WhatsApp

1. Jalankan semua service.
2. Buka `http://localhost:9101`.
3. Masuk ke menu WhatsApp.
4. Jika status `waiting_scan`, scan QR dari aplikasi WhatsApp.
5. Jika koneksi bermasalah, gunakan tombol reconnect dari dashboard atau panggil endpoint:

```powershell
Invoke-RestMethod -Method Post http://localhost:8001/wa-reconnect -Headers @{ "X-Internal-Key" = "isi_key_rahasia_yang_sama" }
```

Session WhatsApp tersimpan di `data/auth_info_baileys/`. Untuk login ulang dari nol, matikan service lalu reset session dari endpoint/dashboard atau hapus folder session setelah data penting diamankan.

## Troubleshooting

### Admin panel tidak bisa login

- Pastikan `ADMIN_PASSWORD` di `admin-panel/.env` sudah benar.
- Restart service setelah mengubah `.env`.

```powershell
docker compose restart admin-panel-docker
```

### AI tidak menjawab atau fallback terus

- Pastikan `GROQ_API_KEY`, `LLM_API_KEY`, atau provider key lain sudah diisi.
- Pastikan `LLM_API_URL` dan `LLM_MODEL` sesuai provider.
- Cek health dan log AI service.

```powershell
Invoke-RestMethod http://localhost:6001/health
docker compose logs -f ai-service-docker
```

### API antar service unauthorized

- Pastikan `INTERNAL_API_KEY` sama persis di `admin-panel/.env`, `ai-service/.env`, dan `wa-gateway/.env`.
- Restart semua service setelah perubahan.

```powershell
docker compose restart
```

### WhatsApp tidak terkoneksi

- Cek status gateway.
- Reconnect atau reset session jika perlu.

```powershell
Invoke-RestMethod http://localhost:8001/health
Invoke-RestMethod -Method Post http://localhost:8001/wa-reconnect -Headers @{ "X-Internal-Key" = "isi_key_rahasia_yang_sama" }
```

Jika tetap gagal, matikan service, backup data penting, hapus `data/auth_info_baileys/`, lalu jalankan ulang dan scan QR baru.

### Ongkir tidak muncul

- Pastikan `admin-panel/static/data/regions-id.json` ada.
- Jika memakai RajaOngkir/Komerce, isi API key dan origin ID di `admin-panel/.env`.
- Cek endpoint status:

```powershell
Invoke-RestMethod http://localhost:9101/api/rajaongkir/status
```

### Database SQLite bermasalah di Docker Desktop Windows

Project ini memakai SQLite. Pada bind mount Windows/OneDrive, mode WAL bisa bermasalah. Admin panel sudah mengatur `PRAGMA journal_mode = DELETE` agar lebih stabil.

Jika database tetap bermasalah:

- Pastikan folder `data/` bisa ditulis.
- Hindari menjalankan beberapa instance admin panel yang memakai DB sama.
- Backup `data/admin_panel.db`, lalu restart container.

### Port sudah dipakai

Default port:

- Admin Panel: `9101`
- AI Service: `6001`
- WA Gateway: `8001`

Jika bentrok, ubah mapping port host di `docker-compose.yml`, misalnya:

```yaml
ports:
  - "9102:9101"
```

## Catatan Keamanan

- Jangan commit `.env`, database, log, session WhatsApp, atau payment proof customer.
- Gunakan `SECRET_KEY`, `ADMIN_PASSWORD`, dan `INTERNAL_API_KEY` yang kuat.
- Jangan membuka AI service dan WA gateway langsung ke publik tanpa auth, firewall, dan reverse proxy yang benar.
- Perlakukan `data/auth_info_baileys/` seperti credential karena berisi session WhatsApp.
- Backup `data/admin_panel.db` secara berkala.
- Sebelum release, cek `git status --short --untracked-files=all` dan pastikan artifact customer seperti `admin-panel/static/uploads/payment_proofs/` tidak ikut staged.

## Checklist Deploy

- [ ] `admin-panel/.env` sudah dibuat dan diisi.
- [ ] `ai-service/.env` sudah dibuat dan diisi.
- [ ] `wa-gateway/.env` sudah dibuat dan diisi.
- [ ] `INTERNAL_API_KEY` sama di semua service.
- [ ] `ADMIN_PASSWORD` dan `SECRET_KEY` sudah diganti.
- [ ] Provider key AI sudah diisi jika AI eksternal dipakai.
- [ ] `ADMIN_WA` memakai format `628...`.
- [ ] Konfigurasi ongkir sudah diisi jika fitur ongkir dipakai.
- [ ] `docker compose up --build` sukses.
- [ ] Admin panel bisa dibuka di `http://localhost:9101`.
- [ ] Health check admin, AI, dan WA gateway sukses.
- [ ] QR WhatsApp berhasil discan.
- [ ] Test chat dari admin panel berhasil.
- [ ] Order flow, payment proof, ongkir, dan notifikasi diuji sesuai kebutuhan produksi.

## Dokumen Tambahan

- `docs/prd-cs-assistant.md`
- `docs/customer-lifecycle-roadmap.md`
- `docs/ai-response-audit-checklist.md`
- `admin-panel/Sistem-AI/*/README.md`
