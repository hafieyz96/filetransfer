# Status HD bot (WhatsApp video enhancer)

Droplet: `139.59.234.240`, kod di `/opt/status-bot`.

## Deploy ke droplet
Auto-deploy: setiap `git push` ke `main` mencetuskan `.github/workflows/deploy.yml`, yang SSH ke droplet dan
menjalankan `ft-deploy` (`deploy/ft-deploy.sh`). Skrip itu tarik `main`, semak sintaks, `npm ci` kalau
`package*.json` berubah, `pm2 restart status-bot` kalau kod server berubah (fail HTML sahaja tak perlu restart),
sahkan `/health`, dan patah balik ke versi sebelum ini kalau gagal. Log di `/var/log/ft-deploy.log` pada server.

Pasang sekali sahaja:
1. Server: `/opt/status-bot` mesti git checkout bagi `origin/main`. Salin `deploy/ft-deploy.sh` ke `/usr/local/bin/ft-deploy` (`chmod 755`).
2. Jana kunci khas: `ssh-keygen -t ed25519 -N "" -C ft-deploy-github -f ft-deploy`. Letak kunci awam dalam
   `/root/.ssh/authorized_keys` dengan awalan `restrict,command="/usr/local/bin/ft-deploy" `, supaya kunci ini hanya boleh jalankan skrip itu.
3. GitHub, Settings > Secrets and variables > Actions: `DEPLOY_KEY` (kunci peribadi), `DEPLOY_HOST` (IP droplet),
   `DEPLOY_KNOWN_HOSTS` (output `ssh-keyscan -t ed25519 <IP>`, sahkan cap jarinya dengan `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` di server).

Fail yang diedit terus di server (tracked) tak akan ditimpa; deploy berhenti dan tulis log.
Salin `.env.example` ke `.env` di server dan isi nilai (`.env` tak masuk git).

## PM2
```bash
npm i -g pm2
pm2 start ecosystem.config.js && pm2 save && pm2 startup
```

## Akaun SnapOrder (`/filetransfer`)
Setiap orang log masuk dengan username dan password sendiri. Pengguna hanya nampak session dan rekod dia; master admin nampak
semua, urus akaun dan lihat log aktiviti di `/filetransfer/admin`. Setting (nama checker, department, checklist) dikongsi semua.
Bar "Storage used" kira gambar semua orang, satu warna setiap pengguna; hanya master admin nampak nama (tooltip).

Dashboard dan export Excel ada pilihan **Myself** atau **All**. **All** (rekod semua orang) terbuka kepada setiap pengguna
untuk dilihat dan dimuat turun, tapi bukan diubah; fail Excelnya satu sheet setiap bulan campur sheet `DASHBOARD` dan `STATISTIC` (satu carta setiap bulan).
"Items" di dashboard = bilangan rekod, dipecahkan ikut lajur **Checked by**. Rekod baru terisi username pemilik session
(master admin: kosong); boleh ditukar kalau orang lain yang check.

- Kali pertama, page akan tunjuk **Set up accounts**: perlukan `ACCESS_PIN` dari `.env`, dan semua data lama jadi milik pengguna pertama.
  Buat terus selepas deploy.
- Data akaun dalam `data/filetransfer/app.db` (SQLite terbina dalam Node, perlu Node 22.13+). Password disimpan sebagai hash scrypt.
- Lupa password master admin: padam `app.db*`, restart, dan set up semula. Semua data akan diserahkan kepada pengguna pertama yang baru.

## HTTPS untuk test (Cloudflare Tunnel, tanpa domain)
```bash
cloudflared tunnel --url http://localhost:3000
```
Guna URL `https://xxxx.trycloudflare.com/webhook` di Meta (Callback URL) dengan `VERIFY_TOKEN` dari `.env`.
Bila ada domain: Nginx + Let's Encrypt, dan tutup port 3000 di UFW.

## Meta
App Dashboard > WhatsApp > Configuration: set Callback URL + Verify token, subscribe field `messages`.
Isi `WHATSAPP_TOKEN`, `PHONE_NUMBER_ID`, `APP_SECRET` dalam `.env`.

## Nota
- Video yang dirakam dalam page (Kamera Session) dihantar dalam potongan 5MB sebab Cloudflare hadkan saiz request. Maksimum 500MB satu video
  (`MAX_VIDEO_MB` dalam `.env`), dan server sentiasa tinggalkan 500MB ruang disk kosong (`DISK_RESERVE_MB`).
- 512MB RAM tipis untuk ffmpeg; resize ke 1GB disyorkan (atau tambah swap).
- Tier bayar (AI): gantikan `enhanceFree` dalam `lib/enhance.js`.
