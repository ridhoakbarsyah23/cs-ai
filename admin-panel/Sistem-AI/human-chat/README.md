# Human Chat

Human Chat adalah sub-tab Sistem AI untuk CS membalas customer langsung dari dashboard.

## Sumber Chat

Human Chat menampilkan ticket Human Handoff dengan status `in_progress` atau Diambil CS.

## Alur Operasional

1. Ticket muncul di Human Handoff.
2. CS klik Ambil Tiket.
3. Ticket masuk ke Human Chat.
4. CS membaca history percakapan.
5. CS mengirim balasan manual lewat dashboard.
6. Setelah selesai, CS klik Selesai.

## Batasan Phase Awal

- Chat masuk masih berasal dari history yang tersimpan di database.
- Balasan CS dikirim melalui endpoint WA Gateway `/send-message`.
- Pause AI masih bersifat operasional berdasarkan ticket handoff yang sedang `in_progress`.
- Training dari chat bagus nanti bisa ditambahkan sebagai tombol kirim ke Learning Bank.
