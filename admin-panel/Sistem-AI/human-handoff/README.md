# Human Handoff

Human Handoff adalah sub-tab Sistem AI untuk mengubah percakapan yang berisiko menjadi ticket kerja CS manusia.

## Tujuan

- Menangkap percakapan yang tidak aman jika dipaksa dijawab otomatis oleh AI.
- Membantu CS mengambil kasus sensitif seperti komplain, refund, pertanyaan medis, BPOM, efek samping, diabetes, obat dokter, atau risiko overclaim.
- Menyimpan status penanganan agar kasus tidak hilang di riwayat chat.


## Aturan Ticket

- Satu nomor WhatsApp hanya boleh punya satu ticket aktif (`open` atau `in_progress`).
- Jika ada beberapa chat dari nomor yang sama terkena trigger handoff, alasan handoff digabung ke ticket aktif yang sama.
- Setelah ticket `resolved` atau `canceled`, nomor tersebut bisa mendapat ticket baru jika ada kasus baru di kemudian hari.

## Status Ticket

- `open`: ticket baru dan belum diambil CS.
- `in_progress`: ticket sudah diambil oleh owner CS.
- `resolved`: ticket selesai ditangani.
- `canceled`: ticket tidak perlu ditangani manusia.

## Prioritas

- `high`: komplain, refund, bahaya, jantung, hamil, risk tinggi, atau isu sensitif berat.
- `medium`: diabetes, dokter, BPOM, alergi, efek samping, atau risk medium.
- `low`: perlu pantauan manusia tetapi tidak mendesak.

## Data

Data utama disimpan pada tabel SQLite `human_handoffs`.
Ticket dapat dibuat otomatis dari `conversation_logs` berdasarkan keyword sensitif dan hasil Conversation Scoring.

## Catatan Operasional

- Tombol aksi wajib memakai popup konfirmasi.
- Human Handoff bukan tempat menilai kualitas AI. Penilaian ada di Conversation Scoring.
- Human Handoff bukan bank ilmu. Materi pembelajaran tetap masuk ke Learning Bank dan Review & Approval.

## Pengaturan Trigger

Human Handoff punya panel pengaturan dari tombol gear di kanan atas tab. Trigger yang bisa diatur:

- Risk dari Conversation Scoring.
- Medium risk ikut masuk atau tidak.
- Keyword sensitif seperti komplain, refund, BPOM, dokter, diabetes, efek samping, dan sejenisnya.
- Follow-up customer yang belum closing setelah beberapa hari.
- Idle chat minimal dalam jam.
- Minimal jumlah chat sebelum nomor dianggap layak masuk FU.

## Follow Up Belum Closing

Human Handoff juga dipakai sebagai ticketing untuk nomor yang belum closing. Contoh: customer sudah chat, bertanya harga/promo/keluhan, tetapi setelah 2 hari belum ada kejelasan. Nomor tersebut bisa masuk sebagai ticket FU agar CS manusia mengejar follow-up.
