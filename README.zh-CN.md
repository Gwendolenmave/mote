<p align="center">
  <img src="./web/assets/wordmarks/mote-wordmark-classical.svg" alt="Mote" width="420" />
</p>

<p align="center"><strong>所有 AI，都是我的 AI。</strong></p>
<p align="center"><em>Your AI changes. You remain.</em></p>
<p align="center">一个本地优先、由用户自己持有的 AI 连续性层：模型可以换，你不必从头开始。</p>

<p align="center">
  <a href="./README.md">English</a>
  ·
  <a href="https://gwendolenmave.github.io/mote/">产品展示</a>
  ·
  <a href="./docs/architecture.md">架构</a>
  ·
  <a href="./docs/authority-model.md">Authority model</a>
</p>

<p align="center">
  <a href="https://github.com/Gwendolenmave/mote/actions/workflows/mote-ci.yml"><img alt="CI" src="https://github.com/Gwendolenmave/mote/actions/workflows/mote-ci.yml/badge.svg" /></a>
  <img alt="Node.js 22.22.1" src="https://img.shields.io/badge/Node.js-22.22.1-2F2922?style=flat-square&logo=node.js&logoColor=white" />
  <img alt="Local-first" src="https://img.shields.io/badge/local--first-user--owned-7E8467?style=flat-square" />
  <img alt="License" src="https://img.shields.io/badge/license-PolyForm%20NC%201.0.0-B8744F?style=flat-square" />
</p>

---

大多数 AI 产品把“认识你”这件事，锁在产生它的产品里。

换一个模型、换一个客户端、重新开一段会话，你又要重新解释自己：你正在做什么、做到哪一步、喜欢什么、之前为什么这样决定。

**Mote 把这段连续性从模型里拿了出来。**

Memory、Current、Projects、Interests、Episodes、Continuity，以及你逐渐形成的工作方式，都保存在用户自己持有的本地 Vault 里。不同 AI 可以读取同一份经过边界控制的上下文，但不会因此拥有这些状态。

Mote 不是另一个聊天机器人。

它是让聊天机器人可以更换，而**你不用重新开始**的那一层。

## 认识一下小 U

<img align="right" src="./web/assets/mascot/mote-curious.svg" alt="好奇的小毛球" width="112" />

我们的旗舰展示页没有先列一排功能，而是让小 U 真正过完一天。下面就是那一天：从迁入旧 AI 的过去，到晚上睡着后仍在继续的生命周期。

在 **Day 1 · 22:00**，小 U 从小 A 迁到 Mote，把旧 AI 导出的 JSON 带进来：已经确认的偏好、项目、兴趣，以及周/月摘要都可以落进自己的本地 Vault。旧 AI 还顺手猜了一句——“小 U 可能正在准备考研”。

Mote **不会因为这句话听起来合理，就把它偷偷改写成事实。**

> **Confirmed：** 小 U 喜欢 Steam 独立游戏、关注 AI / 开源新闻，有 OS / C / 饮食三个独立项目；对芒果和海鲜过敏，咖啡固定无糖冰美式。  
> **Candidate：** “小 U 可能正在准备考研。”  
> **Authority：** 没有主人确认，这条猜想就一直留在待审区，不进入普通召回。

### 和前端旗舰 Demo 完全同一套「小 U 的一天」

