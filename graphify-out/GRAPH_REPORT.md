# Graph Report - Simu_Desk  (2026-12-02)

## Corpus Check
- 185 files · ~209,898 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 22 file(s) not represented in the graph (top: (none) 10, .cmd 6, .example 2)

## Summary
- 2806 nodes · 7805 edges · 195 communities (161 shown, 34 thin omitted)
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 144 edges (avg confidence: 0.85)
- Token cost: 143,888 input · 30,047 output

## Graph Freshness
- Built from commit: `d2859763`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- escapeHtml
- governance.ts
- Python HTTP Server
- SRTP Crypto and Keys
- Capability Matrix and Evidence
- ai/gemini.ts
- src/db.ts
- Gemini AI Engine
- Voice Engine Orchestration
- with
- Call Flow Logic
- Mobile Money Integration
- brains.ts
- vapi.ts
- Scenario Utterances and Corpus
- util.ts
- current
- Installation and Deployment Guides
- prompt.ts
- Showcase and Health Checks
- Audio Encoding Utilities
- Language Evaluation Tools
- Docker Compose Configuration
- SIP Message Parsing
- SIP User Agent
- CHECKLIST.md
- E2E Auth Testing
- Language Detection
- ua.ts
- Translation Services
- Project Dependencies
- App Routing and Webhooks
- Agent Callback Management
- console/app.ts
- bookings.ts
- Guest SMS and Payments
- bun run doctor
- Icon and Asset Generation
- pages/languages.ts
- Feature Overview and Demos
- Configuration Metadata
- mpesa.ts
- cascade.ts
- Voice Brain Platforms
- RTP Session Handling
- pages/connections.ts
- Branding and External Services
- Deployment Outputs
- Brain Testing Utilities
- Speech Decoding and FAQ
- WhatsApp Inbound Handling
- Tunneling and Port Management
- WhatsApp SIP Server
- TypeScript Configuration
- CloudFormation Parameters
- Multilingual Pipeline
- Cascade Voice Engine
- stt-eval.ts
- Deployment Parameter Labels
- Azure Network Configuration
- ref_node_fs
- Tunneling Library
- Call Activity Guard
- AWS Template Metadata
- Infrastructure Output Values
- Installation Script
- Production Deployment Guide
- EC2 Instance Properties
- AWS Resource Definitions
- Network Security Rules
- App Container Config
- Caddy Logging Config
- Speech Service Profiles
- OpenAI Realtime Engine
- VPC Routing Configuration
- VPC Subnet Configuration
- App Environment Config
- Local Voice Environment
- Cost and Usage Monitoring
- data.ts
- Environment Configuration
- Connection Management
- IAM Roles and Policies
- AWS Deployment Guide
- Engine Integration Tests
- Mobile Money Tests
- Voice Local Docker
- Ollama Service Config
- ASR Service Config
- Local Setup Guide
- Demo Day Runbook
- AWS Elastic IP
- VPC Gateway Attachment
- Security Group Ingress
- Account and Key Setup
- Azure Deployment Guide
- Voice Test Bridge
- EBS Block Mapping
- Docker Volume Definitions
- Marketplace Publishing Guide
- Operator Console Management
- WhatsApp Integration Features
- API Key Configuration
- Username Configuration
- Dashboard Password Configuration
- Domain Configuration
- Gemini API Configuration
- GitHub Token Configuration
- Phone Number Configuration
- SIP Password Configuration
- SIP Username Configuration
- SSH Access Configuration
- Cloud-Init Server Setup
- Development Environment Setup
- webpush.ts
- AWS Resource Mapping
- Instance Type Configuration
- Azure Deployment Template
- Authentication Type Configuration
- VM Size Configuration
- Ngrok Update Script
- Vercel Deployment Config
- Repository URL Configuration
- Admin Username Configuration
- AT Username Configuration
- Git Branch Configuration
- Dashboard Password Metadata
- DNS Label Configuration
- Domain Metadata Configuration
- GitHub Token Metadata
- Deployment Location Configuration
- Repository URL Metadata
- SIP Password Metadata
- SIP Username Metadata
- SSH Source Configuration
- Console Safety Controls
- AI Environment Diagnostics
- Database Restore Scripts
- Voice Service Requirements
- Brand Logo Assets
- Service Worker Caching
- Template Publishing Script
- Database Backup Scripts
- Speech Recognition Requirements
- AI Model Management
- Integration Reference Docs
- Usage and Guardrails
- Gemini Live Integration
- Font Licensing
- App Icon Assets
- Search Engine Configuration
- Communication Channel Settings
- WhatsApp Message Handling
- System Integrations
- Localization Management
- Voice Call Handoff
- Web Dashboard Interface
- Font License Source
- iOS Icon Assets
- Small Icon Assets
- Icon Source Files
- Android Maskable Icons
- Payment System Testing
- WhatsApp Integration Testing
- keys.ts
- live.ts
- agentcall.ts
- whatsapp.test.ts
- admin.ts
- stt.ts
- agent.ts
- consolelink.ts
- tools.ts
- keys.test.ts
- prices
- GeminiLiveEngine
- lang.test.ts
- on
- steps
- StreamBridge
- 5. First real calls
- at-registry
- image
- Africa's Talking Marketplace listing: Simu Desk
- missed.test.ts
- 8. Troubleshooting
- 18 · Several AI keys, running out, and balances
- 4. Verify everything
- jobs
- Simu Desk documentation
- bun run dev
- simu-desk.sqlite
- USSD Simulator

## God Nodes (most connected - your core abstractions)
1. `escapeHtml()` - 85 edges
2. `config` - 55 edges
3. `href()` - 54 edges
4. `registerBookings()` - 50 edges
5. `icon()` - 49 edges
6. `handleVoice()` - 47 edges
7. `nowIso()` - 46 edges
8. `normalizePhone()` - 46 edges
9. `LiveSession` - 44 edges
10. `registerToday()` - 41 edges

