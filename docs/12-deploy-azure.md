# 12. Deploy on Azure

One ARM template creates an Ubuntu 24.04 VM with a static public IP and a free Azure DNS name (`<name>.<region>.cloudapp.azure.com`), a network security group with exactly the ports Simu Desk needs, and runs [`deploy/install.sh`](10-deploy.md) on first boot with the values you enter.

Template: [`deploy/azure/azuredeploy.json`](../deploy/azure/azuredeploy.json)

## Option A: Deploy to Azure button

[![Deploy to Azure](https://aka.ms/deploytoazurebutton)](https://portal.azure.com/#create/Microsoft.Template/uri/https%3A%2F%2Fraw.githubusercontent.com%2FIsomkevin%2Fsimu-desk%2Fmain%2Fdeploy%2Fazure%2Fazuredeploy.json)

> The button only works while the repository is **public** (Azure fetches the template anonymously). For a private repo, use **Option B**, or in the portal choose **Deploy a custom template → Build your own template in the editor → Load file** and pick `azuredeploy.json`.

1. Click the button and sign in.
2. **Resource group:** *Create new*, e.g. `simu-desk`. **Region:** *South Africa North* is closest to East Africa; *West Europe* also works well.
3. Fill in the form:

   | Field | What to enter |
   |---|---|
   | At Username / Api Key / Phone Number | From [guide 2](02-accounts-and-keys.md) |
   | Sip Username / Password | An AT SIP phone **not used anywhere else**, e.g. `agent2.lesom_AT@ke.sip.africastalking.com`. Leave empty for turn-based voice |
   | Gemini Api Key | From aistudio.google.com/apikey |
   | Dashboard Password | At least 8 characters |
   | Owner Phone | Gets booking SMS and transfers |
   | Vm Size | `Standard_B1ms` is right for a few lodges |
   | Authentication Type / Admin Password Or Key | Your SSH public key (recommended), or a password |
   | Ssh Source Address Prefix | `*`, your own IP like `41.90.1.2/32`, or `None` to close SSH |
   | Dns Label | Leave the generated value or pick a name; it becomes `<label>.<region>.cloudapp.azure.com` |
   | Domain | Optional own domain. Empty = the Azure name above |
   | Git Hub Token | Only if the repository is private |

4. **Review + create → Create.** The deployment takes about 3 minutes, and the install on the VM about 5 more.
5. Open the deployment's **Outputs** and follow **dashboardUrl**.

Callback links: dashboard → **Settings → Links for your phone provider**. Paste them into Africa's Talking as in [guide 3](03-run-and-connect.md).

## Option B: one CLI command

With the Azure CLI (`az login`):

```bash
az group create --name simu-desk --location southafricanorth

az deployment group create \
  --resource-group simu-desk \
  --template-file deploy/azure/azuredeploy.json \
  --parameters \
    atUsername=lesom_AT atApiKey=atsk_… atPhoneNumber=+254711082243 \
    geminiApiKey=AIza… dashboardPassword='a long password' ownerPhone=0722000111 \
    sipUsername=agent2.lesom_AT@ke.sip.africastalking.com sipPassword=… \
    adminPasswordOrKey="$(cat ~/.ssh/id_ed25519.pub)" \
    gitHubToken=…   # only for a private repo

az deployment group show -g simu-desk -n azuredeploy --query properties.outputs
```

## What the template creates

| Resource | Notes |
|---|---|
| Virtual network `10.81.0.0/16` with one subnet | |
| Network security group | 80/tcp, 443/tcp, 5062/udp, 40000–40100/udp; 22/tcp from *Ssh Source Address Prefix* |
| Public IP (Standard, static) + DNS label | Address and name never change |
| Network interface and VM | Ubuntu 24.04 LTS, 30 GB Standard SSD, boot diagnostics on |

## Getting a shell

`ssh azureuser@<label>.<region>.cloudapp.azure.com` (the **ssh** output shows the exact command). Without SSH, use the portal: **VM → Run command → RunShellScript**.

```bash
sudo cat /opt/simu-desk/deploy/CALLBACKS.txt    # links + dashboard address
sudo tail -f /var/log/simu-desk-install.log     # first-boot progress
docker logs -f simu-desk-app-1                  # live app logs
sudo bash /opt/simu-desk/deploy/install.sh --update   # update to the latest version
```

Everything in [Day-to-day](10-deploy.md#day-to-day) applies.

## Cost

Roughly, at pay-as-you-go prices: Standard_B1ms ≈ US$15/month, static Standard IP ≈ US$3.60/month, 30 GB Standard SSD ≈ US$2.40/month. South Africa North is a little more than West Europe. Delete the resource group to stop all charges.

## Security notes

- Secure parameters are hidden in the portal, but they are part of the VM's custom data. Anyone with access to the VM's configuration in your subscription can read them. On a shared subscription, deploy with placeholder keys and then put the real ones into `/opt/simu-desk/deploy/.env` over SSH.
- Restrict *Ssh Source Address Prefix* to your own IP, or set `None`.

## Deleting

**Resource groups → simu-desk → Delete resource group.** This removes the VM, its disk (and with it all Simu Desk data; run `backup.sh` first), the IP and the network.
