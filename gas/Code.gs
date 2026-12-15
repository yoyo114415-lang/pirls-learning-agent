/**
 * ============================================================================
 * 學習代理人 — Google Apps Script 後端核心（GitHub Pages + GAS + Gemini API）
 * ============================================================================
 * 對應功能：
 * 1. 學生端：班級座號進入任務、閱讀教師指定文本、選擇題型與 PIRLS 閱讀層次出題、
 *    兩階段 AI 呼叫（先同儕獨立試答與找線索 -> 再進行一致性檢核與蘇格拉底引導）、
 *    每人次數與全任務次數控管、自動記錄至 Google 試算表。
 * 2. 教師端（需驗證 GAS 指令碼屬性 TEACHER_PASSCODE）：
 *    設定任務名稱與指定文本、自訂同儕答題／教師引導／其他條件提示詞、
 *    管理 Gemini API Key 與模型、開放班級／座號／次數上限、建立新任務重置次數、
 *    檢視完整出題紀錄與試算表連結。
 *
 * 【資安與最小權限設計】
 * - API Key 與教師管理密碼僅存於 PropertiesService，嚴禁硬編碼或印出日誌。
 * - 使用 HTTP Header (x-goog-api-key) 傳遞金鑰，不出現在 URL 中。
 * - 僅宣告 script.external_request 與 spreadsheets 最小權限。
 * - 學生僅使用「班級 + 座號」去識別化進入任務，不蒐集真實姓名或個資。
 * ============================================================================
 */

const SHEET_RECORD_NAME = '出題紀錄';
const PROP_CONFIG_KEY = 'APP_CONFIG_JSON';
const PROP_API_KEY = 'GEMINI_API_KEY';
const PROP_TEACHER_PASS = 'TEACHER_PASSCODE';
const PROP_USAGE_KEY = 'TASK_USAGE_JSON';

const FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-2.5-flash'];

