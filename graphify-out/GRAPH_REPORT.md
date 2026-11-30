# Graph Report - Simu_Desk  (2026-11-30)

## Corpus Check
- 170 files · ~188,237 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 22 file(s) not represented in the graph (top: (none) 10, .cmd 6, .example 2)

## Summary
- 2501 nodes · 7047 edges · 149 communities (139 shown, 10 thin omitted)
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 117 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `464a0f6f`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- governance.ts
- pages/connections.ts
- ui.ts
- src/db.ts
- voice-local/server.py
- pages/languages.ts
- brains.ts
- whatsapp/server.ts
- engines/gemini.ts
- LiveSession
- with
- lang.test.ts
- stt.ts
- escapeHtml
- cascade.ts
- integrations/calendar.ts
- lang-eval.ts
- callflow.ts
- showcase.ts
- ua.ts
- src/app.ts
- caddy
- CascadeEngine
- agentcall.ts
- data.ts
- mobilemoney.ts
- .onInvite
- live.ts
- booking.ts
- vapi.test.ts
- tools.ts
- lang-calls.test.ts
- package.json
- util.ts
- lang/state.ts
- console/app.ts
- auth.ts
- callbacks.ts
- flows.ts
- Simu Desk
- description
- e2e.ts
- whatsapp-inbound.ts
- vapi.ts
- RtpSession
- missed.test.ts
- .onInvite
- Outputs
- standInAgent
- tunnel.ts
- compilerOptions
- Parameters
- ParameterLabels
- variables
- WhatsApp calls
- make-icons.ts
- tunnel-lib.ts
- CallGuard
- voicetest.ts
- simu-desk.yaml
- outputs
- install.sh
- 10. Deploy to production (VPS, AWS, Azure)
- Properties
- Resources
- properties
- app
- caddy
- speaches
- 16 · Languages
- braintest.ts
- console/db.ts
- Properties
- Properties
- certs
- environment
- config.ts
- src/connections.ts
- Statement
- 11. Deploy on AWS
- ElevenLabsEngine
- message.ts
- pwa.ts
- mobilemoney.test.ts
- services
- ollama
- speech-asr
- 3. Run Simu Desk and connect Africa's Talking
- 14 · Cost controls: budgets, limits and the kill switch
- Tags
- VpcId
- SecurityGroupIngress
- 2. Accounts and keys
- 5. First real calls
- 7. Demo day runbook
- 12. Deploy on Azure
- 13 · Voice brains: Gemini, OpenAI, ElevenLabs, Vapi or your own
- Ebs
- volumes
- 6. Publish on the Africa's Talking Marketplace
- 8. Troubleshooting
- 9. Reference
- 15 · Operator console: every install in one place
- elevenlabs.ts
- AtApiKey
- AtUsername
- DashboardPassword
- Domain
- GeminiApiKey
- GitHubToken
- OwnerPhone
- SipPassword
- SipUsername
- SshCidr
- write_files
- 1. Install the tools (Windows)
- Submission checklist: Africa's Talking Marketplace
- Africa's Talking Marketplace listing: Simu Desk
- Properties
- InstanceType
- azuredeploy.json
- authenticationType
- vmSize
- digest.ts
- 4. Verify everything
- ngrok-update.ts
- vercel.json
- RepoUrl
- adminUsername
- atUsername
- branch
- dashboardPassword
- dnsLabel
- domain
- gitHubToken
- location
- repoUrl
- sipPassword
- sipUsername
- sshSourceAddressPrefix
- restore.sh
- Simu Desk documentation
- sw.js
- publish-template.sh
- backup.sh
- pull-models.sh

## God Nodes (most connected - your core abstractions)
1. `escapeHtml()` - 74 edges
2. `href()` - 52 edges
3. `config` - 51 edges
4. `registerBookings()` - 50 edges
5. `icon()` - 47 edges
6. `handleVoice()` - 46 edges
7. `normalizePhone()` - 44 edges
8. `LiveSession` - 40 edges
9. `registerToday()` - 39 edges
10. `current()` - 37 edges

## Surprising Connections (you probably didn't know these)
- `Files` --references--> `depositMethod()`  [INFERRED]
  docs/17-whatsapp-and-mobile-money.md → src/flows.ts
- `Files` --references--> `watchDeposit()`  [INFERRED]
  docs/17-whatsapp-and-mobile-money.md → src/flows.ts
- `Files` --references--> `checkDeposit()`  [INFERRED]
  docs/17-whatsapp-and-mobile-money.md → src/flows.ts
