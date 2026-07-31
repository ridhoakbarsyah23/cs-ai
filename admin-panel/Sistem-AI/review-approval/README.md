# Review & Approval

Modul ini dipakai untuk memvalidasi hasil belajar AI sebelum dipakai lebih jauh oleh knowledge base, FAQ, template, prompt, atau skill.

## Tujuan

- Mencegah AI otomatis belajar hal yang salah atau berisiko.
- Memberi kontrol manusia pada insight dari Learning Bank.
- Menyimpan catatan reviewer saat item di-approve atau di-reject.

## Data Utama

Saat ini Review & Approval memakai data dari tabel `learning_bank`.

Field review awal:

- `status`: pending, approved, rejected.
- `review_note`: catatan reviewer.
- `reviewed_at`: waktu approve/reject.

## Folder

- `data/`: cadangan data review modular.
- `exports/`: export riwayat approval.
- `docs/`: SOP approval, kriteria reject, dan aturan eskalasi.

## Endpoint Admin

- `GET /api/ai-system/review-approval`: daftar item review.
- `PUT /api/ai-system/review-approval/<id>`: update status review.