const DEFAULT_ARTICLE_TEXT = [
  '【第 1 段】悅賓樓外，擠滿了看熱鬧的人群，就在靠窗二樓的竹簾後面，隱約可見一位白衣少年坐在那兒。悅賓樓裡，雖然每張桌上都擺滿了菜，卻沒人動筷子，大家全仰著頭，一句話也沒說，注意著二樓的動靜。',
  '【第 2 段】剛剛，悅賓樓的老闆親自端了一隻剛出爐香噴噴的燒雞，小心翼翼的推開二樓包廂的房門送了進去。雖然房門很快又被關上，但是一陣低沈的說話聲卻從門縫裡傳了出來。好奇的店小二躡手躡腳爬上樓，慢慢靠近門邊，耳朵才剛要貼到門上，「碰」的一聲，門被拉開來，老闆的頭上頂著還在冒煙的燒雞，一臉驚慌給推了出來。想不到，店小二就蹲在門口，兩人撞成一堆。他頭上的燒雞立刻越過走廊欄杆，直直往樓下落去。說時遲那時快，房裡飛出兩根筷子，叉住燒雞的翅膀，燒雞一下子飛落一樓門口的櫃臺。「咚！」有了那兩根筷子，燒雞竟然像個踩了高蹺的人一樣的站在櫃臺上，還輕輕的搖晃著。',
  '【第 3 段】這一幕教所有的客人看得目瞪口呆，望著那隻燒雞既驚訝又佩服。而跌成一堆的老闆和店小二更是嚇白了臉，連滾帶爬的從樓上滾到櫃臺前，老闆一把抓住店小二的衣領，發抖著說：「以後千萬……不可以再做這種事！」他吞了吞口水：「他說，只有我能上去，就是由我上去！」',
  '【第 4 段】要不是有老闆抓著，店小二嚇軟的腿恐怕是站不住了，此刻更是連話也答不出來，只有張大嘴巴猛點頭。',
  '【第 5 段】接著老闆對著廚房吆喝：「樓上客人不吃肉！換個石花拌豆腐、雪菜百頁卷、小黃瓜涼粉。」',
  '【第 6 段】然後轉頭對旁觀的客人說：「各位客倌，抱歉讓您受驚。小店準備了幾樣素菜，都是我們大廚的絕活，給各位壓壓驚。」',
  '【第 7 段】說到這兒，他擦擦額頭，接著說：「樓上的客倌說：『飯館怎麼像墓地一樣安靜呢？』所以拜託各位放輕鬆一點，聊聊天說說話吧。」',
  '【第 8 段】老闆這番話，像是按下了開關，大家開始舉起筷子挾菜、小聲說話，又不時斜著眼睛偷瞄櫃臺後面那個嚇得面無血色的店小二。',
  '【第 9 段】幾個時辰後，燒雞事件傳遍了寶慶府的大街小巷。',
  '【第 10 段】包打聽說：「喲！你們沒瞧見，武功高強得很，從二樓把燒雞送到一樓櫃臺上！」',
  '【第 11 段】聽的人配合著露出沒有親自參加的遺憾：「聽說那店小二嚇得尿褲子了！」',
  '【第 12 段】「這麼年輕，就練就這一身的本事。不曉得……他是打哪兒來的？」有人好奇的打聽。',
  '【第 13 段】「我問過……」包打聽轉頭看看四周，壓低聲音：「老闆也不好明說，彆彆扭扭的指了指京城的方向，說了個『皇』字！」',
  '【第 14 段】「大內高手！」有人驚呼起來，又趕忙用手捂住嘴巴：「不曉得他來做什麼？」',
  '【第 15 段】那個「包打聽」還是一臉神祕：「聽說，是為太后娘娘蒐集素食菜單！」',
  '【第 16 段】「嗯！聽說當今聖上和太后不喜歡殺生，不僅自己吃素，也鼓勵大家一起吃素。」',
  '【第 17 段】有人附和起來：「說老實話，吃素有益健康，而且悅賓樓的素菜真好吃，清爽可口。」',
  '【第 18 段】「咱們這麼說好了，明天中午去悅賓樓，他吃什麼素菜，咱們也點什麼素菜！」大家全同意了。',
  '【第 19 段】接下來的幾天，悅賓樓裡鬧哄哄的，有的人是為了看那個白衣少年，有的則是來吃素菜。可惜的是，白衣少年只坐在靠窗竹簾後面，除了老闆，誰也進不了二樓的包廂，見不到他的真面目，但是大家對於素菜卻是讚不絕口。',
  '【第 20 段】半個月後的一個深夜，所有的人都落入沉沉的夢鄉，只有悅賓樓的廚房燈火通明，老闆和白衣少年正在燈下對坐著。',
  '【第 21 段】老闆向少年舉杯：「這半個月有勞你了。」白衣少年面無表情。',
  '【第 22 段】老闆一口飲盡杯中的酒，接著說：「你出現的目的已經達到，可以功成身退了。」',
  '【第 23 段】杯子還未放下，桌子「咚」的一聲被震離了原來的位子。瞬間老闆已飛身到白衣少年身旁，雙掌向他胸前抓去。白衣少年還是面無表情坐著。',
  '【第 24 段】只見老闆抓住白衣少年，扯開他的白袍，露出竹子紮成的骨架，一齊全部塞進灶口，在熊熊的火焰中很快的只剩下一堆灰燼。',
  '【第 25 段】「他回京去了！」當大家打聽白衣少年的下落時，老闆一副不勝惋惜的樣子：「雖然，剛開始把我們嚇壞了，但他不多話，是個好客人！」',
  '【第 26 段】白衣少年沒能繼續坐在窗邊，確實讓大家有些遺憾，但他坐過的那張桌子，卻得事先排上半個月的隊預訂才坐得到。'
].join('\n\n');

