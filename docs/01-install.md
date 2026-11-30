# 1. Install the tools (Windows)

All commands below are for **PowerShell**. Open it from the Start menu: type `PowerShell`, then press Enter.

## 1.1 Bun (runs Simu Desk)

Check whether you already have it:

```powershell
bun --version
```

If you see a version (1.1 or newer), skip ahead. Otherwise install it:

```powershell
powershell -c "irm bun.sh/install.ps1 | iex"
```

Close PowerShell, open it again, and re-run `bun --version`.

## 1.2 cloudflared (gives your laptop a public HTTPS address)

Africa's Talking has to reach your laptop over the internet. cloudflared creates a free HTTPS tunnel for that.

```powershell
winget install --id Cloudflare.cloudflared
```

Close and reopen PowerShell, then check:

```powershell
cloudflared --version
```

> Prefer ngrok? `winget install ngrok.ngrok`, then `ngrok config add-authtoken <token>`. A free ngrok account gives you one **static domain**, which saves re-pasting URLs every time you restart (see [guide 3](03-run-and-connect.md#33-start-the-public-tunnel)).

## 1.3 Docker Desktop (only for publishing to the Marketplace)

Download it from <https://www.docker.com/products/docker-desktop/>, install it, start it, and wait until the whale icon says *running*. Then check:

```powershell
docker --version
```

## 1.4 A code editor

You need one to edit `.env`. VS Code works well: `winget install Microsoft.VisualStudioCode`.

## 1.5 Get the project ready

```powershell
cd C:\Users\Administrator\Desktop\project_N_Ideas\Simu_Desk
bun install
```

✅ **Done when:** `bun install` finishes with no errors, and `bun test` prints `142 pass, 1 skip, 0 fail`. The skipped test is the self-hosted voice brain, which runs only when Python is installed. With Python and its packages, that line is `143 pass, 0 fail`.

Next: [2. Accounts and keys →](02-accounts-and-keys.md)