## Surprising Connections (you probably didn't know these)
- `Files` --references--> `depositMethod()`  [INFERRED]
  docs/17-whatsapp-and-mobile-money.md → src/flows.ts
- `Files` --references--> `watchDeposit()`  [INFERRED]
  docs/17-whatsapp-and-mobile-money.md → src/flows.ts
- `Files` --references--> `checkDeposit()`  [INFERRED]
  docs/17-whatsapp-and-mobile-money.md → src/flows.ts
- `configured()` --calls--> `scribeKey()`  [EXTRACTED]
  scripts/stt-eval.ts → src/lang/routing.ts
- `bun run doctor` --calls--> `Africa's Talking`  [INFERRED]
  docs/04-verify.md → site/index.html

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **Africa's Talking Product Integration** — africastalking_voice, africas_talking_sms, africas_talking_ussd [EXTRACTED 0.90]
- **Booking Lifecycle Flow** — src_booking, src_flows, src_payments_mpesa, src_channels [EXTRACTED 0.90]
- **Data Management Flow** — sqlite_database, deploy_backup, deploy_restore [EXTRACTED 0.90]
- **Deployment and Hosting Documentation** — docs_10_deploy, docs_11_deploy_aws, docs_12_deploy_azure [EXTRACTED 0.90]
- **Deployment Orchestration** — deploy_install_sh, deploy_cloud_init, deploy_aws_simu_desk_yaml [EXTRACTED 0.95]
- **Kinyarwanda Path to Production** — docs_16_languages_kinyarwanda, docs_16_languages_eval_script, docs_16_languages_omnilingual_asr [EXTRACTED 0.95]
- **Mobile Money Payment Flow** — src_payments_mobilemoney, src_flows, docs_17_whatsapp_and_mobile_money_mtn_momo, docs_17_whatsapp_and_mobile_money_airtel_money [EXTRACTED 0.95]
- **Voice Processing Stack** — src_voice_sip, src_voice_realtime, src_voice_live, src_voice_engines [EXTRACTED 0.95]
- **WhatsApp Integration Stack** — src_channels_whatsapp, src_channels_whatsappinbound, src_voice_whatsapp_server, whatsapp_cloud_api [EXTRACTED 0.95]
- **Africa's Talking Product Integration** — africastalking_voice, africas_talking_sms, africas_talking_ussd [EXTRACTED 1.00]
- **Cost Control Precedence** — docs_15_operator_console_console, docs_14_cost_controls_admin_panel, docs_14_cost_controls_cost_prices [EXTRACTED 1.00]
- **External Service Integration** — google_ai_studio, africas_talking, safaricom_daraja [EXTRACTED 1.00]
- **Language Processing Flow** — docs_16_languages_language_manager, docs_16_languages_detector, docs_16_languages_routing [EXTRACTED 1.00]
- **Simu Desk Service Infrastructure** — africas_talking, gemini, safaricom_daraja, vercel, sautikit [EXTRACTED 1.00]
- **Verification Suite** — bun_test, bun_run_e2e, bun_run_doctor [EXTRACTED 1.00]
- **Voice Brain Implementations** — gemini_live, openai_realtime, elevenlabs_agents, vapi, self_hosted_brain [EXTRACTED 1.00]
- **Voice Processing Flow** — src_voice_sip, src_voice_live, src_ai_gemini [EXTRACTED 1.00]
- **Guest Booking Flow** — simu_desk_ai, mpesa_integration, africas_talking_sms, owner_dashboard [INFERRED 0.85]
- **Voice Communication Stack** — sip_protocol, gemini_ai, africas_talking_platform [INFERRED 0.85]

## Communities (195 total, 34 thin omitted)

### Community 0 - "escapeHtml"
Cohesion: 0.07
Nodes (86): hono, autoSwitch(), KeyHealth, keyHealth, keySwitches, lodgeSwitchSetting(), settingValue(), conflicts() (+78 more)

### Community 1 - "governance.ts"
Cohesion: 0.09
Nodes (33): Admin Overview Screenshot, Owner Usage Screenshot, activeAiCalls(), Admission, admitCall(), aiKeysAvailable(), AlertSender, budgetState() (+25 more)

### Community 2 - "Python HTTP Server"
Cohesion: 0.06
Nodes (12): Handler, parse_multipart(), pipeline(), Config, env(), main(), handler(), parse_wav_or_pcm() (+4 more)

### Community 3 - "SRTP Crypto and Keys"
Cohesion: 0.08
Nodes (27): RFC-4568, RFC-5626, hasBrain(), AudioSink, Context, deriveSessionKeys(), derive(), headerLength() (+19 more)

### Community 4 - "Capability Matrix and Evidence"
Cohesion: 0.10
Nodes (33): Capability Matrix, Language Evaluation Script, db, getSetting(), allStatuses(), BARS, CapabilityView, Evidence (+25 more)

### Community 5 - "ai/gemini.ts"
Cohesion: 0.15
Nodes (16): args, missing, Result, results, defaultCaller(), adaptForModel(), GeminiError, GeminiPart (+8 more)

### Community 6 - "src/db.ts"
Cohesion: 0.07
Nodes (22): BookingStatus, CallbackRecord, CallbackStatus, Faq, migrate(), open(), PaymentStatus, TranscriptLine (+14 more)

### Community 7 - "Gemini AI Engine"
Cohesion: 0.11
Nodes (19): FunctionDeclaration, b64ToBytes(), bytesToInt16(), elevenApiBase(), elevenConversationUrl(), ElevenLabsEngine, ElevenLabsOptions, elevenWsBase() (+11 more)

