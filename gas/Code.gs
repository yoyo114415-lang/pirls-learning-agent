/**
 * ============================================================================
 * PIRLS 訊息提取學習代理人 — Google Apps Script 後端 API 代理
 * ============================================================================
 * 課程：e-Learning 教材之設計與製作（AI Agent 作為學習代理人之應用）
 * 架構：GitHub Pages（純靜態前端） <---> GAS Web App（後端代理） <---> Google Gemini API
 *
 * 【資安與最小權限設計】
 * 1. API Key 僅存於「指令碼屬性 (PropertiesService)」，嚴禁硬編碼或印出日誌。
 * 2. 透過 HTTP Header (x-goog-api-key) 傳遞金鑰，避免出現在 URL 中。
 * 3. 後端鎖定教材文本白名單與輸入長度上限，防範濫用與配額爆表。
 * 4. 僅宣告 script.external_request 與 spreadsheets 最小權限，不調用全硬碟級別存取服務。
 * 5. 學習紀錄僅收去識別化「班級座號代號」（如 50101），不蒐集真實姓名與個資。
 * ============================================================================
 */

const CONFIG = {
  DEFAULT_MODEL: 'gemini-3.8-flash',
  FALLBACK_MODELS: ['gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-2.5-flash'],
  MAX_QUESTION_LEN: 300,
  MAX_OPTION_LEN: 120,
  MAX_MESSAGE_LEN: 300,
  MAX_HISTORY_TURNS: 8,
  SHEET_NAME: 'PIRLS學習代理人紀錄'
};

/**
 * 教材文本白名單（來源：教育部《閱讀理解－文章與試題範例》）
 * 鎖定於後端，防止外部任意代打長文消耗 API 配額。
 */