const DEFAULT_CONFIG = {
  rev: 1,
  open: true,
  title: '白衣少年（故事體）',
  text: DEFAULT_ARTICLE_TEXT,
  trialPrompt: [
    '你是一位認真的國小高年級學習夥伴，請只依據「閱讀文本」中明確寫出的內容回答同學出的題目。',
    '1. 若為選擇題（單選或複選），請明確選出對應選項並說明內容；若為問答題，請簡潔完整作答。',
    '2. 務必說明為何如此回答的「文本線索」，直接引用文章中的段落編號與關鍵原句。',
    '3. 若文章中找不到明確線索、題意模糊或選項矛盾，請誠實說明找不到依據的原因，不要自行腦補文章沒寫的事實。'
  ].join('\n'),
  guidePrompt: [
    '你是一位溫暖且善於使用「蘇格拉底式提問」的國小高年級閱讀教學引導者。',
    '請根據閱讀文本、學生設定的題型、PIRLS 閱讀層次、題目與選項、學生預期答案，以及同儕 AI 的試答結果，提供檢核與引導：',
    '1. 一致性檢核：簡潔判斷同儕 AI 的回答與學生預期答案是否一致（例如：一致／部分一致／不一致），並說明原因。',
    '2. 優點：先具體肯定學生這次出題做得好的地方。',
    '3. 修改建議（蘇格拉底式引導）：絕對不要直接給出標準答案，也絕對不要直接幫學生寫好「修改後的完整題目或選項」！請透過 1～3 個溫和、具體的反問句，引導學生自己檢查是否符合指定的 PIRLS 閱讀層次（特別是「直接提取訊息」是否能直接從文中找到明確句子）、題幹是否清楚、選項誘答是否合理，讓學生能自己動手修改題目。'
  ].join('\n'),
  otherPrompt: '一律使用台灣繁體中文，語氣親切鼓勵，用詞適合國小五、六年級學生閱讀，回覆簡潔清楚。',
  model: 'gemini-3.5-flash-lite',
  classes: '501,502,503,601,602',
  maxSeat: 40,
  perStudent: 8,
  total: 500
};

const RECORD_HEADERS = [
  '時間', '任務版次', '班級', '座號', '任務名稱',
  '題型', '閱讀層次', '題目', '選項', '預期答案',
  'AI 試答', '文本線索', '一致性檢核', '優點', '修改建議', '摘要判定'
];

/* ========================= HTTP 入口（雙入口：GAS 網頁 + GitHub Pages API） ========================= */

function doGet(e) {
  if (e && e.parameter && e.parameter.api === '1') {
    const cfg = loadConfig_();
    const props = PropertiesService.getScriptProperties();
    return jsonResponse_({
      ok: true,
      service: '學習代理人 GAS 後端',
      open: Boolean(cfg.open),
      title: cfg.title,
      hasKey: Boolean((props.getProperty(PROP_API_KEY) || '').trim()),
      hasTeacherPass: Boolean((props.getProperty(PROP_TEACHER_PASS) || '').trim()),
      model: cfg.model || DEFAULT_CONFIG.model
    });
  }

  return HtmlService.createHtmlOutputFromFile('index')
    .setTitle('學習代理人')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1.0')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/* ---------- 供 GAS 內建網頁 (google.script.run) 呼叫之公開函式 ---------- */
function rpcStudentInfo() { return studentInfo_(); }
function rpcStudentStart(classroom, seat) { return studentStart_(classroom, seat); }
function rpcStudentReview(payload) { return studentReview_(payload || {}); }
function rpcTeacherGet(passcode) { verifyTeacherPass_(passcode); return teacherGet_(); }
function rpcTeacherSave(passcode, body) { verifyTeacherPass_(passcode); return teacherSave_(body || {}); }
function rpcTeacherHistory(passcode) { verifyTeacherPass_(passcode); return teacherHistory_(); }

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse_({ ok: false, error: '未收到請求內容。' });
    }
    let payload;
    try {
      payload = JSON.parse(e.postData.contents);
    } catch (err) {
      return jsonResponse_({ ok: false, error: '請求不是合法 JSON 格式。' });
    }

    const action = String(payload.action || '').trim();
    switch (action) {
      case 'studentInfo':
        return jsonResponse_({ ok: true, data: studentInfo_() });
      case 'studentStart':
        return jsonResponse_({ ok: true, data: studentStart_(payload.classroom, payload.seat) });
      case 'studentReview':
        return jsonResponse_({ ok: true, data: studentReview_(payload) });
      case 'teacherGet':
        verifyTeacherPass_(payload.passcode);
        return jsonResponse_({ ok: true, data: teacherGet_() });
      case 'teacherSave':
        verifyTeacherPass_(payload.passcode);
        return jsonResponse_({ ok: true, data: teacherSave_(payload.body || {}) });
      case 'teacherHistory':
        verifyTeacherPass_(payload.passcode);
        return jsonResponse_({ ok: true, data: teacherHistory_() });
      default:
        return jsonResponse_({ ok: false, error: '不支援的操作類型：' + action });
    }
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: String(err && err.message ? err.message : err)
    });
  }
}