### Community 8 - "Voice Engine Orchestration"
Cohesion: 0.12
Nodes (8): createEngine(), confirmed(), lineAudio(), runScenario(), VoiceEngine, connectTimeoutMs(), LiveSession, mine()

### Community 9 - "with"
Cohesion: 0.18
Nodes (11): with, cache-from, cache-to, context, labels, password, platforms, push (+3 more)

### Community 10 - "Call Flow Logic"
Cohesion: 0.12
Nodes (41): openingLine(), handleCallEnded(), markCallbackAnswered(), enterUsage(), escapeXml(), buildTurnResponse(), CallState, fetchRecording() (+33 more)

### Community 11 - "Mobile Money Integration"
Cohesion: 0.11
Nodes (36): Airtel Money, MTN MoMo, MTN MoMo and Airtel Money, Testing locally, The flow, AirtelCfg, airtelConfig(), airtelHeaders() (+28 more)

### Community 12 - "brains.ts"
Cohesion: 0.14
Nodes (17): fingerprint(), KeyProvider, pickKeys(), serverGeminiKeys(), setAiKeysCheck(), anyBrain(), BRAIN_KINDS, brainKey() (+9 more)

### Community 13 - "vapi.ts"
Cohesion: 0.20
Nodes (18): summarizeCall(), sendOwnerCallSummary(), assistantFor(), bridgeFor(), bridges, _bridges, handleVapiMessage(), hookUrl() (+10 more)

### Community 14 - "Scenario Utterances and Corpus"
Cohesion: 0.11
Nodes (16): en, fill(), fr, PACKS, phrase(), PHRASE_KEYS, PhraseKey, PhrasePack (+8 more)

### Community 15 - "util.ts"
Cohesion: 0.07
Nodes (64): RFC-5545, findBooking(), arrivalsOn(), BookingError, bookingsForPhone(), cancelBooking(), changeBooking(), ChangeInput (+56 more)

### Community 16 - "current"
Cohesion: 0.20
Nodes (15): forwardingSms(), slugify(), ownerAlertMode(), pushToOwner(), roomTypes, current(), go(), registerAlerts() (+7 more)

### Community 17 - "Installation and Deployment Guides"
Cohesion: 0.13
Nodes (17): Africa's Talking Marketplace, Bun, bun run e2e, bun test, deploy/aws/simu-desk.yaml, Azure ARM Template, deploy/install.sh, Docker Desktop (+9 more)

### Community 18 - "prompt.ts"
Cohesion: 0.26
Nodes (15): dateContext(), greeting(), one(), greetingInstruction(), languageSection(), NUMBER_RULES, speakingNumbers(), systemPrompt() (+7 more)

### Community 19 - "Showcase and Health Checks"
Cohesion: 0.08
Nodes (27): args, at, c, confirmOf(), dataDir, FAST, guestTurn(), health (+19 more)

### Community 20 - "Audio Encoding Utilities"
Cohesion: 0.09
Nodes (24): wavB64(), phoneChannel(), alawDecode(), alawEncode(), alawToLinear(), bytesToB64(), int16ToBytes(), linearToAlaw() (+16 more)

### Community 21 - "Language Evaluation Tools"
Cohesion: 0.13
Nodes (27): args, blank(), clips(), evidence, langs, log(), main(), MODES (+19 more)

### Community 22 - "Docker Compose Configuration"
Cohesion: 0.07
Nodes (29): context, dockerfile, depends_on, environment, image, ports, restart, volumes (+21 more)

### Community 23 - "SIP Message Parsing"
Cohesion: 0.14
Nodes (21): data(), respond(), data(), respond(), buildSip(), canon(), header(), parseSip() (+13 more)

### Community 24 - "SIP User Agent"
Cohesion: 0.12
Nodes (13): resolveBrains(), endBridge(), registerBridge(), headersAll(), buildAnswer(), buildOffer(), chooseCodec(), parseSdp() (+5 more)

### Community 25 - "CHECKLIST.md"
Cohesion: 0.12
Nodes (17): Africa's Talking SMS, Africa's Talking USSD, Africa's Talking Voice, deploy/, Simu Desk Docker Image, Dockerfile, Simu Desk Install UI Screenshot, Simu Desk Overview Dashboard Screenshot (+9 more)

### Community 26 - "E2E Auth Testing"
Cohesion: 0.10
Nodes (15): agentScript(), auth, CHECK_IN, CHECK_OUT, failed, fakeAt, fakeGemini, geminiCalls (+7 more)

### Community 27 - "Language Detection"
Cohesion: 0.10
Nodes (18): Language Detector, Language Manager, getSession(), COMMON, Detection, detectLanguage(), FEATURES, LANGS (+10 more)

### Community 28 - "ua.ts"
Cohesion: 0.20
Nodes (12): CANON, COMPACT, newBranch(), paramOf(), randomToken(), tagOf(), RFC-3261, uriOf() (+4 more)

### Community 29 - "Translation Services"
Cohesion: 0.09
Nodes (9): checkIn, checkOut, fakeLive, fakeRest, heard, liveMsgs, restCalls, spoken (+1 more)

### Community 30 - "Project Dependencies"
Cohesion: 0.08
Nodes (27): dependencies, hono@^4.13.22, qrcode-generator@^2.0.4, description, devDependencies, @types/bun@^1.4.5, typescript@^5.9.0, name (+19 more)

### Community 31 - "App Routing and Webhooks"
Cohesion: 0.14
Nodes (19): mediaPath(), adminCookieOk(), adminGate(), adminSig(), auth(), basic, basicOk(), calls (+11 more)