- `sttProviders()` --calls--> `scribeKey()`  [EXTRACTED]
  scripts/lang-eval.ts → src/lang/routing.ts
- `scoreStt()` --calls--> `transcribeAudio()`  [EXTRACTED]
  scripts/lang-eval.ts → src/ai/stt.ts

## Import Cycles
- None detected.

## Communities (149 total, 10 thin omitted)

### Community 0 - "governance.ts"
Cohesion: 0.05
Nodes (79): applyPolicy(), put(), consoleEnabled(), ConsolePolicy, consoleUrl(), installId(), installToken(), post() (+71 more)

### Community 1 - "pages/connections.ts"
Cohesion: 0.08
Nodes (55): connectWhatsapp(), disconnectWhatsapp(), ensureWebhookIds(), graph(), GraphError, sipTarget(), whatsappCallLink(), whatsappWebhookUrl() (+47 more)

### Community 2 - "ui.ts"
Cohesion: 0.11
Nodes (53): CallRecord, callCost(), kes(), roomName(), safeTo(), allMessages(), bookingCalls(), bookingForCall() (+45 more)

### Community 3 - "src/db.ts"
Cohesion: 0.06
Nodes (35): setModelCaller(), app, BookingStatus, CallbackStatus, db, Faq, MessageRecord, migrate() (+27 more)

### Community 4 - "voice-local/server.py"
Cohesion: 0.06
Nodes (12): Handler, parse_multipart(), pipeline(), Config, env(), main(), handler(), parse_wav_or_pcm() (+4 more)

### Community 5 - "pages/languages.ts"
Cohesion: 0.08
Nodes (47): allStatuses(), BARS, CapabilityView, Evidence, evidenceFor(), EvidenceKind, EvidenceSource, LanguageStatus (+39 more)

### Community 6 - "brains.ts"
Cohesion: 0.05
Nodes (38): brains, copyPath, head, keyFile, list, realDb, realPath, rows (+30 more)

### Community 7 - "whatsapp/server.ts"
Cohesion: 0.07
Nodes (32): RFC-4568, RFC-5626, Context, deriveSessionKeys(), derive(), headerLength(), inlineOf(), keystream() (+24 more)

### Community 8 - "engines/gemini.ts"
Cohesion: 0.08
Nodes (20): FunctionDeclaration, provisionElevenLabs(), GEMINI_IN_RATE, GEMINI_OUT_RATE, GeminiLiveEngine, GeminiOptions, liveUrl(), OPENAI_DEFAULT_MODEL (+12 more)

### Community 9 - "LiveSession"
Cohesion: 0.10
Nodes (6): Brain, VoiceEngine, connectTimeoutMs(), LiveSession, mine(), StreamBridge

### Community 10 - "with"
Cohesion: 0.05
Nodes (41): runs-on, steps, AT_IMAGE, AT_REGISTRY, env, if, needs, permissions (+33 more)

### Community 11 - "lang.test.ts"
Cohesion: 0.07
Nodes (29): one(), text(), MIXED, Scenario, SCENARIOS, Utterance, UTTERANCES, en (+21 more)

### Community 12 - "stt.ts"
Cohesion: 0.09
Nodes (33): args, missing, Result, results, defaultCaller(), runTurn(), adaptForModel(), firstContent() (+25 more)

### Community 13 - "escapeHtml"
Cohesion: 0.23
Nodes (31): hono, escapeHtml(), current(), hidden(), dashboardRoutes, FONT, bookingsCount(), knowledgeChecks() (+23 more)

### Community 14 - "cascade.ts"
Cohesion: 0.09
Nodes (25): wavB64(), GenerateRequest, GenerateResponse, inflight, keyFor(), mediaDir, mediaPath(), synthesize() (+17 more)

### Community 15 - "integrations/calendar.ts"
Cohesion: 0.11
Nodes (32): RFC-5545, RoomAvailability, buildIcs(), CalendarFeed, calendarFeeds, calendarToken(), compact(), escapeText() (+24 more)

### Community 16 - "lang-eval.ts"
Cohesion: 0.13
Nodes (33): args, blank(), clips(), evidence, langs, log(), main(), MODES (+25 more)

### Community 17 - "callflow.ts"
Cohesion: 0.16
Nodes (33): summarizeCall(), markCallbackAnswered(), enterUsage(), escapeXml(), buildTurnResponse(), CallState, fetchRecording(), handleVoice() (+25 more)