| 时间 | 展示里真正发生的事 | Mote 延续了什么 |
| --- | --- | --- |
| **Day 1 · 22:00** | **旧 AI JSON 导入。** 3 条 confirmed facts、3 个 projects、3 个 interests，加上周/月摘要一起迁入。 | 已确认内容落进本地 Vault；“考研猜想”被 Candidate Gate 拦住。 |
| **Day 2 · 08:30** | **Lifecycle 自唤醒。** 教学楼转角的无糖冰美式第二杯半价。 | Mote 同时召回咖啡偏好和芒果过敏红线，因此自动排除季节限定芒果拿铁。 |
| **Day 2 · 10:00** | **操作系统课严格按项目隔离。** Client B 只进入 `project:os-lab`。 | 只加载 POSIX 线程规范和昨晚的死锁 Episode；C 语言作业、Steam 和饮食记录都不串进来。 |
| **Day 2 · 12:15** | **中午去二食堂。** 小 U 问什么能吃、又不踩雷。 | `Memory` 提供长期海鲜/芒果过敏规则，`Current` 再叠加“本周少蔬果、补维 C”这条会自动到期的近期状态。 |
| **Day 2 · 15:30** | **Lifecycle + Agora 主动探索。** Mote 找到附近的 Local-First AI 黑客松。 | 推荐来自 AI/开源兴趣与 SQLite 连续性项目；报名截止时间作为有来源绑定的 Reading Note 保存，而不是污染长期 Memory。 |
| **Day 2 · 20:30** | **科技 / Steam 新闻 × 旧经历召回。** 晚间 Brief 出现嵌入式 SQLite 锁拆分文章和独立游戏 Demo。 | Timeline Recall 把 SQLite 文章和昨晚 `os-lab` 的锁竞争排查 Episode 接起来，而不是只说一句“猜你喜欢”。 |
| **Day 2 · 23:30** | **Daily Journal + Vault 完整性。** 小 U 睡觉了。 | 五通道真实账本生成今晚 Journal；未确认的“考研猜想”继续隔离；本地用户所有的 SQLite authorities 完成校验并做旁路备份。 |

<img align="right" src="./web/assets/mascot/mote-idea.svg" alt="想到东西的小毛球" width="110" />

重点不是 Mote 多攒了多少关于小 U 的零碎资料。

重点是：**新的经历有一个持久、分域、由用户自己持有的地方可以落下**，而下一位 AI 可以接着走，却不能凭空继承它从未获得的 authority。

```mermaid
flowchart LR
    I[导入过去] --> M[Memory / Current / Projects]
    M --> R[有边界的召回]
    R --> L[Lifecycle]
    L --> G[Agora / 主动探索]
    G --> E[Episodes / Evidence]
    E --> J[Journal / Continuity]
    J --> M
```

这就是展示页背后的循环：

**把过去带来 → 只召回此刻该出现的东西 → 在值得的时候自己醒来 → 带着证据去探索 → 把新经历和旧上下文接起来 → 再把今天变成明天的连续性**

---

## Mote 到底在保存什么

Mote 故意没有把所有东西都塞进一个叫“memory”的大表里。

因为不同种类的事实，应该有不同的 authority 和生命周期。

| 层 | Durable authority | 它负责什么 |
| --- | --- | --- |
| Memory | `memory.sqlite` | 长期事实/偏好；带 provenance、scope、visibility、lifecycle、owner/policy authority 和 recall governance。 |
| Current | `current.sqlite` | “此刻什么是真的”；支持明确的时间边界、未来替换和取消。 |
| Projects | `projects.sqlite` | 持续进行中的事情；rename / archive / reopen 都保留 append-only 历史。 |
| Interests | `interests.sqlite` | 用户关心什么，以及 evidence-bound 的阅读与探索历史。 |
| Episodes | `episodes.sqlite` | 一段段经历；模型 projection 与 owner correction 明确分开。 |
| Continuity | `continuity.sqlite` | Activity、Daily Journal、recent/week/month continuity。 |
| Evidence | `evidence.sqlite` | Trusted completed turns 和 Context Receipts；它是来源证据，不是 semantic truth。 |
| Work Learning | `learning.sqlite` | Briefs、已批准 Skills、Taste、Agency、evals 和可恢复的 Reflection receipts。 |

Scheduler、Delivery、Memory maintenance、Episode production、Journal production 等控制面数据库则继续和这些用户语义/证据 authority 分开。

### AI 可以提议，不能自己给自己盖章

模型说得再自信，也不会因此自动变成 durable truth。

- automatic Memory 没有 owner policy 时只能是 **candidate**；
- model Episode summary 只是 **projection authority**，不能覆盖 owner correction；
- Reflection 可以提出 Skill / Taste / Memory 更新，但不能自己 approve；
- semantic publication 前会重新校验 source evidence；
- crash/retry 依赖 durable receipt 恢复，而不是祈祷“模型第二次还会说同一句话”。

这条边界，是 Mote 的核心。

---

## 同一个人，不同的 AI

