# Deploying Rampguard

One AWS server and a free Neon database. **No domain needed:** your site is `https://YOUR_SERVER_IP`.
You can switch to a domain later by changing one line (see the end).

```
Browser --HTTPS--> [ AWS server: Nginx --> API  ] --> Neon Postgres
                   [                 \--> shop  ]
GitHub Actions: tests the code, builds 3 images --> GitHub's registry --> the server downloads them
```

You run every command. Each step shows what to expect and how to undo it.
Replace `YOUR_GITHUB_NAME` (lower case) and `YOUR_SERVER_IP` with your own values.
Websites sometimes rename buttons, so a label may differ slightly.

**Never paste into any chat:** the Neon connection string, `deploy/.env`, or the `.pem` file.

**Accounts:** GitHub (a normal free account), Neon (Free plan), AWS (Free plan, needs a payment card).

## What it costs

Rough prices for Singapore. Confirm them in the [AWS calculator](https://calculator.aws).

| Service | Job | Per month |
|---|---|---|
| EC2 `t4g.small` | The server, 2 GB of memory | about $15.50 |
| EBS disk, 20 GB | The server's disk | about $2 |
| Public IPv4 address | The server's address | $3.65 |
| AWS Budgets | Emails you about spending | free |
| Neon, GitHub | Database, tests and images | free |

A new AWS account's credits pay for this at first. The Free plan ends after 6 months, or when the
credits run out. AWS then closes the account unless you upgrade.

---

## Step 1. Put the code on GitHub

The repository will be public, so interviewers can read it. `NOTES.md` and your commit email become
public too. To hide the email, turn on GitHub > Settings > Emails > "Keep my email addresses private",
copy the address shown there, and run `git config user.email THAT_ADDRESS` first.

On your Mac, in the Rampguard folder:

```bash
git add . && git status --short | grep env
```

**Expected:** only `A  .env.example` and `A  deploy/.env.example`. If you see a plain `.env`, stop.

```bash
git commit -m "Rampguard: feature flags with automatic rollback"
```

```bash
gh auth login --scopes workflow
```

```bash
gh repo create rampguard --public --source=. --push
```

Open the repository's **Actions** tab.
**Expected:** "Check and build" turns green: one `check` job, then three `images` jobs.
**Undo:** repository > Settings > Delete this repository.

**Make the images downloadable.** Your GitHub profile > **Packages**. For each of `rampguard-api`,
`rampguard-shop` and `rampguard-web`: Package settings > Change visibility > **Public**. Then check:

```bash
docker manifest inspect ghcr.io/YOUR_GITHUB_NAME/rampguard-web:latest > /dev/null && echo OK
```

**Expected:** `OK`. `denied` or `unauthorized` means it is still private.

## Step 2. Create the database

1. Sign up at [neon.com](https://neon.com) on the **Free** plan.
2. Create a project: name `rampguard`, Postgres **17**, region **AWS Singapore**. The region is permanent.
3. Click **Connect** and turn **Connection pooling off**. Migrations need a direct connection.
4. Copy the string into a password manager. Replace everything after the `?` with
   `sslmode=verify-full`. This checks that the server really is Neon.

It should look like `postgresql://NAME:PASSWORD@ep-something.ap-southeast-1.aws.neon.tech/neondb?sslmode=verify-full`

**Undo:** Neon > project Settings > Delete project.

## Step 3. Create the AWS account, safely

1. Sign up at [aws.amazon.com](https://aws.amazon.com) and choose the **Free** plan.
2. Top right, your name > **Security credentials** > **Assign MFA device**. A stolen AWS password can
   be very expensive.
3. Do the tasks AWS lists for extra credits.
4. Search **Budgets** > Create budget > template **Zero spend budget** > your email. It warns you as
   soon as real money, not credits, is spent.
5. Create a second one: Customize > Cost budget > monthly, fixed, **$25**. Under the advanced options,
   leave out **Credits**, so it counts what you use, not what you pay. Alert at 80%.

**Expected:** two budgets in the list. A budget only sends email. It does not stop anything.
**Undo:** select a budget > Delete.

## Step 4. Create the server

Top right, choose the region **Asia Pacific (Singapore)**. Search **EC2** > **Launch instance**:

| Setting | Value |
|---|---|
| Name | `rampguard` |
| Image | Ubuntu Server 24.04 LTS, architecture **64-bit (Arm)** |
| Type | `t4g.small`, marked free tier eligible |
| Key pair | Create new: `rampguard`, ED25519, `.pem`. It downloads once |
| SSH | Allow from **My IP**, not Anywhere |
| HTTP and HTTPS | Allow both from the internet |
| Storage | 20 GB, gp3 |
| Advanced > Credit specification | **Standard**, so busy periods slow down instead of costing extra |

**Open the shop's port.** EC2 > your instance > **Security** tab > click the security group > Edit inbound
rules > Add rule: Custom TCP, port `8443`, source Anywhere-IPv4 > Save.

**Give it a permanent address.** EC2 > **Elastic IPs** > Allocate > Actions > Associate > choose `rampguard`.
This address is `YOUR_SERVER_IP`. Without it, the address changes whenever the server stops.

**Expected:** the instance says **Running**, and its public IPv4 address is your Elastic IP.
**Undo:** EC2 > Terminate instance, then Elastic IPs > Release. An unused Elastic IP still costs money.

## Step 5. Set up the server

On your Mac. The first command makes the key readable only by you, which SSH requires.

```bash
mv ~/Downloads/rampguard.pem ~/.ssh/ && chmod 400 ~/.ssh/rampguard.pem
```

```bash
ssh -i ~/.ssh/rampguard.pem ubuntu@YOUR_SERVER_IP
```

**Expected:** type `yes` once, then a prompt starting with `ubuntu@`.
**From here to the end of step 7, run everything on the server**, in this SSH window.

Install Docker and let your user run it:

```bash
sudo apt-get update && sudo apt-get install -y docker.io docker-compose-v2 && sudo usermod -aG docker ubuntu
```

Type `exit`, connect again with the same `ssh` command, and check:

```bash
docker compose version
```

**Expected:** `Docker Compose version 2.` and more numbers. Now download the project:

```bash
git clone https://github.com/YOUR_GITHUB_NAME/rampguard.git && cd rampguard/deploy
```

Create the settings file. This makes random secrets without showing them, and refuses to overwrite
an existing file:

```bash
( set -C; umask 077; cat > .env <<EOF
IMAGE_PREFIX=ghcr.io/YOUR_GITHUB_NAME/rampguard
IMAGE_TAG=latest
SITE_ADDRESS=YOUR_SERVER_IP
DATABASE_URL='PASTE_NEON_STRING_HERE'
ALLOW_SIGNUP=true
EVENT_USER_SECRET=$(openssl rand -hex 32)
DEMO_PASSWORD='CHOOSE_A_DEMO_PASSWORD'
DEMO_SERVER_KEY=rg_srv_$(openssl rand -hex 32)
DEMO_BROWSER_KEY=rg_web_$(openssl rand -hex 32)
EOF
)
```

```bash
nano .env
```

Fill in four lines: `IMAGE_PREFIX`, `SITE_ADDRESS` (only the IP, no `https://`), `DATABASE_URL`, and
`DEMO_PASSWORD` (10 or more characters; visitors will know it, so use it nowhere else).
Save with Ctrl+O, Enter, then Ctrl+X. `.env.example` explains every setting.

```bash
docker compose config --quiet && echo OK
```

**Expected:** `OK`, or the name of a missing setting. Keep `--quiet`: without it, your secrets are printed.
**Undo:** `rm .env`

## Step 6. Go live

Still in `rampguard/deploy` on the server. Download the images:

```bash
docker compose pull
```

Create the tables in Neon. **This is the production migration.**

```bash
docker compose run --rm migrate
```

**Expected:** `Migrated up: 001_people-and-projects, 002_flags-and-audit-log, 003_events-and-rollback`
**Undo:** `docker compose run --rm migrate down` undoes the latest one **and deletes the data in its tables**.

Create the demo login, project and keys:

```bash
docker compose run --rm seed
```

**Expected:** `Demo project ready.` Safe to run again.

```bash
docker compose up -d --wait
```

**Expected:** `api`, `shop` and `web` all say `Healthy`.
**Undo:** `docker compose down` stops the site. Your data stays in Neon.

## Step 7. Check it

The database answers:

```bash
docker compose exec api wget -qO- http://127.0.0.1:4000/health/ready
```

**Expected:** `{"status":"ok"}`

The HTTPS certificate arrives within about a minute. It comes free from Let's Encrypt, lasts 6 days,
and Nginx renews it by itself about every 3 days.

```bash
curl -sI https://YOUR_SERVER_IP | head -1
```

**Expected:** `HTTP/2 200`

Then in your browser:
1. Open `https://YOUR_SERVER_IP` and create your own account.
2. Close sign-ups: on the server run `nano .env`, set `ALLOW_SIGNUP=false`, save, then run
   `docker compose up -d --wait`.
3. Sign out. Sign in as `demo@rampguard.example` with your demo password.
4. Open the shop at `https://YOUR_SERVER_IP:8443`. Release **New checkout** to 10%, send in shoppers,
   break the checkout, and watch it roll back.

---

## Everyday work

Connect with `ssh`, then `cd rampguard/deploy`.

**Release a new version.** Push to `main`, wait for Actions to go green, then:

```bash
git pull && docker compose pull && docker compose run --rm migrate && docker compose up -d --wait
```

**Go back to an older version.** Find its short commit ID on GitHub. In `.env`, set
`IMAGE_TAG=sha-1a2b3c4`, then run `docker compose up -d --wait`. This does not undo migrations.

| I want to | Command |
|---|---|
| See if everything is healthy | `docker compose ps` |
| Read the API's log | `docker compose logs api --tail 50` |
| Read visits and certificate messages | `docker compose logs web --tail 50` |
| Free space from old images | `docker image prune -a` (keeps the ones in use) |

Every API error shows a request ID. Search for it: `docker compose logs | grep THE_ID`

## If something goes wrong

| What you see | Why, and what to do |
|---|---|
| `ssh` hangs | Your home IP changed. EC2 > Security groups > Edit inbound rules > SSH > My IP |
| `denied` on `docker compose pull` | The images are still private. End of step 1 |
| `no matching manifest` or `exec format error` | The server is not Arm. Choose `t4g.small` and 64-bit (Arm) |
| Browser cannot connect securely | No certificate yet. Check that `SITE_ADDRESS` is your Elastic IP and port 80 is open. Then `docker compose logs web \| grep -i acme`. Let's Encrypt limits failed attempts, so fix the cause before restarting |
| `cannot load certificate` in the web log | Normal in the first minute, before the certificate arrives |
| Dashboard works, shop does not open | Port 8443 is closed in the security group (step 4), or your network blocks it. Try mobile data |
| Login says "unexpected website" | You opened a different address from `SITE_ADDRESS` |
| `password authentication failed` | The Neon string is wrong, or its quotes are missing |
| `504` or `502` | The API is down. `docker compose logs api --tail 50` |
| First visit after a quiet time is slow | Neon was asleep. Normal on the free plan |

## When your domain arrives

1. At your domain company's DNS page, add a record: type **A**, name `rampguard`, value YOUR_SERVER_IP.
2. Wait until this prints your server's IP: `dig +short rampguard.YOUR_DOMAIN`
3. On the server, run `nano .env`, set `SITE_ADDRESS=rampguard.YOUR_DOMAIN`, save, then run
   `docker compose up -d --wait`.

**Expected:** within about a minute, the dashboard is at `https://rampguard.YOUR_DOMAIN` and the shop at
`https://rampguard.YOUR_DOMAIN:8443`. Everyone has to sign in again. Your data does not change.
**Undo:** put the IP back in `SITE_ADDRESS` and run the last command again.

## Stop paying

- **Pause:** EC2 > Stop instance. The disk and the address still cost about $5.65 a month.
- **End it:** terminate the instance, release the Elastic IP, delete the Neon project. Then check
  AWS > Billing after a day.
