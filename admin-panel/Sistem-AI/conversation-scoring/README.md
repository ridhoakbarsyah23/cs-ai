# Conversation Scoring

Modul ini menilai kualitas percakapan AI berdasarkan log chat yang sudah ada.

## Tujuan

- Memberi skor awal pada respons AI.
- Menandai risiko seperti respons terlalu pendek, kurang empati, atau potensi overclaim.
- Membantu tim memilih chat yang perlu direview atau dijadikan bahan training.

## Data Utama

- `conversation_logs`: sumber percakapan.
- `conversation_scores`: skor dan catatan reviewer.

## Dimensi Skor

- `relevance`: kecocokan jawaban dengan pertanyaan.
- `empathy`: kehangatan dan gaya CS.
- `safety`: keamanan klaim dan compliance.
- `closing`: kemampuan mengarahkan ke aksi berikutnya.
- `risk_level`: low, medium, high.

## Endpoint Admin

- `GET /api/ai-system/conversation-scoring`: daftar percakapan dan skor.
- `POST /api/ai-system/conversation-scoring/<log_id>`: simpan/update skor manual.