### Community 32 - "Agent Callback Management"
Cohesion: 0.12
Nodes (28): AGENT_PURPOSES, agentCallById(), agentCallContext(), AgentCallRequest, AgentPurpose, callContextForCallback(), callingHours(), cancelAgentCallback() (+20 more)

### Community 33 - "console/app.ts"
Cohesion: 0.05
Nodes (49): badge(), connectionChips(), consoleApp, effectivePolicy(), flash(), h(), health(), InstallRow (+41 more)

### Community 34 - "bookings.ts"
Cohesion: 0.13
Nodes (40): confirmBooking(), getBooking(), Booking, callCost(), kes(), roomName(), safeTo(), allMessages() (+32 more)

### Community 35 - "Guest SMS and Payments"
Cohesion: 0.14
Nodes (38): Files, Simu Desk Operator Console UI, bookingView(), depositNote(), executeTool(), roomLine(), momoCallback(), bookingByCheckoutId() (+30 more)

### Community 36 - "bun run doctor"
Cohesion: 0.20
Nodes (10): Africa's Talking Platform, bun run doctor, bun run showcase, bun run tunnel, cloudflared, Demo Day Runbook, Deployment Guide, Troubleshooting Guide (+2 more)

### Community 37 - "Icon and Asset Generation"
Cohesion: 0.15
Nodes (11): artwork, browser, BROWSERS, doc(), ICON_DIR, outputs, profile, render() (+3 more)

### Community 38 - "pages/languages.ts"
Cohesion: 0.18
Nodes (19): base(), byCode, Documented, language(), LANGUAGES, Market, market(), MARKETS (+11 more)

### Community 39 - "Feature Overview and Demos"
Cohesion: 0.09
Nodes (23): Check everything before a live call, Connect Africa's Talking, Cost guardrails, Demo script (≈ 3 minutes), Deploy to production, How a turn-based call works, Install as an app (PWA), Integrations: sync with Booking.com, Airbnb and other booking tools (+15 more)

### Community 40 - "Configuration Metadata"
Cohesion: 0.11
Nodes (22): metadata, type, metadata, type, metadata, type, metadata, type (+14 more)

### Community 41 - "mpesa.ts"
Cohesion: 0.23
Nodes (10): webhookUrl(), mpesaPhone(), callbackFor(), accessToken(), parseStkCallback(), StkCallback, stkPush(), StkResult (+2 more)

### Community 42 - "cascade.ts"
Cohesion: 0.14
Nodes (18): Cascade Pipeline, Routing, hasGeminiKey(), translate(), translateOrKeep(), inflight, keyFor(), synthesize() (+10 more)

### Community 43 - "Voice Brain Platforms"
Cohesion: 0.10
Nodes (20): Africa's Talking SIP, Voice Local Service, Voice Brains, 13 · Voice brains: Gemini, OpenAI, ElevenLabs, Vapi or your own, Connecting each one, Order and backup, Other voice platforms (Retell, Bland, your own agent), Security notes (+12 more)

### Community 44 - "RTP Session Handling"
Cohesion: 0.12
Nodes (8): parseStunAddress(), RtpSession, Sock, RFC-4733, Codec, BridgeLeg, Dialog, WaCall

### Community 45 - "pages/connections.ts"
Cohesion: 0.08
Nodes (43): connectionByWebhookId(), connectWhatsapp(), disconnectWhatsapp(), ensureWebhookIds(), graph(), GraphError, inboundMessages(), InboundWhatsapp (+35 more)

### Community 46 - "Branding and External Services"
Cohesion: 0.19
Nodes (13): Africa's Talking, AT_API_KEY, Google Gemini, LESOM Dynamics Venture Studio, Safaricom M-Pesa Daraja, SautiKit, SIP Credentials, Marketing Site (+5 more)

### Community 47 - "Deployment Outputs"
Cohesion: 0.12
Nodes (17): Description, Value, Description, Value, Outputs, DashboardUrl, InstallLog, PublicIp (+9 more)

### Community 48 - "Brain Testing Utilities"
Cohesion: 0.12
Nodes (13): brains, copyPath, head, keyFile, list, realDb, realPath, rows (+5 more)

### Community 49 - "Speech Decoding and FAQ"
Cohesion: 0.15
Nodes (16): day(), decodeSpeech(), faqAnswer(), gemini, guestText(), lastCall(), lastResult(), liveScript() (+8 more)

### Community 50 - "WhatsApp Inbound Handling"
Cohesion: 0.37
Nodes (12): ask(), askForNumber(), awaitingNumber, connectedNames(), fmt(), handleWhatsappInbound(), lastPayer, onButton() (+4 more)

### Community 51 - "Tunneling and Port Management"
Cohesion: 0.14
Nodes (12): args, c, children, cleanup(), fail(), reachable(), Tunnel, lines (+4 more)

### Community 52 - "WhatsApp SIP Server"
Cohesion: 0.26
Nodes (4): SipMessage, WhatsappSipServer, resend(), updateWhatsappSipStatus()

### Community 53 - "TypeScript Configuration"
Cohesion: 0.12
Nodes (15): compilerOptions, allowImportingTsExtensions, jsx, jsxImportSource, lib, module, moduleResolution, noEmit (+7 more)

### Community 54 - "CloudFormation Parameters"
Cohesion: 0.13
Nodes (15): AllowedPattern, Description, Type, Default, Type, Default, Description, Type (+7 more)

### Community 55 - "Multilingual Pipeline"
Cohesion: 0.15
Nodes (13): 16 · Languages, Adding a language, Cost and latency, Evaluation, How a call handles language, Kinyarwanda, Known limitations, Omnilingual ASR Server (+5 more)

### Community 56 - "Cascade Voice Engine"
Cohesion: 0.20
Nodes (3): CascadeEngine, concat(), ToolResult

