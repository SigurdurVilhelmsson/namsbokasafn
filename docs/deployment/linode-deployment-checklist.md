# Linode Deployment Checklist

Deploying the translation workflow server to `ritstjorn.namsbokasafn.is`

## Prerequisites

- [ ] Linode server with Ubuntu 22.04+ (or similar)
- [ ] SSH access configured
- [ ] Domain DNS access for namsbokasafn.is

---

## 1. DNS Configuration

- [ ] Add A record: `ritstjorn.namsbokasafn.is` → Linode IP
- [ ] Wait for DNS propagation (check with `dig ritstjorn.namsbokasafn.is`)

---

## 2. Server Setup

```bash
# SSH to Linode
ssh root@<linode-ip>

# Update system
apt update && apt upgrade -y

# Install Node.js: the major in the repo's .nvmrc (deploy.sh refuses any other)
curl -fsSL https://deb.nodesource.com/setup_26.x | bash -
apt install -y nodejs

# Install build essentials (for better-sqlite3)
apt install -y build-essential python3

# Install git
apt install -y git

# Create app user
useradd -m -s /bin/bash namsbokasafn
```

- [ ] System updated
- [ ] Node.js installed, on the major in `.nvmrc` (`node --version`)
- [ ] Build tools installed
- [ ] Git installed
- [ ] App user created

---

## 3. SSL with nginx + Certbot

nginx as reverse proxy with Let's Encrypt certificates via Certbot.

```bash
# Install nginx and certbot
apt install -y nginx certbot python3-certbot-nginx
```

Create `/etc/nginx/sites-available/ritstjorn`:
```nginx
server {
    server_name ritstjorn.namsbokasafn.is;

    location / {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
    }
}
```

```bash
# Enable site and get certificate
ln -s /etc/nginx/sites-available/ritstjorn /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
certbot --nginx -d ritstjorn.namsbokasafn.is
```

- [ ] nginx installed
- [ ] Site configuration created and enabled
- [ ] SSL certificate provisioned
- [ ] HTTPS working (after app is running)

---

## 4. Microsoft Entra ID (Azure AD) App Registration

Register at: https://entra.microsoft.com → App registrations → New registration

| Field | Value |
|-------|-------|
| Application name | `Ritstjórn Námsbókasafns` |
| Supported account types | Single tenant (your organization) |
| Redirect URI (Web) | `https://ritstjorn.namsbokasafn.is/api/auth/callback` |

After registration:
- [ ] Copy **Application (client) ID** → `MS_CLIENT_ID`
- [ ] Copy **Directory (tenant) ID** → `MS_TENANT_ID`
- [ ] Create client secret under Certificates & secrets → `MS_CLIENT_SECRET`

---

## 5. Clone Repository

```bash
# Switch to app user
su - namsbokasafn

# Clone repo
git clone https://github.com/SigurdurVilhelmsson/namsbokasafn-efni.git
cd namsbokasafn-efni/server

# Install dependencies
npm install
```

**Database notes:**
- SQLite database (`pipeline-output/sessions.db`) is created automatically on first server start
- Migrations run via the admin endpoint after first login (see below)
- The `pipeline-output/` directory is auto-created; it contains the DB and session uploads

```bash
# After starting the server and logging in as admin:
curl -X POST https://ritstjorn.namsbokasafn.is/api/admin/migrate \
  -H "Cookie: auth_token=<your-jwt>"
```

- [ ] Repo cloned
- [ ] Dependencies installed
- [ ] Database created (automatic on first start)
- [ ] Database migrations run (via admin endpoint after first login)

---

## 6. Environment Configuration

Create `<repo>/server/.env`:

```bash
# Server Configuration
PORT=3000
HOST=0.0.0.0
NODE_ENV=production
LOG_LEVEL=info

# Microsoft Entra ID (Azure AD)
MS_CLIENT_ID=<application-client-id>
MS_CLIENT_SECRET=<client-secret>
MS_TENANT_ID=<directory-tenant-id>

# JWT Configuration
JWT_SECRET=<generate-with: openssl rand -hex 32>
JWT_EXPIRY=24h

# Admin Users (Microsoft Entra username or object ID)
ADMIN_USERS=SigurdurVilhelmsson
```

Generate JWT secret:
```bash
openssl rand -hex 32
```

- [ ] .env file created
- [ ] Microsoft Entra ID credentials added
- [ ] JWT_SECRET generated
- [ ] ADMIN_USERS configured

---

## 7. Systemd Service

Create `/etc/systemd/system/ritstjorn.service` (as root):

```ini
[Unit]
Description=Ritstjorn Translation Workflow Server
After=network.target

[Service]
Type=simple
User=siggi
WorkingDirectory=<repo>/server
ExecStart=/usr/bin/node index.js
Restart=on-failure
RestartSec=10
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
```

```bash
# Enable and start
systemctl daemon-reload
systemctl enable ritstjorn
systemctl start ritstjorn

# Check status
systemctl status ritstjorn
journalctl -u ritstjorn -f
```

- [ ] Service file created
- [ ] Service enabled
- [ ] Service started
- [ ] Logs look healthy

---

## 8. Verify Deployment

- [ ] Visit https://ritstjorn.namsbokasafn.is
- [ ] Login with GitHub works
- [ ] Can create workflow session
- [ ] Can upload files
- [ ] Files appear in `pipeline-output/sessions/`

---

## 9. Backup Strategy