/* ========================= 學生端業務邏輯 ========================= */

function studentInfo_() {
  const cfg = loadConfig_();
  const hasKey = Boolean((PropertiesService.getScriptProperties().getProperty(PROP_API_KEY) || '').trim());
  return {
    open: Boolean(cfg.open && hasKey),
    hasKey: hasKey,
    title: cfg.title
  };
}

function studentStart_(rawClassroom, rawSeat) {
  const cfg = loadConfig_();
  const hasKey = Boolean((PropertiesService.getScriptProperties().getProperty(PROP_API_KEY) || '').trim());
  if (!cfg.open || !hasKey) {
    throw new Error('任務目前尚未開放，請洽詢老師。');
  }

  const identity = validateStudentIdentity_(cfg, rawClassroom, rawSeat);
  const usage = loadUsage_(cfg.rev);
  const usedByStudent = Number(usage.students[identity.key] || 0);
  const remaining = Math.max(0, cfg.perStudent - usedByStudent);

  return {
    classroom: identity.classroom,
    seat: identity.seat,
    rev: cfg.rev,
    title: cfg.title,
    text: cfg.text,
    remaining: remaining
  };
}

function studentReview_(payload) {
  const cfg = loadConfig_();
  const props = PropertiesService.getScriptProperties();
  const apiKey = (props.getProperty(PROP_API_KEY) || '').trim();

  if (!cfg.open) {
    throw new Error('任務已關閉，目前無法送出。');
  }
  if (!apiKey) {
    throw new Error('後端尚未設定 Gemini API Key，請通知老師設定。');
  }
  if (Number(payload.rev) !== Number(cfg.rev)) {
    throw new Error('老師已建立新任務，請點「離開任務」後重新進入。');
  }

  const identity = validateStudentIdentity_(cfg, payload.classroom, payload.seat);

  // 嚴格校驗表單欄位
  const allowedTypes = ['問答題', '單選題', '複選題'];
  const allowedLevels = ['不限', '直接提取訊息', '直接推論', '詮釋整合', '比較評估'];
  const qType = String(payload.type || '').trim();
  const level = String(payload.level || '').trim();

  if (allowedTypes.indexOf(qType) === -1) {
    throw new Error('不支援的題型。');
  }
  if (allowedLevels.indexOf(level) === -1) {
    throw new Error('不支援的閱讀層次。');
  }

  const question = sanitizeText_(payload.question, 1200);
  const choices = qType === '問答題' ? '' : sanitizeText_(payload.choices, 1600);
  const expected = sanitizeText_(payload.expected, 1000);

  if (!question) throw new Error('請先填寫題目。');
  if (qType !== '問答題' && !choices) throw new Error('選擇題請填寫選項（每行一個）。');
  if (!expected) throw new Error('請先填寫預期答案。');

  // 鎖定檢查配額（先檢查，成功取得 AI 回覆後再扣次數）
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const usage = loadUsage_(cfg.rev);
    const usedStudent = Number(usage.students[identity.key] || 0);
    if (usedStudent >= cfg.perStudent) {
      throw new Error('你的作答與引導次數已達上限（' + cfg.perStudent + ' 次）。');
    }
    if (usage.total >= cfg.total) {
      throw new Error('全班任務總次數已達上限，請洽詢老師。');
    }
  } finally {
    lock.releaseLock();
  }

  const model = (cfg.model || DEFAULT_CONFIG.model).trim();

  // ===== 階段 1：同儕試答（不提供預期答案，真正測試題目） =====
  const trialSystem = [
    cfg.trialPrompt || DEFAULT_CONFIG.trialPrompt,
    cfg.otherPrompt ? ('\n【其他條件】\n' + cfg.otherPrompt) : '',
    '\n【輸出格式】請嚴格輸出 JSON 物件，不要有額外文字：',
    '{',
    '  "answer": "你依據閱讀文本作答的結果",',
    '  "evidence": "你為何如此回答的文本線索（請引用段落與關鍵原句；若文中找不到請誠實說明）"',
    '}'
  ].join('\n');

  const trialUser = [
    '【任務名稱】' + cfg.title,
    '【閱讀文本】\n' + cfg.text,
    '\n【學生出的題目】',
    '題型：' + qType,
    '題目：' + question,
    choices ? ('選項：\n' + choices) : '',
    '\n請進行試答並列出文本線索。'
  ].filter(Boolean).join('\n');

  const trialRes = callGeminiJson_(apiKey, model, trialSystem, trialUser, 0.25);
  if (!trialRes.ok) {
    throw new Error('AI 試答失敗：' + trialRes.error);
  }
  const trialAnswer = sanitizeText_(trialRes.parsed.answer, 1500) || '（AI 未產生試答內容）';
  const trialEvidence = sanitizeText_(trialRes.parsed.evidence, 1500) || '（未列出文本線索）';

  // ===== 階段 2：一致性檢核 ＋ 蘇格拉底式引導改題 =====
  const guideSystem = [
    cfg.guidePrompt || DEFAULT_CONFIG.guidePrompt,
    cfg.otherPrompt ? ('\n【其他條件】\n' + cfg.otherPrompt) : '',
    '\n【輸出格式】請嚴格輸出 JSON 物件，不要有額外文字：',
    '{',
    '  "verdict": "一致性檢核結果與簡短說明（開頭請標示「一致：」、「部分一致：」或「不一致：」）",',
    '  "verdictTag": "一致" 或 "部分一致" 或 "不一致",',
    '  "strengths": "具體肯定學生這道題目做得好的優點",',
    '  "guidance": "蘇格拉底式修改建議（禁止直接給標準答案或直接代寫完整修改題目，請用 1～3 個引導思考的反問句幫助學生自行修改題目）"',
    '}'
  ].join('\n');

  const guideUser = [
    '【任務名稱】' + cfg.title,
    '【閱讀文本】\n' + cfg.text,
    '\n【學生命題資訊】',
    '題型：' + qType,
    '指定閱讀層次：' + level,
    '學生題目：' + question,
    choices ? ('學生選項：\n' + choices) : '',
    '學生預期答案：' + expected,
    '\n【同儕 AI 獨立試答結果（未看預期答案）】',
    'AI 試答：' + trialAnswer,
    'AI 找到的文本線索：' + trialEvidence,
    '\n請完成一致性檢核、優點與蘇格拉底式修改建議。'
  ].filter(Boolean).join('\n');

  const guideRes = callGeminiJson_(apiKey, trialRes.modelUsed || model, guideSystem, guideUser, 0.55);
  if (!guideRes.ok) {
    throw new Error('AI 引導失敗：' + guideRes.error);
  }

  const verdict = sanitizeText_(guideRes.parsed.verdict, 1200) || '待確認';
  const verdictTag = sanitizeText_(guideRes.parsed.verdictTag, 20) || extractVerdictTag_(verdict);
  const strengths = sanitizeText_(guideRes.parsed.strengths, 1500) || '你用心閱讀了文章並嘗試命題！';
  const guidance = sanitizeText_(guideRes.parsed.guidance, 1800) || '可以回頭檢查題目與文章線索是否完全對應喔！';

  // ===== 扣減配額並寫入試算表 =====
  let remaining = 0;
  const lock2 = LockService.getScriptLock();
  lock2.waitLock(10000);
  try {
    const usage = loadUsage_(cfg.rev);
    usage.students[identity.key] = Number(usage.students[identity.key] || 0) + 1;
    usage.total = Number(usage.total || 0) + 1;
    saveUsage_(usage);
    remaining = Math.max(0, cfg.perStudent - usage.students[identity.key]);
  } finally {
    lock2.releaseLock();
  }

  appendRecordRow_([
    Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy/MM/dd HH:mm:ss'),
    cfg.rev,
    identity.classroom,
    identity.seat,
    cfg.title,
    qType,
    level,
    question,
    choices,
    expected,
    trialAnswer,
    trialEvidence,
    verdict,
    strengths,
    guidance,
    verdictTag
  ]);

  return {
    remaining: remaining,
    modelUsed: trialRes.modelUsed,
    result: {
      answer: trialAnswer,
      evidence: trialEvidence,
      verdict: verdict,
      strengths: strengths,
      guidance: guidance
    }
  };
}

