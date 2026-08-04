# Skill System

Modul ini mengelola kemampuan khusus AI agar respons bisa disesuaikan dengan situasi customer.

## Tujuan

- Membagi kemampuan AI menjadi modul skill yang jelas.
- Menentukan kapan sebuah skill dipakai melalui trigger rules.
- Menjaga respons tetap konsisten lewat response rules dan guardrails.

## Data Utama

Saat ini data aktif disimpan di tabel SQLite utama `ai_skills`.

Field awal:

- `name`: nama skill.
- `skill_key`: kode unik skill.
- `category`: consultation, product, closing, complaint, follow_up, risk, general.
- `description`: fungsi skill.
- `trigger_rules`: intent/kondisi pemicu skill.
- `response_rules`: aturan cara menjawab.
- `guardrails`: batasan klaim dan kondisi eskalasi.
- `example_response`: contoh jawaban ideal.
- `priority`: prioritas eksekusi.
- `active`: status aktif/nonaktif.

## Folder

- `data/`: cadangan konfigurasi skill jika nanti dipisah dari SQLite utama.
- `exports/`: hasil export skill.
- `docs/`: SOP desain skill, trigger, guardrails, dan contoh respons.

## Endpoint Admin

- `GET /api/ai-system/skills`: daftar skill.
- `POST /api/ai-system/skills`: tambah skill.
- `PUT /api/ai-system/skills/<id>`: update skill.
- `DELETE /api/ai-system/skills/<id>`: hapus skill.
