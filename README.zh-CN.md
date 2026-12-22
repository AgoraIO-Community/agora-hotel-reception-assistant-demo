# Agora 酒店前台助手演示

[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md)

> **Conversational AI v3：** 此分支通过 `agora-agents` 3 使用 Agora Conversational AI v3 API。之前的 v2 Engine 版本保留在 [`v2` 分支](https://github.com/AgoraIO-Community/agora-hotel-reception-assistant-demo/tree/v2)。

本文仅翻译文档；应用界面和语音对话仍使用英语。请使用下方英文示例试说，中文仅供理解。

基于 Agora 和 Next.js 的酒店前台语音 AI 演示。了解一家虚构的波士顿酒店、比较房型，并体验模拟预订对话。

**[在线体验 →](https://agora-hotel-reception-assistant-dem.vercel.app/?utm_source=github&utm_medium=referral&utm_campaign=recipes_top10&utm_content=readme_live_demo_v1)**

**[在 Agora Recipes 探索更多语音 AI 演示 →](https://recipes.agora.io/topics/popular-use-cases?utm_source=github&utm_medium=referral&utm_campaign=recipes_top10&utm_content=readme_topics_v1#recipes)**

[![Agora](https://img.shields.io/badge/Voice_AI-Agora-099DFD)](https://www.agora.io/en/products/conversational-ai-engine/)
[![Next.js](https://img.shields.io/badge/Next.js-black?logo=nextdotjs&logoColor=white)](https://nextjs.org/docs)
[![MIT License](https://img.shields.io/badge/License-MIT-green)](LICENSE)

[功能](#features) · [技术栈](#tech-stack) · [本地运行](#run-locally) · [部署到 Vercel](#deploy-to-vercel) · [使用流程](#how-it-works) · [定制](#customize) · [常见问题](#faq) · [更多](#more)

<a id="what-you-can-do"></a>

<a id="features"></a>

## 功能

- **房型卡片：** 选择日期和入住人数，点击 **Review quote** 查询房态。手机通话时可切换房型、报价或回执标签页。在同一浏览器中点击 **Find a reservation** 并输入预订号即可查单。
- **酒店咨询：** 询问入住、早餐、房型、床型及预设酒店政策。
- **房型比较：** 讨论入住人数及分床、家庭房等偏好。
- **模拟住宿：** 选择日期，在确认前核对示例房费、税费和总额。
- **修改计划：** 在对话中调整日期或房型并获取更新后的摘要。
- **语音与转写：** 通过语音和实时文字跟随前台对话。
- **意见反馈：** 通话结束后告诉我们体验如何、你想做什么。如果这不是你的场景，点击开始按钮下方的 **Don't see your use case?**。自托管时，在 `lib/submit-feedback.ts` 中配置提交方式即可收集反馈。

<a id="tech-stack"></a>

## 技术栈

- **前端：**  Next.js、React、TypeScript。
- **语音 AI：**  Agora Conversational AI、Agents SDK、RTC、RTM。
- **模型：**  Deepgram STT、OpenAI LLM、MiniMax TTS。

<a id="quick-start"></a>

<a id="run-it"></a>

<a id="try-it"></a>

<a id="conversation"></a>

## 快速开始

<a id="run-locally"></a>

### 使用 npm 创建项目

使用 Node.js 24 创建完整、可编辑的项目：

```bash
npx agora-hotel-reception-assistant-demo@latest my-app
cd my-app
```

然后按照下方步骤安装依赖并配置凭据。目标目录必须不存在或为空；生成器不会安装依赖或配置凭据。`@latest` 使用 npm 最新已发布版本，可能与仓库不同。维护者请参阅 [npm 发布与 Vercel 自动化说明（英文）](https://github.com/AgoraIO-Community/agora-hotel-reception-assistant-demo/blob/main/docs/npm-release.md)。

### 本地运行

需要 Node.js 24、pnpm 9.15.9，以及已启用 Conversational AI 的 [Agora 项目](https://console.agora.io/)。

**1. 安装与配置**

克隆或下载本仓库，然后在仓库目录中打开终端。

```bash
pnpm install --frozen-lockfile

if [ ! -f .env.local ]; then
  cp env.local.example .env.local
fi
```

在 [Agora Console](https://console.agora.io/) 创建或选择项目。打开 **Manage credentials**，将 **App ID** 和 **Primary certificate** 复制到 `.env.local`（[操作说明](https://docs.agora.io/en/introduction/console-setup)）：

```dotenv
NEXT_PUBLIC_AGORA_APP_ID=your_agora_app_id
NEXT_AGORA_APP_CERTIFICATE=your_agora_app_certificate
```

默认语音和语言模型无需单独配置 API Key。App Certificate 仅限服务端使用，请保存在 `.env.local`，不要暴露在浏览器代码中。配置模板见 [env.local.example](env.local.example)。

**2. 启动应用**

```bash
pnpm run doctor
pnpm run dev
```

打开 [http://localhost:3000](http://localhost:3000)，选择 **Talk to hotel reception** 并允许使用麦克风。需要时可请助手总结对话，点击挂断按钮（**End session**）结束。

每次会话满 10 分钟自动结束，点击 Start again 可重新开始。

<a id="deployment"></a>

<a id="deploy-to-vercel"></a>

### 部署到 Vercel

本地使用 SQLite。Vercel 上的预订需要设置 TURSO_DATABASE_URL 和 TURSO_AUTH_TOKEN。语音工具默认使用 VERCEL_URL，也可设置 Agora 可访问的 HTTPS 地址 HOTEL_TOOL_ORIGIN。数据库暂时不可用时仍可咨询房型和酒店政策。

[![部署到 Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FAgoraIO-Community%2Fagora-hotel-reception-assistant-demo&env=NEXT_PUBLIC_AGORA_APP_ID%2CNEXT_AGORA_APP_CERTIFICATE&envDescription=Agora%20App%20ID%20and%20App%20Certificate%20from%20Agora%20Console.%20Enable%20Conversational%20AI%20for%20the%20project.&envLink=https%3A%2F%2Fdocs.agora.io%2Fen%2Fintroduction%2Fconsole-setup&project-name=agora-hotel-reception-assistant-demo&repository-name=agora-hotel-reception-assistant-demo)

1. 点击按钮，将本仓库克隆到你的 Git 账户并导入 Vercel。
2. 选择 **Next.js** 和 Node.js 24。
3. 在 **Environment Variables** 中填写 `NEXT_PUBLIC_AGORA_APP_ID` 和 `NEXT_AGORA_APP_CERTIFICATE`，然后部署。

Community 官方演示站通过 GitHub Actions 在验证通过后部署生产环境。仅修改 README 或文档不会部署；`main` 上的应用、静态资源、依赖和构建配置变更会触发部署。凭据、路径过滤和手动部署详见[维护者部署说明（英文）](https://github.com/AgoraIO-Community/agora-hotel-reception-assistant-demo/blob/main/docs/npm-release.md#production-website-deployment-with-github-actions)。生产部署 workflow 仅在 Community 仓库运行。

<a id="how-it-works"></a>

## 使用流程

1. **开始对话：** 选择 **Talk to hotel reception** 并允许使用麦克风。
2. **规划住宿：** 说明日期、人数和房型偏好。
3. **比较房型：** 了解示例客房、政策及总价。
4. **确认模拟预订：** 核对住宿信息，确认或修改模拟预订。

### 架构

```mermaid
flowchart TB
  Browser[浏览器语音工作区] <-->|RTC 音频| Agent[Agora 语音 AI Agent]
  Agent -->|RTM 转写和事件| Browser
  Browser -->|启动和停止请求| Server[Next.js 服务端]
  Server -->|RTC 和 RTM token| Browser
  Server -->|启动和停止| Agent
  Reference[内置场景参考资料] -->|提示词上下文| Server
```

Next.js 签发浏览器 token，并在启动 Agora Agent 时提供场景指令。对话行为由提示词驱动，未连接实时业务系统。详见 [ARCHITECTURE.md](ARCHITECTURE.md)。

<a id="faq-and-limitations"></a>

<a id="faq"></a>

## 常见问题

### 需要预订系统才能体验吗？

不需要。演示自带用于模拟预订对话的酒店信息。

### 如何体验预订？

说明日期、人数和房型偏好。例如可以说：“I need a room for two adults and a nine-year-old child for two nights starting tomorrow.”（意为“明天起住两晚，两名成人和一名九岁儿童。”）助手会复述住宿信息并询问是否按当前报价预订。听完订房问题，明确同意预订；需要再次核实时，说 “Book” 加上助手读出的四位数字，或点击报价卡的 **Confirm Sandbox reservation**。Sandbox 预订会保存，刷新后可在原浏览器查回。确认回执丢失时先核实原订单。

### 为什么日期或房型无法被接受？

演示支持滚动 28 天窗口内的 1–14 晚住宿。人数必须满足预设房型容量和示例空房条件；不符合时可询问其他日期或房型。

### 为什么无法启动语音会话？

检查浏览器麦克风权限、输入设备、Agora App ID、App Certificate 和 Conversational AI 权限。请使用 localhost 或 HTTPS。运行 `pnpm run doctor` 检查本地配置，再按页面错误提示重试。

### 可以保存对话副本吗？

可以。在 Inspector 中选择 **Export session evidence**，将当前或最近一次通话下载为 JSON。请在开始新通话或刷新页面前导出。

<a id="customize"></a>

### 如何让演示更贴近真实业务？

通过 [RAG](https://docs.agora.io/en/ai/build/custom-model-integration/custom-llm)、[工具调用](https://docs.agora.io/en/ai/build/tools/custom-tools)或 [MCP](https://docs.agora.io/en/ai/build/tools/mcp-tools) 连接自己的知识库和业务服务。

### 如何适配自己的场景？

按你的场景定制 Agent 提示词、业务工具和界面。

## 许可与来源

采用 [MIT License](LICENSE)。请保留[第三方声明](THIRD_PARTY_NOTICES.md)。

<a id="more"></a>

## 更多

- **[Recipes](https://recipes.agora.io/)：** 探索更多 Agora 演示与集成。
- **[Docs](https://docs.agora.io/en/ai)：** 学习构建和扩展语音 Agent。
- **[Console](https://console.agora.io/)：** 创建项目，管理凭据和用量。