/* ========================= 教師端業務邏輯 ========================= */

function verifyTeacherPass_(rawPass) {
  const props = PropertiesService.getScriptProperties();
  const savedPass = (props.getProperty(PROP_TEACHER_PASS) || '').trim();
  if (!savedPass) {
    throw new Error('尚未設定教師管理密碼。請先到 GAS「專案設定 → 指令碼屬性」新增 TEACHER_PASSCODE（自訂一組密碼）即可登入教師端。');
  }
  const inputPass = String(rawPass || '').trim();
  if (!inputPass || inputPass !== savedPass) {
    throw new Error('教師管理密碼不正確，請重新輸入。');
  }
}

function teacherGet_() {
  const cfg = loadConfig_();
  const props = PropertiesService.getScriptProperties();
  const hasKey = Boolean((props.getProperty(PROP_API_KEY) || '').trim());
  const ss = getBoundSpreadsheet_();
  return {
    config: cfg,
    hasKey: hasKey,
    sheetUrl: ss ? ss.getUrl() : ''
  };
}

function teacherSave_(body) {
  const current = loadConfig_();
  const props = PropertiesService.getScriptProperties();

  const clearKey = Boolean(body.clearKey);
  const newApiKey = String(body.apiKey || '').trim();
  if (clearKey) {
    props.deleteProperty(PROP_API_KEY);
  } else if (newApiKey) {
    props.setProperty(PROP_API_KEY, newApiKey);
  }

  const nextRev = body.newTask ? (Number(current.rev || 1) + 1) : Number(current.rev || 1);
  const hasKeyNow = Boolean((props.getProperty(PROP_API_KEY) || '').trim());

  const updated = {
    rev: nextRev,
    open: Boolean(body.open) && hasKeyNow && !clearKey,
    title: sanitizeText_(body.title, 120) || DEFAULT_CONFIG.title,
    text: sanitizeText_(body.text, 16000) || DEFAULT_CONFIG.text,
    trialPrompt: sanitizeText_(body.trialPrompt, 5000) || DEFAULT_CONFIG.trialPrompt,
    guidePrompt: sanitizeText_(body.guidePrompt, 5000) || DEFAULT_CONFIG.guidePrompt,
    otherPrompt: sanitizeText_(body.otherPrompt, 5000),
    model: sanitizeText_(body.model, 80) || DEFAULT_CONFIG.model,
    classes: sanitizeText_(body.classes, 300) || DEFAULT_CONFIG.classes,
    maxSeat: clampInt_(body.maxSeat, 1, 99, DEFAULT_CONFIG.maxSeat),
    perStudent: clampInt_(body.perStudent, 1, 20, DEFAULT_CONFIG.perStudent),
    total: clampInt_(body.total, 1, 3000, DEFAULT_CONFIG.total)
  };

  props.setProperty(PROP_CONFIG_KEY, JSON.stringify(updated));
  if (body.newTask) {
    saveUsage_({ rev: nextRev, total: 0, students: {} });
  }

  return teacherGet_();
}

