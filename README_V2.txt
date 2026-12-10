# The Werewolf Lobby V2

## Urutan pemasangan
1. Backup project V1 terlebih dahulu.
2. Buka Supabase Dashboard > SQL Editor.
3. Jalankan seluruh `supabase_v2_migration.sql` pada project yang sudah menjalankan schema V1.
4. Ganti file website lama dengan `index.html`, `app.js`, dan `style.css` dari folder ini.
5. Pastikan `SUPABASE_URL` dan `SUPABASE_ANON_KEY` di `app.js` sesuai project Supabase.
6. Deploy ulang website, lalu lakukan playtest dengan beberapa browser/perangkat.

## Fitur V2
- Moderator melihat assignment role semua pemain setelah game dimulai.
- Pemain hanya dapat mengambil role miliknya melalui player token.
- Start dan Reset menggunakan pengacakan independen pemain dan role di database.
- Reset mempertahankan pemain/token, mengacak role baru, menghapus Night Notes lama, dan langsung melanjutkan game.
- End Session mengubah status menjadi ended; role tidak lagi dikirim ke pemain.
- Night Notes per nomor malam, autosave ke Supabase, moderator-only.

## Catatan
- SQL ini adalah MIGRATION untuk schema V1 yang sudah ada, bukan schema awal.
- `End Session` bersifat terminal. Untuk sesi baru, buat lobby baru.
- Jangan pernah memasukkan `service_role` key ke frontend. Gunakan publishable/anon key saja.
- Untuk penggunaan publik/kompetitif, pertimbangkan rate limiting dan autentikasi moderator tambahan. Token moderator saat ini adalah bearer secret yang disimpan di memori browser.