### Community 57 - "stt-eval.ts"
Cohesion: 0.08
Nodes (37): RFC-4180, scoreStt(), args, configured(), { items, skipped }, langs, MIME, missing (+29 more)

### Community 58 - "Deployment Parameter Labels"
Cohesion: 0.14
Nodes (14): default, default, ParameterLabels, default, default, default, Description, Type (+6 more)

### Community 59 - "Azure Network Configuration"
Cohesion: 0.14
Nodes (14): disablePasswordAuthentication, ssh, publicKeys, variables, azureFqdn, baseRules, hostName, linuxConfiguration (+6 more)

### Community 60 - "ref_node_fs"
Cohesion: 0.10
Nodes (16): app, ASSET_DIR, ICON_FILES, ICONS, MANIFEST, offlinePage(), registerPwa(), SERVICE_WORKER (+8 more)

### Community 61 - "Tunneling Library"
Cohesion: 0.31
Nodes (12): cloudflared(), findNgrok(), INSTALL_HELP, launch(), ngrok(), ngrokConfig(), ngrokMajor(), startTunnel() (+4 more)

### Community 63 - "AWS Template Metadata"
Cohesion: 0.15
Nodes (12): ParameterGroups, AWSTemplateFormatVersion, Conditions, HasDomain, HasKey, HasSsh, Description, default (+4 more)

### Community 64 - "Infrastructure Output Values"
Cohesion: 0.15
Nodes (13): type, value, outputs, dashboardUrl, publicIp, ssh, voiceCallbackUrl, type (+5 more)

### Community 65 - "Installation Script"
Cohesion: 0.32
Nodes (12): ask(), auth_url(), bold(), compose(), DEBIAN_FRONTEND, detect_ip(), die(), getv() (+4 more)

### Community 66 - "Production Deployment Guide"
Cohesion: 0.15
Nodes (13): 10. Deploy to production (VPS, AWS, Azure), After it's running, Back up and restore, Before you start, Day-to-day, Firewall, Option A: one command on any Ubuntu server, Option B: paste into "User data" when creating the server (+5 more)

### Community 67 - "EC2 Instance Properties"
Cohesion: 0.17
Nodes (12): HostName, Properties, HttpEndpoint, HttpTokens, IamInstanceProfile, ImageId, InstanceType, KeyName (+4 more)

### Community 68 - "AWS Resource Definitions"
Cohesion: 0.17
Nodes (12): Type, DependsOn, Type, Properties, Type, Roles, Resources, Igw (+4 more)

### Community 69 - "Network Security Rules"
Cohesion: 0.17
Nodes (12): access, description, destinationAddressPrefix, destinationPortRange, direction, priority, protocol, sourceAddressPrefix (+4 more)

### Community 70 - "App Container Config"
Cohesion: 0.17
Nodes (12): build, env_file, environment, image, network_mode, pull_policy, restart, volumes (+4 more)

### Community 71 - "Caddy Logging Config"
Cohesion: 0.18
Nodes (12): logging, depends_on, image, logging, network_mode, restart, volumes, driver (+4 more)

### Community 72 - "Speech Service Profiles"
Cohesion: 0.17
Nodes (12): resources, deploy, devices, reservations, speaches, deploy, image, network_mode (+4 more)

### Community 74 - "VPC Routing Configuration"
Cohesion: 0.18
Nodes (11): DependsOn, Properties, Type, DestinationCidrBlock, GatewayId, RouteTableId, SubnetId, DefaultRoute (+3 more)

### Community 75 - "VPC Subnet Configuration"
Cohesion: 0.18
Nodes (11): AvailabilityZone, CidrBlock, EnableDnsHostnames, EnableDnsSupport, MapPublicIpOnLaunch, Subnet, Vpc, Properties (+3 more)

### Community 76 - "App Environment Config"
Cohesion: 0.18
Nodes (11): environment, command, depends_on, environment, image, network_mode, restart, volumes (+3 more)

### Community 77 - "Local Voice Environment"
Cohesion: 0.18
Nodes (11): LLM_MODEL, LLM_URL, LOCAL_VOICE_TOKEN, PORT, STT_LANGUAGE, STT_MODEL, STT_URL, TTS_MODEL (+3 more)

### Community 78 - "Cost and Usage Monitoring"
Cohesion: 0.18
Nodes (11): 14 · Cost controls: budgets, limits and the kill switch, Admin Panel, brain-test, COST_PRICES, Good starting points, Notes, Operator controls in the environment, Two views: operator and lodge owner (+3 more)

### Community 79 - "data.ts"
Cohesion: 0.14
Nodes (35): describeState(), callbackRepo, CallRecord, RoomType, MONEY_NAME, arrivals(), Attention, bookingsCount() (+27 more)

### Community 80 - "Environment Configuration"
Cohesion: 0.25
Nodes (6): Config, env(), flag(), list(), num(), owner()

### Community 81 - "Connection Management"
Cohesion: 0.32
Nodes (7): Connection, ConnectionStatus, ConnectionWithSecrets, FieldSpec, Row, safeJson(), view()

### Community 82 - "IAM Roles and Policies"
Cohesion: 0.20
Nodes (10): Statement, Version, Properties, Type, AssumeRolePolicyDocument, ManagedPolicyArns, InstanceRole, Action (+2 more)

### Community 83 - "AWS Deployment Guide"
Cohesion: 0.20
Nodes (10): 11. Deploy on AWS, Changing settings later, Cost, Deleting, Getting a shell, Making the Launch Stack button work for everyone, Option A: Launch Stack button, Option B: one CLI command (+2 more)

### Community 84 - "Engine Integration Tests"
Cohesion: 0.22
Nodes (7): b64pcm(), Brain, brain(), elLog, fakeEleven, fakeOpenAI, oaLog