function teacherHistory_() {
  const sheet = getOrInitRecordSheet_();
  if (!sheet) {
    return { headers: RECORD_HEADERS, rows: [] };
  }
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) {
    return { headers: RECORD_HEADERS, rows: [] };
  }
  const startRow = Math.max(2, lastRow - 149); // 最多回傳最新 150 筆（防止過大）
  const values = sheet.getRange(startRow, 1, lastRow - startRow + 1, RECORD_HEADERS.length).getDisplayValues();
  values.reverse(); // 最新紀錄在最前面
  return {
    headers: RECORD_HEADERS,
    rows: values
  };
}

/* ========================= Gemini API 呼叫（含動態探索） ========================= */

function callGeminiJson_(apiKey, primaryModel, systemInstruction, userPrompt, temperature) {
  const seen = {};
  const candidates = [];
  const addModel = (m) => {
    const clean = String(m || '').replace(/^models\//, '').trim();
    if (clean && !seen[clean]) {
      seen[clean] = true;
      candidates.push(clean);
    }
  };
  addModel(primaryModel);
  FALLBACK_MODELS.forEach(addModel);

  let lastError = '未知錯誤';
  let discovered = false;

  for (let i = 0; i < candidates.length; i++) {
    const model = candidates[i];
    const url = 'https://generativelanguage.googleapis.com/v1beta/models/' +
      encodeURIComponent(model) + ':generateContent';

    const reqBody = {
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      generationConfig: {
        temperature: temperature,
        maxOutputTokens: 2048,
        responseMimeType: 'application/json'
      }
    };

    try {
      const resp = UrlFetchApp.fetch(url, {
        method: 'post',
        contentType: 'application/json',
        headers: { 'x-goog-api-key': apiKey },
        payload: JSON.stringify(reqBody),
        muteHttpExceptions: true
      });
      const code = resp.getResponseCode();
      const rawText = resp.getContentText();

      if (code >= 200 && code < 300) {
        const json = JSON.parse(rawText);
        const textOut = extractGeminiText_(json);
        const parsed = parseModelJson_(textOut);
        if (parsed) {
          return { ok: true, modelUsed: model, parsed: parsed };
        }
        lastError = '無法解析 AI 回傳的 JSON 格式。';
        continue;
      }

      lastError = 'HTTP ' + code + '：' + extractApiError_(rawText);
      if (code === 400 || code === 401 || code === 403) break;

      if (i === candidates.length - 1 && !discovered) {
        discovered = true;
        discoverFlashModels_(apiKey).forEach(addModel);
      }
    } catch (err) {
      lastError = String(err && err.message ? err.message : err);
    }
  }
  return { ok: false, error: lastError };
}

function discoverFlashModels_(apiKey) {
  try {
    const resp = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=50', {
      method: 'get',
      headers: { 'x-goog-api-key': apiKey },
      muteHttpExceptions: true
    });
    if (resp.getResponseCode() !== 200) return [];
    const list = (JSON.parse(resp.getContentText()).models || [])
      .filter(m =>
        m && m.name &&
        Array.isArray(m.supportedGenerationMethods) &&
        m.supportedGenerationMethods.indexOf('generateContent') !== -1 &&
        /^models\/gemini-/i.test(m.name) &&
        !/(embedding|imagen|veo|tts|audio|live|robotics|computer-use)/i.test(m.name)
      )
      .map(m => m.name.replace(/^models\//, ''));
    list.sort((a, b) => {
      const score = (n) => /flash/i.test(n) && !/lite|8b/i.test(n) ? 3 : (/flash/i.test(n) ? 2 : 1);
      return (score(b) - score(a)) || b.localeCompare(a);
    });
    return list.slice(0, 4);
  } catch (e) {
    return [];
  }
}

/* ========================= 資料儲存與工具函式 ========================= */

function loadConfig_() {
  const props = PropertiesService.getScriptProperties();
  const raw = props.getProperty(PROP_CONFIG_KEY);
  if (!raw) return Object.assign({}, DEFAULT_CONFIG);
  try {
    return Object.assign({}, DEFAULT_CONFIG, JSON.parse(raw));
  } catch (e) {
    return Object.assign({}, DEFAULT_CONFIG);
  }
}

function loadUsage_(rev) {
  const props = PropertiesService.getScriptProperties();
  const raw = props.getProperty(PROP_USAGE_KEY);
  if (raw) {
    try {
      const obj = JSON.parse(raw);
      if (obj && Number(obj.rev) === Number(rev)) {
        obj.students = obj.students || {};
        obj.total = Number(obj.total || 0);
        return obj;
      }
    } catch (e) {
      // reset below
    }
  }
  return { rev: Number(rev), total: 0, students: {} };
}

function saveUsage_(usage) {
  PropertiesService.getScriptProperties().setProperty(PROP_USAGE_KEY, JSON.stringify(usage));
}

function validateStudentIdentity_(cfg, rawClassroom, rawSeat) {
  const classroom = String(rawClassroom || '').trim();
  const seatNum = parseInt(String(rawSeat || '').trim(), 10);

  if (!classroom || !/^[A-Za-z0-9\u4e00-\u9fa5_-]{1,16}$/.test(classroom)) {
    throw new Error('請輸入正確的班級（例如 501）。');
  }

  const allowedClasses = String(cfg.classes || '')
    .split(/[,，、\s]+/)
    .map(s => s.trim())
    .filter(Boolean);

  if (allowedClasses.length > 0 && allowedClasses.indexOf(classroom) === -1) {
    throw new Error('班級「' + classroom + '」不在目前開放名單內（開放班級：' + allowedClasses.join('、') + '）。');
  }

  if (Number.isNaN(seatNum) || seatNum < 1 || seatNum > Number(cfg.maxSeat || 99)) {
    throw new Error('座號必須介於 1 到 ' + Number(cfg.maxSeat || 99) + ' 之間。');
  }

  return {
    classroom: classroom,
    seat: seatNum,
    key: classroom + '_' + seatNum
  };
}

function getBoundSpreadsheet_() {
  const id = (PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID') || '').trim();
  if (id) {
    try { return SpreadsheetApp.openById(id); } catch (e) { return null; }
  }
  try { return SpreadsheetApp.getActiveSpreadsheet(); } catch (e) { return null; }
}

function getOrInitRecordSheet_() {
  const ss = getBoundSpreadsheet_();
  if (!ss) return null;
  let sheet = ss.getSheetByName(SHEET_RECORD_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_RECORD_NAME);
    sheet.appendRow(RECORD_HEADERS);
    sheet.getRange(1, 1, 1, RECORD_HEADERS.length)
      .setBackground('#237556')
      .setFontColor('#FFFFFF')
      .setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function appendRecordRow_(rowValues) {
  try {
    const sheet = getOrInitRecordSheet_();
    if (sheet) sheet.appendRow(rowValues);
  } catch (e) {
    // 試算表寫入異常不中斷學生回饋顯示
  }
}

function extractVerdictTag_(verdict) {
  if (/不一致/.test(verdict)) return '不一致';
  if (/部分一致/.test(verdict)) return '部分一致';
  if (/一致/.test(verdict)) return '一致';
  return '已檢核';
}

function sanitizeText_(val, maxLen) {
  if (val === null || val === undefined) return '';
  return String(val).replace(/\r\n/g, '\n').trim().slice(0, maxLen);
}

function clampInt_(val, min, max, fallback) {
  const n = parseInt(String(val), 10);
  if (Number.isNaN(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function extractGeminiText_(json) {
  try {
    const parts = json.candidates[0].content.parts || [];
    return parts.map(p => p.text || '').join('').trim();
  } catch (e) {
    return '';
  }
}

function parseModelJson_(text) {
  if (!text) return null;
  try { return JSON.parse(text); } catch (e) {
    const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    try { return JSON.parse(cleaned); } catch (e2) { return null; }
  }
}

function extractApiError_(rawText) {
  try {
    const obj = JSON.parse(rawText);
    if (obj && obj.error && obj.error.message) return String(obj.error.message).slice(0, 180);
  } catch (e) {}
  return String(rawText || '').slice(0, 150);
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