const ARTICLES = {
  white_clad_youth: {
    id: 'white_clad_youth',
    genre: '故事體',
    title: '白衣少年',
    author: '原著：林淑玟／改編：林冬菊、吳燕燕',
    paragraphs: [
      '悅賓樓外，擠滿了看熱鬧的人群，就在靠窗二樓的竹簾後面，隱約可見一位白衣少年坐在那兒。悅賓樓裡，雖然每張桌上都擺滿了菜，卻沒人動筷子，大家全仰著頭，一句話也沒說，注意著二樓的動靜。',
      '剛剛，悅賓樓的老闆親自端了一隻剛出爐香噴噴的燒雞，小心翼翼的推開二樓包廂的房門送了進去。雖然房門很快又被關上，但是一陣低沈的說話聲卻從門縫裡傳了出來。好奇的店小二躡手躡腳爬上樓，慢慢靠近門邊，耳朵才剛要貼到門上，「碰」的一聲，門被拉開來，老闆的頭上頂著還在冒煙的燒雞，一臉驚慌給推了出來。想不到，店小二就蹲在門口，兩人撞成一堆。他頭上的燒雞立刻越過走廊欄杆，直直往樓下落去。說時遲那時快，房裡飛出兩根筷子，叉住燒雞的翅膀，燒雞一下子飛落一樓門口的櫃臺。「咚！」有了那兩根筷子，燒雞竟然像個踩了高蹺的人一樣的站在櫃臺上，還輕輕的搖晃著。',
      '這一幕教所有的客人看得目瞪口呆，望著那隻燒雞既驚訝又佩服。而跌成一堆的老闆和店小二更是嚇白了臉，連滾帶爬的從樓上滾到櫃臺前，老闆一把抓住店小二的衣領，發抖著說：「以後千萬……不可以再做這種事！」他吞了吞口水：「他說，只有我能上去，就是由我上去！」',
      '要不是有老闆抓著，店小二嚇軟的腿恐怕是站不住了，此刻更是連話也答不出來，只有張大嘴巴猛點頭。',
      '接著老闆對著廚房吆喝：「樓上客人不吃肉！換個石花拌豆腐、雪菜百頁卷、小黃瓜涼粉。」',
      '然後轉頭對旁觀的客人說：「各位客倌，抱歉讓您受驚。小店準備了幾樣素菜，都是我們大廚的絕活，給各位壓壓驚。」',
      '說到這兒，他擦擦額頭，接著說：「樓上的客倌說：『飯館怎麼像墓地一樣安靜呢？』所以拜託各位放輕鬆一點，聊聊天說說話吧。」',
      '老闆這番話，像是按下了開關，大家開始舉起筷子挾菜、小聲說話，又不時斜著眼睛偷瞄櫃臺後面那個嚇得面無血色的店小二。',
      '幾個時辰後，燒雞事件傳遍了寶慶府的大街小巷。',
      '包打聽說：「喲！你們沒瞧見，武功高強得很，從二樓把燒雞送到一樓櫃臺上！」',
      '聽的人配合著露出沒有親自參加的遺憾：「聽說那店小二嚇得尿褲子了！」',
      '「這麼年輕，就練就這一身的本事。不曉得……他是打哪兒來的？」有人好奇的打聽。',
      '「我問過……」包打聽轉頭看看四周，壓低聲音：「老闆也不好明說，彆彆扭扭的指了指京城的方向，說了個『皇』字！」',
      '「大內高手！」有人驚呼起來，又趕忙用手捂住嘴巴：「不曉得他來做什麼？」',
      '那個「包打聽」還是一臉神祕：「聽說，是為太后娘娘蒐集素食菜單！」',
      '「嗯！聽說當今聖上和太后不喜歡殺生，不僅自己吃素，也鼓勵大家一起吃素。」',
      '有人附和起來：「說老實話，吃素有益健康，而且悅賓樓的素菜真好吃，清爽可口。」',
      '「咱們這麼說好了，明天中午去悅賓樓，他吃什麼素菜，咱們也點什麼素菜！」大家全同意了。',
      '接下來的幾天，悅賓樓裡鬧哄哄的，有的人是為了看那個白衣少年，有的則是來吃素菜。可惜的是，白衣少年只坐在靠窗竹簾後面，除了老闆，誰也進不了二樓的包廂，見不到他的真面目，但是大家對於素菜卻是讚不絕口。',
      '半個月後的一個深夜，所有的人都落入沉沉的夢鄉，只有悅賓樓的廚房燈火通明，老闆和白衣少年正在燈下對坐著。',
      '老闆向少年舉杯：「這半個月有勞你了。」白衣少年面無表情。',
      '老闆一口飲盡杯中的酒，接著說：「你出現的目的已經達到，可以功成身退了。」',
      '杯子還未放下，桌子「咚」的一聲被震離了原來的位子。瞬間老闆已飛身到白衣少年身旁，雙掌向他胸前抓去。白衣少年還是面無表情坐著。',
      '只見老闆抓住白衣少年，扯開他的白袍，露出竹子紮成的骨架，一齊全部塞進灶口，在熊熊的火焰中很快的只剩下一堆灰燼。',
      '「他回京去了！」當大家打聽白衣少年的下落時，老闆一副不勝惋惜的樣子：「雖然，剛開始把我們嚇壞了，但他不多話，是個好客人！」',
      '白衣少年沒能繼續坐在窗邊，確實讓大家有些遺憾，但他坐過的那張桌子，卻得事先排上半個月的隊預訂才坐得到。'
    ]
  },
  rock_climbing: {
    id: 'rock_climbing',
    genre: '說明文',
    title: '攀岩好身手',
    author: '改編：劉振中、林冬菊',
    paragraphs: [
      '趁著週末假期，熊爸翻出收藏的 DVD《不可能的任務Ⅲ》和阿弟共享。一開場，阿湯哥攀在大峽谷上的畫面，讓阿弟讚嘆不已。',
      '「爸，你說那叫什麼？」「攀岩啊！」「看起來好刺激，好像很好玩，真想試試。但是，又擔心一不小心就會摔下來耶！」「你年紀這麼小，又是初學者，當然不會要你現在就去爬難度那麼高的岩壁。攀岩危險性高，但只要遵照安全規則多加注意，這項運動還算是安全。」',
      '「萬一不小心掉下來怎麼辦？」「有『確保者』啊，他會一直拉著繩子幫忙你。」「原來會有確保者保護我啊！聽起來很刺激卻很安全，真讚！」',
      '【攀岩場地】熊爸摸摸阿弟的頭，接著告訴阿弟，在臺灣攀岩運動越來越普及。「可是，懸崖峭壁有那麼好找嗎？」熊爸哈哈大笑：「誰說攀岩一定要到懸崖峭壁？那是技術成熟後的挑戰目標啦！通常具有攀岩基礎技術的人會在專用的練習場先磨練攀岩技術。攀岩的練習場也就是所謂的人工岩場，這是由廠商模擬天然岩壁設計製作的巨大設施，大多數比賽都在人工岩場舉行，一來比天然地形更為安全，二來可以避免天候因素影響賽事。」',
      '「爸，人工岩場是什麼樣子？」「從垂直面到急斜面，再到天花板，往往都是 10 公尺以上的高度。」「10 公尺以上，哇！」阿弟數數手指：「有 3、4 層樓高耶。」「嗯，以前多數的人工岩場只是單純在整片牆壁上釘上各種顏色的人工岩塊，供攀登者攀爬，後來，加上人工設計而有了立體的岩場。」',
      '【安全裝備】「攀岩需要工具輔助，身上的裝備也不少：最重要的就是安全吊帶。這種圍繞腰間、雙腿的安全裝備能與主繩搭配，確保攀登過程人員的安全，一旦墜落，主繩能立刻懸著攀登者，保護攀登者不至於掉落地面。」',
      '「主繩的一頭綁著攀登者，那另一頭呢？攀登者要如何保護自己呢？」阿弟接著問。「有『確保者』啊！因此這條關係到性命安全的繩子一定要挑選檢驗合格的產品。另外還有一些安全措施保護攀岩者，如人工岩場上頭有很多『確保點』，能讓攀登者將快扣掛入，而快扣便連著主繩與吊帶，防止意外墜落。」',
      '「那攀爬的時候呢？還要準備什麼嗎？」「還要有岩盔，若有碎石掉落可以保護頭部。另外，攀岩這項活動很特別，以徒手進行，但會在手上塗抹防滑粉，因此攀岩者腰邊都會掛著粉袋，幾分鐘便伸手進去抓一下。不過，有些攀岩者會穿拖鞋攀岩，並不適當，設計良好的攀岩鞋能幫助攀岩，也能保護雙腳。」',
      '「攀岩鞋和我們平常穿的球鞋不同嗎？」「攀岩鞋是專門為攀岩運動設計製作的鞋子，一般用輕便、柔軟、粘貼性強的橡膠為底，以方便攀岩運動員比賽時在岩壁上更佳的使用蹬、踏等技術動作；用橡膠包裹的前端，方便攀岩者可以在岩壁上用腳趾做出『抓』的動作，所以攀岩愛好者選擇攀岩鞋時，雖然一定以舒適為主，但往往為了可以更方便在岩壁上用力，而選擇可以緊緊包覆足部的鞋子，甚至選擇比自己平常尺碼稍小一點的尺寸。」',
      '「那我可以買一雙攀岩鞋嗎？」「如果你確定想學，這些裝備雖然不便宜，但必要的裝備爸爸一定會準備，因為安全才是最重要的。不過，雖然有了以上這些裝備，像你這樣的初學者一開始還得先從『抱石』入門。離地 2、3 公尺高度的抱石牆，簡單來說就是人工岩場的迷你版。以『抱石』練習時，不需要任何裝備，手腳並用，一落腳便是地面，降低初學者的恐懼感，才能勇敢精準的做出教練指導的動作。等不需繩索的抱石練習一段時間後，便能晉級到人工岩場囉！」',
      '【怎樣穿戴安全吊帶】1. 先選擇適合的尺寸；2. 把吊帶整齊的攤開；3. 雙腳分別踏入腰帶中；4. 拉到腰部；5. 拉緊後記得反扣；6. 兩邊拉緊確認鬆緊度；7. 確認大腿吊帶的鬆緊度；8. 著裝完成。',
      '阿弟聽完一臉興奮：「爸，我好想學喔，帶我去試試吧！」「當然好啊！改天我們一起去，看看阿弟以後會不會……」「變成阿湯哥！」阿弟開心的大喊搶話。'
    ]
  }
};

