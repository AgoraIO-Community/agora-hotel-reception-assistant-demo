# Agora ホテル受付アシスタント デモ

[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md)

> **Conversational AI v3：** このブランチは `agora-agents` 3 を通じて Agora Conversational AI v3 API を使用します。以前の v2 Engine 版は [`v2` ブランチ](https://github.com/AgoraIO-Community/agora-hotel-reception-assistant-demo/tree/v2) に残しています。

この文書のみを日本語に翻訳しています。アプリの画面と音声会話は英語です。以下の発話例は英語で話してください。日本語訳は意味を確認するためのものです。

Agora と Next.js で構築したホテル受付の音声 AI デモです。架空のボストンのホテルについて質問し、客室を比較し、予約の模擬会話を体験できます。

**[デモを試す →](https://agora-hotel-reception-assistant-dem.vercel.app/?utm_source=github&utm_medium=referral&utm_campaign=recipes_top10&utm_content=readme_live_demo_v1)**

**[Agora Recipes で音声 AI デモをもっと探す →](https://recipes.agora.io/topics/popular-use-cases?utm_source=github&utm_medium=referral&utm_campaign=recipes_top10&utm_content=readme_topics_v1#recipes)**

[![Agora](https://img.shields.io/badge/Voice_AI-Agora-099DFD)](https://www.agora.io/en/products/conversational-ai-engine/)
[![Next.js](https://img.shields.io/badge/Next.js-black?logo=nextdotjs&logoColor=white)](https://nextjs.org/docs)
[![MIT License](https://img.shields.io/badge/License-MIT-green)](LICENSE)

[機能](#features) · [技術構成](#tech-stack) · [ローカル実行](#run-locally) · [Vercel へのデプロイ](#deploy-to-vercel) · [使い方](#how-it-works) · [カスタマイズ](#customize) · [よくある質問](#faq) · [関連リンク](#more)

<a id="what-you-can-do"></a>

<a id="features"></a>

## 機能

- **客室カード：** 日程と人数を選び、**Review quote** で空室を確認できます。スマートフォンでの通話中は客室、見積もり、予約控えのタブに切り替えられます。同じブラウザーの **Find a reservation** で予約番号を照会できます。
- **ホテルへの質問：** チェックイン、朝食、客室やベッドの種類、設定済みの規約を確認できます。
- **客室の比較：** 宿泊人数、別々のベッド、ファミリールームなどの希望を相談できます。
- **宿泊のシミュレーション：** 日付を選び、確認前に料金例の小計、税、合計を確認します。
- **プランの変更：** 会話中に日程や客室を変更し、更新した要約を確認できます。
- **音声と文字起こし：** 受付との会話を音声とリアルタイムのテキストで確認できます。
- **フィードバック：** 通話後に使い心地と作りたいものを伝えられます。用途が合わない場合は、開始ボタンの下の **Don't see your use case?** を選びます。セルフホストの場合は、`lib/submit-feedback.ts` で送信先を設定すると回答を収集できます。

<a id="tech-stack"></a>

## 技術構成

- **フロントエンド：**  Next.js、React、TypeScript。
- **音声 AI：**  Agora Conversational AI、Agents SDK、RTC、RTM。
- **モデル：**  Deepgram STT、OpenAI LLM、MiniMax TTS。

<a id="quick-start"></a>

<a id="run-it"></a>

<a id="try-it"></a>

<a id="conversation"></a>

## はじめに

<a id="run-locally"></a>

### npm でプロジェクトを作成

Node.js 24 で編集可能なプロジェクト全体を作成します。

```bash
npx agora-hotel-reception-assistant-demo@latest my-app
cd my-app
```

続いて、以下の手順で依存関係と認証情報を設定してください。作成先は存在しないか、空のディレクトリである必要があります。生成ツールは依存関係のインストールや認証情報の設定を行いません。`@latest` は npm の最新公開版を使用するため、リポジトリと異なる場合があります。メンテナー向けの説明は [npm リリースと Vercel 自動化（英語）](https://github.com/AgoraIO-Community/agora-hotel-reception-assistant-demo/blob/main/docs/npm-release.md) を参照してください。

### ローカル実行

Node.js 24、pnpm 9.15.9、Conversational AI を有効にした [Agora プロジェクト](https://console.agora.io/)が必要です。

**1. インストールと設定**

このリポジトリをクローンまたはダウンロードし、そのディレクトリでターミナルを開きます。

```bash
pnpm install --frozen-lockfile

if [ ! -f .env.local ]; then
  cp env.local.example .env.local
fi
```

[Agora Console](https://console.agora.io/) でプロジェクトを作成または選択します。**Manage credentials** を開き、**App ID** と **Primary certificate** を `.env.local` にコピーします（[手順](https://docs.agora.io/en/introduction/console-setup)）。

```dotenv
NEXT_PUBLIC_AGORA_APP_ID=your_agora_app_id
NEXT_AGORA_APP_CERTIFICATE=your_agora_app_certificate
```

デフォルトの音声・言語モデルには別途 API キーは不要です。App Certificate はサーバー専用です。`.env.local` に保存し、ブラウザーのコードに公開しないでください。設定例は [env.local.example](env.local.example) を参照してください。

**2. アプリを起動**

```bash
pnpm run doctor
pnpm run dev
```

[http://localhost:3000](http://localhost:3000) を開き、**Talk to hotel reception** を選んでマイクの使用を許可します。必要に応じて要約を依頼し、終了ボタン（**End session**）で通話を終えます。

各セッションは10分後に自動終了します。続けるには Start again を選択してください。

<a id="deployment"></a>

<a id="deploy-to-vercel"></a>

### Vercel へのデプロイ

ローカルでは SQLite を使用します。Vercel で予約を保存するには TURSO_DATABASE_URL と TURSO_AUTH_TOKEN を設定してください。音声ツールは VERCEL_URL または Agora からアクセスできる HTTPS の HOTEL_TOOL_ORIGIN を使用します。データベース停止中もホテルの案内を利用できます。

[![Vercel にデプロイ](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FAgoraIO-Community%2Fagora-hotel-reception-assistant-demo&env=NEXT_PUBLIC_AGORA_APP_ID%2CNEXT_AGORA_APP_CERTIFICATE&envDescription=Agora%20App%20ID%20and%20App%20Certificate%20from%20Agora%20Console.%20Enable%20Conversational%20AI%20for%20the%20project.&envLink=https%3A%2F%2Fdocs.agora.io%2Fen%2Fintroduction%2Fconsole-setup&project-name=agora-hotel-reception-assistant-demo&repository-name=agora-hotel-reception-assistant-demo)

1. ボタンからリポジトリを自分の Git アカウントにクローンし、Vercel に取り込みます。
2. **Next.js** と Node.js 24 を選びます。
3. **Environment Variables** で `NEXT_PUBLIC_AGORA_APP_ID` と `NEXT_AGORA_APP_CERTIFICATE` を設定してデプロイします。

Community の公式デモは、GitHub Actions で検証に成功した後に本番へデプロイします。README やドキュメントのみの変更ではデプロイせず、`main` のアプリ、静的アセット、依存関係、ビルド設定の変更で実行します。認証情報、パスフィルター、手動デプロイは[メンテナー向けデプロイ設定（英語）](https://github.com/AgoraIO-Community/agora-hotel-reception-assistant-demo/blob/main/docs/npm-release.md#production-website-deployment-with-github-actions)を参照してください。本番デプロイの workflow は Community リポジトリでのみ実行します。

<a id="how-it-works"></a>

## 使い方

1. **会話を開始：**  **Talk to hotel reception** を選び、マイクの使用を許可します。
2. **宿泊を計画：** 日程、人数、客室の希望を伝えます。
3. **客室を比較：** 客室例、規約、合計料金を確認します。
4. **模擬予約を確認：** 宿泊内容を確認し、模擬予約を確定または変更します。

### アーキテクチャ

```mermaid
flowchart TB
  Browser[ブラウザーの音声画面] <-->|RTC 音声| Agent[Agora 音声 AI Agent]
  Agent -->|RTM 文字起こしとイベント| Browser
  Browser -->|開始と停止のリクエスト| Server[Next.js サーバー]
  Server -->|RTC と RTM のトークン| Browser
  Server -->|開始と停止| Agent
  Reference[同梱のシナリオ資料] -->|プロンプトのコンテキスト| Server
```

Next.js がブラウザー用トークンを発行し、Agora Agent の起動時にシナリオの指示を渡します。会話はプロンプトに基づき、実際の業務システムには接続していません。詳細は [ARCHITECTURE.md](ARCHITECTURE.md) を参照してください。

<a id="faq-and-limitations"></a>

<a id="faq"></a>

## よくある質問

### 試すには予約システムが必要ですか？

いいえ。模擬予約の会話用にホテルのサンプル情報を同梱しています。

### 予約はどのように試せますか？

日程、人数、客室の希望を伝えます。例：「I need a room for two adults and a nine-year-old child for two nights starting tomorrow.」（訳：「明日から2泊、大人2名と9歳の子ども1名です。」）アシスタントが宿泊内容と料金を読み上げ、予約するかを確認します。音声で予約を承認してください。再確認を求められた場合は「Book」に続けて案内された4桁の数字を伝えるか、料金カードの **Confirm Sandbox reservation** を選んでください。Sandbox の予約は保存され、同じブラウザーで再読み込み後に照会できます。応答を受け取れなかった場合は元の予約を照会します。

### 日程や客室を選べないのはなぜですか？

デモは現在から28日間の範囲で1〜14泊に対応します。人数は設定済みの定員とサンプルの空室条件を満たす必要があります。別の日程や客室を尋ねてください。

### 音声セッションを開始できないのはなぜですか？

ブラウザーのマイク権限、入力機器、Agora App ID、App Certificate、Conversational AI の利用権限を確認します。localhost または HTTPS を使ってください。`pnpm run doctor` でローカル設定を確認し、画面のエラーに従って再試行します。

### 会話のコピーを保存できますか？

はい。Inspector で **Export session evidence** を選び、現在または直前の通話を JSON でダウンロードできます。次の通話やページ更新の前にエクスポートしてください。

<a id="customize"></a>

### 実際の業務に近づけるにはどうしますか？

[RAG](https://docs.agora.io/en/ai/build/custom-model-integration/custom-llm)、[ツール呼び出し](https://docs.agora.io/en/ai/build/tools/custom-tools)、[MCP](https://docs.agora.io/en/ai/build/tools/mcp-tools) で独自のナレッジベースや業務サービスに接続します。

### 自分の用途に合わせるにはどうしますか？

用途に合わせて Agent のプロンプト、業務ツール、インターフェースを変更します。

## ライセンスと出典

[MIT License](LICENSE) の下で公開しています。[第三者の権利表記](THIRD_PARTY_NOTICES.md)を保持してください。

<a id="more"></a>

## 関連リンク

- **[Recipes](https://recipes.agora.io/)：** Agora のデモや連携例を探せます。
- **[Docs](https://docs.agora.io/en/ai)：** 音声 Agent の構築と拡張を学べます。
- **[Console](https://console.agora.io/)：** プロジェクト、認証情報、使用量を管理します。