```mermaid
flowchart TB
    U[User] --> V[(Local Mote vault)]

    V --> MEM[Memory]
    V --> CUR[Current]
    V --> PROJ[Projects]
    V --> INT[Interests]
    V --> EP[Episodes]
    V --> CON[Continuity]
    V --> EV[Trusted Evidence]
    V --> LEARN[Work Learning]

    MEM --> R[Bounded recall / Context Receipt]
    CUR --> R
    PROJ --> R
    INT --> R
    EP --> R
    CON --> R

    R --> A[AI client A]
    R --> B[AI client B]
    R --> C[AI client C]

    A -. 可替换 .-> B
    B -. 可替换 .-> C
```

AI 客户端可以替换，Vault 不跟着消失。

Mote 通过 CLI / MCP 暴露有界上下文，并把普通模型工具和 trusted write path 分开。附带的 owner console 只监听本机 loopback，读取的仍然是同一套 authority，不会再创造第二份“真相”。

---

## 它现在能做什么

<img align="right" src="./web/assets/mascot/mote-thinking.svg" alt="思考中的小毛球" width="106" />

### 跨模型连续性

两个独立客户端可以从同一个 Vault 得到 byte-equivalent 的用户上下文。临时 persona mode 只改变 prompt composition，不会改掉底下的 Memory / Project。

### 有 provenance 的 Memory，而不是“模型觉得”

Memory 有 evidence、grounding、scope、visibility、lifecycle、owner confirmation、policy activation、duplicate handling、curation receipts，以及可选的 calibrated hybrid semantic recall。

### 不会随着聊天窗口消失的 Projects

Project 是 durable entity，不是聊天标题。它可以 rename、archive、reopen、作为 recall scope，并在换 AI 之后接着推进。

### Interest exploration / Agora

Mote 可以维护用户兴趣，读取有界公开证据，记得自己已经探索过什么，并在下一次合适的 wake 继续寻找。可选 SearXNG 提供 provider-neutral 的 web discovery。

### 不需要 user turn 的 Lifecycle

Runtime Host 可以托管 Memory maintenance、Episode production、Interest exploration、General Wake、durable Delivery、Daily Journal、long Continuity，以及可选的 Work Learning。每条 lane 都有自己的 recovery 语义，不存在一个神奇万能的“agent loop database”。

### Daily Journal 与 long Continuity

一天可以从经过 qualification 的 Activity、Episodes、Interactions、Interests 等 lane 重建。Journal 和 week/month Continuity 始终保留 source manifest，是 derived view，不会偷偷升格成 Memory。

### Work Learning

Mote 还可以记住：**你喜欢事情怎么被做好。**

- **Briefs** 保存任务目标、完成标准、失败尝试、结果和决策；
- **Skills** 是可复用流程，owner 明确批准前不会生效；
- **Taste** 保存真实喜欢/讨厌的例子，以及 owner-approved 的 always / never / the bar；
- **Agency** 记录 Agent 哪些事可以自己决定，哪些必须回来问；
- **Evals** 记录 repeatability、quality、latency、cost 和独立 judge evidence；
- **Reflection** 从 trusted evidence 生成 proposal，然后回到正确的 authority 路径等待批准。

---

## 运行起来

### 环境

- Node.js **22.22.1**（见 `.nvmrc`）
- npm
- SQLite 使用 Node 自带的 `node:sqlite`

### 1. 安装并跑完整验收

```bash
git clone https://github.com/Gwendolenmave/mote.git
cd mote
npm ci
npm test
```

### 2. 建一个本地 Vault

```bash
npm run mote -- init --vault ./.mote
npm run mote -- doctor --vault ./.mote
```

### 3. 打开 owner console

```bash
npm run mote:web -- --vault ./.mote
```

Mote 会打印类似 `http://127.0.0.1:3210/` 的本机地址。Console 可以查看 Memory、Current、Projects、Interests、Timeline、Continuity、Learning 和 backup；它只是现有 authority 的展示/治理层，不会另建一套状态。

同一份 `web/` 也是旗舰静态展示页。没有本地 API 时，它会退回已经设计好的 demo story，而不是假装自己连上了真实 Vault。

### 4. 接一个 AI

provider-neutral MCP surface 可以直接从同一个 Vault 提供有界 context：

```bash
npm run mote:mcp -- --project personal-ai
```

也可以让产品 CLI 为某个客户端生成配置 / trusted-turn bridge：

```bash
npm run mote -- client add my-agent --vault ./.mote
```

如果客户端只应该读 context，不应该拥有 trusted completion bridge，加 `--context-only`。