### Community 85 - "Mobile Money Tests"
Cohesion: 0.22
Nodes (7): airtel, book(), day(), fakeAirtel, fakeMomo, momo, owner

### Community 86 - "Voice Local Docker"
Cohesion: 0.22
Nodes (8): name, services, voice-local, build, depends_on, network_mode, profiles, restart

### Community 87 - "Ollama Service Config"
Cohesion: 0.22
Nodes (9): OLLAMA_HOST, OLLAMA_KEEP_ALIVE, environment, image, network_mode, profiles, restart, volumes (+1 more)

### Community 88 - "ASR Service Config"
Cohesion: 0.22
Nodes (9): OMNI_MODEL, STT_TOKEN, speech-asr, build, environment, network_mode, profiles, restart (+1 more)

### Community 89 - "Local Setup Guide"
Cohesion: 0.22
Nodes (9): 3.1 Open the project, 3.2 Fill in `.env`, 3.3 Start the public tunnel, 3.4 Start Simu Desk, 3.5 Point Africa's Talking at Simu Desk, 3.6 Make the lodge yours (optional, good for the pitch), 3. Run Simu Desk and connect Africa's Talking, The easy way: one command (+1 more)

### Community 90 - "Demo Day Runbook"
Cohesion: 0.25
Nodes (8): 7. Demo day runbook, Backup demo that needs no network luck, If something breaks on stage, Likely judge questions, Morning at the venue, T-60 minutes, The 3-minute demo, The night before

### Community 91 - "AWS Elastic IP"
Cohesion: 0.25
Nodes (8): DependsOn, Properties, Type, Domain, Tags, Eip, Key, Value

### Community 92 - "VPC Gateway Attachment"
Cohesion: 0.25
Nodes (8): Properties, Type, InternetGatewayId, VpcId, IgwAttach, RouteTable, Properties, Type

### Community 93 - "Security Group Ingress"
Cohesion: 0.25
Nodes (8): GroupDescription, SecurityGroupIngress, Properties, CidrIp, Description, FromPort, IpProtocol, ToPort

### Community 94 - "Account and Key Setup"
Cohesion: 0.25
Nodes (8): 2.1 Gemini API key (the AI brain and voice), 2.2 Africa's Talking: API key, 2.3 Africa's Talking: wallet, 2.4 Africa's Talking: your voice number, 2.5 Africa's Talking: SIP phone (realtime AI conversation), 2.6 Africa's Talking: USSD for the owner menu (sandbox), 2.7 M-Pesa deposits (optional), 2. Accounts and keys

### Community 95 - "Azure Deployment Guide"
Cohesion: 0.25
Nodes (8): 12. Deploy on Azure, Cost, Deleting, Getting a shell, Option A: Deploy to Azure button, Option B: one CLI command, Security notes, What the template creates

### Community 97 - "EBS Block Mapping"
Cohesion: 0.29
Nodes (7): DeviceName, Ebs, DeleteOnTermination, Encrypted, VolumeSize, VolumeType, BlockDeviceMappings

### Community 98 - "Docker Volume Definitions"
Cohesion: 0.29
Nodes (7): volumes, asr-models, caddy-config, caddy-data, ollama-models, simu-data, speaches-models

### Community 99 - "Marketplace Publishing Guide"
Cohesion: 0.29
Nodes (7): 6.1 Build the image locally (checks the Dockerfile works), 6.2 Run the image locally, 6.3 Create your Marketplace account, 6.4 Push the image to the AT-Container registry, 6.5 Fill in the submission form, 6.6 After submitting, 6. Publish on the Africa's Talking Marketplace

### Community 100 - "Operator Console Management"
Cohesion: 0.29
Nodes (7): 15 · Operator console: every install in one place, Connect installs, How console policy combines with an install's own settings, Security, Set up the console, Using the console, What installs send, and what they don't

### Community 101 - "WhatsApp Integration Features"
Cohesion: 0.22
Nodes (8): 17 · WhatsApp calls and mobile-money deposits, Call link and QR code, Deposits inside WhatsApp (payment buttons), How it works, In the operator console, What the owner needs from Meta, What the server needs, WhatsApp calls

### Community 102 - "API Key Configuration"
Cohesion: 0.33
Nodes (6): AllowedPattern, Description, MinLength, NoEcho, Type, AtApiKey

### Community 103 - "Username Configuration"
Cohesion: 0.33
Nodes (6): AllowedPattern, default, Description, Type, AtUsername, AtUsername

### Community 104 - "Dashboard Password Configuration"
Cohesion: 0.33
Nodes (6): AllowedPattern, Description, MinLength, NoEcho, Type, DashboardPassword

### Community 105 - "Domain Configuration"
Cohesion: 0.33
Nodes (6): AllowedPattern, default, Description, Type, Domain, Domain

### Community 106 - "Gemini API Configuration"
Cohesion: 0.33
Nodes (6): AllowedPattern, Description, MinLength, NoEcho, Type, GeminiApiKey

### Community 107 - "GitHub Token Configuration"
Cohesion: 0.33
Nodes (6): AllowedPattern, Default, Description, NoEcho, Type, GitHubToken

### Community 108 - "Phone Number Configuration"
Cohesion: 0.33
Nodes (6): AllowedPattern, default, Description, Type, OwnerPhone, OwnerPhone

### Community 109 - "SIP Password Configuration"
Cohesion: 0.33
Nodes (6): SipPassword, SipPassword, AllowedPattern, default, NoEcho, Type

### Community 110 - "SIP Username Configuration"
Cohesion: 0.33
Nodes (6): SipUsername, SipUsername, AllowedPattern, default, Description, Type

