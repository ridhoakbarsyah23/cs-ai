# Memory Per Customer

Modul ini dipakai untuk mengelola ingatan AI per customer berdasarkan nomor WhatsApp.

## Tujuan

- Menyimpan konteks penting customer agar AI tidak mulai dari nol setiap chat.
- Membantu CS melihat ringkasan customer, keluhan, keberatan, dan stage follow up.
- Menjadi fondasi untuk learning, scoring, handoff, dan training inbox pada phase berikutnya.

## Data Utama

Saat ini data aktif masih memakai database utama `admin_panel.db`:

- `customer_profiles`: profile JSON, summary, waktu dibuat, waktu update.
- `conversation_history`: riwayat pesan customer dan AI per nomor WhatsApp.

## Field Memory Awal

- `name`: nama customer.
- `age`: usia customer.
- `complaint`: keluhan utama.
- `follow_up_stage`: posisi follow up atau funnel.
- `objection`: keberatan customer.
- `customer_context`: catatan manual CS dan konteks penting.
- `summary`: ringkasan pendek untuk dibaca AI.

## Folder

- `data/`: cadangan data modular jika nanti memory dipisah dari SQLite utama.
- `exports/`: hasil export memory customer.
- `docs/`: catatan desain, aturan memory, dan SOP penggunaan.

## Endpoint Admin

- `GET /api/ai-system/memory/customers`: daftar customer yang punya profile/history.
- `GET /api/customer-profile/<user_number>`: detail profile customer.
- `POST /api/customer-profile/<user_number>`: update memory customer.
- `GET /api/conversation/history/<user_number>`: riwayat chat customer.
- `DELETE /api/customer-memory/<user_number>`: reset memory dan history customer.