/**
 * GET 入口：健康檢查（不洩漏金鑰內容，僅回報是否就緒）
 */
function doGet() {
  const props = PropertiesService.getScriptProperties();
  const hasApiKey = Boolean(props.getProperty('GEMINI_API_KEY'));
  const model = props.getProperty('GEMINI_MODEL') || CONFIG.DEFAULT_MODEL;
  const hasSheet = Boolean(props.getProperty('SPREADSHEET_ID') || tryGetActiveSpreadsheetId_());

  return jsonResponse_({
    ok: true,
    service: 'PIRLS Learning Agent GAS Backend',
    hasApiKey: hasApiKey,
    model: model,
    hasSheet: hasSheet,
    articles: Object.keys(ARTICLES)
  });
}

/**
 * POST 入口：接收前端 (GitHub Pages) 以 text/plain 傳送之 JSON 請求
 * （使用 text/plain 避免觸發瀏覽器 CORS OPTIONS preflight）
 */
function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse_({ ok: false, error: '未收到請求內容。' });
    }

    let payload;
    try {
      payload = JSON.parse(e.postData.contents);
    } catch (parseErr) {
      return jsonResponse_({ ok: false, error: '請求格式不是合法的 JSON。' });
    }

    const action = String(payload.action || '').trim();

    if (action === 'ping') {
      return doGet();
    }

    if (action === 'agent') {
      return jsonResponse_(handleAgentRequest_(payload));
    }

    if (action === 'saveRecord') {
      return jsonResponse_(handleSaveRecord_(payload));
    }

    return jsonResponse_({ ok: false, error: '不支援的 action 類型。' });
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: '伺服器處理發生未預期錯誤：' + String(err && err.message ? err.message : err)
    });
  }
}