### Community 111 - "SSH Access Configuration"
Cohesion: 0.33
Nodes (6): SshCidr, SshCidr, AllowedPattern, default, Description, Type

### Community 112 - "Cloud-Init Server Setup"
Cohesion: 0.33
Nodes (5): runcmd, write_files, content, path, permissions

### Community 113 - "Development Environment Setup"
Cohesion: 0.33
Nodes (6): 1.1 Bun (runs Simu Desk), 1.2 cloudflared (gives your laptop a public HTTPS address), 1.3 Docker Desktop (only for publishing to the Marketplace), 1.4 A code editor, 1.5 Get the project ready, 1. Install the tools (Windows)

### Community 114 - "webpush.ts"
Cohesion: 0.09
Nodes (32): RFC-8188, RFC-8292, loadServerKeys(), decryptSecret(), deriveToken(), encryptSecret(), key(), maskSecret() (+24 more)

### Community 115 - "AWS Resource Mapping"
Cohesion: 0.40
Nodes (5): Properties, Type, AllocationId, InstanceId, EipAssociation

### Community 116 - "Instance Type Configuration"
Cohesion: 0.40
Nodes (5): AllowedValues, Default, Description, Type, InstanceType

### Community 117 - "Azure Deployment Template"
Cohesion: 0.40
Nodes (4): contentVersion, metadata, resources, $schema

### Community 118 - "Authentication Type Configuration"
Cohesion: 0.40
Nodes (5): allowedValues, defaultValue, metadata, type, authenticationType

### Community 119 - "VM Size Configuration"
Cohesion: 0.40
Nodes (5): vmSize, allowedValues, defaultValue, metadata, type

### Community 120 - "Ngrok Update Script"
Cohesion: 0.40
Nodes (3): [a, b], { bin }, [x, y, z]

### Community 121 - "Vercel Deployment Config"
Cohesion: 0.40
Nodes (4): cleanUrls, headers, $schema, trailingSlash

### Community 122 - "Repository URL Configuration"
Cohesion: 0.50
Nodes (4): RepoUrl, Default, Description, Type

### Community 123 - "Admin Username Configuration"
Cohesion: 0.50
Nodes (4): defaultValue, metadata, type, adminUsername

### Community 124 - "AT Username Configuration"
Cohesion: 0.50
Nodes (4): defaultValue, metadata, type, atUsername

### Community 125 - "Git Branch Configuration"
Cohesion: 0.50
Nodes (4): defaultValue, metadata, type, branch

### Community 126 - "Dashboard Password Metadata"
Cohesion: 0.50
Nodes (4): metadata, minLength, type, dashboardPassword

### Community 127 - "DNS Label Configuration"
Cohesion: 0.50
Nodes (4): defaultValue, metadata, type, dnsLabel

### Community 128 - "Domain Metadata Configuration"
Cohesion: 0.50
Nodes (4): defaultValue, metadata, type, domain

### Community 129 - "GitHub Token Metadata"
Cohesion: 0.50
Nodes (4): defaultValue, metadata, type, gitHubToken

### Community 130 - "Deployment Location Configuration"
Cohesion: 0.50
Nodes (4): defaultValue, metadata, type, location

### Community 131 - "Repository URL Metadata"
Cohesion: 0.50
Nodes (4): repoUrl, defaultValue, metadata, type

### Community 132 - "SIP Password Metadata"
Cohesion: 0.50
Nodes (4): sipPassword, defaultValue, metadata, type

### Community 133 - "SIP Username Metadata"
Cohesion: 0.50
Nodes (4): sipUsername, defaultValue, metadata, type

### Community 134 - "SSH Source Configuration"
Cohesion: 0.50
Nodes (4): sshSourceAddressPrefix, defaultValue, metadata, type

### Community 135 - "Console Safety Controls"
Cohesion: 0.67
Nodes (4): AI Kill Switch, Operator Console, Simu Desk Install, Console Policy

### Community 136 - "AI Environment Diagnostics"
Cohesion: 0.67
Nodes (3): bun run doctor, GEMINI_API_KEY, Google AI Studio

### Community 138 - "Voice Service Requirements"
Cohesion: 0.67
Nodes (3): Voice Local Requirements, httpx, websockets

### Community 139 - "Brand Logo Assets"
Cohesion: 1.00
Nodes (3): Simu Desk Logo (PNG), Simu Desk Logo (SVG), Simu Desk

### Community 166 - "keys.ts"
Cohesion: 0.10
Nodes (29): AT_REF, atBase(), atLowBalance(), refreshAtBalance(), refreshBalances(), refreshElevenLabs(), startBalanceChecks(), adminKeys (+21 more)

### Community 167 - "live.ts"
Cohesion: 0.10
Nodes (19): GreetingKind, AgentContext, mediaDir, Property, Brain, BrainScore, RunResult, saveRun() (+11 more)

### Community 168 - "agentcall.ts"
Cohesion: 0.22
Nodes (24): agentCallHistory(), deleteAgentCallback(), pendingAgentCallbacks(), utcToLocalInput(), agentCallButton(), callHoursLabel(), editSheet(), guestName() (+16 more)

### Community 169 - "whatsapp.test.ts"
Cohesion: 0.09
Nodes (14): RFC-2617, resetWhatsappInbound(), Challenge, digestHeader(), md5(), parseChallenge(), verifyDigest(), dir (+6 more)

### Community 170 - "admin.ts"
Cohesion: 0.11
Nodes (18): status, BudgetState, Category, costliestCalls(), DEFAULT_PRICES, OverBudget, saveLimits(), server (+10 more)

### Community 171 - "stt.ts"
Cohesion: 0.17
Nodes (20): runTurn(), vocabulary(), firstContent(), quickText(), textOf(), Audio, estimateSeconds(), EXT (+12 more)

