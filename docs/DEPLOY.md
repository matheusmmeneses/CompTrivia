# Going live

> Step-by-step launch guide (Portuguese), from buying the domain to the first backup restore: **[LANCAMENTO.md](LANCAMENTO.md)**.

No code changes are needed — only configuration. See `.env.example`, section **DOMAIN**.

1. **Host** the app on a server with a persistent disk (VPS, Railway, Fly.io, Render with a disk…):
   ```bash
   npm ci && npm run build && npm start      # Node 22.13+
   ```
2. **Environment** on the host:
   | Variable | Value |
   | --- | --- |
   | `PUBLIC_URL` | `https://your-domain.com` (no trailing slash) |
   | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | from Google Cloud (optional: without them, username + password still works) |
   | `COMPTRIVIA_DB` | path on the persistent disk, if not `.data/comptrivia.db` |
   | `FEEDBACK_WEBHOOK_URL` | optional Discord or Slack webhook: each suggestion from the **Suggestions** tab is posted there (they are always saved in the database; read them with `npm run db -- feedback`) |
   | `CREATOR_GOOGLE_SUB` | your Google account id: shows the **Game Creator** badge on your account (same value as in your `.env.local`) |
   | `TRUST_PROXY` | leave unset behind a reverse proxy that appends the client IP to `X-Forwarded-For` (Nginx, Caddy, most PaaS); set to `0` if the app is exposed directly, so rate limits can't be dodged with a forged header |
3. **Google Cloud Console** → APIs & Services → Credentials → your OAuth client:
   - Authorized JavaScript origins: `https://your-domain.com`
   - Authorized redirect URIs: `https://your-domain.com/api/auth/google/callback`
   - Publish the OAuth consent screen (out of *Testing*) so anyone can sign in.
4. **Questions**: they live in a private repository, checked out as `data/` next to the code
   (`git clone <private-data-repo> data`). Without it the game only has the demo questions
   of `data-sample/`. `data/schedule.json` must cover the year.
5. **HTTPS only**: in production the app sends HSTS, so serve it over HTTPS.
6. **Backups**: set them up before the first player arrives. See [Backups](#backups) below.

Editions open every day at 00:00 GMT starting 2027-01-01.

## Pre-flight checklist

Run these on your machine before the first deploy:

```bash
npm ci
npm run typecheck && npm test && npm run test:py   # all green
npm audit --omit=dev                                # 0 vulnerabilities
npm run build                                       # production build
```

- `data/` (the private questions repository) is checked out on the server: the game reads it at runtime.
- `.env.local`, `.data/` and any `client_secret*.json` stay out of git (`.gitignore` covers them); set the variables on the host instead.
- The `.data/` folder (or `COMPTRIVIA_DB`) is on a disk that survives restarts and redeploys.

## Backups

The SQLite file holds everything players can lose: accounts, sessions, results, friends and
suggestions. Use both layers below; a backup on the same disk does not survive that disk.

### Continuous: Litestream (recommended)

[Litestream](https://litestream.io) streams every change of the database to object storage within
seconds. A dead server then loses at most a few seconds of data. `litestream.yml` is ready.

1. Create a bucket and an access key on S3, Cloudflare R2 or Backblaze B2 (R2 and B2 cost cents
   for a database this size).
2. Install Litestream on the host (`.deb`, `.rpm`, Docker image or binary; see litestream.io).
3. Set the variables on the host:

   | Variable | Value |
   | --- | --- |
   | `COMPTRIVIA_DB` | absolute path, e.g. `/data/comptrivia.db` |
   | `LITESTREAM_REPLICA_URL` | e.g. `s3://my-bucket/comptrivia` |
   | `LITESTREAM_ACCESS_KEY_ID`, `LITESTREAM_SECRET_ACCESS_KEY` | the bucket key |
   | `LITESTREAM_ENDPOINT` | only for R2/B2/other S3-compatible storage, e.g. `https://<account>.r2.cloudflarestorage.com` |

4. Start the game through Litestream, so both run and stop together:
   ```bash
   litestream replicate -config litestream.yml -exec "npm start"
   ```
5. **Test a restore once**, before you need it:
   ```bash
   litestream restore -config litestream.yml -o /tmp/restore-test.db "$COMPTRIVIA_DB"
   python scripts/db.py --db /tmp/restore-test.db        # the accounts are there
   ```

**Restore for real:** stop the game, move the broken database (and its `-wal`/`-shm` files)
away, run `litestream restore -config litestream.yml "$COMPTRIVIA_DB"`, then start the game.
History is kept for 30 days (`retention` in `litestream.yml`).

### Snapshots: `npm run backup`

`scripts/backup.py` takes a consistent copy while the game runs (SQLite's backup API), checks it
with `PRAGMA integrity_check`, gzips it into `.data/backups/` and keeps the newest 14.

```bash
npm run backup                                   # .data/backups/comptrivia-<date>.db.gz
npm run backup -- --dest /mnt/other-disk --keep 30
```

On a server, run it from cron every 6 hours and copy the folder off the machine, or point
`--dest` at a mounted volume:

```cron
0 */6 * * *  cd /app && python3 scripts/backup.py --dest /mnt/backups --keep 28
```

**Restore a snapshot:** stop the game, `gunzip -c comptrivia-<date>.db.gz > "$COMPTRIVIA_DB"`,
delete `comptrivia.db-wal` and `comptrivia.db-shm` next to it, start the game.