### Community 18 - "showcase.ts"
Cohesion: 0.08
Nodes (27): args, at, c, confirmOf(), dataDir, FAST, guestTurn(), health (+19 more)

### Community 19 - "ua.ts"
Cohesion: 0.08
Nodes (23): anyBrain(), hasBrain(), resolveBrains(), serverBrains(), registerBridge(), AudioSink, Sock, RFC-4733 (+15 more)

### Community 20 - "src/app.ts"
Cohesion: 0.12
Nodes (25): adminBasic, adminGate(), auth(), basic, momoCallback(), getBookingByRef(), connectionByWebhookId(), inboundMessages() (+17 more)

### Community 21 - "caddy"
Cohesion: 0.07
Nodes (29): context, dockerfile, depends_on, environment, image, ports, restart, volumes (+21 more)

### Community 22 - "CascadeEngine"
Cohesion: 0.14
Nodes (8): parseWav(), synthesizePcm(), viaOpenAICompatible(), b64ToBytes(), bytesToInt16(), CascadeEngine, concat(), parseArgs()

### Community 23 - "agentcall.ts"
Cohesion: 0.16
Nodes (28): AGENT_PURPOSES, agentCallById(), agentCallHistory(), AgentPurpose, cancelAgentCallback(), deleteAgentCallback(), pendingAgentCallbacks(), utcToLocalInput() (+20 more)

### Community 24 - "data.ts"
Cohesion: 0.19
Nodes (27): Booking, allBookings(), arrivals(), Attention, bookingsOnNight(), Check, departuresOn(), failedDeposits() (+19 more)

### Community 25 - "mobilemoney.ts"
Cohesion: 0.15
Nodes (29): AirtelCfg, airtelConfig(), airtelHeaders(), airtelRequest(), airtelStatus(), airtelToken(), cachedToken(), callbackFor() (+21 more)

### Community 26 - ".onInvite"
Cohesion: 0.17
Nodes (7): parseChallenge(), newBranch(), randomToken(), chooseCodec(), parseSdp(), SipUserAgent, resend()

### Community 27 - "live.ts"
Cohesion: 0.17
Nodes (26): ModelCaller, openingLine(), Session, sessions, TurnInput, TurnResult, vocabulary(), GeminiContent (+18 more)

### Community 28 - "booking.ts"
Cohesion: 0.16
Nodes (24): findBooking(), BookingError, bookingsForPhone(), cancelBooking(), changeBooking(), ChangeInput, checkAvailability(), confirmBooking() (+16 more)

### Community 29 - "vapi.test.ts"
Cohesion: 0.14
Nodes (22): data(), respond(), data(), respond(), verifyDigest(), buildSip(), header(), headersAll() (+14 more)

### Community 30 - "tools.ts"
Cohesion: 0.20
Nodes (27): request(), bookingView(), depositNote(), executeTool(), I(), roomLine(), S(), toolDeclarations() (+19 more)

### Community 31 - "lang-calls.test.ts"
Cohesion: 0.08
Nodes (12): translate(), translateOrKeep(), translateKey(), checkIn, checkOut, fakeLive, fakeRest, heard (+4 more)

### Community 32 - "package.json"
Cohesion: 0.08
Nodes (26): dependencies, hono@^4.13.22, qrcode-generator@^2.0.4, description, devDependencies, @types/bun@^1.4.5, typescript@^5.9.0, name (+18 more)

### Community 33 - "util.ts"
Cohesion: 0.13
Nodes (20): forwardingSms(), config, log, mpesaPhone(), normalizePhone(), slugify(), accessToken(), parseStkCallback() (+12 more)

### Community 34 - "lang/state.ts"
Cohesion: 0.11
Nodes (14): COMMON, Detection, detectLanguage(), FEATURES, LANGS, requestedLanguage(), REQUESTS, STRONG (+6 more)

### Community 35 - "console/app.ts"
Cohesion: 0.10
Nodes (14): badge(), connectionChips(), effectivePolicy(), flash(), h(), health(), InstallRow, LodgeSnap (+6 more)

### Community 36 - "auth.ts"
Cohesion: 0.11
Nodes (24): savePolicy(), Admin, adminByEmail(), adminById(), b32decode(), clearFailures(), createAdmin(), createSession() (+16 more)

### Community 37 - "callbacks.ts"
Cohesion: 0.16
Nodes (22): agentCallContext(), AgentCallRequest, callbackRepo, callContextForCallback(), callingHours(), handleCallEnded(), isDialable(), localHour() (+14 more)

