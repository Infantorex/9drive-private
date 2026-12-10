# 9Drive Production Deployment Guide

This guide covers deploying your private **9Drive** ecosystem using:
- **Frontend:** Vercel (`frontend/`, Free Hobby tier)
- **Backend + Database + HTTPS:** Hostinger KVM 2 VPS running `docker-compose.prod.yml` (`mysql:8.4`, Express `backend`, and `caddy:2-alpine` with Let's Encrypt TLS)
- **API Domain:** Free DuckDNS subdomain (`https://<subdomain>.duckdns.org`)
- **Mobile Apps (Phase 4 & 5):** Capacitor Android & iOS apps connecting to `https://<subdomain>.duckdns.org`

---

## 1. How Everything Connects

```text
  [Web Browser] ──HTTPS──▶ Vercel (React/Vite SPA)
                               │
                               │ API calls (VITE_API_URL)
                               ▼
  [Android / iOS] ─HTTPS─▶ DuckDNS (<name>.duckdns.org)
                               │
                               ▼
                        Hostinger KVM 2 VPS
                    ┌─────────────────────────┐
                    │ Ports 80/443: Caddy 2   │ (Auto Let's Encrypt TLS, streaming proxy)
                    │        │                │
                    │        ▼ (internal net) │
                    │ Express Backend :4000   │ (Streams uploads to Drive/S3, no disk writes)
                    │        │                │
                    │        ▼ (internal net) │
                    │ MySQL 8.4 :3306         │ (Not exposed to internet; persisted volume)
                    └─────────────────────────┘
```

- **CORS & Security:** Express allows `FRONTEND_URL` (your Vercel URL), optional `CORS_ORIGINS`, and Capacitor origins (`capacitor://localhost`, `https://localhost`, `http://localhost`).
- **SPA Routing:** `frontend/vercel.json` rewrites all routes to `/index.html` so refreshing `/all-files`, `/settings`, `/google-auth`, or `/public/files/:token` works cleanly.
- **No Exposed DB:** MySQL `3306` is only reachable inside the private Docker network on the VPS.

---

## 2. Private GitHub Repository Setup

> Never push customizations or `.env` files to `https://github.com/zenhosta/9drive`.
> Keep `LICENSE` (Apache 2.0), `NOTICE`, and upstream attribution in `README.md`.

1. Create a **new private repository** on GitHub (e.g., `your-username/9drive-private`).
2. From `c:\9drive-main` in PowerShell, initialize Git and verify no `.env` secrets are staged:
   ```powershell
   git init -b main
   git status
   ```
   Confirm `.env`, `backend/.env`, and `frontend/.env.local` do **not** appear in `git status`.
   *(Also inspect `frontend/.env` before committing: if you do not use reCAPTCHA in production, set `VITE_RECAPTCHA_SITE_KEY=` empty in Vercel Dashboard Environment Variables.)*
3. Commit and push to your private repository:
   ```powershell
   git add .
   git commit -m "Initial private 9Drive setup with security hardening and deployment configs"
   git remote add origin https://github.com/<your-username>/<your-private-repo>.git
   git push -u origin main
   ```

---

## 3. DuckDNS Subdomain Setup (Free)

1. Go to [https://www.duckdns.org](https://www.duckdns.org) and sign in.
2. Create a subdomain (e.g., `my9drive` -> `my9drive.duckdns.org`).
3. Set its **Current IP** to your Hostinger VPS **public IPv4 address**.
4. Note your DuckDNS token if you want a cron job on the VPS to keep the IP updated (VPS IPs are normally static, so updating once in the DuckDNS dashboard is usually sufficient).

---

## 4. Hostinger KVM 2 VPS Setup (Backend + MySQL + Caddy HTTPS)

### 4.1 Initial Server Hardening (Ubuntu 24.04 LTS)
SSH into your VPS as `root` (or sudo user):
```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y ufw curl git ca-certificates

# Firewall: allow SSH, HTTP (ACME), HTTPS only — NEVER expose 3306 or 4000
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 443/udp
sudo ufw enable
```

### 4.2 Install Docker & Docker Compose Plugin
```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"
# Log out and log back in, then verify:
docker --version && docker compose version
```

### 4.3 Clone Private Repo & Configure Production `.env`
```bash
git clone https://github.com/<your-username>/<your-private-repo>.git ~/9drive
cd ~/9drive
cp deploy/.env.prod.example .env
chmod 600 .env
```
Generate strong random secrets (do not reuse local dev keys):
```bash
openssl rand -hex 32   # use one for JWT_ACCESS_SECRET
openssl rand -hex 32   # use a different one for TOKEN_ENCRYPTION_KEY
openssl rand -hex 16   # use for MYSQL_ROOT_PASSWORD
openssl rand -hex 16   # use another for MYSQL_PASSWORD
```
Edit `.env` (`nano .env`) and set:
- `API_DOMAIN=my9drive.duckdns.org`
- `ACME_EMAIL=your-email@example.com`
- `FRONTEND_URL=https://your-project.vercel.app` (update once Vercel gives your URL)
- `ALLOW_REGISTRATION=false`
- `GOOGLE_REDIRECT_URI=https://my9drive.duckdns.org/connected-accounts/google/callback`

### 4.4 Start Production Stack
```bash
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml ps
docker compose -f docker-compose.prod.yml logs -f caddy backend
```
Verify HTTPS & health endpoint from your local machine:
```powershell
Invoke-RestMethod https://my9drive.duckdns.org/health
```
Expected response: `status : ok`.

---

## 5. Automated MySQL Backups (VPS + Off-site)

1. Make the backup script executable and test it once:
   ```bash
   chmod +x ~/9drive/deploy/backup-mysql.sh
   cd ~/9drive && ./deploy/backup-mysql.sh
   ```
2. Schedule a daily 03:00 UTC backup via `crontab -e`:
   ```cron
   0 3 * * * /bin/bash /root/9drive/deploy/backup-mysql.sh >> /var/log/9drive-backup.log 2>&1
   ```
   *(Replace `/root/9drive` if cloned under a non-root user.)*
3. **Restore procedure (if ever needed):**
   ```bash
   gunzip -c backups/9drive-YYYYMMDD-HHMMSS.sql.gz | \
     docker compose -f docker-compose.prod.yml exec -T mysql \
     sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -u root "${MYSQL_DATABASE:-9drive}"'
   ```
4. **Off-site copy:** Periodically download `~/9drive/backups/*.sql.gz` to your PC with `scp` or sync encrypted copies off-VPS so backups survive VPS failure.

---

## 6. Vercel Frontend Deployment

1. Log into [Vercel](https://vercel.com) → **Add New Project** → import your **private** GitHub repository.
2. Set project build settings:
   - **Root Directory:** `frontend`
   - **Framework Preset:** `Vite`
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
3. Add **Environment Variables** in Vercel:
   - `VITE_API_URL` = `https://my9drive.duckdns.org` (no trailing slash)
   - `VITE_RECAPTCHA_SITE_KEY` = *(leave blank unless you configure matching `RECAPTCHA_SECRET_KEY` on the backend and register your Vercel domain in Google reCAPTCHA)*
4. Deploy and copy your assigned URL (e.g., `https://9drive-private.vercel.app`).
5. On the VPS, ensure `.env` has `FRONTEND_URL=https://9drive-private.vercel.app`, then restart backend:
   ```bash
   docker compose -f docker-compose.prod.yml up -d backend
   ```
6. Create your **first administrator account** securely (nobody else can claim it, even on an empty database):
   - **Recommended (Protected CLI on the VPS):** Leave `ADMIN_SETUP_TOKEN=` blank in `.env`, then run:
     ```bash
     docker compose -f docker-compose.prod.yml exec backend npm run admin:create
     ```
   - **Alternative (One-time Setup Token via UI):** Set a random 32+ character `ADMIN_SETUP_TOKEN` in `.env`, start the backend, open `https://9drive-private.vercel.app/register`, enter the `ADMIN_SETUP_TOKEN` to create the admin account, then clear `ADMIN_SETUP_TOKEN=` from `.env` (it stops working automatically as soon as 1 user exists anyway).

---

## 7. Google Cloud OAuth Setup (When Ready)

1. In [Google Cloud Console](https://console.cloud.google.com/), enable **Google Drive API**.
2. Configure **OAuth consent screen** (`drive`, `userinfo.email`, `userinfo.profile`) and add your Google accounts as **Test users** (or publish the app).
3. Create **OAuth client ID → Web application**:
   - **Authorized JavaScript origins:** `https://9drive-private.vercel.app`
   - **Authorized redirect URIs:** `https://my9drive.duckdns.org/connected-accounts/google/callback`
4. Enter Client ID, Client Secret, and Redirect URI inside **9Drive → Settings → Google OAuth Credentials** (stored AES-256-GCM encrypted in MySQL).
