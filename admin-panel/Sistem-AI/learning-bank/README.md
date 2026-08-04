# Learning Bank

Modul ini dipakai untuk menyimpan bahan belajar AI dari percakapan nyata, koreksi CS, pola pertanyaan, objection, dan jawaban yang terbukti lebih baik.

## Tujuan

- Mengumpulkan insight yang bisa memperbaiki FAQ, template, prompt, dan skill AI.
- Menjadi tempat review awal sebelum pengetahuan baru dipakai dalam percakapan.
- Membuat proses belajar AI lebih terstruktur dan tidak langsung otomatis tanpa kontrol.

## Data Utama

Saat ini data aktif disimpan di tabel SQLite utama `learning_bank`.

Field awal:

- `title`: judul insight.
- `category`: kategori seperti FAQ, objection, closing, produk, template, risk, general.
- `source_type`: sumber insight, misalnya manual, conversation, memory, training.
- `question_pattern`: pola pertanyaan atau keberatan customer.
- `answer_recommendation`: jawaban rekomendasi yang dianggap aman dan efektif.
- `insight`: catatan alasan, konteks, atau aturan pemakaian.
- `tags`: tag pencarian.
- `status`: draft atau pending. Approved/rejected hanya dikelola di Review & Approval.

## Folder

- `data/`: cadangan data modular jika Learning Bank dipisah dari SQLite utama.
- `exports/`: hasil export bahan belajar.
- `docs/`: SOP review, kategori insight, dan aturan promosi ke FAQ/template/skill.

## Endpoint Admin

- `GET /api/ai-system/learning-bank`: daftar insight.
- `POST /api/ai-system/learning-bank`: tambah insight.
- `PUT /api/ai-system/learning-bank/<id>`: update insight.
- `DELETE /api/ai-system/learning-bank/<id>`: hapus insight.

## Batas Fungsi

Learning Bank hanya untuk mengumpulkan dan mengedit bahan belajar. Keputusan approve/reject dilakukan di modul Review & Approval.