### Community 38 - "flows.ts"
Cohesion: 0.17
Nodes (22): bookingByCheckoutId(), setPayment(), sendGuestText(), sendSms(), smsUrl(), ReplyButton, sendWhatsappText(), checkDeposit() (+14 more)

### Community 39 - "Simu Desk"
Cohesion: 0.09
Nodes (23): Check everything before a live call, Connect Africa's Talking, Cost guardrails, Demo script (≈ 3 minutes), Deploy to production, How a turn-based call works, Install as an app (PWA), Integrations: sync with Booking.com, Airbnb and other booking tools (+15 more)

### Community 40 - "description"
Cohesion: 0.11
Nodes (22): metadata, type, metadata, type, metadata, type, metadata, type (+14 more)

### Community 41 - "e2e.ts"
Cohesion: 0.10
Nodes (15): agentScript(), auth, CHECK_IN, CHECK_OUT, failed, fakeAt, fakeGemini, geminiCalls (+7 more)

### Community 43 - "whatsapp-inbound.ts"
Cohesion: 0.23
Nodes (19): getBooking(), ask(), askForNumber(), awaitingNumber, connectedNames(), fmt(), handleWhatsappInbound(), lastPayer (+11 more)

### Community 44 - "vapi.ts"
Cohesion: 0.19
Nodes (19): sendOwnerCallSummary(), assistantFor(), bridgeFor(), bridges, _bridges, endBridge(), handleVapiMessage(), hookUrl() (+11 more)

### Community 45 - "RtpSession"
Cohesion: 0.13
Nodes (6): parseStunAddress(), RtpSession, BridgeLeg, Dialog, localIPv4(), WaCall

### Community 46 - "missed.test.ts"
Cohesion: 0.18
Nodes (16): arrivalsOn(), closedUnits(), occupancy(), setClosedUnits(), forwardingCodes(), clip(), CON(), END() (+8 more)

### Community 47 - ".onInvite"
Cohesion: 0.27
Nodes (4): SipMessage, WhatsappSipServer, resend(), updateWhatsappSipStatus()

### Community 48 - "Outputs"
Cohesion: 0.12
Nodes (17): Description, Value, Description, Value, Outputs, DashboardUrl, InstallLog, PublicIp (+9 more)

### Community 49 - "standInAgent"
Cohesion: 0.15
Nodes (16): day(), decodeSpeech(), faqAnswer(), gemini, guestText(), lastCall(), lastResult(), liveScript() (+8 more)

### Community 50 - "tunnel.ts"
Cohesion: 0.14
Nodes (12): args, c, children, cleanup(), fail(), reachable(), Tunnel, lines (+4 more)

### Community 51 - "compilerOptions"
Cohesion: 0.12
Nodes (15): compilerOptions, allowImportingTsExtensions, jsx, jsxImportSource, lib, module, moduleResolution, noEmit (+7 more)

### Community 52 - "Parameters"
Cohesion: 0.13
Nodes (15): AllowedPattern, Description, Type, Default, Type, Default, Description, Type (+7 more)

### Community 53 - "ParameterLabels"
Cohesion: 0.14
Nodes (14): default, default, ParameterLabels, default, default, default, Description, Type (+6 more)

### Community 54 - "variables"
Cohesion: 0.14
Nodes (14): disablePasswordAuthentication, ssh, publicKeys, variables, azureFqdn, baseRules, hostName, linuxConfiguration (+6 more)

### Community 55 - "WhatsApp calls"
Cohesion: 0.14
Nodes (14): 17 · WhatsApp calls and mobile-money deposits, Airtel Money, Call link and QR code, Deposits inside WhatsApp (payment buttons), Files, How it works, In the operator console, MTN MoMo (+6 more)

### Community 56 - "make-icons.ts"
Cohesion: 0.15
Nodes (11): artwork, browser, BROWSERS, doc(), ICON_DIR, outputs, profile, render() (+3 more)

### Community 57 - "tunnel-lib.ts"
Cohesion: 0.31
Nodes (12): cloudflared(), findNgrok(), INSTALL_HELP, launch(), ngrok(), ngrokConfig(), ngrokMajor(), startTunnel() (+4 more)

### Community 59 - "voicetest.ts"
Cohesion: 0.20
Nodes (5): redeemVoiceTestToken(), TEST_OUT_RATE, tokens, VoiceTestBridge, VoiceTestData