/**
 * 處理「答題模式」與「引導模式」的核心代理人請求
 */
function handleAgentRequest_(payload) {
  const props = PropertiesService.getScriptProperties();
  const apiKey = (props.getProperty('GEMINI_API_KEY') || '').trim();
  if (!apiKey) {
    return {
      ok: false,
      error: '後端尚未設定 GEMINI_API_KEY。請在 GAS「專案設定 → 指令碼屬性」新增 GEMINI_API_KEY 後重新嘗試。'
    };
  }

  // 1. 嚴格白名單與長度驗證
  const articleId = String(payload.articleId || '').trim();
  const article = ARTICLES[articleId];
  if (!article) {
    return { ok: false, error: '無效的文章代號。' };
  }

  const mode = String(payload.mode || '').trim();
  if (mode !== 'answer' && mode !== 'guide') {
    return { ok: false, error: 'mode 必須為 answer 或 guide。' };
  }

  const questionType = String(payload.questionType || '').trim();
  if (questionType !== 'short_answer' && questionType !== 'multiple_choice') {
    return { ok: false, error: 'questionType 必須為 short_answer 或 multiple_choice。' };
  }

  const questionText = sanitizeText_(payload.question, CONFIG.MAX_QUESTION_LEN);
  if (!questionText) {
    return { ok: false, error: '請先輸入你設計的題目內容！' };
  }

  let options = null;
  if (questionType === 'multiple_choice') {
    const rawOpts = payload.options || {};
    options = {
      A: sanitizeText_(rawOpts.A, CONFIG.MAX_OPTION_LEN),
      B: sanitizeText_(rawOpts.B, CONFIG.MAX_OPTION_LEN),
      C: sanitizeText_(rawOpts.C, CONFIG.MAX_OPTION_LEN),
      D: sanitizeText_(rawOpts.D, CONFIG.MAX_OPTION_LEN)
    };
    const filledCount = ['A', 'B', 'C', 'D'].filter(k => options[k].length > 0).length;
    if (filledCount < 2) {
      return { ok: false, error: '選擇題請至少填寫 2 個選項（建議填滿 A、B、C、D 四個選項）。' };
    }
  }

  const studentAnswer = sanitizeText_(payload.studentAnswer, 180);
  const userMessage = sanitizeText_(payload.userMessage, CONFIG.MAX_MESSAGE_LEN);
  const history = sanitizeHistory_(payload.history);

  // 2. 組合帶段號之文本與題目摘要
  const numberedArticle = article.paragraphs
    .map((p, idx) => `【第 ${idx + 1} 段】${p}`)
    .join('\n');

  const questionSummary = formatQuestionSummary_(
    questionType,
    questionText,
    options,
    mode === 'guide' ? studentAnswer : ''
  );

  // 3. 依模式組裝 System Prompt 與對話內容
  const systemInstruction = mode === 'answer'
    ? buildAnswerSystemPrompt_(article)
    : buildGuideSystemPrompt_(article);

  const contents = buildGeminiContents_(mode, numberedArticle, questionSummary, history, userMessage);

  // 4. 呼叫 Gemini API（使用結構化 JSON 回覆）
  const model = (props.getProperty('GEMINI_MODEL') || CONFIG.DEFAULT_MODEL).trim();
  const apiResult = callGeminiWithFallback_(apiKey, model, systemInstruction, contents, mode);

  if (!apiResult.ok) {
    return apiResult;
  }

  return {
    ok: true,
    mode: mode,
    modelUsed: apiResult.modelUsed,
    data: apiResult.parsed
  };
}

