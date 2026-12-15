# PIRLS 閱讀出題學習代理人（答題—蘇格拉底引導雙模式）

> 課程：國立臺南大學 教育學系《e-Learning 教材之設計與製作》— AI Agent 作為學習代理人之應用

本專案以 **GitHub Pages（純靜態前端）＋ Google Apps Script（後端 API 代理）＋ Google Gemini API** 打造，專為 **國小高年級學生** 設計。學生閱讀故事體或說明文後，依據 **PIRLS「直接提取訊息」層次** 各設計一道 **問答題** 與 **選擇題**，並透過雙模式 AI 學習代理人深化閱讀理解與命題品質。

---

## 一、 核心功能與教學設計

| 模組 | 說明 |
| :--- | :--- |
| **雙文體閱讀文本** | 收錄教育部《閱讀理解－文章與試題範例》經典選文：故事體 **〈白衣少年〉** 與說明文 **〈攀岩好身手〉**，段落皆附編號，支援字體大小調整與線索螢光筆高亮跳轉。 |
| **雙題型任務工作台** | 學生針對文章各出一道 **問答題** 及 **選擇題**，系統自動於瀏覽器暫存草稿並顯示任務進度。 |
| **模式 1：答題模式（小墨）** | AI 學伴嘗試回答學生出的題目，並明確列出 **對應段落編號、逐字原文引句與推理解釋**；點擊段號即可平滑捲動並高亮左側原文。若題目無法直接由文本找到線索，小墨會誠實回饋卡關原因。 |
| **模式 2：引導模式（小智燈）** | **不直接給答案、不代寫修改後的完整題目**；透過多輪 **蘇格拉底式提問**，引導國小高年級學生自己檢查是否符合 PIRLS 訊息提取層次、題意是否明確、選擇題選項是否合理，邊聊邊改題。 |
| **展示預覽模式** | 尚未部署 GAS 前，直接開啟網頁即可體驗完整介面、線索高亮與模擬對話；設定 GAS 網址後立即無縫切換為真實 Gemini AI。 |
| **去識別化成果保存** | 僅使用「班級座號代號（如 `50101`）」下載 Markdown 學習單，或選配存入 Google 試算表，不蒐集真實姓名與個資。 |

---

## 二、 系統架構與資安設計

```text
[ 學生瀏覽器 / GitHub Pages 純靜態前端 ]
   │  (完全不含 API Key；使用 text/plain POST 避開 CORS Preflight)
   ▼
[ Google Apps Script (GAS) Web App 後端代理 ]
   │  1. 從 PropertiesService 讀取 GEMINI_API_KEY（絕不寫死在程式碼中）
   │  2. 後端白名單鎖定教材文本與輸入長度上限（防止濫用與額度爆表）
   │  3. 透過 HTTP Header (x-goog-api-key) 呼叫 Gemini API
   ├──────────────────────────► [ Google Gemini API (gemini-2.5-flash) ]
   └──────────────────────────► [ Google Sheets（選配，儲存去識別化學習紀錄）]
```

### 資安與最小權限防護
1. **金鑰零外洩**：GitHub 公開倉庫與前端原始碼中**絕不包含任何 API Key**。
2. **GAS 最小權限**：[gas/appsscript.json](./gas/appsscript.json) 僅宣告 `script.external_request` 與 `spreadsheets`，**完全不使用廣域 `DriveApp`**，且以純 UTF-8（無 BOM）編碼儲存。
3. **前端零 XSS**：[app.js](./app.js) 全面使用 `document.createElement` 與 `textContent` 建構動態內容，杜絕未經清洗之 `innerHTML` 注入風險。

---

## 三、 手把手部署教學