### 5. 再决定要不要开自治 lane

`mote init` 会生成 versioned `mote.config.json`。Provider route 和 autonomy switch 都按 lane 配置。配置完成后：

```bash
npm run mote -- start --vault ./.mote
npm run mote -- status --vault ./.mote
```

同一个 Vault 同一时间只允许一个 canonical runtime owner；stale lock 会经过保守判定后恢复。

---

## Portability 与恢复

连续性只有在故障以后还在，才算真的属于你。

Mote 的 coordinated vault backup 会一起保存 core semantic authorities、Trusted Interaction evidence 和 Work Learning authority。任何参与 authority 在 snapshot 期间发生变化，整份 backup 都会拒绝发布；restore 会在真正落盘前检查 bytes、SQLite integrity、schema 和 authority digest。

```bash
npm run mote -- backup --to ../mote-backup --vault ./.mote
npm run mote -- restore --from ../mote-backup --to ../restored-mote
```

无法直接连接 Mote 的客户端还可以拿到 hashed portable brain：有界 context + owner-approved work assets。它是 portability view，不会成为新的 authority。

Mote 同时保留 Delos 早期 Memory、Current、Interests/Agora、Episodes、Continuity 的 read-only migration path。迁移的原则不是“尽量猜对”，而是保留 provenance，把不确定的东西 quarantine，而不是擅自升级成事实。

---

## 设计原则

<p align="center">
  <img src="./web/assets/mascot/mote-sleepy.svg" alt="困困的小毛球" width="96" />
  &nbsp;&nbsp;&nbsp;
  <img src="./web/assets/mascot/mote-bloom.svg" alt="开花的小毛球" width="96" />
</p>

Mote 在危险的地方故意很无聊：

- **local-first**，而不是 hosted-by-default；
- **用户自己持有 durable state**，而不是依赖 provider thread history；
- **事实和推断分开**；
- **owner authority 和 model suggestion 分开**；
- 用 **bounded context**，而不是每次把整个人生塞进 prompt；
- 把 restart / ACK-loss recovery 当成产品行为；
- 能 provider-neutral 的地方尽量不把自己绑死在单一模型上。

但表面可以不那么无聊：暖纸、陶土、月桂、一只小毛球，以及很轻的希腊材料记忆。它应该像一个长期住得下去的地方，而不是一个密密麻麻的管理后台。

---

## 仓库地图

| 路径 | 从这里看什么 |
| --- | --- |
| `core/domain/` | durable schema 与 authority vocabulary |
| `core/services/` | recall、Memory maintenance、Episodes、Journal、Continuity、Work Learning |
| `adapters/` | SQLite stores、provider adapters、runtime、migration |
| `personas/arti/` | 可替换的示例 persona + manual modes |
| `web/` | 旗舰展示页与本地 owner console 前端 |
| `docs/architecture.md` | 系统边界 |
| `docs/authority-model.md` | 谁可以把什么变成 durable truth |
| `docs/lifecycle.md` | autonomy lane 与 recovery |
| `docs/learning-loop.md` | Brief / Skill / Taste / Agency / eval |
| `docs/recovery.md` | crash、retry、backup、restore |
| `docs/migration-from-delos.md` | read-only legacy migration |
| `docs/release.md` | 干净 public snapshot 的发布闸门 |

如果你想审它，而不是参观它，直接看 [`docs/review-guide.md`](./docs/review-guide.md)。

---

## 当前边界

Mote v0.1 是本地产品，不是 hosted sync service。

现在明确没有假装已经解决的东西：

- hosted / cross-device synchronization；
- verifier-bound automatic entity identity proposal；
- 适用于任意 embedding contract 的万能 semantic threshold preset。

这些是公开边界，不是偷偷藏起来的“其实还没做”。

---

## License

Mote 以 [PolyForm Noncommercial 1.0.0](./LICENSE.md) **source-available** 发布，不宣称是 OSI open source。

`web/assets/` 的视觉素材来源见 [asset provenance](./web/assets/PROVENANCE.md)。

---

## Credits

<p align="center">
  <img src="./web/assets/mascot/mote-happy.svg" alt="开心的小毛球" width="92" />
</p>

<p align="center"><strong>Created by Gwendolen with AmeliaGPT and AmeliaGemini</strong></p>
