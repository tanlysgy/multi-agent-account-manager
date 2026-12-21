(() => {
  const CLASH_SCRIPT = `function main(config) {
  const count = 5;          // 想分几个账号出口就改几
  const startPort = 17891;  // 起始端口，一般不用动
  const allNames = (config.proxies || []).map(p => p.name);

  const accGroups = [];
  const accListeners = [];
  for (let i = 1; i <= count; i++) {
    const name = \`账号\${i}出口\`;
    accGroups.push({ name, type: "select", proxies: [...allNames] });
    accListeners.push({
      name: \`acc\${i}\`,
      type: "http",
      port: startPort + i - 1,
      listen: "127.0.0.1",
      proxy: name,
    });
  }

  config["proxy-groups"] = [...accGroups, ...(config["proxy-groups"] || [])];
  config.listeners = [...(config.listeners || []), ...accListeners];
  return config;
}`;

  const RESIN_TEMPLATES = `# 每个账号固定一个 IP，出问题点「换 IP」即可刷新
http://{account}:TOKEN@127.0.0.1:2260
socks5://user-session-{session}:pass@us.example.com:1000

# 每次请求都随机换一个新 IP
socks5://user-session-{rand}:pass@us.example.com:1000

# 一次展开多个本地端口（自动生成 17891~17895）
http://127.0.0.1:17891-17895`;

  const DOCKER_SYNC_CMD = `docker run -d --name diehao-sync \\
  -p 8787:8787 -v diehao_sync:/data \\
  ghcr.io/ldjx7/diehao-sync-server:latest`;

  const MCP_EXAMPLE = `# 给 Claude Code / Codex 连的本地地址（在叠号里可直接一键复制）
http://127.0.0.1:<端口>/mcp
Authorization: Bearer <密钥>

# 在叠号里接入外部浏览器工具（Stdio 预设）
npx -y @playwright/mcp@latest`;

  const MAC_XATTR_CMD = `xattr -rd com.apple.quarantine /Applications/叠号.app`;

  const WIN_HASH_CMD = `Get-FileHash .\\account-manager-windows-x64-setup.exe -Algorithm SHA256`;

  const QUICKSTART = {
    zh: {
      title: "3 分钟快速开始",
      desc: "第一次打开不用全看完，先按这 3 步把第一个号用起来。",
      routeLabel: "你想做什么？直接跳到对应章节：",
      steps: [
        {
          badge: "第 1 步 · 装好",
          title: "打开叠号（别被系统拦截吓到）",
          body: "Mac 把图标拖进「应用程序」；若提示“已损坏”，复制 1.1 里的命令运行一次。Windows 弹窗点「更多信息 → 仍要运行」。",
        },
        {
          badge: "第 2 步 · 加号",
          title: "添加你的第一个 AI 账号",
          body: "左边选平台 → 点右上角「+ 新增」→ 直接登录。如果 Google 登录被拦住，改看 1.3 用浏览器 Cookie 粘贴进去。",
        },
        {
          badge: "第 3 步 · 按需开",
          title: "其他功能用到再翻",
          body: "只有 1～2 个号直接聊就行；想要手机也用去扫码同步，号多怕串 IP 再开代理池，想让几个 AI 一起讨论就拉群。",
        },
      ],
      routes: [
        { label: "Google 登录不上 / 导 Cookie", href: "#accounts-cookie", jump: "1.3 →" },
        { label: "把几个 AI 拉进同一个群", href: "#group", jump: "第 2 章 →" },
        { label: "多号怕串 IP / 配代理池", href: "#proxy", jump: "第 3 章 →" },
        { label: "电脑账号同步到手机", href: "#sync", jump: "第 4 章 →" },
        { label: "让 AI 帮忙点鼠标 / 接 MCP", href: "#brain", jump: "第 5 章 →" },
        { label: "Chrome 侧栏 / 微信 QQ 远程聊", href: "#ecosystem", jump: "第 6 章 →" },
      ],
    },
    en: {
      title: "3-Minute Quick Start",
      desc: "You do not need to read the whole page. Do these 3 steps first.",
      routeLabel: "Jump straight to what you need:",
      steps: [
        {
          badge: "Step 1 · Install",
          title: "Open Diehao",
          body: "On macOS, drag the app into Applications; if warned it is damaged, run the command in 1.1 once. On Windows, click More info → Run anyway.",
        },
        {
          badge: "Step 2 · Add Account",
          title: "Log in to your first AI",
          body: "Pick a platform on the left → click + Add → sign in. If Google sign-in gets blocked, use Cookie import in 1.3.",
        },
        {
          badge: "Step 3 · Expand Later",
          title: "Skip advanced tools for now",
          body: "Just chat right away. Come back when you want mobile sync, separate proxy IPs, group chats, or desktop control.",
        },
      ],
      routes: [
        { label: "Google login blocked / Cookie", href: "#accounts-cookie", jump: "1.3 →" },
        { label: "Put multiple AIs in one group", href: "#group", jump: "Ch 2 →" },
        { label: "Give each account its own IP", href: "#proxy", jump: "Ch 3 →" },
        { label: "Sync desktop accounts to phone", href: "#sync", jump: "Ch 4 →" },
        { label: "Let AI control your computer", href: "#brain", jump: "Ch 5 →" },
        { label: "Browser sidebar / WeChat & QQ", href: "#ecosystem", jump: "Ch 6 →" },
      ],
    },
  };

  const CHAPTERS = [
    {
      id: "accounts",
      num: "01",
      zh: {
        shortTitle: "安装、登录与设置",
        title: "第一章 · 安装、登录与基础设置",
        subtitle: "把第一个账号顺利用起来，顺便认识常用设置",
        overview:
          "叠号会给每个账号开一个独立的“小房间”（系统原生隔离容器），同一平台登再多号也不会串号。升级覆盖安装也不会丢账号。",
        tags: ["Muse · Meta", "Hark", "Cue · Manus", "小豆 · 豆包", "ChatGPT · Dot", "Gemini（Cookie）", "自定义站点"],
        sections: [
          {
            id: "accounts-overview",
            num: "1.1",
            title: "装好并打开（Mac / Windows / Android）",
            subtitle: "解决首次打开的常见安全拦截提示",
            when: "刚下载好安装包，第一次打开时看这里。",
            steps: [
              ["macOS：", "打开 .dmg 后务必把「叠号.app」拖到「应用程序」里再启动（别在镜像里直接运行）。若提示“已损坏”或“无法验证开发者”，复制下面命令到终端回车即可；也可先点取消，再去「系统设置 → 隐私与安全性」底部点「仍要打开」。"],
              ["Windows：", "双击 .exe 若弹出“Windows 已保护你的电脑”，点「更多信息 → 仍要运行」。Win10 精简版打开白屏时，装一下微软的 Edge WebView2 运行时即可。"],
              ["Android：", "按提示允许“安装未知来源应用”后安装；如果提示不支持多账号隔离，去应用商店更新一下系统 WebView 或 Chrome。"],
            ],
            code: {
              label: "macOS 提示“已损坏”时运行这条（Windows 哈希校验命令也附在下方）",
              text: `${MAC_XATTR_CMD}\n\n# Windows 如需核对安装包 SHA-256（PowerShell）\n${WIN_HASH_CMD}`,
            },
            images: [
              { src: "./assets/desktop-v05-overview.png", caption: "主界面长这样：最左选平台，中间看号和额度，右边聊天" },
            ],
            callout: "提示：数据保存在本机（v0.8+ 已切换 SQLite 本地存储，启动更稳），覆盖安装或应用内更新都不会清掉已登录账号。",
          },
          {
            id: "accounts-native",
            num: "1.2",
            title: "添加账号、看额度与切换聊天模式",
            subtitle: "支持内置平台，也能自己加 ChatGPT / Claude / DeepSeek 等任意网站",
            when: "想加新账号、看还剩多少额度，或者觉得网页太卡想切轻量聊天。",
            steps: [
              ["加内置平台号：", "在左侧栏选 Muse / Hark / Cue / 小豆 / Dot，点右上角「+ 新增」创建独立账号。"],
              ["ChatGPT · Dot：", "点「+ 新增 → 官方 OAuth 登录」，浏览器里授权完会自动跳回叠号；鼠标放账号上能看 5 小时限额、周限额和 Credits 余额。"],
              ["小豆（豆包）：", "点「+ 新增」可选手机号验证码、抖音/豆包/小豆 App 扫码，或者直接粘 Cookie，不用加载完整网页。"],
              ["加其他 AI 网站：", "点左侧底部「+ 添加自定义站点」，内置 ChatGPT、Claude、Gemini、DeepSeek、Kimi、Grok 预设，一键加进隔离窗口。"],
              ["轻量聊天 ↔ 网页窗口：", "协议型平台默认用轻量直连界面（省内存、回复快）；需要改官方网页设置或重新验证时，随时切回网页窗口。"],
            ],
            callout: "提示：左侧底部还有平台排序按钮，可以把常用平台拖到最前面。部分平台若遇到限流，群聊按渠道自动选号时会优先切到额度更多的号。",
          },
          {
            id: "accounts-cookie",
            num: "1.3",
            title: "登录不上？用 Cookie 直接导入",
            subtitle: "专治 Google 第三方登录在内嵌窗口里被拦、转圈的问题",
            when: "你在叠号窗口里点 Google 登录失败，但在 Chrome 浏览器里本来就能正常用。",
            rows: [
              ["只导单域（如 muse.ai）", "能正常聊天和看额度，但识别不出真实邮箱（需要点「手动改名」自己备注）。"],
              ["双域一起导（推荐）", "muse.ai + meta.com 一起导出，叠号会自动同步真实邮箱，点开 Meta 账户中心也是登录态。"],
            ],
            steps: [
              ["先在 Chrome 登录好：", "用平时的 Chrome 打开目标网站（如 muse.ai，建议顺手也打开 accountscenter.meta.com）。"],
              ["用插件导出：", "安装 Chrome 扩展 Get cookies.txt LOCALLY，点 Export All Cookies 复制内容（格式是 cookies.txt 或 JSON 都行）。"],
              ["粘进叠号：", "在叠号点「+ 新增」，把内容贴进「导入 Cookie（可选）」后点「创建并打开」；已有账号也能点编辑图标覆盖更新。"],
            ],
            images: [
              { src: "./assets/guide/desktop-cookie-import.png", caption: "新增账号弹窗：直接粘贴 Cookie，点「创建并打开」就是已登录状态" },
            ],
            callout: "放心：叠号会自动过滤域名，只导入当前 AI 网站需要的 Cookie，不会把你其他网站的登录信息混进来。",
          },
          {
            id: "accounts-settings",
            num: "1.4",
            title: "6 个设置页面各管什么（v0.9.7 速查）",
            subtitle: "不用翻来翻去，记住你要改的东西在哪个标签页就行",
            when: "想换深色/毛玻璃、调字号、改下载目录、改提示音，或者省内存时看这里。",
            rows: [
              ["常规", "换中英文、调字号和缩放、改文件下载目录、关闭窗口最小化到托盘；也在这选翻译引擎（含免配置的「免费翻译」）。"],
              ["外观（新）", "v0.8+ Liquid Glass 毛玻璃效果、浅色/深色主题、性能模式、横幅显示开关（本页改完立即生效，不用点保存）。"],
              ["智能与保活", "自动审批安全操作、协议直连加速、是否允许 AI 读写笔记本；多号卡顿可调「后台保活窗口上限」或一键切轻量模式。"],
              ["消息提醒", "4 套内置或自定义提示音、系统弹窗、后台额度检测间隔（设 0 只手动刷新）、全局呼出快捷键。"],
              ["扩展与通道", "仅桌面端。管理 Chrome / Edge 侧栏扩展、微信 iLink 扫码、QQ 机器人。"],
              ["网络与诊断", "进代理池管理；调试报错时可开抓包并导出（导出时会自动脱敏 Cookie 和密钥）。"],
            ],
            images: [
              { src: "./assets/guide/desktop-v05-settings-general.png", caption: "常规设置：语言、缩放、下载目录、托盘等" },
              { src: "./assets/guide/desktop-v05-settings-notify.png", caption: "提醒与保活：提示音、检测间隔、全局快捷键" },
            ],
            callout: "顺带一提：若客户端里有「福利活动 · 社区抽奖」，需要先在账号里绑定并验证邮箱，才能免费报名参与。",
          },
        ],
      },
      en: {
        shortTitle: "Install & Login",
        title: "Chapter 1 · Install, Login & Settings",
        subtitle: "Get your first account working smoothly and learn where each setting lives",
        overview:
          "Each account gets its own OS-native isolated container, so logins never mix. In-place upgrades preserve all accounts.",
        tags: ["Muse · Meta", "Hark", "Cue · Manus", "Xiaodou", "ChatGPT · Dot", "Gemini (Cookie)", "Custom Sites"],
        sections: [
          {
            id: "accounts-overview",
            num: "1.1",
            title: "Install & First Launch (Mac / Windows / Android)",
            subtitle: "Clear the usual unsigned-app warnings in seconds",
            when: "Read this the first time you open the installer.",
            steps: [
              ["macOS:", "Drag the app into Applications first (never run inside the DMG). If blocked as damaged, run the command below once — or open System Settings → Privacy & Security → Open Anyway."],
              ["Windows:", "If SmartScreen appears, click More info → Run anyway. On stripped Win10 systems showing a blank screen, install Microsoft Edge WebView2 Runtime."],
              ["Android:", "Allow installing unknown apps. If multi-profile isolation isn't supported, update Android System WebView or Chrome."],
            ],
            code: {
              label: "macOS Gatekeeper fix + Windows SHA-256 verify command",
              text: `${MAC_XATTR_CMD}\n\n# Optional Windows SHA-256 check (PowerShell)\n${WIN_HASH_CMD}`,
            },
            images: [
              { src: "./assets/desktop-v05-overview.png", caption: "Main workspace: platforms on the left, accounts & quotas in the middle, chat on the right" },
            ],
            callout: "Tip: v0.8+ stores local state in SQLite for faster, safer persistence across updates.",
          },
          {
            id: "accounts-native",
            num: "1.2",
            title: "Add Accounts, Quotas & Chat Modes",
            subtitle: "Built-in platforms plus presets for ChatGPT, Claude, DeepSeek, Kimi & Grok",
            when: "Adding new accounts, checking quota, or switching to lightweight chat.",
            steps: [
              ["Built-in providers:", "Select Muse / Hark / Cue / Xiaodou / Dot on the left and click + Add."],
              ["ChatGPT · Dot:", "Choose Official OAuth Login to authorize in your browser. Hover the account row to view 5h, weekly, and Credits quotas."],
              ["Xiaodou:", "Connect via SMS code, app QR scan, or pasted Cookie — no heavy web view needed."],
              ["Custom sites:", "Click + Add Custom Site at the bottom left for presets like ChatGPT, Claude, Gemini, DeepSeek, Kimi, or Grok."],
              ["Lightweight ↔ WebView:", "Protocol services default to lightweight chat; switch back to full WebView anytime."],
            ],
            callout: "Tip: Reorder providers on the left rail whenever you like. Group auto-selection favors accounts with higher remaining quota.",
          },
          {
            id: "accounts-cookie",
            num: "1.3",
            title: "Sign-In Blocked? Import Cookies",
            subtitle: "Fix Google OAuth limits inside embedded browsers",
            when: "Google login fails inside Diehao even though you are logged in on Chrome.",
            rows: [
              ["Single domain (muse.ai only)", "Chat and quotas work, but email cannot be detected automatically (rename manually)."],
              ["Dual domain (recommended)", "Include both muse.ai and meta.com to sync your real email and keep Meta Accounts Center signed in."],
            ],
            steps: [
              ["Log in on Chrome:", "Open the target site (for Muse, also open accountscenter.meta.com)."],
              ["Export cookies:", "Use Get cookies.txt LOCALLY → Export All Cookies (Netscape cookies.txt or JSON)."],
              ["Paste into Diehao:", "Open + Add → paste into Import Cookie (optional) → Create & Open."],
            ],
            images: [
              { src: "./assets/guide/desktop-cookie-import.png", caption: "Add Account dialog: paste cookies and jump straight into a logged-in session" },
            ],
            callout: "Safe by default: Diehao filters out unrelated domains automatically.",
          },
          {
            id: "accounts-settings",
            num: "1.4",
            title: "Quick Map of the 6 Settings Tabs (v0.9.7)",
            subtitle: "Know exactly which tab to open",
            when: "Customizing appearance, zoom, download folder, alerts, or memory limits.",
            rows: [
              ["General", "Language, font/UI zoom, download folder, tray minimize, and translation engine (free built-in option included)."],
              ["Appearance (New)", "v0.8+ Liquid Glass styling, light/dark theme, perf mode, and banner toggle (applies instantly)."],
              ["Smart & Keep-Alive", "Auto-approve safe actions, protocol acceleration, AI notebook access, keep-alive window cap, and lightweight toggle."],
              ["Notifications", "4 built-in or custom alert sounds, OS notifications, quota refresh interval, and global hotkey."],
              ["Extensions & Channels", "Desktop only: Chrome/Edge sidebar extension, WeChat iLink, and QQ Bot."],
              ["Network & Diagnostics", "Proxy pool shortcut and sanitized protocol capture export."],
            ],
            images: [
              { src: "./assets/guide/desktop-v05-settings-general.png", caption: "General settings: language, zoom, tray, downloads" },
              { src: "./assets/guide/desktop-v05-settings-notify.png", caption: "Alerts & keep-alive: sounds, interval, global shortcut" },
            ],
            callout: "Note: When community lottery events are active, bind and verify an email on your account first to join for free.",
          },
        ],
      },
    },
    {
      id: "group",
      num: "02",
      zh: {
        shortTitle: "多 AI 群聊与角色",
        title: "第二章 · 把多个 AI 拉进一个群",
        subtitle: "不用来回切窗口复制粘贴，发一句话让几个 AI 分工干活",
        overview:
          "你可以把不同平台的账号、内置大脑，甚至外部 API / CLI 模型拉进同一个群聊，像微信拉群一样协同讨论。",
        tags: ["4 种协作模式", "@渠道自动换号", "PDF/Word/Excel 解析", "Cue 多角色"],
        sections: [
          {
            id: "group-modes",
            num: "2.1",
            title: "拉群 & 4 种聊法怎么选？",
            subtitle: "看这张表选模式，不用记复杂名词",
            when: "想对比几个 AI 的回答、让一个写一个审，或者派一个当“组长”统筹。",
            rows: [
              ["并行讨论", "大家各答各的 → 适合“问同一个问题，看谁答得更好”。"],
              ["评审流", "第一个写初稿，后面逐个挑错、补全、润色 → 适合写文章/代码。"],
              ["A2A 接力", "成员按顺序往下接，每人接着上个人的结果继续做。"],
              ["指挥官派活", "指定一个“组长”，自动把任务拆开派给成员，做完汇总（支持 1～3 轮）。"],
            ],
            steps: [
              ["建群：", "电脑端点左侧「多 AI 协同群聊 +」（手机端在「联系人 → 我的群聊 +」）。"],
              ["挑成员：", "勾选你想拉的 AI 账号，也能顺手加「API/CLI」外部模型。"],
              ["选模式开聊：", "在输入框下方切模式，发消息时用 @成员、@渠道（按剩余额度自动挑号，失败自动换号）或 @全体。"],
            ],
            images: [
              { src: "./assets/desktop-group-chat.png", caption: "多 AI 群聊界面：一边看各成员接力回复，一边切换协作模式" },
            ],
          },
          {
            id: "group-context",
            num: "2.2",
            title: "发文档、看 PDF 与防止聊跑偏",
            subtitle: "v0.9.0+ 已内置文档文本提取，长文件直接拖进去问",
            when: "要让 AI 看 PDF / Word / Excel / 图片，或者聊太久怕它忘记前面规则。",
            steps: [
              ["直接拖文件进去：", "单聊和群聊都支持拖拽或粘贴图片、视频、音频、PDF、Word（docx）、Excel（xlsx）等常见文件（单次最多 3 个、单文件 ≤ 20MB），叠号会自动提取文档文字给模型读。"],
              ["直接预览结果：", "AI 回传的 PDF 可以直接在聊天气泡里翻页看，也能一键复制或存到你设好的下载目录。"],
              ["防跑偏小工具：", "点群聊顶部工具栏，可以写「共享上下文 / 技能（Skills）」固定规则；一段任务聊完点「沉淀本轮结论」，再开「新话题」就清爽多了。"],
            ],
          },
          {
            id: "group-cue-roles",
            num: "2.3",
            title: "Cue 一个号拆成多个角色",
            subtitle: "同一个账号下分出“写代码 / 翻译 / 策划”，各聊各的不串线",
            when: "你在用 Cue，不想所有话题都混在一个对话框里。",
            steps: [
              ["同步官方 Agent：", "进 Cue 会话顶部点角色栏的「同步 Agent」，拉取你云端建好的官方角色。"],
              ["新建本地角色：", "点「+ 角色」填个名字和人设，它会拥有独立的本地聊天记录，跟主会话完全隔开。"],
              ["拉进群里用：", "建群或编辑群成员时，可以给同一个 Cue 账号绑上指定角色去分工干活。"],
            ],
            images: [
              { src: "./assets/desktop-v05-cue-roles.png", caption: "Cue 顶部角色栏：随时在官方 Agent 与本地自定义角色间切换" },
            ],
          },
        ],
      },
      en: {
        shortTitle: "Group Chat & Roles",
        title: "Chapter 2 · Multi-AI Group Chat",
        subtitle: "Stop copy-pasting between tabs — put multiple AIs in one room",
        overview:
          "Combine accounts across providers, the Built-in Brain, and external API/CLI models in a single group conversation.",
        tags: ["4 Modes", "@channel Auto-Switch", "Doc Extraction", "Cue Roles"],
        sections: [
          {
            id: "group-modes",
            num: "2.1",
            title: "Create a Group & Pick the Right Mode",
            subtitle: "A quick cheat sheet for all 4 orchestration modes",
            when: "Comparing answers, reviewing drafts, or delegating multi-step work.",
            rows: [
              ["Parallel", "Everyone answers at once — best for comparing answers."],
              ["Review Pipeline", "First AI drafts; the rest critique and refine in order."],
              ["A2A Relay", "Each agent builds directly on the previous agent's output."],
              ["Commander", "One leader splits tasks, dispatches members, and summarizes (1–3 rounds)."],
            ],
            steps: [
              ["Create:", "Click + next to Multi-AI Group Chat on desktop (Contacts → My Groups + on mobile)."],
              ["Add members:", "Pick any logged-in AI accounts or external API/CLI agents."],
              ["Send:", "Choose a mode below the input box and mention @member, @channel (auto-picks highest quota), or @all."],
            ],
            images: [
              { src: "./assets/desktop-group-chat.png", caption: "Group chat workspace with live relay replies and mode switcher" },
            ],
          },
          {
            id: "group-context",
            num: "2.2",
            title: "Attach Docs, Preview PDFs & Keep Context Clean",
            subtitle: "v0.9.0+ extracts text from PDF, Word, and Excel automatically",
            when: "Sharing files with AIs or resetting a long topic without losing rules.",
            steps: [
              ["Drop files in:", "Drag or paste up to 3 files (≤ 20MB each): images, video, audio, PDF, DOCX, XLSX, text, etc."],
              ["Inline preview:", "Preview returned PDFs page by page right inside chat bubbles, or save to your download folder."],
              ["Stay organized:", "Use Shared Context & Skills for rules, Save Summary to capture conclusions, and Start New Topic to clear clutter."],
            ],
          },
          {
            id: "group-cue-roles",
            num: "2.3",
            title: "Split One Cue Account into Multiple Roles",
            subtitle: "Keep coding, writing, and planning threads strictly separate",
            when: "Using Cue for different jobs without mixing conversation history.",
            steps: [
              ["Sync official Agents:", "Click Sync Agents in the Cue role bar to load cloud Agents."],
              ["Add local personas:", "Click + Role to create an isolated local thread with its own system prompt."],
              ["Bind in groups:", "Assign a specific Cue Agent or custom role to any group member."],
            ],
            images: [
              { src: "./assets/desktop-v05-cue-roles.png", caption: "Cue role bar: switch between cloud Agents and isolated local roles" },
            ],
          },
        ],
      },
    },
    {
      id: "proxy",
      num: "03",
      zh: {
        shortTitle: "代理池与分 IP",
        title: "第三章 · 让多个账号各走不同 IP",
        subtitle: "内置 sing-box 引擎，电脑和手机都不用再折腾复杂规则",
        overview:
          "当同一平台登了很多号、担心共用一个 IP 被限流或风控时，用这章把每个号分开走不同出口。改完不会影响你电脑本身的全局网络。",
        skipNote: "只有 1～2 个号、平时正常能用？本章可以直接跳过。",
        tags: ["四端内置 sing-box", "导入机场订阅", "一键换 IP", "二级中转", "Clash Verge"],
        sections: [
          {
            id: "proxy-pool",
            num: "3.1",
            title: "最省心：用叠号自带的「代理池」",
            subtitle: "粘贴订阅 → 测速筛选 → 勾账号绑定，电脑手机都能用",
            when: "你有机场订阅链接，想最快速地给不同账号分不同节点。",
            steps: [
              ["新建池：", "点顶部（或左侧）的「代理池」→「+ 新建池」。"],
              ["拉取节点：", "粘上机场订阅（Clash / Base64 或节点链接）点「拉取解析」；可用关键词筛选地区（比如 美国|日本|新加坡）。"],
              ["测速防冲突：", "点「测速 → 按延迟排序 / 仅留可用」。如果电脑已经开了小火箭/Clash 的 TUN 模式，务必勾选「绕过系统 TUN 直连节点」。"],
              ["绑定账号：", "右侧勾选要绑定这个池的账号（可顺带「联动默认时区」）；想固定某个号只走单一节点，就去「账号设置 → 池内指定节点」。"],
            ],
            images: [
              { src: "./assets/desktop-v05-proxy-pool.png", caption: "代理池界面：导入订阅、测速筛节点、右侧批量绑定账号" },
            ],
            callout: "什么是「全局前置线路（二级中转）」？就是让“高速机场 → 静态住宅落地 IP”串联起来，电脑不用开系统全局代理。在代理池顶部开启并填前置地址，再去目标账号勾选「经全局前置线路中转」即可。",
          },
          {
            id: "proxy-resin",
            num: "3.2",
            title: "动态住宅 IP（一键换 IP 模板）",
            subtitle: "一个占位符自动给每个号分配固定出口，不用开一堆端口",
            when: "你买了按流量/会话计费的住宅代理，或用 Resin 管理大量账号。",
            rows: [
              ["{account} / {session}", "每个账号固定锁住一个专属 IP；哪天某号限流了，编辑账号点「换 IP」立刻换新。"],
              ["{rand}", "每次请求随机换 IP（记得同时勾上「动态轮换模式」）。"],
              ["17891-17895", "端口区间写法，一行自动展开 5 个本地节点。"],
            ],
            code: {
              label: "在「手动节点」里每行贴一条（点右上角可直接复制）",
              text: RESIN_TEMPLATES,
            },
            callout: "手机端（iOS / Android）也内置了原生 sing-box，导入订阅或填单账号 HTTP / HTTPS / SOCKS5 代理都能直接隔离生效。",
          },
          {
            id: "proxy-clash",
            num: "3.3",
            title: "习惯用 Clash Verge？分端口绑号 3 步走",
            subtitle: "只适合桌面端喜欢在 Clash 里手动点选节点的用户",
            when: "你不想用叠号订阅池，想继续在 Clash Verge 界面里管节点。",
            steps: [
              ["写入扩展脚本：", "打开 Clash Verge → 左侧「订阅」→ 找到「全局扩展脚本」右键「编辑文件」，把下面脚本粘进去保存启用。"],
              ["给每个出口选节点：", "回到左侧「代理」页，你会看到「账号1出口」「账号2出口」……分别给它们选不同节点。"],
              ["回叠号绑定并测速：", "在对应账号「账号设置 → 独立代理」填 http://127.0.0.1:17891（第二个填 17892，以此类推），点「测速查IP」确认出口不一样就完成了。"],
            ],
            code: {
              label: "Clash Verge 全局扩展脚本（默认分 5 个端口 17891~17895）",
              text: CLASH_SCRIPT,
            },
            images: [
              { src: "./assets/guide/clash-verge-script.jpg", caption: "1. 在 Clash Verge 右键编辑「全局扩展脚本」" },
              { src: "./assets/guide/clash-verge-groups.jpg", caption: "2. 在「代理」页给每个账号出口选不同节点" },
            ],
            extraImages: [
              { src: "./assets/guide/proxy-muse1.jpg", caption: "账号 1 绑 17891" },
              { src: "./assets/guide/proxy-muse2.jpg", caption: "账号 2 绑 17892" },
              { src: "./assets/guide/proxy-muse3.jpg", caption: "账号 3 绑 17893" },
            ],
          },
        ],
      },
      en: {
        shortTitle: "Proxy Pool & IPs",
        title: "Chapter 3 · Give Each Account Its Own IP",
        subtitle: "Built-in sing-box engine across desktop and mobile without altering system proxy",
        overview:
          "Use this chapter when managing many accounts on the same platform to avoid shared-IP rate limits.",
        skipNote: "Only using 1–2 accounts? Feel free to skip this chapter.",
        tags: ["Embedded sing-box", "Subscriptions", "1-Click Rotate IP", "2-Hop Pre-Proxy", "Clash Verge"],
        sections: [
          {
            id: "proxy-pool",
            num: "3.1",
            title: "Easiest Way: Built-In Proxy Pool",
            subtitle: "Paste subscription → speed test → bind accounts on desktop or mobile",
            when: "You have a Clash/Base64 subscription or node URLs.",
            steps: [
              ["Create pool:", "Open Proxy Pool → + New Pool."],
              ["Fetch nodes:", "Paste your subscription URL or node links → Fetch. Filter by region keywords if needed."],
              ["Test & avoid loops:", "Click Speed Test → sort by latency. If a system TUN VPN is already running, enable Bypass System TUN."],
              ["Bind accounts:", "Check accounts on the right (optionally sync default timezone), or pin a single node inside Account Settings."],
            ],
            images: [
              { src: "./assets/desktop-v05-proxy-pool.png", caption: "Proxy Pool: fetch subscriptions, test latency, and bulk-bind accounts" },
            ],
            callout: "What is Global Pre-Proxy (2-hop)? It routes fast relay → static residential exit IP locally without turning on a system proxy.",
          },
          {
            id: "proxy-resin",
            num: "3.2",
            title: "Dynamic Residential IPs (One-Click Rotate)",
            subtitle: "Assign sticky IPs per account using simple placeholders",
            when: "Using residential rotating proxies or Resin.",
            rows: [
              ["{account} / {session}", "Keeps one sticky IP per account; click Rotate IP in Account Settings whenever rate-limited."],
              ["{rand}", "Uses a fresh random IP on every request (enable Dynamic Rotation Mode)."],
              ["17891-17895", "Expands a port range automatically."],
            ],
            code: {
              label: "Manual node template examples",
              text: RESIN_TEMPLATES,
            },
            callout: "iOS and Android include native sing-box as well — subscriptions and per-account HTTP/HTTPS/SOCKS5 proxies work directly inside the app.",
          },
          {
            id: "proxy-clash",
            num: "3.3",
            title: "Using Clash Verge? 3-Step Port Binding",
            subtitle: "Optional desktop workflow for manual node picking inside Clash Verge",
            when: "You prefer managing each account's exit inside Clash Verge UI.",
            steps: [
              ["Add script:", "In Clash Verge → Profiles → Global Extension Script → Edit File, paste the script below and save."],
              ["Pick nodes:", "Open Proxies and assign different nodes to Account1Exit, Account2Exit, etc."],
              ["Bind in Diehao:", "Set each account's proxy to http://127.0.0.1:17891, 17892… and click Test & Check IP."],
            ],
            code: {
              label: "Clash Verge Global Extension Script",
              text: CLASH_SCRIPT,
            },
            images: [
              { src: "./assets/guide/clash-verge-script.jpg", caption: "1. Edit Global Extension Script in Clash Verge" },
              { src: "./assets/guide/clash-verge-groups.jpg", caption: "2. Pick a different node for each exit group" },
            ],
            extraImages: [
              { src: "./assets/guide/proxy-muse1.jpg", caption: "Account 1 → 17891" },
              { src: "./assets/guide/proxy-muse2.jpg", caption: "Account 2 → 17892" },
              { src: "./assets/guide/proxy-muse3.jpg", caption: "Account 3 → 17893" },
            ],
          },
        ],
      },
    },
    {
      id: "sync",
      num: "04",
      zh: {
        shortTitle: "同步到手机与备份",
        title: "第四章 · 电脑同步到手机 & 多端备份",
        subtitle: "不用在手机上重新一个个登录，全部本地加密传输",
        overview:
          "同步前会用 AES-256-GCM 在你本机先加密，服务器就算经过也只能看到乱码。合并采用「只增不删」，不会冲掉另一台设备已有的账号。",
        tags: ["只增不删合并", "扫码 3 分钟失效", "Docker / CF 实时同步", "WebDAV", ".maam 备份"],
        sections: [
          {
            id: "sync-lan",
            num: "4.1",
            title: "最快：扫码把电脑账号传到手机",
            subtitle: "同一 Wi-Fi 直传；不在一个网也能开临时加密中转",
            when: "第一次把电脑登录好的账号搬到手机（或另一台电脑）。",
            rows: [
              ["只搬一次号", "用本节「扫码同步」，30 秒搞定，不需要任何服务器。"],
              ["想长期实时收发消息", "看 4.3 配「自建实时同步」或 WebDAV。"],
              ["只做本地存档", "看 4.3 导出 .maam 加密备份文件。"],
            ],
            steps: [
              ["打开同步面板：", "点电脑端右上角「同步」按钮。"],
              ["勾选范围（重要）：", "展开「选择账号」勾选要传的号。电脑传手机时，「包含账号代理配置」保持关闭（避免把电脑本地 127.0.0.1 端口传给手机）。"],
              ["出二维码：", "点「开启共享」生成一次性二维码（3 分钟或扫 3 次后自动作废）。若手机和电脑不在同一 Wi-Fi 扫不通，勾上「启用官网 / Cloudflare 加密中转通道」再生成一次。"],
            ],
            images: [
              { src: "./assets/guide/sync-panel-1.png", caption: "1. 点顶部「同步」打开面板" },
              { src: "./assets/guide/sync-select.jpg", caption: "2. 按需勾选要同步的账号（跨设备别勾代理）" },
              { src: "./assets/guide/sync-qr.jpg", caption: "3. 生成一次性加密二维码，3 分钟自动失效" },
            ],
            wideThree: true,
          },
          {
            id: "sync-mobile",
            num: "4.2",
            title: "手机端扫码接收 & 平时怎么用",
            subtitle: "iOS / Android 已升级悬浮胶囊毛玻璃界面，支持应用内更新",
            when: "电脑已经生成好二维码，准备用手机扫一扫接收。",
            steps: [
              ["扫码合并：", "打开手机端「我的 → 多端加密同步 → 扫码直接同步」，扫电脑二维码，等几秒就合并完了。"],
              ["日常使用：", "点账号即可在手机隔离容器里聊天、看额度；Android 收到新版提示时可应用内一键校验更新（SHA-256）。"],
            ],
            images: [
              { src: "./assets/guide/mobile-sync-first.png", caption: "手机端扫码同步入口" },
              { src: "./assets/guide/android-muse-accounts.png", caption: "手机端多账号与实时额度" },
              { src: "./assets/guide/android-muse-chat.png", caption: "手机端独立对话窗口" },
              { src: "./assets/guide/android-update-modal.png", caption: "Android 应用内校验更新" },
            ],
          },
          {
            id: "sync-selfhost",
            num: "4.3",
            title: "长期自动同步 & 备份文件（3 选 1）",
            subtitle: "想电脑手机实时同步聊天记录、图片文件，甚至远程控电脑就配这个",
            when: "不想每次手动扫码，希望多台设备自动保持一致。",
            steps: [
              ["自建实时同步（最推荐）：", "有服务器用下面 Docker 一行命令启动；没服务器去官网下载区点「一键部署 CF 同步服务」。然后在「同步 → 云端自动同步 → 自建同步服务」填地址，设一个 ≥ 4 位的加密口令。"],
              ["WebDAV（接坚果云/NAS/AList）：", "切到 WebDAV 标签填地址和账号，同样设加密口令即可定时同步。"],
              ["配好一台，扫码绑其他：", "点生成 maam-cloud-cfg:// 配置二维码，其他设备扫一下就能免手填绑定。"],
              [".maam 加密备份：", "切到「加密备份文件」设口令导出，重装系统或换电脑时导入恢复即可（可选包含代理池和笔记本）。"],
            ],
            code: {
              label: "Docker 一行命令启动自己的实时同步服务",
              text: DOCKER_SYNC_CMD,
            },
            callout: "安全提示：加密口令只留在你自己的设备里，服务端存的都是密文——但这也意味着口令忘了没法找回，建议记好。",
          },
        ],
      },
      en: {
        shortTitle: "Sync & Mobile",
        title: "Chapter 4 · Sync to Phone & Backups",
        subtitle: "Move your desktop accounts to mobile in seconds with local encryption",
        overview:
          "Data is encrypted locally with AES-256-GCM before leaving your device. Merging is add-only, so existing accounts on the receiving device are kept intact.",
        tags: ["Add-Only Merge", "One-Time QR", "Docker / CF Sync", "WebDAV", ".maam Backup"],
        sections: [
          {
            id: "sync-lan",
            num: "4.1",
            title: "Fastest: Scan QR from Desktop to Phone",
            subtitle: "Direct LAN transfer by default, with optional encrypted relay",
            when: "Moving accounts from desktop to phone or another computer.",
            rows: [
              ["One-time transfer", "Use Scan QR in this section — no server required."],
              ["Always-on realtime sync", "Jump to 4.3 for Self-Hosted Sync or WebDAV."],
              ["Offline archive", "Export an encrypted .maam file in 4.3."],
            ],
            steps: [
              ["Open Sync:", "Click the Sync button in the top bar on desktop."],
              ["Choose scope:", "Expand Select Accounts. Keep Include proxy configs OFF when moving between desktop and mobile."],
              ["Show QR:", "Click Start Sharing (expires after 3 minutes or 3 pulls). Off the same Wi-Fi? Enable the Cloudflare encrypted relay toggle first."],
            ],
            images: [
              { src: "./assets/guide/sync-panel-1.png", caption: "1. Open Sync panel" },
              { src: "./assets/guide/sync-select.jpg", caption: "2. Select accounts (leave proxy OFF for mobile)" },
              { src: "./assets/guide/sync-qr.jpg", caption: "3. One-time encrypted QR code" },
            ],
            wideThree: true,
          },
          {
            id: "sync-mobile",
            num: "4.2",
            title: "Receive on iOS / Android",
            subtitle: "Liquid Glass mobile UI with floating capsules and in-app updates",
            when: "Your desktop QR code is ready to scan.",
            steps: [
              ["Scan:", "Open Me → Encrypted Sync → Scan to Sync on your phone."],
              ["Use & update:", "Chat inside isolated sessions and check quotas. Android updates in-app with SHA-256 verification."],
            ],
            images: [
              { src: "./assets/guide/mobile-sync-first.png", caption: "Mobile scan entry" },
              { src: "./assets/guide/android-muse-accounts.png", caption: "Accounts & quotas" },
              { src: "./assets/guide/android-muse-chat.png", caption: "Isolated chat" },
              { src: "./assets/guide/android-update-modal.png", caption: "Verified Android update" },
            ],
          },
          {
            id: "sync-selfhost",
            num: "4.3",
            title: "Automatic Sync & .maam Backups",
            subtitle: "Realtime chat/media sync plus remote Computer Use",
            when: "You want desktop and mobile kept in sync automatically.",
            steps: [
              ["Self-hosted realtime sync (recommended):", "Run the Docker command below, or deploy to Cloudflare Workers with one click from the Download page. Connect in Sync → Cloud Auto-Sync with a ≥ 4-char passphrase."],
              ["WebDAV:", "Connect Jianguoyun, Nextcloud, AList, or a NAS with encrypted periodic sync."],
              ["Pair other devices:", "Generate a maam-cloud-cfg:// QR to bind other devices without typing URLs."],
              [".maam snapshot:", "Export/import an encrypted backup file anytime (optionally includes proxy pools & notebooks)."],
            ],
            code: {
              label: "Self-Hosted Sync Server (Docker)",
              text: DOCKER_SYNC_CMD,
            },
            callout: "Remember your encryption passphrase — servers never store plaintext keys, so lost passphrases cannot be recovered.",
          },
        ],
      },
    },
    {
      id: "brain",
      num: "05",
      zh: {
        shortTitle: "大脑、控电脑与 MCP",
        title: "第五章 · 内置大脑、让 AI 控电脑与 MCP",
        subtitle: "进阶玩法：让 AI 帮你操作鼠标键盘、跑命令，甚至用手机远程指挥电脑",
        overview:
          "这些功能都是可选的——不配置也能正常聊天。只有当你想接 API 大模型、让 AI 操作本机桌面，或连 Claude Code 时才需要看这章。",
        skipNote: "平时只用现成 AI 账号聊天？本章可以先跳过。",
        tags: ["6 大模型预设", "10 项桌面工具", "手机远程控电脑", "一键急停", "双向 MCP"],
        sections: [
          {
            id: "brain-setup",
            num: "5.1",
            title: "配置「内置大脑」（可选）",
            subtitle: "接你自己的 API Key 或本地 Ollama，手机和电脑各自独立",
            when: "想直接接 DeepSeek / OpenAI / Gemini 兼容 / OpenRouter / Ollama 来聊天或干活。",
            steps: [
              ["打开入口：", "电脑端左侧点「内置大脑」（手机端在「我的 → 本机内置大脑」）。"],
              ["选预设填 Key：", "选好预设、填接口地址和 Key，点拉取模型列表；支持看图的模型记得打开「视觉识图」。"],
              ["没配也能控电脑：", "就算你不填 API Key，Muse / Hark / Cue 这些现成账号照样能驱动下面的电脑控制功能。"],
            ],
          },
          {
            id: "brain-computer-use",
            num: "5.2",
            title: "让 AI 帮你操作电脑（本地 + 手机远程）",
            subtitle: "默认有安全护栏：删文件、跑命令先问你，按快捷键立刻急停",
            when: "想让 AI 帮你截图、点鼠标、开软件、读写文件、跑命令，或出门用手机远程指挥电脑。",
            steps: [
              ["开启开关：", "进入「内置大脑 → 电脑控制」，勾选「允许叠号中的 AI 助手控制当前电脑」。Mac 第一次用按提示打开「屏幕录制」和「辅助功能」权限。"],
              ["选安全档位（建议默认）：", "推荐「键鼠自动 · Shell/写文件审批」——平时点鼠标自动做，碰到敲命令和改文件会先弹窗等你点允许；也能设前台黑名单防止乱点银行/聊天窗口。"],
              ["开手机远程控电脑：", "先在桌面端连上「自建实时同步」（4.3），再勾选「允许已同步设备远程控制本机」。之后手机端消息列表就会出现在线的 💻 电脑 Agent，发指令就能远程干活并传回文件。"],
            ],
            callout: "救命键：AI 操作失控时，随时按下 Cmd + Shift + Esc（Windows 为 Ctrl + Shift + Esc）立刻急停！",
          },
          {
            id: "brain-mcp",
            num: "5.3",
            title: "双向 MCP（连 Claude Code / Playwright）",
            subtitle: "两句话分清：对外给别人用，对内给自己装工具",
            when: "你在用 Claude Code / Codex，或者想给内置大脑装上浏览器自动化等插件工具。",
            rows: [
              ["对外（Local MCP Server）", "让 Claude Code / Codex 来调用叠号的桌面控制能力。仅监听本机 127.0.0.1，带密钥鉴权。"],
              ["对内（外部 MCP Client）", "给叠号内置大脑装外部工具（如 Playwright 控浏览器、读写本地文件），支持 Stdio 和 HTTP。"],
            ],
            steps: [
              ["对外开启：", "进「内置大脑 → MCP 工具」，勾「开启本地 HTTP MCP 服务」，点「复制 Claude / Codex 配置」贴到对应工具即可。"],
              ["对内添加：", "在同一页选预设（比如 Playwright），点「测试连接」自动识别出工具就能在对话里用。"],
            ],
            code: {
              label: "MCP 地址与外部预设示例",
              text: MCP_EXAMPLE,
            },
          },
        ],
      },
      en: {
        shortTitle: "Brain, Control & MCP",
        title: "Chapter 5 · Built-in Brain, Computer Use & MCP",
        subtitle: "Optional power tools: desktop automation, remote control from mobile, and MCP",
        overview:
          "All features here are optional. Come back when you want to plug in your own API key, automate desktop tasks, or connect Claude Code.",
        skipNote: "Just chatting with regular AI accounts? Skip this chapter for now.",
        tags: ["6 Presets", "10 Desktop Tools", "Remote Control", "Kill Switch", "MCP Bridge"],
        sections: [
          {
            id: "brain-setup",
            num: "5.1",
            title: "Built-in Brain (Optional)",
            subtitle: "Connect OpenAI, DeepSeek, OpenRouter, Gemini-compat, Magpie, or Ollama",
            when: "Using your own API keys or local models.",
            steps: [
              ["Open:", "Click Built-in Brain on the left rail (Me → Local Built-in Brain on mobile)."],
              ["Configure:", "Pick a preset, enter your key, fetch models, and toggle Vision if supported."],
              ["Not required:", "Muse, Hark, and Cue can drive Computer Use even without a Built-in Brain."],
            ],
          },
          {
            id: "brain-computer-use",
            num: "5.2",
            title: "Local & Remote Computer Control",
            subtitle: "Safe defaults with approval prompts and an instant emergency stop",
            when: "Letting AI click, type, run shell commands, or controlling your PC from your phone.",
            steps: [
              ["Enable:", "Go to Built-in Brain → Computer Control and allow AI desktop control. On macOS, grant Screen Recording & Accessibility permissions."],
              ["Keep safe defaults:", "Use Auto mouse/keyboard · Ask for Shell/writes so risky actions always wait for your approval. Add sensitive apps to the blocklist."],
              ["Remote from phone:", "After enabling Self-Hosted Realtime Sync (4.3), turn on Allow synced devices to control this computer. A 💻 PC Agent will appear on mobile."],
            ],
            callout: "Emergency Stop: press Cmd/Ctrl + Shift + Esc anytime to halt immediately.",
          },
          {
            id: "brain-mcp",
            num: "5.3",
            title: "Bidirectional MCP Bridge",
            subtitle: "Expose desktop tools outward or attach external tools inward",
            when: "Connecting Claude Code / Codex or adding Playwright MCP tools.",
            rows: [
              ["Server (Outbound)", "Let Claude Code / Codex call Diehao desktop tools via loopback 127.0.0.1 with Bearer Token auth."],
              ["Client (Inbound)", "Attach external Stdio or HTTP MCP tools (e.g., Playwright) for the Built-in Brain."],
            ],
            steps: [
              ["Server:", "Enable Local HTTP MCP Server in Built-in Brain → MCP Tools and click Copy Claude/Codex Config."],
              ["Client:", "Pick a preset such as Playwright and click Test Connection to discover tools."],
            ],
            code: {
              label: "MCP Endpoint & Preset Example",
              text: MCP_EXAMPLE,
            },
          },
        ],
      },
    },
    {
      id: "ecosystem",
      num: "06",
      zh: {
        shortTitle: "浏览器扩展·通道·笔记",
        title: "第六章 · 扩展、微信/QQ 远程聊与笔记本",
        subtitle: "把叠号接到你平时最常用的浏览器和聊天软件里",
        overview:
          "装好浏览器伴侣扩展后不用切回叠号；连上微信或 QQ 出门也能随时指挥 AI；全局笔记本让不同平台共享同一份长期记忆。",
        tags: ["Chrome / Edge 扩展", "微信 iLink", "QQ 机器人", "Markdown 笔记本"],
        sections: [
          {
            id: "eco-extension",
            num: "6.1",
            title: "Chrome / Edge 侧边栏伴侣扩展",
            subtitle: "看网页时直接拉出侧栏问叠号，也能自动帮你点网页",
            when: "不想来回在浏览器和叠号窗口之间切来切去。",
            steps: [
              ["打开桥接：", "桌面端进「设置 → 扩展与通道」，点「应用并启用」，记住页面显示的本地端口和配对密钥。"],
              ["定位扩展文件夹：", "点「一键准备扩展目录」（也可以从 Release 下 account-manager-browser-extension.zip 解压）。"],
              ["拖进浏览器：", "点「复制 chrome://extensions」打开扩展页 → 开右上角「开发者模式」→ 把扩展文件夹直接拖进去。"],
              ["配对开用：", "点扩展图标填好端口和密钥连接；提问时能附带当前网页/截图，输入任务目标还能让 AI 分步自动操作网页（密码、付款、删除会先让你确认）。"],
            ],
            callout: "提示：叠号升级后，扩展会在空闲时自动热更新，不用每次重新拖。",
          },
          {
            id: "eco-channels",
            num: "6.2",
            title: "微信 / QQ 远程发消息给叠号",
            subtitle: "出门在外不方便开电脑，发条微信/QQ 就能让 AI 干活",
            when: "电脑在家开着叠号，你想用手机微信或 QQ 远程调用里面的号和群。",
            steps: [
              ["微信 iLink：", "进桌面端「设置 → 扩展与通道 → + 添加微信 iLink」，选好要绑定的单号或群聊，微信扫码就通了。"],
              ["QQ 机器人：", "点「+ 添加 QQ 机器人」，填 QQ 开放平台的 AppID 和 AppSecret，设好允许发消息的发送者白名单后保存启用。"],
            ],
          },
          {
            id: "eco-notebook",
            num: "6.3",
            title: "AI 全局笔记本（跨平台记事）",
            subtitle: "让 Muse、Cue、Dot、内置大脑共享同一份资料和偏好",
            when: "有一段常用提示词、背景资料或好回答，想存下来下次给别的 AI 直接看。",
            steps: [
              ["收藏好回答：", "聊天里看到满意的回复，点一下「存到笔记本」。"],
              ["发消息时引用：", "点顶部/左侧「笔记本」管理笔记（支持 Markdown 预览和导出 .md）；输入框可以直接引用笔记给单聊或塞进群聊共享上下文。"],
              ["AI 读写护栏：", "默认允许 AI 自己读、新建或追加笔记；整篇改写或删除前一定会弹窗问你，改完还能一键撤销。"],
            ],
          },
        ],
      },
      en: {
        shortTitle: "Extension, IM & Notes",
        title: "Chapter 6 · Browser Companion, IM & Notebook",
        subtitle: "Bring Diehao into your browser sidebar, WeChat/QQ, and shared Markdown memory",
        overview:
          "Use accounts from any webpage, message them remotely through WeChat or QQ, and share persistent notes across every AI provider.",
        tags: ["Chrome / Edge", "WeChat iLink", "QQ Bot", "Markdown Notebook"],
        sections: [
          {
            id: "eco-extension",
            num: "6.1",
            title: "Chrome / Edge Sidebar Companion",
            subtitle: "Ask Diehao from any webpage or run step-by-step page automation",
            when: "You want AI right next to your browser tab without switching apps.",
            steps: [
              ["Start bridge:", "Open Settings → Extensions & Channels → Apply & Enable. Note the local port and pairing key."],
              ["Prepare folder:", "Click Prepare Extension Folder (or unzip account-manager-browser-extension.zip from Releases)."],
              ["Load in browser:", "Open chrome://extensions, turn on Developer Mode, and drag the folder in."],
              ["Connect:", "Click the extension icon, enter port + key, and start asking with page context/screenshots or automating tabs."],
            ],
            callout: "The extension hot-updates automatically when idle after Diehao upgrades.",
          },
          {
            id: "eco-channels",
            num: "6.2",
            title: "Remote Chat via WeChat iLink & QQ Bot",
            subtitle: "Trigger accounts or group chats while away from your desk",
            when: "Your desktop stays on and you want to chat through WeChat or QQ.",
            steps: [
              ["WeChat iLink:", "Settings → Extensions & Channels → + Add WeChat iLink, pick a target account/group, and scan the QR code."],
              ["QQ Bot:", "Enter your QQ Open Platform AppID & AppSecret, configure the sender allowlist, and enable."],
            ],
          },
          {
            id: "eco-notebook",
            num: "6.3",
            title: "AI Global Markdown Notebook",
            subtitle: "Shared long-term memory across every provider",
            when: "Saving reusable prompts, facts, or good replies across different AIs.",
            steps: [
              ["Save replies:", "Click Save to Notebook on any chat message."],
              ["Reuse anywhere:", "Manage Markdown notes in Notebook and reference them in any chat or group shared context."],
              ["Safe edits:", "AI can read, create, and append automatically; full rewrites and deletes require confirmation and support Undo."],
            ],
          },
        ],
      },
    },
  ];

  const QUICK_FAQ = {
    zh: {
      title: "常见卡点速查",
      subtitle: "进群问之前先看一眼，基本 10 秒能解决",
      items: [
        ["macOS 提示“已损坏，无法打开”怎么办？", "因为没花钱买苹果开发者公证。先拖进「应用程序」，再在终端运行：xattr -rd com.apple.quarantine /Applications/叠号.app 即可。"],
        ["点 Google 登录一直转圈或被拦截？", "内嵌浏览器对 Google 登录有限制。直接在平时 Chrome 登录好，用插件导出 Cookie 粘进叠号（详见 1.3）。"],
        ["手机扫电脑二维码一直连不上？", "先确认连的是同一个 Wi-Fi，且电脑防火墙没拦；还是不行，就在电脑同步面板勾上「启用官网 / Cloudflare 加密中转通道」重新生成二维码。"],
        ["开了代理池后网页打不开 / 无限转圈？", "多半是电脑本身开着 Clash / 小火箭的 TUN 模式撞车了。去代理池勾上「绕过系统 TUN 直连节点」，再点测速看是不是节点本身失效了。"],
        ["覆盖安装或应用内更新会丢号吗？", "不会。账号配置和登录态都在系统本地目录（v0.8+ 为 SQLite），覆盖升级完整保留。"],
      ],
    },
    en: {
      title: "Quick Troubleshooting",
      subtitle: "Fast answers to the most common snags",
      items: [
        ["macOS says the app is damaged?", "Move it to Applications first, then run xattr -rd com.apple.quarantine /Applications/叠号.app in Terminal."],
        ["Google sign-in is blocked or spinning?", "Sign in on Chrome, export cookies with Get cookies.txt LOCALLY, and paste them into Diehao (see 1.3)."],
        ["Phone cannot connect after scanning desktop QR?", "Make sure both are on the same Wi-Fi, or toggle on the Cloudflare encrypted relay option in the desktop Sync panel."],
        ["Webpages fail to load after enabling Proxy Pool?", "If a system TUN VPN is active, enable Bypass System TUN in the pool and re-run Speed Test."],
        ["Will updating erase my accounts?", "No. In-place updates preserve all local configs, SQLite data, and isolated login sessions."],
      ],
    },
  };

  const I18N = {
    zh: {
      skip: "跳到主要内容",
      brand: "叠号",
      guide_badge: "图文教程",
      nav_home: "首页",
      nav_c1: "登录",
      nav_c2: "群聊",
      nav_c3: "代理",
      nav_c4: "同步",
      nav_c5: "大脑",
      nav_c6: "扩展",
      nav_faq: "问答",
      nav_download_btn: "下载安装包",
      doc_kicker: "叠号 v0.9.7 使用手册 · 大白话分步指引",
      back_home: "← 返回官网首页",
      doc_title: "叠号怎么用？看这一页就够了",
      doc_desc:
        "先看下面「3 分钟快速开始」把第一个号跑起来，其他功能用到再翻。每小节都按「什么时候用 → 照着 1/2/3 步做」写清楚，点击任意截图可放大。",
      toc_title: "目录导航",
      toc_meta: "6 章 + 速查",
      when_label: "什么时候用",
      zoom_hint: "点击放大",
      copy: "复制",
      copied: "已复制",
      footer_sub: "Multi-Agent Account Manager",
      footer_community: "交流群",
    },
    en: {
      skip: "Skip to content",
      brand: "Diehao",
      guide_badge: "Visual Guide",
      nav_home: "Home",
      nav_c1: "Login",
      nav_c2: "Groups",
      nav_c3: "Proxy",
      nav_c4: "Sync",
      nav_c5: "Brain",
      nav_c6: "Extras",
      nav_faq: "FAQ",
      nav_download_btn: "Download",
      doc_kicker: "Diehao v0.9.7 Handbook · Plain-Language Guide",
      back_home: "← Back to Home",
      doc_title: "How to Use Diehao — One Simple Page",
      doc_desc:
        "Start with the 3-Minute Quick Start below to get your first account running. Everything else is organized by When to use → Step 1/2/3. Click any screenshot to zoom.",
      toc_title: "Contents",
      toc_meta: "6 Ch + FAQ",
      when_label: "When to use",
      zoom_hint: "Click to zoom",
      copy: "Copy",
      copied: "Copied",
      footer_sub: "Multi-Agent Account Manager",
      footer_community: "Community",
    },
  };

  let currentLang = "zh";
  let tocObserver = null;

  function safeStorageGet(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function safeStorageSet(key, val) {
    try {
      localStorage.setItem(key, val);
    } catch {
      // ignore
    }
  }

  function applyTheme(theme) {
    if (theme === "dark" || theme === "light") {
      document.documentElement.setAttribute("data-theme", theme);
      safeStorageSet("diehao-theme", theme);
    }
  }

  function getResolvedTheme() {
    const explicit = document.documentElement.getAttribute("data-theme");
    if (explicit === "dark" || explicit === "light") return explicit;
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  function openLightbox(src, caption) {
    const box = document.getElementById("lightbox");
    const img = document.getElementById("lightbox-img");
    const cap = document.getElementById("lightbox-caption");
    if (!box || !img || !cap) return;
    img.src = src;
    img.alt = caption || "";
    cap.textContent = caption || "";
    box.hidden = false;
  }

  function closeLightbox() {
    const box = document.getElementById("lightbox");
    if (box) box.hidden = true;
  }

  async function copyToClipboard(text, btn) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      const original = btn.textContent;
      btn.textContent = I18N[currentLang].copied;
      window.setTimeout(() => {
        btn.textContent = original;
      }, 1500);
    } catch {
      // ignore
    }
  }

  function buildGallery(images, wideThree) {
    const cols = Math.min(images.length, 4);
    const gallery = document.createElement("div");
    gallery.className = `guide-gallery cols-${cols}${wideThree ? " is-wide-thumbs" : ""}`;

    images.forEach((item) => {
      const fig = document.createElement("figure");
      fig.className = "guide-figure";
      fig.tabIndex = 0;
      fig.setAttribute("role", "button");
      fig.setAttribute("aria-label", `${item.caption} (${I18N[currentLang].zoom_hint})`);

      const img = document.createElement("img");
      img.src = item.src;
      img.alt = item.caption;
      img.loading = "lazy";

      const cap = document.createElement("figcaption");
      const capText = document.createElement("span");
      capText.textContent = item.caption;
      const hint = document.createElement("span");
      hint.className = "zoom-hint";
      hint.textContent = I18N[currentLang].zoom_hint;
      cap.append(capText, hint);

      fig.append(img, cap);
      const trigger = () => openLightbox(item.src, item.caption);
      fig.addEventListener("click", trigger);
      fig.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          trigger();
        }
      });

      gallery.appendChild(fig);
    });

    return gallery;
  }

  function renderQuickStart() {
    const el = document.getElementById("doc-quickstart");
    if (!el) return;
    const qs = QUICKSTART[currentLang];
    el.innerHTML = "";

    const head = document.createElement("div");
    head.className = "doc-quickstart-head";
    const h2 = document.createElement("h2");
    h2.textContent = qs.title;
    const desc = document.createElement("p");
    desc.textContent = qs.desc;
    head.append(h2, desc);

    const grid = document.createElement("div");
    grid.className = "doc-qs-grid";
    qs.steps.forEach((st) => {
      const card = document.createElement("div");
      card.className = "doc-qs-step";
      const badge = document.createElement("span");
      badge.className = "doc-qs-badge mono";
      badge.textContent = st.badge;
      const h3 = document.createElement("h3");
      h3.textContent = st.title;
      const p = document.createElement("p");
      p.textContent = st.body;
      card.append(badge, h3, p);
      grid.appendChild(card);
    });

    const routeBar = document.createElement("div");
    routeBar.className = "doc-route-bar";
    const rLabel = document.createElement("div");
    rLabel.className = "doc-route-label";
    rLabel.textContent = qs.routeLabel;
    const rGrid = document.createElement("div");
    rGrid.className = "doc-route-grid";
    qs.routes.forEach((rt) => {
      const a = document.createElement("a");
      a.className = "doc-route-link";
      a.href = rt.href;
      const t = document.createElement("span");
      t.textContent = rt.label;
      const j = document.createElement("span");
      j.className = "mono";
      j.textContent = rt.jump;
      a.append(t, j);
      rGrid.appendChild(a);
    });
    routeBar.append(rLabel, rGrid);

    el.append(head, grid, routeBar);
  }

  function setupTocTracking() {
    if (tocObserver) tocObserver.disconnect();
    if (!("IntersectionObserver" in window)) return;

    const links = new Map();
    document.querySelectorAll(".doc-toc-sublink").forEach((a) => {
      const id = a.getAttribute("href")?.slice(1);
      if (id) links.set(id, a);
    });

    tocObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            links.forEach((el) => el.classList.remove("is-active"));
            const active = links.get(entry.target.id);
            if (active) active.classList.add("is-active");
          }
        });
      },
      { rootMargin: "-15% 0px -70% 0px", threshold: 0 }
    );

    document.querySelectorAll(".doc-sub-card[id]").forEach((sec) => tocObserver.observe(sec));
  }

  function renderPage() {
    renderQuickStart();

    const quickEl = document.getElementById("doc-quick-links");
    const tocEl = document.getElementById("doc-toc-nav");
    const articleEl = document.getElementById("doc-article");
    if (!quickEl || !tocEl || !articleEl) return;

    quickEl.innerHTML = "";
    tocEl.innerHTML = "";
    articleEl.innerHTML = "";

    CHAPTERS.forEach((chapter) => {
      const ch = chapter[currentLang];

      const pill = document.createElement("a");
      pill.className = "doc-quick-pill glass-chip";
      pill.href = `#${chapter.id}`;
      const pillNum = document.createElement("span");
      pillNum.className = "mono";
      pillNum.textContent = chapter.num;
      const pillTxt = document.createElement("span");
      pillTxt.textContent = ch.shortTitle;
      pill.append(pillNum, pillTxt);
      quickEl.appendChild(pill);

      const tocGroup = document.createElement("div");
      tocGroup.className = "doc-toc-group";

      const tocChLink = document.createElement("a");
      tocChLink.className = "doc-toc-chlink";
      tocChLink.href = `#${chapter.id}`;
      const chNum = document.createElement("span");
      chNum.className = "doc-toc-num mono";
      chNum.textContent = chapter.num;
      const chTxt = document.createElement("span");
      chTxt.textContent = ch.shortTitle;
      tocChLink.append(chNum, chTxt);
      tocGroup.appendChild(tocChLink);

      const tocSubList = document.createElement("div");
      tocSubList.className = "doc-toc-sublist";
      ch.sections.forEach((sec) => {
        const subLink = document.createElement("a");
        subLink.className = "doc-toc-sublink";
        subLink.href = `#${sec.id}`;
        const sNum = document.createElement("span");
        sNum.className = "mono";
        sNum.textContent = sec.num;
        const sTxt = document.createElement("span");
        sTxt.textContent = sec.title;
        subLink.append(sNum, sTxt);
        tocSubList.appendChild(subLink);
      });
      tocGroup.appendChild(tocSubList);
      tocEl.appendChild(tocGroup);

      const chBlock = document.createElement("section");
      chBlock.className = "doc-chapter glass-panel";
      chBlock.id = chapter.id;

      const chHeader = document.createElement("header");
      chHeader.className = "doc-chapter-head";

      const chBadge = document.createElement("span");
      chBadge.className = "showcase-tag mono";
      chBadge.textContent = `CHAPTER ${chapter.num}`;

      const chH2 = document.createElement("h2");
      chH2.textContent = ch.title;

      const chSub = document.createElement("p");
      chSub.className = "doc-chapter-sub";
      chSub.textContent = ch.subtitle;

      const chOverview = document.createElement("p");
      chOverview.className = "doc-chapter-overview";
      chOverview.textContent = ch.overview;

      chHeader.append(chBadge, chH2, chSub, chOverview);

      if (ch.skipNote) {
        const skip = document.createElement("div");
        skip.className = "doc-skip-note";
        skip.textContent = ch.skipNote;
        chHeader.appendChild(skip);
      }

      const chTags = document.createElement("div");
      chTags.className = "guide-tags";
      ch.tags.forEach((t) => {
        const chip = document.createElement("span");
        chip.className = "mini-glass";
        chip.textContent = t;
        chTags.appendChild(chip);
      });
      chHeader.appendChild(chTags);
      chBlock.appendChild(chHeader);

      const secList = document.createElement("div");
      secList.className = "doc-sub-list";

      ch.sections.forEach((sec) => {
        const card = document.createElement("article");
        card.className = "doc-sub-card glass-subcard";
        card.id = sec.id;

        const head = document.createElement("div");
        head.className = "doc-sub-head";

        const num = document.createElement("span");
        num.className = "step-num mono";
        num.textContent = sec.num;

        const titles = document.createElement("div");
        titles.className = "doc-sub-titles";

        const h3 = document.createElement("h3");
        h3.textContent = sec.title;

        const sub = document.createElement("p");
        sub.className = "doc-sub-subtitle";
        sub.textContent = sec.subtitle;

        titles.append(h3, sub);
        head.append(num, titles);
        card.appendChild(head);

        if (sec.when) {
          const whenEl = document.createElement("div");
          whenEl.className = "doc-when-pill";
          const whenTag = document.createElement("span");
          whenTag.className = "doc-when-tag";
          whenTag.textContent = I18N[currentLang].when_label;
          const whenText = document.createElement("span");
          whenText.textContent = sec.when;
          whenEl.append(whenTag, whenText);
          card.appendChild(whenEl);
        }

        if (sec.rows && sec.rows.length) {
          const table = document.createElement("div");
          table.className = "doc-mini-table";
          sec.rows.forEach(([k, v]) => {
            const row = document.createElement("div");
            row.className = "doc-mini-row";
            const strong = document.createElement("strong");
            strong.textContent = k;
            const span = document.createElement("span");
            span.textContent = v;
            row.append(strong, span);
            table.appendChild(row);
          });
          card.appendChild(table);
        }

        if (sec.steps && sec.steps.length) {
          const ol = document.createElement("ol");
          ol.className = "doc-step-list";
          sec.steps.forEach(([lead, body]) => {
            const li = document.createElement("li");
            const wrap = document.createElement("div");
            const strong = document.createElement("strong");
            strong.textContent = lead;
            wrap.append(strong, document.createTextNode(body));
            li.appendChild(wrap);
            ol.appendChild(li);
          });
          card.appendChild(ol);
        }

        if (sec.code) {
          const codeBox = document.createElement("div");
          codeBox.className = "guide-code-block";

          const codeHead = document.createElement("div");
          codeHead.className = "guide-code-head";

          const label = document.createElement("span");
          label.textContent = sec.code.label;

          const copyBtn = document.createElement("button");
          copyBtn.className = "copy-btn";
          copyBtn.type = "button";
          copyBtn.textContent = I18N[currentLang].copy;
          copyBtn.addEventListener("click", () => copyToClipboard(sec.code.text, copyBtn));

          codeHead.append(label, copyBtn);

          const pre = document.createElement("pre");
          const code = document.createElement("code");
          code.className = "mono";
          code.textContent = sec.code.text;
          pre.appendChild(code);

          codeBox.append(codeHead, pre);
          card.appendChild(codeBox);
        }

        if (sec.images && sec.images.length) {
          card.appendChild(buildGallery(sec.images, Boolean(sec.wideThree)));
        }

        if (sec.extraImages && sec.extraImages.length) {
          card.appendChild(buildGallery(sec.extraImages, true));
        }

        if (sec.callout) {
          const callout = document.createElement("div");
          callout.className = "guide-callout";
          callout.textContent = sec.callout;
          card.appendChild(callout);
        }

        secList.appendChild(card);
      });

      chBlock.appendChild(secList);
      articleEl.appendChild(chBlock);
    });

    const faq = QUICK_FAQ[currentLang];
    const faqBlock = document.createElement("section");
    faqBlock.className = "doc-chapter glass-panel";
    faqBlock.id = "faq-quick";

    const faqHead = document.createElement("header");
    faqHead.className = "doc-chapter-head";
    const faqBadge = document.createElement("span");
    faqBadge.className = "showcase-tag mono";
    faqBadge.textContent = "FAQ";
    const faqH2 = document.createElement("h2");
    faqH2.textContent = faq.title;
    const faqSub = document.createElement("p");
    faqSub.className = "doc-chapter-sub";
    faqSub.textContent = faq.subtitle;
    faqHead.append(faqBadge, faqH2, faqSub);

    const faqList = document.createElement("div");
    faqList.className = "doc-faq-list";
    faq.items.forEach(([q, a], idx) => {
      const d = document.createElement("details");
      d.className = "doc-faq-item";
      if (idx === 0) d.open = true;
      const sum = document.createElement("summary");
      sum.textContent = q;
      const p = document.createElement("p");
      p.textContent = a;
      d.append(sum, p);
      faqList.appendChild(d);
    });

    faqBlock.append(faqHead, faqList);
    articleEl.appendChild(faqBlock);

    const faqTocGroup = document.createElement("div");
    faqTocGroup.className = "doc-toc-group";
    const faqTocLink = document.createElement("a");
    faqTocLink.className = "doc-toc-chlink";
    faqTocLink.href = "#faq-quick";
    const fNum = document.createElement("span");
    fNum.className = "doc-toc-num mono";
    fNum.textContent = "?";
    const fTxt = document.createElement("span");
    fTxt.textContent = faq.title;
    faqTocLink.append(fNum, fTxt);
    faqTocGroup.appendChild(faqTocLink);
    tocEl.appendChild(faqTocGroup);

    setupTocTracking();
  }

  function applyLanguage(lang) {
    currentLang = lang === "en" ? "en" : "zh";
    safeStorageSet("diehao-lang", currentLang);
    document.documentElement.lang = currentLang === "en" ? "en" : "zh-CN";
    document.title =
      currentLang === "en"
        ? "How to Use Diehao · Visual Guide"
        : "叠号怎么用 · 图文使用教程";

    const dict = I18N[currentLang];
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const key = el.getAttribute("data-i18n");
      if (key && dict[key]) el.textContent = dict[key];
    });

    const langBtn = document.getElementById("lang-toggle");
    if (langBtn) langBtn.textContent = currentLang === "en" ? "中文" : "EN";

    renderPage();
  }

  function init() {
    const savedTheme = safeStorageGet("diehao-theme");
    if (savedTheme) applyTheme(savedTheme);

    const savedLang = safeStorageGet("diehao-lang");
    if (savedLang) {
      currentLang = savedLang === "en" ? "en" : "zh";
    } else if (navigator.language && !navigator.language.toLowerCase().startsWith("zh")) {
      currentLang = "en";
    }

    document.getElementById("theme-toggle")?.addEventListener("click", () => {
      applyTheme(getResolvedTheme() === "dark" ? "light" : "dark");
    });

    document.getElementById("lang-toggle")?.addEventListener("click", () => {
      applyLanguage(currentLang === "zh" ? "en" : "zh");
    });

    document.getElementById("lightbox-backdrop")?.addEventListener("click", closeLightbox);
    document.getElementById("lightbox-close")?.addEventListener("click", closeLightbox);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeLightbox();
    });

    applyLanguage(currentLang);

    if (window.location.hash) {
      const target = document.getElementById(window.location.hash.slice(1));
      if (target) {
        requestAnimationFrame(() => target.scrollIntoView());
      }
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