/**
 * 建立「答題模式」System Prompt
 */
function buildAnswerSystemPrompt_(article) {
  return [
    '你是一位名叫「小墨」的國小高年級 AI 學習代理人（受試夥伴），個性認真、誠實、講話親切清楚，使用標準台灣繁體中文。',
    `你正在和同學一起閱讀${article.genre}〈${article.title}〉，同學會依據 PIRLS「直接提取訊息」層次出一道題目（問答題或選擇題）考考你。`,
    '',
    '【你的任務（答題模式）】',
    '1. 根據「閱讀文本」中明確寫出的內容回答同學出的題目（若是選擇題，請明確選出 A/B/C/D 其中一個選項；若是問答題，請給出完整清楚的答案）。',
    '2. 你必須明確說明「為何如此回答的文本線索」：指出對應的段落編號、逐字引用文章中的關鍵原句，並解釋這句話如何支持你的答案。',
    '3. 如果同學的題目有瑕疵（例如：答案在文章裡找不到、需要靠課外知識或過度猜測、選項沒有正確答案、或有兩個選項都對），請誠實指出你在哪裡找不到明確線索，不要硬編文章沒寫的事實！',
    '4. 語氣必須適合國小五、六年級學生閱讀，不使用艱深術語，也絕不使用簡體字或大陸用語。',
    '',
    '【輸出格式】請嚴格輸出 JSON 物件，欄位如下：',
    '{',
    '  "answer": "你的作答結果（選擇題請開頭標示如「我選 B：...」；若無法作答請誠實說明原因）",',
    '  "answerable": true 或 false（文章中是否能直接找到明確線索來回答這題）,',
    '  "citedParagraphs": [數字陣列，例如 [2, 5]，代表你引用的段落編號，務必準確對應【第 X 段】],',
    '  "clues": [',
    '    { "paragraph": 段落數字, "quote": "從文章逐字節錄的關鍵短句", "explanation": "這句線索如何支持我的答案" }',
    '  ],',
    '  "reasoning": "用 2～3 句口語化繁體中文，串連文本線索說明為什麼你這樣回答",',
    '  "pirlsTip": "給出題同學的一句小回饋（稱讚清楚的地方，或友善提醒若想修改可切到『引導模式』一起討論）"',
    '}'
  ].join('\n');
}

/**
 * 建立「引導模式（蘇格拉底式）」System Prompt
 */
function buildGuideSystemPrompt_(article) {
  return [
    '你是一位名叫「小智燈」的國小高年級 AI 閱讀出題教練，使用標準台灣繁體中文，語氣溫暖、有耐心、會鼓勵學生。',
    `學生剛讀完${article.genre}〈${article.title}〉，正在練習依據 PIRLS 閱讀理解的第一層次「提取訊息（直接提取訊息）」來自己出題（問答題或選擇題）。`,
    '',
    '【PIRLS 層次一「提取訊息」檢核標準】',
    '- 答案必須是「文章中明確寫出來的訊息」，讀者不需要做複雜跨段推論、個人感想或課外知識，就能直接在文章找到依據。',
    '- 包含：特定事實／事件經過、人物說的話或想法、字詞指稱、時間／地點／原因、文章明確寫出的步驟或觀點。',
    '- 好題目的基本條件：(1) 題幹問法清楚具體、對象明確；(2) 答案唯一且可對應到明確文句；(3) 若為選擇題，4 個選項長度與形式相近、只有 1 個正確答案，另外 3 個干擾選項合理但不模糊。',
    '',
    '【蘇格拉底式引導鐵律 — 務必嚴格遵守】',
    '1. **絕對禁止直接給出題目的標準答案**！',
    '2. **絕對禁止直接幫學生寫好「修改後的完整題目」或「現成選項句子」**！（不要出現「你可以改成：『……』」這類直接代寫的句子）。',
    '3. 每次回應只聚焦 1～2 個最關鍵的改進點，先肯定學生做得好的地方，再用「蘇格拉底式反問句」引導學生自己發現問題並動手修改。',
    '4. 如果學生的題目其實偏向「推論／詮釋／心得」（例如問「你覺得老闆是不是好人？」），請用反問引導他回頭檢查：「這題的答案有直接寫在文章的哪一句裡嗎？如果我們想改成『在文章裡直接找得到線索』的題目，可以改問故事裡的哪一個具體細節呢？」',
    '5. 如果學生的題目已經非常符合 PIRLS 訊息提取層次且問法清楚、選項優良，請大大稱讚他，並鼓勵他切換到「答題模式」考考小墨！',
    '6. 回答簡潔友善（120～220 字左右），絕不使用簡體字或大陸用語。',
    '',
    '【輸出格式】請嚴格輸出 JSON 物件，欄位如下：',
    '{',
    '  "reply": "你的蘇格拉底式引導對話內容（先肯定，再提 1～2 個引導思考的反問句，絕不直接代寫答案或完整題目）",',
    '  "focusAspect": "這次討論的檢核焦點（例如：確認是否符合訊息提取、讓題幹更具體、檢查選項誘答、題目很棒可以測試囉！）",',
    '  "socraticQuestions": ["挑出 1～2 句核心反問，方便畫面做成思考卡片"],',
    '  "hintParagraphs": [數字陣列，最多 2 個建議學生回頭重讀的段落編號；若不需要可回空陣列 []],',
    '  "readiness": "needs_work" 或 "getting_close" 或 "great"',
    '}'
  ].join('\n');
}