### Community 60 - "simu-desk.yaml"
Cohesion: 0.15
Nodes (12): ParameterGroups, AWSTemplateFormatVersion, Conditions, HasDomain, HasKey, HasSsh, Description, default (+4 more)

### Community 61 - "outputs"
Cohesion: 0.15
Nodes (13): type, value, outputs, dashboardUrl, publicIp, ssh, voiceCallbackUrl, type (+5 more)

### Community 62 - "install.sh"
Cohesion: 0.32
Nodes (12): ask(), auth_url(), bold(), compose(), DEBIAN_FRONTEND, detect_ip(), die(), getv() (+4 more)

### Community 63 - "10. Deploy to production (VPS, AWS, Azure)"
Cohesion: 0.15
Nodes (13): 10. Deploy to production (VPS, AWS, Azure), After it's running, Back up and restore, Before you start, Day-to-day, Firewall, Option A: one command on any Ubuntu server, Option B: paste into "User data" when creating the server (+5 more)

### Community 64 - "Properties"
Cohesion: 0.17
Nodes (12): HostName, Properties, HttpEndpoint, HttpTokens, IamInstanceProfile, ImageId, InstanceType, KeyName (+4 more)

### Community 65 - "Resources"
Cohesion: 0.17
Nodes (12): Type, DependsOn, Type, Properties, Type, Roles, Resources, Igw (+4 more)

### Community 66 - "properties"
Cohesion: 0.17
Nodes (12): access, description, destinationAddressPrefix, destinationPortRange, direction, priority, protocol, sourceAddressPrefix (+4 more)

### Community 67 - "app"
Cohesion: 0.17
Nodes (12): build, env_file, environment, image, network_mode, pull_policy, restart, volumes (+4 more)

### Community 68 - "caddy"
Cohesion: 0.18
Nodes (12): logging, depends_on, image, logging, network_mode, restart, volumes, driver (+4 more)

### Community 69 - "speaches"
Cohesion: 0.17
Nodes (12): resources, deploy, devices, reservations, speaches, deploy, image, network_mode (+4 more)

### Community 70 - "16 · Languages"
Cohesion: 0.17
Nodes (12): 16 · Languages, Adding a language, Cost and latency, Evaluation, How a call handles language, Kinyarwanda, Known limitations, Provider assessment (+4 more)

### Community 71 - "braintest.ts"
Cohesion: 0.20
Nodes (8): BrainScore, confirmed(), lineAudio(), RunResult, runScenario(), saveRun(), Scenario, scenarios()

### Community 72 - "console/db.ts"
Cohesion: 0.25
Nodes (8): consoleApp, setupToken(), adminCount(), openConsoleDb(), randomToken(), setSetting(), setting(), port

### Community 73 - "Properties"
Cohesion: 0.18
Nodes (11): DependsOn, Properties, Type, DestinationCidrBlock, GatewayId, RouteTableId, SubnetId, DefaultRoute (+3 more)

### Community 74 - "Properties"
Cohesion: 0.18
Nodes (11): AvailabilityZone, CidrBlock, EnableDnsHostnames, EnableDnsSupport, MapPublicIpOnLaunch, Subnet, Vpc, Properties (+3 more)

### Community 75 - "certs"
Cohesion: 0.18
Nodes (11): environment, command, depends_on, environment, image, network_mode, restart, volumes (+3 more)

### Community 76 - "environment"
Cohesion: 0.18
Nodes (11): LLM_MODEL, LLM_URL, LOCAL_VOICE_TOKEN, PORT, STT_LANGUAGE, STT_MODEL, STT_URL, TTS_MODEL (+3 more)

### Community 77 - "config.ts"
Cohesion: 0.25
Nodes (6): Config, env(), flag(), list(), num(), owner()

### Community 78 - "src/connections.ts"
Cohesion: 0.22
Nodes (10): Connection, ConnectionKind, connections, ConnectionStatus, ConnectionWithSecrets, FieldSpec, Row, safeJson() (+2 more)

### Community 79 - "Statement"
Cohesion: 0.20
Nodes (10): Statement, Version, Properties, Type, AssumeRolePolicyDocument, ManagedPolicyArns, InstanceRole, Action (+2 more)

### Community 80 - "11. Deploy on AWS"
Cohesion: 0.20
Nodes (10): 11. Deploy on AWS, Changing settings later, Cost, Deleting, Getting a shell, Making the Launch Stack button work for everyone, Option A: Launch Stack button, Option B: one CLI command (+2 more)

