/**
 * 學習代理人 — 前端主程式（GitHub Pages 靜態前端 <---> GAS Web App 後端代理）
 * 全站 DOM 操作採用 textContent 與 document.createElement（零 XSS 風險）。
 */
(function () {
  'use strict';

  const GAS_URL = (window.APP_CONFIG && window.APP_CONFIG.DEFAULT_GAS_URL) || '';
  const ARTICLES = window.PIRLS_ARTICLES || {};
  const PASS_SESSION_KEY = 'learning_agent_teacher_pass';

  const $ = (id) => document.getElementById(id);
  const show = (id, on) => { $(id).hidden = !on; };

  let mode = 'student';
  let teacherReady = false;
  let teacherPasscode = '';
  let student = null;
  let busy = false;
  let config = null;

  const teacherFields = [
    'title', 'text', 'trialPrompt', 'guidePrompt', 'otherPrompt',
    'model', 'classes', 'maxSeat', 'perStudent', 'total'
  ];

  /* ========================= GAS 通訊層 ========================= */
  async function api(action, payload) {
    if (!GAS_URL) {
      throw new Error('尚未於 config.js 設定 GAS Web App 網址。');
    }
    const body = Object.assign({ action: action }, payload || {});
    const resp = await fetch(GAS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body)
    });
    if (!resp.ok) {
      throw new Error('無法連線至後端（HTTP ' + resp.status + '）。');
    }
    const text = await resp.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      throw new Error('後端回應格式異常，請確認 GAS 部署權限為「所有人」。');
    }
    if (!json.ok) {
      throw new Error(json.error || '後端發生錯誤。');
    }
    return json.data;
  }

  /* ========================= 狀態訊息與視圖切換 ========================= */
  function msg(text, ok) {
    const el = $('message');
    el.textContent = text || '';
    el.className = 'message' + (ok ? ' ok' : '');
    show('message', Boolean(text));
    if (text) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  function fail(err) {
    msg((err && err.message) ? err.message : String(err), false);
  }

  function render() {
    show('studentEntry', mode === 'student' && !student);
    show('studentWork', mode === 'student' && Boolean(student));
    show('teacherLogin', mode === 'teacher' && !teacherReady);
    show('teacherWork', mode === 'teacher' && teacherReady);
    $('modeButton').textContent = mode === 'student' ? '教師端' : '學生端';
  }

  /* ========================= 學生端流程 ========================= */
  async function checkOpen() {
    $('start').disabled = true;
    $('taskStatus').textContent = '載入中…';
    try {
      const d = await api('studentInfo');
      $('start').disabled = !d.open;
      $('taskStatus').textContent = d.open
        ? ('目前任務：' + (d.title || '開放中'))
        : (d.hasKey ? '任務尚未開放' : '老師尚未設定 Gemini API Key');
    } catch (e) {
      $('taskStatus').textContent = '目前無法連線至 GAS 後端';
    }
  }

  $('modeButton').addEventListener('click', () => {
    if (busy) return;
    mode = mode === 'student' ? 'teacher' : 'student';
    msg();
    render();
    if (mode === 'student') {
      checkOpen();
    } else {
      const saved = sessionStorage.getItem(PASS_SESSION_KEY) || '';
      if (saved && !teacherReady) {
        teacherPasscode = saved;
        $('teacherPassInput').value = saved;
        enterTeacher(saved);
      } else if (!teacherReady) {
        $('teacherPassInput').focus();
      }
    }
  });

  $('entryForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    msg();
    $('start').disabled = true;
    try {
      student = await api('studentStart', {
        classroom: $('classroom').value.trim(),
        seat: $('seat').value.trim()
      });
      $('identity').textContent = student.classroom + ' 班・' + student.seat + ' 號';
      $('textTitle').textContent = student.title;
      $('article').textContent = student.text;
      $('remaining').textContent = '剩餘 ' + student.remaining + ' 次';
      $('send').disabled = student.remaining === 0;
      render();
    } catch (err) {
      fail(err);
    } finally {
      $('start').disabled = false;
    }
  });

  $('exit').addEventListener('click', () => {
    if (busy) return;
    student = null;
    $('reviewForm').reset();
    show('choiceLabel', false);
    $('choices').required = false;
    show('feedback', false);
    $('remaining').textContent = '';
    $('send').disabled = false;
    msg();
    render();
    checkOpen();
  });

  $('type').addEventListener('change', () => {
    const needChoices = $('type').value !== '問答題';
    show('choiceLabel', needChoices);
    $('choices').required = needChoices;
  });

  $('reviewForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy || !student) return;
    msg();
    busy = true;
    $('send').disabled = true;
    $('send').textContent = 'AI 試答及引導中…';
    show('feedback', false);

    try {
      const d = await api('studentReview', {
        classroom: student.classroom,
        seat: student.seat,
        rev: student.rev,
        type: $('type').value,
        level: $('level').value,
        question: $('question').value,
        choices: $('type').value === '問答題' ? '' : $('choices').value,
        expected: $('expected').value
      });

      const mapping = {
        rAnswer: 'answer',
        rEvidence: 'evidence',
        rVerdict: 'verdict',
        rStrengths: 'strengths',
        rGuidance: 'guidance'
      };
      Object.keys(mapping).forEach((domId) => {
        $(domId).textContent = (d.result && d.result[mapping[domId]]) || '';
      });

      $('remaining').textContent = '剩餘 ' + d.remaining + ' 次';
      show('feedback', true);
      $('feedback').scrollIntoView({ behavior: 'smooth' });
      $('send').disabled = d.remaining === 0;
    } catch (err) {
      fail(err);
      $('send').disabled = false;
    } finally {
      $('send').textContent = '請 AI 試答及引導';
      busy = false;
    }
  });

  $('revise').addEventListener('click', () => {
    $('questionPanel').scrollIntoView({ behavior: 'smooth' });
    $('question').focus();
  });

  /* ========================= 教師端流程 ========================= */
  function fillTeacherConfig(d) {
    config = d.config || {};
    teacherFields.forEach((k) => {
      $(k).value = config[k] !== undefined && config[k] !== null ? config[k] : '';
    });
    $('open').checked = Boolean(config.open);
    $('keyStatus').textContent = d.hasKey ? '已儲存金鑰（留空保留）' : '尚未設定金鑰';
    $('apiKey').value = '';
    $('clearKey').checked = false;
    if (d.sheetUrl) {
      $('sheetLink').href = d.sheetUrl;
      show('sheetLink', true);
    } else {
      show('sheetLink', false);
    }
  }

  async function enterTeacher(pass) {
    msg();
    teacherReady = false;
    render();
    $('login').disabled = true;
    $('login').textContent = '驗證並載入中…';
    try {
      const d = await api('teacherGet', { passcode: pass });
      teacherPasscode = pass;
      sessionStorage.setItem(PASS_SESSION_KEY, pass);
      fillTeacherConfig(d);
      teacherReady = true;
      show('configView', true);
      show('historyView', false);
      render();
    } catch (err) {
      sessionStorage.removeItem(PASS_SESSION_KEY);
      teacherPasscode = '';
      fail(err);
    } finally {
      $('login').disabled = false;
      $('login').textContent = '進入教師端';
    }
  }

  $('teacherLoginForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const pass = $('teacherPassInput').value.trim();
    if (!pass) return;
    enterTeacher(pass);
  });

  $('logout').addEventListener('click', () => {
    teacherReady = false;
    config = null;
    mode = 'student';
    msg();
    render();
    checkOpen();
  });

  $('configTab').addEventListener('click', () => {
    show('configView', true);
    show('historyView', false);
    msg();
  });

  function applyPresetArticle(articleKey) {
    const art = ARTICLES[articleKey];
    if (!art) return;
    $('title').value = art.title + '（' + art.genre + '）';
    $('text').value = art.paragraphs
      .map((p, idx) => '【第 ' + (idx + 1) + ' 段】' + p)
      .join('\n\n');
    msg('已套用〈' + art.title + '〉文本，請記得按右下角「儲存設定」生效。', true);
  }

  $('presetStoryBtn').addEventListener('click', () => applyPresetArticle('white_clad_youth'));
  $('presetInfoBtn').addEventListener('click', () => applyPresetArticle('rock_climbing'));

  async function saveTeacherConfig(newTask) {
    if (newTask && !window.confirm('確定建立新任務並重置次數嗎？原紀錄仍保留於試算表。')) {
      return;
    }
    msg();
    $('save').disabled = true;
    $('newTask').disabled = true;
    try {
      const body = {
        newTask: Boolean(newTask),
        open: $('open').checked,
        clearKey: $('clearKey').checked,
        apiKey: $('apiKey').value
      };
      teacherFields.forEach((k) => {
        body[k] = $(k).value;
      });
      const d = await api('teacherSave', { passcode: teacherPasscode, body: body });
      fillTeacherConfig(d);
      msg(newTask ? '已建立新任務並重置次數。' : '設定已儲存。', true);
    } catch (err) {
      fail(err);
    } finally {
      $('save').disabled = false;
      $('newTask').disabled = false;
    }
  }

  $('save').addEventListener('click', () => saveTeacherConfig(false));
  $('newTask').addEventListener('click', () => saveTeacherConfig(true));

  $('clearKey').addEventListener('change', () => {
    if ($('clearKey').checked) {
      $('open').checked = false;
      $('apiKey').value = '';
    }
  });

  async function loadHistory() {
    show('configView', false);
    show('historyView', true);
    msg();
    const container = $('records');
    container.textContent = '載入中…';
    try {
      const d = await api('teacherHistory', { passcode: teacherPasscode });
      container.replaceChildren();
      if (!d.rows || !d.rows.length) {
        container.textContent = '尚無出題紀錄';
        return;
      }
      d.rows.forEach((r) => {
        const details = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = r[2] + ' 班 ' + r[3] + ' 號｜' + r[7] + '｜' + (r[15] || '');
        details.appendChild(summary);
        for (let i = 0; i < r.length; i++) {
          if (i === 2 || i === 3 || i === 15) continue;
          const p = document.createElement('p');
          p.textContent = (d.headers[i] || '') + '：' + r[i];
          details.appendChild(p);
        }
        container.appendChild(details);
      });
    } catch (err) {
      container.textContent = '';
      fail(err);
    }
  }

  $('historyTab').addEventListener('click', loadHistory);
  $('reload').addEventListener('click', loadHistory);

  /* ========================= 啟動 ========================= */
  render();
  checkOpen();
})();
