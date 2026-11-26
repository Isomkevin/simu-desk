# Submission checklist: Africa's Talking Marketplace

Work top to bottom. Items marked ✅ are already in the repo and were verified; the rest need your accounts.

## 1. The plugin itself ✅

- [x] **Container:** `Dockerfile` builds a single image. Port `3000`, health check `GET /health` built into the image (uses Bun, so it doesn't depend on extra tools), runs as the non-root `bun` user, data in the volume `/data`.
- [x] **Works with no public URL configured:** callback links are learned from the instance's own address on the first request, so every customer instance gets correct links.
- [x] **Locked down:** dashboard needs the password (user `owner`); callbacks without the right `?key=` get 403 when `WEBHOOK_SECRET` is set.
- [x] **Uses AT products:** Voice (calls, SIP, WebRTC dashboard phone), SMS, USSD.
- [x] **Tests:** `bun test` (32), `bun run e2e` (52 end-to-end checks against the real server process), `bun run typecheck`. CI runs them on every push.
- [x] **Listing copy, logo, env vars, storage, pricing:** [`LISTING.md`](LISTING.md), `logo.png` (512×512), `logo.svg`.
- [x] **Self-hosting:** one-command installer, AWS and Azure templates, backups and updates in [`deploy/`](../deploy/) ([docs/10](../docs/10-deploy.md)).

## 2. Before you make anything public

- [ ] **Change your dashboard password.** Yours is still the `.env.example` placeholder, and the dashboard has been on public tunnel addresses. Set a long one in `.env` and restart.
- [ ] Rotate the **SIP phone passwords** in the AT dashboard (Voice → SIP phones). They were shown in a screenshot during the hackathon. Update `SIP_PASSWORD` afterwards.
- [x] Git history checked: no API keys, SIP passwords, webhook secret or `.env` were ever committed (`.env`, `data/` and `deploy/.env` are git-ignored).

## 3. Repository and images

- [ ] Push to GitHub and wait for the green ✓ on **Actions → container** (test, deploy-lint, image).
- [ ] **Decide on visibility.** Making `Isomkevin/simu-desk` **public** makes everything one-click: the `curl … | sudo bash` installer, the *Deploy to Azure* button, and the AWS/cloud-init boot scripts all fetch from GitHub anonymously. If it stays private, every route still works with a read-only `GITHUB_TOKEN` ([docs/10](../docs/10-deploy.md)), but the Azure button doesn't.
- [ ] Optional: GitHub → **Packages → simu-desk → Package settings → Change visibility → Public**, so servers can use the prebuilt image (`SIMU_DESK_IMAGE=ghcr.io/isomkevin/simu-desk:latest`) instead of building.

## 4. Marketplace submission ([docs/06](../docs/06-marketplace.md))

- [ ] marketplace.africastalking.dev → **Create Your Own Plugin**. Copy the registry host, username, password and namespace from the first section.
- [ ] Add the four repository secrets (`AT_REGISTRY`, `AT_REGISTRY_USERNAME`, `AT_REGISTRY_PASSWORD`, `AT_IMAGE`) and rerun the **container** workflow, **or** push manually (docs/06, step 6.4 option A).
- [ ] Fill in the form from [`LISTING.md`](LISTING.md): name, slug `simu-desk`, short and long description, logo, image URL `<AT_IMAGE>:latest`, `/data` volume, environment variables, products (Voice, Bulk SMS, USSD), industry **Other**, pricing plans, accept the ToS and Privacy Policy.
- [ ] Submit. Confetti means it worked; an error toast is usually the logo.
- [ ] **Manage Plugins:** watch for review feedback, then **Publish**.

## 5. Prove it end to end

- [ ] Deploy an instance from the Marketplace, open `https://<instance>/dashboard`, paste its **Voice link** (Settings → Links for your phone provider) into your AT number, and call it.
- [ ] Or deploy your own server with [docs/10](../docs/10-deploy.md) (VPS), [11](../docs/11-deploy-aws.md) (AWS) or [12](../docs/12-deploy-azure.md) (Azure) and run the same call. Give that server its **own** SIP phone (e.g. `agent2.…`) so it doesn't fight your laptop for calls.
- [ ] Optional: `bash deploy/aws/publish-template.sh <bucket>` and add the printed Launch Stack link to the README.