### Community 82 - "message.ts"
Cohesion: 0.24
Nodes (9): CANON, canon(), COMPACT, paramOf(), splitCommas(), tagOf(), RFC-3261, uriOf() (+1 more)

### Community 83 - "pwa.ts"
Cohesion: 0.24
Nodes (8): LOGO_SVG, ASSET_DIR, ICON_FILES, ICONS, MANIFEST, offlinePage(), registerPwa(), SERVICE_WORKER

### Community 84 - "mobilemoney.test.ts"
Cohesion: 0.22
Nodes (7): airtel, book(), day(), fakeAirtel, fakeMomo, momo, owner

### Community 85 - "services"
Cohesion: 0.22
Nodes (8): name, services, voice-local, build, depends_on, network_mode, profiles, restart

### Community 86 - "ollama"
Cohesion: 0.22
Nodes (9): OLLAMA_HOST, OLLAMA_KEEP_ALIVE, environment, image, network_mode, profiles, restart, volumes (+1 more)

### Community 87 - "speech-asr"
Cohesion: 0.22
Nodes (9): OMNI_MODEL, STT_TOKEN, speech-asr, build, environment, network_mode, profiles, restart (+1 more)

### Community 88 - "3. Run Simu Desk and connect Africa's Talking"
Cohesion: 0.22
Nodes (9): 3.1 Open the project, 3.2 Fill in `.env`, 3.3 Start the public tunnel, 3.4 Start Simu Desk, 3.5 Point Africa's Talking at Simu Desk, 3.6 Make the lodge yours (optional, good for the pitch), 3. Run Simu Desk and connect Africa's Talking, The easy way: one command (+1 more)

### Community 89 - "14 · Cost controls: budgets, limits and the kill switch"
Cohesion: 0.22
Nodes (8): 14 · Cost controls: budgets, limits and the kill switch, Admin panel, Good starting points, Notes, Operator controls in the environment, Two views: operator and lodge owner, Usage page (lodge owners), What is counted

### Community 90 - "Tags"
Cohesion: 0.25
Nodes (8): DependsOn, Properties, Type, Domain, Tags, Eip, Key, Value

### Community 91 - "VpcId"
Cohesion: 0.25
Nodes (8): Properties, Type, InternetGatewayId, VpcId, IgwAttach, RouteTable, Properties, Type

### Community 92 - "SecurityGroupIngress"
Cohesion: 0.25
Nodes (8): GroupDescription, SecurityGroupIngress, Properties, CidrIp, Description, FromPort, IpProtocol, ToPort

### Community 93 - "2. Accounts and keys"
Cohesion: 0.25
Nodes (8): 2.1 Gemini API key (the AI brain and voice), 2.2 Africa's Talking: API key, 2.3 Africa's Talking: wallet, 2.4 Africa's Talking: your voice number, 2.5 Africa's Talking: SIP phone (realtime AI conversation), 2.6 Africa's Talking: USSD for the owner menu (sandbox), 2.7 M-Pesa deposits (optional), 2. Accounts and keys

### Community 94 - "5. First real calls"
Cohesion: 0.25
Nodes (8): 5.1 Call the lodge, 5.2 Book a room (script), 5.3 Try the other things guests do, 5.4 Owner USSD menu (AT simulator), 5.5 Web test console (no phone needed), 5.6 Missed calls: AI picks up and rings back, 5.7 Call a guest back from the dashboard, 5. First real calls

### Community 95 - "7. Demo day runbook"
Cohesion: 0.25
Nodes (8): 7. Demo day runbook, Backup demo that needs no network luck, If something breaks on stage, Likely judge questions, Morning at the venue, T-60 minutes, The 3-minute demo, The night before

### Community 96 - "12. Deploy on Azure"
Cohesion: 0.25
Nodes (8): 12. Deploy on Azure, Cost, Deleting, Getting a shell, Option A: Deploy to Azure button, Option B: one CLI command, Security notes, What the template creates

### Community 97 - "13 · Voice brains: Gemini, OpenAI, ElevenLabs, Vapi or your own"
Cohesion: 0.25
Nodes (8): 13 · Voice brains: Gemini, OpenAI, ElevenLabs, Vapi or your own, Connecting each one, Order and backup, Other voice platforms (Retell, Bland, your own agent), Security notes, Self-hosted brain (`deploy/voice-local`), Talk to it, Which brain is best for my lodge?

