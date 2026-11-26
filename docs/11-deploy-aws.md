# 11. Deploy on AWS

One CloudFormation stack creates everything: its own network, an Ubuntu 24.04 EC2 instance, a fixed Elastic IP, a security group with exactly the ports Simu Desk needs, and browser shell access through Systems Manager (no SSH key needed). On first boot the instance runs [`deploy/install.sh`](10-deploy.md) with the values you enter.

Template: [`deploy/aws/simu-desk.yaml`](../deploy/aws/simu-desk.yaml)

## Option A: Launch Stack button

1. Sign in to the AWS console and pick a region close to your guests, e.g. **Africa (Cape Town) `af-south-1`** or **Europe (Ireland) `eu-west-1`**. Cape Town must be enabled first under *Account → AWS Regions*.
2. Click **Launch Stack** in the README, or open **CloudFormation → Create stack → With new resources → Upload a template file** and choose `deploy/aws/simu-desk.yaml`.
3. Fill in the form:

   | Field | What to enter |
   |---|---|
   | Africa's Talking: Username, API key, Voice number | From [guide 2](02-accounts-and-keys.md) |
   | SIP phone / password | An AT SIP phone **not used anywhere else**, e.g. `agent2.lesom_AT@ke.sip.africastalking.com`. Leave empty for turn-based voice |
   | Gemini API key | From aistudio.google.com/apikey |
   | Dashboard password | At least 8 characters |
   | Owner phone | Gets booking SMS and transfers |
   | Instance type | `t3.small` is right for a few lodges |
   | Your domain | Optional. Empty = free `<ip>.sslip.io` address with HTTPS |
   | Allow SSH from / key pair | Optional; leave empty and use Session Manager |
   | Source section | Leave as is. If the GitHub repo is private, put a read-only GitHub token in **GitHubToken** |

4. Tick *I acknowledge that AWS CloudFormation might create IAM resources* (it creates the Session Manager role) and **Submit**.
5. When the stack shows **CREATE_COMPLETE** (about 3 minutes), open the **Outputs** tab. Wait about 5 more minutes for the install to finish on the instance, then open **DashboardUrl**.

Callback links: dashboard → **Settings → Links for your phone provider**. Paste them into Africa's Talking as in [guide 3](03-run-and-connect.md).

## Option B: one CLI command

With the AWS CLI configured (`aws configure`):

```bash
aws cloudformation deploy \
  --region eu-west-1 \
  --stack-name simu-desk \
  --template-file deploy/aws/simu-desk.yaml \
  --capabilities CAPABILITY_IAM \
  --parameter-overrides \
    AtUsername=lesom_AT AtApiKey=atsk_… AtPhoneNumber=+254711082243 \
    GeminiApiKey=AIza… DashboardPassword='a long password' OwnerPhone=0722000111 \
    SipUsername=agent2.lesom_AT@ke.sip.africastalking.com SipPassword=…

aws cloudformation describe-stacks --region eu-west-1 --stack-name simu-desk \
  --query "Stacks[0].Outputs" --output table
```

## Making the Launch Stack button work for everyone

AWS only opens templates stored in S3, so publish the template once:

```bash
bash deploy/aws/publish-template.sh <your-bucket> eu-west-1
```

It validates the template, uploads it, and prints a link like
`https://console.aws.amazon.com/cloudformation/home?region=eu-west-1#/stacks/create/review?templateURL=https://<bucket>.s3.eu-west-1.amazonaws.com/simu-desk/simu-desk.yaml&stackName=simu-desk`.
Make that object publicly readable (bucket policy or object ACL) and put the link behind the button in the README:

```markdown
[![Launch Stack](https://s3.amazonaws.com/cloudformation-examples/cloudformation-launch-stack.png)](<printed link>)
```

## What the stack creates

| Resource | Notes |
|---|---|
| VPC `10.80.0.0/16`, public subnet, internet gateway, route table | Isolated from anything else in your account |
| Security group | 80/tcp, 443/tcp, 5062/udp, 40000–40100/udp; 22/tcp only if you set *Allow SSH from* |
| EC2 instance | Ubuntu 24.04, encrypted 20 GB gp3 disk, IMDSv2 required |
| Elastic IP | The address never changes, even if you stop and start the instance |
| IAM role + instance profile | `AmazonSSMManagedInstanceCore` only, for Session Manager |

## Getting a shell

**Outputs → ShellAccess** opens Session Manager in the browser. Then:

```bash
sudo cat /opt/simu-desk/deploy/CALLBACKS.txt    # links + dashboard address
sudo tail -f /var/log/simu-desk-install.log     # first-boot progress
docker logs -f simu-desk-app-1                  # live app logs
sudo bash /opt/simu-desk/deploy/install.sh --update   # update to the latest version
```

Everything in [Day-to-day](10-deploy.md#day-to-day) applies.

## Changing settings later

Change them on the server (`sudo nano /opt/simu-desk/deploy/.env`, then `install.sh --update`). Updating the stack's parameters doesn't re-run the installer on an existing instance.

## Cost

Roughly, in eu-west-1 at on-demand prices: t3.small ≈ US$15/month, Elastic IP ≈ US$3.60/month, 20 GB gp3 ≈ US$1.60/month, plus data transfer (small for voice). af-south-1 is about 20% more. A 1-year Savings Plan cuts the instance cost by about 30%. Delete the stack to stop all charges.

## Security notes

- Parameters marked *NoEcho* are hidden in the console, but the instance's boot script (user data) contains them. Anyone in your AWS account with `ec2:DescribeInstanceAttribute` can read them. On a shared account, deploy with placeholder keys and then put the real ones into `/opt/simu-desk/deploy/.env` over Session Manager.
- No SSH port is open unless you ask for one.

## Deleting

**CloudFormation → simu-desk → Delete.** This removes the instance, its disk (and with it all Simu Desk data; run `backup.sh` first), the Elastic IP and the network.