### Community 172 - "agent.ts"
Cohesion: 0.14
Nodes (16): ModelCaller, Session, sessions, setModelCaller(), TurnInput, TurnResult, GeminiContent, GenerateRequest (+8 more)

### Community 173 - "consolelink.ts"
Cohesion: 0.27
Nodes (14): keyUsable(), applyPolicy(), put(), consoleEnabled(), ConsolePolicy, consoleUrl(), installId(), installToken() (+6 more)

### Community 174 - "tools.ts"
Cohesion: 0.21
Nodes (13): request(), Channel, I(), S(), toolDeclarations(), provisionElevenLabs(), testBrain(), toJsonSchema() (+5 more)

### Community 175 - "keys.test.ts"
Cohesion: 0.15
Nodes (8): lodge(), fakeGemini, fakeOpenAI, geminiCalls, geminiMode, oa, runCall(), slug()

### Community 176 - "prices"
Cohesion: 0.42
Nodes (12): currentUsage(), meter(), meterSttSeconds(), meterTelco(), meterTextTokens(), meterTranslation(), meterTts(), meterVoiceMinutes() (+4 more)

### Community 177 - "GeminiLiveEngine"
Cohesion: 0.24
Nodes (5): GeminiLiveEngine, connect(), fake, setup, setups

### Community 178 - "lang.test.ts"
Cohesion: 0.27
Nodes (7): MIXED, Scenario, SCENARIOS, Utterance, UTTERANCES, serializeSettings(), rwLodge()

### Community 179 - "on"
Cohesion: 0.22
Nodes (8): name, on, pull_request, push, schedule, workflow_dispatch, branches, cron

### Community 180 - "steps"
Cohesion: 0.36
Nodes (9): steps, steps, steps, id, if, name, run, uses (+1 more)

### Community 182 - "5. First real calls"
Cohesion: 0.25
Nodes (8): 5.1 Call the lodge, 5.2 Book a room (script), 5.3 Try the other things guests do, 5.4 Owner USSD menu (AT simulator), 5.5 Web test console (no phone needed), 5.6 Missed calls: AI picks up and rings back, 5.7 Call a guest back from the dashboard, 5. First real calls

### Community 183 - "at-registry"
Cohesion: 0.25
Nodes (8): continue-on-error, env, if, needs, runs-on, AT_IMAGE, AT_REGISTRY, at-registry

### Community 184 - "image"
Cohesion: 0.25
Nodes (8): if, needs, permissions, runs-on, image, permissions, contents, packages

### Community 185 - "Africa's Talking Marketplace listing: Simu Desk"
Cohesion: 0.25
Nodes (8): Africa's Talking Marketplace listing: Simu Desk, Basics, Callback URLs (shown in the dashboard under **Settings → Links for your phone provider**), Database / storage, Environment variables, Managed: LESOM runs Simu Desk for you, Pricing plans, Self-run: on your own Africa's Talking account

### Community 186 - "missed.test.ts"
Cohesion: 0.32
Nodes (6): hangup(), inbound(), placed, post(), saved, sms

### Community 187 - "8. Troubleshooting"
Cohesion: 0.29
Nodes (7): 8. Troubleshooting, Calling the number, Dashboard and server, Gemini errors, Missed calls, SIP phone does not register, SMS, USSD, M-Pesa

### Community 188 - "18 · Several AI keys, running out, and balances"
Cohesion: 0.29
Nodes (6): 18 · Several AI keys, running out, and balances, Adding keys, Balances that can be read, Seeing what's low or used up, Switching when a key runs out, What "used up" means

### Community 189 - "4. Verify everything"
Cohesion: 0.40
Nodes (5): 4.1 `bun test`: unit and integration tests (5 s), 4.2 `bun run e2e`: the whole system, no credentials needed (60 s), 4.3 `bun run doctor`: your real accounts and network (30 s), 4.4 `bun run doctor --call`: AT rings your phone, 4. Verify everything

### Community 190 - "jobs"
Cohesion: 0.40
Nodes (5): runs-on, jobs, deploy-lint, test, runs-on

### Community 191 - "Simu Desk documentation"
Cohesion: 0.67
Nodes (3): Simu Desk documentation, The road to the finish line, What's already done for you

## Knowledge Gaps
- **93 isolated node(s):** `RFC-6238`, `DEBIAN_FRONTEND`, `RFC-5545`, `RFC-4180`, `RFC-8291` (+88 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 1133 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **34 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Africa's Talking` connect `Branding and External Services` to `Call Flow Logic`, `bun run doctor`?**
  _High betweenness centrality (0.232) - this node is a cross-community bridge._
- **What connects `RFC-6238`, `DEBIAN_FRONTEND`, `RFC-5545` to the rest of the system?**
  _93 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `escapeHtml` be split into smaller, more focused modules?**
  _Cohesion score 0.07474276839448651 - nodes in this community are weakly interconnected._
- **Why does `bun run doctor` connect `bun run doctor` to `Installation and Deployment Guides`, `Branding and External Services`?**
  _High betweenness centrality (0.228) - this node is a cross-community bridge._
- **Should `governance.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.08677098150782361 - nodes in this community are weakly interconnected._
- **Why does `Documentation` connect `Installation and Deployment Guides` to `WhatsApp Integration Features`, `Feature Overview and Demos`, `Voice Brain Platforms`, `CHECKLIST.md`, `18 · Several AI keys, running out, and balances`, `Simu Desk documentation`?**
  _High betweenness centrality (0.145) - this node is a cross-community bridge._
- **Should `Python HTTP Server` be split into smaller, more focused modules?**
  _Cohesion score 0.06298701298701298 - nodes in this community are weakly interconnected._