### Community 98 - "Ebs"
Cohesion: 0.29
Nodes (7): DeviceName, Ebs, DeleteOnTermination, Encrypted, VolumeSize, VolumeType, BlockDeviceMappings

### Community 99 - "volumes"
Cohesion: 0.29
Nodes (7): volumes, asr-models, caddy-config, caddy-data, ollama-models, simu-data, speaches-models

### Community 100 - "6. Publish on the Africa's Talking Marketplace"
Cohesion: 0.29
Nodes (7): 6.1 Build the image locally (checks the Dockerfile works), 6.2 Run the image locally, 6.3 Create your Marketplace account, 6.4 Push the image to the AT-Container registry, 6.5 Fill in the submission form, 6.6 After submitting, 6. Publish on the Africa's Talking Marketplace

### Community 101 - "8. Troubleshooting"
Cohesion: 0.29
Nodes (7): 8. Troubleshooting, Calling the number, Dashboard and server, Gemini errors, Missed calls, SIP phone does not register, SMS, USSD, M-Pesa

### Community 102 - "9. Reference"
Cohesion: 0.29
Nodes (7): 9. Reference, Code map, Commands, Data model (SQLite), How a call flows, HTTP endpoints, Settings (`.env`)

### Community 103 - "15 · Operator console: every install in one place"
Cohesion: 0.29
Nodes (7): 15 · Operator console: every install in one place, Connect installs, How console policy combines with an install's own settings, Security, Set up the console, Using the console, What installs send, and what they don't

### Community 104 - "elevenlabs.ts"
Cohesion: 0.43
Nodes (6): elevenApiBase(), elevenConversationUrl(), ElevenLabsOptions, elevenWsBase(), Fmt, parseFormat()

### Community 105 - "AtApiKey"
Cohesion: 0.33
Nodes (6): AllowedPattern, Description, MinLength, NoEcho, Type, AtApiKey

### Community 106 - "AtUsername"
Cohesion: 0.33
Nodes (6): AllowedPattern, default, Description, Type, AtUsername, AtUsername

### Community 107 - "DashboardPassword"
Cohesion: 0.33
Nodes (6): AllowedPattern, Description, MinLength, NoEcho, Type, DashboardPassword

### Community 108 - "Domain"
Cohesion: 0.33
Nodes (6): AllowedPattern, default, Description, Type, Domain, Domain

### Community 109 - "GeminiApiKey"
Cohesion: 0.33
Nodes (6): AllowedPattern, Description, MinLength, NoEcho, Type, GeminiApiKey

### Community 110 - "GitHubToken"
Cohesion: 0.33
Nodes (6): AllowedPattern, Default, Description, NoEcho, Type, GitHubToken

### Community 111 - "OwnerPhone"
Cohesion: 0.33
Nodes (6): AllowedPattern, default, Description, Type, OwnerPhone, OwnerPhone

### Community 112 - "SipPassword"
Cohesion: 0.33
Nodes (6): SipPassword, SipPassword, AllowedPattern, default, NoEcho, Type

### Community 113 - "SipUsername"
Cohesion: 0.33
Nodes (6): SipUsername, SipUsername, AllowedPattern, default, Description, Type

### Community 114 - "SshCidr"
Cohesion: 0.33
Nodes (6): SshCidr, SshCidr, AllowedPattern, default, Description, Type

### Community 115 - "write_files"
Cohesion: 0.33
Nodes (5): runcmd, write_files, content, path, permissions

### Community 116 - "1. Install the tools (Windows)"
Cohesion: 0.33
Nodes (6): 1.1 Bun (runs Simu Desk), 1.2 cloudflared (gives your laptop a public HTTPS address), 1.3 Docker Desktop (only for publishing to the Marketplace), 1.4 A code editor, 1.5 Get the project ready, 1. Install the tools (Windows)

### Community 117 - "Submission checklist: Africa's Talking Marketplace"
Cohesion: 0.33
Nodes (6): 1. The plugin itself ✅, 2. Before you make anything public, 3. Repository and images, 4. Marketplace submission ([docs/06](../docs/06-marketplace.md)), 5. Prove it end to end, Submission checklist: Africa's Talking Marketplace

### Community 118 - "Africa's Talking Marketplace listing: Simu Desk"
Cohesion: 0.33
Nodes (6): Africa's Talking Marketplace listing: Simu Desk, Basics, Callback URLs (shown in the dashboard under **Settings → Links for your phone provider**), Database / storage, Environment variables, Pricing plans