`pipeline-output/` holds two databases with different backup rules, and nothing else may copy either:

- `sessions.db`, the editorial database: backed up by `scripts/backup-db.sh` (local and encrypted off-box).
- `research.db`, the research file (with its `-wal` and `-shm`, `research-backups/` and `research-exports/`): backed up
  only by its own job, `scripts/research-backup.sh`, whose copies never live longer than 7 days. The consent text promises
  that (R2, `docs/decisions/2026-11-03-research-capture-consent-and-retention-rulings.md`); any other copy breaks it.

So:

- **Do not enable Linode Backups for this Linode.** A whole-disk image cannot leave one file out, so it would copy
  `research.db`. If they are on, no consent is collected until they are off (check G-1a).
- **No `tar`, `rsync` or other copy of `pipeline-output/`, of the repository, or of a home directory that holds it.** The
  jobs `scripts/install-cron.sh` prints are the backups. If some other runtime file needs a copy, leave the research file
  out: `tar --exclude='*research*' -czf <target> <source>`. G-1a reports such a line apart, under `excludedCopies`, for
  [USER] to judge that it really leaves out `research.db`, its `-wal` and `-shm`, `research-backups/` and
  `research-exports/`.
- Set both off-box remotes up as `docs/technical/backup-and-restore.md` says (the research one has its own bucket and its
  own passphrase, escrowed first), then install every line `scripts/install-cron.sh` prints.

- [ ] Linode Backups are off (Linode console, the Linode's Backups tab)
- [ ] Every cron line from `scripts/install-cron.sh` is installed (`crontab -l`)
- [ ] G-1a's crontab half reports no copy and every excluded copy is judged, run as root:
  `server/scripts/read-research-preconditions.js … --sections G-1a`

---

## 10. Updates Workflow

To deploy updates:

```bash
# SSH to server
ssh namsbokasafn@<linode-ip>

cd ~/repos/namsbokasafn-efni
git pull origin main
cd server
npm install  # if dependencies changed

# Restart service (as root)
sudo systemctl restart ritstjorn

# Run database migrations (if new ones were added)
# Log in as admin and trigger via the web UI or API:
curl -X POST https://ritstjorn.namsbokasafn.is/api/admin/migrate \
  -H "Cookie: auth_token=<your-jwt>"

# Verify service is healthy
sudo systemctl status ritstjorn
sudo journalctl -u ritstjorn -n 50
```

**Migration Notes:**
- Migrations live in `server/migrations/` numbered sequentially (001, 002, ...)
- Migrations 001-007 use `migrate()/rollback()` pattern (internal DB connection)
- Migrations 008+ use `up(db)/down(db)` pattern (DB instance passed in)
- The `POST /api/admin/migrate` endpoint handles both formats
- Migrations use `CREATE TABLE IF NOT EXISTS` / `ALTER TABLE` — safe to re-run
- Always check logs after running migrations: `journalctl -u ritstjorn -n 50`

- [ ] Update process documented/tested
- [ ] Migration process documented

---

## 11. Upgrading an Existing Deployment

When upgrading the server with new code (e.g., new features, DB schema changes):

```bash
# SSH to server
ssh namsbokasafn@<linode-ip>

# Backup the database first
cp ~/repos/namsbokasafn-efni/pipeline-output/sessions.db \
   ~/repos/namsbokasafn-efni/pipeline-output/sessions.db.$(date +%Y%m%d)

# Pull latest code
cd ~/repos/namsbokasafn-efni
git pull origin main

# Install any new dependencies
cd server
npm install

# Restart the service (as root)
sudo systemctl restart ritstjorn

# Verify service is healthy
sudo systemctl status ritstjorn
sudo journalctl -u ritstjorn -n 50
```

### Running Migrations

After restart, run database migrations via the admin endpoint:

```bash
curl -X POST https://ritstjorn.namsbokasafn.is/api/admin/migrate \
  -H "Cookie: auth_token=<your-jwt>"
```

The migration system handles both old-format (001-007: `migrate()/rollback()`) and new-format (008+: `up(db)/down(db)`) migrations automatically. All migrations are idempotent (safe to re-run).

### What migrations 008-009 add

| Migration | Tables Created |
|-----------|---------------|
| 008 | `segment_edits`, `module_reviews`, `segment_discussions` |
| 009 | Indexes and additional columns for review tracking |

### Verifying migrations

```bash
# Check that tables exist
sqlite3 ~/repos/namsbokasafn-efni/pipeline-output/sessions.db ".tables"
# Should list: segment_edits, module_reviews, segment_discussions (among others)
```

### Session cleanup

Session cleanup runs automatically on server start — it removes zombie and stale workflow sessions. No manual action needed.

- [ ] Database backed up
- [ ] Code pulled and dependencies installed
- [ ] Service restarted
- [ ] Migrations run
- [ ] Logs checked for errors

---

## Security Checklist

- [ ] Firewall configured (UFW: allow 22, 80, 443 only)
- [ ] SSH key auth only (disable password auth)
- [ ] .env file has restrictive permissions (`chmod 600`)
- [ ] No TEST_MODE in production
- [ ] GitHub org membership restricts access

```bash
# UFW setup
ufw allow OpenSSH
ufw allow 80
ufw allow 443
ufw enable
```

---

## Post-Deployment

- [ ] Test full workflow: create session → upload MT → review
- [ ] Bookmark server URL
- [ ] Document any issues encountered