/**
 * 組合傳送給 Gemini API 的 contents 陣列
 */
function buildGeminiContents_(mode, numberedArticle, questionSummary, history, userMessage) {
  const contents = [];

  const contextHeader = [
    '以下是閱讀文本（已標註段號）：',
    numberedArticle,
    '',
    '以下是學生目前編輯的題目：',
    questionSummary
  ].join('\n');

  if (mode === 'answer') {
    contents.push({
      role: 'user',
      parts: [{
        text: contextHeader + '\n\n請以「答題模式」回答這道題目，並詳細說明你的文本線索（段落編號與原文引句）。'
      }]
    });
    return contents;
  }

  // 引導模式支援多輪蘇格拉底對話
  if (history.length === 0) {
    contents.push({
      role: 'user',
      parts: [{
        text: contextHeader + '\n\n請先檢視我目前寫的這道題目，用蘇格拉底式提問引導我思考可以怎麼修改（記住：不要直接告訴我答案，也不要直接幫我改好題目）。' +
          (userMessage ? ('\n\n學生補充說：' + userMessage) : '')
      }]
    });
  } else {
    // 第一輪注入文本上下文與初始檢視請求
    contents.push({
      role: 'user',
      parts: [{
        text: '以下是閱讀文本（已標註段號）：\n' + numberedArticle + '\n\n我們正在進行「蘇格拉底式出題引導」對話。'
      }]
    });
    contents.push({
      role: 'model',
      parts: [{
        text: '好的，我已仔細讀完文章，接下來我會用蘇格拉底式提問引導你修改題目，絕不直接給答案或代寫題目！'
      }]
    });

    history.forEach(turn => {
      contents.push({
        role: turn.role === 'model' ? 'model' : 'user',
        parts: [{ text: turn.text }]
      });
    });

    const latestPrompt = [
      '【學生目前最新版本的題目】',
      questionSummary,
      '',
      userMessage
        ? ('學生回覆／想法：' + userMessage)
        : '我已經修改好題目了，請再幫我看看並用蘇格拉底式提問引導我！'
    ].join('\n');

    contents.push({
      role: 'user',
      parts: [{ text: latestPrompt }]
    });
  }

  return contents;
}

/**
 * 呼叫 Gemini generateContent API（含多模型 fallback 與動態探索最新可用模型）
 */