### Community 119 - "Properties"
Cohesion: 0.40
Nodes (5): Properties, Type, AllocationId, InstanceId, EipAssociation

### Community 120 - "InstanceType"
Cohesion: 0.40
Nodes (5): AllowedValues, Default, Description, Type, InstanceType

### Community 121 - "azuredeploy.json"
Cohesion: 0.40
Nodes (4): contentVersion, metadata, resources, $schema

### Community 122 - "authenticationType"
Cohesion: 0.40
Nodes (5): allowedValues, defaultValue, metadata, type, authenticationType

### Community 123 - "vmSize"
Cohesion: 0.40
Nodes (5): vmSize, allowedValues, defaultValue, metadata, type

### Community 124 - "digest.ts"
Cohesion: 0.50
Nodes (4): RFC-2617, Challenge, digestHeader(), md5()

### Community 125 - "4. Verify everything"
Cohesion: 0.40
Nodes (5): 4.1 `bun test`: unit and integration tests (5 s), 4.2 `bun run e2e`: the whole system, no credentials needed (60 s), 4.3 `bun run doctor`: your real accounts and network (30 s), 4.4 `bun run doctor --call`: AT rings your phone, 4. Verify everything

### Community 126 - "ngrok-update.ts"
Cohesion: 0.40
Nodes (3): [a, b], { bin }, [x, y, z]

### Community 127 - "vercel.json"
Cohesion: 0.40
Nodes (4): cleanUrls, headers, $schema, trailingSlash

### Community 128 - "RepoUrl"
Cohesion: 0.50
Nodes (4): RepoUrl, Default, Description, Type

### Community 129 - "adminUsername"
Cohesion: 0.50
Nodes (4): defaultValue, metadata, type, adminUsername

### Community 130 - "atUsername"
Cohesion: 0.50
Nodes (4): defaultValue, metadata, type, atUsername

### Community 131 - "branch"
Cohesion: 0.50
Nodes (4): defaultValue, metadata, type, branch

### Community 132 - "dashboardPassword"
Cohesion: 0.50
Nodes (4): metadata, minLength, type, dashboardPassword

### Community 133 - "dnsLabel"
Cohesion: 0.50
Nodes (4): defaultValue, metadata, type, dnsLabel

### Community 134 - "domain"
Cohesion: 0.50
Nodes (4): defaultValue, metadata, type, domain

### Community 135 - "gitHubToken"
Cohesion: 0.50
Nodes (4): defaultValue, metadata, type, gitHubToken

### Community 136 - "location"
Cohesion: 0.50
Nodes (4): defaultValue, metadata, type, location

### Community 137 - "repoUrl"
Cohesion: 0.50
Nodes (4): repoUrl, defaultValue, metadata, type

### Community 138 - "sipPassword"
Cohesion: 0.50
Nodes (4): sipPassword, defaultValue, metadata, type

### Community 139 - "sipUsername"
Cohesion: 0.50
Nodes (4): sipUsername, defaultValue, metadata, type

### Community 140 - "sshSourceAddressPrefix"
Cohesion: 0.50
Nodes (4): sshSourceAddressPrefix, defaultValue, metadata, type

### Community 142 - "Simu Desk documentation"
Cohesion: 0.67
Nodes (3): Simu Desk documentation, The road to the finish line, What's already done for you

## Knowledge Gaps
- **14 isolated node(s):** `RFC-6238`, `DEBIAN_FRONTEND`, `RFC-5545`, `RFC-2617`, `RFC-3261` (+9 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 988 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **10 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `17 · WhatsApp calls and mobile-money deposits` connect `WhatsApp calls` to `docs/README.md`?**
  _High betweenness centrality (0.326) - this node is a cross-community bridge._
- **What connects `RFC-6238`, `DEBIAN_FRONTEND`, `RFC-5545` to the rest of the system?**
  _14 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `governance.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.05136168179646441 - nodes in this community are weakly interconnected._
- **Why does `Files` connect `WhatsApp calls` to `flows.ts`, `tools.ts`?**
  _High betweenness centrality (0.325) - this node is a cross-community bridge._
- **Should `pages/connections.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.0763888888888889 - nodes in this community are weakly interconnected._
- **Why does `checkDeposit()` connect `flows.ts` to `mobilemoney.ts`, `src/app.ts`, `WhatsApp calls`?**
  _High betweenness centrality (0.152) - this node is a cross-community bridge._
- **Should `ui.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.1081239041496201 - nodes in this community are weakly interconnected._