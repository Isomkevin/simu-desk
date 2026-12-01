# 6. Publish on the Africa's Talking Marketplace

**You must publish on the Marketplace to be considered a winner.** AT's checklist for a *marketplace-ready* plugin:

- [x] Docker image pushed to the **AT-Container registry**: this guide
- [x] Uses at least one AT product: **Voice, SMS, USSD**
- [x] Name, slug, short and long description, **logo** (a missing logo blocks submission): `marketplace/`
- [x] Deploy-time environment variables and database needs declared: below
- [x] At least one pricing plan (currency, amount, frequency, description): `marketplace/LISTING.md`
- [x] Tagged with an AT product and an industry; ToS and Privacy accepted: in the form

Every customer who installs the plugin gets **their own isolated instance with its own URL**. Simu Desk handles this: if `PUBLIC_BASE_URL` isn't set, it learns the instance URL from the first request.

## 6.1 Build the image locally (checks the Dockerfile works)

Docker Desktop must be running.

```powershell
cd C:\Users\Administrator\Desktop\project_N_Ideas\Simu_Desk
docker build -t simu-desk:1.0.0 .
```

## 6.2 Run the image locally

```powershell
docker run --rm -p 3001:3000 --env-file .env -e PUBLIC_BASE_URL= -e DATABASE_PATH=/data/simu-desk.sqlite -e SIP_USERNAME= -v simu-data:/data simu-desk:1.0.0
```

Open <http://localhost:3001/health>. You should see `{"ok":true,...}`. Press **Ctrl+C** to stop.

> `-e SIP_USERNAME=` switches the SIP phone off in this test container. Otherwise it would log in as the same SIP phone as your laptop server and take its calls. Inside Docker Desktop, incoming SIP/UDP usually can't get through anyway, so the container uses turn-based voice. Realtime SIP is for your laptop or a VPS.

## 6.3 Create your Marketplace account

Go to <https://marketplace.africastalking.dev> and sign up or sign in.

## 6.4 Push the image to the AT-Container registry

Click **Create Your Own Plugin** on the Marketplace homepage. The **first section of the form gives you the registry credentials and instructions**: registry host, username, password or token, and namespace. Then use **either** option.

**Option A: push manually (fastest)**

```powershell
docker login <REGISTRY_HOST> -u <REGISTRY_USERNAME>
# paste the registry password when asked
docker tag simu-desk:1.0.0 <REGISTRY_HOST>/<NAMESPACE>/simu-desk:1.0.0
docker push <REGISTRY_HOST>/<NAMESPACE>/simu-desk:1.0.0
```

The full name `<REGISTRY_HOST>/<NAMESPACE>/simu-desk:1.0.0` is your **image URL** for the form.

**Option B: CI on every commit (what AT's agenda describes)**

The repo already has `.github/workflows/container.yml`. It runs `bun test` and `bun run e2e`, then builds and pushes the image.

1. Create a GitHub repo, e.g. `Isomkevin/simu-desk` (private is fine), and push:
   ```powershell
   git remote add origin https://github.com/Isomkevin/simu-desk.git
   git branch -M main
   git push -u origin main
   ```
2. On GitHub, go to **Settings → Secrets and variables → Actions → New repository secret** and add:
   - `AT_REGISTRY`: the registry host
   - `AT_REGISTRY_USERNAME`: the registry username
   - `AT_REGISTRY_PASSWORD`: the registry password or token
   - `AT_IMAGE`: `<REGISTRY_HOST>/<NAMESPACE>/simu-desk`
3. Open the **Actions** tab and wait for the green ✓. Your image URL is `<AT_IMAGE>:latest`.

## 6.5 Fill in the submission form

Copy from `marketplace/LISTING.md`.

| Section | What to enter |
|---|---|
| **Container registry credentials** | As given by the form |
| **Name** | `Simu Desk` |
| **Slug** | `simu-desk` |
| **Short description** | *An AI receptionist on your lodge's phone number. Answers in Swahili and English, books rooms, and collects M-Pesa deposits around the clock.* |
| **Long description** | The long description from `LISTING.md` |
| **Logo** | `marketplace/logo.png` (512×512). **Required.** |
| **Image URL** | From 6.4 |
| **Git repo** (optional) | Your GitHub URL |
| **Database** | None (Simu Desk uses built-in SQLite at `/data`). If the form offers persistent storage or a volume, attach it at `/data`. |
| **Environment variables** | See the table below |
| **AT products** | Voice, Bulk SMS, USSD |
| **Industry** | **Other** (Hospitality & Tourism isn't in AT's list) |
| **Pricing plans** | Marketplace customers run Simu Desk on their own Africa's Talking account, so enter the **Self-run** plans from `LISTING.md`: **Self-run** KES 3,900 / monthly and **Self-run Pro** KES 7,900 / monthly, with each description from the table. If the form allows only one plan, enter **Self-run**. The Managed plans (KES 6,900 / 12,500 / 22,000) are sold directly by LESOM, not through the Marketplace. |
| **Legal** | Accept the Terms of Service and Privacy Policy |

Environment variables to declare (customers fill them in at deploy time):

| Variable | Required | Description shown to customers |
|---|---|---|
| `AT_USERNAME` | yes | Your Africa's Talking app username |
| `AT_API_KEY` | yes | Your Africa's Talking API key |
| `AT_PHONE_NUMBER` | yes | Your AT voice number (+254…) that guests call |
| `GEMINI_API_KEY` | yes | Google Gemini API key (aistudio.google.com/apikey) |
| `DASHBOARD_PASSWORD` | yes | Password for the owner dashboard (user: owner) |
| `DEMO_OWNER_PHONE` | yes | Owner's phone: SMS alerts, USSD menu access |
| `WEBHOOK_SECRET` | recommended | Random string that locks the callback URLs |
| `PUBLIC_BASE_URL` | no | Leave empty; detected automatically |
| `MPESA_MODE` | no | `demo` (default) or `daraja` |
| `MPESA_CONSUMER_KEY`, `MPESA_CONSUMER_SECRET`, `MPESA_PASSKEY`, `MPESA_SHORTCODE`, `MPESA_ENV` | no | Daraja credentials for real deposits |
| `SIP_USERNAME`, `SIP_PASSWORD`, `SIP_DOMAIN` | no | AT SIP phone for realtime conversation (needs UDP) |

Press **Submit**. **Confetti** means it worked. An **error toast** means a field is missing, most often the logo.

## 6.6 After submitting

1. In the side menu, open **Manage Plugins** to see the review status and any admin feedback. You can edit, archive or **publish** from there.
2. When it's approved, **publish**.
3. Optional: deploy your own instance from the Marketplace, open `https://<instance-url>/dashboard`, and paste that instance's **Voice callback URL** into your AT number to prove the plugin works end to end.

✅ **Done when:** the plugin shows in **Manage Plugins** and is published (or approved for publishing).

Next: [7. Demo day runbook →](07-demo-day.md)