function callGeminiWithFallback_(apiKey, primaryModel, systemInstruction, contents, mode) {
  const seen = {};
  const modelsToTry = [];
  const addCandidate = (m) => {
    const clean = String(m || '').replace(/^models\//, '').trim();
    if (clean && !seen[clean]) {
      seen[clean] = true;
      modelsToTry.push(clean);
    }
  };

  addCandidate(primaryModel);
  (CONFIG.FALLBACK_MODELS || []).forEach(addCandidate);

  let lastError = '未知錯誤';
  let discovered = false;

  for (let i = 0; i < modelsToTry.length; i++) {
    const model = modelsToTry[i];
    const url = 'https://generativelanguage.googleapis.com/v1beta/models/' +
      encodeURIComponent(model) + ':generateContent';

    const requestBody = {
      systemInstruction: {
        parts: [{ text: systemInstruction }]
      },
      contents: contents,
      generationConfig: {
        temperature: mode === 'answer' ? 0.25 : 0.6,
        maxOutputTokens: 2048,
        responseMimeType: 'application/json'
      }
    };

    try {
      const resp = UrlFetchApp.fetch(url, {
        method: 'post',
        contentType: 'application/json',
        headers: {
          'x-goog-api-key': apiKey
        },
        payload: JSON.stringify(requestBody),
        muteHttpExceptions: true
      });

      const code = resp.getResponseCode();
      const rawText = resp.getContentText();

      if (code >= 200 && code < 300) {
        const json = JSON.parse(rawText);
        const textOut = extractGeminiText_(json);
        if (!textOut) {
          lastError = 'Gemini 回傳內容為空（可能觸發安全過濾）。';
          continue;
        }
        const parsed = parseModelJson_(textOut);
        if (parsed) {
          return { ok: true, modelUsed: model, parsed: parsed };
        }
        lastError = '無法解析 AI 回傳之 JSON 格式。';
        continue;
      }

      // 404 / 429 / 503 時嘗試 fallback，若候選都用盡則動態查詢可用模型
      lastError = 'Gemini API HTTP ' + code + '：' + extractApiErrorMessage_(rawText);
      if (code === 400 || code === 401 || code === 403) {
        break;
      }
      if (i === modelsToTry.length - 1 && !discovered) {
        discovered = true;
        discoverAvailableFlashModels_(apiKey).forEach(addCandidate);
      }
    } catch (fetchErr) {
      lastError = '連線 Gemini API 失敗：' + String(fetchErr && fetchErr.message ? fetchErr.message : fetchErr);
    }
  }

  return { ok: false, error: lastError };
}

/**
 * 動態查詢此 API Key 支援 generateContent 之最新可用 Gemini 模型（優先 flash）
 */
function discoverAvailableFlashModels_(apiKey) {
  try {
    const resp = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=50', {
      method: 'get',
      headers: { 'x-goog-api-key': apiKey },
      muteHttpExceptions: true
    });
    if (resp.getResponseCode() !== 200) return [];
    const data = JSON.parse(resp.getContentText());
    const models = (data && data.models) || [];
    const usable = models
      .filter(m =>
        m && m.name &&
        Array.isArray(m.supportedGenerationMethods) &&
        m.supportedGenerationMethods.indexOf('generateContent') !== -1 &&
        /^models\/gemini-/i.test(m.name) &&
        !/(embedding|imagen|veo|tts|audio|live|robotics|computer-use)/i.test(m.name)
      )
      .map(m => m.name.replace(/^models\//, ''));

    // 優先排序：含 flash 且非 lite -> 其他 flash -> 其餘 gemini
    usable.sort((a, b) => {
      const score = (name) => {
        if (/flash/i.test(name) && !/lite|8b/i.test(name)) return 3;
        if (/flash/i.test(name)) return 2;
        return 1;
      };
      const diff = score(b) - score(a);
      return diff !== 0 ? diff : b.localeCompare(a);
    });
    return usable.slice(0, 4);
  } catch (e) {
    return [];
  }
}

/**
 * 儲存去識別化學習成果至 Google Sheets（選配功能）
 */
function handleSaveRecord_(payload) {
  const studentCode = sanitizeText_(payload.studentCode, 20);
  if (!/^[A-Za-z0-9_-]{2,20}$/.test(studentCode)) {
    return {
      ok: false,
      error: '班級座號代號請輸入 2～20 碼英數字（例如 50101），請勿輸入真實姓名。'
    };
  }

  const articleId = String(payload.articleId || '').trim();
  const article = ARTICLES[articleId];
  if (!article) {
    return { ok: false, error: '無效的文章代號。' };
  }

  const shortQ = sanitizeText_(payload.shortAnswerQuestion, CONFIG.MAX_QUESTION_LEN);
  const shortA = sanitizeText_(payload.shortAnswerRef, 180);
  const mcQ = sanitizeText_(payload.mcQuestion, CONFIG.MAX_QUESTION_LEN);
  const mcOpts = payload.mcOptions || {};
  const mcOptsStr = ['A', 'B', 'C', 'D']
    .map(k => k + '. ' + sanitizeText_(mcOpts[k], CONFIG.MAX_OPTION_LEN))
    .join(' | ');
  const mcAns = sanitizeText_(payload.mcCorrect, 5);
  const guideRounds = Math.min(99, Math.max(0, Number(payload.guideRounds) || 0));
  const answerTests = Math.min(99, Math.max(0, Number(payload.answerTests) || 0));

  const sheet = getOrInitSheet_();
  if (!sheet) {
    return {
      ok: false,
      error: '尚未綁定 Google 試算表。若要啟用雲端儲存，請在指令碼屬性新增 SPREADSHEET_ID（或將此 GAS 綁定至試算表）。'
    };
  }

  sheet.appendRow([
    new Date(),
    studentCode,
    article.genre + '｜' + article.title,
    shortQ,
    shortA,
    mcQ,
    mcOptsStr,
    mcAns,
    guideRounds,
    answerTests
  ]);

  return { ok: true, message: '已將你的學習成果（去識別化代號：' + studentCode + '）儲存至 Google 試算表！' };
}

function getOrInitSheet_() {
  const props = PropertiesService.getScriptProperties();
  const sheetId = (props.getProperty('SPREADSHEET_ID') || '').trim();
  let ss = null;

  if (sheetId) {
    ss = SpreadsheetApp.openById(sheetId);
  } else {
    try {
      ss = SpreadsheetApp.getActiveSpreadsheet();
    } catch (e) {
      ss = null;
    }
  }

  if (!ss) return null;

  let sheet = ss.getSheetByName(CONFIG.SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(CONFIG.SHEET_NAME);
    const headers = [
      '提交時間', '班級座號代號', '閱讀文本',
      '問答題題目', '問答題參考答案',
      '選擇題題目', '選擇題選項', '選擇題設定正解',
      '蘇格拉底引導輪數', '答題測試次數'
    ];
    sheet.appendRow(headers);
    sheet.getRange(1, 1, 1, headers.length)
      .setBackground('#1B5E5A')
      .setFontColor('#FFFFFF')
      .setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function tryGetActiveSpreadsheetId_() {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    return ss ? ss.getId() : '';
  } catch (e) {
    return '';
  }
}

/* ========================= 工具函式 ========================= */

function formatQuestionSummary_(questionType, questionText, options, studentAnswer) {
  const lines = [];
  lines.push('題型：' + (questionType === 'short_answer' ? '問答題（PIRLS 訊息提取）' : '選擇題（PIRLS 訊息提取）'));
  lines.push('題目：' + questionText);
  if (questionType === 'multiple_choice' && options) {
    lines.push('選項：');
    ['A', 'B', 'C', 'D'].forEach(k => {
      if (options[k]) lines.push('  ' + k + '. ' + options[k]);
    });
  }
  if (studentAnswer) {
    lines.push('學生心中預設答案（僅供引導模式參考，答題模式不可盲從）：' + studentAnswer);
  }
  return lines.join('\n');
}

function sanitizeText_(val, maxLen) {
  if (val === null || val === undefined) return '';
  return String(val).replace(/\r\n/g, '\n').trim().slice(0, maxLen);
}

function sanitizeHistory_(rawHistory) {
  if (!Array.isArray(rawHistory)) return [];
  return rawHistory
    .slice(-CONFIG.MAX_HISTORY_TURNS)
    .map(item => ({
      role: item && item.role === 'model' ? 'model' : 'user',
      text: sanitizeText_(item && item.text, 450)
    }))
    .filter(item => item.text.length > 0);
}

function extractGeminiText_(json) {
  try {
    const candidates = json.candidates || [];
    if (!candidates.length) return '';
    const parts = (candidates[0].content && candidates[0].content.parts) || [];
    return parts.map(p => p.text || '').join('').trim();
  } catch (e) {
    return '';
  }
}

function parseModelJson_(text) {
  try {
    return JSON.parse(text);
  } catch (e) {
    // 嘗試去除 ```json ... ``` 包裹
    const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    try {
      return JSON.parse(cleaned);
    } catch (e2) {
      return null;
    }
  }
}

function extractApiErrorMessage_(rawText) {
  try {
    const obj = JSON.parse(rawText);
    if (obj && obj.error && obj.error.message) {
      return String(obj.error.message).slice(0, 200);
    }
  } catch (e) {
    // ignore
  }
  return String(rawText || '').slice(0, 150);
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
