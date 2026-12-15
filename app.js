/**
 * PIRLS 閱讀出題學習代理人 — 前端核心邏輯
 * 特色：
 * 1. 全站 DOM 建構採用 document.createElement + textContent（零 XSS 風險）
 * 2. 支援 GitHub Pages -> GAS Web App (text/plain POST，無 CORS Preflight 問題)
 * 3. 支援雙文體（故事體／說明文）× 雙題型（問答題／選擇題）× 雙模式（答題／蘇格拉底引導）
 * 4. 內建「展示預覽模式」，未部署 GAS 前也能完整體驗介面與互動流程
 */
(function () {
  'use strict';

  const STORAGE_KEY_SETTINGS = 'pirls_agent_settings_v1';
  const STORAGE_KEY_DRAFT = 'pirls_agent_draft_v1';

  const ARTICLES = window.PIRLS_ARTICLES || {};
  const DEFAULT_GAS_URL = (window.APP_CONFIG && window.APP_CONFIG.DEFAULT_GAS_URL) || '';

  /* ========================= 狀態管理 ========================= */
  const state = {
    articleId: 'white_clad_youth',
    questionType: 'short_answer', // 'short_answer' | 'multiple_choice'
    mode: 'answer',               // 'answer' | 'guide'
    fontSizePx: 16.5,
    busy: false,
    gasUrl: DEFAULT_GAS_URL,
    demoMode: !DEFAULT_GAS_URL,
    studentCode: '',
    // 以 articleId 為鍵保存兩題型的編輯內容與互動紀錄
    work: {}
  };

  function getArticleWork(articleId) {
    if (!state.work[articleId]) {
      state.work[articleId] = {
        short_answer: {
          question: '',
          studentAnswer: '',
          answerResult: null,
          guideMessages: [], // [{ role: 'user'|'agent', text, meta }]
          guideHistory: [],  // [{ role: 'user'|'model', text }] 供後端多輪記憶
          answerTests: 0,
          guideRounds: 0
        },
        multiple_choice: {
          question: '',
          options: { A: '', B: '', C: '', D: '' },
          studentAnswer: '',
          answerResult: null,
          guideMessages: [],
          guideHistory: [],
          answerTests: 0,
          guideRounds: 0
        }
      };
    }
    return state.work[articleId];
  }

  function getCurrentTask() {
    return getArticleWork(state.articleId)[state.questionType];
  }

  /* ========================= DOM 輔助（零 XSS） ========================= */
  const $ = (id) => document.getElementById(id);

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach((key) => {
        const val = attrs[key];
        if (key === 'className') {
          node.className = val;
        } else if (key === 'text') {
          node.textContent = val;
        } else if (key.startsWith('on') && typeof val === 'function') {
          node.addEventListener(key.slice(2).toLowerCase(), val);
        } else if (val !== null && val !== undefined) {
          node.setAttribute(key, String(val));
        }
      });
    }
    if (Array.isArray(children)) {
      children.forEach((child) => {
        if (child === null || child === undefined) return;
        if (typeof child === 'string') {
          node.appendChild(document.createTextNode(child));
        } else {
          node.appendChild(child);
        }
      });
    }
    return node;
  }

  function clearNode(node) {
    while (node.firstChild) {
      node.removeChild(node.firstChild);
    }
  }

  let toastTimer = null;
  function showToast(message) {
    const toast = $('toast');
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.classList.remove('show');
    }, 2800);
  }

  /* ========================= 初始化與持久化 ========================= */
  function loadPersistedState() {
    try {
      const savedSettings = JSON.parse(localStorage.getItem(STORAGE_KEY_SETTINGS) || '{}');
      if (typeof savedSettings.gasUrl === 'string' && savedSettings.gasUrl.trim()) {
        state.gasUrl = savedSettings.gasUrl.trim();
      }
      if (typeof savedSettings.demoMode === 'boolean') {
        state.demoMode = savedSettings.demoMode;
      } else {
        state.demoMode = !state.gasUrl;
      }
      if (typeof savedSettings.studentCode === 'string') {
        state.studentCode = savedSettings.studentCode;
      }
    } catch (e) {
      // ignore storage errors
    }

    try {
      const savedWork = JSON.parse(localStorage.getItem(STORAGE_KEY_DRAFT) || '{}');
      if (savedWork && typeof savedWork === 'object') {
        state.work = savedWork;
      }
    } catch (e) {
      // ignore storage errors
    }
  }

  function saveSettingsToStorage() {
    try {
      localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify({
        gasUrl: state.gasUrl,
        demoMode: state.demoMode,
        studentCode: state.studentCode
      }));
    } catch (e) {
      // ignore
    }
  }

  function saveDraftToStorage() {
    try {
      localStorage.setItem(STORAGE_KEY_DRAFT, JSON.stringify(state.work));
    } catch (e) {
      // ignore
    }
  }

  /* ========================= 左欄：閱讀文本渲染與高亮 ========================= */
  function renderArticle() {
    const article = ARTICLES[state.articleId];
    if (!article) return;

    // 導覽列按鈕狀態
    document.querySelectorAll('.article-pill').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.article === state.articleId);
    });

    const genreTag = $('articleGenreTag');
    genreTag.textContent = article.genre;
    genreTag.className = 'tag ' + (article.genre === '故事體' ? 'tag-story' : 'tag-info');

    $('articleSubTag').textContent = article.genreTag;
    $('articleReadTime').textContent = article.readingMinutes;
    $('articleTitle').textContent = article.title;
    $('articleCredit').textContent = article.author + ' ｜ 出處：' + article.source;

    const body = $('articleBody');
    clearNode(body);

    article.paragraphs.forEach((text, idx) => {
      const pNum = idx + 1;
      const numLabel = String(pNum).padStart(2, '0');
      const row = el('div', {
        className: 'para-row',
        id: 'para-' + pNum,
        'data-para': pNum
      }, [
        el('span', { className: 'para-num', title: '第 ' + pNum + ' 段', text: numLabel }),
        el('p', { className: 'para-text', text: text })
      ]);
      body.appendChild(row);
    });

    clearHighlights();
    $('readerBody').scrollTop = 0;
  }

  function highlightParagraphs(paraNumbers, scrollToFirst) {
    clearHighlights();
    if (!Array.isArray(paraNumbers) || paraNumbers.length === 0) return;

    const validNums = [];
    paraNumbers.forEach((n) => {
      const num = parseInt(n, 10);
      const row = $('para-' + num);
      if (row) {
        row.classList.add('highlighted');
        validNums.push(num);
      }
    });

    if (validNums.length > 0) {
      $('highlightInfoText').textContent =
        '已標記文本線索：第 ' + validNums.join('、') + ' 段';
      $('clearHighlightBar').classList.add('visible');

      if (scrollToFirst) {
        const firstRow = $('para-' + validNums[0]);
        if (firstRow) {
          firstRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }
    }
  }

  function clearHighlights() {
    document.querySelectorAll('.para-row.highlighted').forEach((row) => {
      row.classList.remove('highlighted');
    });
    $('clearHighlightBar').classList.remove('visible');
  }

  function updateFontSize(delta) {
    if (delta === 0) {
      state.fontSizePx = 16.5;
    } else {
      state.fontSizePx = Math.min(22, Math.max(14, state.fontSizePx + delta));
    }
    $('articleBody').style.setProperty('--article-font-size', state.fontSizePx + 'px');
  }

  /* ========================= 右欄：出題編輯區同步 ========================= */
  function syncEditorFromState() {
    const task = getCurrentTask();
    const isMC = state.questionType === 'multiple_choice';

    // 頁籤切換與完成進度
    const articleWork = getArticleWork(state.articleId);
    const shortDone = articleWork.short_answer.question.trim().length > 0 &&
      (articleWork.short_answer.answerTests > 0 || articleWork.short_answer.guideRounds > 0);
    const mcDone = articleWork.multiple_choice.question.trim().length > 0 &&
      (articleWork.multiple_choice.answerTests > 0 || articleWork.multiple_choice.guideRounds > 0);

    const tabShort = $('tabShortAnswer');
    const tabMC = $('tabMultipleChoice');
    tabShort.classList.toggle('active', !isMC);
    tabShort.classList.toggle('done', shortDone);
    tabShort.setAttribute('aria-selected', String(!isMC));

    tabMC.classList.toggle('active', isMC);
    tabMC.classList.toggle('done', mcDone);
    tabMC.setAttribute('aria-selected', String(isMC));

    $('editorHeading').textContent = isMC
      ? '✏️ 設計一道「PIRLS 訊息提取」選擇題'
      : '✏️ 設計一道「PIRLS 訊息提取」問答題';

    $('shortAnswerFields').hidden = isMC;
    $('multipleChoiceFields').hidden = !isMC;

    $('questionInput').value = task.question || '';
    $('qCharCount').textContent = (task.question || '').length + ' / 300 字';

    if (isMC) {
      const opts = task.options || { A: '', B: '', C: '', D: '' };
      $('optA').value = opts.A || '';
      $('optB').value = opts.B || '';
      $('optC').value = opts.C || '';
      $('optD').value = opts.D || '';
      $('mcCorrectSelect').value = task.studentAnswer || '';
    } else {
      $('shortRefInput').value = task.studentAnswer || '';
    }
  }

  function syncStateFromEditor() {
    const task = getCurrentTask();
    task.question = $('questionInput').value;
    $('qCharCount').textContent = task.question.length + ' / 300 字';

    if (state.questionType === 'multiple_choice') {
      task.options = {
        A: $('optA').value,
        B: $('optB').value,
        C: $('optC').value,
        D: $('optD').value
      };
      task.studentAnswer = $('mcCorrectSelect').value;
    } else {
      task.studentAnswer = $('shortRefInput').value;
    }
    saveDraftToStorage();
  }

  function loadSample(kind) {
    const article = ARTICLES[state.articleId];
    if (!article || !article.samples) return;
    const key = (state.questionType === 'multiple_choice' ? 'mc_' : 'short_answer_') + kind;
    const sample = article.samples[key];
    if (!sample) return;

    const task = getCurrentTask();
    task.question = sample.question || '';
    task.studentAnswer = sample.studentAnswer || '';
    if (state.questionType === 'multiple_choice' && sample.options) {
      task.options = Object.assign({ A: '', B: '', C: '', D: '' }, sample.options);
    }

    syncEditorFromState();
    saveDraftToStorage();
    showToast('已載入：' + sample.label);
  }

  /* ========================= 模式切換與回饋區渲染 ========================= */
  function renderModeUI() {
    const isAnswer = state.mode === 'answer';

    $('modeAnswerBtn').classList.toggle('active', isAnswer);
    $('modeAnswerBtn').setAttribute('aria-pressed', String(isAnswer));
    $('modeGuideBtn').classList.toggle('active', !isAnswer);
    $('modeGuideBtn').setAttribute('aria-pressed', String(!isAnswer));

    const runBtn = $('runAgentBtn');
    runBtn.className = 'primary-btn ' + (isAnswer ? 'answer-theme' : 'guide-theme');
    runBtn.textContent = isAnswer
      ? '🔍 請小墨回答並說明文本線索'
      : '💡 請小智燈用蘇格拉底提問引導我改題';

    renderResponseStage();
  }

  function renderResponseStage() {
    const stage = $('responseStage');
    const followupBox = $('followupBox');
    clearNode(stage);

    const task = getCurrentTask();

    if (state.busy) {
      followupBox.classList.remove('visible');
      stage.appendChild(el('div', { className: 'loading-state' }, [
        el('div', { className: 'spinner ' + (state.mode === 'guide' ? 'guide' : '') }),
        el('span', {
          text: state.mode === 'answer'
            ? '小墨正在仔細閱讀文章、尋找文本線索中……'
            : '小智燈正在檢視你的題目、思考引導問題中……'
        })
      ]));
      return;
    }

    if (state.mode === 'answer') {
      followupBox.classList.remove('visible');
      if (!task.answerResult) {
        stage.appendChild(el('div', { className: 'empty-state' }, [
          el('div', { className: 'empty-state-icon', text: '🔍' }),
          el('h4', { className: 'empty-state-title', text: '準備好考考學習夥伴「小墨」了嗎？' }),
          el('p', {
            className: 'empty-state-desc',
            text: '寫完上方題目後，按下按鈕，小墨會根據文章內容作答，並標出對應段落與原句，說明他為什麼這樣回答。'
          })
        ]));
        return;
      }
      renderAnswerResult(stage, task.answerResult);
      return;
    }

    // 引導模式
    if (!task.guideMessages || task.guideMessages.length === 0) {
      followupBox.classList.remove('visible');
      stage.appendChild(el('div', { className: 'empty-state' }, [
        el('div', { className: 'empty-state-icon', text: '💡' }),
        el('h4', { className: 'empty-state-title', text: '讓「小智燈」陪你一起把題目修得更好！' }),
        el('p', {
          className: 'empty-state-desc',
          text: '小智燈不會直接給你答案或幫你代寫，而是透過蘇格拉底式提問，引導你檢查題目是否符合 PIRLS 訊息提取層次、題意清不清楚。'
        })
      ]));
      return;
    }

    const thread = el('div', { className: 'chat-thread', id: 'chatThread' });
    task.guideMessages.forEach((msg) => {
      if (msg.role === 'user') {
        thread.appendChild(el('div', { className: 'chat-bubble user', text: msg.text }));
      } else {
        thread.appendChild(buildGuideBubble(msg));
      }
    });
    stage.appendChild(thread);
    thread.scrollTop = thread.scrollHeight;
    followupBox.classList.add('visible');
  }

  function renderAnswerResult(container, res) {
    const wrapper = el('div', { className: 'answer-result-box' });

    const verdictClass = res.answerable === false ? 'warn' : 'ok';
    const verdictText = res.answerable === false
      ? '⚠️ 文章中找不到直接線索'
      : '✅ 已從文章找到文本線索';

    wrapper.appendChild(el('div', { className: 'agent-banner' }, [
      el('div', { className: 'agent-identity' }, [
        el('span', { className: 'agent-avatar ink', text: '墨' }),
        el('span', { text: '小墨的作答與線索說明' })
      ]),
      el('span', { className: 'verdict-pill ' + verdictClass, text: verdictText })
    ]));

    // 作答卡片
    wrapper.appendChild(el('div', { className: 'answer-main-card' }, [
      el('div', { className: 'sub-label', text: '小墨的回答' }),
      el('p', { className: 'answer-text', text: res.answer || '（未產生回答）' })
    ]));

    // 文本線索清單
    if (Array.isArray(res.clues) && res.clues.length > 0) {
      const cluesList = el('div', { className: 'clues-list' });
      cluesList.appendChild(el('div', { className: 'sub-label', text: '📌 文本線索依據（點擊段號高亮左側原文）' }));

      res.clues.forEach((clue) => {
        const pNum = parseInt(clue.paragraph, 10);
        const headChildren = [];
        if (!Number.isNaN(pNum) && pNum > 0) {
          headChildren.push(el('button', {
            type: 'button',
            className: 'para-jump-btn',
            text: '跳至第 ' + pNum + ' 段 ↗',
            onClick: () => highlightParagraphs([pNum], true)
          }));
        }
        cluesList.appendChild(el('div', { className: 'clue-item' }, [
          el('div', { className: 'clue-head' }, headChildren),
          clue.quote ? el('blockquote', { className: 'clue-quote', text: '「' + clue.quote + '」' }) : null,
          clue.explanation ? el('p', { className: 'clue-explain', text: clue.explanation }) : null
        ]));
      });
      wrapper.appendChild(cluesList);
    }

    // 完整理由
    if (res.reasoning) {
      wrapper.appendChild(el('div', { className: 'reasoning-block' }, [
        el('div', { className: 'sub-label', text: '🔎 為什麼我這樣回答？' }),
        el('div', { text: res.reasoning })
      ]));
    }

    // 小回饋
    if (res.pirlsTip) {
      wrapper.appendChild(el('div', { className: 'pirls-tip-note', text: '💬 小墨給出題者的回饋：' + res.pirlsTip }));
    }

    container.appendChild(wrapper);
  }

  function buildGuideBubble(msg) {
    const meta = msg.meta || {};
    const readinessMap = {
      needs_work: { text: '🔧 可以再調整喔', cls: 'warn' },
      getting_close: { text: '🌱 越來越接近好題目了', cls: 'warn' },
      great: { text: '🌟 很棒的 PIRLS 訊息提取題！', cls: 'ok' }
    };
    const rInfo = readinessMap[meta.readiness] || null;

    const metaRowChildren = [
      el('div', { className: 'agent-identity' }, [
        el('span', { className: 'agent-avatar lamp', text: '燈' }),
        el('span', { text: '小智燈（蘇格拉底引導）' })
      ])
    ];

    const rightTags = [];
    if (meta.focusAspect) {
      rightTags.push(el('span', { className: 'focus-badge', text: '焦點：' + meta.focusAspect }));
    }
    if (rInfo) {
      rightTags.push(el('span', { className: 'verdict-pill ' + rInfo.cls, text: rInfo.text }));
    }
    if (rightTags.length > 0) {
      metaRowChildren.push(el('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;' }, rightTags));
    }

    const children = [
      el('div', { className: 'socratic-meta' }, metaRowChildren),
      el('div', { text: msg.text || '' })
    ];

    if (Array.isArray(meta.socraticQuestions) && meta.socraticQuestions.length > 0) {
      const qList = el('ul', { className: 'socratic-q-list' });
      meta.socraticQuestions.forEach((q) => {
        qList.appendChild(el('li', { text: q }));
      });
      children.push(el('div', { className: 'socratic-questions-box' }, [
        el('div', { className: 'socratic-q-title', text: '🤔 動腦想一想（不急，你可以邊想邊改上方題目）：' }),
        qList
      ]));
    }

    if (Array.isArray(meta.hintParagraphs) && meta.hintParagraphs.length > 0) {
      const hintRow = el('div', { className: 'hint-paras-row' }, [
        el('span', { text: '建議回頭翻閱：' })
      ]);
      meta.hintParagraphs.forEach((pNum) => {
        const num = parseInt(pNum, 10);
        if (!Number.isNaN(num) && num > 0) {
          hintRow.appendChild(el('button', {
            type: 'button',
            className: 'para-jump-btn',
            text: '第 ' + num + ' 段 ↗',
            onClick: () => highlightParagraphs([num], true)
          }));
        }
      });
      children.push(hintRow);
    }

    return el('div', { className: 'chat-bubble agent' }, children);
  }

  function renderErrorInStage(errMsg) {
    const stage = $('responseStage');
    const banner = el('div', { className: 'error-banner' }, [
      el('strong', { text: '無法取得 AI 回覆：' }),
      el('span', { text: errMsg })
    ]);
    stage.prepend(banner);
  }

  /* ========================= 核心請求：呼叫 GAS 或離線模擬 ========================= */
  function validateCurrentQuestion() {
    syncStateFromEditor();
    const task = getCurrentTask();
    const q = (task.question || '').trim();
    if (!q) {
      showToast('請先輸入你設計的題目，或點「載入示範題」試試看！');
      $('questionInput').focus();
      return false;
    }
    if (state.questionType === 'multiple_choice') {
      const filled = ['A', 'B', 'C', 'D'].filter((k) => (task.options[k] || '').trim().length > 0);
      if (filled.length < 2) {
        showToast('選擇題請至少填寫 2 個選項（建議填滿 A～D）。');
        $('optA').focus();
        return false;
      }
    }
    return true;
  }

  async function invokeAgent(userFollowupText) {
    if (state.busy) return;
    if (!validateCurrentQuestion()) return;

    const task = getCurrentTask();
    const isGuide = state.mode === 'guide';

    if (isGuide && userFollowupText) {
      task.guideMessages.push({ role: 'user', text: userFollowupText });
    }

    state.busy = true;
    $('runAgentBtn').disabled = true;
    renderResponseStage();

    try {
      let result;
      if (state.demoMode || !state.gasUrl) {
        await delay(650);
        result = runLocalDemoSimulator(state.articleId, state.questionType, state.mode, task, userFollowupText);
      } else {
        result = await callGasApi({
          action: 'agent',
          articleId: state.articleId,
          mode: state.mode,
          questionType: state.questionType,
          question: task.question,
          options: state.questionType === 'multiple_choice' ? task.options : null,
          studentAnswer: task.studentAnswer,
          history: isGuide ? task.guideHistory : [],
          userMessage: userFollowupText || ''
        });
      }

      if (!result || !result.ok) {
        throw new Error((result && result.error) || '後端回傳未知錯誤。');
      }

      if (state.mode === 'answer') {
        task.answerResult = result.data;
        task.answerTests = (task.answerTests || 0) + 1;
        if (Array.isArray(result.data.citedParagraphs) && result.data.citedParagraphs.length > 0) {
          highlightParagraphs(result.data.citedParagraphs, true);
        }
      } else {
        const d = result.data || {};
        task.guideMessages.push({
          role: 'agent',
          text: d.reply || '',
          meta: {
            focusAspect: d.focusAspect,
            socraticQuestions: d.socraticQuestions,
            hintParagraphs: d.hintParagraphs,
            readiness: d.readiness
          }
        });
        // 同步更新多輪對話歷史
        const userRecord = userFollowupText
          ? ('學生回覆：' + userFollowupText + '（目前題目：' + task.question + '）')
          : ('請檢視我的題目：' + task.question);
        task.guideHistory.push({ role: 'user', text: userRecord });
        task.guideHistory.push({ role: 'model', text: d.reply || '' });
        if (task.guideHistory.length > 12) {
          task.guideHistory = task.guideHistory.slice(-12);
        }
        task.guideRounds = (task.guideRounds || 0) + 1;
      }

      saveDraftToStorage();
      state.busy = false;
      $('runAgentBtn').disabled = false;
      syncEditorFromState();
      renderResponseStage();
    } catch (err) {
      state.busy = false;
      $('runAgentBtn').disabled = false;
      renderResponseStage();
      renderErrorInStage(err.message || String(err));
    }
  }

  async function callGasApi(payload) {
    if (!state.gasUrl || !state.gasUrl.startsWith('https://')) {
      throw new Error('請先點右上角「連線設定」輸入正確的 GAS Web App 網址（或切換回展示預覽模式）。');
    }

    // 關鍵：使用 text/plain 避免觸發 GAS 不支援的 CORS OPTIONS Preflight
    const resp = await fetch(state.gasUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });

    if (!resp.ok) {
      throw new Error('HTTP ' + resp.status + '：請確認 GAS Web App 已部署且「誰可以存取」設為「所有人」。');
    }

    const text = await resp.text();
    try {
      return JSON.parse(text);
    } catch (e) {
      throw new Error('GAS 回傳的不是 JSON 格式，請檢查部署權限是否設定為「所有人（Anyone）」。');
    }
  }

  /* ========================= 離線展示預覽模擬器 ========================= */
  function runLocalDemoSimulator(articleId, qType, mode, task, userFollowupText) {
    const article = ARTICLES[articleId];
    const q = (task.question || '').trim();

    // 偵測偏心得／價值判斷／開放猜測的關鍵詞
    const opinionPattern = /(你覺得|你認為|對不對|好不好|喜歡|如果你是|會怎麼想|為什麼作者|有什麼心得|想像|長大以後)/;
    const vaguePattern = /^(這個人|他|它|這裡|那個)/;

    if (mode === 'guide') {
      if (opinionPattern.test(q)) {
        return {
          ok: true,
          mode: 'guide',
          data: {
            reply: '你很會針對文章延伸思考，這點很棒！不過我們這次練習的是 PIRLS「直接提取訊息」層次，答案必須在文章裡找得到明確寫出來的句子喔。你可以回頭想想看這道題目能不能直接用螢光筆在文章畫出答案？',
            focusAspect: '區分「個人心得」與「直接提取訊息」',
            socraticQuestions: [
              '如果請同學回答你這題，他們能在文章裡找到「唯一、明確寫出來的句子」當答案嗎？',
              '如果我們想把題目改成「從文章直接找得到事實線索」的問法，文章裡哪一個具體動作、物品或對話最吸引你？'
            ],
            hintParagraphs: articleId === 'white_clad_youth' ? [2, 5] : [4, 8],
            readiness: 'needs_work'
          }
        };
      }

      if (qType === 'multiple_choice') {
        const opts = task.options || {};
        const optVals = ['A', 'B', 'C', 'D'].map((k) => (opts[k] || '').trim());
        const emptyCount = optVals.filter((v) => !v).length;
        const sillyOpt = optVals.some((v) => /(籃球|沒講|外星人|以上都對但)/.test(v));

        if (vaguePattern.test(q) || q.length < 10) {
          return {
            ok: true,
            mode: 'guide',
            data: {
              reply: '你已經抓到故事的結局橋段了，很有想法！但我發現你的題幹寫得稍微簡短了一點，如果沒先說清楚「這個人」是誰，作答的同學可能會猶豫不決喔。',
              focusAspect: '讓題幹人物與情境更明確',
              socraticQuestions: [
                '文章裡有好幾位角色，如果不指明名字，同學會不會搞混你在問誰呢？',
                '檢查一下你的四個選項：有沒有哪個選項跟故事背景完全無關，讓同學一眼就刪掉，反而失去思考挑戰性？'
              ],
              hintParagraphs: articleId === 'white_clad_youth' ? [24, 25] : [6, 8],
              readiness: 'needs_work'
            }
          };
        }

        if (emptyCount > 0 || sillyOpt) {
          return {
            ok: true,
            mode: 'guide',
            data: {
              reply: '你的題幹方向很接近 PIRLS 訊息提取層次喔！接下來我們一起當「品管小偵探」，檢查一下四個選項的設計是不是一樣嚴謹。',
              focusAspect: '優化選擇題干擾選項品質',
              socraticQuestions: [
                '四個選項裡，有沒有哪幾個選項「同時都是對的」，或是寫得太明顯一看就知道是錯的？',
                '能不能從文章其他段落借用真實出現過的詞彙來當干擾選項，讓題目更像真正的閱讀測驗？'
              ],
              hintParagraphs: articleId === 'white_clad_youth' ? [5, 24] : [6, 8],
              readiness: 'getting_close'
            }
          };
        }

        return {
          ok: true,
          mode: 'guide',
          data: {
            reply: userFollowupText
              ? '太棒了！你根據剛剛的討論調整得很仔細，這道選擇題不僅題意清楚、四個選項設計也很合理，而且答案能直接從文章提取出來。快切換到「答題模式」考考小墨吧！'
              : '哇！你這道選擇題的題幹很清楚，而且對應到文章裡明確寫出來的細節，四個選項也沒有過於離譜的破綻。出得非常符合 PIRLS 訊息提取標準喔！',
            focusAspect: '題目品質優良，準備進入答題測試！',
            socraticQuestions: [
              '在考小墨之前，最後確認一次：你心中唯一正確的選項，能在哪一段找到逐字對應的線索呢？'
            ],
            hintParagraphs: [],
            readiness: 'great'
          }
        };
      }

      // 問答題的模擬引導
      if (q.length < 12 || vaguePattern.test(q)) {
        return {
          ok: true,
          mode: 'guide',
          data: {
            reply: '你有抓到文章裡的線索方向，很不錯喔！不過這個問題目前稍微簡短了一點，如果把「問哪一位角色、在哪個事件裡」說得更清楚，答題的同學會更容易鎖定範圍。',
            focusAspect: '補充題幹中的關鍵情境與對象',
            socraticQuestions: [
              '你希望同學回答的是哪一段發生的事？題目裡有沒有提供足夠的提示詞幫他定位？',
              '這題的答案需要寫幾點（例如「哪三道菜」或「哪兩個原因」）？先在題目裡講清楚會不會更精準？'
            ],
            hintParagraphs: articleId === 'white_clad_youth' ? [2, 5] : [4, 10],
            readiness: 'getting_close'
          }
        };
      }

      return {
        ok: true,
        mode: 'guide',
        data: {
          reply: '很棒喔！你的這道問答題問法很具體，而且線索明確寫在文章裡，非常符合 PIRLS「直接提取訊息」的精神！要不要現在就切換到「答題模式」，看看小墨能不能順利找出你藏在文章裡的線索？',
          focusAspect: '符合 PIRLS 訊息提取標準',
          socraticQuestions: [
            '如果小墨回答時只寫了一半的細節，你覺得你的題幹提示夠不夠明確讓他答完整呢？'
          ],
          hintParagraphs: [],
          readiness: 'great'
        }
      };
    }

    // ===== 答題模式離線模擬 =====
    if (opinionPattern.test(q)) {
      return {
        ok: true,
        mode: 'answer',
        data: {
          answer: '這道題目問的是個人想法與評價，我在文章裡找不到直接寫出來的標準答案喔！',
          answerable: false,
          citedParagraphs: [],
          clues: [],
          reasoning: '我把整篇文章仔細重讀了一遍，作者只有描寫事件經過，並沒有直接寫出「這樣做對不對」或「你覺得如何」的標準答案，所以我無法直接從文本提取唯一答案。',
          pirlsTip: '這題偏向個人心得或評估喔！建議切換到「引導模式」，讓小智燈陪你改成能從文章直接找到線索的 PIRLS 訊息提取題！'
        }
      };
    }

    // 針對預設示範題提供最精準的展示體驗
    if (articleId === 'white_clad_youth' && q.includes('三道素菜')) {
      return {
        ok: true,
        mode: 'answer',
        data: {
          answer: '老闆對廚房吆喝換的三道素菜是：石花拌豆腐、雪菜百頁卷、小黃瓜涼粉。',
          answerable: true,
          citedParagraphs: [5],
          clues: [{
            paragraph: 5,
            quote: '接著老闆對著廚房吆喝：「樓上客人不吃肉！換個石花拌豆腐、雪菜百頁卷、小黃瓜涼粉。」',
            explanation: '這句對話直接列出老闆吩咐廚房更換的三道素菜名稱。'
          }],
          reasoning: '我在第 5 段找到老闆發現樓上客人不吃肉後對廚房大喊的原句，裡面清清楚楚列出了三道菜名，因此直接提取出來作答。',
          pirlsTip: '這道題目問得非常明確，線索可以直接用螢光筆畫出來，是很標準的 PIRLS 訊息提取題！（目前為展示預覽模式，連線 GAS 後將由 Gemini 真實推論）'
        }
      };
    }

    if (articleId === 'white_clad_youth' && qType === 'multiple_choice' && q.includes('白袍')) {
      return {
        ok: true,
        mode: 'answer',
        data: {
          answer: '我選 B：竹子紮成的骨架。',
          answerable: true,
          citedParagraphs: [24],
          clues: [{
            paragraph: 24,
            quote: '只見老闆抓住白衣少年，扯開他的白袍，露出竹子紮成的骨架，一齊全部塞進灶口',
            explanation: '原文明確寫出扯開白袍後露出的是「竹子紮成的骨架」。'
          }],
          reasoning: '在第 24 段描寫半個月後深夜真相揭曉的橋段中，明確提到老闆扯開白衣少年的白袍後，裡面是竹子紮成的骨架，與選項 B 完全一致。',
          pirlsTip: '題幹清楚、四個選項設計得很有故事感，只有 B 符合文本線索，出得非常棒！（目前為展示預覽模式）'
        }
      };
    }

    if (articleId === 'rock_climbing' && q.includes('粉袋')) {
      return {
        ok: true,
        mode: 'answer',
        data: {
          answer: '為了在手上塗抹防滑粉。',
          answerable: true,
          citedParagraphs: [8],
          clues: [{
            paragraph: 8,
            quote: '另外，攀岩這項活動很特別，以徒手進行，但會在手上塗抹防滑粉，因此攀岩者腰邊都會掛著粉袋，幾分鐘便伸手進去抓一下。',
            explanation: '這句直接說明腰邊掛粉袋、伸手抓一下的目的就是「在手上塗抹防滑粉」。'
          }],
          reasoning: '我在第 8 段的裝備介紹裡找到「粉袋」的關鍵詞，前一句就明確寫出攀岩時會在手上塗抹防滑粉，所以這是直接提取就能找到的答案。',
          pirlsTip: '這是一道很棒的說明文訊息提取題，能幫助同學抓住攀岩裝備的具體功用！（目前為展示預覽模式）'
        }
      };
    }

    if (articleId === 'rock_climbing' && qType === 'multiple_choice' && q.includes('人工岩場')) {
      return {
        ok: true,
        mode: 'answer',
        data: {
          answer: '我選 B：可以避免天候因素影響賽事。',
          answerable: true,
          citedParagraphs: [4],
          clues: [{
            paragraph: 4,
            quote: '大多數比賽都在人工岩場舉行，一來比天然地形更為安全，二來可以避免天候因素影響賽事。',
            explanation: '原文列出在人工岩場舉行比賽的兩個明確原因，其中第二點與選項 B 完全相符。'
          }],
          reasoning: '第 4 段【攀岩場地】明確寫出比賽選在人工岩場的兩個理由：比較安全、避免天候因素影響賽事，因此正確答案是 B。',
          pirlsTip: '你的干擾選項都巧妙改寫自文章其他段落，這是一道很有水準的 PIRLS 選擇題！（目前為展示預覽模式）'
        }
      };
    }

    // 一般自訂題目：以中文雙字詞重疊度找最相關段落（展示預覽模式用）
    const best = findBestMatchingParagraph(article.paragraphs, q + ' ' + Object.values(task.options || {}).join(' '));
    const bestPNum = best.index + 1;
    const bestText = article.paragraphs[best.index];
    const snippet = bestText.length > 75 ? bestText.slice(0, 75) + '……' : bestText;

    return {
      ok: true,
      mode: 'answer',
      data: {
        answer: qType === 'multiple_choice'
          ? '（展示預覽模式）我根據文章第 ' + bestPNum + ' 段線索比對了你的選項；請點右上角填入 GAS 網址以啟用 Gemini 真實精準作答！'
          : '（展示預覽模式）我在第 ' + bestPNum + ' 段找到與你題目最相關的描述；連線 GAS 後 Gemini 會針對你的題目精準作答並完整說明！',
        answerable: best.score > 0,
        citedParagraphs: [bestPNum],
        clues: [{
          paragraph: bestPNum,
          quote: snippet,
          explanation: '此段落與你題目中的關鍵詞關聯度最高（展示預覽模式之關鍵詞比對）。'
        }],
        reasoning: '目前尚未連線 GAS 後端，因此系統先用本機關鍵詞比對幫你鎖定第 ' + bestPNum + ' 段作為展示。只要點右上角「展示預覽模式」設定你的 GAS Web App 網址，就會切換成真正的 Google Gemini AI 學習代理人喔！',
        pirlsTip: '你可以點選上方的「跳至第 ' + bestPNum + ' 段 ↗」測試左側原文螢光筆高亮互動效果！'
      }
    };
  }

  function findBestMatchingParagraph(paragraphs, query) {
    const clean = query.replace(/[，。！？「」『』、：\sA-Da-d0-9]/g, '');
    const bigrams = [];
    for (let i = 0; i < clean.length - 1; i++) {
      bigrams.push(clean.slice(i, i + 2));
    }
    let bestIdx = 0;
    let bestScore = -1;
    paragraphs.forEach((p, idx) => {
      let score = 0;
      bigrams.forEach((bg) => {
        if (p.includes(bg)) score += 1;
      });
      if (score > bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    });
    return { index: bestIdx, score: bestScore };
  }

  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /* ========================= 設定 Modal 與健康檢查 ========================= */
  function updateConnectionChip() {
    const chip = $('openSettingsBtn');
    const txt = $('statusText');
    if (!state.demoMode && state.gasUrl) {
      chip.className = 'status-chip live';
      txt.textContent = '已連線 Gemini (GAS)';
    } else {
      chip.className = 'status-chip demo';
      txt.textContent = '展示預覽模式';
    }
  }

  function openSettingsModal() {
    $('gasUrlInput').value = state.gasUrl || '';
    $('demoModeCheckbox').checked = Boolean(state.demoMode);
    $('pingResultBox').style.display = 'none';
    $('settingsModal').classList.add('open');
  }

  function closeSettingsModal() {
    $('settingsModal').classList.remove('open');
  }

  async function testGasConnection() {
    const url = $('gasUrlInput').value.trim();
    const box = $('pingResultBox');
    box.style.display = 'block';

    if (!url || !url.startsWith('https://script.google.com/macros/s/')) {
      box.style.background = 'var(--err-soft)';
      box.style.color = 'var(--err-main)';
      box.textContent = '請填入正確的 Google Apps Script Web App 網址（https://script.google.com/macros/s/....../exec）。';
      return;
    }

    box.style.background = 'var(--bg-subtle)';
    box.style.color = 'var(--ink-secondary)';
    box.textContent = '正在連線測試 GAS 後端狀態……';

    try {
      const resp = await fetch(url, { method: 'GET' });
      const data = await resp.json();
      if (data && data.ok) {
        if (data.hasApiKey) {
          box.style.background = 'var(--ok-soft)';
          box.style.color = 'var(--ok-main)';
          box.textContent = '✅ 連線成功！GAS 已設定 GEMINI_API_KEY（模型：' + (data.model || 'gemini-2.5-flash') + '）' +
            (data.hasSheet ? '，且已綁定 Google 試算表。' : '（尚未綁定選配試算表，不影響 AI 對話）。');
          $('demoModeCheckbox').checked = false;
        } else {
          box.style.background = 'var(--warn-soft)';
          box.style.color = 'var(--warn-main)';
          box.textContent = '⚠️ 已連上 GAS，但偵測到尚未設定 GEMINI_API_KEY。請到 GAS「專案設定 → 指令碼屬性」新增 GEMINI_API_KEY！';
        }
      } else {
        throw new Error('回傳格式不符合預期');
      }
    } catch (err) {
      box.style.background = 'var(--err-soft)';
      box.style.color = 'var(--err-main)';
      box.textContent = '❌ 連線失敗：請確認網址正確，且 GAS 部署權限「誰可以存取」已設為「所有人（Anyone）」。';
    }
  }

  function saveSettings() {
    const url = $('gasUrlInput').value.trim();
    let demo = $('demoModeCheckbox').checked;

    if (!demo && !url) {
      showToast('未填入 GAS 網址，已維持展示預覽模式。');
      demo = true;
    }

    state.gasUrl = url;
    state.demoMode = demo;
    saveSettingsToStorage();
    updateConnectionChip();
    closeSettingsModal();
    showToast(demo ? '已切換為展示預覽模式' : '已儲存並切換為真實 Gemini (GAS) 模式！');
  }

  /* ========================= 學習成果匯出與雲端儲存 ========================= */
  function exportMarkdownWorksheet() {
    syncStateFromEditor();
    const article = ARTICLES[state.articleId];
    const work = getArticleWork(state.articleId);
    const code = $('studentCodeInput').value.trim() || '未填寫';

    const sa = work.short_answer;
    const mc = work.multiple_choice;
    const nowStr = new Date().toLocaleString('zh-TW');

    const lines = [
      '# PIRLS 閱讀出題學習單（訊息提取層次）',
      '',
      '- **班級座號代號**：' + code,
      '- **閱讀文本**：' + article.genre + '〈' + article.title + '〉',
      '- **匯出時間**：' + nowStr,
      '',
      '---',
      '',
      '## 任務 1：問答題',
      '- **題目**：' + (sa.question || '（尚未填寫）'),
      '- **學生參考答案**：' + (sa.studentAnswer || '（未填寫）'),
      '- **AI 答題測試次數**：' + (sa.answerTests || 0) + ' 次',
      '- **蘇格拉底引導輪數**：' + (sa.guideRounds || 0) + ' 輪'
    ];

    if (sa.answerResult && sa.answerResult.answer) {
      lines.push('- **小墨最後一次作答**：' + sa.answerResult.answer);
      if (sa.answerResult.reasoning) {
        lines.push('- **小墨文本線索說明**：' + sa.answerResult.reasoning);
      }
    }

    lines.push(
      '',
      '---',
      '',
      '## 任務 2：選擇題',
      '- **題目**：' + (mc.question || '（尚未填寫）'),
      '  - A. ' + ((mc.options && mc.options.A) || ''),
      '  - B. ' + ((mc.options && mc.options.B) || ''),
      '  - C. ' + ((mc.options && mc.options.C) || ''),
      '  - D. ' + ((mc.options && mc.options.D) || ''),
      '- **學生設定正解**：' + (mc.studentAnswer || '（未選擇）'),
      '- **AI 答題測試次數**：' + (mc.answerTests || 0) + ' 次',
      '- **蘇格拉底引導輪數**：' + (mc.guideRounds || 0) + ' 輪'
    );

    if (mc.answerResult && mc.answerResult.answer) {
      lines.push('- **小墨最後一次作答**：' + mc.answerResult.answer);
      if (mc.answerResult.reasoning) {
        lines.push('- **小墨文本線索說明**：' + mc.answerResult.reasoning);
      }
    }

    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'PIRLS學習單_' + article.title + '_' + code + '.md';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('已下載 Markdown 學習單！');
  }

  async function saveRecordToCloud() {
    syncStateFromEditor();
    const code = $('studentCodeInput').value.trim();
    if (!/^[A-Za-z0-9_-]{2,20}$/.test(code)) {
      showToast('請輸入 2～20 碼英數字之班級座號代號（例如 50101，請勿填真實姓名）。');
      $('studentCodeInput').focus();
      return;
    }

    state.studentCode = code;
    saveSettingsToStorage();

    if (state.demoMode || !state.gasUrl) {
      showToast('展示預覽模式無法寫入雲端試算表；你可先點「下載學習單 (.md)」或設定 GAS 網址！');
      return;
    }

    const work = getArticleWork(state.articleId);
    const sa = work.short_answer;
    const mc = work.multiple_choice;

    if (!sa.question.trim() && !mc.question.trim()) {
      showToast('請至少先完成一道題目再儲存成果喔！');
      return;
    }

    const btn = $('saveCloudBtn');
    btn.disabled = true;
    btn.textContent = '儲存中……';

    try {
      const res = await callGasApi({
        action: 'saveRecord',
        studentCode: code,
        articleId: state.articleId,
        shortAnswerQuestion: sa.question,
        shortAnswerRef: sa.studentAnswer,
        mcQuestion: mc.question,
        mcOptions: mc.options,
        mcCorrect: mc.studentAnswer,
        guideRounds: (sa.guideRounds || 0) + (mc.guideRounds || 0),
        answerTests: (sa.answerTests || 0) + (mc.answerTests || 0)
      });

      if (!res || !res.ok) {
        throw new Error((res && res.error) || '儲存失敗');
      }
      showToast(res.message || '已成功儲存至 Google 試算表！');
    } catch (err) {
      showToast('儲存失敗：' + (err.message || err));
    } finally {
      btn.disabled = false;
      btn.textContent = '☁️ 儲存成果至試算表';
    }
  }

  /* ========================= 事件綁定 ========================= */
  function bindEvents() {
    // 切換文章
    document.querySelectorAll('.article-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (state.busy) return;
        syncStateFromEditor();
        state.articleId = btn.dataset.article;
        renderArticle();
        syncEditorFromState();
        renderResponseStage();
      });
    });

    // 字體調整
    $('fontDecBtn').addEventListener('click', () => updateFontSize(-1.5));
    $('fontResetBtn').addEventListener('click', () => updateFontSize(0));
    $('fontIncBtn').addEventListener('click', () => updateFontSize(1.5));
    $('clearHighlightBtn').addEventListener('click', clearHighlights);

    // 切換問答題 / 選擇題任務頁籤
    document.querySelectorAll('.task-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        if (state.busy) return;
        syncStateFromEditor();
        state.questionType = tab.dataset.qtype;
        syncEditorFromState();
        renderResponseStage();
      });
    });

    // 編輯器輸入自動同步
    ['questionInput', 'shortRefInput', 'optA', 'optB', 'optC', 'optD', 'mcCorrectSelect'].forEach((id) => {
      $(id).addEventListener('input', syncStateFromEditor);
      $(id).addEventListener('change', syncStateFromEditor);
    });

    // 載入範例題
    $('loadGoodSampleBtn').addEventListener('click', () => loadSample('good'));
    $('loadDraftSampleBtn').addEventListener('click', () => loadSample('draft'));

    // 雙模式切換
    $('modeAnswerBtn').addEventListener('click', () => {
      if (state.busy) return;
      state.mode = 'answer';
      renderModeUI();
    });
    $('modeGuideBtn').addEventListener('click', () => {
      if (state.busy) return;
      state.mode = 'guide';
      renderModeUI();
    });

    // 執行代理人
    $('runAgentBtn').addEventListener('click', () => invokeAgent(''));

    // 重設目前對話
    $('resetThreadBtn').addEventListener('click', () => {
      if (state.busy) return;
      const task = getCurrentTask();
      if (state.mode === 'answer') {
        task.answerResult = null;
      } else {
        task.guideMessages = [];
        task.guideHistory = [];
      }
      clearHighlights();
      saveDraftToStorage();
      renderResponseStage();
      showToast('已重設目前模式的回饋紀錄');
    });

    // 引導模式多輪追問
    const sendFollowup = () => {
      const input = $('followupInput');
      const text = input.value.trim();
      if (!text) {
        showToast('請先輸入你的想法，或點下方「我修改好題目了」按鈕！');
        return;
      }
      input.value = '';
      invokeAgent(text);
    };

    $('sendFollowupBtn').addEventListener('click', sendFollowup);
    $('followupInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        sendFollowup();
      }
    });

    $('quickRevisedBtn').addEventListener('click', () => {
      invokeAgent('我已經根據你的引導修改好上方題目了，請再幫我檢視看看！');
    });

    $('quickSwitchAnswerBtn').addEventListener('click', () => {
      state.mode = 'answer';
      renderModeUI();
      invokeAgent('');
    });

    // 班級座號代號
    $('studentCodeInput').addEventListener('input', (e) => {
      state.studentCode = e.target.value.trim();
      saveSettingsToStorage();
    });

    // 匯出與雲端儲存
    $('exportMdBtn').addEventListener('click', exportMarkdownWorksheet);
    $('saveCloudBtn').addEventListener('click', saveRecordToCloud);

    // 設定 Modal
    $('openSettingsBtn').addEventListener('click', openSettingsModal);
    $('closeSettingsBtn').addEventListener('click', closeSettingsModal);
    $('settingsModal').addEventListener('click', (e) => {
      if (e.target === $('settingsModal')) closeSettingsModal();
    });
    $('testGasBtn').addEventListener('click', testGasConnection);
    $('saveSettingsBtn').addEventListener('click', saveSettings);
    $('gasUrlInput').addEventListener('input', (e) => {
      if (e.target.value.trim().startsWith('https://script.google.com/macros/s/')) {
        $('demoModeCheckbox').checked = false;
      }
    });
  }

  /* ========================= 啟動 ========================= */
  function init() {
    loadPersistedState();
    $('studentCodeInput').value = state.studentCode || '';
    updateConnectionChip();
    renderArticle();
    syncEditorFromState();
    renderModeUI();
    bindEvents();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