### Step 1：取得 Google Gemini API Key
1. 前往 [Google AI Studio](https://aistudio.google.com/) 登入 Google 帳號。
2. 點選左側 **Get API key → Create API key**，複製金鑰並妥善保管（**切勿貼進任何前端程式或 Git 檔案**）。
3. **費用與用量防爆建議**：使用免費方案即可滿足課堂展示；若日後綁定計費帳號，請務必於 Google Cloud Console 設定 **預算告警與用量硬上限（Quota / Budget Alert）**。

---

### Step 2：部署 Google Apps Script（GAS）後端
1. 前往 [Google Apps Script](https://script.google.com/)，點選「**新專案**」（若希望同時把學生紀錄存入 Google 試算表，也可先開一份 Google 試算表，再從上方選單點「**擴充功能 → Apps Script**」建立綁定專案）。
2. 將本專案 [gas/Code.gs](./gas/Code.gs) 的完整內容貼入預設的 `程式碼.gs` 中並儲存。
3. **設定最小權限設定檔**：
   * 點選左側「**專案設定（齒輪圖示）**」，勾選「**在編輯器中顯示『appsscript.json』資訊清單檔案**」。
   * 回到編輯器，點開 `appsscript.json`，將本專案 [gas/appsscript.json](./gas/appsscript.json) 的內容完整覆蓋貼上並儲存。
4. **安全設定 API Key（指令碼屬性）**：
   * 回到左側「**專案設定（齒輪圖示）**」→ 捲動到最下方「**指令碼屬性**」→ 點「**新增指令碼屬性**」：
     * 屬性：`GEMINI_API_KEY`
     * 值：貼上你在 Step 1 取得的 Gemini API Key
   * （選配）若要指定模型，可新增 `GEMINI_MODEL`（預設為 `gemini-2.5-flash`）。
   * （選配）若為獨立 GAS 專案且要存 Google 試算表，可新增 `SPREADSHEET_ID` 填入目標試算表網址中的 ID。
   * 點選「**儲存指令碼屬性**」。
5. **發布為網頁應用程式（Web App）**：
   * 點選右上角「**部署 → 新增部署作業**」→ 類型選擇「**網頁應用程式**」。
   * **執行身分（Execute as）**：選擇「**我（Me）**」——讓 GAS 以你的指令碼屬性安全代打 Gemini API，學生端不需持有金鑰。
   * **誰可以存取（Who has access）**：選擇「**所有人（Anyone）**」——允許 GitHub Pages 公開前端跨域呼叫（權限邊界已由後端白名單文本、輸入長度與輸出 Token 上限控管）。
   * 點選「**部署**」，完成第一次權限授權後，複製產生的 **網頁應用程式網址**（格式為 `https://script.google.com/macros/s/....../exec`）。

> ⚠️ **注意**：之後如果修改了 `Code.gs`，必須點選「**部署 → 管理部署作業 → 編輯 → 建立新版本 → 部署**」，修改才會生效！

---

### Step 3：推上 GitHub 並啟用 GitHub Pages
1. （選配）若希望所有開啟網址的同學直接連到你的 GAS 後端，打開 [config.js](./config.js)，把 Step 2 複製的 GAS Web App 網址貼到 `DEFAULT_GAS_URL`（此網址不含 API Key，可安心公開）；或者保持空白，在網頁右上角「連線設定」手動輸入亦可。
2. 在本專案資料夾內初始化 Git 前，先檢查檔案狀態，確認沒有誤放任何 `.env` 或金鑰檔：
   ```bash
   git status
   ```
3. 確認只有安全的專案檔案後，推送至你的 GitHub 倉庫（建議啟用 GitHub 帳號雙因素驗證 2FA）。
4. 進入 GitHub 倉庫的 **Settings → Pages**：
   * **Source**：選擇 `Deploy from a branch`
   * **Branch**：選擇 `main` 與 `/ (root)` → 按 **Save**
5. 等待約 1～2 分鐘，開啟 GitHub Pages 產生的 `https://<你的帳號>.github.io/<倉庫名稱>/` 網址！

---

### Step 4：驗收連線
1. 開啟網頁後，點右上角的「**展示預覽模式 / 連線設定**」。
2. 貼入你的 GAS Web App 網址，點選「**測試連線**」。
3. 看到 `✅ 連線成功！GAS 已設定 GEMINI_API_KEY` 後，點選「**儲存設定**」即完成正式上線！

---

## 四、 上線前資安檢查清單（Pre-flight Security Checklist）
- [ ] 已確認 `config.js`、`app.js`、`index.html`、`gas/Code.gs` 中均無任何真實 API Key 或機敏字串殘留。
- [ ] 已執行 `git status` 確認未追蹤 `.env`、`.clasp.json` 或任何金鑰憑證檔。
- [ ] `GEMINI_API_KEY` 僅存在於 GAS「專案設定 → 指令碼屬性」，且未在任何日誌印出。
- [ ] GAS `appsscript.json` 僅包含 `script.external_request` 與 `spreadsheets` 兩項最小權限。
- [ ] 學生端僅填寫去識別化「班級座號代號」，未要求真實姓名或個資。
