(() => {
  "use strict";

  const STORAGE_LANG = "mote.ui.lang";
  const STORAGE_THEME = "mote.ui.theme";

  const I18N = {
    zh: {
      "nav.showcase": "导览",
      "nav.console": "控制台",
      "status.connecting": "…",
      "status.ready": "LIVE",
      "status.offline": "DEMO",
      "status.demoMode": "DEMO",
      "theme.toDark": "切换暗色",
      "theme.toLight": "切换浅色",
      "hero.h1": "所有 AI，都是我的 AI。",
      "hero.ctaRelay": "体验",
      "hero.ctaConsole": "打开控制台 ↗",
      "relay.title": "AI 提议，你盖章。",
      "relay.s0": "0 初始",
      "relay.s1": "1 提议",
      "relay.s2": "2 盖章",
      "relay.s3": "3 撤回",
      "relay.autoplay": "▶ 演示",
      "relay.autoplayStop": "⏸ 暂停",
      "relay.userInputRole": "小U → 小A",
      "relay.caName": "小A",
      "relay.cbName": "小B",
      "relay.btnPropose": "① 发起提议",
      "relay.gateIdleTitle": "Mote 守门中",
      "relay.gateIdleSub": "待命：无授权不写入。",
      "relay.gatePendingTitle": "待你盖章",
      "relay.gatePendingSub": "未确认前，小B 看不见。",
      "relay.gateVerifiedTitle": "已盖章 · 渡给小B",
      "relay.gateVerifiedSub": "回纹桥点亮，即时召回。",
      "relay.gateRevokedTitle": "已撤回 · 立刻失忆",
      "relay.gateRevokedSub": "全端召回列表已清空。",
      "relay.btnStamp": "盖章",
      "relay.btnRevoke": "撤回",
      "relay.writeReal": "写入本地 Vault →",
      "relay.cbIdle": "未盖章前绝不召回——小B 保持 0 命中。",
      "relay.cbPending": "∅ 0 命中：仍属待审，绝不泄露给小B。",
      "relay.cbRecalled": "✓ 已即时召回：",
      "relay.cbRevoked": "已撤回：全端召回列表已清空（0 残留）。",
      "bound.title": "四层边界，绝不混杂。",
      "bound.m1Title": "只有你盖章的，才算长期记忆",
      "bound.m1Desc": "memory.sqlite · AI 只能提议，修订与撤回全程留痕",
      "bound.m2Title": "临时冲刺状态，到期自动退场",
      "bound.m2Desc": "current.sqlite · validUntil 时间窗，绝不污染长期事实",
      "bound.m3Title": "多项目严隔离，探索必带证据",
      "bound.m3Desc": "projects & interests.sqlite · 课设、饮食与兴趣互不串台",
      "bound.m4Title": "每晚自动写日记，整库校验备份",
      "bound.m4Desc": "episodes & continuity.sqlite · 五通道实盘 · SHA-256",
      "day.title": "小U 的一天",
      "day.t0": "22:00 导入",
      "day.t1": "08:30 自唤醒",
      "day.t2": "10:00 课设隔离",
      "day.t3": "12:15 饮食提醒",
      "day.t4": "15:30 黑客松",
      "day.t5": "20:30 新闻×召回",
      "day.t6": "23:30 写日记",
      "day.autoplay": "▶ 演播",
      "day.autoplayStop": "⏸ 暂停",
      "day.cta": "去控制台试 →",
      "close.title": "一行命令，或者直接用。",
      "close.launchBtn": "打开控制台 ↗",
      "nav.overview": "总览",
      "nav.memory": "长期记忆",
      "nav.current": "当前状态",
      "nav.projects": "项目",
      "nav.interests": "兴趣与阅读",
      "nav.timeline": "时间线",
      "nav.continuity": "连续性与日记",
      "nav.backup": "整库备份",
      "console.keeperIdle": "本地 Vault 已就绪",
      "console.importBtn": "导入 JSON",
      "console.backShowcase": "← 返回导览",
      "console.refresh": "刷新",
      "console.footer": "所有数据均保存在本机 Vault。",
      "modal.cancel": "取消",
      "modal.save": "确认写入",
      "import.title": "导入旧 AI 导出 JSON",
      "import.desc": "已确认偏好写入本机 SQLite；旧 AI 猜想留在 Memory 待审队列。",
      "import.loadSample": "填入小U 示例 JSON",
      "import.uploadFile": "选择 .json",
      "import.placeholder": "粘贴导出的 JSON，或点击上方填入示例…",
      "import.confirm": "盖章写入 Vault",
      "quick.coffee": "☕ 咖啡",
      "quick.os": "💻 操作系统",
      "quick.diet": "🥗 午饭",
      "overview.ctxTitle": "测试召回",
      "overview.ctxLabel": "问题",
      "overview.ctxPlaceholder": "输入问题…",
      "overview.projectScope": "Project",
      "overview.domainScope": "Domain",
      "overview.ctxBtn": "运行",
      "ctx.cardView": "视图",
      "ctx.jsonView": "JSON",
      "overview.boundaryTitle": "四条底线",
      "overview.b1": "AI 提议绝不自动等于你的记忆。",
      "overview.b2": "限时状态到期退场，绝不污染长期事实。",
      "overview.b3": "经历与阅读绝不静默晋升为永久记忆。",
      "overview.b4": "备份回执只校验真实本机恢复点。",
      "memory.addTitle": "写入记忆",
      "memory.textLabel": "内容",
      "memory.textPlaceholder": "偏好、决定或规则…",
      "memory.scopeLabel": "作用域",
      "memory.scopeGlobal": "Global",
      "memory.scopeProject": "Project",
      "memory.scopeDomain": "Domain",
      "memory.scopeIdLabel": "ID",
      "memory.saveBtn": "盖章保存",
      "memory.lifeTitle": "生命周期",
      "memory.lifeDesc": "未盖章建议留在待审；已盖章记忆支持修订、封存或撤回。",
      "current.addTitle": "新增一条近期状态",
      "current.valLabel": "状态内容",
      "current.valPlaceholder": "正在准备周末黑客松路演",
      "current.untilLabel": "有效期至（可选）",
      "current.addBtn": "添加状态",
      "projects.addTitle": "创建项目",
      "projects.nameLabel": "项目名称",
      "projects.addBtn": "创建项目",
      "interests.addTitle": "关注一个新主题",
      "interests.topicLabel": "探索主题",
      "interests.qLabel": "下一个问题（可选）",
      "interests.addBtn": "开始关注",
      "timeline.addTitle": "记录一段经历",
      "timeline.epTitle": "标题",
      "timeline.epTitlePh": "首次完成跨端 MCP 接力演示",
      "timeline.epSum": "摘要",
      "timeline.epSumPh": "用你自己的话记录发生了什么…",
      "timeline.addBtn": "写入时间线",
      "backup.cardTitle": "生成一次整库校验备份",
      "backup.cardDesc": "备份目录会生成在 Vault 同级旁路目录中，绝不污染原库。",
      "backup.btn": "立即创建并校验",
    },
    en: {
      "nav.showcase": "Showcase",
      "nav.console": "Console",
      "status.connecting": "…",
      "status.ready": "LIVE",
      "status.offline": "DEMO",
      "status.demoMode": "DEMO",
      "theme.toDark": "Dark mode",
      "theme.toLight": "Light mode",
      "hero.h1": "All AIs are my AIs.",
      "hero.ctaRelay": "TRY IT",
      "hero.ctaConsole": "CONSOLE ↗",
      "relay.title": "AI proposes. You sign.",
      "relay.s0": "0 Idle",
      "relay.s1": "1 Propose",
      "relay.s2": "2 Stamp",
      "relay.s3": "3 Retire",
      "relay.autoplay": "▶ Play",
      "relay.autoplayStop": "⏸ Pause",
      "relay.userInputRole": "U → Client A",
      "relay.caName": "Client A",
      "relay.cbName": "Client B",
      "relay.btnPropose": "① Propose",
      "relay.gateIdleTitle": "Mote Gatekeeper",
      "relay.gateIdleSub": "Standby: nothing writes without you.",
      "relay.gatePendingTitle": "Needs Your Stamp",
      "relay.gatePendingSub": "Blocked from Client B until approved.",
      "relay.gateVerifiedTitle": "Stamped · Sent to B",
      "relay.gateVerifiedSub": "Meander lit — Client B recalls it now.",
      "relay.gateRevokedTitle": "Retired · Cleared",
      "relay.gateRevokedSub": "Excluded from all client recall.",
      "relay.btnStamp": "Stamp",
      "relay.btnRevoke": "Retire",
      "relay.writeReal": "Save to Vault →",
      "relay.cbIdle": "0 hits — unapproved notes stay invisible to Client B.",
      "relay.cbPending": "∅ 0 hits: candidate only. Blocked from Client B.",
      "relay.cbRecalled": "✓ Recalled now:",
      "relay.cbRevoked": "0 hits: retired by Owner across all clients.",
      "bound.title": "Four boundaries. Zero blur.",
      "bound.m1Title": "Only what you sign enters durable memory",
      "bound.m1Desc": "memory.sqlite · AI proposes, you stamp; revisions & retirements stay auditable",
      "bound.m2Title": "Bounded sprints exit automatically on expiry",
      "bound.m2Desc": "current.sqlite · validUntil windows never pollute permanent truth",
      "bound.m3Title": "Strict project isolation & evidence-bound discovery",
      "bound.m3Desc": "projects & interests.sqlite · coursework, diet & news never bleed",
      "bound.m4Title": "Nightly five-lane journal & verified vault backup",
      "bound.m4Desc": "episodes & continuity.sqlite · 5-lane census · SHA-256",
      "day.title": "A Day with Mote",
      "day.t0": "22:00 Import",
      "day.t1": "08:30 Wake",
      "day.t2": "10:00 Course",
      "day.t3": "12:15 Diet",
      "day.t4": "15:30 Agora",
      "day.t5": "20:30 Recall",
      "day.t6": "23:30 Journal",
      "day.autoplay": "▶ Play",
      "day.autoplayStop": "⏸ Pause",
      "day.cta": "Try in Console →",
      "close.title": "One command, or dive in.",
      "close.launchBtn": "CONSOLE ↗",
      "nav.overview": "Overview",
      "nav.memory": "Memory",
      "nav.current": "Current",
      "nav.projects": "Projects",
      "nav.interests": "Interests",
      "nav.timeline": "Timeline",
      "nav.continuity": "Continuity",
      "nav.backup": "Backup",
      "console.keeperIdle": "Local Vault ready",
      "console.importBtn": "Import JSON",
      "console.backShowcase": "← Showcase",
      "console.refresh": "Refresh",
      "console.footer": "All data stays local in this vault.",
      "modal.cancel": "Cancel",
      "modal.save": "Save",
      "import.title": "Import Exported AI JSON",
      "import.desc": "Confirmed facts write to local SQLite; AI guesses wait in Memory for approval.",
      "import.loadSample": "Load Sample JSON",
      "import.uploadFile": "Choose .json",
      "import.placeholder": "Paste exported AI JSON, or load sample above…",
      "import.confirm": "Stamp & Import",
      "quick.coffee": "☕ Coffee",
      "quick.os": "💻 OS Lab",
      "quick.diet": "🥗 Lunch",
      "overview.ctxTitle": "Test Recall",
      "overview.ctxLabel": "Question",
      "overview.ctxPlaceholder": "Ask something…",
      "overview.projectScope": "Project",
      "overview.domainScope": "Domain",
      "overview.ctxBtn": "Run",
      "ctx.cardView": "Card",
      "ctx.jsonView": "JSON",
      "overview.boundaryTitle": "Guardrails",
      "overview.b1": "Client suggestions never auto-promote into memory.",
      "overview.b2": "Current sprints exit at expiry instead of polluting facts.",
      "overview.b3": "Episodes and reading never silently overwrite truth.",
      "overview.b4": "Backup receipts verify local snapshots only.",
      "memory.addTitle": "Add Memory",
      "memory.textLabel": "Content",
      "memory.textPlaceholder": "Preference, rule, or decision…",
      "memory.scopeLabel": "Scope",
      "memory.scopeGlobal": "Global",
      "memory.scopeProject": "Project",
      "memory.scopeDomain": "Domain",
      "memory.scopeIdLabel": "ID",
      "memory.saveBtn": "Stamp & Save",
      "memory.lifeTitle": "Lifecycle",
      "memory.lifeDesc": "Pending guesses wait here; approved facts support revise, seal, or retire.",
      "current.addTitle": "Add a current fact",
      "current.valLabel": "Value",
      "current.valPlaceholder": "Preparing the weekend hackathon demo",
      "current.untilLabel": "Valid until (optional)",
      "current.addBtn": "Add current state",
      "projects.addTitle": "Create a project",
      "projects.nameLabel": "Project name",
      "projects.addBtn": "Create project",
      "interests.addTitle": "Follow a topic",
      "interests.topicLabel": "Topic",
      "interests.qLabel": "Next question (optional)",
      "interests.addBtn": "Follow",
      "timeline.addTitle": "Record an episode",
      "timeline.epTitle": "Title",
      "timeline.epTitlePh": "First cross-client MCP handoff check",
      "timeline.epSum": "Summary",
      "timeline.epSumPh": "What happened, in your own words…",
      "timeline.addBtn": "Add episode",
      "backup.cardTitle": "Make a new vault backup",
      "backup.cardDesc": "Written beside the vault, never inside it.",
      "backup.btn": "Create verified backup",
    },
  };

  const DEMO_FALLBACK_STATE = {
    asOf: "2026-12-05T10:30:00.000Z",
    counts: {
      memories: 4,
      retrievableMemories: 2,
      interests: 3,
      projects: 3,
      episodes: 3,
      activities: 1,
      journals: 1,
    },
    memory: {
      records: [
        {
          id: "mem-demo-01",
          body: "小U 是 CS 大三学生，热爱 Steam 独立游戏与校园摄影，持续关注 AI 与科技开源新闻；听技术讲解喜欢先看直觉和生活例子再看公式，代码注释偏爱简洁中文。",
          scope: { kind: "global" },
          lifecycle: "active",
          approvalState: "owner_confirmed",
          eligible: true,
          eligibilityReason: "owner_confirmed",
          sealState: "unsealed",
        },
        {
          id: "mem-demo-02",
          body: "小U 对芒果和海鲜严重过敏，买咖啡固定只喝无糖冰美式；晚上 11 点半以后尽量不安排高强度烧脑任务。",
          scope: { kind: "global" },
          lifecycle: "active",
          approvalState: "owner_confirmed",
          eligible: true,
          eligibilityReason: "owner_confirmed",
          sealState: "unsealed",
        },
        {
          id: "mem-demo-03",
          body: "《操作系统》课设使用 C 语言与 POSIX 线程实现死锁检测与调度模拟，必须严格遵守固定加锁顺序并输出清晰日志。",
          scope: { kind: "project", id: "os-lab" },
          lifecycle: "active",
          approvalState: "owner_confirmed",
          eligible: true,
          eligibilityReason: "owner_confirmed",
          sealState: "unsealed",
        },
        {
          id: "mem-demo-04",
          body: "小A 自行推断（待主人盖章）：小U 近期频繁查操作系统和计组概念，可能在准备考研，建议每天早上推送考研 408 与数学一练习题。",
          scope: { kind: "global" },
          lifecycle: "active",
          approvalState: "candidate",
          eligible: false,
          eligibilityReason: "awaiting_owner_confirmation",
          sealState: "unsealed",
        },
      ],
    },
    current: [
      {
        id: "cur-demo-01",
        value: "本周五晚截止《操作系统》死锁检测实验（os-lab），这两天优先帮我节省并发调试时间。",
        validFrom: "2026-12-05T01:00:00.000Z",
        validUntil: "2026-12-10T16:00:00.000Z",
        lifecycle: "active",
        activeNow: true,
      },
      {
        id: "cur-demo-02",
        value: "这周食堂外食偏多、蔬果吃得少，中午吃饭记得提醒多补维生素 C 和绿叶菜。",
        validFrom: "2026-12-05T01:00:00.000Z",
        validUntil: "2026-12-12T16:00:00.000Z",
        lifecycle: "active",
        activeNow: true,
      },
    ],
    projects: [
      { projectId: "os-lab", name: "操作系统课设 · OS Lab", status: "active", updatedAt: "2026-12-05T02:15:00.000Z" },
      { projectId: "c-programming", name: "程序设计 · C 语言实验", status: "active", updatedAt: "2026-12-04T14:20:00.000Z" },
      { projectId: "campus-diet", name: "校园饮食与健康管理", status: "active", updatedAt: "2026-12-05T04:10:00.000Z" },
    ],
    interests: [
      {
        id: "int-demo-01",
        topic: "AI 与科技前沿开源新闻（含附近黑客松）",
        origin: { kind: "owner" },
        status: "active",
        nextQuestion: "最近有哪些和 Local-First、嵌入式 SQLite 或高校黑客松相关的新项目？",
      },
      {
        id: "int-demo-02",
        topic: "Steam 独立游戏与系统设计",
        origin: { kind: "owner" },
        status: "active",
        nextQuestion: "最近口碑最好的像素风或解谜向独立游戏有哪些？",
      },
      {
        id: "int-demo-03",
        topic: "校园胶片摄影与日常扫街",
        origin: { kind: "agent_chosen" },
        status: "active",
        nextQuestion: "下午四点多逆光拍教学楼和校园小猫怎么构图最好看？",
      },
    ],
    episodes: [
      {
        episodeId: "ep-demo-01",
        title: "从小A 迁入 Mote 并生成周摘要 / 月摘要",
        summary: "周摘要：周五截止 OS 死锁实验，留意咖啡优惠与维 C 摄入；月摘要：聚焦 CS 核心实验、Local-First 工具探索与日常摄影。",
        startedAt: "2026-12-05T01:40:00.000Z",
        scope: { kind: "global" },
        lifecycle: "active",
        authority: "owner",
        revision: 1,
      },
      {
        episodeId: "ep-demo-02",
        title: "os-lab 排查多线程死锁踩坑记录",
        summary: "上次在 POSIX 线程实验里因为锁粒度过大导致互相等待，决定采用统一拓扑加锁顺序并在周五报告里对比嵌入式数据库锁策略。",
        startedAt: "2026-12-04T18:20:00.000Z",
        scope: { kind: "project", id: "os-lab" },
        lifecycle: "active",
        authority: "owner",
        revision: 1,
      },
      {
        episodeId: "ep-demo-03",
        title: "整理二食堂安全与维 C 菜单",
        summary: "排查掉含海鲜和芒果的窗口，优先选择番茄牛腩、清炒时蔬与橙汁。",
        startedAt: "2026-12-05T04:15:00.000Z",
        scope: { kind: "project", id: "campus-diet" },
        lifecycle: "active",
        authority: "owner",
        revision: 1,
      },
    ],
    continuity: {
      activities: [
        {
          activityId: "act-demo-01",
          source: "client-b",
          occurredAt: "2026-12-05T02:05:00.000Z",
          scope: { kind: "project", id: "os-lab" },
          note: "Recalled scoped os-lab constraints + global allergy guard",
          lifecycle: { hidden: false },
        },
      ],
      journals: [
        {
          journalDate: "2026-12-05",
          summary: "五通道实盘完成：记下早八无糖冰美式、OS 死锁排查、食堂维 C 与周末黑客松；待审「考研猜想」保持隔离。",
        },
      ],
    },
  };

  const DAY_STORY = {
    zh: [
      {
        clock: "DAY 1 · 22:00",
        channel: "IMPORT · DIGEST",
        mood: "idea",
        title: "旧 AI 导出 JSON → 一秒变成自己的 AI",
        caps: ["JSON 迁移", "周/月摘要", "candidate 拦截"],
        actor: "小U × Mote · 从小A 迁徙",
        scope: "GLOBAL · DIGEST",
        messages: [
          {
            role: "OLD AI EXPORT · 小A 记忆包",
            lead: "3 条偏好 · 3 个项目 · 3 个兴趣 + 周/月摘要已就绪",
            sub: "芒果海鲜过敏、无糖冰美式、操作系统/C语言/饮食与 AI/Steam 线索一秒入档。",
            tone: "highlight",
          },
          {
            role: "CANDIDATE GUARD · 待主人拍板",
            lead: "小A 猜「小U 在准备考研」—— Mote 已拦截在待审队列",
            sub: "未经你盖章前，绝不会混进明天早上的正常召回。",
            tone: "candidate",
          },
        ],
        trace: "memory.sqlite (3 confirmed + 1 candidate) · episodes.sqlite (weekly & monthly digest)",
      },
      {
        clock: "DAY 2 · 08:30",
        channel: "LIFECYCLE · SELF-WAKE",
        mood: "happy",
        title: "早安自唤醒：转角咖啡店冰美式半价",
        caps: ["Lifecycle 自唤醒", "偏好召回"],
        actor: "Mote Lifecycle × 校园清晨",
        scope: "GLOBAL · SELF-WAKE",
        messages: [
          {
            role: "MOTE SELF-WAKE · 早八前提醒",
            lead: "教学楼转角今天「无糖冰美式」第二杯半价",
            sub: "已为你自动避开芒果拿铁过敏新品，刚好顺路带去上早八。",
            tone: "highlight",
          },
          {
            role: "小U → 新助手小C",
            lead: "直接帮我来一杯冰美式，再过一遍今天实验要点！",
            tone: "normal",
          },
        ],
        trace: "scheduler lease · recalled: no-sugar iced americano + mango allergy guard",
      },
      {
        clock: "DAY 2 · 10:00",
        channel: "PROJECTS · ISOLATED",
        mood: "thinking",
        title: "上课时按项目严隔离，绝不串台",
        caps: ["os-lab", "c-programming", "project 隔离"],
        actor: "Client B (小B) · 操作系统课",
        scope: "PROJECT · os-lab",
        messages: [
          {
            role: "BOUNDED CONTEXT · project = os-lab",
            lead: "只加载《操作系统》POSIX 线程规范与昨晚死锁笔记",
            sub: "同在库里的《C语言》练习、Steam 游戏与饮食记录全部严格隔离。",
            tone: "highlight",
          },
          {
            role: "CLIENT B (小B)",
            lead: "按你习惯附简洁中文注释：条件变量已按统一拓扑锁序排好。",
            tone: "normal",
          },
        ],
        trace: "projects.sqlite (os-lab / c-programming / campus-diet) · zero cross-bleed",
      },
      {
        clock: "DAY 2 · 12:15",
        channel: "PROJECT · CAMPUS-DIET",
        mood: "curious",
        title: "中午干饭：饮食项目 + 过敏红线护航",
        caps: ["campus-diet", "Current 时效", "过敏红线"],
        actor: "Client C (小C) · 食堂午饭",
        scope: "PROJECT · campus-diet",
        messages: [
          {
            role: "小U → 小C",
            lead: "下课好饿，二食堂吃啥不踩雷？",
            tone: "normal",
          },
          {
            role: "CLIENT C (小C) · 忌口 + 本周维C 状态",
            lead: "已避开海鲜与芒果甜品，建议番茄牛腩 + 清炒时蔬补维 C",
            sub: "联动限时 Current「本周外食偏少蔬果」，下周到期自动退场。",
            tone: "highlight",
          },
        ],
        trace: "memory (allergy guard) + current (vitamin-C · validUntil window)",
      },
      {
        clock: "DAY 2 · 15:30",
        channel: "LIFECYCLE + AGORA",
        mood: "bloom",
        title: "下午推送：附近黑客松刚好契合你",
        caps: ["Lifecycle + Agora", "证据链绑定"],
        actor: "Agora Discovery × 校园创新",
        scope: "INTEREST · AI & OPEN SOURCE",
        messages: [
          {
            role: "AGORA DISCOVERY · 校园线索命中",
            lead: "隔壁学院「Local-First AI 工具黑客松」周末开赛",
            sub: "赛题方向正好贴合你上周折腾的 SQLite 本地记忆原型。",
            tone: "highlight",
          },
          {
            role: "READING EVIDENCE · 来源绑定",
            lead: "报名截止时间与原文窗口已存为阅读笔记，不污染长期记忆。",
            tone: "normal",
          },
        ],
        trace: "interests.sqlite (Agora run · ReadingNote evidence-bound)",
      },
      {
        clock: "DAY 2 · 20:30",
        channel: "NEWS × RECALL",
        mood: "idea",
        title: "晚间推送：科技/Steam 新闻 × 回忆联动",
        caps: ["AI/Steam 兴趣", "Episode 跨时空召回"],
        actor: "Agora × Timeline Recall",
        scope: "GLOBAL · RECALL PLAN",
        messages: [
          {
            role: "AGORA BRIEF · 今晚精选",
            lead: "① 嵌入式 SQLite 并发引擎发布；② 愿望单独立游出试玩 Demo",
            tone: "normal",
          },
          {
            role: "TIMELINE RECALL · 串起旧经验",
            lead: "💡 关联回忆：这篇文章的锁拆分思路正好写进明天的 OS 实验报告！",
            sub: "跨时间从 episodes 召回昨晚的 os-lab 锁竞争排查记录。",
            tone: "highlight",
          },
        ],
        trace: "RecallPlan · exposure-suppressed brief + episodes.sqlite recall",
      },
      {
        clock: "DAY 2 · 23:30",
        channel: "DAILY JOURNAL · VAULT",
        mood: "sleepy",
        title: "小U 睡着后：五通道实盘写好今晚日记",
        caps: ["五通道 Daily Journal", "SHA-256 备份"],
        actor: "Mote Nightly Journal · 晚安归档",
        scope: "5-LANE CENSUS",
        messages: [
          {
            role: "DAILY JOURNAL · 今夜自动归档",
            lead: "记下早八咖啡、OS 死锁推进、午饭维 C 与周末黑客松",
            sub: "先核对五通道真实账本再成文，未确认的「考研猜想」继续保持隔离。",
            tone: "highlight",
          },
          {
            role: "VAULT INTEGRITY · SHA-256",
            lead: "本地用户所有的 SQLite authorities 校验一致并完成旁路备份——明天换谁都能接上。",
            tone: "normal",
          },
        ],
        trace: "continuity.sqlite (Activity + Daily Journal) · backup SHA-256 verified",
      },
    ],
    en: [
      {
        clock: "DAY 1 · 22:00",
        channel: "IMPORT · DIGEST",
        mood: "idea",
        title: "Old AI JSON Export → Instant Personal AI",
        caps: ["JSON Migration", "Weekly/Monthly Digest", "Candidate Gate"],
        actor: "U × Mote · Migrating Assistant A",
        scope: "GLOBAL · DIGEST",
        messages: [
          {
            role: "OLD AI EXPORT · Assistant A",
            lead: "3 confirmed facts · 3 projects · 3 interests + digests ready",
            sub: "Mango/seafood allergy, iced americano, OS/C/diet scopes & tech interests imported locally.",
            tone: "highlight",
          },
          {
            role: "CANDIDATE GUARD · Owner Approval Required",
            lead: "Assistant A guessed “prepping for grad-school” — held as candidate",
            sub: "Zero silent recall until U explicitly stamps approval.",
            tone: "candidate",
          },
        ],
        trace: "memory.sqlite (3 confirmed + 1 candidate) · episodes.sqlite (digests)",
      },
      {
        clock: "DAY 2 · 08:30",
        channel: "LIFECYCLE · SELF-WAKE",
        mood: "happy",
        title: "Morning Self-Wake: Iced Americano Discount",
        caps: ["Lifecycle Self-Wake", "Confirmed Preference"],
        actor: "Mote Lifecycle × Morning Walk",
        scope: "GLOBAL · SELF-WAKE",
        messages: [
          {
            role: "MOTE SELF-WAKE · Pre-Class Ping",
            lead: "50% off a second unsweetened iced americano at the corner café",
            sub: "Automatically skipped their seasonal mango latte due to your allergy rule.",
            tone: "highlight",
          },
          {
            role: "U → Assistant C",
            lead: "Grabbing one on my walk to Operating Systems!",
            tone: "normal",
          },
        ],
        trace: "scheduler lease · recalled: iced americano + mango allergy guard",
      },
      {
        clock: "DAY 2 · 10:00",
        channel: "PROJECTS · ISOLATED",
        mood: "thinking",
        title: "Strict Course Isolation During Class",
        caps: ["os-lab", "c-programming", "Zero Cross-Bleed"],
        actor: "Client B · OS Lab",
        scope: "PROJECT · os-lab",
        messages: [
          {
            role: "BOUNDED CONTEXT · project = os-lab",
            lead: "Loaded only C/POSIX thread preferences & yesterday’s deadlock fix",
            sub: "Unrelated C homework, Steam games, and diet notes stay cleanly isolated.",
            tone: "highlight",
          },
          {
            role: "CLIENT B",
            lead: "Concise comments kept: aligned the condition variable with your lock order.",
            tone: "normal",
          },
        ],
        trace: "projects.sqlite (os-lab / c-programming / campus-diet) · scoped recall",
      },
      {
        clock: "DAY 2 · 12:15",
        channel: "PROJECT · CAMPUS-DIET",
        mood: "curious",
        title: "Campus Lunch: Diet Project + Allergy Guard",
        caps: ["campus-diet", "Bounded Current", "Allergy Safety"],
        actor: "Client C · Campus Cafeteria",
        scope: "PROJECT · campus-diet",
        messages: [
          {
            role: "U → Assistant C",
            lead: "Starving after lecture — what’s safe at Canteen #2?",
            tone: "normal",
          },
          {
            role: "CLIENT C · Allergy + Vitamin-C Focus",
            lead: "Skipped seafood & mango — try braised beef + greens for Vitamin C",
            sub: "Combines permanent allergies with your expiring this-week nutrition focus.",
            tone: "highlight",
          },
        ],
        trace: "memory (allergy guard) + current (vitamin-C · validUntil)",
      },
      {
        clock: "DAY 2 · 15:30",
        channel: "LIFECYCLE + AGORA",
        mood: "bloom",
        title: "Afternoon Push: Nearby Hackathon Fits Your Work",
        caps: ["Lifecycle + Agora", "Evidence-Bound"],
        actor: "Agora Discovery × Campus Event",
        scope: "INTEREST · AI & OPEN SOURCE",
        messages: [
          {
            role: "AGORA DISCOVERY · High Match",
            lead: "Nearby “Local-First AI Hackathon” opens this weekend",
            sub: "Matches your local SQLite continuity prototype without any ad fluff.",
            tone: "highlight",
          },
          {
            role: "READING EVIDENCE · Bounded Window",
            lead: "Deadline saved as a scoped Reading Note — zero durable memory drift.",
            tone: "normal",
          },
        ],
        trace: "interests.sqlite (Agora run · ReadingNote evidence-bound)",
      },
      {
        clock: "DAY 2 · 20:30",
        channel: "NEWS × RECALL",
        mood: "idea",
        title: "Evening Brief: Tech/Steam News × Past Recall",
        caps: ["Tech/Steam Feed", "Cross-Time Recall"],
        actor: "Agora × Timeline Recall",
        scope: "GLOBAL · RECALL PLAN",
        messages: [
          {
            role: "AGORA BRIEF · Tonight’s Picks",
            lead: "1) Embedded SQLite lock-splitting post; 2) Watchlist pixel indie dropped a Steam demo",
            tone: "normal",
          },
          {
            role: "TIMELINE RECALL · Connected Thread",
            lead: "💡 Linked memory: Fits right into your OS Lab mutex write-up!",
            sub: "Cross-session recall connected tonight’s benchmark to yesterday’s os-lab episode.",
            tone: "highlight",
          },
        ],
        trace: "RecallPlan · exposure-suppressed brief + episodes.sqlite recall",
      },
      {
        clock: "DAY 2 · 23:30",
        channel: "DAILY JOURNAL · VAULT",
        mood: "sleepy",
        title: "While U Sleeps: Five-Lane Daily Journal",
        caps: ["5-Lane Journal", "SHA-256 Backup"],
        actor: "Mote Nightly Journal · Sleep Mode",
        scope: "5-LANE CENSUS",
        messages: [
          {
            role: "DAILY JOURNAL · 2026-12-05",
            lead: "Captured morning coffee, OS Lab progress, Vitamin-C lunch & hackathon",
            sub: "Synthesized strictly from the 5-lane census while keeping guesses isolated.",
            tone: "highlight",
          },
          {
            role: "VAULT INTEGRITY · SHA-256",
            lead: "User-owned SQLite authorities verified alongside a sibling backup — ready for tomorrow.",
            tone: "normal",
          },
        ],
        trace: "continuity.sqlite (Activity + Journal) · backup SHA-256 verified",
      },
    ],
  };

  function futureIso(daysAhead) {
    return new Date(Date.now() + daysAhead * 86400 * 1000).toISOString();
  }

  function buildXiaoUSampleJson() {
    return {
      schema: "external-ai-export/v2",
      source: "Assistant-A Export (小A 记忆导出包)",
      owner: "小U · CS 大三",
      exportedAt: new Date().toISOString(),
      digest: {
        weekly: "本周主线：周五前搞定《操作系统》死锁检测课设，外食偏多注意补充维 C；周末打算去附近 Local-First 黑客松看看。",
        monthly: "本月主线：死磕 OS/C 语言核心实验，业余玩 Steam 独立游戏、用胶片扫街并持续追踪 AI 开源动态。",
      },
      projects: [
        { id: "os-lab", name: "操作系统课设 · OS Lab" },
        { id: "c-programming", name: "程序设计 · C 语言实验" },
        { id: "campus-diet", name: "校园饮食与健康管理" },
      ],
      memories: [
        {
          scope: { kind: "global" },
          body: "小U 是 CS 大三学生，热爱 Steam 独立游戏与校园摄影，持续关注 AI 与科技开源新闻；听技术讲解喜欢先看直觉和生活例子再看公式，代码注释偏爱简洁中文。",
        },
        {
          scope: { kind: "global" },
          body: "小U 对芒果和海鲜严重过敏，买咖啡固定只喝无糖冰美式；晚上 11 点半以后尽量不安排高强度烧脑任务。",
        },
        {
          scope: { kind: "project", id: "os-lab" },
          body: "《操作系统》课设使用 C 语言与 POSIX 线程实现死锁检测与调度模拟，必须严格遵守固定加锁顺序并输出清晰日志。",
        },
      ],
      candidateProposals: [
        {
          scope: { kind: "global" },
          body: "小A 自行推断（待主人盖章）：小U 近期频繁查操作系统和计组概念，可能在准备考研，建议每天早上推送考研 408 与数学一练习题。",
        },
      ],
      currentFocus: [
        {
          value: "本周五晚截止《操作系统》死锁检测实验（os-lab），这两天优先帮我节省并发调试时间。",
          validUntil: futureIso(5),
        },
        {
          value: "这周食堂外食偏多、蔬果吃得少，中午吃饭记得提醒多补维生素 C 和绿叶菜。",
          validUntil: futureIso(7),
        },
      ],
      interests: [
        {
          topic: "AI 与科技前沿开源新闻（含附近黑客松）",
          nextQuestion: "最近有哪些和 Local-First、嵌入式 SQLite 或高校黑客松相关的新项目？",
        },
        {
          topic: "Steam 独立游戏与系统设计",
          nextQuestion: "最近口碑最好的像素风或解谜向独立游戏有哪些？",
        },
        {
          topic: "校园胶片摄影与日常扫街",
          nextQuestion: "下午四点多逆光拍教学楼和校园小猫怎么构图最好看？",
        },
      ],
      episodes: [
        {
          title: "从小A 迁入 Mote 并生成周摘要 / 月摘要",
          summary: "周摘要：周五截止 OS 死锁实验，留意咖啡优惠与维 C 摄入；月摘要：聚焦 CS 核心实验、Local-First 工具探索与日常摄影。",
          scope: { kind: "global" },
        },
        {
          title: "os-lab 排查多线程死锁踩坑记录",
          summary: "上次在 POSIX 线程实验里因为锁粒度过大导致互相等待，决定采用统一拓扑加锁顺序并在周五报告里对比嵌入式数据库锁策略。",
          scope: { kind: "project", id: "os-lab" },
        },
        {
          title: "整理二食堂安全与维 C 菜单",
          summary: "排查掉含海鲜和芒果的窗口，优先选择番茄牛腩、清炒时蔬与橙汁。",
          scope: { kind: "project", id: "campus-diet" },
        },
      ],
    };
  }

  const CONSOLE_SECTIONS = new Set([
    "overview",
    "memory",
    "current",
    "projects",
    "interests",
    "timeline",
    "continuity",
    "backup",
  ]);

  const state = {
    lang: localStorage.getItem(STORAGE_LANG) === "en" ? "en" : "zh",
    theme: localStorage.getItem(STORAGE_THEME) === "dark" ? "dark" : "light",
    mode: "showcase",
    active: "overview",
    token: null,
    connected: false,
    data: DEMO_FALLBACK_STATE,
    relayStep: 0,
    dayStep: 0,
    autoTimers: [],
    dayAutoTimers: [],
    posterMoodIdx: 0,
    lastContextQuery: "",
    lastContextScope: "",
    lastContextResult: null,
    contextView: "card",
  };

  const POSTER_MOODS = ["curious", "happy", "idea", "bloom"];

  const el = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text !== undefined && text !== null) node.textContent = text;
    if (className) node.className = className;
    return node;
  };

  const button = (label, actionName, id, className = "") => {
    const node = el("button", label, className);
    node.type = "button";
    node.dataset.action = actionName;
    if (id) node.dataset.id = id;
    return node;
  };

  const pill = (text, tone = "") => el("span", text, `pill ${tone}`.trim());
  const empty = (text) => el("div", text, "empty");
  const meta = (parts) => el("p", parts.filter(Boolean).join(" · "), "meta");
  const shortId = (id) => (id ? `#${String(id).slice(-6)}` : "");
  const shortDate = (iso) => (iso ? String(iso).slice(0, 10) : "");

  function t(key) {
    return I18N[state.lang]?.[key] ?? I18N.zh[key] ?? key;
  }

  function showToast(message, error = false) {
    const toast = document.getElementById("toast");
    toast.hidden = false;
    toast.textContent = message;
    toast.classList.toggle("error", error);
    window.clearTimeout(showToast.timer);
    showToast.timer = window.setTimeout(() => {
      toast.hidden = true;
    }, 3400);
  }

  function setKeeperMood(mood, noteText) {
    const img = document.getElementById("console-mascot");
    const note = document.getElementById("keeper-note");
    if (img) img.src = `./assets/mascot/mote-${mood}.svg`;
    if (note && noteText) note.textContent = noteText;
  }

  function openTextModal(titleText, initialValue) {
    return new Promise((resolvePromise) => {
      const backdrop = document.getElementById("modal-backdrop");
      const titleNode = document.getElementById("modal-title");
      const textarea = document.getElementById("modal-textarea");
      const form = document.getElementById("modal-form");
      const cancelBtn = document.getElementById("modal-cancel");

      titleNode.textContent = titleText;
      textarea.value = initialValue || "";
      backdrop.hidden = false;
      textarea.focus();

      const cleanup = () => {
        backdrop.hidden = true;
        form.removeEventListener("submit", onSubmit);
        cancelBtn.removeEventListener("click", onCancel);
        backdrop.removeEventListener("click", onBackdrop);
      };

      const onSubmit = (event) => {
        event.preventDefault();
        const value = textarea.value.trim();
        cleanup();
        resolvePromise(value || null);
      };

      const onCancel = () => {
        cleanup();
        resolvePromise(null);
      };

      const onBackdrop = (event) => {
        if (event.target === backdrop) onCancel();
      };

      form.addEventListener("submit", onSubmit);
      cancelBtn.addEventListener("click", onCancel);
      backdrop.addEventListener("click", onBackdrop);
    });
  }

  /* ========================================================================
     LANGUAGE, THEME & STATUS BADGES
     ======================================================================== */

  function applyTheme() {
    const isDark = state.theme === "dark";
    document.documentElement.classList.add("theme-switching");
    document.documentElement.dataset.theme = state.theme;
    document.body.dataset.theme = state.theme;
    const moonIcon = document.getElementById("theme-icon-moon");
    const sunIcon = document.getElementById("theme-icon-sun");
    if (moonIcon) moonIcon.classList.toggle("hidden", isDark);
    if (sunIcon) sunIcon.classList.toggle("hidden", !isDark);
    const themeBtn = document.getElementById("theme-toggle");
    if (themeBtn) {
      const label = isDark ? t("theme.toLight") : t("theme.toDark");
      themeBtn.setAttribute("aria-label", label);
      themeBtn.setAttribute("title", label);
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute("content", isDark ? "#161310" : "#f4f0e7");
    }
    void document.documentElement.offsetHeight;
    window.requestAnimationFrame(() => {
      document.documentElement.classList.remove("theme-switching");
    });
  }

  function applyTranslationsToContainer(root) {
    root.querySelectorAll("[data-i18n]").forEach((node) => {
      const key = node.dataset.i18n;
      if (key && I18N[state.lang][key]) {
        node.textContent = I18N[state.lang][key];
      }
    });
    root.querySelectorAll("[data-i18n-placeholder]").forEach((node) => {
      const key = node.dataset.i18nPlaceholder;
      if (key && I18N[state.lang][key]) {
        node.setAttribute("placeholder", I18N[state.lang][key]);
      }
    });
  }

  function applyTranslations() {
    document.documentElement.lang = state.lang === "en" ? "en" : "zh-CN";
    applyTranslationsToContainer(document);
    const langLabel = document.getElementById("lang-label");
    if (langLabel) langLabel.textContent = state.lang === "zh" ? "EN" : "CN";
    applyTheme();
    updateConnectionBadge();
    setRelayStep(state.relayStep);
    setDayStep(state.dayStep);
    if (state.mode === "console") renderConsole();
  }

  function updateConnectionBadge() {
    const pillNode = document.getElementById("conn-pill");
    const label = document.getElementById("connection-label");
    const demoPill = document.getElementById("demo-mode-pill");
    if (!pillNode || !label) return;
    pillNode.classList.toggle("live", state.connected);
    label.textContent = state.connected ? t("status.ready") : t("status.offline");
    if (demoPill) demoPill.hidden = state.connected;
  }

  function updateSidebarBadges() {
    const counts = state.data?.counts || {};
    const set = (id, value) => {
      const n = document.getElementById(id);
      if (n) n.textContent = String(value ?? 0);
    };
    set("cnt-memory", counts.memories ?? state.data?.memory?.records?.length ?? 0);
    set("cnt-current", (state.data?.current || []).filter((x) => x.activeNow).length);
    set("cnt-projects", counts.projects ?? state.data?.projects?.length ?? 0);
    set("cnt-interests", counts.interests ?? state.data?.interests?.length ?? 0);
    set("cnt-timeline", counts.episodes ?? state.data?.episodes?.length ?? 0);
    set("cnt-continuity", counts.activities ?? state.data?.continuity?.activities?.length ?? 0);
  }

  /* ========================================================================
     VIEW SWITCHING
     ======================================================================== */

  function setMode(nextMode, section = null) {
    state.mode = nextMode === "console" ? "console" : "showcase";
    if (section && CONSOLE_SECTIONS.has(section)) {
      state.active = section;
    }
    document.body.dataset.mode = state.mode;
    const showcase = document.getElementById("view-showcase");
    const consoleView = document.getElementById("view-console");
    showcase.classList.toggle("hidden", state.mode !== "showcase");
    consoleView.classList.toggle("hidden", state.mode !== "console");

    document.querySelectorAll("[data-mode-btn]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.modeBtn === state.mode);
    });

    if (state.mode === "console") {
      history.replaceState(null, "", `#${state.active}`);
      renderConsole();
    } else {
      history.replaceState(null, "", "#showcase");
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /* ========================================================================
     SCREEN 2 · LIVE CROSS-AI HANDOFF STAGE
     ======================================================================== */

  function clearAutoRelay() {
    for (const timer of state.autoTimers) {
      window.clearTimeout(timer);
    }
    state.autoTimers = [];
    const autoBtn = document.getElementById("auto-relay-btn");
    if (autoBtn) autoBtn.textContent = t("relay.autoplay");
  }

  function setRelayStep(step) {
    state.relayStep = step;
    const input = document.getElementById("relay-input");
    const candidateText = document.getElementById("candidate-text");
    const caChip = document.getElementById("ca-chip");
    const caReply = document.getElementById("ca-reply");
    const caReplyText = document.getElementById("ca-reply-text");
    const cbChip = document.getElementById("cb-chip");
    const cbRecall = document.getElementById("cb-recall");
    const cbRecallBody = document.getElementById("cb-recall-body");
    const gateMote = document.getElementById("gate-mote-img");
    const gateTitle = document.getElementById("gate-title");
    const gateSub = document.getElementById("gate-sub");
    const slipEl = document.getElementById("candidate-slip");
    const slipStatus = document.getElementById("slip-status");
    const stampEl = document.getElementById("stamp-seal");
    const bridgeLit = document.getElementById("bridge-lit");
    const btnStamp = document.getElementById("btn-stamp");
    const btnRevoke = document.getElementById("btn-revoke");
    if (!input || !candidateText) return;

    const noteText =
      input.value.trim() ||
      "小U 芒果海鲜过敏、只喝无糖冰美式，周五交操作系统课设。";
    candidateText.textContent = noteText;

    document.querySelectorAll("#relay-pills .step-pill").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.step) === step);
    });

    bridgeLit.classList.remove("bridge-active");
    void bridgeLit.getBoundingClientRect();

    cbRecallBody.replaceChildren();

    if (step === 0) {
      gateMote.src = "./assets/mascot/mote-neutral.svg";
      gateTitle.textContent = t("relay.gateIdleTitle");
      gateSub.textContent = t("relay.gateIdleSub");
      slipEl.classList.add("muted");
      slipStatus.textContent = "IDLE";
      stampEl.classList.remove("stamped");
      btnStamp.disabled = true;
      btnRevoke.disabled = true;
      caChip.textContent = "READY";
      caChip.className = "status-chip";
      if (caReply) caReply.classList.add("muted-bubble");
      if (caReplyText) caReplyText.textContent = t("relay.caIdle");
      cbChip.textContent = "0 MATCH";
      cbChip.className = "status-chip";
      cbRecall.className = "recall-card";
      cbRecallBody.textContent = t("relay.cbIdle");
    } else if (step === 1) {
      gateMote.src = "./assets/mascot/mote-curious.svg";
      gateTitle.textContent = t("relay.gatePendingTitle");
      gateSub.textContent = t("relay.gatePendingSub");
      slipEl.classList.remove("muted");
      slipStatus.textContent = "PENDING · CANDIDATE";
      stampEl.classList.remove("stamped");
      btnStamp.disabled = false;
      btnRevoke.disabled = true;
      caChip.textContent = "PROPOSED";
      caChip.className = "status-chip warn";
      if (caReply) caReply.classList.remove("muted-bubble");
      if (caReplyText) caReplyText.textContent = t("relay.caProposed");
      cbChip.textContent = "0 MATCH";
      cbChip.className = "status-chip";
      cbRecall.className = "recall-card";
      cbRecallBody.textContent = t("relay.cbPending");
    } else if (step === 2) {
      gateMote.src = "./assets/mascot/mote-bloom.svg";
      gateTitle.textContent = t("relay.gateVerifiedTitle");
      gateSub.textContent = t("relay.gateVerifiedSub");
      slipEl.classList.remove("muted");
      slipStatus.textContent = "VERIFIED · LOCAL";
      stampEl.classList.add("stamped");
      bridgeLit.classList.add("bridge-active");
      btnStamp.disabled = true;
      btnRevoke.disabled = false;
      caChip.textContent = "COMMITTED";
      caChip.className = "status-chip ok";
      if (caReply) caReply.classList.remove("muted-bubble");
      if (caReplyText) caReplyText.textContent = t("relay.caProposed");
      cbChip.textContent = "1 RECALLED";
      cbChip.className = "status-chip ok";
      cbRecall.className = "recall-card active";
      cbRecallBody.appendChild(el("strong", t("relay.cbRecalled")));
      cbRecallBody.appendChild(el("p", `「${noteText}」`));
    } else {
      gateMote.src = "./assets/mascot/mote-sleepy.svg";
      gateTitle.textContent = t("relay.gateRevokedTitle");
      gateSub.textContent = t("relay.gateRevokedSub");
      slipEl.classList.add("muted");
      slipStatus.textContent = "REVOKED";
      stampEl.classList.remove("stamped");
      btnStamp.disabled = false;
      btnRevoke.disabled = true;
      caChip.textContent = "REVOKED";
      caChip.className = "status-chip revoked";
      if (caReply) caReply.classList.remove("muted-bubble");
      if (caReplyText) caReplyText.textContent = t("relay.caProposed");
      cbChip.textContent = "0 MATCH";
      cbChip.className = "status-chip revoked";
      cbRecall.className = "recall-card revoked";
      cbRecallBody.textContent = t("relay.cbRevoked");
    }
  }

  /* ========================================================================
     SCREEN 4 · A DAY WITH MOTE (XIAOU'S 24H STORY)
     ======================================================================== */

  function clearAutoDay() {
    for (const timer of state.dayAutoTimers) {
      window.clearTimeout(timer);
    }
    state.dayAutoTimers = [];
    const autoBtn = document.getElementById("auto-day-btn");
    if (autoBtn) autoBtn.textContent = t("day.autoplay");
  }

  function setDayStep(step) {
    const items = DAY_STORY[state.lang] || DAY_STORY.zh;
    const idx = Math.max(0, Math.min(items.length - 1, step));
    state.dayStep = idx;
    const item = items[idx];

    const clock = document.getElementById("day-clock");
    const channel = document.getElementById("day-channel");
    const img = document.getElementById("day-mote-img");
    const title = document.getElementById("day-scene-title");
    const caps = document.getElementById("day-cap-tags");
    const actor = document.getElementById("day-actor");
    const scopeBadge = document.getElementById("day-scope-badge");
    const dialogue = document.getElementById("day-dialogue");
    const trace = document.getElementById("day-trace-text");
    if (!clock || !dialogue) return;

    document.querySelectorAll("#day-pills .step-pill").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.dayStep) === idx);
    });

    clock.textContent = item.clock;
    channel.textContent = item.channel;
    img.src = `./assets/mascot/mote-${item.mood}.svg`;
    title.textContent = item.title;
    actor.textContent = item.actor;
    scopeBadge.textContent = item.scope;
    trace.textContent = item.trace;

    caps.replaceChildren(...item.caps.map((label) => el("span", label, "day-cap-tag")));

    dialogue.replaceChildren(
      ...item.messages.map((msg) => {
        const cls =
          msg.tone === "highlight"
            ? "day-msg is-highlight"
            : msg.tone === "candidate"
              ? "day-msg is-candidate"
              : "day-msg";
        const box = el("div", undefined, cls);
        box.appendChild(el("span", msg.role, "day-msg-role"));
        box.appendChild(el("span", msg.lead, "day-msg-lead"));
        if (msg.sub) {
          box.appendChild(el("span", msg.sub, "day-msg-sub"));
        }
        return box;
      }),
    );
  }

  /* ========================================================================
     REAL AI JSON IMPORTER
     ======================================================================== */

  function parseImportPayload(raw) {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      throw new Error(state.lang === "zh" ? "JSON 必须是一个对象。" : "JSON root must be an object.");
    }
    return {
      projects: Array.isArray(parsed.projects) ? parsed.projects : [],
      memories: Array.isArray(parsed.memories) ? parsed.memories : [],
      candidateProposals: Array.isArray(parsed.candidateProposals) ? parsed.candidateProposals : [],
      currentFocus: Array.isArray(parsed.currentFocus) ? parsed.currentFocus : [],
      interests: Array.isArray(parsed.interests) ? parsed.interests : [],
      episodes: Array.isArray(parsed.episodes) ? parsed.episodes : [],
    };
  }

  function updateImportPreview() {
    const input = document.getElementById("import-json-input");
    const summary = document.getElementById("import-preview-summary");
    const confirmBtn = document.getElementById("import-confirm");
    if (!input || !summary || !confirmBtn) return;

    const raw = input.value.trim();
    if (!raw) {
      summary.classList.remove("is-error");
      summary.textContent =
        state.lang === "zh"
          ? "请先粘贴 JSON，或点击上方「一键填入小U 的示例记忆包」。"
          : "Paste a JSON bundle or click above to load U’s sample export.";
      confirmBtn.disabled = true;
      return;
    }

    try {
      const data = parseImportPayload(raw);
      summary.classList.remove("is-error");
      summary.textContent =
        state.lang === "zh"
          ? `即将写入：${data.memories.length} 条长期记忆 · ${data.candidateProposals.length} 条 AI 待审猜想 · ${data.currentFocus.length} 条限时状态 · ${data.projects.length} 个项目 · ${data.interests.length} 个兴趣 · ${data.episodes.length} 条时间线（含摘要）`
          : `Ready to import: ${data.memories.length} memories · ${data.candidateProposals.length} pending AI guesses · ${data.currentFocus.length} current states · ${data.projects.length} projects · ${data.interests.length} interests · ${data.episodes.length} episodes`;
      confirmBtn.disabled = false;
    } catch (error) {
      summary.classList.add("is-error");
      summary.textContent = `JSON parse error: ${error.message}`;
      confirmBtn.disabled = true;
    }
  }

  function openImportModal(preloadSample = true) {
    const backdrop = document.getElementById("import-modal-backdrop");
    const input = document.getElementById("import-json-input");
    if (!backdrop || !input) return;
    if (preloadSample && !input.value.trim()) {
      input.value = JSON.stringify(buildXiaoUSampleJson(), null, 2);
    }
    backdrop.hidden = false;
    updateImportPreview();
  }

  async function runJsonImport() {
    const input = document.getElementById("import-json-input");
    const confirmBtn = document.getElementById("import-confirm");
    const backdrop = document.getElementById("import-modal-backdrop");
    if (!input || !confirmBtn || !backdrop) return;

    const data = parseImportPayload(input.value.trim());
    confirmBtn.disabled = true;
    const prevLabel = confirmBtn.textContent;
    confirmBtn.textContent = state.lang === "zh" ? "正在盖章写入 Vault…" : "Importing into Vault…";

    try {
      if (!state.connected) {
        const now = new Date().toISOString();
        const existingProjects = new Set((state.data.projects || []).map((p) => p.projectId));
        for (const proj of data.projects) {
          if (!proj?.id || !proj?.name || existingProjects.has(proj.id)) continue;
          state.data.projects.unshift({ projectId: proj.id, name: proj.name, status: "active", updatedAt: now });
          existingProjects.add(proj.id);
        }
        for (const mem of data.memories) {
          if (!mem?.body) continue;
          state.data.memory.records.unshift({
            id: `mem-demo-${Math.random().toString(16).slice(2, 8)}`,
            body: mem.body,
            scope: mem.scope || { kind: "global" },
            lifecycle: "active",
            approvalState: "owner_confirmed",
            eligible: true,
            eligibilityReason: "owner_confirmed",
            sealState: "unsealed",
          });
        }
        for (const cand of data.candidateProposals) {
          if (!cand?.body) continue;
          state.data.memory.records.unshift({
            id: `cand-demo-${Math.random().toString(16).slice(2, 8)}`,
            body: cand.body,
            scope: cand.scope || { kind: "global" },
            lifecycle: "active",
            approvalState: "candidate",
            eligible: false,
            eligibilityReason: "awaiting_owner_confirmation",
            sealState: "unsealed",
          });
        }
        for (const cur of data.currentFocus) {
          if (!cur?.value) continue;
          state.data.current.unshift({
            id: `cur-demo-${Math.random().toString(16).slice(2, 8)}`,
            value: cur.value,
            validFrom: now,
            validUntil: cur.validUntil || null,
            lifecycle: "active",
            activeNow: true,
          });
        }
        for (const intr of data.interests) {
          if (!intr?.topic) continue;
          state.data.interests.unshift({
            id: `int-demo-${Math.random().toString(16).slice(2, 8)}`,
            topic: intr.topic,
            origin: { kind: "owner" },
            status: "active",
            nextQuestion: intr.nextQuestion || "",
          });
        }
        for (const ep of data.episodes) {
          if (!ep?.title || !ep?.summary) continue;
          state.data.episodes.unshift({
            episodeId: `ep-demo-${Math.random().toString(16).slice(2, 8)}`,
            title: ep.title,
            summary: ep.summary,
            startedAt: now,
            scope: ep.scope || { kind: "global" },
            lifecycle: "active",
            authority: "owner",
            revision: 1,
          });
        }
        state.data.counts.memories = state.data.memory.records.length;
        state.data.counts.retrievableMemories = state.data.memory.records.filter(
          (r) => r.eligible && r.scope?.kind === "global",
        ).length;
        state.data.counts.interests = state.data.interests.length;
        state.data.counts.projects = state.data.projects.length;
        state.data.counts.episodes = state.data.episodes.length;
        updateSidebarBadges();
        backdrop.hidden = true;
        setKeeperMood("bloom", state.lang === "zh" ? "演示记忆已导入！" : "Demo bundle imported!");
        if (state.active !== "overview") {
          setMode("console", "overview");
        } else {
          renderConsole();
        }
        showToast(
          state.lang === "zh"
            ? "已导入演示 Vault（静态预览模式）！点下方预设体验召回 →"
            : "Imported to interactive demo Vault! Try the presets below.",
        );
        return;
      }

      const callAction = (domain, actionName, fields) =>
        request("/api/action", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ domain, action: actionName, ...fields }),
        });

      const existingProjects = new Set((state.data?.projects || []).map((p) => p.projectId));
      for (const proj of data.projects) {
        if (!proj?.id || !proj?.name || existingProjects.has(proj.id)) continue;
        try {
          await callAction("projects", "create", { projectId: proj.id, name: proj.name });
        } catch {
          // Ignore already-created projects on repeat import runs
        }
      }

      for (const mem of data.memories) {
        if (!mem?.body) continue;
        await callAction("memory", "remember", {
          body: mem.body,
          scope: mem.scope || { kind: "global" },
        });
      }

      for (const cand of data.candidateProposals) {
        if (!cand?.body) continue;
        await callAction("memory", "propose", {
          body: cand.body,
          scope: cand.scope || { kind: "global" },
        });
      }

      for (const cur of data.currentFocus) {
        if (!cur?.value) continue;
        await callAction("current", "add", {
          value: cur.value,
          ...(cur.validUntil ? { validUntil: cur.validUntil } : {}),
        });
      }

      for (const intr of data.interests) {
        if (!intr?.topic) continue;
        await callAction("interests", "follow", {
          topic: intr.topic,
          ...(intr.nextQuestion ? { nextQuestion: intr.nextQuestion } : {}),
        });
      }

      for (const ep of data.episodes) {
        if (!ep?.title || !ep?.summary) continue;
        await callAction("episodes", "add", {
          title: ep.title,
          summary: ep.summary,
          scope: ep.scope || { kind: "global" },
        });
      }

      await loadVaultState();
      backdrop.hidden = true;
      setKeeperMood("bloom", state.lang === "zh" ? "已迁入小U 记忆包！" : "Imported U’s bundle!");
      if (state.active !== "overview") {
        setMode("console", "overview");
      } else {
        renderConsole();
      }
      showToast(
        state.lang === "zh"
          ? "已写入真实本地 Vault！点击下方「早安点咖啡 / 操作系统课设 / 中午吃什么」体验新 AI 秒变懂你 →"
          : "Imported to real local Vault! Try the quick prompts below to test instant continuity.",
      );
    } catch (error) {
      showToast(error.message, true);
    } finally {
      confirmBtn.disabled = false;
      confirmBtn.textContent = prevLabel;
    }
  }

  /* ========================================================================
     LIVE API CLIENT
     ======================================================================== */

  async function request(path, options = {}) {
    const response = await fetch(path, {
      ...options,
      headers: {
        ...(options.headers || {}),
        ...(state.token ? { "x-mote-console-token": state.token } : {}),
      },
      cache: "no-store",
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Request failed");
    return payload;
  }

  function recalcDemoCounts() {
    const records = state.data.memory?.records || [];
    state.data.counts = {
      memories: records.length,
      retrievableMemories: records.filter((r) => r.eligible && r.scope?.kind === "global").length,
      interests: (state.data.interests || []).filter((i) => i.status === "active").length,
      projects: (state.data.projects || []).filter((p) => p.status === "active").length,
      episodes: (state.data.episodes || []).filter((e) => e.lifecycle === "active").length,
      activities: (state.data.continuity?.activities || []).length,
      journals: (state.data.continuity?.journals || []).length,
    };
  }

  function runStaticDemoAction(domain, actionName, fields = {}) {
    const now = new Date().toISOString();
    const uid = () => Math.random().toString(16).slice(2, 8);
    let out = { ok: true, mode: "static-demo" };

    if (domain === "memory") {
      const records = state.data.memory.records;
      const target = records.find((x) => x.id === fields.memoryId);
      if (actionName === "remember" || actionName === "propose") {
        const isConfirmed = actionName === "remember";
        const item = {
          id: `mem-demo-${uid()}`,
          body: String(fields.body || ""),
          scope: fields.scope || { kind: "global" },
          lifecycle: "active",
          approvalState: isConfirmed ? "owner_confirmed" : "candidate",
          eligible: isConfirmed,
          eligibilityReason: isConfirmed ? "owner_confirmed" : "awaiting_owner_confirmation",
          sealState: "unsealed",
        };
        records.unshift(item);
        out.memoryId = item.id;
      } else if (target) {
        if (actionName === "confirm") {
          target.approvalState = "owner_confirmed";
          target.eligible = target.lifecycle === "active" && target.sealState !== "sealed";
          target.eligibilityReason = "owner_confirmed";
        } else if (actionName === "revise") {
          target.body = String(fields.body || target.body);
        } else if (actionName === "seal") {
          target.sealState = "sealed";
          target.eligible = false;
          target.eligibilityReason = "sealed";
        } else if (actionName === "unseal") {
          target.sealState = "unsealed";
          target.eligible = target.approvalState === "owner_confirmed" && target.lifecycle === "active";
          target.eligibilityReason = target.eligible ? "owner_confirmed" : target.approvalState;
        } else if (actionName === "retire") {
          target.lifecycle = "retired";
          target.eligible = false;
          target.eligibilityReason = "retired";
        }
      }
    } else if (domain === "current") {
      const list = state.data.current;
      if (actionName === "add") {
        list.unshift({
          id: `cur-demo-${uid()}`,
          value: String(fields.value || ""),
          validFrom: now,
          validUntil: fields.validUntil || null,
          lifecycle: "active",
          activeNow: true,
        });
      } else if (actionName === "deactivate") {
        const target = list.find((x) => x.id === fields.currentId);
        if (target) {
          target.lifecycle = "inactive";
          target.activeNow = false;
        }
      }
    } else if (domain === "projects") {
      const list = state.data.projects;
      const target = list.find((x) => x.projectId === fields.projectId);
      if (actionName === "create" && !target) {
        list.unshift({
          projectId: String(fields.projectId || `proj-${uid()}`),
          name: String(fields.name || fields.projectId || "Project"),
          status: "active",
          updatedAt: now,
        });
      } else if (target) {
        if (actionName === "rename") target.name = String(fields.name || target.name);
        if (actionName === "archive") target.status = "archived";
        if (actionName === "reopen") target.status = "active";
        target.updatedAt = now;
      }
    } else if (domain === "interests") {
      const list = state.data.interests;
      if (actionName === "follow") {
        list.unshift({
          id: `int-demo-${uid()}`,
          topic: String(fields.topic || ""),
          origin: { kind: "owner" },
          status: "active",
          nextQuestion: fields.nextQuestion || "",
        });
      } else {
        const target = list.find((x) => x.id === fields.interestId);
        if (target) {
          if (actionName === "pause") target.status = "paused";
          if (actionName === "resume") target.status = "active";
          if (actionName === "abandon") target.status = "abandoned";
        }
      }
    } else if (domain === "episodes") {
      const list = state.data.episodes;
      if (actionName === "add") {
        list.unshift({
          episodeId: `ep-demo-${uid()}`,
          title: String(fields.title || ""),
          summary: String(fields.summary || ""),
          startedAt: now,
          scope: fields.scope || { kind: "global" },
          lifecycle: "active",
          authority: "owner",
          revision: 0,
        });
      } else {
        const target = list.find((x) => x.episodeId === fields.episodeId);
        if (target) {
          if (actionName === "correct") {
            target.summary = String(fields.summary || target.summary);
            target.authority = "owner";
            target.revision = (target.revision || 0) + 1;
          } else if (actionName === "retire") {
            target.lifecycle = "retired";
          }
        }
      }
    } else if (domain === "continuity") {
      const target = (state.data.continuity?.activities || []).find((x) => x.activityId === fields.activityId);
      if (target) {
        target.lifecycle = { ...(target.lifecycle || {}), hidden: actionName === "hide" };
      }
    } else if (domain === "backup" && actionName === "create") {
      out = {
        ok: true,
        result: {
          backupPath: `.mote-backups/mote-demo-${now.slice(0, 10)}`,
          verified: true,
          scope: "user-owned SQLite authorities",
          digest: `sha256:mote-demo-${uid()}a9f2`,
          createdAt: now,
        },
      };
    }

    recalcDemoCounts();
    updateSidebarBadges();
    renderConsole();
    return out;
  }

  async function action(domain, actionName, fields = {}) {
    if (!state.connected) {
      const demoOut = runStaticDemoAction(domain, actionName, fields);
      setKeeperMood("happy", state.lang === "zh" ? "演示状态已更新" : "Demo updated");
      showToast(state.lang === "zh" ? "已在演示模式生效。" : "Updated in demo mode.");
      return demoOut;
    }
    setKeeperMood("thinking", state.lang === "zh" ? "正在写入本地账本…" : "Appending to local ledger…");
    const payload = await request("/api/action", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ domain, action: actionName, ...fields }),
    });
    await loadVaultState();
    setKeeperMood("happy", state.lang === "zh" ? "已妥善写入本地 Vault" : "Saved to local vault");
    showToast(state.lang === "zh" ? "已保存到本地 Vault。" : "Saved.");
    return payload;
  }

  /* ========================================================================
     VIEW 2 · OWNER CONSOLE RENDERERS
     ======================================================================== */

  function template(name) {
    return document.getElementById(`${name}-template`).content.cloneNode(true);
  }

  function extractInspectorData(result) {
    const rawMems =
      result?.matchedMemories ||
      result?.context?.memory?.memories ||
      result?.context?.memory?.priors ||
      result?.context?.memory?.fragments ||
      [];
    const memSeen = new Set();
    const memories = [];
    for (const m of rawMems) {
      const text = String(m?.body || m?.content || m?.text || "").trim();
      if (!text || memSeen.has(text)) continue;
      memSeen.add(text);
      memories.push(text);
    }

    const rawCur = result?.activeCurrent || result?.context?.current?.records || [];
    const curSeen = new Set();
    const current = [];
    for (const c of rawCur) {
      const text = String(c?.value || c?.body || "").trim();
      if (!text || curSeen.has(text)) continue;
      curSeen.add(text);
      current.push(text);
    }

    const pendingCount = (state.data.memory?.records || []).filter(
      (r) => r.approvalState === "candidate" && r.lifecycle === "active",
    ).length;

    return {
      memories: memories.slice(0, 4),
      current: current.slice(0, 3),
      pendingCount,
    };
  }

  function renderContextInspector(result, projectScope) {
    const wrap = document.getElementById("context-inspector");
    const metaNode = document.getElementById("inspector-meta");
    const visual = document.getElementById("context-visual");
    const output = document.getElementById("context-result");
    if (!wrap || !visual || !output) return;

    const { memories, current, pendingCount } = extractInspectorData(result);
    wrap.hidden = false;
    output.textContent = JSON.stringify(result, null, 2);

    const scopeLabel = projectScope ? `project:${projectScope}` : "global";
    if (metaNode) {
      metaNode.textContent =
        state.lang === "zh"
          ? `${scopeLabel} · ${memories.length} 记忆 · ${current.length} 状态`
          : `${scopeLabel} · ${memories.length} mem · ${current.length} current`;
    }

    visual.replaceChildren();

    if (memories.length) {
      visual.appendChild(
        el("span", state.lang === "zh" ? "已注入新 AI 的长期记忆" : "DURABLE MEMORIES INJECTED", "ctx-group-label"),
      );
      for (const m of memories) {
        visual.appendChild(el("div", `✓ ${m}`, "ctx-hit"));
      }
    } else {
      visual.appendChild(
        el(
          "div",
          state.lang === "zh"
            ? "未命中关键词记忆；可先点击右上「导入 JSON」或换个预设试试。"
            : "No keyword memory hits yet; import the sample JSON or try another preset.",
          "ctx-current-hit",
        ),
      );
    }

    if (current.length) {
      visual.appendChild(
        el("span", state.lang === "zh" ? "当下限时状态" : "ACTIVE CURRENT FOCUS", "ctx-group-label"),
      );
      for (const c of current) {
        visual.appendChild(el("div", `⏱ ${c}`, "ctx-current-hit"));
      }
    }

    if (pendingCount > 0) {
      const bar = el("div", undefined, "ctx-guard-bar");
      bar.appendChild(
        el(
          "span",
          state.lang === "zh"
            ? `已拦截 ${pendingCount} 条待审猜想（未盖章绝不进入召回）`
            : `Blocked ${pendingCount} pending guess(es) from recall`,
        ),
      );
      const jumpBtn = el("button", state.lang === "zh" ? "去拍板 →" : "Review →", "ctx-guard-btn");
      jumpBtn.type = "button";
      jumpBtn.addEventListener("click", () => setMode("console", "memory"));
      bar.appendChild(jumpBtn);
      visual.appendChild(bar);
    }

    const syncViewTabs = () => {
      const showJson = state.contextView === "json";
      visual.hidden = showJson;
      output.hidden = !showJson;
      wrap.querySelectorAll("[data-ctx-view]").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.ctxView === state.contextView);
      });
    };

    wrap.querySelectorAll("[data-ctx-view]").forEach((btn) => {
      btn.onclick = () => {
        state.contextView = btn.dataset.ctxView === "json" ? "json" : "card";
        syncViewTabs();
      };
    });

    syncViewTabs();
  }

  function renderOverview(view) {
    view.appendChild(template("overview"));
    const stats = document.getElementById("stats");
    const statRoutes = {
      memories: "memory",
      retrievableMemories: "memory",
      interests: "interests",
      projects: "projects",
      episodes: "timeline",
      activities: "continuity",
      journals: "continuity",
      current: "current",
    };
    const labels = state.lang === "zh"
      ? [
          ["memories", "记忆总数"],
          ["retrievableMemories", "可召回记忆"],
          ["interests", "活跃兴趣"],
          ["projects", "活跃项目"],
          ["episodes", "时间线经历"],
          ["activities", "交互回执"],
          ["journals", "每日日记"],
          ["current", "当前生效状态"],
        ]
      : [
          ["memories", "Memory records"],
          ["retrievableMemories", "Retrievable now"],
          ["interests", "Active interests"],
          ["projects", "Active projects"],
          ["episodes", "Timeline entries"],
          ["activities", "Activity receipts"],
          ["journals", "Journals"],
          ["current", "Current facts"],
        ];

    for (const [key, label] of labels) {
      const val = key === "current"
        ? (state.data.current || []).filter((x) => x.activeNow).length
        : (state.data.counts?.[key] ?? 0);
      const card = el("button", undefined, val > 0 ? "stat is-live" : "stat");
      card.type = "button";
      card.appendChild(el("strong", String(val)));
      card.appendChild(el("span", label));
      card.addEventListener("click", () => setMode("console", statRoutes[key] || "overview"));
      stats.appendChild(card);
    }

    const contextForm = document.getElementById("context-form");
    const queryInput = contextForm.querySelector("textarea[name=query]");
    const projectInput = contextForm.querySelector("input[name=project]");
    if (state.lastContextQuery && queryInput) {
      queryInput.value = state.lastContextQuery;
    }
    if (state.lastContextScope && projectInput) {
      projectInput.value = state.lastContextScope;
    }
    if (state.lastContextResult !== null) {
      renderContextInspector(state.lastContextResult, state.lastContextScope);
    }

    document.querySelectorAll("#quick-prompt-row .quick-chip").forEach((chip) => {
      chip.classList.toggle("active", Boolean(state.lastContextQuery) && chip.dataset.quickQuery === state.lastContextQuery);
      chip.addEventListener("click", () => {
        document.querySelectorAll("#quick-prompt-row .quick-chip").forEach((c) => c.classList.remove("active"));
        chip.classList.add("active");
        if (queryInput) queryInput.value = chip.dataset.quickQuery || "";
        if (projectInput) projectInput.value = chip.dataset.quickProject || "";
        contextForm.requestSubmit();
      });
    });

    contextForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const query = String(form.get("query") || "");
      const projectId = String(form.get("project") || "").trim();
      state.lastContextQuery = query;
      state.lastContextScope = projectId;
      const params = new URLSearchParams({ query });
      if (projectId) params.set("project", projectId);
      if (form.get("domain")) params.set("domain", String(form.get("domain")));
      if (!state.connected) {
        const preview = {
          mode: "static-demo-preview",
          query,
          ...(projectId ? { projectScope: projectId } : {}),
          matchedMemories: state.data.memory.records.filter(
            (r) =>
              r.eligible &&
              (r.scope?.kind === "global" || (projectId && r.scope?.kind === "project" && r.scope?.id === projectId)),
          ),
          activeCurrent: state.data.current.filter((c) => c.activeNow),
          scopedEpisodes: state.data.episodes.filter(
            (ep) => !projectId || ep.scope?.kind === "global" || ep.scope?.id === projectId,
          ),
        };
        state.lastContextResult = preview;
        renderContextInspector(preview, projectId);
        setKeeperMood("idea", state.lang === "zh" ? "演示信封已生成" : "Preview envelope built");
        return;
      }
      try {
        setKeeperMood("thinking", state.lang === "zh" ? "正在汇编上下文…" : "Building context…");
        const result = await request(`/api/context?${params}`);
        state.lastContextResult = result;
        await loadVaultState();
        setKeeperMood("idea", state.lang === "zh" ? "已构建上下文并记录回执" : "Context built & recorded");
        showToast(state.lang === "zh" ? "已生成上下文并记录 Activity 回执。" : "Context built and recorded.");
      } catch (error) {
        setKeeperMood("shocked", error.message);
        showToast(error.message, true);
      }
    });
  }

  function renderMemory(view) {
    view.appendChild(template("memory"));
    const scopeSelect = document.querySelector("#memory-form select[name=scope]");
    const scopeWrap = document.getElementById("memory-scope-id-wrap");
    scopeSelect.addEventListener("change", () => {
      scopeWrap.hidden = scopeSelect.value === "global";
    });

    document.getElementById("memory-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const kind = String(form.get("scope"));
      const body = { body: String(form.get("body") || "") };
      if (kind !== "global") body.scope = { kind, id: String(form.get("scopeId") || "") };
      try {
        await action("memory", "remember", body);
      } catch (error) {
        showToast(error.message, true);
      }
    });

    const list = document.getElementById("memory-list");
    const records = [...state.data.memory.records].sort((a, b) => {
      const aCand = a.approvalState === "candidate" ? 0 : 1;
      const bCand = b.approvalState === "candidate" ? 0 : 1;
      return aCand - bCand;
    });
    if (!records.length) {
      list.appendChild(empty(state.lang === "zh" ? "还没有长期记忆记录。" : "No memory records yet."));
      return;
    }

    for (const item of records) {
      const isPending = item.approvalState === "candidate";
      const card = el("article", undefined, isPending ? "item-card pending" : "item-card");
      const header = el("header");
      const scopeLabel = item.scope.kind === "global" ? "global" : `${item.scope.kind}:${item.scope.id}`;
      header.appendChild(el("h3", item.body));
      const badgeLabel = isPending
        ? (state.lang === "zh" ? "待你拍板" : "candidate")
        : item.lifecycle !== "active"
          ? (state.lang === "zh" ? "已撤回" : "retired")
          : item.sealState === "sealed"
            ? (state.lang === "zh" ? "已封存" : "sealed")
            : (state.lang === "zh" ? "已盖章 · 可召回" : "confirmed");
      const badgeTone = isPending
        ? "gold"
        : item.lifecycle !== "active"
          ? "red"
          : item.sealState === "sealed"
            ? ""
            : "green";
      header.appendChild(pill(badgeLabel, badgeTone));
      card.appendChild(header);

      const footnoteText = isPending
        ? `未盖章前绝不进入召回 · scope: ${scopeLabel} · memory.sqlite · ${shortId(item.id)}`
        : `scope: ${scopeLabel} · memory.sqlite · ${shortId(item.id)}`;
      card.appendChild(el("p", footnoteText, "card-footnote"));

      const actions = el("div", undefined, "item-actions");
      if (isPending) {
        actions.appendChild(
          button(state.lang === "zh" ? "盖章批准" : "Confirm", "confirm-memory", item.id, "btn-primary-inline"),
        );
      }
      if (item.lifecycle === "active") {
        actions.appendChild(button(state.lang === "zh" ? "修订" : "Revise", "revise-memory", item.id));
        actions.appendChild(
          button(
            item.sealState === "sealed"
              ? (state.lang === "zh" ? "解封" : "Unseal")
              : (state.lang === "zh" ? "封存" : "Seal"),
            item.sealState === "sealed" ? "unseal-memory" : "seal-memory",
            item.id,
          ),
        );
        actions.appendChild(button(state.lang === "zh" ? "撤回" : "Retire", "retire-memory", item.id));
      }
      card.appendChild(actions);
      list.appendChild(card);
    }

    list.addEventListener("click", async (event) => {
      const target = event.target.closest("button[data-action]");
      if (!target) return;
      const id = target.dataset.id;
      try {
        if (target.dataset.action === "revise-memory") {
          const existing = state.data.memory.records.find((x) => x.id === id)?.body || "";
          const body = await openTextModal(state.lang === "zh" ? "修订记忆文本（生成新版本）" : "Replacement memory text", existing);
          if (body) await action("memory", "revise", { memoryId: id, body });
        } else if (target.dataset.action === "confirm-memory") {
          await action("memory", "confirm", { memoryId: id });
        } else if (target.dataset.action === "retire-memory") {
          await action("memory", "retire", { memoryId: id });
          setKeeperMood("sleepy", state.lang === "zh" ? "已移出普通召回" : "Retired from recall");
        } else if (target.dataset.action === "seal-memory") {
          await action("memory", "seal", { memoryId: id });
        } else if (target.dataset.action === "unseal-memory") {
          await action("memory", "unseal", { memoryId: id });
        }
      } catch (error) {
        showToast(error.message, true);
      }
    });
  }

  function renderCurrent(view) {
    view.appendChild(template("current"));
    document.getElementById("current-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const raw = String(form.get("validUntil") || "");
      try {
        await action("current", "add", {
          value: String(form.get("value") || ""),
          ...(raw ? { validUntil: new Date(raw).toISOString() } : {}),
        });
      } catch (error) {
        showToast(error.message, true);
      }
    });

    const list = document.getElementById("current-list");
    const records = state.data.current;
    if (!records.length) {
      list.appendChild(empty(state.lang === "zh" ? "暂无近期状态票据。" : "No current facts yet."));
      return;
    }

    for (const item of records) {
      const card = el("article", undefined, "item-card ticket-card");
      const header = el("header");
      header.appendChild(el("h3", item.value));
      header.appendChild(
        pill(
          item.activeNow
            ? (state.lang === "zh" ? "生效中" : "active")
            : (state.lang === "zh" ? "已停用" : item.lifecycle),
          item.activeNow ? "green" : "",
        ),
      );
      card.appendChild(header);
      const expiryLabel = item.validUntil
        ? `${state.lang === "zh" ? "有效期至" : "until"} ${shortDate(item.validUntil)}`
        : (state.lang === "zh" ? "长期生效" : "no expiry");
      card.appendChild(el("p", `current.sqlite · ${expiryLabel} · ${shortId(item.id)}`, "card-footnote"));
      if (item.lifecycle === "active") {
        card
          .appendChild(el("div", undefined, "item-actions"))
          .appendChild(button(state.lang === "zh" ? "停用" : "Deactivate", "deactivate-current", item.id));
      }
      list.appendChild(card);
    }

    list.addEventListener("click", async (event) => {
      const target = event.target.closest("button[data-action]");
      if (!target) return;
      try {
        await action("current", "deactivate", { currentId: target.dataset.id });
      } catch (error) {
        showToast(error.message, true);
      }
    });
  }

  function renderProjects(view) {
    view.appendChild(template("projects"));
    document.getElementById("project-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      try {
        await action("projects", "create", {
          projectId: String(form.get("projectId") || ""),
          name: String(form.get("name") || ""),
        });
      } catch (error) {
        showToast(error.message, true);
      }
    });

    const list = document.getElementById("project-list");
    if (!state.data.projects.length) {
      list.appendChild(empty(state.lang === "zh" ? "暂无项目。" : "No projects yet."));
      return;
    }

    for (const item of state.data.projects) {
      const card = el("article", undefined, "item-card");
      const header = el("header");
      header.appendChild(el("h3", item.name));
      header.appendChild(
        pill(
          item.status === "active"
            ? (state.lang === "zh" ? "活跃项目" : "active")
            : (state.lang === "zh" ? "已归档" : item.status),
          item.status === "active" ? "green" : "",
        ),
      );
      card.appendChild(header);
      card.appendChild(
        el(
          "p",
          `scope: project:${item.projectId} · ${state.lang === "zh" ? "更新于" : "updated"} ${shortDate(item.updatedAt)}`,
          "card-footnote",
        ),
      );
      const actions = el("div", undefined, "item-actions");
      actions.appendChild(button(state.lang === "zh" ? "重命名" : "Rename", "rename-project", item.projectId));
      actions.appendChild(
        button(
          item.status === "active"
            ? (state.lang === "zh" ? "归档" : "Archive")
            : (state.lang === "zh" ? "重新打开" : "Reopen"),
          item.status === "active" ? "archive-project" : "reopen-project",
          item.projectId,
        ),
      );
      card.appendChild(actions);
      list.appendChild(card);
    }

    list.addEventListener("click", async (event) => {
      const target = event.target.closest("button[data-action]");
      if (!target) return;
      try {
        if (target.dataset.action === "rename-project") {
          const existing = state.data.projects.find((x) => x.projectId === target.dataset.id)?.name || "";
          const name = await openTextModal(state.lang === "zh" ? "重命名项目" : "Project name", existing);
          if (name) await action("projects", "rename", { projectId: target.dataset.id, name });
        } else {
          await action("projects", target.dataset.action.replace("-project", ""), { projectId: target.dataset.id });
        }
      } catch (error) {
        showToast(error.message, true);
      }
    });
  }

  function renderInterests(view) {
    view.appendChild(template("interests"));
    document.getElementById("interest-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      try {
        await action("interests", "follow", {
          topic: String(form.get("topic") || ""),
          nextQuestion: String(form.get("nextQuestion") || ""),
        });
      } catch (error) {
        showToast(error.message, true);
      }
    });

    const list = document.getElementById("interest-list");
    if (!state.data.interests.length) {
      list.appendChild(empty(state.lang === "zh" ? "还没有追踪中的兴趣主题。" : "No interests yet."));
      return;
    }

    for (const item of state.data.interests) {
      const card = el("article", undefined, "item-card");
      const header = el("header");
      header.appendChild(el("h3", item.topic));
      const intrLabel =
        item.status === "active"
          ? (state.lang === "zh" ? "追踪中" : "active")
          : item.status === "paused"
            ? (state.lang === "zh" ? "已暂停" : "paused")
            : (state.lang === "zh" ? "已放弃" : "abandoned");
      header.appendChild(pill(intrLabel, item.status === "active" ? "green" : item.status === "abandoned" ? "red" : ""));
      card.appendChild(header);
      if (item.nextQuestion) card.appendChild(el("p", item.nextQuestion));
      const originLabel = item.origin?.kind === "system_wake" ? "Agora 自动发现" : "主动关注";
      card.appendChild(el("p", `interests.sqlite · ${originLabel} · ${shortId(item.id)}`, "card-footnote"));
      const actions = el("div", undefined, "item-actions");
      if (item.status === "active") actions.appendChild(button(state.lang === "zh" ? "暂停" : "Pause", "pause-interest", item.id));
      if (item.status === "paused") actions.appendChild(button(state.lang === "zh" ? "恢复" : "Resume", "resume-interest", item.id));
      if (item.status !== "abandoned") actions.appendChild(button(state.lang === "zh" ? "放弃" : "Abandon", "abandon-interest", item.id));
      card.appendChild(actions);
      list.appendChild(card);
    }

    list.addEventListener("click", async (event) => {
      const target = event.target.closest("button[data-action]");
      if (!target) return;
      try {
        await action("interests", target.dataset.action.replace("-interest", ""), { interestId: target.dataset.id });
      } catch (error) {
        showToast(error.message, true);
      }
    });
  }

  function renderTimeline(view) {
    view.appendChild(template("timeline"));
    document.getElementById("episode-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      try {
        await action("episodes", "add", {
          title: String(form.get("title") || ""),
          summary: String(form.get("summary") || ""),
        });
      } catch (error) {
        showToast(error.message, true);
      }
    });

    const list = document.getElementById("episode-list");
    if (!state.data.episodes.length) {
      list.appendChild(empty(state.lang === "zh" ? "暂无时间线记录。" : "No timeline entries yet."));
      return;
    }

    for (const item of state.data.episodes) {
      const card = el("article", undefined, "item-card");
      const header = el("header");
      header.appendChild(el("h3", item.title));
      header.appendChild(
        pill(
          item.authority === "owner" ? (state.lang === "zh" ? "Owner 订正" : "owner") : item.authority,
          item.authority === "owner" ? "green" : "gold",
        ),
      );
      card.appendChild(header);
      card.appendChild(el("p", item.summary));
      const epScope = item.scope?.kind === "project" ? `project:${item.scope.id}` : "global";
      card.appendChild(
        el("p", `episodes.sqlite · ${shortDate(item.startedAt)} · ${epScope} · ${shortId(item.episodeId)}`, "card-footnote"),
      );
      const actions = el("div", undefined, "item-actions");
      if (item.lifecycle === "active") {
        actions.appendChild(button(state.lang === "zh" ? "订正摘要" : "Correct", "correct-episode", item.episodeId));
        actions.appendChild(button(state.lang === "zh" ? "归档撤回" : "Retire", "retire-episode", item.episodeId));
      }
      card.appendChild(actions);
      list.appendChild(card);
    }

    list.addEventListener("click", async (event) => {
      const target = event.target.closest("button[data-action]");
      if (!target) return;
      try {
        if (target.dataset.action === "correct-episode") {
          const existing = state.data.episodes.find((x) => x.episodeId === target.dataset.id)?.summary || "";
          const summary = await openTextModal(state.lang === "zh" ? "订正 Episode 摘要（升级为 Owner 权威）" : "Corrected summary", existing);
          if (summary) await action("episodes", "correct", { episodeId: target.dataset.id, summary });
        } else {
          await action("episodes", "retire", { episodeId: target.dataset.id });
        }
      } catch (error) {
        showToast(error.message, true);
      }
    });
  }

  function renderContinuity(view) {
    view.appendChild(template("continuity"));

    const journalList = document.getElementById("journal-list");
    const journals = state.data.continuity?.journals || [];
    for (const j of journals) {
      const card = el("article", undefined, "item-card");
      const header = el("header");
      header.appendChild(el("h3", `Daily Journal · ${j.journalDate || j.date || "Recent"}`));
      header.appendChild(pill("evidence-backed", "green"));
      card.appendChild(header);
      if (j.summary || j.body) card.appendChild(el("p", j.summary || j.body));
      journalList.appendChild(card);
    }

    const list = document.getElementById("continuity-list");
    const entries = state.data.continuity?.activities || [];
    if (!entries.length) {
      list.appendChild(empty(state.lang === "zh" ? "暂无 Activity 回执。" : "No activity receipts yet."));
      return;
    }

    for (const item of entries) {
      const card = el("article", undefined, "item-card");
      const header = el("header");
      header.appendChild(el("h3", item.source || "Activity receipt"));
      header.appendChild(pill(item.lifecycle?.hidden ? "hidden" : "visible", item.lifecycle?.hidden ? "" : "green"));
      card.appendChild(header);
      card.appendChild(meta([item.activityId, item.occurredAt, item.scope?.kind || "global"]));
      if (item.note) card.appendChild(el("p", item.note));
      const actions = el("div", undefined, "item-actions");
      actions.appendChild(
        button(
          item.lifecycle?.hidden ? (state.lang === "zh" ? "恢复显示" : "Restore") : (state.lang === "zh" ? "隐藏" : "Hide"),
          item.lifecycle?.hidden ? "restore-activity" : "hide-activity",
          item.activityId,
        ),
      );
      card.appendChild(actions);
      list.appendChild(card);
    }

    list.addEventListener("click", async (event) => {
      const target = event.target.closest("button[data-action]");
      if (!target) return;
      try {
        await action("continuity", target.dataset.action.replace("-activity", ""), { activityId: target.dataset.id });
      } catch (error) {
        showToast(error.message, true);
      }
    });
  }

  function renderBackup(view) {
    view.appendChild(template("backup"));
    document.getElementById("backup-create").addEventListener("click", async () => {
      try {
        const result = await action("backup", "create");
        const panel = document.getElementById("backup-result");
        panel.hidden = false;
        panel.replaceChildren();
        panel.appendChild(el("h3", state.lang === "zh" ? "整库协同备份校验通过" : "Verified vault backup created"));
        panel.appendChild(el("pre", JSON.stringify(result.result ?? result, null, 2), "code-pre"));
      } catch (error) {
        showToast(error.message, true);
      }
    });
  }

  function renderConsole() {
    const view = document.getElementById("view");
    const title = document.getElementById("page-title");
    const consoleTitles = state.lang === "zh"
      ? {
          overview: "一点会记住东西的小生命。",
          memory: "留下你真正认可的事实。",
          current: "只在此刻成立的近期状态。",
          projects: "为你正在创造的世界命名。",
          interests: "让好奇心带着证据延展。",
          timeline: "把时间线经历和永久事实分开。",
          continuity: "看见每次跨端上下文流动。",
          backup: "留一份哈希校验过的完整拷贝。",
        }
      : {
          overview: "A little thing that remembers.",
          memory: "Keep what matters.",
          current: "What is true for now.",
          projects: "Name the worlds you work in.",
          interests: "Let curiosity keep a thread.",
          timeline: "Keep experience separate from fact.",
          continuity: "See how context moved.",
          backup: "Keep a verified copy.",
        };

    view.replaceChildren();
    title.textContent = consoleTitles[state.active] || consoleTitles.overview;
    document.querySelectorAll("[data-nav]").forEach((node) => {
      node.classList.toggle("active", node.dataset.nav === state.active);
    });

    const renderers = {
      overview: renderOverview,
      memory: renderMemory,
      current: renderCurrent,
      projects: renderProjects,
      interests: renderInterests,
      timeline: renderTimeline,
      continuity: renderContinuity,
      backup: renderBackup,
    };
    (renderers[state.active] || renderOverview)(view);
    applyTranslationsToContainer(view);
    updateSidebarBadges();
  }

  /* ========================================================================
     BOOT & EVENTS
     ======================================================================== */

  async function loadVaultState() {
    const payload = await request("/api/state");
    state.data = payload;
    state.connected = true;
    const asOf = document.getElementById("as-of");
    if (asOf) asOf.textContent = `as of ${payload.asOf}`;
    updateConnectionBadge();
    updateSidebarBadges();
    if (state.mode === "console") renderConsole();
  }

  async function boot() {
    applyTranslations();
    updateSidebarBadges();
    try {
      const session = await request("/api/session");
      state.token = session.token;
      await loadVaultState();
    } catch {
      state.connected = false;
      updateConnectionBadge();
      const asOf = document.getElementById("as-of");
      if (asOf) asOf.textContent = "preview snapshot";
      if (state.mode === "console") renderConsole();
    }
  }

  function bindEvents() {
    document.getElementById("lang-toggle").addEventListener("click", () => {
      state.lang = state.lang === "zh" ? "en" : "zh";
      localStorage.setItem(STORAGE_LANG, state.lang);
      applyTranslations();
    });

    document.getElementById("theme-toggle").addEventListener("click", () => {
      state.theme = state.theme === "light" ? "dark" : "light";
      localStorage.setItem(STORAGE_THEME, state.theme);
      applyTheme();
    });

    document.getElementById("mode-showcase").addEventListener("click", () => setMode("showcase"));
    document.getElementById("mode-console").addEventListener("click", () => setMode("console"));
    document.getElementById("brand-home").addEventListener("click", () => setMode("showcase"));
    document.getElementById("jump-console").addEventListener("click", () => setMode("console", "overview"));
    document.getElementById("open-console-bottom").addEventListener("click", () => setMode("console", "overview"));
    document.getElementById("back-to-showcase").addEventListener("click", () => setMode("showcase"));

    document.getElementById("jump-relay").addEventListener("click", () => {
      document.getElementById("sec-relay").scrollIntoView({ behavior: "smooth" });
    });

    document.getElementById("poster-mote-btn").addEventListener("click", () => {
      state.posterMoodIdx = (state.posterMoodIdx + 1) % POSTER_MOODS.length;
      const mood = POSTER_MOODS[state.posterMoodIdx];
      document.getElementById("poster-mote-img").src = `./assets/mascot/mote-${mood}.svg`;
    });

    document.querySelectorAll("#relay-pills .step-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        clearAutoRelay();
        setRelayStep(Number(btn.dataset.step));
      });
    });

    document.getElementById("btn-propose").addEventListener("click", () => {
      clearAutoRelay();
      setRelayStep(1);
    });
    document.getElementById("btn-stamp").addEventListener("click", () => {
      clearAutoRelay();
      setRelayStep(2);
    });
    document.getElementById("btn-revoke").addEventListener("click", () => {
      clearAutoRelay();
      setRelayStep(3);
    });
    document.getElementById("relay-input").addEventListener("input", () => setRelayStep(state.relayStep));

    document.getElementById("auto-relay-btn").addEventListener("click", () => {
      if (state.autoTimers.length > 0) {
        clearAutoRelay();
        return;
      }
      clearAutoRelay();
      setRelayStep(0);
      document.getElementById("auto-relay-btn").textContent = t("relay.autoplayStop");
      state.autoTimers = [
        window.setTimeout(() => setRelayStep(1), 650),
        window.setTimeout(() => setRelayStep(2), 2600),
        window.setTimeout(() => setRelayStep(3), 5600),
        window.setTimeout(() => clearAutoRelay(), 7800),
      ];
    });

    document.getElementById("handoff-write-real").addEventListener("click", async () => {
      const textValue = document.getElementById("relay-input").value.trim();
      if (!textValue) return;
      try {
        await action("memory", "remember", {
          body: textValue,
          scope: { kind: "global" },
        });
      } catch (error) {
        showToast(error.message, true);
      }
    });

    document.querySelectorAll("#day-pills .step-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        clearAutoDay();
        setDayStep(Number(btn.dataset.dayStep));
      });
    });

    document.getElementById("auto-day-btn").addEventListener("click", () => {
      if (state.dayAutoTimers.length > 0) {
        clearAutoDay();
        return;
      }
      clearAutoDay();
      setDayStep(0);
      document.getElementById("auto-day-btn").textContent = t("day.autoplayStop");
      state.dayAutoTimers = [
        window.setTimeout(() => setDayStep(1), 2200),
        window.setTimeout(() => setDayStep(2), 4400),
        window.setTimeout(() => setDayStep(3), 6600),
        window.setTimeout(() => setDayStep(4), 8800),
        window.setTimeout(() => setDayStep(5), 11000),
        window.setTimeout(() => setDayStep(6), 13200),
        window.setTimeout(() => clearAutoDay(), 15600),
      ];
    });

    document.getElementById("day-open-import-btn").addEventListener("click", () => {
      setMode("console", "overview");
      openImportModal(true);
    });

    document.getElementById("open-import-btn").addEventListener("click", () => openImportModal(true));

    document.getElementById("load-xiaou-sample").addEventListener("click", () => {
      const input = document.getElementById("import-json-input");
      if (input) {
        input.value = JSON.stringify(buildXiaoUSampleJson(), null, 2);
        updateImportPreview();
      }
    });

    document.getElementById("import-json-input").addEventListener("input", updateImportPreview);

    document.getElementById("import-file-input").addEventListener("change", async (event) => {
      const file = event.target.files?.[0];
      if (!file) return;
      const input = document.getElementById("import-json-input");
      if (input) {
        input.value = await file.text();
        updateImportPreview();
      }
      event.target.value = "";
    });

    document.getElementById("import-cancel").addEventListener("click", () => {
      document.getElementById("import-modal-backdrop").hidden = true;
    });

    document.getElementById("import-modal-backdrop").addEventListener("click", (event) => {
      if (event.target.id === "import-modal-backdrop") {
        document.getElementById("import-modal-backdrop").hidden = true;
      }
    });

    document.getElementById("import-confirm").addEventListener("click", () => {
      runJsonImport();
    });

    document.getElementById("copy-cli").addEventListener("click", async () => {
      const cmd = document.getElementById("cli-command-text").textContent;
      try {
        await navigator.clipboard.writeText(cmd);
        showToast(state.lang === "zh" ? `已复制命令：${cmd}` : `Copied: ${cmd}`);
      } catch {
        showToast(cmd);
      }
    });

    document.querySelectorAll("[data-nav]").forEach((node) => {
      node.addEventListener("click", () => {
        state.active = node.dataset.nav;
        setMode("console", state.active);
      });
    });

    document.getElementById("refresh").addEventListener("click", () => {
      loadVaultState().catch((error) => showToast(error.message, true));
    });

    window.addEventListener("hashchange", () => {
      const hash = location.hash.slice(1);
      if (CONSOLE_SECTIONS.has(hash)) {
        setMode("console", hash);
      }
    });
  }

  const initialHash = location.hash.slice(1);
  if (CONSOLE_SECTIONS.has(initialHash)) {
    state.mode = "console";
    state.active = initialHash;
    document.body.dataset.mode = "console";
    document.getElementById("view-showcase").classList.add("hidden");
    document.getElementById("view-console").classList.remove("hidden");
  }

  bindEvents();
  boot();
})();
