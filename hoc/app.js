/* Khu học tập – Toán Thầy Minh
 * Trang tĩnh trên GitHub Pages, nói chuyện với máy chủ Google Apps Script (xem apps-script/Code.gs).
 */
(function () {
  'use strict';

  var API = String(window.API_URL || '').trim();
  var MAX_BYTES = 20 * 1024 * 1024;
  var MAX_FILES = 10;
  var ROLE_LABEL = { admin: 'Admin', teacher: 'Giáo viên', student: 'Học sinh', khach: 'Khách – Bảng hình học' };
  var CONTACT = 'Thầy Minh – 0376 696 994';
  var NO_TOPIC = 'Chưa phân chủ đề';
  var PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
  var COURSE_COLORS = ['#0f9d74', '#ff7a59', '#3b82f6', '#a855f7', '#f59e0b', '#14b8a6', '#ec4899'];

  var app = document.getElementById('app');
  var navUser = document.getElementById('nav-user');
  var toastEl = document.getElementById('toast');

  var store = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) {
      try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* bỏ qua */ }
    }
  };

  var DEMO_USERNAME = 'demo.hocsinh';
  var DEMO_BACK_KEY = 'ttm_demo_back'; // phiên admin cần quay lại sau khi xem thử như học sinh
  var token = store.get('ttm_token');
  var me = null;
  try { if (token) me = JSON.parse(store.get('ttm_me') || 'null'); } catch (e) { me = null; }
  var meChecked = false; // đã hỏi lại máy chủ thông tin tài khoản trong lần mở trang này chưa
  var coursesCache = null;
  var viewCache = {};    // dữ liệu lần trước của từng trang → vẽ ngay khi quay lại, rồi cập nhật ngầm
  var routeSeq = 0;      // tăng mỗi lần chuyển trang: kết quả về muộn của trang cũ không vẽ đè trang mới
  var leaveGuard = null; // hàm hỏi trước khi rời trang (đang làm bài)

  /**
   * Đặt cảnh báo rời trang. isDirty() chỉ trả lời "có đang dở việc không" (không hỏi gì),
   * để dùng được cả khi chuyển trang trong web lẫn khi tải lại / đóng tab (beforeunload).
   */
  function setLeaveGuard(isDirty, message, onLeave) {
    var g = function () {
      var ok = !isDirty() || confirm(message);
      if (ok && onLeave) onLeave();
      return ok;
    };
    g.isDirty = isDirty;
    g.onLeave = onLeave;
    leaveGuard = g;
  }

  window.addEventListener('beforeunload', function (e) {
    if (feeSync.dirty()) feeSync.flush();
    if (leaveGuard && leaveGuard.onHide) leaveGuard.onHide();
    // unloadDirty (nếu có): chỉ hỏi khi còn phần chưa lưu lên máy chủ (vd. bài đã lưu nháp thì không hỏi).
    var dirtyFn = leaveGuard && (leaveGuard.unloadDirty || leaveGuard.isDirty);
    if ((dirtyFn && dirtyFn()) || feeSync.dirty()) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  // Ẩn trang (chuyển ứng dụng, khóa máy, đóng tab trên điện thoại): gửi nhanh nháp bài đang làm.
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden' && leaveGuard && leaveGuard.onHide) leaveGuard.onHide();
  });

  /** Nháp bài làm trong máy (theo từng tài khoản), giữ tối đa 3 ngày. */
  var DRAFT_TTL = 3 * 24 * 3600 * 1000;
  var draft = {
    key: function (k) { return 'ttm_draft:' + (me ? me.username : '') + ':' + k; },
    load: function (k) {
      try {
        var d = JSON.parse(store.get(draft.key(k)) || 'null');
        if (!d || Date.now() - d.at > DRAFT_TTL) { store.set(draft.key(k), null); return null; }
        return d;
      } catch (e) { return null; }
    },
    save: function (k, data) { data.at = Date.now(); store.set(draft.key(k), JSON.stringify(data)); },
    clear: function (k) { store.set(draft.key(k), null); }
  };
  /** Chép câu trả lời từ nháp nếu nháp khớp số câu. */
  function restoreAnswers(answers, saved) {
    if (!saved || !Array.isArray(saved.answers) || saved.answers.length !== answers.length) return false;
    saved.answers.forEach(function (v, i) { answers[i] = v; });
    return true;
  }

  /* ═════════ Tiện ích DOM ═════════ */

  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v == null || v === false) return;
        if (k === 'class') el.className = v;
        else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
        else if (k === 'value') el.value = v;
        else if (k === 'checked') el.checked = !!v;
        else el.setAttribute(k, v === true ? '' : v);
      });
    }
    for (var i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }
  function append(el, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { append(el, x); }); return; }
    el.appendChild(c.nodeType ? c : document.createTextNode(String(c)));
  }
  function fill(el) {
    while (el.firstChild) el.removeChild(el.firstChild);
    for (var i = 1; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }

  function toast(msg, kind) {
    toastEl.textContent = msg;
    toastEl.className = 'toast show ' + (kind || '');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { toastEl.className = 'toast'; }, 4000);
  }

  /* ═════════ Hiển thị toán học & điền khuyết ═════════ */

  function mathNodes(str) {
    if (str == null || str === '') return [];
    var s = String(str);
    var tokens = window.QuizFormat && window.QuizFormat.mathTokens ? window.QuizFormat.mathTokens(s) : [{ t: 'text', v: s }];
    var nodes = [];
    for (var i = 0; i < tokens.length; i++) {
      var tok = tokens[i];
      if (tok.t === 'text') {
        nodes.push(document.createTextNode(tok.v));
      } else if (tok.t === 'frac') {
        var lbl = tok.n + '/' + tok.d;
        nodes.push(h('span', { class: 'frac', title: lbl, 'aria-label': lbl },
          h('span', { class: 'frac-n' }, tok.n),
          h('span', { class: 'frac-d' }, tok.d)));
      } else if (tok.t === 'mixed') {
        var mlbl = tok.whole + ' và ' + tok.n + '/' + tok.d;
        nodes.push(h('span', { class: 'mixed', title: mlbl, 'aria-label': mlbl },
          tok.whole,
          h('span', { class: 'frac' },
            h('span', { class: 'frac-n' }, tok.n),
            h('span', { class: 'frac-d' }, tok.d))));
      }
    }
    return nodes;
  }

  /** Nội dung câu hỏi: tách các ý a) b) c) xuống dòng, phân số viết chồng. */
  function qNodes(text) {
    var QF = window.QuizFormat;
    return mathNodes(QF && QF.splitParts ? QF.splitParts(text) : text);
  }

  /** Dòng nhỏ cạnh ô nhập: học sinh gõ 3/5 thì thấy ngay phân số viết chồng. */
  function fracHint(inp) {
    var box = h('span', { class: 'frac-hint', hidden: true });
    function draw() {
      var QF = window.QuizFormat;
      var v = inp.value || '';
      var toks = QF && QF.mathTokens ? QF.mathTokens(v) : [];
      var has = toks.some(function (t) { return t.t !== 'text'; });
      box.hidden = !has;
      if (has) fill(box, '= ', mathNodes(v));
    }
    inp.addEventListener('input', draw);
    draw();
    return box;
  }

  /** Hàng đáp án rỗng ('_' mỗi ô) cho câu đặt tính. */
  function colEmpty(x) {
    var L = window.QuizFormat ? window.QuizFormat.colLayout(x.col) : null;
    return L ? L.rows.map(function (r) { var t = ''; for (var k = 0; k < r.value.length; k++) t += '_'; return t; }) : [];
  }

  /**
   * Khung đặt tính. col = { a, op, b }; values: mảng chuỗi từng hàng ('_' = ô trống).
   * opts: { static, rowsOk: [bool], correct: [chuỗi], onChange(rowIdx, str) }.
   * Nhân/cộng/trừ: ô tự nhảy sang trái (viết từ phải sang trái); phép chia: nhảy sang phải.
   */
  function colGrid(col, values, opts) {
    opts = opts || {};
    var L = window.QuizFormat ? window.QuizFormat.colLayout(col) : null;
    if (!L) return h('p', { class: 'err small' }, 'Phép tính đặt tính không hợp lệ.');
    values = Array.isArray(values) ? values : [];
    var isDiv = L.op === ':';
    var rowInputs = [];

    function rowVal(k) {
      var v = String(values[k] == null ? '' : values[k]);
      while (v.length < L.rows[k].value.length) v += '_';
      return v;
    }
    function staticCell(ch, cls) { return h('span', { class: 'cg-cell' + (cls ? ' ' + cls : '') }, ch === '_' || ch == null ? '' : ch); }
    function blankCells(n) { var out = []; for (var k = 0; k < n; k++) out.push(staticCell('')); return out; }
    function textRow(str, width, cls, sign) {
      var cells = blankCells(width - str.length).concat(str.split('').map(function (c) { return staticCell(c, 'cg-given'); }));
      if (sign) cells[width - str.length - 1] = staticCell(sign, 'cg-sign');
      return h('div', { class: 'cg-row' + (cls ? ' ' + cls : '') }, cells);
    }

    function inputRow(k, width, cls) {
      var r = L.rows[k];
      var len = r.value.length;
      var start = r.end - len + 1;
      var rtl = !isDiv;
      var cur = rowVal(k);
      var ok = opts.rowsOk ? opts.rowsOk[k] : null;
      var cells = blankCells(start);
      var inputs = [];
      for (var j = 0; j < len; j++) {
        var ch = cur.charAt(j);
        if (opts.static) {
          cells.push(staticCell(ch, 'cg-box' + (ok === true ? ' is-ok' : ok === false ? ' is-bad' : '')));
          continue;
        }
        var inp = h('input', { type: 'text', inputmode: 'numeric', pattern: '[0-9]*', maxlength: '2', autocomplete: 'off',
          class: 'cg-cell cg-box cg-inp', 'aria-label': (r.label || 'Hàng ' + (k + 1)) + ', ô ' + (j + 1),
          value: ch === '_' ? '' : ch });
        inputs.push(inp);
        cells.push(inp);
      }
      for (var t = start + len; t < width; t++) cells.push(staticCell(''));
      if (!opts.static) wire(k, inputs, rtl);
      rowInputs[k] = inputs;
      return h('div', { class: 'cg-row' + (cls ? ' ' + cls : '') }, cells);
    }

    function wire(k, inputs, rtl) {
      function save() {
        var s = inputs.map(function (el) { return /^[0-9]$/.test(el.value) ? el.value : '_'; }).join('');
        values[k] = s;
        if (opts.onChange) opts.onChange(k, s);
      }
      function go(j, step) {
        var n = j + step;
        if (n >= 0 && n < inputs.length) { inputs[n].focus(); try { inputs[n].select(); } catch (e) { /* bỏ qua */ } return true; }
        return false;
      }
      var fwd = rtl ? -1 : 1;
      inputs.forEach(function (el, j) {
        el.addEventListener('input', function () {
          var d = String(el.value).replace(/[^0-9]/g, '');
          el.value = d ? d.charAt(d.length - 1) : '';
          save();
          if (el.value) go(j, fwd);
        });
        el.addEventListener('keydown', function (e) {
          var key = e.key || '';
          if (key === 'Backspace' && !el.value) {
            e.preventDefault();
            var p = j - fwd;
            if (p >= 0 && p < inputs.length) { inputs[p].value = ''; save(); inputs[p].focus(); }
          } else if (key === 'ArrowLeft') { e.preventDefault(); go(j, -1); }
          else if (key === 'ArrowRight') { e.preventDefault(); go(j, 1); }
        });
        el.addEventListener('focus', function () {
          // Hàng còn trống: bắt đầu từ ô bên phải (nhân/cộng/trừ) hoặc bên trái (chia).
          var empty = inputs.every(function (x) { return !x.value; });
          var first = rtl ? inputs.length - 1 : 0;
          if (empty && j !== first) { inputs[first].focus(); return; }
          try { el.select(); } catch (e) { /* bỏ qua */ }
        });
      });
    }

    var grid;
    if (!isDiv) {
      var W = L.width;
      var rowsEls = [textRow(L.a, W), textRow(L.b, W, 'cg-line', L.op)];
      L.rows.forEach(function (r, k) {
        var lastProduct = L.op === '×' && L.rows.length > 1 && k === L.rows.length - 1;
        rowsEls.push(inputRow(k, W, lastProduct ? 'cg-top' : ''));
      });
      grid = h('div', { class: 'cg-grid' }, rowsEls);
    } else {
      var qIdx = L.rows.length - 1;
      var qLen = L.rows[qIdx].value.length;
      var QW = Math.max(L.b.length, qLen);
      var left = [textRow(L.a, L.width)];
      for (var k = 0; k < qIdx; k++) left.push(inputRow(k, L.width, ''));
      var bRow = h('div', { class: 'cg-row cg-line' }, L.b.split('').map(function (c) { return staticCell(c, 'cg-given'); }).concat(blankCells(QW - L.b.length)));
      var right = [bRow, inputRow(qIdx, QW, '')];
      grid = h('div', { class: 'cg-div' }, h('div', { class: 'cg-grid' }, left), h('div', { class: 'cg-grid cg-divisor' }, right));
    }

    var notes = null;
    if (opts.static && opts.rowsOk && opts.correct) {
      var wrong = L.rows.map(function (r, k) { return { r: r, k: k }; }).filter(function (o) { return opts.rowsOk[o.k] === false; });
      if (wrong.length) {
        notes = h('ul', { class: 'cg-notes small' }, wrong.map(function (o) {
          return h('li', null, (o.r.label || 'Hàng ' + (o.k + 1)) + ': ', h('span', { class: 'err' }, rowVal(o.k).replace(/_/g, '·')),
            ' → đúng là ', h('strong', { class: 'ok' }, opts.correct[o.k] || o.r.value));
        }));
      }
    }
    return h('div', { class: 'cg-wrap' },
      h('div', { class: 'cg-scroll' }, grid),
      !opts.static ? h('p', { class: 'muted small cg-hint' }, isDiv
        ? 'Viết từng chữ số vào ô: số dư (rồi hạ chữ số tiếp theo) ở bên trái, thương ở dưới số chia.'
        : 'Viết từng chữ số vào ô, từ phải sang trái.' + (L.rows.length > 1 ? ' Các tích riêng viết lùi sang trái một cột.' : '')) : null,
      notes);
  }

  function fillNodes(text, values, opts) {
    opts = opts || {};
    var s = window.QuizFormat && window.QuizFormat.splitParts ? window.QuizFormat.splitParts(text || '') : String(text || '');
    var parts = window.QuizFormat && window.QuizFormat.splitBlanks ? window.QuizFormat.splitBlanks(s) : [s];
    var nodes = [];
    for (var k = 0; k < parts.length; k++) {
      var mns = mathNodes(parts[k]);
      for (var m = 0; m < mns.length; m++) nodes.push(mns[m]);
      if (k < parts.length - 1) {
        if (opts.static) {
          var val = values && values[k] != null && values[k] !== '' ? values[k] : '(bỏ trống)';
          var isOk = opts.blanks ? !!opts.blanks[k] : true;
          var cls = 'blank static' + (opts.blanks ? (isOk ? ' is-ok' : ' is-bad') : '');
          var attrs = { class: cls };
          if (opts.tooltips && opts.tooltips[k]) attrs.title = opts.tooltips[k];
          nodes.push(h('span', attrs, mathNodes(val)));
          if (opts.blanks && !isOk && opts.correctAnswers && opts.correctAnswers[k]) {
            nodes.push(h('span', { class: 'blank-right' }, mathNodes(opts.correctAnswers[k])));
          }
        } else {
          var inpVal = values && values[k] != null ? values[k] : '';
          var inp = h('input', {
            class: 'blank',
            type: 'text',
            autocomplete: 'off',
            autocapitalize: 'none',
            spellcheck: 'false',
            value: inpVal
          });
          if (opts.disabled) inp.disabled = true;
          var updateW = (function (inputEl) {
            return function () {
              var len = (inputEl.value || '').length;
              inputEl.style.width = 'calc(' + Math.min(24, Math.max(4, len + 1)) + 'ch + 18px)';
            };
          })(inp);
          updateW();
          (function (idx, inputEl, upW) {
            inputEl.addEventListener('input', function () {
              upW();
              if (opts.onChange) opts.onChange(idx, inputEl.value);
            });
            if (opts.onFocus) {
              inputEl.addEventListener('focus', function () { opts.onFocus(idx, inputEl); });
            }
            if (opts.onEnter) {
              inputEl.addEventListener('keydown', function (e) {
                if (e.key === 'Enter') opts.onEnter(idx, e);
              });
            }
          })(k, inp, updateW);
          nodes.push(inp);
          nodes.push(fracHint(inp));
        }
      }
    }
    return nodes;
  }

  function isAnswered(x, ans) {
    if (!x) return false;
    if (x.type === 'mc') return ans !== null && ans !== undefined;
    if (x.type === 'col') {
      if (!Array.isArray(ans)) return false;
      for (var c = 0; c < ans.length; c++) if (/[0-9]/.test(String(ans[c] == null ? '' : ans[c]))) return true;
      return false;
    }
    if (x.type === 'fill') {
      if (!Array.isArray(ans)) return false;
      for (var k = 0; k < ans.length; k++) {
        if (ans[k] != null && String(ans[k]).trim() !== '') return true;
      }
      return false;
    }
    return ans !== null && ans !== '' && typeof ans === 'string';
  }

  function busy(btn, on, label) {
    if (!btn) return;
    if (on) { if (!btn.disabled) btn._label = btn.textContent; btn.textContent = label || 'Đang xử lý…'; btn.disabled = true; }
    else { btn.textContent = btn._label || btn.textContent; btn.disabled = false; }
  }

  function loading(text) {
    return h('div', { class: 'loading' }, h('span', { class: 'spinner' }), text || 'Đang tải…');
  }

  function errorBox(msg, retry) {
    return h('div', { class: 'panel empty' },
      h('p', null, msg),
      retry ? h('button', { class: 'btn btn-ghost', onclick: retry }, 'Thử lại') : null);
  }

  function modal(title, body, actions, opts) {
    opts = opts || {};
    var overlay = h('div', { class: 'overlay' });
    var close = function () { overlay.remove(); document.removeEventListener('keydown', onKey); if (opts.onClose) opts.onClose(); };
    // Đang mở ảnh / PDF phía trên hộp này thì Esc chỉ đóng ảnh, không đóng cả màn chấm bài.
    var onKey = function (e) { if (e.key === 'Escape' && !document.querySelector('.viewer')) close(); };
    var box = h('div', { class: 'modal' + (opts.wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'modal-head' },
        h('h3', null, title),
        h('button', { class: 'icon-btn', 'aria-label': 'Đóng', onclick: close }, '×')),
      h('div', { class: 'modal-body' }, body),
      actions ? h('div', { class: 'modal-actions' }, actions(close)) : null);
    overlay.addEventListener('mousedown', function (e) { if (e.target === overlay) close(); });
    document.addEventListener('keydown', onKey);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
    var first = box.querySelector('.modal-body input:not([type=checkbox]):not([type=file]), .modal-body select, .modal-body textarea');
    if (first && !opts.noFocus) first.focus();
    return close;
  }

  function confirmBox(title, text, okLabel, onOk) {
    modal(title, h('p', null, text), function (close) {
      var ok = h('button', { class: 'btn btn-danger' }, okLabel);
      ok.addEventListener('click', function () {
        busy(ok, true);
        Promise.resolve(onOk()).then(close, function (e) { busy(ok, false); toast(e.message, 'error'); });
      });
      return [h('button', { class: 'btn btn-ghost', onclick: close }, 'Hủy'), ok];
    });
  }

  function copy(text, msg) {
    var done = function () { toast(msg || 'Đã sao chép.', 'success'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text); done(); });
    } else { fallbackCopy(text); done(); }
  }
  function fallbackCopy(text) {
    var ta = h('textarea', { style: 'position:fixed;opacity:0' });
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) { /* bỏ qua */ }
    ta.remove();
  }

  /** Ô mật khẩu có nút Hiện/Ẩn (học sinh nhỏ hay gõ nhầm mà không thấy). */
  function pwBox(input) {
    // Khi bấm Hiện, bàn phím điện thoại không được tự viết hoa hay tự sửa chữ.
    input.setAttribute('autocapitalize', 'none');
    input.setAttribute('autocorrect', 'off');
    input.setAttribute('spellcheck', 'false');
    var btn = h('button', { type: 'button', class: 'pw-toggle', 'aria-label': 'Hiện mật khẩu' }, 'Hiện');
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      var show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.textContent = show ? 'Ẩn' : 'Hiện';
      btn.setAttribute('aria-label', show ? 'Ẩn mật khẩu' : 'Hiện mật khẩu');
      input.focus();
    });
    return h('span', { class: 'pw-box' }, input, btn);
  }

  function field(label, input, hint) {
    return h('label', { class: 'field' }, h('span', null, label), input, hint ? h('small', null, hint) : null);
  }

  /* ═════════ Định dạng ═════════ */

  function fmtDate(iso) {
    var d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }
  function fmtDateTime(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return '';
    return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) + ' ' +
      d.toLocaleDateString('vi-VN', { weekday: 'short', day: '2-digit', month: '2-digit' });
  }
  function fmtSize(n) {
    if (!n) return '';
    if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + ' KB';
    return (n / 1024 / 1024).toLocaleString('vi-VN', { maximumFractionDigits: 1 }) + ' MB';
  }
  function fmtScore(n) {
    return Number(n).toLocaleString('vi-VN', { maximumFractionDigits: 2 });
  }
  function aiUsageText(u) {
    if (!u || !(u.total > 0)) return '';
    var dot = function (n) {
      return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    };
    return ' · ' + dot(u.total) + ' token' + (u.cached > 0 ? ' (' + dot(u.cached) + ' token được giảm giá)' : '');
  }
  function loginUrl() {
    return location.origin + location.pathname;
  }

  /** Nhãn hạn nộp có màu theo độ gấp. done = đã nộp/không cần nhắc. */
  function dueBadge(dueAt, done, label) {
    if (!dueAt) return h('span', { class: 'due' }, 'Không có hạn');
    var diff = new Date(dueAt).getTime() - Date.now();
    var cls = 'due';
    var prefix = 'Hạn ';
    if (!done) {
      if (diff < 0) { cls += ' over'; prefix = 'Quá hạn · '; }
      else if (diff < 48 * 3600 * 1000) { cls += ' soon'; prefix = diff < 24 * 3600 * 1000 ? 'Sắp hết hạn · ' : 'Hạn '; }
    }
    if (label) { prefix = diff < 0 ? 'Đã đóng đề · ' : label; cls = diff < 0 ? 'due over' : 'due'; }
    return h('span', { class: cls }, prefix + fmtDateTime(dueAt));
  }

  var WEEKDAYS = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
  function pad2(x) { return String(x).padStart(2, '0'); }

  /** "1 ngày 02:15:30" / "02:15:30" — thời gian còn lại dạng đồng hồ số. */
  function fmtLeft(ms) {
    var s = Math.max(0, Math.floor(ms / 1000));
    var d = Math.floor(s / 86400);
    s -= d * 86400;
    return (d ? d + ' ngày ' : '') + pad2(Math.floor(s / 3600)) + ':' + pad2(Math.floor(s % 3600 / 60)) + ':' + pad2(s % 60);
  }

  /** "2 ngày 3 giờ 5 phút" */
  function leftWords(ms) {
    var m = Math.max(0, Math.round(ms / 60000));
    var d = Math.floor(m / 1440), H = Math.floor(m % 1440 / 60), M = m % 60;
    return [d ? d + ' ngày' : '', H ? H + ' giờ' : '', !d && (M || !H) ? M + ' phút' : ''].filter(Boolean).join(' ');
  }

  /** Đồng hồ đếm ngược tới hạn nộp (tự dừng khi không còn trên trang). */
  function countdownEl(dueAt) {
    var end = new Date(dueAt).getTime();
    if (!dueAt || isNaN(end) || end <= Date.now()) return null;
    var digits = h('span', { class: 'cd-digits' });
    var el = h('span', { class: 'countdown', title: 'Thời gian còn lại đến hạn nộp' }, h('span', { class: 'cd-label' }, 'Còn'), digits);
    var timer;
    function tick() {
      var left = end - Date.now();
      if (left <= 0) {
        clearInterval(timer);
        el.className = 'countdown over';
        fill(el, 'Đã hết hạn nộp');
        return;
      }
      if (timer && !el.isConnected) { clearInterval(timer); return; }
      el.classList.toggle('soon', left < 24 * 3600 * 1000);
      digits.textContent = fmtLeft(left);
    }
    tick();
    timer = setInterval(tick, 1000);
    return el;
  }

  /**
   * Chọn hạn nộp kiểu đồng hồ số: giờ : phút to, bấm ▲▼ hoặc gõ thẳng; ngày chọn bằng ◀ ▶,
   * nút nhanh hoặc lịch. Không dùng ô datetime-local (trên điện thoại hiện bánh xe cuộn khó chỉnh).
   * Trả về { el, value() → ISO hoặc '' khi không có hạn, onChange }.
   */
  function deadlinePicker(iso, onChange, opts) {
    opts = opts || {};
    var init = iso ? new Date(iso) : null;
    if (init && isNaN(init)) init = null;
    var day = init ? new Date(init) : null; // ngày đang chọn (giờ trong đối tượng này bỏ qua)
    var hh = init ? init.getHours() : 21;
    var mm = init ? init.getMinutes() : 0;
    var on = h('input', { type: 'checkbox', checked: !!init });
    var body = h('div', { class: 'dl-body', hidden: !init });
    var dayLabel = h('strong', { class: 'dl-day' });
    var calInput = h('input', { type: 'date', class: 'dl-cal-input', tabindex: '-1', 'aria-hidden': 'true' });
    var hIn = h('input', { class: 'dl-num', inputmode: 'numeric', maxlength: '2', 'aria-label': 'Giờ' });
    var mIn = h('input', { class: 'dl-num', inputmode: 'numeric', maxlength: '2', 'aria-label': 'Phút' });
    var note = h('p', { class: 'dl-note' });
    var dayChips = h('span', { class: 'dl-chips-in' });
    var timeChips = h('div', { class: 'dl-chips' });
    var noteTimer;

    function today() { var d = new Date(); d.setHours(0, 0, 0, 0); return d; }
    function addDays(d, n) { var x = new Date(d); x.setDate(x.getDate() + n); return x; }
    function sameDay(a, b) { return a && b && a.toDateString() === b.toDateString(); }
    function current() {
      if (!on.checked || !day) return null;
      var d = new Date(day);
      d.setHours(hh, mm, 0, 0);
      return d;
    }
    function changed() { draw(); if (onChange) onChange(); }
    function setDay(d) { day = d; changed(); }
    function setTime(H, M) { hh = (H + 24) % 24; mm = (M + 60) % 60; changed(); }

    function drawNote() {
      var d = current();
      if (!d) return;
      var left = d.getTime() - Date.now();
      note.className = 'dl-note' + (left <= 0 ? ' over' : left < 24 * 3600 * 1000 ? ' soon' : '');
      note.textContent = left <= 0 ? (opts.pastNote || 'Thời điểm này đã qua — học sinh nộp sẽ bị tính là nộp muộn.')
        : (opts.noteLabel || 'Hạn nộp') + ': ' + pad2(hh) + ':' + pad2(mm) + ' ' + WEEKDAYS[d.getDay()].toLowerCase() + ', ' + fmtDate(d) + ' · còn ' + leftWords(left);
    }
    function draw() {
      body.hidden = !on.checked;
      if (!on.checked) return;
      dayLabel.textContent = WEEKDAYS[day.getDay()] + ', ' + fmtDate(day);
      calInput.value = day.getFullYear() + '-' + pad2(day.getMonth() + 1) + '-' + pad2(day.getDate());
      if (document.activeElement !== hIn) hIn.value = pad2(hh);
      if (document.activeElement !== mIn) mIn.value = pad2(mm);
      var t = today();
      var sat = addDays(t, (6 - t.getDay() + 7) % 7 || 7);
      fill(dayChips, [['Hôm nay', t], ['Ngày mai', addDays(t, 1)], ['Thứ Bảy này', sat], ['1 tuần nữa', addDays(t, 7)]].map(function (c) {
        return h('button', { type: 'button', class: 'chip-btn' + (sameDay(day, c[1]) ? ' active' : ''), onclick: function () { setDay(c[1]); } }, c[0]);
      }));
      fill(timeChips, [[7, 0], [17, 0], [20, 0], [21, 0], [22, 0], [23, 59]].map(function (c) {
        return h('button', { type: 'button', class: 'chip-btn' + (hh === c[0] && mm === c[1] ? ' active' : ''), onclick: function () { setTime(c[0], c[1]); } }, pad2(c[0]) + ':' + pad2(c[1]));
      }));
      drawNote();
    }

    // Nút ▲▼: bấm một lần đổi 1 giờ / 5 phút; giữ nút thì chạy liên tục.
    function stepBtn(label, fn) {
      var b = h('button', { type: 'button', class: 'dl-step', 'aria-label': label }, label.indexOf('Tăng') === 0 ? '▲' : '▼');
      var t1, t2;
      var stop = function () { clearTimeout(t1); clearInterval(t2); };
      b.addEventListener('pointerdown', function (e) {
        e.preventDefault();
        fn();
        t1 = setTimeout(function () { t2 = setInterval(fn, 110); }, 450);
      });
      ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (ev) { b.addEventListener(ev, stop); });
      b.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } });
      return b;
    }
    function minuteStep(dir) {
      var m = dir > 0 ? Math.floor(mm / 5) * 5 + 5 : Math.ceil(mm / 5) * 5 - 5;
      if (m >= 60) setTime(hh + 1, m - 60); else if (m < 0) setTime(hh - 1, m + 60); else setTime(hh, m);
    }
    function typed(inp, max, set) {
      inp.addEventListener('focus', function () { inp.select(); });
      inp.addEventListener('input', function () {
        inp.value = inp.value.replace(/\D/g, '').slice(0, 2);
        var n = Number(inp.value);
        if (inp.value !== '' && n <= max) { set(n); }
        if (inp.value.length === 2 && inp === hIn) { mIn.focus(); }
      });
      inp.addEventListener('blur', function () { draw(); });
      inp.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          var dir = e.key === 'ArrowUp' ? 1 : -1;
          if (inp === hIn) setTime(hh + dir, mm); else minuteStep(dir);
          inp.value = pad2(inp === hIn ? hh : mm);
          inp.select();
        }
      });
    }
    typed(hIn, 23, function (n) { hh = n; changed(); });
    typed(mIn, 59, function (n) { mm = n; changed(); });

    calInput.addEventListener('change', function () {
      var p = calInput.value.split('-').map(Number);
      if (p.length === 3 && p[0]) setDay(new Date(p[0], p[1] - 1, p[2]));
    });
    var calBtn = h('button', { type: 'button', class: 'chip-btn', title: 'Chọn ngày trên lịch', onclick: function () {
      try { if (calInput.showPicker) { calInput.showPicker(); return; } } catch (e) { /* trình duyệt cũ */ }
      calInput.focus(); calInput.click();
    } }, '📅 Ngày khác');

    on.addEventListener('change', function () {
      if (on.checked && !day) day = addDays(today(), 1);
      changed();
    });

    fill(body,
      h('div', { class: 'dl-date' },
        h('button', { type: 'button', class: 'dl-icon', 'aria-label': 'Ngày trước', onclick: function () { setDay(addDays(day, -1)); } }, '◀'),
        dayLabel,
        h('button', { type: 'button', class: 'dl-icon', 'aria-label': 'Ngày sau', onclick: function () { setDay(addDays(day, 1)); } }, '▶')),
      h('div', { class: 'dl-chips' }, dayChips, h('span', { class: 'dl-cal' }, calBtn, calInput)),
      h('div', { class: 'dl-clock' },
        h('div', { class: 'dl-unit' }, stepBtn('Tăng giờ', function () { setTime(hh + 1, mm); }), hIn, stepBtn('Giảm giờ', function () { setTime(hh - 1, mm); })),
        h('span', { class: 'dl-colon' }, ':'),
        h('div', { class: 'dl-unit' }, stepBtn('Tăng phút', function () { minuteStep(1); }), mIn, stepBtn('Giảm phút', function () { minuteStep(-1); }))),
      timeChips,
      note);
    draw();
    // Cập nhật "còn … nữa" mỗi phút khi còn trên trang.
    noteTimer = setInterval(function () { if (!el.isConnected) { clearInterval(noteTimer); return; } drawNote(); }, 30000);

    var el = h('div', { class: 'deadline' },
      h('label', { class: 'check' }, on, opts.label || 'Có hạn nộp'),
      body);
    return {
      el: el,
      setLabels: function (label, noteLabel) { opts.noteLabel = noteLabel; el.firstChild.lastChild.nodeValue = label; drawNote(); },
      value: function () { var d = current(); return d ? d.toISOString() : ''; }
    };
  }

  function statusPill(my, maxScore) {
    if (!my || my.status === 'todo') return h('span', { class: 'pill p-todo' }, 'Chưa nộp');
    if (my.status === 'returned') return h('span', { class: 'pill p-done' }, 'Điểm ' + fmtScore(my.score) + '/' + fmtScore(maxScore));
    if (my.status === 'reopened') return h('span', { class: 'pill p-todo' }, 'Được nộp lại');
    return h('span', { class: 'pill p-wait' }, my.late ? 'Đã nộp muộn' : 'Đã nộp');
  }

  /* ═════════ Gọi máy chủ ═════════ */

  function api(action, params) {
    if (!API) return Promise.reject(new Error('Khu học tập chưa được nối với máy chủ (thiếu API_URL trong hoc/config.js).'));
    var body = Object.assign({ action: action, token: token }, params || {});
    return fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body)
    }).catch(function () {
      throw new Error('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.');
    }).then(function (res) {
      return res.json().catch(function () {
        throw new Error('Máy chủ trả về dữ liệu không hợp lệ. Kiểm tra lại cài đặt Apps Script.');
      });
    }).then(function (data) {
      if (!data.ok) {
        if (data.code === 401 && action !== 'login' && token) {
          setSession(null, null);
          setTimeout(route, 0);
        }
        var msg = data.error || 'Có lỗi xảy ra.';
        var oldServer = msg === 'Yêu cầu không hợp lệ.';
        if (oldServer) msg = 'Máy chủ chưa được cập nhật bản mới. Admin cần dán lại Code.gs vào Apps Script và triển khai phiên bản mới.';
        var e = new Error(msg);
        e.code = data.code;
        e.oldServer = oldServer;
        throw e;
      }
      if (!READ_ACTIONS[action]) forgetItemViews(action, params || {});
      return data;
    });
  }

  /** Gửi nhanh khi đóng tab / ẩn trang: fetch keepalive, không chờ kết quả (giới hạn ~64 KB, không gửi ảnh). */
  function apiBeacon(action, params) {
    if (!API || !token) return false;
    var body = JSON.stringify(Object.assign({ action: action, token: token }, params || {}));
    if (body.length > 60000) return false;
    try {
      fetch(API, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: body }).catch(function () {});
      return true;
    } catch (e) { return false; }
  }

  function setSession(t, user) {
    var sameUser = !!(t && me && user && me.username === user.username);
    token = t;
    me = user;
    coursesCache = null;
    qaListCache = qaListWait = null;
    viewCache = {};
    early = {};
    nagAt = 0; // vừa đăng nhập → nhắc bài lại
    store.set('ttm_token', t);
    if (!t) store.set(DEMO_BACK_KEY, null); // hết phiên / đăng xuất: không giữ lại phiên admin cũ
    saveMe();
    if (!sameUser) { fileCache.clear(); store.set(DISK_KEY, null); diskSeen = {}; }
  }

  var refreshEl = null;
  function refreshing(on) {
    if (!refreshEl) {
      refreshEl = h('div', { class: 'refreshing', role: 'status' }, h('span', { class: 'spinner' }), 'Đang cập nhật…');
      document.body.appendChild(refreshEl);
    }
    refreshEl.classList.toggle('show', !!on);
  }

  function saveMe() {
    store.set('ttm_me', me ? JSON.stringify(me) : null);
  }

  /**
   * Vẽ trang từ dữ liệu lần trước (nếu có) NGAY LẬP TỨC, đồng thời hỏi máy chủ dữ liệu mới;
   * dữ liệu mới khác thì vẽ lại. draw(d, fromCache). onError chỉ gọi khi chưa có gì để vẽ.
   * skip(): trả true để bỏ qua lần vẽ lại (vd. đang có thay đổi chưa lưu xong).
   */
  /* Nhớ dữ liệu vài trang chính trên máy (localStorage) để lần mở web sau hiện ngay, không chờ máy chủ.
   * Mỗi trang chỉ đọc bản lưu MỘT lần cho mỗi lần tải web; sau đó dùng viewCache. Đăng xuất / đổi tài khoản thì xóa hết. */
  var DISK_KEY = 'ttm_view1';
  var DISK_MAX = 120000;      // mỗi trang tối đa ~120 nghìn ký tự, giữ 6 trang gần nhất (chừa chỗ cho nháp bài làm)
  var diskSeen = {};
  function diskAll() {
    try {
      var o = JSON.parse(store.get(DISK_KEY) || 'null');
      return o && o.user === (me ? me.username : '') && o.items ? o : null;
    } catch (e) { return null; }
  }
  function diskRead(key) {
    if (diskSeen[key]) return null;
    diskSeen[key] = 1;
    var o = diskAll(), it = o && o.items[key];
    return it && Date.now() - it.t < 7 * 86400000 ? it.d : null;
  }
  function diskWrite(key, d) {
    if (!/^(home$|catalog$|khoDe$|course:)/.test(key)) return;
    diskSeen[key] = 1;
    var o = diskAll() || { user: me ? me.username : '', items: {} };
    if (JSON.stringify(d).length > DISK_MAX) delete o.items[key];
    else o.items[key] = { t: Date.now(), d: d };
    Object.keys(o.items).sort(function (a, b) { return o.items[b].t - o.items[a].t; }).slice(6).forEach(function (k) { delete o.items[k]; });
    store.set(DISK_KEY, JSON.stringify(o));
  }

  function showCached(key, fetcher, draw, onError, skip) {
    var seq = routeSeq;
    var had = viewCache[key];
    var fromDisk = false;
    if (!had) { had = diskRead(key); fromDisk = !!had; }
    var before = had ? JSON.stringify(had) : null;
    var shown = null;
    if (had) { draw(had, true); shown = app.firstChild; refreshing(true); }
    return fetcher().then(function (d) {
      viewCache[key] = d;
      diskWrite(key, d);
      if (seq !== routeSeq) return;
      refreshing(false);
      if (before === JSON.stringify(d)) { viewCache[key] = had; return; }
      // Người dùng đã chuyển sang màn khác trong trang (vd. bấm Làm bài) → không kéo về màn cũ.
      if (had && app.firstChild !== shown) return;
      if (had && skip && skip()) return;
      draw(d, false);
    }, function (e) {
      if (seq !== routeSeq) return;
      refreshing(false);
      // Bản lưu trên máy mà nay không còn quyền xem / lớp đã xóa thì không giữ lại màn cũ.
      if (!had || (fromDisk && (e.code === 403 || e.code === 404))) onError(e);
      else if (e.code !== 401) toast('Chưa cập nhật được dữ liệu mới: ' + e.message, 'error');
    });
  }

  /** Đang dở tay (hộp thoại mở, đang gõ, đang làm bài) → không vẽ lại trang khi dữ liệu mới về. */
  function viewBusy() {
    if (document.querySelector('.overlay')) return true;
    if (leaveGuard && leaveGuard.isDirty && leaveGuard.isDirty()) return true;
    var el = document.activeElement;
    return !!(el && app.contains(el) && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
  }

  // Các thao tác chỉ đọc; thao tác khác (nộp, chấm, sửa…) xong thì quên dữ liệu trang bài tập/luyện tập đã nhớ.
  var READ_ACTIONS = { studentProgress: 1, me: 1, courses: 1, course: 1, todo: 1, home: 1, docs: 1, file: 1, qimage: 1, assignment: 1, assignmentFile: 1,
    submissionFile: 1, getDraft: 1, saveDraft: 1, draftFile: 1, quiz: 1, attempt: 1, aiStyle: 1, starBoard: 1, starDetail: 1, dailyBackup: 1, myAvatar: 1, duelInfo: 1, duelDetail: 1, examLeave: 1,
    qaList: 1, qaThread: 1, qaFile: 1,
    catalog: 1, freeDocs: 1, freeFile: 1, khoDe: 1, khoDeFile: 1, feeBoard: 1, users: 1 };
  // Chỉ quên trang của đúng bài vừa đổi; các bài khác giữ lại để mở là hiện ngay (showCached luôn hỏi lại máy chủ ở phía sau).
  // Chấm điểm và ẩn/mở bài tự sửa dữ liệu đang nhớ (sendLater) nên không cần quên.
  function forgetItemViews(action, params) {
    early = {};
    if (action === 'grade' || action === 'setAssignmentHidden') return;
    var ids = ['id', 'assignmentId', 'quizId', 'submissionId'].map(function (k) { return params[k]; }).filter(function (x) { return typeof x === 'string' && x; });
    Object.keys(viewCache).forEach(function (k) {
      if (!/^(bai|quiz):/.test(k) || !ids.length) return;
      var text = k + JSON.stringify(viewCache[k]);
      if (ids.some(function (id) { return text.indexOf(id) >= 0; })) delete viewCache[k];
    });
  }

  /* ── Gửi ngầm: màn hình đổi ngay, việc gửi xếp hàng lần lượt phía sau ── */
  var sendChain = Promise.resolve();
  var sending = 0;     // số việc chưa gửi xong (kể cả đang chờ thầy cô bấm Thử lại thì không tính)
  var sendSeq = 0;     // đổi mỗi khi có việc mới: dữ liệu tải về trước đó coi là cũ
  var savingEl = null;
  function drawSaving() {
    if (!savingEl) {
      savingEl = h('div', { class: 'refreshing saving', role: 'status' });
      document.body.appendChild(savingEl);
    }
    if (sending) fill(savingEl, h('span', { class: 'spinner' }), 'Đang lưu' + (sending > 1 ? ' ' + sending + ' việc' : '') + '…');
    savingEl.classList.toggle('show', sending > 0);
  }
  window.addEventListener('beforeunload', function (e) {
    if (sending) { e.preventDefault(); e.returnValue = ''; }
  });
  /**
   * o: { what (tên việc, để báo khi hỏng), ok(kết quả), fail() – trả màn hình về như cũ }
   * Lỗi mạng / máy chủ bận thì tự gửi lại 2 lần (chỉ dùng cho việc gửi lại không sao). Vẫn hỏng thì trả lại như cũ và hiện hộp có nút Thử lại.
   */
  function sendLater(action, params, o) {
    sending++; sendSeq++;
    drawSaving();
    var user = me && me.username;
    function attempt(left) {
      if (!me || me.username !== user) return Promise.reject(new Error('Phiên đăng nhập đã đổi.'));
      return api(action, params).catch(function (e) {
        if (left > 0 && (!e.code || e.code === 503)) {
          return new Promise(function (res) { setTimeout(res, 2000); }).then(function () { return attempt(left - 1); });
        }
        throw e;
      });
    }
    sendChain = sendChain.then(function () { return attempt(2); }).then(function (r) {
      sending--; sendSeq++; drawSaving();
      if (o.ok) o.ok(r);
    }, function (e) {
      sending--; sendSeq++; drawSaving();
      if (o.fail) o.fail();
      modal('Chưa lưu được: ' + o.what, [h('p', { class: 'err' }, e.message), h('p', null, 'Màn hình đã trả lại như trước khi bấm.')], function (close) {
        return [h('button', { class: 'btn btn-ghost', onclick: close }, 'Đóng'),
          h('button', { class: 'btn', onclick: function () { close(); if (o.redo) o.redo(); sendLater(action, params, o); } }, 'Thử lại')];
      });
    }).catch(function (e) { if (window.console) console.error(e); });
  }
  /** Tải dữ liệu sau khi mọi việc gửi ngầm đã xong; có việc mới chen vào lúc đang tải thì tải lại, để không vẽ đè dữ liệu cũ. */
  function loadFresh(fn) {
    return sendChain.then(function () {
      var n = sendSeq;
      return fn().then(function (d) { return n === sendSeq ? d : loadFresh(fn); });
    });
  }

  /* ── Tải trước khi bấm: chạm / nhấn vào tên bài (thầy cô: rê chuột) là bắt đầu tải ── */
  var early = {};      // key → { t, p }: lần tải đang chờ được dùng, dùng một lần
  var LOADERS = {
    khoa: ['course:', function (id) {
      return Promise.all([api('course', { courseId: id }), getCourses()]).then(function (res) {
        delete res[0].ok;
        res[0].group = courseGroup(res[1], id);
        return res[0];
      });
    }],
    bai: ['bai:', function (id) {
      return Promise.all([api('assignment', { id: id }), getCourses()]).then(function (res) { delete res[0].ok; res[0].fetchedAt = Date.now(); return res[0]; });
    }],
    luyen: ['quiz:', function (id) {
      return Promise.all([api('quiz', { id: id }), getCourses()]).then(function (res) { delete res[0].ok; return res[0]; });
    }]
  };
  function loadItem(kind, id) {
    var key = LOADERS[kind][0] + id, w = early[key], seq = sendSeq;
    delete early[key];
    var fresh = function () { return loadFresh(function () { return LOADERS[kind][1](id); }); };
    if (!w || Date.now() - w.t > 15000 || sending) return fresh();
    return w.p.then(function (d) { return seq === sendSeq ? d : fresh(); }, fresh);
  }
  function warm(target) {
    var a = target && target.closest ? target.closest('a[href^="#/"]') : null;
    var m = a && /^#\/(khoa|bai|luyen)\/([^\/]+)$/.exec(a.getAttribute('href'));
    if (!m || !token || !me || sending) return;
    var id = decodeURIComponent(m[2]), key = LOADERS[m[1]][0] + id;
    if (early[key] && Date.now() - early[key].t < 15000) return;
    if (location.hash === a.getAttribute('href')) return;
    var p = LOADERS[m[1]][1](id);
    p.catch(function () { /* lúc mở trang thật sẽ tải lại và báo lỗi */ });
    early[key] = { t: Date.now(), p: p };
  }
  var hoverTimer = null;
  document.addEventListener('mouseover', function (e) {
    clearTimeout(hoverTimer);
    if (!me || (me.role !== 'teacher' && me.role !== 'admin')) return; // học sinh đông, không tải theo rê chuột để máy chủ khỏi nghẽn
    var t = e.target;
    hoverTimer = setTimeout(function () { warm(t); }, 180);
  });
  document.addEventListener('mousedown', function (e) { if (e.button === 0) warm(e.target); });

  function getCourses(force) {
    if (coursesCache && !force) return Promise.resolve(coursesCache);
    return api('courses').then(function (d) { coursesCache = d.courses; return coursesCache; });
  }

  /* ═════════ File: đọc, nén ảnh, xem, tải ═════════ */

  function readBase64(f) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result).split(',')[1] || ''); };
      r.onerror = function () { reject(new Error('Không đọc được file ' + f.name + '.')); };
      r.readAsDataURL(f);
    });
  }

  function readArrayBuffer(blob) {
    if (blob && typeof blob.arrayBuffer === 'function') return blob.arrayBuffer();
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = function () { reject(new Error('Không đọc được dữ liệu file.')); };
      r.readAsArrayBuffer(blob);
    });
  }

  function readText(blob) {
    if (blob && typeof blob.text === 'function') return blob.text();
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result || '')); };
      r.onerror = function () { reject(new Error('Không đọc được nội dung văn bản.')); };
      r.readAsText(blob);
    });
  }

  /** Ảnh chụp điện thoại thường 3–6 MB: thu nhỏ còn cạnh dài 1800px, JPEG ~ 300–600 KB. */
  function isHeic(file) { return /hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name || ''); }
  /**
   * Thu nhỏ ảnh trước khi gửi. Ảnh HEIC (iPhone) luôn được đổi sang JPG để giáo viên mở được trên mọi máy;
   * trình duyệt không đọc được HEIC (Chrome trên máy tính, Android) thì báo lỗi thay vì gửi file không xem được.
   */
  function heicError(file) {
    return new Error('Máy này không đọc được ảnh "' + file.name + '" (định dạng HEIC của iPhone). Em hãy bấm 📷 Chụp ảnh, hoặc gửi ảnh JPG / PNG.');
  }
  function compressImage(file) {
    var heic = isHeic(file);
    return new Promise(function (resolve, reject) {
      if (!heic && (!/^image\/(jpeg|png|webp)$/i.test(file.type) || file.size < 400 * 1024)) return resolve(file);
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var max = 1800;
        var s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        var c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * s);
        c.height = Math.round(img.naturalHeight * s);
        var ctx = c.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        c.toBlob(function (b) {
          URL.revokeObjectURL(url);
          if (!b) return heic ? reject(heicError(file)) : resolve(file);
          if (!heic && b.size >= file.size) return resolve(file);
          resolve(new File([b], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' }));
        }, 'image/jpeg', 0.82);
      };
      img.onerror = function () { URL.revokeObjectURL(url); if (heic) reject(heicError(file)); else resolve(file); };
      img.src = url;
    });
  }

  function base64ToBlob(d) {
    var bin = atob(d.data);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: d.mimeType || 'application/octet-stream' });
  }

  /**
   * File đã tải (PDF, ảnh bài nộp…) được nhớ trong trình duyệt (Cache Storage) theo tài khoản,
   * để lần sau mở lại không phải tải qua Apps Script (rất chậm với file lớn).
   * Xóa sạch khi đăng xuất / đổi tài khoản; tự bỏ file quá 30 ngày.
   */
  var fileCache = {
    NAME: 'ttm-files-v1',
    MAX_BYTES: 30 * 1024 * 1024,
    MAX_AGE: 30 * 24 * 3600 * 1000,
    ok: function () { return !!(window.caches && window.isSecureContext); },
    url: function (key) { return location.origin + '/__ttm_file__/' + encodeURIComponent((me ? me.username : '') + '|' + key); },
    get: function (key) {
      if (!fileCache.ok()) return Promise.resolve(null);
      return caches.open(fileCache.NAME).then(function (c) { return c.match(fileCache.url(key)); }).then(function (res) {
        if (!res) return null;
        return res.blob().then(function (b) { return { name: decodeURIComponent(res.headers.get('x-name') || ''), blob: b }; });
      }).catch(function () { return null; });
    },
    put: function (key, r) {
      if (!fileCache.ok() || !r.blob || r.blob.size > fileCache.MAX_BYTES) return;
      var res = new Response(r.blob, { headers: { 'content-type': r.blob.type || 'application/octet-stream', 'x-name': encodeURIComponent(r.name || ''), 'x-time': String(Date.now()) } });
      caches.open(fileCache.NAME).then(function (c) { return c.put(fileCache.url(key), res); }).catch(function () { /* hết chỗ… bỏ qua */ });
    },
    clear: function () {
      if (fileCache.ok()) caches.delete(fileCache.NAME).catch(function () {});
    },
    prune: function () {
      if (!fileCache.ok()) return;
      caches.open(fileCache.NAME).then(function (c) {
        return c.keys().then(function (reqs) {
          return Promise.all(reqs.map(function (req) {
            return c.match(req).then(function (res) {
              var t = Number(res && res.headers.get('x-time'));
              if (!t || Date.now() - t > fileCache.MAX_AGE) return c.delete(req);
            });
          }));
        });
      }).catch(function () {});
    }
  };
  // Chỉ nhớ lâu những file không đổi theo khóa (tài liệu, file đề có tên + dung lượng, ảnh bài nộp, hình câu hỏi).
  var PERSIST_KEY = /^(doc|asg|sub|qimg):/;

  var blobCache = {};
  // Giới hạn tải file/hình qua Apps Script tối đa 3 lượt cùng lúc để không bắn ồ ạt.
  var blobActive = 0;
  var blobQueue = [];
  var MAX_BLOB_CONCURRENT = 3;
  function pumpBlobQueue() {
    while (blobActive < MAX_BLOB_CONCURRENT && blobQueue.length) {
      blobQueue.shift()();
    }
  }
  function runBlobFetch(fetcher) {
    return new Promise(function (resolve, reject) {
      blobQueue.push(function () {
        blobActive++;
        Promise.resolve().then(fetcher).then(function (v) {
          blobActive--;
          pumpBlobQueue();
          resolve(v);
        }, function (e) {
          blobActive--;
          pumpBlobQueue();
          reject(e);
        });
      });
      pumpBlobQueue();
    });
  }
  /** fetcher: () => Promise<{name,mimeType,data}>; key dùng để nhớ, tránh tải lại. */
  function getBlob(key, fetcher) {
    if (!blobCache[key]) {
      var persist = PERSIST_KEY.test(key);
      blobCache[key] = (persist ? fileCache.get(key) : Promise.resolve(null)).then(function (hit) {
        if (hit) return hit;
        return runBlobFetch(fetcher).then(function (d) {
          var r = { name: d.name, blob: base64ToBlob(d) };
          if (persist) fileCache.put(key, r);
          return r;
        });
      });
      blobCache[key].catch(function () { delete blobCache[key]; });
    }
    return blobCache[key];
  }
  /** Địa chỉ xem ảnh của một file đã tải: mỗi file chỉ tạo một lần, dùng lại khi vẽ lại giao diện. */
  function blobUrl(r) { return r.url || (r.url = URL.createObjectURL(r.blob)); }

  function saveBlob(name, blob) {
    var url = URL.createObjectURL(blob);
    var a = h('a', { href: url, download: name });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  }

  function download(key, fetcher, btn) {
    busy(btn, true, 'Đang tải…');
    getBlob(key, fetcher).then(function (r) { saveBlob(r.name, r.blob); }, function (e) { toast(e.message, 'error'); })
      .then(function () { busy(btn, false); });
  }

  function viewable(mime, name) {
    return /^(application\/pdf|image\/|text\/plain)/.test(mime || '') || /\.pdf$/i.test(name || '');
  }

  var pdfjsPromise = null;
  function loadPdfJs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (!pdfjsPromise) {
      pdfjsPromise = new Promise(function (resolve, reject) {
        var s = document.createElement('script');
        s.src = PDFJS + 'pdf.min.js';
        s.onload = function () {
          window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js';
          resolve(window.pdfjsLib);
        };
        s.onerror = function () { pdfjsPromise = null; reject(new Error('Không tải được trình xem PDF.')); };
        document.head.appendChild(s);
      });
    }
    return pdfjsPromise;
  }

  /** Trình xem toàn màn hình: PDF (từng trang), ảnh, văn bản. */
  function openViewer(title, key, fetcher, onClose) {
    var body = h('div', { class: 'viewer-body' }, loading('Đang mở tài liệu…'));
    var zoom = 1;
    var pdfDoc = null;
    var dlBtn = h('button', { class: 'btn btn-sm btn-light' }, 'Tải về');
    var zoomOut = h('button', { class: 'icon-btn', 'aria-label': 'Thu nhỏ', hidden: true }, '−');
    var zoomIn = h('button', { class: 'icon-btn', 'aria-label': 'Phóng to', hidden: true }, '+');
    var pageInfo = h('span', { class: 'viewer-info' });
    var overlay = h('div', { class: 'viewer', role: 'dialog', 'aria-label': title },
      h('div', { class: 'viewer-bar' },
        h('button', { class: 'icon-btn', 'aria-label': 'Đóng', onclick: close }, '←'),
        h('strong', { class: 'viewer-title' }, title),
        pageInfo, zoomOut, zoomIn, dlBtn),
      body);
    function close() {
      overlay.remove();
      document.removeEventListener('keydown', onKey);
      document.body.classList.remove('no-scroll');
      if (observer) observer.disconnect();
      if (pdfDoc) pdfDoc.destroy();
      if (onClose) onClose();
    }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    document.body.classList.add('no-scroll');
    document.body.appendChild(overlay);

    getBlob(key, fetcher).then(function (r) {
      dlBtn.addEventListener('click', function () { saveBlob(r.name, r.blob); });
      var type = r.blob.type;
      if (type === 'application/pdf' || /\.pdf$/i.test(r.name)) return showPdf(r.blob);
      if (/^image\//.test(type)) {
        var vImg = h('img', { class: 'viewer-img', src: blobUrl(r), alt: title });
        turnedUrl(key, r).then(function (u) { vImg.src = u; }, function () {});
        dlBtn.parentNode.insertBefore(turnBtn(key, r, vImg, 'icon-btn'), dlBtn);
        fill(body, vImg);
        return;
      }
      if (/^text\//.test(type)) {
        return readText(r.blob).then(function (t) { fill(body, h('pre', { class: 'viewer-text' }, t)); });
      }
      fill(body, h('div', { class: 'viewer-empty' },
        h('p', null, 'Không xem trước được loại file này trên web.'),
        h('button', { class: 'btn', onclick: function () { saveBlob(r.name, r.blob); } }, 'Tải về để mở')));
    }).catch(function (e) {
      fill(body, h('div', { class: 'viewer-empty' }, h('p', null, e.message)));
    });

    function showPdf(blob) {
      return loadPdfJs().then(function (lib) {
        return readArrayBuffer(blob).then(function (buf) { return lib.getDocument({ data: buf }).promise; });
      }).then(function (doc) {
        pdfDoc = doc;
        zoomIn.hidden = zoomOut.hidden = false;
        zoomIn.onclick = function () { zoom = Math.min(3, zoom + 0.25); renderPages(); };
        zoomOut.onclick = function () { zoom = Math.max(0.5, zoom - 0.25); renderPages(); };
        pageInfo.textContent = doc.numPages + ' trang';
        renderPages();
      }).catch(function () {
        // Không có PDF.js (mất mạng tới CDN…) → dùng trình xem có sẵn của trình duyệt.
        var url = URL.createObjectURL(blob);
        fill(body, h('iframe', { class: 'viewer-frame', src: url, title: title }));
      });
    }

    // Chỉ vẽ các trang đang ở gần chỗ đang xem; trang cuộn đi xa thì xóa hình để trả bộ nhớ
    // (tài liệu 20–30 trang trên iPad / điện thoại cũ không bị văng).
    var observer = null;
    var renderGen = 0;
    function renderPages() {
      if (observer) observer.disconnect();
      var gen = ++renderGen;
      var width = Math.min(body.clientWidth - 24, 1000) * zoom;
      var pages = h('div', { class: 'viewer-pages' });
      fill(body, pages);
      var ratio = window.devicePixelRatio || 1;
      function draw(canvas) {
        if (canvas._tok) return;
        var tok = canvas._tok = {};
        return pdfDoc.getPage(canvas._n).then(function (page) {
          if (canvas._tok !== tok || gen !== renderGen || !overlay.isConnected) return;
          var v1 = page.getViewport({ scale: 1 });
          var vp = page.getViewport({ scale: (width / v1.width) * ratio });
          canvas.width = vp.width;
          canvas.height = vp.height;
          canvas.style.width = (vp.width / ratio) + 'px';
          canvas.style.height = (vp.height / ratio) + 'px';
          canvas._task = page.render({ canvasContext: canvas.getContext('2d'), viewport: vp });
          return canvas._task.promise.then(function () { canvas._task = null; }, function () { /* đã hủy */ });
        });
      }
      function release(canvas) {
        if (!canvas._tok) return;
        canvas._tok = null;
        if (canvas._task) { canvas._task.cancel(); canvas._task = null; }
        canvas.width = canvas.height = 0;
      }
      pdfDoc.getPage(1).then(function (p1) {
        if (gen !== renderGen) return;
        var v1 = p1.getViewport({ scale: 1 });
        var slots = [];
        for (var n = 1; n <= pdfDoc.numPages; n++) {
          var canvas = h('canvas', { class: 'viewer-page' });
          canvas._n = n;
          canvas.width = canvas.height = 0;
          canvas.style.width = width + 'px';
          canvas.style.height = (width * v1.height / v1.width) + 'px';
          pages.appendChild(canvas);
          slots.push(canvas);
        }
        if (!('IntersectionObserver' in window)) {
          slots.reduce(function (chain, c) { return chain.then(function () { return draw(c); }); }, Promise.resolve());
          return;
        }
        observer = new IntersectionObserver(function (entries) {
          entries.forEach(function (en) { if (en.isIntersecting) draw(en.target); else release(en.target); });
        }, { root: body, rootMargin: '1500px 0px' });
        slots.forEach(function (c) { observer.observe(c); });
      });
    }
  }

  function fileKind(mime, name) {
    var m = mime || '';
    var ext = ((name || '').split('.').pop() || '').toLowerCase();
    if (m === 'application/pdf' || ext === 'pdf') return ['PDF', 'k-pdf'];
    if (/word|document/.test(m) || ext === 'doc' || ext === 'docx') return ['WORD', 'k-word'];
    if (/sheet|excel/.test(m) || ext === 'xls' || ext === 'xlsx') return ['EXCEL', 'k-excel'];
    if (/presentation|powerpoint/.test(m) || ext === 'ppt' || ext === 'pptx') return ['SLIDE', 'k-slide'];
    if (/^image\//.test(m)) return ['ẢNH', 'k-image'];
    if (/^audio\//.test(m)) return ['AUDIO', 'k-audio'];
    if (/^video\//.test(m)) return ['VIDEO', 'k-video'];
    return [ext ? ext.toUpperCase().slice(0, 5) : 'FILE', 'k-file'];
  }

  /** Nút "Xem" + "Tải về" cho một file lưu trên máy chủ. */
  function fileButtons(title, f, key, fetcher) {
    var out = [];
    if (viewable(f.mimeType, f.name)) {
      out.push(h('button', { class: 'btn btn-sm', onclick: function () { openViewer(title, key, fetcher); } }, 'Xem'));
    }
    var dl = h('button', { class: 'btn btn-sm btn-ghost' }, 'Tải về');
    dl.addEventListener('click', function () { download(key, fetcher, dl); });
    out.push(dl);
    return out;
  }

  /* ═════════ Điều hướng ═════════ */

  var waitMods = false;
  function route() {
    waitMods = false;
    // Trang cũ có thể còn việc chạy ngầm (đồng hồ làm bài…) → dọn trước khi vẽ trang mới.
    if (leaveGuard && leaveGuard.onLeave) leaveGuard.onLeave();
    leaveGuard = null;
    routeSeq++;
    if (nagClose) nagClose();
    refreshing(false);
    feeSync.detach();
    renderNav();
    var parts = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
    // Các file trò chơi, đấu, sao… nạp sau (index.html); trang cần chúng thì chờ nạp xong rồi vẽ.
    if (window.TTM_CHO_NAP && /^(tro-choi|dau|dau-host|dau-demo|lop-truc-tiep|hoi-thay|sao|nhan-vat|thach-dau|khoa)$/.test(parts[0])) {
      waitMods = true;
      return fill(app, loading());
    }
    if (parts[0] === 'tro-choi' && window.TTMPlay) {
      window.scrollTo(0, 0);
      return window.TTMPlay.render(parts.slice(1));
    }
    if (parts[0] === 'muc-luc') {
      window.scrollTo(0, 0);
      return renderCatalog(parts[1]);
    }
    if (parts[0] === 'kho-de') {
      window.scrollTo(0, 0);
      if (!parts[1]) return renderKhoDe({});
      if (parts[1] === 'lop') return renderKhoDe({ grade: parts[2] || '' });
      if (parts[1] === 'tim') return renderKhoDe({ q: parts.slice(2).join('/') });
      return renderKhoDe({ exam: parts[1], focus: parts[2] || '' });
    }
    // Trang Tài liệu miễn phí cũ đã gộp vào Kho đề (12/2026): link cũ chuyển sang Kho đề.
    if (parts[0] === 'tai-lieu-mien-phi' || parts[0] === 'tai-lieu') {
      location.replace('#/kho-de');
      return;
    }
    if (!token) return renderLogin();
    if (!me) return boot();
    if (me.role === 'khach') { refreshMe(); return renderGuest(); }
    if (parts[0] && ['khoa', 'bai', 'luyen', 'soan-de', 'soan-the', 'giao-bai', 'tai-khoan', 'hoc-phi', 'dau', 'dau-host', 'dau-demo', 'lop-truc-tiep', 'hoi-thay'].indexOf(parts[0]) >= 0) refreshMe();
    window.scrollTo(0, 0);
    if (parts[0]) nagFetch(); // trang chủ tự nhắc khi tải xong dữ liệu
    switch (parts[0]) {
      case 'khoa': if (parts[1]) return renderCourse(parts[1]); break;
      case 'bai': if (parts[1]) return renderAssignment(parts[1]); break;
      case 'luyen': if (parts[1]) return renderQuiz(parts[1]); break;
      case 'soan-the': return renderQuizEditor(parts[1], parts[2], 'flash');
      case 'soan-de': return renderQuizEditor(parts[1], parts[2]);
      case 'giao-bai': return renderAssignmentEditor(parts[1], parts[2]);
      case 'dau-host':
        if (!window.TTMGame) return;
        if (parts[1]) return window.TTMGame.renderHost(parts[1], parts[2]);
        break;
      case 'dau-demo':
        if (!window.TTMDemo) return;
        if (parts[1]) return window.TTMDemo.renderDemo(parts[1]);
        break;
      case 'nhan-vat':
        if (!window.TTMStars) break;
        window.scrollTo(0, 0);
        return window.TTMStars.renderAvatar();
      case 'thach-dau':
        if (!window.TTMDuel || !parts[1]) break;
        window.scrollTo(0, 0);
        return window.TTMDuel.renderLobby(parts[1]);
      case 'tien-do': if (parts[1] && parts[2]) return renderProgress(parts[1], parts[2]); break;
      case 'lop': return renderClasses();
      case 'sao':
        if (!parts[1]) return renderStarPicker();
        if (!window.TTMStars) break;
        window.scrollTo(0, 0);
        return window.TTMStars.renderBoard(parts[1]);
      case 'lop-truc-tiep':
        if (!window.TTMLive || !parts[1]) break;
        return liveRoute(parts[1]);
      case 'hoi-thay':
        if (!window.TTMHoiThay) break;
        if (!parts[1]) return window.TTMHoiThay.renderList();
        return window.TTMHoiThay.renderThread(parts[1], parts[2] || '');
      case 'dau':
        if (!window.TTMGame) return;
        if (parts[1]) return window.TTMGame.renderPlay(parts[1]);
        return window.TTMGame.renderJoin();
      case 'ung-dung': return renderAppsHub();
      case 'quan-ly': if (me.role === 'teacher' || me.role === 'admin') return renderManageHub(); break;
      case 'tai-khoan': if (me.role === 'admin') return renderUsers(); break;
      case 'hoc-phi': if (me.role === 'admin') return renderFees(parts[1]); break;
    }
    return renderHome();
  }

  function boot() {
    fill(app, loading());
    meChecked = true;
    api('me').then(function (d) { me = d.user; saveMe(); route(); }, function (e) {
      if (token) fill(app, errorBox(e.message, boot));
    });
  }

  /**
   * Đã có thông tin tài khoản lưu trong máy → vẽ trang ngay, hỏi lại máy chủ ở phía sau
   * (trang chủ không cần: lần gọi 'home' đã trả kèm thông tin tài khoản).
   */
  function refreshMe() {
    if (meChecked || !token) return;
    meChecked = true;
    var t = token;
    api('me').then(function (d) { if (t === token) updateMe(d.user); }, function () { /* 401 → api() tự đưa về đăng nhập */ });
  }
  function updateMe(user) {
    meChecked = true;
    if (!user || !token) return;
    var changed = JSON.stringify(user) !== JSON.stringify(me);
    var roleChanged = !me || me.role !== user.role || String(me.courses) !== String(user.courses);
    me = user;
    saveMe();
    if (changed) renderNav();
    if (roleChanged) { viewCache = {}; route(); }
  }

  function go(hash) {
    if (location.hash === hash) route(); else location.hash = hash;
  }

  window.addEventListener('hashchange', function (e) {
    if (leaveGuard && !leaveGuard()) {
      history.replaceState(null, '', e.oldURL);
      return;
    }
    route();
  });

  /* ═════════ Thanh trên cùng ═════════ */

  function renderNav() {
    drawDemoBar();
    drawNav();
    if (window.TTMHoiThay) window.TTMHoiThay.sync(); // bong bóng chat theo tài khoản và trang đang mở
  }
  function drawNav() {
    if (!me) {
      setShell(false);
      var guestClose = function (e) { var d = e.target.closest('details'); if (d) d.open = false; };
      fill(navUser,
        h('nav', { class: 'nav-links' },
          h('a', { href: '../', class: 'nav-link nav-home-link' }, '← Trang chủ'),
          h('a', { href: '#/muc-luc', class: 'nav-link' }, '📚 Các lớp'),
          h('a', { href: '#/kho-de', class: 'nav-link' }, '📝 Kho đề'),
          h('a', { href: '#/tro-choi', class: 'nav-link' }, '🎮 Trò chơi')
        ),
        h('details', { class: 'user-menu guest-menu' },
          h('summary', { 'aria-label': 'Menu' }, '☰', h('span', { class: 'guest-menu-word' }, ' Menu')),
          h('div', { class: 'user-menu-list' },
            h('a', { href: '../', class: 'nav-home-link', onclick: guestClose }, '← Trang chủ'),
            h('a', { href: '#/muc-luc', onclick: guestClose }, '📚 Các lớp'),
            h('a', { href: '#/kho-de', onclick: guestClose }, '📝 Kho đề'),
            h('a', { href: '#/tro-choi', onclick: guestClose }, '🎮 Trò chơi')
          )
        ),
        h('a', { href: '#/', class: 'btn btn-sm' }, 'Đăng nhập')
      );
      return;
    }
    if (me.role === 'khach') {
      setShell(false);
      fill(navUser,
        h('details', { class: 'user-menu' },
          h('summary', { 'aria-label': 'Tài khoản' }, h('span', { class: 'ava', 'aria-hidden': 'true' }, initials(me.fullName)), h('span', { class: 'user-name' }, me.fullName)),
          h('div', { class: 'user-menu-list' },
            h('button', { onclick: function (e) { e.target.closest('details').open = false; changePassword(); } }, 'Đổi mật khẩu'),
            h('button', { onclick: logout }, 'Đăng xuất'))));
      return;
    }
    var laGiaoVien = me.role === 'teacher' || me.role === 'admin';
    var cur = navSection();
    var closeMenu = function (e) { var d = e.target.closest('details'); if (d) d.open = false; };
    var userMenuItems = function () {
      return [
        me.role === 'student' ? h('button', { onclick: function (e) { closeMenu(e); go('#/nhan-vat'); } }, 'Nhân vật của em') : null,
        h('button', { class: 'menu-mobile', onclick: function (e) { closeMenu(e); go('#/kho-de'); } }, 'Kho đề'),
        me.role === 'admin' ? h('button', { onclick: function (e) { closeMenu(e); startDemo(); } }, 'Xem thử như học sinh') : null,
        laGiaoVien ? h('button', { onclick: function (e) { closeMenu(e); changePassword(); } }, 'Đổi mật khẩu') : null,
        h('button', { onclick: logout }, isDemo() ? 'Về tài khoản admin' : 'Đăng xuất')
      ];
    };
    var avatarEl = function () { return h('span', { class: 'ava', 'aria-hidden': 'true' }, initials(me.fullName)); };

    // Thanh trên (điện thoại / máy tính bảng): logo + nút tài khoản
    fill(navUser,
      h('details', { class: 'user-menu' },
        h('summary', { 'aria-label': 'Tài khoản' }, avatarEl(), h('span', { class: 'user-name' }, me.fullName)),
        h('div', { class: 'user-menu-list' }, userMenuItems())));

    // Thanh bên trái (máy tính / laptop)
    var sideLink = function (key, href, ic, label) {
      return h('a', { href: href, class: 'side-link' + (cur === key ? ' on' : '') }, icon(ic), h('span', null, label));
    };
    fill(sideNav,
      h('a', { href: '#/', class: 'side-brand' }, h('span', { class: 'logo' }, 'M'), 'Toán Thầy Minh'),
      h('nav', { class: 'side-links' },
        sideLink('home', '#/', 'home', 'Trang chủ'),
        sideLink('lop', '#/lop', 'book', 'Lớp học'),
        sideLink('hoi-thay', '#/hoi-thay', 'chat', laGiaoVien ? 'Tin nhắn học sinh' : 'Hỏi thầy'),
        sideLink('ung-dung', '#/ung-dung', 'grid', 'Ứng dụng'),
        me.role === 'student' ? sideLink('sao', '#/sao', 'star', 'Sao của em') : null,
        sideLink('kho-de', '#/kho-de', 'file', 'Kho đề'),
        laGiaoVien ? h('div', { class: 'side-group' }, 'Quản lý') : null,
        laGiaoVien ? sideLink('sao', '#/sao', 'star', 'Bảng sao') : null,
        me.role === 'admin' ? sideLink('hoc-phi', '#/hoc-phi', 'money', 'Học phí') : null,
        me.role === 'admin' ? sideLink('tai-khoan', '#/tai-khoan', 'users', 'Tài khoản') : null),
      h('details', { class: 'user-menu side-me' },
        h('summary', null, avatarEl(),
          h('span', { class: 'side-me-text' }, h('b', null, me.fullName), h('span', null, ROLE_LABEL[me.role] || me.role))),
        h('div', { class: 'user-menu-list' }, userMenuItems())));

    // Thanh 4 nút ở đáy màn hình (điện thoại / máy tính bảng)
    var tab = function (key, href, ic, label) {
      return h('a', { href: href, class: 'tab' + (cur === key || (key === 'quan-ly' && (cur === 'hoc-phi' || cur === 'tai-khoan' || cur === 'sao')) ? ' on' : '') }, icon(ic), h('span', null, label));
    };
    fill(tabBar,
      tab('home', '#/', 'home', 'Trang chủ'),
      tab('lop', '#/lop', 'book', 'Lớp học'),
      tab('ung-dung', '#/ung-dung', 'grid', 'Ứng dụng'),
      laGiaoVien ? tab('quan-ly', '#/quan-ly', 'cog', 'Quản lý') : tab('sao', '#/sao', 'star', 'Sao'));
    setShell(true);
  }

  /* —— Khung trang: thanh bên trái + thanh đáy (chỉ khi đã đăng nhập) —— */
  var sideNav = h('aside', { class: 'side-nav', 'aria-label': 'Menu chính' });
  var tabBar = h('nav', { class: 'tab-bar', 'aria-label': 'Menu chính' });
  document.body.appendChild(sideNav);
  document.body.appendChild(tabBar);
  // Bấm ra ngoài thì đóng các menu xổ xuống (tài khoản, Thêm, ⋯)
  document.addEventListener('click', function (e) {
    var open = document.querySelectorAll('details.user-menu[open], details.add-menu[open], details.row-menu[open]');
    for (var i = 0; i < open.length; i++) if (!open[i].contains(e.target)) open[i].open = false;
  });
  function setShell(on) {
    var b = document.body;
    b.className = (' ' + b.className + ' ').replace(' has-shell ', ' ').replace(/^\s+|\s+$/g, '') + (on ? ' has-shell' : '');
  }

  // Mục menu đang mở, theo địa chỉ trang
  function navSection() {
    var p = location.hash.replace(/^#\/?/, '').split('/')[0];
    if (!p) return 'home';
    if (p === 'khoa' || p === 'bai' || p === 'luyen' || p === 'soan-de' || p === 'soan-the' || p === 'giao-bai' || p === 'lop') return 'lop';
    if (p === 'ung-dung' || p === 'tro-choi' || p === 'dau' || p === 'dau-host' || p === 'dau-demo' || p === 'thach-dau') return 'ung-dung';
    if (p === 'sao' || p === 'nhan-vat') return 'sao';
    if (p === 'kho-de') return 'kho-de';
    return p;
  }

  // Biểu tượng nét mảnh (SVG) thay cho emoji ở menu
  var ICONS = {
    home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 19V5M8 7h7"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>',
    star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
    gift: '<path d="M3 9h18v4H3zM5 13v8h14v-8M12 9v12M12 9C9 9 7 4 9.5 4S12 9 12 9s.5-5 2.5-5S15 9 12 9"/>',
    cog: '<circle cx="12" cy="12" r="3"/><path d="M19 12a7 7 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14 3h-4l-.5 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7 7 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2 1.2L10 21h4l.5-2.6a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z"/>',
    money: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><circle cx="12" cy="12" r="2.5"/>',
    lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.5 3.3-5.5 6.5-5.5s5.9 2 6.5 5.5M16 4.8a3.5 3.5 0 0 1 0 6.4M18.5 14.8c1.6.8 2.7 2.6 3 5.2"/>',
    check: '<path d="M4 12.5 9 17.5 20 6.5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h4"/>',
    right: '<path d="m9 6 6 6-6 6"/>',
    game: '<rect x="2.5" y="7" width="19" height="11" rx="5"/><path d="M7.5 10.5v4M5.5 12.5h4M15.5 11.5h.01M18 13.5h.01"/>',
    sword: '<path d="M14.5 4H20v5.5L9 20.5 3.5 15zM7 13l4 4M4 20l2.5-2.5"/>',
    calc: '<rect x="5" y="2.5" width="14" height="19" rx="3"/><path d="M8 6.5h8v3H8zM8.5 13h.01M12 13h.01M15.5 13h.01M8.5 16.5h.01M12 16.5h.01M15.5 16.5h.01"/>',
    board: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M12 16v4M8 20h8M7 12l3-4 3 3 3-4"/>',
    palette: '<path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.5-.8 1.5-1.5 0-1.2-1-1.5-1-2.5s.8-1.5 2-1.5H17a4 4 0 0 0 4-4c0-4.7-4-8.5-9-8.5z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7.5" r="1"/>',
    flame: '<path d="M12 21c4 0 7-2.7 7-6.5 0-4-3-6-4-9.5-2 2-2.5 4-2.5 5.5C11 9 10 7.5 10 5.5 7 8 5 11 5 14.5 5 18.3 8 21 12 21z"/>',
    trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0zM8 6H4.5a3.5 3.5 0 0 0 3.6 4M16 6h3.5a3.5 3.5 0 0 1-3.6 4M12 13v4M8.5 20h7M10 17h4v3h-4z"/>',
    video: '<rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="m10 9 5 3-5 3z"/>',
    card: '<rect x="3" y="5" width="14" height="15" rx="2"/><path d="M7 3h12a2 2 0 0 1 2 2v12"/>',
    volume: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>',
    chat: '<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>',
    send: '<path d="M21 3 10.5 13.5M21 3l-6.5 18-4-7.5L3 9.5z"/>',
    camera: '<path d="M4 8h3l1.6-2.5h6.8L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.5"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m4 18 5.5-5 3.5 3 3-2.5 4.5 4"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    expand: '<path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"/>'
  };
  function icon(name, cls) {
    var sp = h('span', { class: 'ic' + (cls ? ' ' + cls : ''), 'aria-hidden': 'true' });
    sp.innerHTML = '<svg viewBox="0 0 24 24">' + (ICONS[name] || '') + '</svg>';
    return sp;
  }

  /* —— Admin xem thử như học sinh: giữ phiên admin để quay lại —— */
  var demoBar = null;
  function isDemo() { return !!(me && me.username === DEMO_USERNAME); }

  function startDemo() {
    if (leaveGuard && !leaveGuard()) return;
    leaveGuard = null;
    feeSync.flush();
    var admin = JSON.stringify({ token: token, me: me });
    api('demoStudent').then(function (r) {
      store.set(DEMO_BACK_KEY, admin);
      setSession(r.token, r.user);
      location.hash = '';
      route();
      toast('Đang xem thử như học sinh. Bài làm không được lưu.', 'success');
    }, function (e) { toast(e.message, 'error'); });
  }

  function endDemo() {
    if (leaveGuard && !leaveGuard()) return;
    leaveGuard = null;
    var t = token;
    var back = null;
    try { back = JSON.parse(store.get(DEMO_BACK_KEY) || 'null'); } catch (e) { back = null; }
    store.set(DEMO_BACK_KEY, null);
    if (back && back.token && back.me) setSession(back.token, back.me); else setSession(null, null);
    location.hash = '';
    route();
    if (t) {
      fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'logout', token: t }) }).catch(function () {});
    }
  }

  function drawDemoBar() {
    if (!isDemo()) {
      if (demoBar) { demoBar.parentNode.removeChild(demoBar); demoBar = null; }
      return;
    }
    if (demoBar) return;
    demoBar = h('div', { class: 'demo-bar', role: 'status' },
      h('span', null, '👀 Đang xem thử như học sinh · bài làm không được lưu'),
      h('button', { type: 'button', class: 'btn btn-sm', onclick: endDemo }, 'Về tài khoản admin'));
    app.parentNode.insertBefore(demoBar, app);
  }

  function logout() {
    if (isDemo()) return endDemo();
    if (leaveGuard && !leaveGuard()) return;
    leaveGuard = null;
    feeSync.flush();
    var t = token;
    setSession(null, null);
    location.hash = '';
    route();
    if (t) {
      fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'logout', token: t }) }).catch(function () {});
    }
  }

  function changePassword() {
    var oldI = h('input', { type: 'password', autocomplete: 'current-password' });
    var newI = h('input', { type: 'password', autocomplete: 'new-password' });
    var newI2 = h('input', { type: 'password', autocomplete: 'new-password' });
    modal('Đổi mật khẩu', h('div', { class: 'form' },
      field('Mật khẩu hiện tại', pwBox(oldI)),
      field('Mật khẩu mới (ít nhất 6 ký tự)', pwBox(newI)),
      field('Nhập lại mật khẩu mới', pwBox(newI2)),
      h('p', { class: 'small muted' }, 'Đổi xong, các máy khác đang dùng tài khoản này phải đăng nhập lại. Quên mật khẩu hiện tại thì nhờ quản trị đặt lại.')), function (close) {
      var ok = h('button', { class: 'btn' }, 'Lưu mật khẩu');
      ok.addEventListener('click', function () {
        if (!oldI.value) return toast('Nhập mật khẩu hiện tại trước nhé.', 'error');
        if (newI.value.length < 6) return toast('Mật khẩu mới cần ít nhất 6 ký tự.', 'error');
        if (newI.value !== newI2.value) return toast('Hai lần nhập mật khẩu mới không khớp.', 'error');
        if (newI.value === oldI.value) return toast('Mật khẩu mới phải khác mật khẩu hiện tại.', 'error');
        busy(ok, true);
        api('changePassword', { oldPassword: oldI.value, newPassword: newI.value }).then(function () {
          close();
          toast('Đã đổi mật khẩu. Lần sau đăng nhập bằng mật khẩu mới.', 'success');
        }, function (e) { busy(ok, false); toast(e.message, 'error'); });
      });
      return [h('button', { class: 'btn btn-ghost', onclick: close }, 'Hủy'), ok];
    });
  }

  /* ═════════ Đăng nhập ═════════ */

  function renderLogin() {
    var u = h('input', { name: 'username', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', required: true });
    var p = h('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true });
    var btn = h('button', { class: 'btn btn-block', type: 'submit' }, 'Đăng nhập');
    var form = h('form', { class: 'form' }, field('Tên đăng nhập', u), field('Mật khẩu', pwBox(p)), btn);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      busy(btn, true, 'Đang đăng nhập…');
      api('login', { username: u.value, password: p.value }).then(function (d) {
        setSession(d.token, d.user);
        meChecked = true;
        // Mở trang Máy tính / Bảng hình học khi chưa đăng nhập → đăng nhập xong quay lại trang đó
        var back = null;
        try { back = sessionStorage.getItem('ttm_sau_dang_nhap'); sessionStorage.removeItem('ttm_sau_dang_nhap'); } catch (e2) { back = null; }
        if (back === 'may-tinh') { location.href = '../may-tinh/'; return; }
        if (d.user && (d.user.role === 'khach' || (back === 'bang-hinh-hoc' && (d.user.role === 'teacher' || d.user.role === 'admin')))) { location.href = '../bang-hinh-hoc/'; return; }
        var afterHash = null;
        try { afterHash = sessionStorage.getItem('ttm_after_login'); sessionStorage.removeItem('ttm_after_login'); } catch (e3) { afterHash = null; }
        if (afterHash && afterHash.charAt(0) === '#') {
          if (location.hash === afterHash) route();
          else location.hash = afterHash;
          return;
        }
        // Đổi hash đã tự gọi route() (hashchange) → không gọi thêm lần nữa (tránh tải trang chủ 2 lần).
        if (!location.hash || location.hash === '#') location.hash = '#/';
        else route();
      }, function (err) {
        busy(btn, false);
        toast(err.message, 'error');
        p.select();
      });
    });
    fill(app, h('section', { class: 'login' },
      h('div', { class: 'login-card' },
        h('p', { class: 'eyebrow' }, 'Khu học tập'),
        h('h1', null, 'Đăng nhập'),
        h('p', { class: 'muted' }, 'Dùng tài khoản do trung tâm cấp để vào lớp học.'),
        !API ? h('p', { class: 'notice' }, 'Khu học tập đang được cài đặt, vui lòng quay lại sau.') : null,
        form,
        h('p', { class: 'small muted' }, 'Chưa có tài khoản hoặc quên mật khẩu? Liên hệ ' + CONTACT + '.'),
        h('div', { class: 'login-free-game' },
          h('p', null, '🎨 Chưa có tài khoản? Chơi thử trò chơi miễn phí'),
          h('a', { href: '#/tro-choi', class: 'btn btn-sm btn-ghost' }, 'Chơi trò chơi →'),
          h('div', { class: 'login-free-links' },
            h('a', { href: '#/muc-luc', class: 'small muted' }, '📚 Xem các lớp và chủ đề bài học'),
            h('span', { class: 'muted small' }, ' · '),
            h('a', { href: '#/kho-de', class: 'small muted' }, '📝 Kho đề thi')
          )
        ))));
    u.focus();
  }

  /* ═════════ Trang chính ═════════ */

  /* ═════════ Ứng dụng (#/ung-dung) và Quản lý (#/quan-ly) ═════════ */

  function hubCard(ic, tone, title, desc, href, extra) {
    return h(href ? 'a' : 'div', { class: 'card hub-card', href: href || null },
      icon(ic, 'tile t-' + tone),
      h('h3', null, title),
      h('p', { class: 'muted' }, desc),
      extra || null);
  }

  function courseLabel2(c) { return c.name + ' ' + String(c.grade || '').replace(/^Lớp\s*/i, ''); }

  // Danh sách lớp dạng nút nhỏ (Đấu cá nhân, Bảng sao): mỗi lớp một trang riêng
  function hubCourseLinks(box, prefix, onlyEdit) {
    getCourses().then(function (list) {
      var cs = mergedCourses(list).filter(function (c) { return !onlyEdit || c.canEdit; });
      if (!cs.length) { fill(box, h('p', { class: 'muted small' }, 'Chưa có lớp nào.')); return; }
      fill(box, h('div', { class: 'hub-courses' }, cs.map(function (c) {
        return h('a', { class: 'hub-course', href: prefix + encodeURIComponent(c.id), style: '--c:' + courseColor(c.id) }, courseLabel2(c));
      })));
    }, function (e) { fill(box, h('p', { class: 'muted small' }, e.message)); });
  }

  function pageHead(title, sub, action) {
    return h('div', { class: 'page-head page-head-row' },
      h('div', null, h('h1', null, title), sub ? h('p', { class: 'muted' }, sub) : null),
      action || null);
  }

  /* Tài khoản khách: chỉ có Bảng hình học (máy chủ cũng chặn mọi lệnh khác) */
  function renderGuest() {
    window.scrollTo(0, 0);
    fill(app,
      pageHead('Xin chào, ' + me.fullName, 'Tài khoản của bạn dùng được Bảng hình học.'),
      h('div', { class: 'hub-grid' },
        hubCard('board', 'violet', 'Bảng hình học', 'Bảng vẽ hình, viết bảng khi dạy.', '../bang-hinh-hoc/')));
  }

  function renderAppsHub() {
    var laGiaoVien = me.role === 'teacher' || me.role === 'admin';
    var duelBox = h('div', { class: 'hub-sub' }, h('p', { class: 'muted small' }, 'Đang tải danh sách lớp…'));
    fill(app,
      pageHead('Ứng dụng', 'Học mà chơi: thi đấu, trò chơi và công cụ học tập.'),
      h('div', { class: 'hub-grid' },
        hubCard('chat', 'blue', laGiaoVien ? 'Tin nhắn học sinh' : 'Hỏi thầy', laGiaoVien ? 'Xem và trả lời câu hỏi riêng của học sinh trong lớp.' : 'Nhắn tin riêng với thầy cô của lớp khi em cần hỏi bài.', '#/hoi-thay'),
        hubCard('game', 'green', 'Đấu cả lớp', laGiaoVien ? 'Mở phòng đấu cho cả lớp cùng chơi trong giờ học.' : 'Nhập mã phòng 6 số trên màn hình của thầy cô.', '#/dau'),
        hubCard('sword', 'amber', 'Đấu cá nhân', laGiaoVien ? 'Các trận thách đấu 1-1 cược sao của từng lớp.' : 'Thách một bạn cùng lớp làm 5 câu, ai thắng được sao.', null, duelBox),
        hubCard('palette', 'blue', 'Trò chơi', 'Tự chơi để luyện mắt, luyện tay.', '#/tro-choi'),
        hubCard('file', 'green', 'Kho đề thi', 'Đề thi quốc tế, tuyển sinh, kiểm tra và ôn tập.', '#/kho-de'),
        hubCard('calc', 'rose', 'Máy tính', 'Máy tính khoa học Máy 880 và Máy 580.', '../may-tinh/'),
        laGiaoVien ? hubCard('board', 'violet', 'Bảng hình học', 'Bảng vẽ hình, viết bảng khi dạy.', '../bang-hinh-hoc/') : null,
        laGiaoVien ? hubCard('lock', 'violet', 'Đổi mật khẩu', 'Đặt mật khẩu mới cho tài khoản của bạn.', null,
          h('div', { class: 'hub-sub' }, h('button', { class: 'btn btn-sm btn-ghost', onclick: changePassword }, 'Đổi mật khẩu'))) : null));
    hubCourseLinks(duelBox, '#/thach-dau/', false);
  }

  function renderManageHub() {
    var isAdmin = me.role === 'admin';
    var demoCard = isAdmin ? hubCard('users', 'violet', 'Xem thử như học sinh', 'Mở Khu học tập dưới mắt một học sinh.', null) : null;
    if (demoCard) { demoCard.style.cursor = 'pointer'; demoCard.addEventListener('click', startDemo); }
    fill(app,
      pageHead('Quản lý', isAdmin ? 'Tin nhắn học sinh, bảng sao, học phí và tài khoản.' : 'Tin nhắn học sinh và bảng sao các lớp bạn dạy.'),
      h('div', { class: 'hub-grid' },
        hubCard('chat', 'blue', 'Tin nhắn học sinh', 'Xem và trả lời câu hỏi riêng của học sinh.', '#/hoi-thay'),
        hubCard('star', 'amber', 'Bảng sao', 'Xem sao, thưởng hoặc trừ sao cho học sinh.', '#/sao'),
        isAdmin ? hubCard('money', 'green', 'Học phí', 'Thống kê và đánh dấu học phí theo tháng.', '#/hoc-phi') : null,
        isAdmin ? hubCard('users', 'blue', 'Tài khoản', 'Tạo, sửa tài khoản và ghi danh vào lớp.', '#/tai-khoan') : null,
        demoCard));
  }

  /* —— Lớp gộp thẻ: dữ liệu vẫn là hai lớp riêng, giao diện hiện một thẻ, lớp phụ là một tab của lớp chính —— */
  var COURSE_TABS = { khtn5: { host: 'toankhtn5', tab: 'Science' } };

  function findById(list, id) {
    return (list || []).filter(function (x) { return x.id === id; })[0] || null;
  }

  /** Nhóm lớp chính + lớp phụ chứa lớp id; null nếu không gộp hoặc tài khoản không thấy đủ cả hai lớp. */
  function courseGroup(list, id) {
    var group = null;
    Object.keys(COURSE_TABS).forEach(function (subId) {
      var t = COURSE_TABS[subId];
      if (id !== subId && id !== t.host) return;
      var host = findById(list, t.host);
      var sub = findById(list, subId);
      if (host && sub) group = { host: host, sub: sub, tab: t.tab };
    });
    return group;
  }

  /** Danh sách lớp để hiển thị: bỏ thẻ lớp phụ, cộng số bài và tên tab vào thẻ lớp chính. */
  function mergedCourses(list) {
    return list.filter(function (c) {
      var g = courseGroup(list, c.id);
      return !g || g.host.id === c.id;
    }).map(function (c) {
      var g = courseGroup(list, c.id);
      if (!g) return c;
      var out = Object.assign({}, c);
      ['assignmentCount', 'quizCount', 'docCount'].forEach(function (k) {
        if (c[k] != null) out[k] = c[k] + (g.sub[k] || 0);
      });
      out.branches = (c.branches && c.branches.length ? c.branches : [c.name]).concat([g.tab]);
      out.canEdit = c.canEdit || g.sub.canEdit;
      return out;
    });
  }

  /* —— Lớp học (#/lop) —— */
  function renderClasses() {
    var grid = h('div', { class: 'class-grid' }, loading());
    fill(app, pageHead('Lớp học', me.role === 'student' ? 'Các lớp em đang học.' : 'Các lớp của bạn.'), grid);
    getCourses().then(function (list) {
      if (!list.length) {
        fill(grid, h('div', { class: 'panel empty' }, h('p', null, 'Chưa được ghi danh vào lớp nào.'), h('p', { class: 'muted' }, 'Liên hệ ' + CONTACT + '.')));
        return;
      }
      fill(grid, mergedCourses(list).map(classCard));
    }, function (e) { fill(grid, errorBox(e.message, renderClasses)); });
  }

  function classCard(c) {
    var bits = [];
    if (c.assignmentCount != null) bits.push(c.assignmentCount + ' bài tập');
    if (c.quizCount != null) bits.push(c.quizCount + ' bài luyện');
    if (c.docCount != null) bits.push(c.docCount + ' tài liệu');
    return h('a', { class: 'class-card', href: '#/khoa/' + encodeURIComponent(c.id), style: '--c:' + courseColor(c.id) },
      h('span', { class: 'class-dot' }, classBadge(c)),
      h('span', { class: 'class-text' },
        h('b', null, c.name + ' · ' + c.grade),
        h('span', null, c.branches && c.branches.length > 1 ? c.branches.join(' · ') : (c.teachers && c.teachers.length ? c.teachers.join(', ') : '')),
        bits.length ? h('span', { class: 'class-bits' }, bits.join(' · ')) : null),
      icon('right', 'chev'));
  }

  function classBadge(c) {
    var n = String(c.grade || '').replace(/\D/g, '');
    var w = String(c.name || '').replace(/[^A-Za-zÀ-ỹ ]/g, ' ').split(/\s+/).filter(Boolean);
    return (w[0] ? w[0].charAt(0).toUpperCase() : '') + (n || (w[1] ? w[1].charAt(0).toUpperCase() : ''));
  }

  /* —— Bảng sao: chọn lớp (#/sao) —— */
  function renderStarPicker() {
    var box = h('div', { class: 'class-grid' }, loading());
    fill(app, pageHead(me.role === 'student' ? 'Sao của em' : 'Bảng sao', 'Chọn lớp để xem bảng sao.'), box);
    getCourses().then(function (list) {
      var cs = mergedCourses(list).filter(function (c) { return me.role === 'student' || c.canEdit; });
      if (cs.length === 1) { location.replace('#/sao/' + encodeURIComponent(cs[0].id)); return; }
      if (!cs.length) { fill(box, h('div', { class: 'panel empty' }, h('p', null, 'Chưa có lớp nào.'))); return; }
      fill(box, cs.map(function (c) {
        return h('a', { class: 'class-card', href: '#/sao/' + encodeURIComponent(c.id), style: '--c:' + courseColor(c.id) },
          h('span', { class: 'class-dot' }, classBadge(c)),
          h('span', { class: 'class-text' }, h('b', null, c.name + ' · ' + c.grade), h('span', null, 'Bảng sao lớp')),
          icon('right', 'chev'));
      }));
    }, function (e) { fill(box, errorBox(e.message, renderStarPicker)); });
  }

  function greetWord() {
    var hr = new Date().getHours();
    return hr < 11 ? 'Chào buổi sáng' : hr < 14 ? 'Chào buổi trưa' : hr < 18 ? 'Chào buổi chiều' : 'Chào buổi tối';
  }
  function todayLabel() {
    var d = new Date();
    var days = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
    return days[d.getDay()] + ', ' + d.getDate() + '/' + (d.getMonth() + 1);
  }

  function statCard(ic, tone, label, value, sub, href) {
    return h(href ? 'a' : 'div', { class: 'card stat', href: href || null },
      h('div', { class: 'stat-k' }, icon(ic, 'tile sm t-' + tone), label),
      h('div', { class: 'stat-v' }, String(value)),
      sub ? h('div', { class: 'stat-s' }, sub) : null);
  }

  function rowLink(ic, tone, title, sub, right, href) {
    return h('a', { class: 'row-link', href: href },
      icon(ic, 'tile t-' + tone),
      h('span', { class: 'row-text' }, h('b', null, title), sub ? h('span', null, sub) : null),
      right || icon('right', 'chev'));
  }

  function renderHome() {
    var head = h('div', { class: 'page-head home-head' },
      h('p', { class: 'muted home-date' }, todayLabel()),
      h('h1', null, greetWord() + ', ' + me.fullName));
    var feeBox = h('div', { class: 'fee-box' });
    var body = h('div', null, loading());
    fill(app, head, feeBox, body);

    var getHome = function () {
      return loadFresh(fetchHome).then(function (d) {
        setTimeout(function () { nagCheck(d); }, 0); // trang chủ vẽ xong rồi mới nhắc bài
        return d;
      });
    };
    showCached('home', getHome, function (d) {
      if (d.user) updateMe(d.user);
      coursesCache = d.courses;
      fill(feeBox);
      renderFeeBox(feeBox, d);
      if (!d.courses.length) {
        fill(body, h('div', { class: 'panel empty' },
          h('p', null, 'Bạn chưa được ghi danh vào khóa học nào.'),
          h('p', { class: 'muted' }, 'Liên hệ ' + CONTACT + ' để được mở khóa học.')));
        return;
      }
      fill(body, me.role === 'student' ? studentHome(d) : teacherHome(d));
    }, function (e) { fill(body, errorBox(e.message, renderHome)); });
  }

  function itemPlace(i) { return (i.branch ? i.branch + ' · ' : '') + i.courseName + ' ' + String(i.courseGrade || '').replace(/^Lớp\s*/i, ''); }

  var qaListCache = null; // { at, user, threads } – nhớ 60 giây khi mở trang chủ
  var qaListWait = null;  // { user, p } – lần hỏi đang chạy, trang chủ và bong bóng chat dùng chung
  function fetchQaListCached(maxAge) {
    var u = me && me.username;
    if (!u) return Promise.resolve(null);
    if (qaListCache && qaListCache.user === u && Date.now() - qaListCache.at < (maxAge || 60000)) {
      return Promise.resolve(qaListCache.threads);
    }
    if (qaListWait && qaListWait.user === u) return qaListWait.p;
    var w = qaListWait = { user: u };
    w.p = api('qaList').then(function (r) {
      if (qaListWait !== w) return fetchQaListCached(maxAge); // vừa nhắn / đọc tin trong lúc hỏi → hỏi lại
      qaListWait = null;
      qaListCache = { at: Date.now(), user: u, threads: r.threads || [] };
      return qaListCache.threads;
    }, function () { if (qaListWait === w) qaListWait = null; return null; });
    return w.p;
  }

  /* ═════════ Nhắc bài chưa hoàn thành: hộp gần kín màn hình khi học sinh mở web / đăng nhập ═════════ */

  var NAG_AGAIN = 4 * 3600 * 1000; // web để mở lâu (iPad): quay lại sau 4 giờ thì nhắc lại
  var nagAt = fromInnerPage() ? Date.now() : 0; // 0 = chưa nhắc trong lần mở web này
  var nagLoading = false;
  var nagClose = null;

  /** Vừa từ Máy tính, Bảng hình học, Mê cung quay lại (không phải tải lại trang) → không tính là lần mở web mới. */
  function fromInnerPage() {
    var nav = window.performance && performance.navigation;
    if (nav && nav.type === 1) return false;
    return document.referrer.indexOf(location.origin + '/') === 0 && /\/(may-tinh|bang-hinh-hoc|me-cung)\//.test(document.referrer);
  }

  /** Bài em còn phải nộp: làm lại → quá hạn (cũ nhất trước) → chưa tới hạn (gần nhất trước). */
  function unfinished(d) {
    var now = Date.now();
    var at = function (i) { return i.dueAt ? new Date(i.dueAt).getTime() : Infinity; };
    var rank = function (i) { return i.my.status === 'reopened' ? 0 : at(i) < now ? 1 : 2; };
    return (d.items || []).filter(function (i) {
      if (!i.my) return false;
      if (i.my.status === 'reopened') return true;
      if (i.my.status !== 'todo') return false;
      // Bài kiểm tra có giờ chưa mở đề hoặc đã đóng đề thì em không làm được → không nhắc.
      return !(i.exam && ((i.exam.openAt && new Date(i.exam.openAt).getTime() > now) || at(i) < now));
    }).sort(function (a, b) {
      var k = rank(a) - rank(b);
      if (k) return k;
      var x = at(a), y = at(b);
      return x === y ? 0 : x < y ? -1 : 1;
    });
  }

  function nagDue() {
    if (nagAt || !token || !me || me.role !== 'student') return false;
    // Đang mở thẳng vào bài làm, phòng đấu, lớp trực tiếp thì để em làm; sang trang khác mới nhắc.
    if (/^(bai|luyen|dau|dau-host|dau-demo|lop-truc-tiep)$/.test(location.hash.replace(/^#\/?/, '').split('/')[0])) return false;
    return !document.querySelector('.overlay, .viewer') && !(leaveGuard && leaveGuard.isDirty && leaveGuard.isDirty());
  }

  /** Có dữ liệu trang chủ MỚI từ máy chủ (không dùng bản lưu trên máy, tránh nhắc bài đã nộp). */
  function nagCheck(d) {
    if (!nagDue()) return;
    nagAt = Date.now();
    var list = unfinished(d);
    if (list.length) showNag(list);
  }

  /** Trang khác trang chủ: tự hỏi máy chủ một lần để biết còn bài nào. */
  function nagFetch() {
    if (nagLoading || !nagDue()) return;
    nagLoading = true;
    var t = token;
    loadFresh(fetchHome).then(function (d) { nagLoading = false; if (t === token) nagCheck(d); }, function () { nagLoading = false; });
  }

  document.addEventListener('visibilitychange', function () {
    if (document.hidden || !nagAt || Date.now() - nagAt < NAG_AGAIN) return;
    nagAt = 0;
    nagFetch();
  });

  function showNag(list) {
    var now = Date.now();
    var groups = [['Thầy cô cho làm lại', 'amber', []], ['Quá hạn, chưa nộp', 'rose', []], ['Chưa tới hạn', 'blue', []]];
    list.forEach(function (i) {
      groups[i.my.status === 'reopened' ? 0 : i.dueAt && new Date(i.dueAt).getTime() < now ? 1 : 2][2].push(i);
    });
    groups = groups.filter(function (g) { return g[2].length; });
    var name = String(me.fullName || '').trim().split(/\s+/).pop();
    var overlay = h('div', { class: 'overlay nag-overlay' });
    var close = function () {
      if (!nagClose) return;
      nagClose = null;
      overlay.remove();
      document.removeEventListener('keydown', onKey);
    };
    var onKey = function (e) { if (e.key === 'Escape') close(); };
    var openItem = function (i) { close(); go('#/bai/' + i.id); };
    var start = h('button', { type: 'button', class: 'btn nag-start', onclick: function () { openItem(list[0]); } }, 'Làm bài ngay');
    overlay.appendChild(h('div', { class: 'nag', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'nag-title' },
      h('div', { class: 'nag-head' },
        h('div', { class: 'nag-count', 'aria-hidden': 'true' }, String(list.length)),
        h('div', null,
          h('h2', { id: 'nag-title' }, name + ' ơi, em còn ' + list.length + ' bài tập chưa hoàn thành'),
          h('p', null, 'Em làm và nộp cho thầy cô nhé. Bài cũ quá hạn vẫn nộp được.'))),
      h('div', { class: 'nag-body' }, groups.map(function (g) {
        return h('section', null,
          h('h3', { class: 'nag-group g-' + g[1] }, g[0] + ' (' + g[2].length + ')'),
          g[2].map(function (i) {
            return h('button', { type: 'button', class: 'nag-item', onclick: function () { openItem(i); } },
              icon('file', 'tile t-' + g[1]),
              h('span', { class: 'row-text' }, h('b', null, i.title), h('span', null, itemPlace(i))),
              dueBadge(i.dueAt, false),
              icon('right', 'chev'));
          }));
      })),
      h('div', { class: 'nag-foot' },
        h('button', { type: 'button', class: 'btn btn-ghost', onclick: close }, 'Để sau'),
        start)));
    nagClose = close;
    document.addEventListener('keydown', onKey);
    document.body.appendChild(overlay);
    start.focus();
  }

  function studentHome(d) {
    var seq = routeSeq;
    var items = d.items || [];
    var todo = items.filter(function (i) { return i.my && (i.my.status === 'todo' || i.my.status === 'reopened'); })
      .sort(function (a, b) { return (a.dueAt || '9') < (b.dueAt || '9') ? -1 : 1; });
    var graded = items.filter(function (i) { return i.my && i.my.status === 'returned'; }).slice(0, 3);
    var next = todo[0];
    var hero = next
      ? h('a', { class: 'hero', href: '#/bai/' + next.id },
          h('small', null, (next.my.status === 'reopened' ? 'CẦN NỘP LẠI' : 'BÀI CẦN LÀM') + (next.dueAt ? (new Date(next.dueAt).getTime() < Date.now() ? ' · QUÁ HẠN ' : ' · HẠN ') + fmtDateTime(next.dueAt) : '')),
          h('h2', null, next.title),
          h('p', null, itemPlace(next) + (todo.length > 1 ? ' · còn ' + (todo.length - 1) + ' bài khác' : '')),
          h('span', { class: 'hero-btn' }, 'Làm bài ngay'))
      : h('div', { class: 'hero hero-done' },
          h('small', null, 'BÀI TẬP'),
          h('h2', null, 'Em đã nộp hết bài tập 🎉'),
          h('p', null, 'Giỏi lắm! Vào Ứng dụng để luyện thêm hoặc thách đấu bạn bè.'),
          h('a', { class: 'hero-btn', href: '#/ung-dung' }, 'Mở Ứng dụng'));

    var st = d.stars || [];
    var stars = 0, week = 0, streak = 0, duels = [];
    // Tổng sao và sao tuần này cộng tất cả các lớp em học.
    st.forEach(function (x) { stars += x.stars || 0; week += x.week || 0; if ((x.streak || 0) > streak) streak = x.streak; if (x.duels) duels.push(x); });
    var stats = st.length ? h('div', { class: 'mini-stats' },
      statCard('star', 'amber', 'Sao', stars, week ? 'tuần này +' + week : null, '#/sao'),
      statCard('flame', 'rose', 'Tuần liền', streak, 'nộp đủ, đúng hạn', null),
      statCard('trophy', 'blue', 'Hạng lớp', '#' + st[0].rank, 'trên ' + st[0].n + ' bạn', '#/sao/' + encodeURIComponent(st[0].courseId))) : null;

    var qaSub = h('span', null, 'Nhắn riêng với thầy cô của lớp');
    var qaRight = h('span', { class: 'qa-home-right' }, icon('right', 'chev'));
    var qaRow = h('a', { class: 'row-link', href: '#/hoi-thay' },
      icon('chat', 'tile t-blue'),
      h('span', { class: 'row-text' }, h('b', null, 'Hỏi thầy'), qaSub),
      qaRight);
    fetchQaListCached().then(function (list) {
      if (!list || seq !== routeSeq) return;
      var unread = list.filter(function (t) { return t.unread; }).length;
      if (unread) {
        qaSub.textContent = 'Thầy cô đã trả lời em';
        fill(qaRight, h('span', { class: 'chip qa-chip-new' }, 'Mới'), icon('right', 'chev'));
      }
    });

    var rows = [];
    duels.forEach(function (x) { rows.push(rowLink('sword', 'amber', x.duels + ' lời thách đấu đang chờ em', x.courseName + ' · vào để nhận đấu', null, '#/thach-dau/' + encodeURIComponent(x.courseId))); });
    todo.slice(1, 5).forEach(function (i) { rows.push(rowLink('file', 'blue', i.title, itemPlace(i), dueBadge(i.dueAt, false), '#/bai/' + i.id)); });
    graded.forEach(function (i) { rows.push(rowLink('check', 'green', i.title, 'Thầy đã chấm · ' + itemPlace(i), statusPill(i.my, i.maxScore), '#/bai/' + i.id)); });

    return [
      h('div', { class: 'home-grid' },
        h('div', { class: 'home-main' },
          hero,
          stats,
          h('div', { class: 'card list-card qa-home-card' }, qaRow),
          rows.length ? h('div', { class: 'card list-card' }, h('h3', null, 'Sắp tới'), rows) : null),
        h('div', { class: 'home-side' },
          h('div', { class: 'card list-card' },
            h('h3', null, 'Lớp của em', h('a', { href: '#/lop' }, 'Tất cả')),
            mergedCourses(d.courses).slice(0, 6).map(classCard))))
    ];
  }

  function teacherHome(d) {
    var seq = routeSeq;
    var items = d.items || [];
    var ungraded = 0;
    items.forEach(function (i) { ungraded += (i.stats && i.stats.ungraded) || 0; });
    var all = mergedCourses(d.courses);
    var mine = all.filter(function (c) { return c.canEdit; });
    var classes = mine.length ? mine : all;
    var stats = h('div', { class: 'stat-grid' },
      statCard('check', 'rose', 'Bài chờ chấm', ungraded, items.length ? 'ở ' + items.length + ' bài tập' : 'Đã chấm hết', null),
      statCard('book', 'green', 'Lớp đang dạy', classes.length, classes.slice(0, 3).map(courseLabel2).join(', ') + (classes.length > 3 ? '…' : ''), '#/lop'),
      d.feeSummary ? statCard('money', 'amber', 'Học phí ' + monthLabel(d.feeSummary.month).toLowerCase(), d.feeSummary.paid + '/' + d.feeSummary.total, (d.feeSummary.total - d.feeSummary.paid) ? (d.feeSummary.total - d.feeSummary.paid) + ' lượt chưa đóng' : 'Đã đủ', '#/hoc-phi')
        : statCard('star', 'amber', 'Bảng sao', '⭐', 'Thưởng sao cho học sinh', '#/sao'));
    var todoRows = items.map(function (i) {
      return rowLink('check', 'rose', 'Chấm: ' + i.title, itemPlace(i) + (i.stats ? ' · ' + i.stats.submitted + '/' + i.stats.students + ' đã nộp' : ''),
        h('span', { class: 'chip c-rose' }, i.stats.ungraded + ' bài'), '#/bai/' + i.id);
    });
    var qaTodoSlot = h('div', { class: 'qa-todo-slot' });
    var emptyLine = todoRows.length ? null : h('p', { class: 'muted empty-line' }, '🎉 Không có bài nào chờ chấm.');
    fetchQaListCached().then(function (list) {
      if (!list || seq !== routeSeq) return;
      var waiting = list.filter(function (t) { return t.waiting; }).length;
      if (waiting > 0) {
        var unread = list.filter(function (t) { return t.unread; }).length;
        fill(qaTodoSlot, rowLink('chat', 'blue', waiting + ' học sinh đang chờ trả lời', unread ? unread + ' tin mới chưa đọc' : 'Hộp thư Tin nhắn học sinh',
          h('span', { class: 'chip qa-chip-wait' }, waiting + ' em'), '#/hoi-thay'));
        if (emptyLine) emptyLine.hidden = true;
      }
    });
    var quick = h('div', { class: 'quick' },
      h('a', { href: '#/hoi-thay' }, icon('chat', 'tile sm t-blue'), 'Tin nhắn học sinh'),
      h('a', { href: '#/dau' }, icon('game', 'tile sm t-green'), 'Mở phòng đấu'),
      h('a', { href: '#/sao' }, icon('star', 'tile sm t-amber'), 'Thưởng sao'),
      h('a', { href: '../bang-hinh-hoc/' }, icon('board', 'tile sm t-violet'), 'Bảng hình học'),
      h('a', { href: '../may-tinh/' }, icon('calc', 'tile sm t-rose'), 'Máy tính'));
    return [
      stats,
      h('div', { class: 'home-grid' },
        h('div', { class: 'home-main' },
          h('div', { class: 'card list-card' },
            h('h3', null, 'Việc cần làm'),
            qaTodoSlot,
            todoRows.length ? todoRows : emptyLine),
          h('div', { class: 'card list-card' }, h('h3', null, 'Làm nhanh'), quick)),
        h('div', { class: 'home-side' },
          h('div', { class: 'card list-card' },
            h('h3', null, 'Lớp của bạn', h('a', { href: '#/lop' }, 'Tất cả')),
            classes.slice(0, 8).map(classCard))))
    ];
  }

  /** Trang chủ: một lần gọi 'home'. Máy chủ chưa cập nhật → gọi 'courses' và 'todo' song song. */
  var homeAction = true;
  function fetchHome() {
    var fallback = function () {
      return Promise.all([api('courses'), api('todo').catch(function () { return { items: [] }; })]).then(function (r) {
        return Object.assign({}, r[1], { courses: r[0].courses });
      });
    };
    if (!homeAction) return fallback();
    return api('home').then(function (d) {
      delete d.ok;
      // Nhờ máy chủ sao lưu mỗi ngày một bản (chạy ngầm; máy chủ tự bỏ qua nếu hôm nay đã có, máy chủ cũ thì báo lỗi và bỏ qua).
      var day = new Date().toISOString().slice(0, 10);
      if (store.get('ttm_backup_day') !== day) {
        store.set('ttm_backup_day', day);
        setTimeout(function () { if (token) api('dailyBackup').catch(function () { store.set('ttm_backup_day', null); }); }, 4000);
      }
      return d;
    }, function (e) {
      if (!e.oldServer) throw e;
      homeAction = false;
      return fallback();
    });
  }

  function renderTodo(box, items) {
    var courseLabel = function (i) { return (i.branch ? i.branch + ' · ' : '') + i.courseName + ' · ' + i.courseGrade; };
    if (me.role === 'student') {
      var todo = items.filter(function (i) { return i.my.status === 'todo' || i.my.status === 'reopened'; })
        .sort(function (a, b) { return (a.dueAt || '9') < (b.dueAt || '9') ? -1 : 1; });
      var graded = items.filter(function (i) { return i.my.status === 'returned'; }).slice(0, 3);
      if (!todo.length && !graded.length) return;
      fill(box,
        h('h2', { class: 'section-title' }, todo.length ? 'Bài tập cần làm (' + todo.length + ')' : 'Bài tập'),
        todo.length ? h('div', { class: 'task-list' }, todo.map(function (i) {
          return h('a', { class: 'task', href: '#/bai/' + i.id },
            h('span', { class: 'kind k-hw' }, 'BÀI TẬP'),
            h('div', { class: 'task-main' }, h('strong', null, i.title), h('span', { class: 'muted small' }, courseLabel(i))),
            dueBadge(i.dueAt, false));
        })) : h('p', { class: 'panel ok-panel' }, '🎉 Em đã nộp hết bài tập. Giỏi lắm!'),
        graded.length ? h('div', { class: 'task-list compact' }, graded.map(function (i) {
          return h('a', { class: 'task', href: '#/bai/' + i.id },
            h('span', { class: 'kind k-done' }, 'ĐÃ CHẤM'),
            h('div', { class: 'task-main' }, h('strong', null, i.title), h('span', { class: 'muted small' }, (i.branch ? i.branch + ' · ' : '') + i.courseName)),
            statusPill(i.my, i.maxScore));
        })) : null);
    } else if (items.length) {
      fill(box,
        h('h2', { class: 'section-title' }, 'Bài cần chấm'),
        h('div', { class: 'task-list' }, items.map(function (i) {
          return h('a', { class: 'task', href: '#/bai/' + i.id },
            h('span', { class: 'kind k-hw' }, 'CHẤM'),
            h('div', { class: 'task-main' }, h('strong', null, i.title), h('span', { class: 'muted small' }, courseLabel(i))),
            h('span', { class: 'pill p-wait' }, i.stats.ungraded + ' bài chưa chấm'));
        })));
    }
  }

  function courseCard(c, i) {
    var bits = [c.docCount + ' tài liệu', c.quizCount + ' bài luyện', c.assignmentCount + ' bài tập'];
    return h('a', { class: 'card course', href: '#/khoa/' + encodeURIComponent(c.id), style: '--c:' + COURSE_COLORS[i % COURSE_COLORS.length] },
      h('span', { class: 'tag' }, c.grade),
      h('h3', null, c.name),
      c.branches && c.branches.length ? h('p', { class: 'course-branches' }, c.branches.join(' · ')) : null,
      h('p', null, c.teachers.length ? c.teachers.join(', ') : 'Chưa phân giáo viên'),
      h('p', { class: 'course-meta' }, bits.join(' · '),
        c.canEdit && me.role !== 'student' ? h('span', { class: 'pill p-blue' }, 'Bạn quản lý') : null));
  }

  var catalogOrder = []; // thứ tự các lớp trong mục lục công khai: tô màu lớp khi chưa đăng nhập
  function courseColor(id) {
    var idx = (coursesCache || []).findIndex(function (c) { return c.id === id; });
    if (idx < 0) idx = catalogOrder.indexOf(id);
    return COURSE_COLORS[(idx < 0 ? 0 : idx) % COURSE_COLORS.length];
  }

  /* ═════════ Trang khóa học: chủ đề → tài liệu, luyện tập, bài tập ═════════ */

  var courseFilter = 'all';
  var courseTopicOpen = {}; // mã lớp → chủ đề đang mở ở thẻ Chủ đề (không có = hiện danh sách chủ đề)
  var courseBranch = {};

  /** Nhánh đang chọn của khóa c (nhớ trong bộ nhớ và localStorage, mặc định nhánh đầu). */
  function activeBranch(c) {
    var list = (c && c.branches) || [];
    if (!list.length) return '';
    var b = courseBranch[c.id] || store.get('ttm_branch:' + c.id) || '';
    if (list.indexOf(b) < 0) b = list[0];
    courseBranch[c.id] = b;
    return b;
  }

  function setActiveBranch(courseId, b) {
    courseBranch[courseId] = b;
    store.set('ttm_branch:' + courseId, b);
  }

  /** Ô chọn nhánh cho khóa có chia nhánh (trả null nếu khóa không chia nhánh). */
  function branchSelect(c, val) {
    var list = (c && c.branches) || [];
    if (!list.length) return null;
    var cur = val && list.indexOf(val) >= 0 ? val : activeBranch(c);
    return h('select', null, list.map(function (b) {
      return h('option', { value: b, selected: b === cur }, b);
    }));
  }

  /** Khóa so khớp chủ đề: bỏ hoa/thường, dấu cách, gạch nối, chấm phẩy → "Topic 5 - Logic" = "Topic 5 Logic". */
  function topicKey(t) {
    return String(t || '').normalize('NFC').toLowerCase().replace(/[\s\-–—_.,:;()\/|]+/g, '');
  }

  /** Số đầu tiên trong tên chủ đề (Topic 4 → 4, Chủ đề 8-9 → 8). */
  function topicNum(t) {
    var m = /\d+/.exec(t);
    return m ? Number(m[0]) : Infinity;
  }

  function topicSort(a, b) {
    if (a === NO_TOPIC) return 1;
    if (b === NO_TOPIC) return -1;
    // Chủ đề mới nhất (số lớn nhất) lên đầu: 10, 9, 8…; chủ đề không có số xếp sau cùng.
    var na = topicNum(a), nb = topicNum(b);
    if (na !== nb) {
      if (na === Infinity) return 1;
      if (nb === Infinity) return -1;
      return nb - na;
    }
    return a.localeCompare(b, 'vi', { numeric: true, sensitivity: 'base' });
  }

  /**
   * Gom các tên chủ đề viết hơi khác nhau về một tên hiển thị: tên được dùng nhiều nhất,
   * hòa thì lấy tên dài hơn. Trả về { key: tên hiển thị }.
   */
  function topicLabels(names) {
    var count = {};
    names.forEach(function (t) { if (t) count[t] = (count[t] || 0) + 1; });
    var best = {};
    Object.keys(count).forEach(function (t) {
      var k = topicKey(t);
      var cur = best[k];
      if (!cur || count[t] > count[cur] || (count[t] === count[cur] && t.length > cur.length)) best[k] = t;
    });
    return best;
  }

  /** Mã video YouTube trong đường link ('' nếu không phải link một video). */
  function ytId(url) {
    var m = /(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|live\/|v\/))([\w-]{6,})/i.exec(String(url || ''));
    return m ? m[1] : '';
  }

  /**
   * Tên video trong kho riêng của lớp (Cloudflare R2, dịch vụ video-bai-giang) có trong đường link, vd 'toan5/cd01-d1-…'
   * ('' nếu không phải). Chỉ giữ tên, còn địa chỉ lấy ở VIDEO_GOC (config.js): đổi địa chỉ thì không phải sửa từng video.
   */
  function khoVideo(url) {
    var m = /^https:\/\/video-bai-giang\.[\w.-]+\/([\w\/-]+)\.mp4(?:[?#]|$)/i.exec(String(url || ''));
    return m && window.VIDEO_GOC ? m[1] : '';
  }

  /** Video xem được ngay trên web: YouTube hoặc kho riêng. */
  function xemTrenWeb(url) { return !!(ytId(url) || khoVideo(url)); }

  /** Tài liệu là video: link YouTube, video trong kho riêng hoặc file video tải lên. */
  function isVideoDoc(doc) {
    return doc.type === 'link' ? /youtu\.?be/i.test(doc.url || '') || !!khoVideo(doc.url) : /^video\//.test(doc.mimeType || '');
  }

  /**
   * Thứ tự trong một chủ đề là thứ tự học: mọi tên đều có số thì theo số (Đề 1, Đề 2… Đề 10),
   * không thì theo ngày đăng, cũ trước.
   */
  function lessonOrder(list, dateKey) {
    var numbered = list.every(function (x) { return /\d/.test(x.title); });
    return list.slice().sort(function (a, b) {
      var byDate = String(a[dateKey] || '').localeCompare(String(b[dateKey] || ''));
      return (numbered ? a.title.localeCompare(b.title, 'vi', { numeric: true, sensitivity: 'base' }) : 0) || byDate;
    });
  }

  /** Chia các mục của một chủ đề thành 3 phần: video bài giảng, tài liệu, luyện tập (đề trước, flashcard sau). */
  function topicParts(list) {
    var docs = [], videos = [], tests = [], cards = [];
    list.forEach(function (it) {
      if (it.kind === 'doc') (isVideoDoc(it.x) ? videos : docs).push(it.x);
      else (it.x.mode === 'flash' ? cards : tests).push(it.x);
    });
    return {
      videos: lessonOrder(videos, 'uploadedAt'),
      docs: lessonOrder(docs, 'uploadedAt'),
      quizzes: lessonOrder(tests, 'createdAt').concat(lessonOrder(cards, 'createdAt'))
    };
  }

  function quizDone(q) {
    return !!(q.my || (q.myFlash && (q.myFlash.flips || q.myFlash.bestMatchMs)));
  }

  /** Chủ đề đang mở của lớp: điền sẵn khi thầy cô thêm video, tài liệu, đề mới. */
  function openTopicOf(courseId) {
    var t = courseTopicOpen[courseId];
    return t && t !== NO_TOPIC ? t : '';
  }

  /**
   * Trình phát video trong kho riêng. Link phát do kho ký, tự hết hạn sau vài giờ nên xin lúc mở;
   * đang xem mà link hết hạn (để máy lâu) thì xin link mới rồi xem tiếp từ chỗ cũ.
   */
  function khoPlayer(ten) {
    var box = h('div', { class: 'video-frame' });
    var lanLoi = 0;
    function baoLoi(msg) {
      fill(box, h('div', { class: 'video-loi' }, h('p', null, msg),
        h('button', { type: 'button', class: 'btn btn-light', onclick: function () { lanLoi = 0; mo(0); } }, 'Thử lại')));
    }
    function mo(tu) {
      fill(box, loading());
      fetch(window.VIDEO_GOC + '/' + ten + '.mp4?ky=1').then(function (r) {
        if (!r.ok) throw new Error(r.status === 404 ? 'Không tìm thấy video này. Em báo thầy cô nhé.' : 'Chưa mở được video.');
        return r.json();
      }).then(function (d) {
        if (!box.parentNode) return; // đã đóng hoặc chuyển video khác
        var v = h('video', { src: d.url, controls: true, autoplay: true, playsinline: '', preload: 'auto', controlslist: 'nodownload' });
        v.addEventListener('contextmenu', function (e) { e.preventDefault(); });
        if (tu) v.addEventListener('loadedmetadata', function () { v.currentTime = tu; });
        v.addEventListener('playing', function () { lanLoi = 0; });
        v.addEventListener('timeupdate', function () { if (v.currentTime) tu = v.currentTime; });
        v.addEventListener('error', function () {
          if (!box.parentNode) return;
          if (++lanLoi > 2) return baoLoi('Video bị ngắt. Em kiểm tra mạng rồi thử lại nhé.');
          mo(tu);
        });
        fill(box, v);
        var p = v.play && v.play();
        if (p && p.catch) p.catch(function () {}); // trình duyệt chặn tự phát: học sinh bấm nút phát
      }).catch(function (e) { baoLoi(e instanceof TypeError ? 'Chưa kết nối được. Em kiểm tra mạng rồi thử lại nhé.' : e.message); });
    }
    mo(0);
    return box;
  }

  /** Xem video bài giảng ngay trên web; list = các video xem được (YouTube, kho riêng) của chủ đề để chuyển trước / sau; edit: thầy cô, có nút Mở YouTube. */
  function openVideo(list, i, edit) {
    var body = h('div', { class: 'viewer-body video-body' });
    var title = h('strong', { class: 'viewer-title' });
    var info = h('span', { class: 'viewer-info' });
    var prev = h('button', { class: 'icon-btn', 'aria-label': 'Video trước', title: 'Video trước', onclick: function () { show(i - 1); } }, '‹');
    var next = h('button', { class: 'icon-btn', 'aria-label': 'Video sau', title: 'Video sau', onclick: function () { show(i + 1); } }, '›');
    var out = h('a', { class: 'btn btn-sm btn-light', target: '_blank', rel: 'noopener' }, 'Mở YouTube');
    var overlay = h('div', { class: 'viewer', role: 'dialog', 'aria-label': 'Video bài giảng' },
      h('div', { class: 'viewer-bar' },
        h('button', { class: 'icon-btn', 'aria-label': 'Đóng', onclick: close }, '←'),
        title, info, list.length > 1 ? [prev, next] : null, edit ? out : null),
      body);
    function dung() { var v = body.querySelector('video'); if (v) v.pause(); }
    function show(n) {
      dung();
      i = n;
      var v = list[i];
      var at = /[?&#](?:t|start)=(\d+)s?(?:[&#]|$)/.exec(v.url);
      fill(title, v.title);
      fill(info, list.length > 1 ? (i + 1) + '/' + list.length : '');
      prev.disabled = i === 0;
      next.disabled = i === list.length - 1;
      out.href = v.url;
      out.hidden = !ytId(v.url);
      fill(body, khoVideo(v.url) ? khoPlayer(khoVideo(v.url)) : h('div', { class: 'video-frame' }, h('iframe', {
        src: 'https://www.youtube-nocookie.com/embed/' + ytId(v.url) + '?autoplay=1&playsinline=1&rel=0' + (at ? '&start=' + at[1] : ''),
        title: v.title, allow: 'autoplay; encrypted-media; fullscreen; picture-in-picture', allowfullscreen: true,
        referrerpolicy: 'strict-origin-when-cross-origin'
      })));
    }
    function close() {
      dung();
      fill(body);
      overlay.remove();
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('hashchange', close);
      document.body.classList.remove('no-scroll');
    }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    window.addEventListener('hashchange', close);
    document.body.classList.add('no-scroll');
    document.body.appendChild(overlay);
    show(i);
  }

  /** Thẻ một video bài giảng: ảnh bìa, số thứ tự, tên. */
  function videoCard(doc, i, list, c, topics, reload) {
    var img = h('img', { src: khoVideo(doc.url) ? window.VIDEO_GOC + '/' + khoVideo(doc.url) + '.jpg' : 'https://i.ytimg.com/vi/' + ytId(doc.url) + '/mqdefault.jpg', alt: '', loading: 'lazy' });
    img.addEventListener('error', function () { img.remove(); });
    return h('article', { class: 'video-card' + (c.canEdit ? ' can-edit' : '') },
      h('button', { type: 'button', class: 'video-open', onclick: function () { openVideo(list, i, c.canEdit); } },
        h('span', { class: 'video-thumb' }, img, h('span', { class: 'video-play', 'aria-hidden': 'true' })),
        h('span', { class: 'video-text' },
          h('span', { class: 'video-no' }, 'Video ' + (i + 1)),
          h('span', { class: 'video-name' }, doc.title),
          doc.description ? h('span', { class: 'video-desc' }, doc.description) : null)),
      c.canEdit ? docMenu(doc, c, topics, reload) : null);
  }

  function renderCourse(id) {
    if (!viewCache['course:' + id]) fill(app, loading());
    showCached('course:' + id, function () { return loadItem('khoa', id); }, drawCourse, function (e) {
      fill(app, h('a', { href: '#/', class: 'back' }, '← Tất cả khóa học'), errorBox(e.message, function () { renderCourse(id); }));
    });
  }

  function drawCourse(d) {
    var c = d.course;
    var edit = c.canEdit;
    var branches = c.branches || [];
    var curBranch = activeBranch(c);
    // Lớp gộp thẻ (COURSE_TABS): thanh tab gồm các nhánh của lớp chính + tab của lớp phụ.
    var group = d.group || null;
    var onSub = !!group && c.id === group.sub.id;
    var shown = group ? group.host : c; // tên, màu, khối của đầu trang
    var tabs = branches;
    if (group) tabs = (group.host.branches && group.host.branches.length ? group.host.branches : [group.host.name]).concat([group.tab]);
    function curTab() {
      if (onSub) return group.tab;
      return curBranch || tabs[0];
    }
    function pickTab(b) {
      if (group && (b === group.tab) !== onSub) {
        // Đổi sang lớp kia: giữ nguyên thẻ đang xem (Chủ đề / Bài tập về nhà).
        var to = b === group.tab ? group.sub.id : group.host.id;
        if (to === group.host.id) setActiveBranch(to, b);
        location.replace('#/khoa/' + encodeURIComponent(to));
        return;
      }
      if (onSub) return;
      curBranch = b; setActiveBranch(c.id, b); drawBranches(); drawFilters(); drawContent();
    }
    // Sau khi sửa: vẽ lại ngay (kèm thay đổi đã biết, vd. tài liệu vừa xóa) rồi lấy dữ liệu mới ở phía sau.
    var reload = function (change) {
      if (change) change(d);
      coursesCache = null;
      renderCourse(c.id);
    };

    function inBranch(x) {
      if (!branches.length) return true;
      var b = branches.indexOf(x.branch) >= 0 ? x.branch : branches[0];
      return b === curBranch;
    }

    var branchBar = tabs.length ? h('div', { class: 'branch-tabs', role: 'tablist', style: '--c:' + courseColor(shown.id) }) : null;
    var content = h('div');
    var chipBar = h('div', { class: 'chips filter' });

    function drawBranches() {
      if (!branchBar) return;
      fill(branchBar, tabs.map(function (b) {
        var on = b === curTab();
        return h('button', {
          type: 'button', role: 'tab', 'aria-selected': on ? 'true' : 'false',
          class: 'branch-tab' + (on ? ' active' : ''),
          onclick: function () { pickTab(b); }
        }, b);
      }));
    }

    // Các thẻ: Chủ đề (tài liệu + luyện tập gom theo chủ đề) · Bài tập về nhà · Bảng sao · Học sinh
    function topicGroups() {
      var items = [];
      d.docs.filter(inBranch).forEach(function (x) { items.push({ kind: 'doc', x: x }); });
      d.quizzes.filter(inBranch).forEach(function (x) { items.push({ kind: 'quiz', x: x }); });
      var labels = topicLabels(items.map(function (it) { return it.x.topic; }));
      var groups = {};
      items.forEach(function (it) {
        var t = it.x.topic ? labels[topicKey(it.x.topic)] : NO_TOPIC;
        (groups[t] = groups[t] || []).push(it);
      });
      return groups;
    }

    function drawFilters() {
      var nTopic = Object.keys(topicGroups()).length;
      var nHw = d.assignments.filter(inBranch).length;
      if (courseFilter !== 'hw' && courseFilter !== 'topic') courseFilter = nTopic || !nHw ? 'topic' : 'hw';
      var filters = [['topic', 'Chủ đề', nTopic], ['hw', 'Bài tập về nhà', nHw]];
      fill(chipBar, filters.map(function (f) {
        return h('button', { type: 'button', role: 'tab', 'aria-selected': courseFilter === f[0] ? 'true' : 'false', class: 'seg-tab' + (courseFilter === f[0] ? ' active' : ''), onclick: function () { courseFilter = f[0]; drawFilters(); drawContent(); } },
          f[1], f[2] ? h('span', { class: 'seg-n' }, String(f[2])) : null);
      }), h('a', { class: 'seg-tab', href: '#/sao/' + encodeURIComponent(c.id) }, icon('star', 'seg-ic'), 'Bảng sao'),
        edit && d.students ? h('button', { type: 'button', class: 'seg-tab', onclick: function () { studentListDialog(c, d.students); } },
          icon('users', 'seg-ic'), 'Học sinh', h('span', { class: 'seg-n' }, String(d.students.length))) : null);
    }

    function drawContent() {
      if (courseFilter === 'hw') {
        var hws = d.assignments.filter(inBranch);
        if (!hws.length) {
          fill(content, h('div', { class: 'panel empty' },
            h('p', null, 'Chưa có bài tập về nhà' + (branches.length ? ' trong nhánh ' + curBranch + '.' : '.')),
            edit ? h('p', { class: 'muted' }, 'Bấm nút "Thêm" ở đầu trang để thêm.') : null));
          return;
        }
        fill(content, weekGroups(hws, edit));
        return;
      }
      var groups = topicGroups();
      var names = Object.keys(groups).sort(topicSort);
      if (!names.length) {
        fill(content, h('div', { class: 'panel empty' },
          h('p', null, 'Chưa có chủ đề nào' + (branches.length ? ' trong nhánh ' + curBranch + '.' : '.')),
          edit ? h('p', { class: 'muted' }, 'Bấm nút "Thêm" ở đầu trang để thêm tài liệu hoặc bài luyện tập.') : null));
        return;
      }
      var open = courseTopicOpen[c.id];
      if (open && !groups[open]) { open = null; delete courseTopicOpen[c.id]; }
      if (!open) {
        // Danh sách chủ đề: mỗi chủ đề là một thẻ, bấm vào để xem tài liệu và luyện tập.
        fill(content, h('div', { class: 'topic-grid' }, names.map(function (t) {
          var g = topicParts(groups[t]);
          var quizzes = g.quizzes;
          var parts = [['video', 't-rose', g.videos.length, 'video'], ['book', 't-amber', g.docs.length, 'tài liệu'], ['check', 't-green', quizzes.length, 'luyện tập']]
            .filter(function (p) { return p[2]; });
          var done = quizzes.filter(quizDone).length;
          return h('button', { type: 'button', class: 'topic-card', onclick: function () { courseTopicOpen[c.id] = t; drawContent(); window.scrollTo(0, 0); } },
            h('span', { class: 'topic-card-name' }, t),
            h('span', { class: 'topic-card-meta' }, parts.map(function (p) {
              return h('span', { class: 'topic-stat' }, icon(p[0], p[1]), p[2] + ' ' + p[3]);
            })),
            !edit && quizzes.length ? h('span', { class: 'pill ' + (done === quizzes.length ? 'p-done' : done ? 'p-wait' : 'p-todo') }, 'Đã làm ' + done + '/' + quizzes.length) : null,
            h('span', { class: 'chev' }, '›'));
        })));
        return;
      }
      // Trang một chủ đề, theo thứ tự học: 1. Video bài giảng → 2. Tài liệu → 3. Luyện tập.
      // Học sinh chỉ thấy phần đã có bài; thầy cô thấy đủ 3 phần, mỗi phần có nút thêm.
      var part = topicParts(groups[open]);
      var played = part.videos.filter(function (x) { return x.type === 'link' && xemTrenWeb(x.url); });
      var otherVideos = part.videos.filter(function (x) { return played.indexOf(x) < 0; });
      var nDone = part.quizzes.filter(quizDone).length;
      var rows = function (els) { return els.length ? h('div', { class: 'topic' }, h('div', { class: 'topic-items topic-flat' }, els)) : null; };
      var toDoc = function (x) { return docRow(x, c, d.topics, reload); };
      var addBtn = function (label, fn) { return h('button', { type: 'button', class: 'btn btn-sm btn-ghost', onclick: fn }, '+ ' + label); };
      var no = 0;
      var section = function (ic, color, name, n, note, btns, els) {
        if (!n && !edit) return null;
        no++;
        return h('section', { class: 'topic-part' },
          h('div', { class: 'topic-part-head' },
            icon(ic, 'tile sm ' + color),
            h('h3', null, no + '. ' + name),
            n ? h('span', { class: 'topic-part-note' }, note) : null,
            edit ? h('div', { class: 'topic-part-add' }, btns) : null),
          n ? els : h('p', { class: 'topic-part-empty' }, 'Chưa có. Học sinh chưa thấy phần này.'));
      };
      fill(content,
        h('button', { type: 'button', class: 'back topic-back', onclick: function () { delete courseTopicOpen[c.id]; drawContent(); } }, '← Tất cả chủ đề'),
        h('h2', { class: 'topic-title' }, open),
        section('video', 't-rose', 'Video bài giảng', part.videos.length, part.videos.length + ' video',
          addBtn('Video', function () { docForm(c, d.topics, null, reload, { video: true }); }),
          [played.length ? h('div', { class: 'video-grid' }, played.map(function (x, i) { return videoCard(x, i, played, c, d.topics, reload); })) : null,
            rows(otherVideos.map(toDoc))]),
        section('book', 't-amber', 'Tài liệu', part.docs.length, part.docs.length + ' tài liệu',
          addBtn('Tài liệu', function () { docForm(c, d.topics, null, reload); }),
          rows(part.docs.map(toDoc))),
        section('check', 't-green', 'Luyện tập', part.quizzes.length,
          edit ? part.quizzes.length + ' bài' : 'Đã làm ' + nDone + '/' + part.quizzes.length,
          [addBtn('Đề', function () { go('#/soan-de/' + encodeURIComponent(c.id)); }), addBtn('Flashcard', function () { go('#/soan-the/' + encodeURIComponent(c.id)); })],
          rows(part.quizzes.map(function (x) { return quizRow(x, edit); }))));
    }

    // Một nút "Thêm" mở danh sách: Bài tập về nhà / Luyện tập / Tài liệu
    var addClose = function (e) { var x = e.target.closest('details'); if (x) x.open = false; };
    var adds = edit ? h('details', { class: 'add-menu' },
      h('summary', { class: 'btn btn-sm add-btn' }, icon('plus'), 'Thêm'),
      h('div', { class: 'add-menu-list' },
        h('button', { type: 'button', onclick: function (e) { addClose(e); go('#/giao-bai/' + encodeURIComponent(c.id)); } }, icon('file', 'tile sm t-blue'), h('span', null, h('b', null, 'Bài tập về nhà'), h('small', null, 'Giao bài có hạn nộp'))),
        // Luyện tập có 2 hình thức: đề tự chấm và flashcard (cùng nằm ở thẻ Luyện tập).
        h('div', { class: 'add-menu-group' },
          h('div', { class: 'add-menu-label' }, icon('check', 'tile sm t-green'), h('span', null, h('b', null, 'Luyện tập'), h('small', null, 'Học sinh làm nhiều lần, không hạn nộp'))),
          h('button', { type: 'button', class: 'add-sub', onclick: function (e) { addClose(e); go('#/soan-de/' + encodeURIComponent(c.id)); } }, h('span', null, h('b', null, '📝 Đề tự chấm'), h('small', null, 'Trắc nghiệm, trả lời ngắn'))),
          h('button', { type: 'button', class: 'add-sub', onclick: function (e) { addClose(e); go('#/soan-the/' + encodeURIComponent(c.id)); } }, h('span', null, h('b', null, '🃏 Flashcard'), h('small', null, 'Lật thẻ, ghép cặp, chọn đáp án')))),
        h('button', { type: 'button', onclick: function (e) { addClose(e); docForm(c, d.topics, null, reload); } }, icon('book', 'tile sm t-amber'), h('span', null, h('b', null, 'Tài liệu'), h('small', null, 'File hoặc link'))),
        h('button', { type: 'button', onclick: function (e) { addClose(e); docForm(c, d.topics, null, reload, { video: true }); } }, icon('video', 'tile sm t-rose'), h('span', null, h('b', null, 'Video bài giảng'), h('small', null, 'Dán link YouTube'))))) : null;

    fill(app,
      h('a', { href: '#/lop', class: 'back' }, '← Lớp học'),
      h('div', { class: 'course-banner', style: '--c:' + courseColor(shown.id) },
        h('div', null,
          h('small', null, [shown.grade].concat(tabs).join(' · ')),
          h('h1', null, shown.name)),
        adds),
      branchBar,
      h('div', { class: 'seg-bar', role: 'tablist' }, chipBar),
      window.TTMLive ? window.TTMLive.courseBanner(c) : null,
      content);
    drawBranches();
    drawFilters();
    drawContent();
  }

  /** Danh sách học sinh của lớp (chỉ giáo viên/admin của lớp – máy chủ chỉ gửi cho người sửa được lớp). */
  function studentListDialog(c, list) {
    var closeList = function () {};
    var text = list.map(function (s, i) { return (i + 1) + '. ' + s.fullName; }).join('\n');
    modal('Học sinh ' + c.name + ' · ' + c.grade + ' (' + list.length + ')',
      list.length ? h('ol', { class: 'student-list' }, list.map(function (s) {
        return h('li', null, h('b', null, s.fullName), ' ', h('span', { class: 'muted small' }, s.username), ' ',
          h('a', { class: 'small', href: '#/tien-do/' + encodeURIComponent(c.id) + '/' + encodeURIComponent(s.username), onclick: function () { closeList(); } }, 'Xem tiến độ'),
          ' ',
          h('a', { class: 'small', href: '#/hoi-thay/' + encodeURIComponent(c.id) + '/' + encodeURIComponent(s.username), onclick: function () { closeList(); } }, 'Nhắn tin'),
          ' ',
          h('button', { type: 'button', class: 'link-btn small', onclick: function () { closeList(); studentPwDialog(c, s); } }, 'Đổi mật khẩu'));
      })) : h('p', { class: 'muted' }, 'Lớp chưa có học sinh nào.'),
      function (close) {
        closeList = close;
        return [
          list.length ? h('button', { class: 'btn btn-ghost', onclick: function () {
            copy(text, 'Đã sao chép danh sách.');
          } }, 'Sao chép') : null,
          h('button', { class: 'btn', onclick: close }, 'Đóng')
        ];
      }, { noFocus: true });
  }

  /** Giáo viên của lớp đổi mật khẩu cho học sinh (học sinh không tự đổi được). Để trống ô = máy tự tạo. */
  function studentPwDialog(c, s) {
    var inp = h('input', { type: 'text', autocomplete: 'off', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false' });
    modal('Đổi mật khẩu cho ' + s.fullName, h('div', { class: 'form' },
      field('Mật khẩu mới (ít nhất 6 ký tự)', inp, 'Để trống thì máy tự tạo mật khẩu.'),
      h('p', { class: 'small muted' }, 'Mật khẩu cũ của ' + s.username + ' hết dùng được, các máy em đang mở phải đăng nhập lại.')), function (close) {
      var ok = h('button', { class: 'btn' }, 'Đổi mật khẩu');
      ok.addEventListener('click', function () {
        var pw = inp.value.trim();
        if (pw && pw.length < 6) return toast('Mật khẩu mới cần ít nhất 6 ký tự.', 'error');
        busy(ok, true);
        api('setStudentPassword', { courseId: c.id, username: s.username, newPassword: pw }).then(function (d) {
          close();
          showPassword(d.username, d.password, 'student');
        }, function (e) { busy(ok, false); toast(e.oldServer ? 'Máy chủ chưa cập nhật bản mới nên chưa đổi được. Cần dán Code.gs mới và triển khai lại.' : e.message, 'error'); });
      });
      return [h('button', { class: 'btn btn-ghost', onclick: close }, 'Hủy'), ok];
    });
  }

  /* ═════════ Tiến độ một học sinh (thầy cô của lớp) ═════════ */

  function renderProgress(courseId, username) {
    var seq = routeSeq;
    fill(app, loading('Đang tổng hợp…'));
    api('studentProgress', { courseId: courseId, username: username }).then(function (d) {
      if (seq === routeSeq) drawProgress(d);
    }, function (e) {
      if (seq === routeSeq) fill(app, errorBox(e.oldServer ? 'Máy chủ chưa cập nhật bản mới nên chưa xem được tiến độ.' : e.message, function () { renderProgress(courseId, username); }));
    });
  }

  function drawProgress(d) {
    var c = d.course, now = Date.now();
    var done = d.assignments.filter(function (a) { return a.my.status === 'returned' && a.my.score != null && a.maxScore; });
    var waiting = d.assignments.filter(function (a) { return a.my.status === 'submitted'; });
    var missing = d.assignments.filter(function (a) { return (a.my.status === 'todo' || a.my.status === 'reopened') && a.dueAt && new Date(a.dueAt).getTime() < now; })
      .sort(function (x, y) { return x.dueAt < y.dueAt ? 1 : -1; });
    var late = d.assignments.filter(function (a) { return a.my.late; }).length;
    var did = d.quizzes.filter(function (q) { return q.my && q.my.total; });
    var handed = d.assignments.filter(function (a) { return a.my.status !== 'todo'; }).length;
    var avg10 = function (list) { return Math.round(list.reduce(function (t, x) { return t + x; }, 0) / list.length * 100) / 10; };
    var hwAvg = done.length ? avg10(done.map(function (a) { return a.my.score / a.maxScore; })) : null;

    // Điểm theo chủ đề (thang 10): BTVN đã chốt điểm + lần luyện tập cao nhất.
    var labels = topicLabels(d.assignments.concat(d.quizzes).map(function (x) { return x.topic; }));
    var many = (c.branches || []).length > 1;
    var topics = {};
    function add(x, part, ratio) {
      var t = x.topic ? labels[topicKey(x.topic)] : NO_TOPIC;
      var k = (many && x.branch ? x.branch + ' · ' : '') + t;
      var g = topics[k] = topics[k] || { name: k, hw: [], quiz: [] };
      g[part].push(ratio);
    }
    done.forEach(function (a) { add(a, 'hw', a.my.score / a.maxScore); });
    did.forEach(function (q) { add(q, 'quiz', q.my.best / q.my.total); });
    var rows = Object.keys(topics).map(function (k) { var g = topics[k]; g.avg = avg10(g.hw.concat(g.quiz)); return g; })
      .sort(function (x, y) { return x.avg - y.avg; });

    function report() {
      var weak = rows.filter(function (g) { return g.avg < 6.5; });
      return ['📘 Tiến độ học tập – ' + d.student.fullName, c.name + ' · ' + c.grade + ' (đến ngày ' + fmtDate(new Date().toISOString()) + ')', '',
        '• Bài tập về nhà đã nộp: ' + handed + '/' + d.assignments.length + (late ? ' (' + late + ' bài nộp muộn)' : ''),
        hwAvg != null ? '• Điểm trung bình bài tập (thang 10): ' + fmtScore(hwAvg) : null,
        d.quizzes.length ? '• Bài luyện tập đã làm: ' + did.length + '/' + d.quizzes.length : null,
        missing.length ? '• Bài quá hạn chưa nộp (' + missing.length + '): ' + missing.slice(0, 10).map(function (a) { return a.title; }).join('; ') + (missing.length > 10 ? '…' : '') : '• Không có bài quá hạn chưa nộp 👍',
        weak.length ? '• Cần ôn thêm: ' + weak.map(function (g) { return g.name + ' (' + fmtScore(g.avg) + ')'; }).join('; ') : null
      ].filter(function (x) { return x !== null; }).join('\n');
    }

    var recent = d.assignments.slice().sort(function (x, y) { return (x.dueAt || x.createdAt) < (y.dueAt || y.createdAt) ? 1 : -1; });
    fill(app,
      h('a', { href: '#/khoa/' + encodeURIComponent(c.id), class: 'back' }, '← ' + c.name + ' · ' + c.grade),
      h('div', { class: 'page-head course-head', style: '--c:' + courseColor(c.id) },
        h('span', { class: 'tag' }, 'Tiến độ học sinh'),
        h('h1', null, d.student.fullName),
        h('div', { class: 'head-tools' },
          h('button', { class: 'btn btn-sm', onclick: function () { copy(report(), 'Đã sao chép. Dán vào Zalo để gửi phụ huynh.'); } }, '📋 Sao chép gửi phụ huynh'))),
      h('div', { class: 'stats' },
        stat(handed + '/' + d.assignments.length, 'Bài tập đã nộp'),
        stat(missing.length, 'Quá hạn chưa nộp', missing.length ? 'warn' : ''),
        stat(hwAvg != null ? fmtScore(hwAvg) : '–', 'Điểm TB bài tập'),
        stat(did.length + '/' + d.quizzes.length, 'Bài luyện đã làm')),
      waiting.length ? h('p', { class: 'muted small' }, waiting.length + ' bài đã nộp đang chờ thầy cô chấm, chưa tính vào điểm.') : null,
      h('h2', { class: 'section-head' }, 'Điểm theo chủ đề'),
      rows.length ? h('div', { class: 'panel td-topics' }, h('p', { class: 'muted small' }, 'Thang 10, thấp nhất ở trên. Gồm bài tập đã chốt điểm và lần luyện tập cao nhất.'),
        rows.map(function (g) {
          return h('div', { class: 'td-row' },
            h('span', { class: 'td-name' }, g.name, h('small', { class: 'muted' }, ' ' + [g.hw.length ? g.hw.length + ' bài tập' : '', g.quiz.length ? g.quiz.length + ' bài luyện' : ''].filter(Boolean).join(', '))),
            h('span', { class: 'td-bar' }, h('i', { class: g.avg < 5 ? 'low' : g.avg < 6.5 ? 'mid' : '', style: 'width:' + Math.max(2, g.avg * 10) + '%' })),
            h('b', null, fmtScore(g.avg)));
        })) : h('div', { class: 'panel empty' }, h('p', null, 'Chưa có bài nào được chấm.')),
      missing.length ? [h('h2', { class: 'section-head' }, 'Quá hạn chưa nộp'), h('div', { class: 'student-list' }, missing.map(line))] : null,
      h('h2', { class: 'section-head' }, 'Tất cả bài tập về nhà'),
      recent.length ? h('div', { class: 'student-list' }, recent.map(line)) : h('p', { class: 'muted' }, 'Chưa giao bài nào.'));

    function line(a) {
      return h('a', { class: 'student-row', href: '#/bai/' + a.id },
        h('span', { class: 'student-name' }, a.title),
        h('span', { class: 'muted small' }, a.dueAt ? 'Hạn ' + fmtDateTime(a.dueAt) : ''),
        statusPill(a.my, a.maxScore));
    }
  }

  /* ═════════ Chép bài sang lớp khác / giao đề từ Kho đề ═════════ */

  /**
   * Hộp chọn lớp nhận, nhánh, chủ đề, hạn nộp rồi gọi máy chủ.
   * o: { title, note, exclude (mã lớp), branch, topic, name (cho sửa tên bài), due (có hạn + khóa mở), send(params) → Promise({id}), link(id) }
   */
  function pickClassDialog(o) {
    getCourses().then(function (all) {
      var list = all.filter(function (x) { return x.canEdit && x.id !== o.exclude; });
      if (!list.length) return toast('Thầy cô chưa phụ trách lớp nào khác.', 'error');
      var sel = h('select', null, list.map(function (x) { return h('option', { value: x.id }, x.name + ' · ' + x.grade); }));
      var brBox = h('div'), br = null;
      var name = o.name !== undefined ? h('input', { value: o.name, maxlength: '200' }) : null;
      var topic = h('input', { value: o.topic || '', maxlength: '100', placeholder: 'VD: Chủ đề 1: Phân số' });
      var due = o.due ? deadlinePicker('', function () {}) : null;
      var hid = h('input', { type: 'checkbox', checked: true });
      var cur = function () { return findById(list, sel.value); };
      var drawBr = function () { br = branchSelect(cur(), o.branch); fill(brBox, br ? field('Nhánh', br) : null); };
      sel.addEventListener('change', drawBr);
      drawBr();
      modal(o.title, h('div', { class: 'form' },
        o.note ? h('p', { class: 'muted small' }, o.note) : null,
        field('Lớp nhận', sel), brBox, name ? field('Tên bài tập', name) : null, field('Chủ đề', topic),
        due ? h('div', { class: 'field' }, h('span', null, 'Hạn nộp'), due.el) : null,
        due ? h('label', { class: 'check' }, hid, 'Chưa mở cho học sinh (thầy cô xem lại rồi mở sau)') : null), function (close) {
        var okBtn = h('button', { class: 'btn' }, o.ok || 'Chép');
        okBtn.addEventListener('click', function () {
          if (name && !name.value.trim()) return toast('Vui lòng nhập tên bài tập.', 'error');
          var c = cur(), q = { courseId: c.id, topic: topic.value, branch: br ? br.value : '' };
          if (name) q.title = name.value;
          if (due) { q.dueAt = due.value(); q.hidden = hid.checked; }
          busy(okBtn, true, 'Đang chép…');
          o.send(q).then(function (r) {
            coursesCache = null;
            delete viewCache['course:' + c.id];
            close();
            if (br) setActiveBranch(c.id, br.value);
            toast('Đã thêm vào lớp ' + c.name + ' · ' + c.grade + '.', 'success');
            go(o.link(r.id));
          }, function (e) { busy(okBtn, false); toast(e.oldServer ? 'Máy chủ chưa cập nhật bản mới nên chưa dùng được chức năng này.' : e.message, 'error'); });
        });
        return [h('button', { class: 'btn btn-ghost', onclick: close }, 'Hủy'), okBtn];
      }, { wide: true });
    }, function (e) { toast(e.message, 'error'); });
  }

  function copyItemDialog(kind, x, courseId) {
    pickClassDialog({
      title: 'Chép "' + x.title + '" sang lớp khác', exclude: courseId, branch: x.branch, topic: x.topic, due: kind === 'assignment',
      note: 'Chép đề, đáp án, hình và file đề. Không chép bài làm của học sinh; sau khi chép, sửa ở lớp này không đổi bên lớp kia.' + (x.duration ? ' Bài kiểm tra ' + x.duration + ' phút: giờ mở đề được xóa, đặt lại ở mục Sửa bài tập.' : ''),
      send: function (q) { q.kind = kind; q.id = x.id; return api('copyItem', q); },
      link: function (id) { return (kind === 'quiz' ? '#/luyen/' : '#/bai/') + id; }
    });
  }

  function assignPaperDialog(paper, f) {
    pickClassDialog({
      title: 'Giao đề cho lớp', name: paper.title, topic: '', due: true, ok: 'Giao bài',
      note: 'File "' + (f.label || f.fileName) + '" thành bài tập về nhà: học sinh xem đề trên web, làm ra giấy rồi chụp ảnh nộp. Muốn máy tự chấm thì vào Sửa bài tập để thêm câu hỏi.',
      send: function (q) { q.id = paper.id; q.key = f.key; return api('assignFromKhoDe', q); },
      link: function (id) { return '#/bai/' + id; }
    });
  }

  /** Lớp học trực tiếp: giáo viên của lớp → màn điều khiển; học sinh → màn vào lớp. */
  function liveRoute(courseId) {
    var seq = routeSeq;
    var c = (coursesCache || []).filter(function (x) { return x.id === courseId; })[0];
    if (c) return c.canEdit ? window.TTMLive.renderHost(courseId) : window.TTMLive.renderStudent(courseId);
    fill(app, loading('Đang tải…'));
    api('course', { courseId: courseId }).then(function (d) {
      if (seq !== routeSeq) return;
      if (d.course && d.course.canEdit) window.TTMLive.renderHost(courseId);
      else window.TTMLive.renderStudent(courseId);
    }, function (e) { if (seq === routeSeq) fill(app, errorBox(e.message)); });
  }

  function rowMenu(items) {
    return h('details', { class: 'row-menu' },
      h('summary', { 'aria-label': 'Thêm thao tác', title: 'Thêm thao tác' }, '⋯'),
      h('div', { class: 'row-menu-list' }, items.filter(Boolean).map(function (it) {
        return h('button', { class: it[2] ? 'danger' : '', onclick: function (e) { e.target.closest('details').open = false; it[1](); } }, it[0]);
      })));
  }

  /** Menu ⋯ của một tài liệu / video (thầy cô). */
  function docMenu(doc, c, topics, reload) {
    var what = isVideoDoc(doc) ? 'video' : 'tài liệu';
    return rowMenu([
      ['Sửa tên / chủ đề', function () { docForm(c, topics, doc, reload); }],
      ['Xóa ' + what, function () {
        confirmBox('Xóa ' + what + '?', (what === 'video' ? 'Video' : 'Tài liệu') + ' "' + doc.title + '" sẽ bị xóa khỏi khóa học. ' +
          (doc.type === 'link' ? 'Nội dung ở đường link gốc vẫn còn.' : 'File gốc được chuyển vào Thùng rác của Google Drive.'), 'Xóa', function () {
          return api('deleteDoc', { id: doc.id }).then(function () {
            toast('Đã xóa ' + what + '.', 'success');
            reload(function (d) { d.docs = d.docs.filter(function (x) { return x.id !== doc.id; }); });
          });
        });
      }, true]
    ]);
  }

  function docRow(doc, c, topics, reload) {
    var edit = c.canEdit;
    var kind = doc.type === 'link' ? (isVideoDoc(doc) ? ['VIDEO', 'k-video'] : ['LINK', 'k-link']) : fileKind(doc.mimeType, doc.fileName);
    var fetcher = function () { return api('file', { id: doc.id }); };
    var actions = doc.type === 'link'
      ? [h('a', { class: 'btn btn-sm', href: doc.url, target: '_blank', rel: 'noopener' }, 'Mở link')]
      : fileButtons(doc.title, { mimeType: doc.mimeType, name: doc.fileName }, 'doc:' + doc.id, fetcher);
    if (edit) actions.push(docMenu(doc, c, topics, reload));
    var meta = [doc.uploadedBy, fmtDate(doc.uploadedAt), doc.type === 'file' ? fmtSize(doc.size) : null].filter(Boolean).join(' · ');
    return h('article', { class: 'item' },
      h('span', { class: 'kind ' + kind[1] }, kind[0]),
      h('div', { class: 'item-main' },
        h('h3', null, doc.title, doc.free ? ' ' : null, doc.free ? h('span', { class: 'pill p-done' }, 'Miễn phí') : null),
        doc.description ? h('p', { class: 'item-desc' }, doc.description) : null,
        h('p', { class: 'item-meta' }, meta)),
      h('div', { class: 'item-actions' }, actions));
  }

  function quizRow(q, edit) {
    var isFlash = q.mode === 'flash';
    var countLabel = q.count + (isFlash ? ' thẻ' : ' câu');
    var info = [countLabel, q.timeLimit ? q.timeLimit + ' phút' : null].filter(Boolean).join(' · ');
    var right;
    if (edit) right = h('span', { class: 'pill p-blue' }, q.stats.students + '/' + q.stats.totalStudents + ' HS đã làm');
    else if (q.my) right = h('span', { class: 'pill ' + (q.my.best === q.my.total ? 'p-done' : 'p-wait') }, 'Cao nhất ' + q.my.best + '/' + q.my.total);
    else if (isFlash && q.myFlash && (q.myFlash.flips || q.myFlash.bestMatchMs)) right = h('span', { class: 'pill p-wait' }, 'Đã ôn');
    else right = h('span', { class: 'pill p-todo' }, 'Chưa làm');
    var kindBadge = isFlash
      ? h('span', { class: 'kind k-flash' }, '🃏', h('small', { class: 'kind-sub' }, 'THẺ'))
      : h('span', { class: 'kind k-quiz' }, 'LUYỆN');
    return h('a', { class: 'item link', href: '#/luyen/' + q.id },
      kindBadge,
      h('div', { class: 'item-main' },
        h('h3', null, q.title),
        q.description ? h('p', { class: 'item-desc' }, q.description) : null,
        h('p', { class: 'item-meta' }, info)),
      h('div', { class: 'item-actions' }, q.gameOnly ? h('span', { class: 'pill p-wait' }, '🎮 Chỉ để đấu') : null, right, h('span', { class: 'chev' }, '›')));
  }

  function sectionHead(text) {
    return h('h2', { class: 'section-head' }, text);
  }

  /** Thứ 2 đầu tuần (0 giờ, giờ máy) của một thời điểm. */
  function weekStart(t) {
    var d = new Date(t);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - (d.getDay() + 6) % 7);
    return d;
  }

  /**
   * Bài tập về nhà gom theo tuần của hạn nộp (không có hạn → theo ngày giao).
   * Tuần mới nhất ở trên; tuần này và các tuần sau mở sẵn, tuần đã qua thu gọn.
   */
  function weekGroups(list, edit) {
    var dm = function (x) { return x.getDate() + '/' + (x.getMonth() + 1); };
    var thisWeek = weekStart(Date.now()).getTime();
    var groups = {};
    list.forEach(function (a) {
      var ws = weekStart(a.dueAt || a.createdAt || Date.now()).getTime();
      (groups[ws] = groups[ws] || []).push(a);
    });
    return Object.keys(groups).map(Number).sort(function (x, y) { return y - x; }).map(function (ws) {
      var from = new Date(ws);
      var to = new Date(ws);
      to.setDate(to.getDate() + 6);
      var range = dm(from) + ' – ' + dm(to);
      var weeks = Math.round((ws - thisWeek) / (7 * 24 * 3600 * 1000));
      var name = weeks === 0 ? 'Tuần này (' + range + ')' : weeks === 1 ? 'Tuần sau (' + range + ')' : weeks === -1 ? 'Tuần trước (' + range + ')' : 'Tuần ' + range;
      var key = function (a) { return a.dueAt || a.createdAt || ''; };
      var items = groups[ws].sort(function (x, y) { return key(x) < key(y) ? -1 : 1; });
      return h('details', { class: 'topic week' + (weeks === 0 ? ' week-now' : ''), open: weeks >= 0 },
        h('summary', null, h('span', { class: 'topic-name' }, name), h('span', { class: 'topic-count' }, items.length + ' bài')),
        h('div', { class: 'topic-items' }, items.map(function (a) { return hwRow(a, edit); })));
    });
  }

  function hwRow(a, edit) {
    var right;
    if (edit) {
      right = h('span', { class: 'pill ' + (a.stats.ungraded ? 'p-wait' : 'p-blue') },
        'Đã nộp ' + a.stats.submitted + '/' + a.stats.students + (a.stats.ungraded ? ' · ' + a.stats.ungraded + ' chưa chấm' : ''));
    } else {
      right = statusPill(a.my, a.maxScore);
    }
    var done = edit || (a.my && a.my.status !== 'todo' && a.my.status !== 'reopened');
    return h('a', { class: 'item link', href: '#/bai/' + a.id },
      h('span', { class: 'kind k-hw' }, 'BÀI TẬP'),
      h('div', { class: 'item-main' },
        h('h3', null, a.title),
        h('p', { class: 'item-meta' }, a.hidden ? h('span', { class: 'pill p-wait' }, '🔒 Chưa mở') : null,
          a.assignedCount ? h('span', { class: 'pill p-blue' }, '👥 ' + a.assignedCount + ' HS') : null,
          a.duration ? h('span', { class: 'pill p-blue' }, '⏱ Kiểm tra ' + a.duration + ' phút' + (a.openAt ? ' · mở ' + fmtDateTime(a.openAt) : '')) : null,
          a.duration && !a.dueAt ? null : dueBadge(a.dueAt, done, a.duration ? 'Đóng đề ' : null),
          a.questionCount ? h('span', { class: 'muted small' }, ' ' + a.questionCount + ' câu' + (a.essayCount ? ' · ' + a.essayCount + ' tự luận' : ' · chấm tự động')) : null,
          a.topic ? h('span', { class: 'muted small' }, ' · ' + a.topic) : null)),
      h('div', { class: 'item-actions' }, right, h('span', { class: 'chev' }, '›')));
  }

  function topicOptions(topics) {
    var m = topicLabels(topics || []);
    return Object.keys(m).map(function (k) { return m[k]; }).sort(topicSort).map(function (t) { return h('option', { value: t }); });
  }

  function topicInput(topics, value) {
    var listId = 'topics-' + Math.random().toString(36).slice(2);
    var input = h('input', { list: listId, value: value || '', maxlength: '100', placeholder: 'VD: Chủ đề 1: Phân số' });
    return [input, h('datalist', { id: listId }, topicOptions(topics))];
  }

  /**
   * Thêm tài liệu (doc = null) hoặc sửa tên/nhánh/chủ đề/mô tả.
   * opts.video: form thêm video bài giảng (chỉ dán link YouTube).
   * opts.courses: cho chọn lớp ngay trong form (Kho tài liệu miễn phí); opts.free: tích sẵn Miễn phí.
   */
  function docForm(c, topics, doc, onDone, opts) {
    opts = opts || {};
    var mode = 'file';
    var br = null;
    var brWrap = h('div');
    var ti = topicInput(topics, doc ? doc.topic : openTopicOf(c.id));
    function drawBranch() {
      br = branchSelect(c, doc ? doc.branch : '');
      fill(brWrap, br ? field('Nhánh', br) : null);
      brWrap.hidden = !br;
    }
    drawBranch();
    var courseSel = null;
    if (opts.courses && !doc) {
      courseSel = h('select', null, opts.courses.map(function (x) {
        return h('option', { value: x.id, selected: x.id === c.id }, x.name + (x.grade ? ' · ' + x.grade : ''));
      }));
      var loadTopics = function () {
        // Chủ đề gợi ý lấy từ toàn bộ lớp (cả tài liệu không miễn phí), tải thêm trong lúc điền form.
        var id = c.id;
        api('course', { courseId: id }).then(function (d) {
          if (c.id === id) fill(ti[1], topicOptions(d.topics || []));
        }, function () {});
      };
      courseSel.addEventListener('change', function () {
        for (var i = 0; i < opts.courses.length; i++) if (opts.courses[i].id === courseSel.value) c = opts.courses[i];
        drawBranch();
        fill(ti[1]);
        loadTopics();
      });
      loadTopics();
    }
    var title = h('input', { maxlength: '200', value: doc ? doc.title : '', placeholder: opts.video ? 'VD: Bài 1 – Cộng hai phân số khác mẫu số' : 'VD: Bài 3 – Phân số (lý thuyết + bài tập)' });
    var desc = h('textarea', { rows: '2', maxlength: '2000', placeholder: 'Ghi chú cho học sinh (không bắt buộc)' });
    desc.value = doc ? doc.description : '';
    var free = h('input', { type: 'checkbox', checked: doc ? !!doc.free : !!opts.free });
    var file = h('input', { type: 'file' });
    var url = h('input', { type: 'url', placeholder: opts.video ? 'https://youtu.be/…' : 'https://youtu.be/… hoặc link Google Drive, Quizizz…' });
    var fileField = field('Chọn file (PDF, Word, ảnh… tối đa 20 MB)', file, 'PDF và ảnh: học sinh xem trực tiếp trên web hoặc tải về.');
    var urlField = field(opts.video ? 'Link YouTube' : 'Đường link', url, 'Với video, hãy đăng lên YouTube (chế độ Không công khai) rồi dán link vào đây.');
    urlField.hidden = true;
    file.addEventListener('change', function () {
      var f = file.files[0];
      if (f && !title.value.trim()) title.value = f.name.replace(/\.[^.]+$/, '');
    });
    var tabFile = h('button', { type: 'button', class: 'seg active' }, 'Tải file lên');
    var tabLink = h('button', { type: 'button', class: 'seg' }, 'Dán đường link');
    function setMode(m) {
      mode = m;
      tabFile.classList.toggle('active', m === 'file');
      tabLink.classList.toggle('active', m === 'link');
      fileField.hidden = m !== 'file';
      urlField.hidden = m !== 'link';
    }
    tabFile.addEventListener('click', function () { setMode('file'); });
    tabLink.addEventListener('click', function () { setMode('link'); });
    if (opts.video) setMode('link');

    var body = h('div', { class: 'form' },
      doc || opts.video ? null : h('div', { class: 'segmented' }, tabFile, tabLink),
      courseSel ? field('Lớp', courseSel) : null,
      doc ? null : fileField, doc ? null : urlField,
      brWrap,
      field('Tiêu đề', title),
      field('Chủ đề', ti, 'Chọn chủ đề có sẵn hoặc gõ tên chủ đề mới.'),
      field('Mô tả', desc),
      // Ô Miễn phí: chỉ còn hiện với tài liệu cũ đang để Miễn phí (để bỏ tích). Đề/tài liệu công khai nay đăng ở Kho đề.
      doc && doc.free ? h('div', { class: 'field' },
        h('label', { class: 'check' }, free, '🎁 Miễn phí – khách xem được trong Mục lục các lớp')) : null);

    modal(doc ? (isVideoDoc(doc) ? 'Sửa video' : 'Sửa tài liệu') : opts.video ? 'Thêm video bài giảng' : 'Thêm tài liệu', body, function (close) {
      var ok = h('button', { class: 'btn' }, doc ? 'Lưu' : opts.video ? 'Đăng video' : 'Đăng tài liệu');
      ok.addEventListener('click', function () {
        var params = { courseId: c.id, title: title.value.trim(), description: desc.value.trim(), topic: ti[0].value.trim(), branch: br ? br.value : '', free: free.checked };
        var job;
        if (doc) {
          if (!params.title) return toast('Vui lòng nhập tiêu đề.', 'error');
          busy(ok, true);
          job = api('updateDoc', Object.assign(params, { id: doc.id }));
        } else if (mode === 'file') {
          var f = file.files[0];
          if (!f) return toast('Vui lòng chọn file.', 'error');
          if (f.size > MAX_BYTES) return toast('File quá lớn (tối đa 20 MB). Với video, hãy đăng YouTube rồi dán link.', 'error');
          if (!params.title) params.title = f.name.replace(/\.[^.]+$/, '');
          busy(ok, true, 'Đang tải lên…');
          job = readBase64(f).then(function (data) {
            return api('upload', Object.assign(params, { fileName: f.name, mimeType: f.type || 'application/octet-stream', data: data }));
          });
        } else {
          if (!/^https?:\/\/\S+$/i.test(url.value.trim())) return toast('Đường link phải bắt đầu bằng http:// hoặc https://', 'error');
          if (opts.video && !xemTrenWeb(url.value.trim())) return toast('Link này không phải link một video YouTube.', 'error');
          if (!params.title) return toast('Vui lòng nhập tiêu đề.', 'error');
          busy(ok, true, 'Đang lưu…');
          job = api('upload', Object.assign(params, { url: url.value.trim() }));
        }
        job.then(function () {
          close();
          toast(doc ? 'Đã lưu.' : opts.video ? 'Đã đăng video.' : 'Đã đăng tài liệu.', 'success');
          if (doc) { doc.title = params.title; doc.description = params.description; doc.topic = params.topic; if (br) doc.branch = br.value; doc.free = params.free; }
          else if (br) setActiveBranch(c.id, br.value);
          onDone();
        }, function (err) { busy(ok, false); toast(err.message, 'error'); });
      });
      return [h('button', { class: 'btn btn-ghost', onclick: close }, 'Hủy'), ok];
    });
  }

  /* ═════════ Mục lục lớp học công khai ═════════ */

  var catalogBranch = {};

  function renderCatalog(courseId) {
    if (!viewCache['catalog']) fill(app, loading());
    showCached('catalog', function () {
      return api('catalog');
    }, function (d) {
      drawCatalog(d.courses || [], courseId);
    }, function (e) {
      fill(app, errorBox(e.message, function () { renderCatalog(courseId); }));
    });
  }

  function drawCatalog(courses, courseId) {
    catalogOrder = courses.map(function (c) { return c.id; });
    var cur = courses.filter(function (c) { return c.id === courseId; })[0] || courses[0];
    if (!cur) {
      fill(app, h('div', { class: 'panel empty' }, h('p', { class: 'muted' }, 'Chưa có thông tin lớp học.')));
      return;
    }

    var branches = cur.branches || [];
    var curBranch = catalogBranch[cur.id] || (branches.length ? branches[0] : '');
    if (branches.indexOf(curBranch) < 0 && branches.length) curBranch = branches[0];

    var branchBar = branches.length > 1 ? h('div', { class: 'branch-tabs', role: 'tablist', style: '--c:' + courseColor(cur.id) }) : null;
    var content = h('div');

    function drawBranchTabs() {
      if (!branchBar) return;
      fill(branchBar, branches.map(function (b) {
        var on = b === curBranch;
        return h('button', {
          type: 'button', role: 'tab', 'aria-selected': on ? 'true' : 'false',
          class: 'branch-tab' + (on ? ' active' : ''),
          onclick: function () {
            curBranch = b;
            catalogBranch[cur.id] = b;
            drawBranchTabs();
            drawBranchItems();
          }
        }, b);
      }));
    }

    function drawBranchItems() {
      var items = (cur.items || []).filter(function (it) {
        if (!branches.length || branches.length <= 1) return true;
        return it.branch === curBranch;
      });

      if (!items.length) {
        fill(content, h('div', { class: 'panel empty' },
          h('p', { class: 'muted' }, 'Lớp này đang cập nhật bài học.')));
        return;
      }

      var labels = topicLabels(items.map(function (it) { return it.topic; }));
      var groups = {};
      items.forEach(function (it) {
        var t = it.topic ? labels[topicKey(it.topic)] : NO_TOPIC;
        (groups[t] = groups[t] || []).push(it);
      });

      var topicBlocks = Object.keys(groups).sort(topicSort).map(function (t) {
        var list = groups[t];
        var nDocs = 0, nQuizzes = 0;
        list.forEach(function (it) {
          if (it.kind === 'doc') nDocs++;
          else if (it.kind === 'quiz') nQuizzes++;
        });
        var counts = [];
        if (nDocs) counts.push(nDocs + ' tài liệu');
        if (nQuizzes) counts.push(nQuizzes + ' bài luyện tập');

        var itemEls = list.map(function (it) {
          var isYt = it.type === 'link' && isVideoDoc(it);
          var icon = it.kind === 'quiz' ? '✏️' : (isYt ? '🎬' : '📄');
          var right;
          if (it.free) {
            var btns = it.type === 'link'
              ? [h('a', { class: 'btn btn-sm', href: it.url, target: '_blank', rel: 'noopener' }, 'Mở link')]
              : fileButtons(it.title, { mimeType: it.mimeType, name: it.fileName }, 'free:' + it.id, function () { return api('freeFile', { id: it.id }); });
            right = [h('span', { class: 'pill p-done' }, 'Miễn phí')].concat(btns);
          } else {
            right = h('span', { class: 'ml-lock' }, me ? '🔒 Dành cho học sinh của lớp' : '🔒 Đăng nhập để xem');
          }
          return h('article', { class: 'item ml-item' },
            h('span', { class: 'ml-icon' }, icon),
            h('div', { class: 'item-main' },
              h('h4', { class: 'ml-item-title' }, it.title)
            ),
            h('div', { class: 'item-actions ml-item-actions' }, right)
          );
        });

        return h('div', { class: 'panel ml-topic' },
          h('div', { class: 'ml-topic-head' },
            h('h3', { class: 'ml-topic-title' }, t),
            counts.length ? h('span', { class: 'ml-topic-count muted small' }, counts.join(' · ')) : null
          ),
          h('div', { class: 'ml-topic-items' }, itemEls)
        );
      });

      fill(content, topicBlocks);
    }

    var chips = h('div', { class: 'ml-chips' }, courses.map(function (c) {
      var on = c.id === cur.id;
      var col = courseColor(c.id);
      return h('a', {
        href: '#/muc-luc/' + encodeURIComponent(c.id),
        class: 'ml-chip' + (on ? ' active' : ''),
        style: on ? ('--c:' + col) : ''
      }, c.name + ' · ' + c.grade);
    }));

    var cta = !me ? h('div', { class: 'ml-cta' },
      h('span', null, 'Muốn cho con học? Liên hệ ' + CONTACT),
      h('a', { href: '#/', class: 'btn btn-sm' }, 'Đăng nhập')
    ) : null;

    fill(app,
      h('div', { class: 'page-head' },
        h('h1', null, 'Các lớp học'),
        h('p', { class: 'muted' }, 'Xem các chủ đề và bài học của từng lớp. Học sinh đăng nhập để học; tài liệu có nhãn Miễn phí thì ai cũng xem được.')
      ),
      cta,
      chips,
      branchBar,
      content
    );

    drawBranchTabs();
    drawBranchItems();
  }

  /* ═════════ Kho đề ═════════ */

  var KD_GROUPS = [
    ['Thi quốc tế', '🌏'],
    ['Tuyển sinh lớp 6', '🎓'],
    ['Tuyển sinh lớp 10', '🎓'],
    ['Học sinh giỏi & sân chơi', '🏆'],
    ['Kiểm tra định kỳ', '📝'],
    ['Ôn tập theo chủ đề', '📚']
  ];
  var KD_LANG_LABEL = { vi: 'Tiếng Việt', en: 'Tiếng Anh', 'song-ngu': 'Song ngữ' };
  var kdFilters = {};

  function foldVi(s) {
    s = String(s || '');
    if (s.normalize) s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return s.replace(/[đĐ]/g, 'd').toLowerCase();
  }

  function kdGroupIcon(groupName) {
    for (var i = 0; i < KD_GROUPS.length; i++) {
      if (KD_GROUPS[i][0] === groupName) return KD_GROUPS[i][1];
    }
    return '📁';
  }

  function kdGroupOrder(groupName) {
    for (var i = 0; i < KD_GROUPS.length; i++) {
      if (KD_GROUPS[i][0] === groupName) return i;
    }
    return KD_GROUPS.length;
  }

  function kdFormatGrades(grades) {
    if (!grades || !grades.length) return '';
    var nums = grades.map(function (g) { return parseInt(g, 10); }).filter(function (n) { return n >= 1 && n <= 12; });
    if (!nums.length) return '';
    nums.sort(function (a, b) { return a - b; });
    var parts = [];
    var start = nums[0];
    var prev = nums[0];
    for (var i = 1; i < nums.length; i++) {
      if (nums[i] === prev) continue;
      if (nums[i] === prev + 1) {
        prev = nums[i];
      } else {
        parts.push(start === prev ? String(start) : (start + '–' + prev));
        start = prev = nums[i];
      }
    }
    parts.push(start === prev ? String(start) : (start + '–' + prev));
    return 'Lớp ' + parts.join(', ');
  }

  function kdClipText(s, max) {
    s = String(s || '').replace(/\s+/g, ' ').trim();
    if (s.length <= max) return s;
    return s.slice(0, max - 1).replace(/\s+\S*$/, '') + '…';
  }

  function kdGuessFileMeta(fileName) {
    var f = foldVi(fileName).replace(/[_.\-]+/g, ' ');
    if (f.indexOf('dap an') >= 0 || f.indexOf('dapan') >= 0 || f.indexOf('answer') >= 0 || /(^|[^a-z])key([^a-z]|$)/.test(f)) {
      return { label: 'Đáp án', share: 'member' };
    }
    if (f.indexOf('loi giai') >= 0 || f.indexOf('loigiai') >= 0 || f.indexOf('solution') >= 0) {
      return { label: 'Lời giải', share: 'member' };
    }
    return { label: 'Đề', share: 'public' };
  }

  function shareKhoDePaper(paper, exam) {
    var url = location.href.split('#')[0] + '#/kho-de/' + encodeURIComponent(paper.examId) + '/' + encodeURIComponent(paper.id);
    if (navigator.share && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) {
      navigator.share({
        title: paper.title,
        text: paper.title + (exam ? ' – ' + exam.name : '') + ' – Kho đề Toán Thầy Minh',
        url: url
      }).catch(function () {});
      return;
    }
    copy(url, 'Đã chép link đề. Dán vào Zalo / Facebook để gửi.');
  }

  function renderKhoDe(opt) {
    opt = opt || {};
    if (!viewCache['khoDe']) fill(app, loading());
    showCached('khoDe', function () {
      return api('khoDe');
    }, function (d) {
      drawKhoDe(d, opt);
    }, function (e) {
      fill(app, errorBox(e.message, function () { renderKhoDe(opt); }));
    }, viewBusy);
  }

  function kdTopBar(activeGrade, initialQuery) {
    var gradeChips = [];
    for (var g = 1; g <= 9; g++) {
      (function (n) {
        var on = String(activeGrade || '') === String(n);
        gradeChips.push(h('a', {
          href: on ? '#/kho-de' : ('#/kho-de/lop/' + n),
          class: 'ml-chip' + (on ? ' active' : '')
        }, 'Lớp ' + n));
      })(g);
    }
    var qInput = h('input', {
      type: 'search',
      class: 'kd-search-input',
      value: initialQuery || '',
      placeholder: 'Tìm tên đề, kỳ thi, năm, cấp, vòng…',
      'aria-label': 'Tìm kiếm đề thi'
    });
    var searchForm = h('form', {
      class: 'kd-search',
      onsubmit: function (e) {
        e.preventDefault();
        var q = qInput.value.trim();
        go(q ? ('#/kho-de/tim/' + encodeURIComponent(q)) : '#/kho-de');
      }
    },
      qInput,
      h('button', { type: 'submit', class: 'btn btn-sm', 'aria-label': 'Tìm' }, '🔍 Tìm')
    );
    return h('div', { class: 'kd-bar' },
      h('div', { class: 'kd-grade-row' },
        h('span', { class: 'kd-grade-label' }, 'Con em học lớp:'),
        h('div', { class: 'kd-grade-chips' }, gradeChips)
      ),
      searchForm
    );
  }

  function kdPaperCard(paper, data, examMap, focusId, reload) {
    var exam = examMap[paper.examId] || null;
    var tags = [];
    if (paper.year) tags.push(paper.year);
    if (paper.level) tags.push(paper.level);
    if (paper.round) tags.push(paper.round);
    if (paper.subject) tags.push(paper.subject);
    if (paper.lang && KD_LANG_LABEL[paper.lang]) tags.push(KD_LANG_LABEL[paper.lang]);
    var gradeText = kdFormatGrades(paper.grades);
    if (gradeText && foldVi(gradeText) !== foldVi(paper.level)) tags.push(gradeText);

    var files = paper.files || [];
    var filesEl;
    if (!files.length) {
      filesEl = h('p', { class: 'muted small kd-no-files' }, 'Thầy đang cập nhật file cho đề này.');
    } else {
      filesEl = h('div', { class: 'kd-files' }, files.map(function (f) {
        var isPublic = f.share === 'public';
        var canOpen = isPublic || !!data.loggedIn;
        var btns;
        if (canOpen) {
          btns = fileButtons(
            paper.title + ' – ' + (f.label || f.fileName || 'File'),
            { mimeType: f.mimeType, name: f.fileName },
            'kd:' + paper.id + ':' + f.key,
            function () { return api('khoDeFile', { id: paper.id, key: f.key }); }
          );
        } else {
          btns = [h('button', {
            class: 'btn btn-sm btn-ghost',
            onclick: function () {
              try { sessionStorage.setItem('ttm_after_login', location.hash); } catch (e) {}
              go('#/');
            }
          }, '🔒 Đăng nhập để xem')];
        }
        var metaParts = [];
        if (f.fileName) metaParts.push(f.fileName);
        if (f.size) metaParts.push(fmtSize(f.size));
        return h('div', { class: 'kd-file' },
          h('div', { class: 'kd-file-info' },
            h('span', { class: 'kd-file-ic', title: isPublic ? 'Công khai' : 'Dành cho tài khoản đã đăng nhập' }, isPublic ? '🌐' : '🔒'),
            h('b', { class: 'kd-file-label' }, f.label || 'File'),
            metaParts.length ? h('span', { class: 'kd-file-meta muted small' }, metaParts.join(' · ')) : null
          ),
          h('div', { class: 'kd-file-actions' }, btns, data.canEdit ? h('button', { class: 'btn btn-sm btn-ghost', onclick: function () { assignPaperDialog(paper, f); } }, 'Giao cho lớp') : null)
        );
      }));
    }

    var headActions = [
      h('button', {
        class: 'btn btn-sm btn-ghost',
        title: 'Lấy link chia sẻ đề này',
        onclick: function () { shareKhoDePaper(paper, exam); }
      }, '🔗 Chia sẻ')
    ];
    if (data.canEdit) {
      headActions.push(rowMenu([
        ['Sửa thông tin đề', function () {
          kdPaperModal(paper, data.exams || [], data.papers || [], paper.examId, function () { reload(); });
        }],
        ['Quản lý file', function () {
          kdFilesModal(paper, function () { reload(); });
        }],
        [paper.hidden ? 'Hiện đề' : 'Ẩn đề', function () {
          api('khoDeSave', {
            id: paper.id,
            examId: paper.examId,
            title: paper.title,
            year: paper.year,
            level: paper.level,
            round: paper.round,
            grades: paper.grades,
            subject: paper.subject,
            lang: paper.lang,
            description: paper.description,
            order: paper.order,
            hidden: !paper.hidden
          }).then(function () {
            toast(paper.hidden ? 'Đã hiện đề.' : 'Đã ẩn đề.', 'success');
            reload();
          }, function (e) { toast(e.message, 'error'); });
        }],
        ['Xóa đề', function () {
          confirmBox(
            'Xóa đề?',
            'Đề "' + paper.title + '" sẽ bị xóa khỏi Kho đề. Mọi file đính kèm sẽ được chuyển vào Thùng rác của Google Drive.',
            'Xóa',
            function () {
              return api('khoDeDelete', { id: paper.id }).then(function () {
                toast('Đã xóa đề.', 'success');
                reload();
              });
            }
          );
        }, true]
      ]));
    }

    var cls = 'item kd-paper' + (paper.hidden ? ' kd-hidden' : '') + (focusId && paper.id === focusId ? ' kd-focus' : '');
    return h('article', { class: cls, 'data-paper-id': paper.id },
      h('div', { class: 'kd-paper-head' },
        h('div', { class: 'kd-paper-title' },
          h('h3', null, paper.title),
          paper.hidden ? h('span', { class: 'kd-badge-hidden' }, 'Đang ẩn') : null
        ),
        h('div', { class: 'kd-paper-actions' }, headActions)
      ),
      tags.length ? h('div', { class: 'kd-tags' }, tags.map(function (t) { return h('span', { class: 'kd-tag' }, t); })) : null,
      paper.description ? h('p', { class: 'item-desc' }, paper.description) : null,
      filesEl
    );
  }

  function kdExamModal(exam, existingGroups, onDone) {
    var groups = [];
    var seen = {};
    KD_GROUPS.forEach(function (g) { seen[g[0]] = true; groups.push(g[0]); });
    (existingGroups || []).forEach(function (g) {
      if (g && !seen[g]) { seen[g] = true; groups.push(g); }
    });
    var listId = 'kd-grp-' + Math.random().toString(36).slice(2);
    var groupIn = h('input', { list: listId, maxlength: '60', value: exam ? exam.group : '', placeholder: 'Chọn hoặc gõ tên nhóm mới' });
    var groupList = h('datalist', { id: listId }, groups.map(function (g) { return h('option', { value: g }); }));
    var nameIn = h('input', { maxlength: '120', value: exam ? exam.name : '', placeholder: 'VD: TIMO, IKMC, Cầu Giấy…' });
    var iconIn = h('input', { maxlength: '8', value: exam ? exam.icon : '', placeholder: 'VD: 🌏 (không bắt buộc)' });
    var descIn = h('textarea', { rows: '3', maxlength: '3000', placeholder: 'Giới thiệu ngắn về kỳ thi, cấu trúc đề, thời gian làm…' });
    descIn.value = exam ? (exam.description || '') : '';
    var levelsIn = h('input', { value: exam && exam.levels ? exam.levels.join(', ') : '', placeholder: 'Ví dụ: Lớp 1, Lớp 2 … hoặc Pre-Ecolier, Ecolier, Benjamin' });
    var orderIn = h('input', { type: 'number', value: exam ? String(exam.order || 0) : '0' });
    var hiddenIn = h('input', { type: 'checkbox', checked: !!(exam && exam.hidden) });

    var body = h('div', { class: 'form' },
      field('Nhóm', [groupIn, groupList]),
      field('Tên kỳ thi', nameIn),
      field('Biểu tượng (emoji)', iconIn, 'Để trống sẽ dùng biểu tượng mặc định của nhóm.'),
      field('Mô tả', descIn),
      field('Các cấp (cách nhau bằng dấu phẩy)', levelsIn, 'Ví dụ: Lớp 1, Lớp 2 … hoặc Pre-Ecolier, Ecolier, Benjamin. Để trống nếu không chia cấp.'),
      field('Thứ tự', orderIn, 'Số nhỏ xếp trước.'),
      h('div', { class: 'field' }, h('label', { class: 'check' }, hiddenIn, 'Ẩn kỳ thi (chỉ giáo viên thấy)'))
    );

    modal(exam ? 'Sửa kỳ thi' : 'Thêm kỳ thi', body, function (close) {
      var ok = h('button', { class: 'btn' }, exam ? 'Lưu' : 'Tạo kỳ thi');
      ok.addEventListener('click', function () {
        var grp = groupIn.value.trim();
        var nm = nameIn.value.trim();
        if (!grp) return toast('Vui lòng nhập nhóm kỳ thi.', 'error');
        if (!nm) return toast('Vui lòng nhập tên kỳ thi.', 'error');
        busy(ok, true, 'Đang lưu…');
        api('khoDeSaveExam', {
          id: exam ? exam.id : '',
          group: grp,
          name: nm,
          icon: iconIn.value.trim(),
          description: descIn.value.trim(),
          levels: levelsIn.value,
          order: Number(orderIn.value) || 0,
          hidden: hiddenIn.checked
        }).then(function (res) {
          toast(exam ? 'Đã cập nhật kỳ thi.' : 'Đã tạo kỳ thi.', 'success');
          delete viewCache['khoDe'];
          close();
          if (onDone) onDone(res.exam);
        }, function (e) {
          busy(ok, false);
          toast(e.message, 'error');
        });
      });
      return [h('button', { class: 'btn btn-ghost', onclick: close }, 'Hủy'), ok];
    });
  }

  function kdPaperModal(paper, exams, allPapers, defaultExamId, onDone) {
    var examMap = {};
    exams.forEach(function (ex) { examMap[ex.id] = ex; });
    var curExamId = (paper && paper.examId) || defaultExamId || (exams[0] ? exams[0].id : '');

    var examSel = h('select', null, exams.map(function (ex) {
      return h('option', { value: ex.id, selected: ex.id === curExamId }, ex.name + (ex.group ? ' · ' + ex.group : ''));
    }));
    var titleIn = h('input', { maxlength: '200', value: paper ? paper.title : '', placeholder: 'VD: Đề thi TIMO 2025 – Lớp 5 – Vòng loại' });
    var yearIn = h('input', { maxlength: '20', value: paper ? paper.year : '', placeholder: '2025 hoặc 2024–2025' });

    var levelSel = h('select');
    var levelField = field('Cấp', levelSel);
    function updateLevels(keepVal) {
      var ex = examMap[examSel.value];
      var lvls = (ex && ex.levels) ? ex.levels : [];
      if (!lvls.length) {
        fill(levelSel, h('option', { value: '' }, '(không)'));
        levelSel.value = '';
        levelField.hidden = true;
        return;
      }
      var opts = [h('option', { value: '' }, '(không)')].concat(lvls.map(function (l) {
        return h('option', { value: l, selected: l === keepVal }, l);
      }));
      if (keepVal && lvls.indexOf(keepVal) < 0) {
        opts.push(h('option', { value: keepVal, selected: true }, keepVal));
      }
      fill(levelSel, opts);
      levelSel.value = keepVal || '';
      levelField.hidden = false;
    }
    updateLevels(paper ? paper.level : '');
    examSel.addEventListener('change', function () { updateLevels(''); });

    var rounds = ['Vòng loại', 'Chung kết', 'Quốc gia', 'Quốc tế'];
    var roundSeen = {};
    rounds.forEach(function (r) { roundSeen[r] = true; });
    (allPapers || []).forEach(function (p) {
      if (p.round && !roundSeen[p.round]) { roundSeen[p.round] = true; rounds.push(p.round); }
    });
    var roundListId = 'kd-rnd-' + Math.random().toString(36).slice(2);
    var roundIn = h('input', { list: roundListId, maxlength: '60', value: paper ? paper.round : '', placeholder: 'VD: Vòng loại, Chung kết, Quốc gia…' });
    var roundList = h('datalist', { id: roundListId }, rounds.map(function (r) { return h('option', { value: r }); }));

    var gradeBoxes = [];
    var initGrades = (paper && paper.grades) ? paper.grades.map(String) : [];
    var gradeCheckEls = [];
    for (var g = 1; g <= 9; g++) {
      var cb = h('input', { type: 'checkbox', value: String(g), checked: initGrades.indexOf(String(g)) >= 0 });
      gradeBoxes.push(cb);
      gradeCheckEls.push(h('label', { class: 'kd-grade-check' }, cb, 'Lớp ' + g));
    }

    var subjListId = 'kd-subj-' + Math.random().toString(36).slice(2);
    var subjIn = h('input', { list: subjListId, maxlength: '40', value: paper ? paper.subject : '', placeholder: 'VD: Toán, Tiếng Việt, Tiếng Anh…' });
    var subjList = h('datalist', { id: subjListId },
      ['Toán', 'Tiếng Việt', 'Tiếng Anh', 'Khoa học'].map(function (s) { return h('option', { value: s }); })
    );

    var langVal = paper ? (paper.lang || '') : '';
    var langSel = h('select', null,
      h('option', { value: '', selected: langVal === '' }, '(không ghi)'),
      h('option', { value: 'vi', selected: langVal === 'vi' }, 'Tiếng Việt'),
      h('option', { value: 'en', selected: langVal === 'en' }, 'Tiếng Anh'),
      h('option', { value: 'song-ngu', selected: langVal === 'song-ngu' }, 'Song ngữ')
    );

    var descIn = h('textarea', { rows: '2', maxlength: '3000', placeholder: 'Ghi chú ngắn về đề thi (không bắt buộc)' });
    descIn.value = paper ? (paper.description || '') : '';
    var orderIn = h('input', { type: 'number', value: paper ? String(paper.order || 0) : '0' });
    var hiddenIn = h('input', { type: 'checkbox', checked: !!(paper && paper.hidden) });

    var body = h('div', { class: 'form' },
      field('Kỳ thi', examSel),
      field('Tên đề', titleIn),
      field('Năm', yearIn),
      levelField,
      field('Vòng', [roundIn, roundList]),
      h('div', { class: 'field' },
        h('span', null, 'Lớp phù hợp'),
        h('div', { class: 'kd-grade-checks' }, gradeCheckEls)
      ),
      field('Môn', [subjIn, subjList]),
      field('Ngôn ngữ', langSel),
      field('Mô tả', descIn),
      field('Thứ tự', orderIn, 'Số nhỏ xếp trước trong cùng năm.'),
      h('div', { class: 'field' }, h('label', { class: 'check' }, hiddenIn, 'Ẩn đề (chỉ giáo viên thấy)'))
    );

    modal(paper ? 'Sửa thông tin đề' : 'Thêm đề', body, function (close) {
      var ok = h('button', { class: 'btn' }, paper ? 'Lưu' : 'Lưu & thêm file');
      ok.addEventListener('click', function () {
        var title = titleIn.value.trim();
        if (!title) return toast('Vui lòng nhập tên đề.', 'error');
        var grades = gradeBoxes.filter(function (c) { return c.checked; }).map(function (c) { return c.value; });
        busy(ok, true, 'Đang lưu…');
        api('khoDeSave', {
          id: paper ? paper.id : '',
          examId: examSel.value,
          title: title,
          year: yearIn.value.trim(),
          level: levelField.hidden ? '' : levelSel.value,
          round: roundIn.value.trim(),
          grades: grades,
          subject: subjIn.value.trim(),
          lang: langSel.value,
          description: descIn.value.trim(),
          order: Number(orderIn.value) || 0,
          hidden: hiddenIn.checked
        }).then(function (res) {
          toast(paper ? 'Đã cập nhật đề.' : 'Đã tạo đề. Thêm file cho đề này nhé!', 'success');
          delete viewCache['khoDe'];
          close();
          if (onDone) onDone(res.paper, !paper);
        }, function (e) {
          busy(ok, false);
          toast(e.message, 'error');
        });
      });
      return [h('button', { class: 'btn btn-ghost', onclick: close }, 'Hủy'), ok];
    });
  }

  function kdFilesModal(paper, onDone) {
    var curPaper = {
      id: paper.id,
      title: paper.title,
      files: (paper.files || []).slice()
    };
    var listBox = h('div', { class: 'kd-fm-list' });
    var statusEl = h('p', { class: 'small muted kd-upload-status' });
    var uploading = false;
    var pendingSave = Promise.resolve();

    function drawList() {
      var files = curPaper.files || [];
      if (!files.length) {
        fill(listBox, h('p', { class: 'muted small' }, 'Chưa có file nào. Chọn hoặc kéo thả file vào vùng bên dưới để tải lên.'));
        return;
      }
      fill(listBox, files.map(function (f, idx) {
        var labelIn = h('input', { type: 'text', maxlength: '60', value: f.label || '', placeholder: 'Nhãn (Đề, Đáp án…)', class: 'kd-fm-label' });
        var shareSel = h('select', { class: 'kd-fm-share' },
          h('option', { value: 'public', selected: f.share !== 'member' }, '🌐 Công khai'),
          h('option', { value: 'member', selected: f.share === 'member' }, '🔒 Cần đăng nhập')
        );
        var saveMeta = function () {
          var lb = labelIn.value.trim() || 'Đề';
          var sh = shareSel.value === 'member' ? 'member' : 'public';
          pendingSave = api('khoDeUpdateFile', { id: curPaper.id, key: f.key, label: lb, share: sh }).then(function (res) {
            if (res.paper) curPaper.files = res.paper.files || [];
            toast('Đã lưu.', 'success');
          }, function (e) { toast(e.message, 'error'); });
        };
        labelIn.addEventListener('change', saveMeta);
        shareSel.addEventListener('change', saveMeta);

        var moveBtn = function (dir, txt, disabled) {
          var b = h('button', { type: 'button', class: 'btn btn-sm btn-ghost', disabled: disabled, title: dir < 0 ? 'Đưa lên' : 'Đưa xuống' }, txt);
          b.addEventListener('click', function () {
            b.disabled = true;
            api('khoDeUpdateFile', { id: curPaper.id, key: f.key, move: dir }).then(function (res) {
              if (res.paper) curPaper.files = res.paper.files || [];
              drawList();
            }, function (e) { b.disabled = false; toast(e.message, 'error'); });
          });
          return b;
        };

        var delBtn = h('button', { type: 'button', class: 'btn btn-sm btn-ghost', title: 'Xóa file' }, '🗑');
        delBtn.addEventListener('click', function () {
          confirmBox('Xóa file?', 'File "' + (f.fileName || f.label) + '" sẽ bị xóa khỏi đề và chuyển vào Thùng rác của Google Drive.', 'Xóa', function () {
            return api('khoDeRemoveFile', { id: curPaper.id, key: f.key }).then(function (res) {
              if (res.paper) curPaper.files = res.paper.files || [];
              toast('Đã xóa file.', 'success');
              drawList();
            });
          });
        });

        var metaInfo = [f.fileName, f.size ? fmtSize(f.size) : ''].filter(Boolean).join(' · ');
        return h('div', { class: 'kd-fm-row' },
          h('div', { class: 'kd-fm-meta muted small' }, metaInfo),
          h('div', { class: 'kd-fm-controls' },
            labelIn,
            shareSel,
            moveBtn(-1, '↑', idx === 0),
            moveBtn(1, '↓', idx === files.length - 1),
            delBtn
          )
        );
      }));
    }

    function uploadFiles(fileList) {
      var arr = [];
      for (var i = 0; i < fileList.length; i++) arr.push(fileList[i]);
      if (!arr.length || uploading) return;
      uploading = true;
      var total = arr.length;
      var done = 0;
      var chain = Promise.resolve();
      arr.forEach(function (file, idx) {
        chain = chain.then(function () {
          if (file.size > MAX_BYTES) {
            toast(file.name + ': File quá lớn (tối đa 20 MB).', 'error');
            return;
          }
          statusEl.textContent = 'Đang tải ' + (idx + 1) + '/' + total + ': ' + file.name + '…';
          var guessed = kdGuessFileMeta(file.name);
          return readBase64(file).then(function (b64) {
            return api('khoDeAddFile', {
              id: curPaper.id,
              fileName: file.name,
              mimeType: file.type || 'application/octet-stream',
              data: b64,
              label: guessed.label,
              share: guessed.share
            });
          }).then(function (res) {
            done++;
            if (res.paper) curPaper.files = res.paper.files || [];
            drawList();
          }, function (e) {
            toast(file.name + ': ' + e.message, 'error');
          });
        });
      });
      chain.then(function () {
        uploading = false;
        statusEl.textContent = done ? ('Đã tải xong ' + done + '/' + total + ' file.') : '';
        fileIn.value = '';
      });
    }

    var fileIn = h('input', {
      type: 'file',
      multiple: true,
      accept: '.pdf,.doc,.docx,.png,.jpg,.jpeg,.webp,application/pdf,image/*',
      class: 'kd-file-input'
    });
    fileIn.addEventListener('change', function () { uploadFiles(fileIn.files); });

    var dropZone = h('label', { class: 'kd-drop' },
      fileIn,
      h('strong', null, '＋ Thêm file'),
      h('span', { class: 'muted small' }, 'Chọn một hoặc nhiều file (PDF, Word, ảnh – tối đa 20 MB/file), hoặc kéo thả vào đây.')
    );
    dropZone.addEventListener('dragover', function (e) { e.preventDefault(); dropZone.classList.add('drag'); });
    dropZone.addEventListener('dragleave', function () { dropZone.classList.remove('drag'); });
    dropZone.addEventListener('drop', function (e) {
      e.preventDefault();
      dropZone.classList.remove('drag');
      if (e.dataTransfer && e.dataTransfer.files) uploadFiles(e.dataTransfer.files);
    });

    drawList();
    var body = h('div', { class: 'kd-fm' }, listBox, dropZone, statusEl);
    modal('Quản lý file – ' + curPaper.title, body, function (close) {
      return [h('button', { class: 'btn', onclick: close }, 'Xong')];
    }, {
      wide: true,
      noFocus: true,
      onClose: function () {
        pendingSave.then(function () {
          delete viewCache['khoDe'];
          if (onDone) onDone();
        });
      }
    });
  }

  function drawKhoDe(data, opt) {
    var exams = data.exams || [];
    var papers = data.papers || [];
    var examMap = {};
    exams.forEach(function (ex) { examMap[ex.id] = ex; });
    var existingGroups = exams.map(function (ex) { return ex.group; }).filter(Boolean);
    var reload = function () {
      delete viewCache['khoDe'];
      renderKhoDe(opt);
    };

    // 1. Trang một kỳ thi (#/kho-de/<examId> hoặc #/kho-de/<examId>/<paperId>)
    if (opt.exam) {
      var exam = examMap[opt.exam];
      if (!exam) {
        fill(app,
          h('a', { href: '#/kho-de', class: 'back' }, '← Kho đề'),
          h('div', { class: 'panel empty' },
            h('p', { class: 'muted' }, 'Không tìm thấy kỳ thi này.'),
            h('a', { href: '#/kho-de', class: 'btn btn-ghost' }, 'Về Kho đề')
          )
        );
        return;
      }

      var examPapers = papers.filter(function (p) { return p.examId === exam.id; });
      if (!kdFilters[exam.id]) kdFilters[exam.id] = { level: '', round: '', year: '' };
      var flt = kdFilters[exam.id];

      // Mở từ link chia sẻ: bỏ bộ lọc để chắc chắn hiện đề được chia sẻ.
      if (opt.focus) {
        flt.level = '';
        flt.round = '';
        flt.year = '';
      }

      var rounds = [];
      var roundSeen = {};
      var years = [];
      var yearSeen = {};
      examPapers.forEach(function (p) {
        if (p.round && !roundSeen[p.round]) { roundSeen[p.round] = true; rounds.push(p.round); }
        if (p.year && !yearSeen[p.year]) { yearSeen[p.year] = true; years.push(p.year); }
      });
      years.sort(function (a, b) { return a < b ? 1 : (a > b ? -1 : 0); });

      // Nếu giá trị đang lọc không còn trong danh sách thì đặt lại.
      if (flt.level && (exam.levels || []).indexOf(flt.level) < 0) flt.level = '';
      if (flt.round && rounds.indexOf(flt.round) < 0) flt.round = '';
      if (flt.year && years.indexOf(flt.year) < 0) flt.year = '';

      var filterWrap = h('div', { class: 'kd-filters' });
      var listWrap = h('div');

      function drawExamList() {
        var rows = [];
        function chipRow(label, values, curVal, onPick) {
          var chips = [h('button', {
            type: 'button',
            class: 'ml-chip' + (!curVal ? ' active' : ''),
            onclick: function () { onPick(''); }
          }, 'Tất cả')].concat(values.map(function (v) {
            return h('button', {
              type: 'button',
              class: 'ml-chip' + (curVal === v ? ' active' : ''),
              onclick: function () { onPick(v); }
            }, v);
          }));
          rows.push(h('div', { class: 'kd-filter-row' },
            h('span', { class: 'kd-filter-label' }, label),
            h('div', { class: 'ml-chips kd-filter-chips' }, chips)
          ));
        }
        if (exam.levels && exam.levels.length) {
          chipRow('Cấp:', exam.levels, flt.level, function (v) { flt.level = v; drawExamList(); });
        }
        if (rounds.length) {
          chipRow('Vòng:', rounds, flt.round, function (v) { flt.round = v; drawExamList(); });
        }
        if (years.length) {
          chipRow('Năm:', years, flt.year, function (v) { flt.year = v; drawExamList(); });
        }
        fill(filterWrap, rows);
        filterWrap.hidden = !rows.length;

        var filtered = examPapers.filter(function (p) {
          if (flt.level && p.level !== flt.level) return false;
          if (flt.round && p.round !== flt.round) return false;
          if (flt.year && p.year !== flt.year) return false;
          return true;
        });

        if (!filtered.length) {
          fill(listWrap, h('div', { class: 'panel empty' },
            h('p', { class: 'muted' }, examPapers.length ? 'Không có đề nào khớp bộ lọc.' : (data.canEdit ? 'Chưa có đề nào. Bấm ＋ Thêm đề để bắt đầu.' : 'Thầy đang cập nhật đề cho kỳ thi này.'))
          ));
          return;
        }

        var byYear = {};
        var yearKeys = [];
        filtered.forEach(function (p) {
          var yk = p.year || '';
          if (!byYear[yk]) { byYear[yk] = []; yearKeys.push(yk); }
          byYear[yk].push(p);
        });
        yearKeys.sort(function (a, b) {
          if (!a && !b) return 0;
          if (!a) return 1;
          if (!b) return -1;
          return a < b ? 1 : (a > b ? -1 : 0);
        });

        var blocks = [];
        yearKeys.forEach(function (yk) {
          blocks.push(h('h2', { class: 'section-title' }, yk ? ('Năm ' + yk) : 'Khác'));
          blocks.push(h('div', { class: 'panel kd-paper-list' }, byYear[yk].map(function (p) {
            return kdPaperCard(p, data, examMap, opt.focus, reload);
          })));
        });
        fill(listWrap, blocks);
      }

      var staffActions = null;
      if (data.canEdit) {
        staffActions = h('div', { class: 'kd-head-actions' },
          h('button', {
            class: 'btn',
            onclick: function () {
              kdPaperModal(null, exams, papers, exam.id, function (savedPaper, isNew) {
                if (isNew && savedPaper) {
                  kdFilesModal(savedPaper, function () { reload(); });
                } else {
                  reload();
                }
              });
            }
          }, '＋ Thêm đề'),
          rowMenu([
            ['Sửa kỳ thi', function () {
              kdExamModal(exam, existingGroups, function () { reload(); });
            }],
            ['Xóa kỳ thi', function () {
              confirmBox('Xóa kỳ thi?', 'Xóa kỳ thi "' + exam.name + '" khỏi Kho đề?', 'Xóa', function () {
                return api('khoDeDeleteExam', { id: exam.id }).then(function () {
                  toast('Đã xóa kỳ thi.', 'success');
                  delete viewCache['khoDe'];
                  go('#/kho-de');
                });
              });
            }, true]
          ])
        );
      }

      var ic = exam.icon || kdGroupIcon(exam.group);
      drawExamList();
      fill(app,
        h('a', { href: '#/kho-de', class: 'back' }, '← Kho đề'),
        h('div', { class: 'page-head page-head-row' },
          h('div', null,
            h('p', { class: 'eyebrow' }, exam.group),
            h('h1', null,
              ic + ' ' + exam.name,
              exam.hidden ? h('span', { class: 'kd-badge-hidden' }, 'Đang ẩn') : null
            ),
            exam.description ? h('p', { class: 'muted kd-exam-desc' }, exam.description) : null
          ),
          staffActions
        ),
        filterWrap,
        listWrap
      );

      if (opt.focus) {
        setTimeout(function () {
          var el = app.querySelector('[data-paper-id="' + opt.focus.replace(/"/g, '\\"') + '"]');
          if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 60);
      }
      return;
    }

    // 2. Trang lọc theo lớp (#/kho-de/lop/<n>) hoặc tìm kiếm (#/kho-de/tim/<chữ>)
    if (opt.grade || opt.q) {
      var gradeStr = opt.grade ? String(opt.grade) : '';
      var qRaw = opt.q ? String(opt.q).trim() : '';
      var tokens = qRaw ? foldVi(qRaw).split(/\s+/).filter(Boolean) : [];
      var matched = papers.filter(function (p) {
        if (gradeStr) {
          return (p.grades || []).indexOf(gradeStr) >= 0;
        }
        var ex = examMap[p.examId];
        var hay = foldVi([p.title, ex ? ex.name : '', p.year, p.level, p.round].join(' '));
        for (var i = 0; i < tokens.length; i++) {
          if (hay.indexOf(tokens[i]) < 0) return false;
        }
        return true;
      });

      var byExam = {};
      matched.forEach(function (p) {
        (byExam[p.examId] = byExam[p.examId] || []).push(p);
      });

      var sections = [];
      exams.forEach(function (ex) {
        var list = byExam[ex.id];
        if (!list || !list.length) return;
        list.sort(function (a, b) {
          if (a.year !== b.year) return a.year < b.year ? 1 : -1;
          if (a.order !== b.order) return a.order - b.order;
          return a.createdAt < b.createdAt ? 1 : (a.createdAt > b.createdAt ? -1 : 0);
        });
        var exIcon = ex.icon || kdGroupIcon(ex.group);
        sections.push(h('h2', { class: 'section-title kd-exam-sec' },
          h('a', { href: '#/kho-de/' + encodeURIComponent(ex.id) }, exIcon + ' ' + ex.name),
          h('span', { class: 'muted small' }, ' (' + list.length + ' đề)')
        ));
        sections.push(h('div', { class: 'panel kd-paper-list' }, list.map(function (p) {
          return kdPaperCard(p, data, examMap, '', reload);
        })));
      });

      var titleText = gradeStr ? ('📝 Đề phù hợp Lớp ' + gradeStr) : ('🔍 Kết quả tìm kiếm: "' + qRaw + '"');
      var subText = matched.length ? ('Tìm thấy ' + matched.length + ' đề.') : '';
      fill(app,
        h('a', { href: '#/kho-de', class: 'back' }, '← Kho đề'),
        pageHead(titleText, subText),
        kdTopBar(gradeStr, qRaw),
        sections.length ? sections : h('div', { class: 'panel empty' },
          h('p', { class: 'muted' }, gradeStr ? ('Chưa có đề nào cho Lớp ' + gradeStr + '.') : ('Không tìm thấy đề nào khớp "' + qRaw + '".'))
        )
      );
      return;
    }

    // 3. Trang chủ Kho đề (#/kho-de)
    var countByExam = {};
    papers.forEach(function (p) {
      countByExam[p.examId] = (countByExam[p.examId] || 0) + 1;
    });

    var byGroup = {};
    exams.forEach(function (ex) {
      var g = ex.group || 'Khác';
      (byGroup[g] = byGroup[g] || []).push(ex);
    });
    var groupNames = Object.keys(byGroup).sort(function (a, b) {
      var oa = kdGroupOrder(a);
      var ob = kdGroupOrder(b);
      if (oa !== ob) return oa - ob;
      return a.localeCompare ? a.localeCompare(b, 'vi') : (a < b ? -1 : (a > b ? 1 : 0));
    });

    var addExamBtn = data.canEdit ? h('button', {
      class: 'btn',
      onclick: function () {
        kdExamModal(null, existingGroups, function () { reload(); });
      }
    }, '＋ Kỳ thi') : null;

    var contentEls = [];
    if (!groupNames.length) {
      contentEls.push(h('div', { class: 'panel empty' },
        h('p', { class: 'muted' }, data.canEdit ? 'Bấm ＋ Kỳ thi để bắt đầu.' : 'Thầy chưa đăng đề nào. Quay lại sau nhé!')
      ));
    } else {
      groupNames.forEach(function (gName) {
        var gIcon = kdGroupIcon(gName);
        var list = byGroup[gName];
        contentEls.push(h('h2', { class: 'section-title' }, gIcon + ' ' + gName));
        contentEls.push(h('div', { class: 'kd-grid' }, list.map(function (ex) {
          var ic = ex.icon || gIcon;
          var n = countByExam[ex.id] || 0;
          var shortDesc = kdClipText(ex.description, 90);
          return h('a', {
            href: '#/kho-de/' + encodeURIComponent(ex.id),
            class: 'kd-exam' + (ex.hidden ? ' kd-hidden' : '')
          },
            h('div', { class: 'kd-exam-top' },
              h('span', { class: 'kd-exam-ic', 'aria-hidden': 'true' }, ic),
              ex.hidden ? h('span', { class: 'kd-badge-hidden' }, 'Đang ẩn') : null
            ),
            h('h3', { class: 'kd-exam-name' }, ex.name),
            h('p', { class: 'kd-exam-count muted small' }, n + ' đề'),
            shortDesc ? h('p', { class: 'kd-exam-short muted small' }, shortDesc) : null
          );
        })));
      });
    }

    fill(app,
      pageHead('📝 Kho đề thi', 'Đề thi quốc tế, tuyển sinh, kiểm tra định kỳ và ôn tập theo chủ đề. Xem trực tiếp hoặc tải về.', addExamBtn),
      kdTopBar('', ''),
      contentEls
    );
  }

  /* ═════════ Bài tập về nhà ═════════ */

  var TYPE_LABEL = { mc: 'Trắc nghiệm', short: 'Trả lời ngắn', fill: 'Điền khuyết · máy chấm', col: 'Đặt tính · máy chấm', essay: 'Tự luận' };

  /** Tìm các gạch phân số (đường kẻ ngang ngắn, cao < 2.5pt, rộng ~5-45pt) trên trang. */
  function fractionBars(lib, ol) {
    var OPS = lib.OPS;
    var U = lib.Util;
    var ctm = [1, 0, 0, 1, 0, 0];
    var stack = [];
    var bars = [];
    var verts = [];
    function bbox(pts) {
      var xs = pts.map(function (q) { return q[0]; });
      var ys = pts.map(function (q) { return q[1]; });
      return [Math.min.apply(null, xs), Math.min.apply(null, ys), Math.max.apply(null, xs), Math.max.apply(null, ys)];
    }
    var PAINT = [OPS.stroke, OPS.closeStroke, OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke];
    for (var i = 0; i < ol.fnArray.length; i++) {
      var fn = ol.fnArray[i];
      var a = ol.argsArray[i];
      if (fn === OPS.save) stack.push(ctm.slice());
      else if (fn === OPS.restore) { if (stack.length) ctm = stack.pop(); }
      else if (fn === OPS.transform) ctm = U.transform(ctm, a);
      else if (fn === OPS.paintFormXObjectBegin) { stack.push(ctm.slice()); if (a && a[0]) ctm = U.transform(ctm, a[0]); }
      else if (fn === OPS.paintFormXObjectEnd) { if (stack.length) ctm = stack.pop(); }
      else if (fn === OPS.constructPath && a && a[2] && a[2].length === 4 && PAINT.indexOf(ol.fnArray[i + 1]) >= 0) {
        var mm = a[2];
        var pb = bbox([[mm[0], mm[2]], [mm[1], mm[2]], [mm[0], mm[3]], [mm[1], mm[3]]].map(function (q) { return U.applyTransform(q, ctm); }));
        var w = pb[2] - pb[0];
        var h = pb[3] - pb[1];
        if (h <= 2.5 && w >= 4 && w <= 50) {
          bars.push({ x0: pb[0], y0: pb[1], x1: pb[2], y1: pb[3], y: (pb[1] + pb[3]) / 2, w: w, h: h });
        } else if (w <= 2.5 && h >= 6) {
          verts.push(pb);
        }
      }
    }
    // Nét ngang nối vào nét dọc là đường kẻ của ô bảng (ô hẹp như cột "Câu"), không phải gạch phân số:
    // không có thì số 2 và 3 ở hai hàng liền nhau bị ghép thành "2/3".
    var kept = bars.filter(function (b) {
      return !verts.some(function (v) {
        var nearEnd = Math.abs(v[0] - b.x0) <= 2.5 || Math.abs(v[2] - b.x1) <= 2.5 || Math.abs(v[2] - b.x0) <= 2.5 || Math.abs(v[0] - b.x1) <= 2.5;
        return nearEnd && v[1] - 2.5 <= b.y && v[3] + 2.5 >= b.y;
      });
    });
    kept.verts = verts; // đường kẻ dọc của bảng, để tách ô khi đọc file đáp án
    return kept;
  }

  function isNumFracPart(s) {
    var t = String(s || '').trim();
    if (!t || t.length > 12) return false;
    return /^[-+]?[\d.,\s]*[a-zA-Z]?[\d.,\s]*$/.test(t);
  }

  /** Phép tính ngắn làm tử/mẫu: số và + − × · ( ). */
  function isFracExpr(s) {
    var t = String(s || '').trim();
    return t.length <= 24 && /\d/.test(t) && /^[\d.,\s×x·*+\-−()]+$/.test(t);
  }

  /** Ghép tử trên gạch và mẫu dưới gạch thành "tử/mẫu". */
  function mergeFractions(items, bars) {
    var usedBars = [];
    bars.forEach(function (bar) {
      var topItems = [];
      var botItems = [];

      items.forEach(function (it) {
        if (!it || !it.str || !it.transform) return;
        var cx = it.transform[4] + (it.width || 0) / 2;
        if (cx < bar.x0 - 3.5 || cx > bar.x1 + 3.5) return;

        var y = it.transform[5];
        var dyTop = y - bar.y;
        if (dyTop >= 1.5 && dyTop <= 11) {
          topItems.push(it);
          return;
        }
        var dyBot = bar.y - y;
        if (dyBot >= 7 && dyBot <= 17) {
          botItems.push(it);
          return;
        }
      });

      if (!topItems.length || !botItems.length) return;

      topItems.sort(function (a, b) { return a.transform[4] - b.transform[4]; });
      botItems.sort(function (a, b) { return a.transform[4] - b.transform[4]; });

      var topStr = topItems.map(function (it) { return it.str; }).join('').trim();
      var botStr = botItems.map(function (it) { return it.str; }).join('').trim();

      if (window.QuizFormat && window.QuizFormat.plainMath) {
        topStr = window.QuizFormat.plainMath(topStr); // dấu × − + của phông Symbol
        botStr = window.QuizFormat.plainMath(botStr);
      }
      if (!isNumFracPart(topStr) || !isNumFracPart(botStr)) {
        // Tử/mẫu là phép tính ngắn (vd 3 × 5 trên 4 × 5) → "(3 × 5)/(4 × 5)"
        if (!isFracExpr(topStr) || !isFracExpr(botStr)) return;
        if (!isNumFracPart(topStr)) topStr = '(' + topStr.replace(/\s+/g, ' ') + ')';
        if (!isNumFracPart(botStr)) botStr = '(' + botStr.replace(/\s+/g, ' ') + ')';
      }

      var refH = botItems[0].height || 0;
      var isSmallPiece = function (it) { return refH > 0 && (it.height || 0) > 0 && it.height < refH * 0.75; };
      var yDong = bar.y - 3;
      var bestDist = Infinity;
      items.forEach(function (it) {
        if (!it || !it.str || !it.transform) return;
        if (topItems.indexOf(it) >= 0 || botItems.indexOf(it) >= 0) return;
        if (isSymbolPiece(it.str)) return; // mảnh ngoặc lớn nằm lệch dòng, không dùng làm mốc
        if (isSmallPiece(it)) return; // số mũ (m²) nằm cao hơn dòng
        var y = it.transform[5];
        if (Math.abs(y - (bar.y - 3)) <= 6) {
          var x = it.transform[4];
          var dx = Math.min(Math.abs(x - bar.x0), Math.abs(x + (it.width || 0) - bar.x0));
          if (dx < 80 && dx < bestDist) {
            bestDist = dx;
            yDong = y;
          }
        }
      });
      if (bestDist === Infinity) {
        // Không có chữ sát bên → lấy dòng chữ gần nhất theo chiều dọc (cách tối đa 12)
        var bestDy = Infinity;
        items.forEach(function (it) {
          if (!it || !it.str || !it.transform || !it.str.trim()) return;
          if (topItems.indexOf(it) >= 0 || botItems.indexOf(it) >= 0 || isSymbolPiece(it.str) || isSmallPiece(it)) return;
          var x = it.transform[4];
          var dx = Math.max(0, Math.max(x - bar.x1, bar.x0 - (x + (it.width || 0))));
          var dy = Math.abs(it.transform[5] - (bar.y - 3));
          if (dx < 200 && dy <= 12 && dy < bestDy) { bestDy = dy; yDong = it.transform[5]; }
        });
      }

      var fracStr = topStr + '/' + botStr;
      var baseTr = topItems[0].transform ? topItems[0].transform.slice() : [1, 0, 0, 1, 0, 0];
      baseTr[4] = bar.x0;
      baseTr[5] = yDong;

      var fracItem = {
        str: fracStr,
        transform: baseTr,
        width: bar.w,
        height: 10
      };

      topItems.concat(botItems).forEach(function (rem) {
        var idx = items.indexOf(rem);
        if (idx >= 0) items.splice(idx, 1);
      });
      items.push(fracItem);
      usedBars.push(bar);
    });
    return usedBars;
  }

  /** Mảnh ngoặc lớn / ký hiệu phông Symbol (vùng U+F0xx) hoặc chữ rỗng. */
  function isSymbolPiece(str) {
    return /^[\s\uF000-\uF0FF]*$/.test(str || '');
  }

  /**
   * Ngoặc lớn ghép nhiều mảnh (trên / giữa / dưới) nằm lệch dòng chính → kéo về dòng chữ gần nhất,
   * để "(" ")" đứng đúng chỗ thay vì thành một dòng riêng. Chạy sau khi đã ghép phân số.
   */
  function snapSymbolPieces(items) {
    items.forEach(function (it) {
      if (!it || !it.transform || !/^\s*[\uF0E6-\uF0FE]\s*$/.test(it.str || '')) return;
      var y = it.transform[5];
      var x = it.transform[4];
      var best = null;
      items.forEach(function (o) {
        if (o === it || !o || !o.transform || isSymbolPiece(o.str)) return;
        var dy = Math.abs(o.transform[5] - y);
        var ox = o.transform[4];
        var dx = Math.max(0, Math.max(ox - x, x - (ox + (o.width || 0))));
        if (dy <= 12 && dx < 80 && (!best || dy < best.dy)) best = { dy: dy, y: o.transform[5] };
      });
      if (best) {
        it.transform = it.transform.slice();
        it.transform[5] = best.y;
      }
    });
  }

  /** Ghép số mũ ² ³ của đơn vị đo (km², m², cm³...). */
  function mergeSuperscripts(items) {
    var UNIT = /(?:km|dm|cm|mm|m)$/i;
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!it || !it.str || !it.transform) continue;
      var s = it.str.trim();
      if (s !== '2' && s !== '3') continue;
      var itH = it.height || Math.abs(it.transform[3]) || 0;
      var itX = it.transform[4];
      var itY = it.transform[5];

      for (var j = 0; j < items.length; j++) {
        if (j === i) continue;
        var prev = items[j];
        if (!prev || !prev.str || !prev.transform) continue;
        if (!UNIT.test(prev.str.trim())) continue;
        var prevH = prev.height || Math.abs(prev.transform[3]) || 0;
        var prevX = prev.transform[4];
        var prevY = prev.transform[5];
        var prevW = prev.width || 0;

        if (prevH > 0 && itH >= 0.75 * prevH) continue;
        var dy = itY - prevY;
        if (dy < 2 || dy > 9) continue;
        var dx = itX - (prevX + prevW);
        if (dx < -1 || dx > 3.5) continue;

        prev.str = prev.str.trim() + (s === '2' ? '²' : '³');
        prev.width = (prev.width || 0) + (it.width || 0) + Math.max(0, dx);
        items.splice(i, 1);
        i--;
        break;
      }
    }
  }

  /** Đọc PDF bằng PDF.js: dòng chữ (kèm toạ độ) và vị trí hình / bảng trên từng trang. */
  /** opts.keepFigText: giữ cả chữ nằm trong hình/bảng (file đáp án hay kẻ bảng "Câu | Đáp án | Hướng dẫn"). */
  function pdfAnalyze(file, opts) {
    var keepFigText = !!(opts && opts.keepFigText);
    return loadPdfJs().then(function (lib) {
      return readArrayBuffer(file).then(function (buf) { return lib.getDocument({ data: buf }).promise; }).then(function (doc) {
        var pages = [];
        var chain = Promise.resolve();
        for (var i = 1; i <= doc.numPages; i++) {
          (function (n) {
            chain = chain.then(function () { return doc.getPage(n); }).then(function (page) {
              return Promise.all([page.getTextContent(), page.getOperatorList()]).then(function (res) {
                var textItems = res[0].items;
                var ol = res[1];
                var bars = fractionBars(lib, ol);
                var usedBars = mergeFractions(textItems, bars);
                mergeSuperscripts(textItems);
                snapSymbolPieces(textItems);
                pages.push({ page: page, rows: textRows(textItems, keepFigText ? bars.verts : null), figs: figureBoxes(lib, ol, page.view, usedBars) });
              });
            });
          })(i);
        }
        return chain.then(function () {
          // 1) Dải nền màu / khung tiêu đề không phải hình: chạm mép trang, hoặc chỉ cao một dòng chữ.
          pages.forEach(function (pg) {
            var v = pg.page.view;
            pg.figs = pg.figs.filter(function (b) {
              if (b.img) return true;
              if (b[0] <= v[0] + 4 || b[2] >= v[2] - 4 || b[3] >= v[3] - 4) return false;
              var inside = pg.rows.filter(function (r) { return r.y > b[1] && r.y < b[3] && r.x1 > b[0] && r.x0 < b[2]; });
              if (b[3] - b[1] < 34 && inside.length <= 1) return false;
              // Bảng chứa nhiều câu chữ (bảng đáp án, bảng hướng dẫn chấm) là nội dung, không phải hình.
              // Bảng số liệu trong đề (ô ngắn) vẫn là hình.
              var prose = inside.filter(function (r) {
                return r.str.split(/\s+/).filter(function (w) { return /[A-Za-zÀ-ỹĐđ]{2,}/.test(w); }).length >= 6;
              }).length;
              return prose < 3;
            });
          });
          // 2) Đầu trang / chân trang: chỉ xét dòng ở sát mép trên / mép dưới (12% chiều cao trang)
          //    và lặp lại ở trang khác cũng sát mép (bỏ số trang khi so sánh). Dòng giữa trang như
          //    "Bài giải:", "Đáp số:" có lặp lại cũng không bị bỏ.
          var atEdge = function (pg, r) {
            var v = pg.page.view;
            var band = 0.12 * (v[3] - v[1]);
            return r.y > v[3] - band || r.y < v[1] + band;
          };
          var hfKey = function (r) { return r.str.replace(/\d+/g, '#'); };
          var seen = {};
          pages.forEach(function (pg, pi) {
            pg.rows.forEach(function (r) { if (atEdge(pg, r)) (seen[hfKey(r)] = seen[hfKey(r)] || {})[pi] = 1; });
          });
          var lines = [];
          pages.forEach(function (pg, pi) {
            if (pi) lines.push({ p: pi, y: pg.page.view[3], str: window.QuizFormat.PAGE_MARK, mark: true });
            pg.rows.forEach(function (r) {
              // "ĐỀ SỐ 2", "ĐỀ SỐ 3" ở đầu trang giống đầu trang lặp lại nhưng là tiêu đề đề → giữ.
              if (pages.length > 1 && atEdge(pg, r) && Object.keys(seen[hfKey(r)]).length > 1 && !window.QuizFormat.isExamHead(r.str)) return;
              // 3) Chữ nằm trong hình (nhãn của sơ đồ, chữ trong bảng vẽ) thuộc về hình, không phải câu hỏi.
              //    Nhãn ngắn ngay sát ngoài hình (tên đỉnh A, B, C; "5 cm"; "60°") cũng thuộc về hình —
              //    cùng vùng mà bước cắt hình nới ra để lấy nhãn.
              var label = isFigureLabel(r.str);
              var inFig = pg.figs.some(function (b) {
                if (label) return r.y > b[1] - 22 && r.y < b[3] + 16 && r.x1 > b[0] - 60 && r.x0 < b[2] + 60;
                if (r.y < b[1] - 1 || r.y > b[3] + 1) return false;
                var ov = Math.min(r.x1, b[2]) - Math.max(r.x0, b[0]);
                return ov > 0.6 * Math.max(1, r.x1 - r.x0);
              });
              if (inFig && !keepFigText) return;
              lines.push({ p: pi, y: r.y, str: window.QuizFormat.plainMath(r.str).normalize('NFC') });
            });
          });
          var textLines = lines.filter(function (l) { return !l.mark; });
          return { pages: pages, lines: textLines, text: lines.map(function (l) { return l.str; }).join('\n') };
        });
      });
    });
  }
  function pdfText(file) {
    return pdfAnalyze(file, { keepFigText: true }).then(function (r) { return r.text; });
  }
  /** verts (tùy chọn): đường kẻ dọc của bảng; chữ ở hai ô khác nhau được nối bằng " | " để biết đâu là cột nào. */
  function textRows(items, verts) {
    var rows = [];
    items.forEach(function (it) {
      if (!it.str || !it.transform) return;
      var x = it.transform[4];
      var y = it.transform[5];
      var r = null;
      for (var k = 0; k < rows.length; k++) if (Math.abs(rows[k].y - y) < 3) { r = rows[k]; break; }
      if (!r) { r = { y: y, items: [] }; rows.push(r); }
      r.items.push({ x: x, str: it.str, w: it.width || 0 });
    });
    rows.sort(function (a, b) { return b.y - a.y; });
    return rows.map(function (r) {
      r.items.sort(function (a, b) { return a.x - b.x; });
      var out = '';
      var end = null;
      r.items.forEach(function (t) {
        if (end !== null && verts && verts.some(function (v) { return v[0] >= end - 1 && v[2] <= t.x + 1 && v[1] - 2 <= r.y && v[3] + 2 >= r.y; })) {
          out = out.replace(/\s+$/, '') + ' | ';
          out += t.str.replace(/^\s+/, '');
          end = t.x + t.w;
          return;
        }
        var isFracAfterNum = /\d$/.test(out) && /^\d+\//.test(t.str);
        if (end !== null && (t.x - end > 1.5 || (isFracAfterNum && t.x - end > 0.3)) && !/\s$/.test(out) && !/^\s/.test(t.str)) out += ' ';
        out += t.str;
        end = t.x + t.w;
      });
      var last = r.items[r.items.length - 1];
      return { y: r.y, x0: r.items[0].x, x1: last.x + last.w, str: out.replace(/\s+/g, ' ').trim() };
    }).filter(function (r) { return r.str; });
  }

  /** Tìm khung của ảnh chèn và hình vẽ / bảng (nét kẻ thật, không tính vùng cắt vô hình) trên trang, theo toạ độ PDF. */
  /** Dòng chỉ gồm nhãn hình: tên điểm (A, B', M1), số đo (5 cm, 60°, 3,5), trục x/y, "Hình 1". */
  var LABEL_TOKEN = /^(?:[A-Za-zĐđ][0-9'’]?|[\d.,]+\s*(?:°|cm²?|dm²?|mm²?|km²?|m²?|kg|g|ml|l)?|°|cm²?|dm²?|mm²?|km²?|m²?|kg|ml|hình|h\.\d*)$/i;
  function isFigureLabel(str) {
    var t = str.trim();
    if (!t || t.length > 14) return false;
    if (/^\(?[A-Ha-h]\s*[.)]/.test(t) || /^\d{1,3}\s*[.)](\s|$)/.test(t) || /^(câu|bài)/i.test(t)) return false;
    return t.split(/\s+/).every(function (w) { return LABEL_TOKEN.test(w); });
  }

  /**
   * Gộp các khung chạm nhau (cách ≤ 3 điểm) thành một. Chia trang thành ô lưới để chỉ so các nét ở gần nhau,
   * nên hình lưới ô vuông / hình GeoGebra hàng nghìn nét vẫn nhanh.
   */
  function mergeBoxes(list) {
    var touch = function (A, B) { return A[0] - 3 <= B[2] && B[0] - 3 <= A[2] && A[1] - 3 <= B[3] && B[1] - 3 <= A[3]; };
    var CELL = 40;
    // Một lượt: nối các khung chạm nhau (qua ô lưới) rồi thay mỗi nhóm bằng khung bao của nhóm.
    var pass = function (boxes) {
      var parent = boxes.map(function (_, i) { return i; });
      var find = function (i) { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
      var grid = {};
      boxes.forEach(function (b, i) {
        var x0 = Math.floor((b[0] - 3) / CELL), x1 = Math.floor((b[2] + 3) / CELL);
        var y0 = Math.floor((b[1] - 3) / CELL), y1 = Math.floor((b[3] + 3) / CELL);
        for (var cx = x0; cx <= x1; cx++) {
          for (var cy = y0; cy <= y1; cy++) {
            var cell = grid[cx + ',' + cy] || (grid[cx + ',' + cy] = []);
            for (var k = 0; k < cell.length; k++) {
              var ri = find(i), rj = find(cell[k]);
              if (ri !== rj && touch(b, boxes[cell[k]])) parent[rj] = ri;
            }
            cell.push(i);
          }
        }
      });
      var groups = {};
      boxes.forEach(function (b, i) {
        var r = find(i);
        var g = groups[r];
        groups[r] = g ? [Math.min(g[0], b[0]), Math.min(g[1], b[1]), Math.max(g[2], b[2]), Math.max(g[3], b[3])] : b.slice();
      });
      return Object.keys(groups).map(function (k) { return groups[k]; });
    };
    // Khung đã gộp lớn ra có thể chạm thêm khung khác → lặp tới khi không gộp được nữa.
    var out = list;
    for (var n = -1; out.length !== n;) { n = out.length; out = pass(out); }
    return out;
  }

  function figureBoxes(lib, ol, view, usedBars) {
    var OPS = lib.OPS;
    var U = lib.Util;
    var ctm = [1, 0, 0, 1, 0, 0];
    var stack = [];
    var imgs = [];
    var paths = [];
    var pw = view[2] - view[0];
    var ph = view[3] - view[1];
    function bbox(pts) {
      var xs = pts.map(function (q) { return q[0]; });
      var ys = pts.map(function (q) { return q[1]; });
      return [Math.min.apply(null, xs), Math.min.apply(null, ys), Math.max.apply(null, xs), Math.max.apply(null, ys)];
    }
    function ok(b) { var w = b[2] - b[0]; var hh = b[3] - b[1]; return isFinite(w) && isFinite(hh) && w * hh < 0.8 * pw * ph; }
    var IMG = [OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintImageXObjectRepeat, OPS.paintInlineImageXObjectGroup, OPS.paintImageMaskXObjectGroup, OPS.paintImageMaskXObjectRepeat];
    var PAINT = [OPS.stroke, OPS.closeStroke, OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke];
    for (var i = 0; i < ol.fnArray.length; i++) {
      var fn = ol.fnArray[i];
      var a = ol.argsArray[i];
      if (fn === OPS.save) stack.push(ctm.slice());
      else if (fn === OPS.restore) { if (stack.length) ctm = stack.pop(); }
      else if (fn === OPS.transform) ctm = U.transform(ctm, a);
      else if (fn === OPS.paintFormXObjectBegin) { stack.push(ctm.slice()); if (a && a[0]) ctm = U.transform(ctm, a[0]); }
      else if (fn === OPS.paintFormXObjectEnd) { if (stack.length) ctm = stack.pop(); }
      else if (IMG.indexOf(fn) >= 0) {
        var ib = bbox([[0, 0], [1, 0], [0, 1], [1, 1]].map(function (q) { return U.applyTransform(q, ctm); }));
        if (ok(ib) && ib[2] - ib[0] >= 10 && ib[3] - ib[1] >= 10) { ib.img = true; imgs.push(ib); }
      } else if (fn === OPS.constructPath && a && a[2] && a[2].length === 4 && PAINT.indexOf(ol.fnArray[i + 1]) >= 0) {
        var mm = a[2]; // [minX, maxX, minY, maxY]
        var pb = bbox([[mm[0], mm[2]], [mm[1], mm[2]], [mm[0], mm[3]], [mm[1], mm[3]]].map(function (q) { return U.applyTransform(q, ctm); }));
        var isFracBar = (usedBars || []).some(function (b) {
          return Math.abs(pb[0] - b.x0) < 1.5 && Math.abs(pb[1] - b.y0) < 1.5 && Math.abs(pb[2] - b.x1) < 1.5 && Math.abs(pb[3] - b.y1) < 1.5;
        });
        if (isFracBar) continue;
        // Bỏ dải nền chạm mép trang (băng tiêu đề, khung trang) trước khi gộp, để không dính vào hình thật.
        var edge = pb[0] <= view[0] + 4 || pb[2] >= view[2] - 4 || pb[3] >= view[3] - 4 || pb[1] <= view[1] + 4;
        if (ok(pb) && !edge && (pb[2] - pb[0] >= 3 || pb[3] - pb[1] >= 3)) paths.push(pb);
      }
    }
    // Gộp các nét kẻ chạm nhau thành một hình (ví dụ: bảng = nhiều đường kẻ).
    paths = mergeBoxes(paths);
    return imgs.concat(paths.filter(function (b) { return b[2] - b[0] >= 30 && b[3] - b[1] >= 15; }));
  }

  /**
   * Gán hình cho câu rồi cắt thành ảnh:
   *  - hình nằm dưới dòng "Câu k" trên cùng trang → thuộc câu k;
   *  - hình ở đầu trang, trước câu đầu tiên của trang → thuộc các câu phía sau (thường là hình dùng chung),
   *    trừ khi câu cuối trang trước nhắc tới hình và giữa chúng không có lời dẫn;
   *  - lời dẫn kiểu "trả lời câu 11–15" → gắn cùng hình cho cả nhóm câu.
   * Trả về mảng (theo thứ tự câu) các tên hình, và bảng tên hình → ảnh.
   */
  function cropFigures(an) {
    var strs = an.lines.map(function (l) { return l.str; });
    var starts = window.QuizFormat.questionStarts(strs);
    var heads = starts.map(function (si) {
      var l = an.lines[si];
      var m = /^\s*(?:câu|bài)?\s*(\d{1,3})/i.exec(l.str);
      return { p: l.p, y: l.y, n: m ? Number(m[1]) : null, si: si };
    });
    var keyAt = { p: Infinity, y: -Infinity };
    if (starts.length) {
      for (var i = starts[starts.length - 1] + 1; i < strs.length; i++) {
        if (window.QuizFormat.isKeyHead ? window.QuizFormat.isKeyHead(strs[i]) : (/^\s*(?:bảng\s+)?(?:đáp\s*án|hướng\s*dẫn\s*(?:giải|chấm)|lời\s*giải|answer\s*key)\b/i.test(strs[i]) && strs[i].length < 60 && !/^\s*đáp\s*án(?:\s*mẫu)?\s*[:：]\s*\S+/i.test(strs[i]))) { keyAt = an.lines[i]; break; }
      }
    }
    function before(a, b) { return a.p < b.p || (a.p === b.p && a.y > b.y); } // a đứng trước b trong tài liệu
    var assign = heads.map(function () { return []; });
    if (!heads.length) return Promise.resolve({ figures: [], images: {} });

    an.pages.forEach(function (pg, pi) {
      pg.figs.forEach(function (b) {
        var pos = { p: pi, y: (b[1] + b[3]) / 2 };
        if (!before(pos, keyAt)) return;                     // nằm trong phần đáp án
        if (before(pos, heads[0])) return;                    // trước câu 1 (tiêu đề, khung họ tên)
        var prevIdx = -1;
        heads.forEach(function (h0, k) { if (before(h0, pos)) prevIdx = k; });
        var target = prevIdx;
        var prev = heads[prevIdx];
        if (prev.p !== pi && prevIdx + 1 < heads.length) {
          // Hình ở đầu trang, trước câu đầu tiên của trang.
          var preText = an.lines.filter(function (l) { return l.p === pi && l.y > b[3]; }).length;
          var prevText = strs.slice(prev.si, prevIdx + 1 < heads.length ? heads[prevIdx + 1].si : strs.length).join(' ');
          var mentions = /hình|ảnh|sơ\s*đồ|biểu\s*đồ|bảng|dưới\s*đây|bên\s*dưới|figure|diagram|picture|below|chart|table/i.test(prevText);
          if (preText || !mentions) target = prevIdx + 1;
        }
        assign[target].push({ p: pi, box: b });
      });
    });

    // Lời dẫn "câu a–b" ngay trước câu đầu nhóm → hình dùng chung cho cả nhóm.
    var share = heads.map(function (h0, k) { return [k]; });
    heads.forEach(function (h0, k) {
      if (!assign[k].length) return;
      var from = k ? heads[k - 1].si + 1 : 0;
      var near = strs.slice(Math.max(from, h0.si - 8), h0.si + 1).join(' ');
      var rg = window.QuizFormat.RANGE.exec(near);
      if (rg && h0.n !== null && Number(rg[1]) === h0.n) {
        var lastN = Number(rg[2]);
        share[k] = heads.map(function (x, j) { return j; }).filter(function (j) { return heads[j].n !== null && heads[j].n >= h0.n && heads[j].n <= lastN; });
      }
    });

    var canvases = {};
    function pageCanvas(pi) {
      if (!canvases[pi]) {
        var pg = an.pages[pi].page;
        var vp = pg.getViewport({ scale: 2 });
        var c = document.createElement('canvas');
        c.width = Math.round(vp.width);
        c.height = Math.round(vp.height);
        var ctx = c.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, c.width, c.height);
        canvases[pi] = pg.render({ canvasContext: ctx, viewport: vp }).promise.then(function () { return { c: c, vp: vp }; });
      }
      return canvases[pi];
    }

    function cropOne(k) {
      var byPage = {};
      assign[k].forEach(function (f) { (byPage[f.p] = byPage[f.p] || []).push(f.box); });
      var parts = Object.keys(byPage).map(Number).sort(function (x, y) { return x - y; }).map(function (pi) {
        var figs = byPage[pi];
        var view = an.pages[pi].page.view;
        var bx = [Math.min.apply(null, figs.map(function (b) { return b[0]; })), Math.min.apply(null, figs.map(function (b) { return b[1]; })),
          Math.max.apply(null, figs.map(function (b) { return b[2]; })), Math.max.apply(null, figs.map(function (b) { return b[3]; }))];
        // Nới rộng để lấy nhãn ghi sát hình, nhưng không lấn vào dòng câu hỏi phía trên / câu kế tiếp phía dưới.
        var ceil = view[3];
        var floor = view[1];
        heads.forEach(function (h0) {
          if (h0.p !== pi) return;
          if (h0.y > bx[3] - 2) ceil = Math.min(ceil, h0.y - 4);
          if (h0.y < bx[1] + 2) floor = Math.max(floor, h0.y + 13);
        });
        an.lines.forEach(function (l) {
          if (l.p === pi && l.y > bx[3] - 2 && l.y < ceil + 4 && l.str.length > 15) ceil = Math.min(ceil, l.y - 4);
        });
        // Chỉ nới về phía có nhãn chữ thật (ví dụ "5 cm" bên phải, "8 cm" bên dưới); không có thì cắt sát hình.
        var rows = an.pages[pi].rows;
        var near = function (fn) { return rows.some(fn); };
        var padT = near(function (r) { return r.y > bx[3] && r.y < bx[3] + 16 && r.x1 > bx[0] && r.x0 < bx[2]; }) ? 14 : 1;
        var padB = near(function (r) { return r.y < bx[1] && r.y > bx[1] - 22 && r.x1 > bx[0] && r.x0 < bx[2]; }) ? 20 : 2;
        var padL = near(function (r) { return r.y > bx[1] - 20 && r.y < bx[3] + 14 && r.x1 <= bx[0] + 2 && r.x1 > bx[0] - 60; }) ? 54 : 2;
        var padR = near(function (r) { return r.y > bx[1] - 20 && r.y < bx[3] + 14 && r.x0 >= bx[2] - 2 && r.x0 < bx[2] + 60; }) ? 54 : 2;
        return { pi: pi, box: [Math.max(view[0], bx[0] - padL), Math.max(floor, bx[1] - padB), Math.min(view[2], bx[2] + padR), Math.min(ceil, bx[3] + padT)] };
      });
      return Promise.all(parts.map(function (pt) {
        return pageCanvas(pt.pi).then(function (pc) {
          var r = pc.vp.convertToViewportRectangle(pt.box);
          var x0 = Math.max(0, Math.floor(Math.min(r[0], r[2])));
          var y0 = Math.max(0, Math.floor(Math.min(r[1], r[3])));
          var x1 = Math.min(pc.c.width, Math.ceil(Math.max(r[0], r[2])));
          var y1 = Math.min(pc.c.height, Math.ceil(Math.max(r[1], r[3])));
          return { c: pc.c, x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
        });
      })).then(function (cuts) {
        var W = Math.max.apply(null, cuts.map(function (c) { return c.w; }));
        var H = cuts.reduce(function (n, c) { return n + c.h + 10; }, -10);
        var scale = Math.min(1, 1400 / W);
        var out = document.createElement('canvas');
        out.width = Math.round(W * scale);
        out.height = Math.round(H * scale);
        var ctx = out.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, out.width, out.height);
        var yy = 0;
        cuts.forEach(function (c) {
          ctx.drawImage(c.c, c.x, c.y, c.w, c.h, 0, yy, c.w * scale, c.h * scale);
          yy += (c.h + 10) * scale;
        });
        return out.toDataURL('image/jpeg', 0.85);
      });
    }

    var figures = [];
    var images = {};
    return Promise.all(heads.map(function (h0, k) {
      if (!assign[k].length) return null;
      return cropOne(k).then(function (url) {
        var key = newImageKey(k);
        images[key] = url;
        share[k].forEach(function (j) { if (!figures[j]) figures[j] = key; });
      });
    })).then(function () { return { figures: figures, images: images }; });
  }

  /* —— Hình trong câu hỏi —— */

  function dataUrlFetcher(url) {
    return function () { return Promise.resolve({ name: 'hinh.jpg', mimeType: url.slice(5, url.indexOf(';')) || 'image/jpeg', data: url.split(',')[1] }); };
  }

  /** Ảnh minh họa dưới câu hỏi; bấm để phóng to. src: {url} (mới, chưa lưu) hoặc {kind, id, key} (đã lưu). */
  function qImageEl(src) {
    if (!src) return null;
    var key = src.url ? 'qimgl:' + src.url.length + ':' + src.url.slice(-40) : 'qimg:' + src.kind + ':' + src.id + ':' + src.key;
    var fetcher = src.url ? dataUrlFetcher(src.url) : function () { return api('qimage', { kind: src.kind, id: src.id, key: src.key }); };
    var wrap = h('button', { type: 'button', class: 'q-img', 'aria-label': 'Phóng to hình', onclick: function () { openViewer('Hình minh họa', key, fetcher); } }, loading('Đang tải hình…'));
    getBlob(key, fetcher).then(function (r) {
      fill(wrap, h('img', { src: blobUrl(r), alt: 'Hình minh họa' }), h('span', { class: 'q-img-zoom' }, '🔍 Phóng to'));
    }, function () { fill(wrap, h('p', { class: 'err small' }, 'Không tải được hình.')); });
    return wrap;
  }

  function flashCardImgEl(quizId, key) {
    if (!key) return null;
    var fetchKey = 'qimg:quiz:' + quizId + ':' + key;
    var fetcher = function () { return api('qimage', { kind: 'quiz', id: quizId, key: key }); };
    var img = h('img', { class: 'flash-card-img', alt: 'Hình minh họa' });
    var wrap = h('div', { class: 'flash-card-img-wrap' }, img);
    getBlob(fetchKey, fetcher).then(function (r) {
      img.src = blobUrl(r);
    }, function () {
      wrap.style.display = 'none';
    });
    return wrap;
  }

  /** Kho hình của trình soạn đề: hình mới (dataURL) + hình đã lưu trên máy chủ. */
  function imageStore(kind, id, savedKeys) {
    var local = {};
    var saved = {};
    (savedKeys || []).forEach(function (k) { saved[k] = 1; });
    return {
      el: function (k) {
        if (!k) return null;
        if (local[k]) return qImageEl({ url: local[k] });
        if (saved[k] && id) return qImageEl({ kind: kind, id: id, key: k });
        return h('p', { class: 'err small' }, 'Thiếu hình "' + k + '" — bấm "Thêm hình" để chọn lại.');
      },
      put: function (k, url) { local[k] = url; },
      newImages: function (questions) {
        var out = [];
        var done = {};
        questions.forEach(function (q) {
          if (q.image && local[q.image] && !done[q.image]) {
            done[q.image] = 1;
            out.push({ key: q.image, mimeType: 'image/jpeg', data: local[q.image].split(',')[1] });
          }
        });
        return out;
      }
    };
  }

  function newImageKey(i) {
    return 'c' + (i + 1) + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  }

  /** Gắn / thay / bỏ dòng [Hình: …] của câu thứ i trong ô soạn đề. */
  function setQuestionImage(src, parsed, i, key) {
    var lines = src.value.split('\n');
    var heads = [];
    lines.forEach(function (l, k) { if (/^\s*câu\s*\d+/i.test(l)) heads.push(k); });
    if (heads.length === parsed.questions.length) {
      var from = heads[i];
      var to = i + 1 < heads.length ? heads[i + 1] : lines.length;
      var body = lines.slice(from + 1, to).filter(function (l) { return !/^\s*\[\s*(?:hình|ảnh|hinh|anh)\b/i.test(l); });
      if (key) body.unshift('[Hình: ' + key + ']');
      src.value = lines.slice(0, from + 1).concat(body, lines.slice(to)).join('\n');
    } else {
      var qs = parsed.questions.map(function (q, k) { var c = Object.assign({}, q); if (k === i) { if (key) c.image = key; else delete c.image; } return c; });
      src.value = window.QuizFormat.toSource(qs);
    }
  }

  /** Ảnh (dataURL/Blob) → JPEG nền trắng, cạnh dài ≤1600px (hình vẽ PNG nền trong suốt không bị đen). */
  function flattenImage(src, cb, fail) {
    var url = typeof src === 'string' ? src : URL.createObjectURL(src);
    var img = new Image();
    img.onload = function () {
      var s = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight, 1));
      var c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * s));
      c.height = Math.max(1, Math.round(img.naturalHeight * s));
      var ctx = c.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      if (url !== src) URL.revokeObjectURL(url);
      cb(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = function () { if (url !== src) URL.revokeObjectURL(url); fail('Không đọc được hình này.'); };
    img.src = url;
  }

  /** Hình do Bảng hình học gửi sang (cùng tên miền nên dùng chung localStorage). */
  function boardImage() {
    try {
      var d = JSON.parse(localStorage.getItem('ttm_hinh_tu_bang') || 'null');
      return d && typeof d.url === 'string' && d.url.indexOf('data:image/') === 0 ? d : null;
    } catch (e) { return null; }
  }

  function agoText(t) {
    var m = Math.round((Date.now() - (t || 0)) / 60000);
    if (m < 1) return 'vừa xong';
    if (m < 60) return m + ' phút trước';
    if (m < 1440) return Math.round(m / 60) + ' giờ trước';
    return Math.round(m / 1440) + ' ngày trước';
  }

  /** Thêm hình cho câu: chọn ảnh từ máy, dùng hình từ Bảng hình học, hoặc dán hình đã chép (≤1600px). */
  function pickQuestionImage(onPicked) {
    var close = null;
    var err = function (m) { toast(m, 'error'); };
    var done = function (url) { if (close) close(); onPicked(url); };
    var fromFile = function () {
      var input = h('input', { type: 'file', accept: 'image/*' });
      input.addEventListener('change', function () {
        var f = input.files[0];
        if (!f) return;
        compressImage(f).then(function (c) {
          var r = new FileReader();
          r.onload = function () { done(String(r.result)); };
          r.readAsDataURL(c);
        }, function (e) { err(e.message); });
      });
      input.click();
    };
    var onPaste = function (e) {
      var items = (e.clipboardData && e.clipboardData.items) || [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].type && items[i].type.indexOf('image/') === 0) {
          e.preventDefault();
          flattenImage(items[i].getAsFile(), done, err);
          return;
        }
      }
    };
    var pasteBtn = function () {
      if (!navigator.clipboard || !navigator.clipboard.read) {
        toast('Máy này không cho đọc bộ nhớ tạm. Nhấn Ctrl+V (⌘V) khi hộp này đang mở để dán hình.', 'error');
        return;
      }
      navigator.clipboard.read().then(function (list) {
        for (var i = 0; i < list.length; i++) {
          for (var j = 0; j < list[i].types.length; j++) {
            if (list[i].types[j].indexOf('image/') === 0) {
              return list[i].getType(list[i].types[j]).then(function (b) { flattenImage(b, done, err); });
            }
          }
        }
        err('Bộ nhớ tạm chưa có hình. Hãy chép hình trước (vd. Bảng hình học → Gửi hình sang đề bài).');
      }, function () { err('Chưa được phép đọc bộ nhớ tạm. Thử nhấn Ctrl+V (⌘V) khi hộp này đang mở.'); });
    };
    var bi = boardImage();
    var body = h('div', { class: 'form' },
      bi ? h('div', { class: 'board-pick' },
        h('img', { src: bi.url, alt: 'Hình từ Bảng hình học' }),
        h('div', null,
          h('b', null, 'Hình từ Bảng hình học'),
          h('p', { class: 'muted' }, 'Gửi ' + agoText(bi.at)),
          h('button', { type: 'button', class: 'btn', onclick: function () { flattenImage(bi.url, done, err); } }, 'Dùng hình này'))) : null,
      h('div', { class: 'row-btns' },
        h('button', { type: 'button', class: 'btn btn-ghost', onclick: fromFile }, '📁 Chọn ảnh từ máy'),
        h('button', { type: 'button', class: 'btn btn-ghost', onclick: pasteBtn }, '📋 Dán hình đã chép')),
      h('p', { class: 'muted small' }, bi ? 'Có thể nhấn Ctrl+V (⌘V) để dán hình.' :
        'Mẹo: trong Bảng hình học chọn Bảng chọn → Gửi hình sang đề bài, rồi quay lại đây. Có thể nhấn Ctrl+V (⌘V) để dán hình.'));
    document.addEventListener('paste', onPaste);
    close = modal('Thêm hình cho câu', body, null, { noFocus: true, onClose: function () { document.removeEventListener('paste', onPaste); } });
  }

  /** Đổi câu thứ i giữa tự luận và trả lời ngắn: thêm / bỏ chữ "tự luận" ở dòng "Câu n (…):". */
  function setQuestionEssay(src, parsed, i, essay) {
    var lines = src.value.split('\n');
    var heads = [];
    lines.forEach(function (l, k) { if (/^\s*câu\s*\d+/i.test(l)) heads.push(k); });
    if (heads.length === parsed.questions.length) {
      var from = heads[i];
      var to = i + 1 < heads.length ? heads[i + 1] : lines.length;
      var m = /^(\s*câu\s*\d+)\s*(?:\(([^)]*)\)|\[([^\]]*)\])?\s*([:.)\-–]?)\s*(.*)$/i.exec(lines[from]);
      var meta = (m[2] || m[3] || '').replace(/(?:tự\s*luận|essay)\s*[,;]?\s*/ig, '').replace(/^[\s,;]+|[\s,;]+$/g, '');
      if (essay) meta = meta ? 'tự luận, ' + meta : 'tự luận';
      lines[from] = m[1] + (meta ? ' (' + meta + ')' : '') + (m[4] || ':') + ' ' + m[5];
      // Câu tự luận không có dòng "Đáp án:" → thêm dòng trống để giáo viên điền đáp án.
      var body = lines.slice(from + 1, to);
      if (!essay && !body.some(function (l) { return /^\s*đáp\s*án(?:\s*mẫu)?\s*[:：]/i.test(l); })) {
        var at = 0;
        body.forEach(function (l, k) { if (l.trim() && !/^\s*(?:giải\s*thích|lời\s*giải|hướng\s*dẫn|gợi\s*ý\s*chấm)/i.test(l) && at === k) at = k + 1; });
        body.splice(at, 0, 'Đáp án: ');
      }
      src.value = lines.slice(0, from + 1).concat(body, lines.slice(to)).join('\n');
    } else {
      var qs = parsed.questions.map(function (q, k) {
        var c = Object.assign({}, q);
        if (k !== i) return c;
        if (essay) {
          c.explain = [(c.answers || []).join(' | '), c.explain].filter(Boolean).join('\n');
          c.type = 'essay';
        } else {
          c.type = 'short';
          c.answers = [];
        }
        return c;
      });
      src.value = window.QuizFormat.toSource(qs);
    }
  }

  /** Nút thêm / đổi / bỏ hình (và đổi loại câu, nếu typeSwitch) dưới mỗi câu trong phần xem trước của trình soạn đề. */
  function imageTools(src, parsed, store, i, onChange, typeSwitch) {
    var q = parsed.questions[i];
    var add = h('button', { type: 'button', class: 'link-btn', onclick: function () {
      pickQuestionImage(function (url) {
        var k = newImageKey(i);
        store.put(k, url);
        setQuestionImage(src, parsed, i, k);
        onChange();
      });
    } }, q.image ? '🖼 Đổi hình' : '🖼 Thêm hình');
    var del = q.image ? h('button', { type: 'button', class: 'link-btn danger-text', onclick: function () { setQuestionImage(src, parsed, i, null); onChange(); } }, 'Bỏ hình') : null;
    var sw = typeSwitch && q.type !== 'mc' && q.type !== 'col' ? h('button', { type: 'button', class: 'link-btn', onclick: function () {
      setQuestionEssay(src, parsed, i, q.type !== 'essay');
      onChange();
    } }, q.type === 'essay' ? '🔢 Đổi thành trả lời ngắn' : '✍️ Đổi thành tự luận') : null;
    return h('div', { class: 'img-tools' }, add, del, sw);
  }

  /** Cắt phân tích PDF thành một đoạn đề (từ dòng fromLine đến toLine). */
  function sliceAnalysis(an, fromLine, toLine) {
    var slicedLines = an.lines.slice(fromLine, toLine);
    if (!slicedLines.length) return { pages: an.pages, lines: [], text: '' };

    var first = slicedLines[0];
    var last = slicedLines[slicedLines.length - 1];
    var next = toLine < an.lines.length ? an.lines[toLine] : null;

    var textParts = [];
    var lastP = -1;
    slicedLines.forEach(function (l) {
      if (lastP !== -1 && l.p !== lastP) {
        textParts.push(window.QuizFormat.PAGE_MARK);
      }
      lastP = l.p;
      textParts.push(l.str);
    });
    var text = textParts.join('\n');

    var pages = an.pages.map(function (pg, pi) {
      var figs = (pg.figs || []).filter(function (b) {
        var ym = (b[1] + b[3]) / 2;
        if (pi < first.p) return false;
        if (pi === first.p && ym > first.y + 10) return false;
        if (next) {
          if (pi > next.p) return false;
          if (pi === next.p && ym <= next.y) return false;
        } else {
          if (pi > last.p) return false;
          if (pi === last.p && ym < last.y - 30) return false;
        }
        return true;
      });
      return { page: pg.page, rows: pg.rows, figs: figs };
    });

    return { pages: pages, lines: slicedLines, text: text };
  }

  /** Hộp "Lấy đề từ PDF": đọc đề (+ đáp án), tự tách câu & phân loại, trả về bản soạn để xem lại. */
  function importPdfDialog(allowEssay, onDone) {
    var de = h('input', { type: 'file', accept: 'application/pdf,.pdf' });
    var key = h('input', { type: 'file', accept: 'application/pdf,.pdf' });
    var keyText = h('textarea', { rows: '3', placeholder: 'Ví dụ: 1.B 2.C 3.A\nCâu 4: 4/5\nCâu 5: 24 cm' });
    var examSelect = h('select', null);
    var examField = field('File có nhiều đề – chọn đề cần lấy', examSelect);
    examField.style.display = 'none';

    var cachedAn = null;
    var cachedKeyText = null;
    var examSecs = [];

    de.addEventListener('change', function () {
      cachedAn = null;
      cachedKeyText = null;
      examSecs = [];
      examSelect.innerHTML = '';
      examField.style.display = 'none';
    });

    modal('Lấy đề từ file PDF', h('div', { class: 'form' },
      h('p', { class: 'muted small' }, 'Hệ thống đọc chữ trong PDF, tự tách từng câu và phân loại: có A, B, C, D → trắc nghiệm; đáp án ngắn → trả lời ngắn' +
        (allowEssay ? '; lời giải dài hoặc nằm trong phần "Tự luận" → tự luận (giáo viên chấm)' : '') + '. Bạn xem lại và sửa trước khi lưu.'),
      field('File đề (PDF)', de),
      examField,
      field('File đáp án (PDF, không bắt buộc)', key, 'Bỏ trống nếu đáp án nằm cuối file đề (sau chữ "ĐÁP ÁN") hoặc ngay dưới từng câu ("Đáp án: B", "Hướng dẫn"). Có thể chọn luôn file đáp án làm file đề.'),
      field('Hoặc dán đáp án', keyText),
      h('p', { class: 'notice' }, 'Hình vẽ, bảng trong đề được tự cắt và gắn vào đúng câu; phân số viết chồng được đổi thành dạng 3/4. File có nhiều đề (ĐỀ SỐ 1, ĐỀ SỐ 2…) sẽ cho chọn đề cần lấy. PDF xuất từ Word đọc tốt nhất. PDF là ảnh scan hoặc dùng phông chữ cũ (.VnTime…) thì máy không đọc được chữ — khi đó hãy dán đề dạng chữ. Biểu thức nhiều tầng (ngoặc lớn, phân số lồng nhau) có thể bị lệch, hãy xem lại phần xem trước.')),
    function (close) {
      var ok = h('button', { class: 'btn' }, 'Đọc đề');

      de.addEventListener('change', function () {
        ok.textContent = 'Đọc đề';
      });
      key.addEventListener('change', function () { cachedKeyText = null; });

      ok.addEventListener('click', function () {
        var f = de.files[0];
        if (!f) return toast('Hãy chọn file đề PDF.', 'error');

        var readDePromise = cachedAn ? Promise.resolve(cachedAn) : pdfAnalyze(f);
        var readKeyPromise = cachedKeyText !== null ? Promise.resolve(cachedKeyText) : (key.files[0] ? pdfText(key.files[0]) : Promise.resolve(''));

        busy(ok, true, 'Đang đọc PDF…');
        Promise.all([readDePromise, readKeyPromise]).then(function (t) {
          var an = t[0];
          cachedAn = an;
          cachedKeyText = t[1];

          if (an.text.replace(/\s/g, '').length < 20) throw new Error('Không đọc được chữ trong file đề (có thể là ảnh scan). Hãy dán đề dạng chữ vào ô soạn đề.');

          if (!examSecs.length) {
            examSecs = window.QuizFormat.examSections(an.lines.map(function (l) { return l.str; }));
            if (examSecs.length >= 2) {
              examSelect.innerHTML = '';
              examSecs.forEach(function (s, idx) {
                examSelect.appendChild(h('option', { value: idx }, s.name));
              });
              var lbl = examField.querySelector('label');
              if (lbl) lbl.textContent = 'File có ' + examSecs.length + ' đề – chọn đề cần lấy';
              examField.style.display = '';
              busy(ok, false);
              ok.textContent = 'Đọc đề đã chọn';
              return;
            }
          }

          var selectedAn = an;
          var examIdx = 0;
          var chosenSec = null;
          if (examSecs.length >= 2) {
            examIdx = Number(examSelect.value || 0);
            chosenSec = examSecs[examIdx];
            var fromLine = chosenSec.start;
            var toLine = examIdx + 1 < examSecs.length ? examSecs[examIdx + 1].start : an.lines.length;
            selectedAn = sliceAnalysis(an, fromLine, toLine);
          }

          ok.textContent = 'Đang cắt hình…';
          return cropFigures(selectedAn).catch(function () { return { figures: [], images: {} }; }).then(function (cf) {
            var figures = cf.figures;
            var images = cf.images;
            var k = (t[1] + '\n' + keyText.value).trim();
            var opts = { figures: figures };
            if (examSecs.length >= 2) {
              opts.exam = examIdx;
              opts.examKeyOnly = true;
              if (chosenSec && chosenSec.num) opts.examNum = chosenSec.num;
            }
            var r = window.QuizFormat.fromText(selectedAn.text, k || null, opts);
            if (!r.count) throw new Error('Không tìm thấy câu hỏi nào. Đề cần đánh số "Câu 1", "Câu 2"… (hoặc "1.", "2.").');
            r.images = images;
            r.figureCount = Object.keys(images).length;
            if (chosenSec) r.examName = chosenSec.name;
            close();
            onDone(r, f);
          });
        }).catch(function (e) { busy(ok, false); toast(e.message || 'Không đọc được file PDF.', 'error'); });
      });
      return [h('button', { class: 'btn btn-ghost', onclick: close }, 'Hủy'), ok];
    });
  }

  /* —— Giáo viên: soạn / sửa bài tập —— */

  function renderAssignmentEditor(courseId, id) {
    fill(app, loading());
    Promise.all([api('course', { courseId: courseId }), id ? api('assignment', { id: id }) : Promise.resolve(null), getCourses()]).then(function (res) {
      drawAssignmentEditor(res[0], res[1]);
    }, function (e) { fill(app, errorBox(e.message, function () { renderAssignmentEditor(courseId, id); })); });
  }

  /**
   * Chọn người nhận bài khi giao bài mới: cả lớp (mặc định) hoặc một số học sinh.
   * value(): null = cả lớp, mảng tên đăng nhập = chỉ những em được chọn. Đã giao rồi thì không đổi được.
   */
  function assignToPicker(students, onChange) {
    var name = 'who-' + Math.random().toString(36).slice(2);
    var allRb = h('input', { type: 'radio', name: name, checked: true });
    var someRb = h('input', { type: 'radio', name: name });
    var boxes = students.map(function (u) {
      var cb = h('input', { type: 'checkbox', value: u.username });
      cb.addEventListener('change', function () { count(); onChange(); });
      return { u: u, cb: cb };
    });
    var countEl = h('span', { class: 'muted small' });
    var list = h('div', { class: 'who-list', hidden: true }, boxes.map(function (b) {
      return h('label', { class: 'check' }, b.cb, b.u.fullName);
    }));
    function picked() { return boxes.filter(function (b) { return b.cb.checked; }).map(function (b) { return b.u.username; }); }
    function count() { countEl.textContent = someRb.checked ? ' · đã chọn ' + picked().length + '/' + boxes.length + ' em' : ''; }
    function sync() { list.hidden = !someRb.checked; count(); onChange(); }
    allRb.addEventListener('change', sync);
    someRb.addEventListener('change', sync);
    if (!students.length) return null;
    return {
      el: h('div', { class: 'field' }, h('span', null, 'Giao cho'),
        h('div', { class: 'who-choice' },
          h('label', { class: 'check' }, allRb, 'Cả lớp'),
          h('label', { class: 'check' }, someRb, 'Chỉ một số học sinh'), countEl),
        list,
        h('p', { class: 'muted small' }, 'Học sinh không được chọn sẽ không thấy bài này. Giao rồi thì không đổi danh sách được.')),
      value: function () { return someRb.checked ? picked() : null; }
    };
  }

  function drawAssignmentEditor(cd, ex) {
    var c = cd.course;
    if (!c.canEdit) return fill(app, errorBox('Bạn không có quyền giao bài cho khóa này.'));
    var a = ex ? ex.assignment : null;
    var br = branchSelect(c, a ? (a.branch || ex.branch) : '');
    var ti = topicInput(cd.topics, a ? a.topic : '');
    var title = h('input', { maxlength: '200', value: a ? a.title : '', placeholder: 'VD: Bài tập về nhà – Chủ đề 4' });
    var instr = h('textarea', { rows: '2', maxlength: '5000', placeholder: 'Lời dặn, ví dụ: Làm hết các câu. Phần tự luận chụp ảnh rõ nét từng câu.' });
    instr.value = a ? a.instructions : '';
    var due = deadlinePicker(a ? a.dueAt : '', function () { dirty = true; });
    // Bài kiểm tra có giờ: giờ mở đề + thời gian làm bài; "hạn nộp" thành giờ đóng đề.
    var examCb = h('input', { type: 'checkbox', checked: !!(a && a.duration) });
    var durIn = h('input', { type: 'number', min: '1', max: '300', step: '1', value: a && a.duration ? String(a.duration) : '40', inputmode: 'numeric' });
    var openPick = deadlinePicker(a ? a.openAt : '', function () { dirty = true; }, {
      label: 'Hẹn giờ mở đề (không chọn = mở ngay)', noteLabel: 'Mở đề', pastNote: 'Thời điểm này đã qua — đề sẽ mở ngay khi giao.' });
    var dueLabelEl = h('span', null, 'Hạn nộp');
    var examBox = h('div', { class: 'exam-box', hidden: !examCb.checked },
      field('Thời gian làm bài (phút)', durIn),
      h('div', { class: 'field' }, h('span', null, 'Giờ mở đề'), openPick.el),
      h('p', { class: 'muted small' }, 'Học sinh bấm Bắt đầu thì đồng hồ chạy; nộp một lần; hết giờ máy tự nộp phần đã làm. Chưa bấm Bắt đầu thì không thấy đề.'));
    function syncExam() {
      examBox.hidden = !examCb.checked;
      dueLabelEl.textContent = examCb.checked ? 'Giờ đóng đề (sau giờ này học sinh không bắt đầu được; không chọn = không đóng)' : 'Hạn nộp';
      due.setLabels(examCb.checked ? 'Có giờ đóng đề' : 'Có hạn nộp', examCb.checked ? 'Đóng đề' : 'Hạn nộp');
      dirty = true;
    }
    examCb.addEventListener('change', syncExam);
    durIn.addEventListener('input', function () { dirty = true; });
    var max = h('input', { type: 'number', min: '1', max: '1000', step: '1', value: a ? String(a.maxScore) : '10' });
    var maxField = field('Thang điểm (khi không có câu hỏi)', max);
    var hiddenCb = h('input', { type: 'checkbox', checked: !!(a && a.hidden) });
    hiddenCb.addEventListener('change', function () { dirty = true; });
    var who = a ? null : assignToPicker(cd.students || [], function () { dirty = true; });
    var file = h('input', { type: 'file' });
    var removeFile = h('input', { type: 'checkbox' });
    var pickedFile = null;
    var fileNote = h('p', { class: 'muted small' });
    var src = h('textarea', { class: 'quiz-src', rows: '16', spellcheck: 'false', placeholder: 'Để trống nếu chỉ cần học sinh chụp ảnh/nộp file cả bài.\n\nHoặc bấm "Lấy đề từ PDF" để hệ thống tự tách câu hỏi, hoặc gõ theo mẫu:\n\n' + window.QuizFormat.SAMPLE_HW });
    src.value = ex ? ex.source || '' : '';
    var status = h('div', { class: 'parse-status' });
    var preview = h('div', { class: 'quiz-preview' });
    var parsed = { questions: [], errors: [] };
    var dirty = false;
    var store = imageStore('assignment', a ? a.id : null, ex && ex.fullQuestions ? ex.fullQuestions.map(function (q) { return q.image; }).filter(Boolean) : []);
    if (br) br.addEventListener('change', function () { dirty = true; });

    function update() {
      var empty = !src.value.trim();
      parsed = empty ? { questions: [], errors: [] } : window.QuizFormat.parse(src.value, { allowEssay: true });
      maxField.hidden = !empty;
      if (empty) {
        fill(status, h('div', { class: 'mode-note' }, h('strong', null, 'Không có câu hỏi: '), 'học sinh chụp ảnh / nộp file cả bài, giáo viên chấm cả bài.'));
        fill(preview);
        return;
      }
      var sm = window.QuizFormat.summary(parsed.questions);
      var parts = [];
      if (sm.mc) parts.push(sm.mc + ' trắc nghiệm');
      if (sm.short) parts.push(sm.short + ' trả lời ngắn');
      if (sm.fill) parts.push(sm.fill + ' điền khuyết');
      if (sm.col) parts.push(sm.col + ' đặt tính');
      if (sm.essay) parts.push(sm.essay + ' tự luận');
      fill(status,
        h('div', { class: 'mode-note' },
          h('strong', null, parsed.questions.length + ' câu: ' + parts.join(' · ')), h('br'),
          'Máy chấm ', h('strong', null, fmtScore(sm.autoPoints) + ' điểm'),
          sm.essay ? [' · giáo viên chấm ', h('strong', null, fmtScore(sm.essayPoints) + ' điểm')] : ' · không cần giáo viên chấm',
          ' · tổng ', h('strong', null, fmtScore(sm.total) + ' điểm'),
          sm.total !== 10 && !parsed.errors.length ? h('button', { class: 'link-btn', onclick: spread }, 'Chia lại cho tổng = 10') : null),
        parsed.errors.length ? h('div', { class: 'errors' }, h('strong', null, 'Cần sửa ' + parsed.errors.length + ' chỗ:'), h('ul', null, parsed.errors.map(function (e) { return h('li', null, e); }))) : null);
      fill(preview, parsed.questions.map(function (x, i) {
        return reviewItem({ type: x.type, text: x.text || '(thiếu nội dung)', options: x.options, points: x.points,
          correctAnswer: x.type === 'mc' ? x.correct : (x.answers || []).join('  |  '), answers: x.answers, explain: x.explain, col: x.col,
          imgEl: store.el(x.image), tools: imageTools(src, parsed, store, i, function () { dirty = true; update(); }, true) }, i, true);
      }));
    }
    function spread() {
      src.value = window.QuizFormat.toSource(window.QuizFormat.spreadPoints(parsed.questions, 10));
      dirty = true;
      update();
    }
    var t = null;
    src.addEventListener('input', function () { dirty = true; clearTimeout(t); t = setTimeout(update, 250); });
    file.addEventListener('change', function () { pickedFile = null; fileNote.textContent = ''; });
    setLeaveGuard(function () { return dirty; }, 'Bài tập chưa được lưu. Rời trang?');

    function importPdf() {
      importPdfDialog(true, function (r, f) {
        if (src.value.trim() && !confirm('Thay nội dung câu hỏi hiện tại bằng đề vừa đọc từ PDF?')) return;
        src.value = r.source;
        Object.keys(r.images || {}).forEach(function (k) { store.put(k, r.images[k]); });
        dirty = true;
        if (!file.files[0]) {
          pickedFile = f;
          fileNote.textContent = 'File đề "' + f.name + '" sẽ được đính kèm để học sinh xem / tải về.';
        }
        if (!title.value.trim()) title.value = f.name.replace(/\.pdf$/i, '') + (r.examName ? ' – ' + r.examName : '');
        update();
        toast('Đã đọc ' + r.count + ' câu' + (r.figureCount ? ', ' + r.figureCount + ' hình' : '') + (r.hasKey ? ', ' + r.keyed + ' câu có đáp án' : ', chưa thấy đáp án') + '. Hãy kiểm tra lại phần xem trước.', r.keyed === r.count ? 'success' : '');
        if (r.guessed > 0) {
          setTimeout(function () { toast(r.guessed + ' câu điền khuyết: máy đoán đáp án, hãy kiểm tra.'); }, 1500);
        }
      });
    }

    var saveBtn = h('button', { class: 'btn btn-lg' }, a ? 'Lưu thay đổi' : 'Giao bài');
    saveBtn.addEventListener('click', function () {
      update();
      if (!title.value.trim()) return toast('Vui lòng nhập tên bài tập.', 'error');
      if (parsed.errors.length) return toast('Phần câu hỏi còn lỗi, xem danh sách phía trên phần xem trước.', 'error');
      var f = file.files[0] || pickedFile;
      if (f && f.size > MAX_BYTES) return toast('File đề quá lớn (tối đa 20 MB).', 'error');
      var mins = Math.round(Number(durIn.value));
      if (examCb.checked && !(mins >= 1 && mins <= 300)) return toast('Thời gian làm bài phải từ 1 đến 300 phút.', 'error');
      if (examCb.checked && openPick.value() && due.value() && new Date(due.value()) <= new Date(openPick.value())) return toast('Giờ đóng đề phải sau giờ mở đề.', 'error');
      if (who && who.value() && !who.value().length) return toast('Hãy chọn ít nhất một học sinh để giao bài.', 'error');
      var params = {
        courseId: c.id, id: a ? a.id : undefined, title: title.value.trim(), topic: ti[0].value.trim(),
        branch: br ? br.value : '',
        instructions: instr.value.trim(), maxScore: max.value,
        dueAt: due.value(),
        duration: examCb.checked ? mins : 0,
        openAt: examCb.checked ? openPick.value() : '',
        hidden: hiddenCb.checked,
        assignedTo: who ? who.value() : undefined,
        removeFile: removeFile.checked,
        questions: parsed.questions, source: parsed.questions.length ? src.value : '',
        newImages: store.newImages(parsed.questions)
      };
      busy(saveBtn, true, f ? 'Đang tải file đề…' : 'Đang lưu…');
      (f ? readBase64(f).then(function (data) { return Object.assign(params, { data: data, fileName: f.name, mimeType: f.type || 'application/pdf' }); }) : Promise.resolve(params))
        .then(function (p) { return api(a ? 'updateAssignment' : 'createAssignment', p); })
        .then(function (r) {
          dirty = false;
          leaveGuard = null;
          coursesCache = null;
          delete viewCache['course:' + c.id];
          if (br) setActiveBranch(c.id, br.value);
          var msg = a ? 'Đã lưu bài tập.' : hiddenCb.checked ? 'Đã đăng bài, chưa mở cho học sinh.' : who && who.value() ? 'Đã giao bài cho ' + who.value().length + ' học sinh.' : 'Đã giao bài.';
          if (r.regraded || r.skippedReturned) {
            var parts = [];
            if (r.regraded) parts.push('Đã chấm lại ' + r.regraded + ' bài theo đáp án mới.');
            if (r.skippedReturned) parts.push(r.skippedReturned + ' bài đã chốt điểm không thay đổi.');
            msg = parts.join(' ');
          }
          toast(msg, 'success');
          go('#/bai/' + r.assignment.id);
        }, function (err) { busy(saveBtn, false); toast(err.message, 'error'); });
    });

    fill(app,
      h('a', { href: a ? '#/bai/' + a.id : '#/khoa/' + encodeURIComponent(c.id), class: 'back' }, '← ' + (a ? a.title : c.name + ' · ' + c.grade)),
      h('div', { class: 'page-head' }, h('h1', null, a ? 'Sửa bài tập' : 'Giao bài tập mới'), h('p', { class: 'muted' }, c.name + ' · ' + c.grade)),
      h('div', { class: 'panel form' },
        h('div', { class: 'row' + (br ? '' : ' two') }, field('Tên bài tập', title), br ? field('Nhánh', br) : null, field('Chủ đề (không bắt buộc)', ti)),
        field('Lời dặn', instr),
        h('label', { class: 'check' }, examCb, '⏱ Bài kiểm tra có giờ (giờ mở đề + thời gian làm bài, nộp một lần)'),
        examBox,
        h('div', { class: 'field' }, dueLabelEl, due.el),
        who ? who.el : null,
        h('label', { class: 'check' }, hiddenCb, '🔒 Chưa mở cho học sinh (thầy cô bấm "Mở bài" trên trang bài tập khi muốn cho làm)'),
        maxField,
        field(a && a.file ? 'File đề (đang có: ' + a.file.name + ') — chọn file khác để thay' : 'File đề (PDF/Word/ảnh) cho học sinh xem và tải về', file),
        fileNote,
        a && a.file ? h('label', { class: 'check' }, removeFile, 'Bỏ file đề hiện tại') : null),
      h('div', { class: 'editor' },
        h('div', { class: 'editor-col' },
          h('div', { class: 'editor-head' },
            h('h2', null, 'Câu hỏi'),
            h('div', { class: 'add-bar' },
              h('button', { class: 'btn btn-sm', onclick: importPdf }, '📄 Lấy đề từ PDF'),
              h('button', { class: 'btn btn-sm btn-ghost', onclick: function () { formatHelp(true, src, function () { dirty = true; update(); }); } }, 'Xem mẫu'))),
          src),
        h('div', { class: 'editor-col' },
          h('div', { class: 'editor-head' }, h('h2', null, 'Học sinh sẽ thấy')),
          status, preview)),
      h('div', { class: 'actions-end sticky-save' }, saveBtn));
    update();
    if (examCb.checked) { syncExam(); dirty = false; }
  }

  /** Hướng dẫn mẫu soạn đề (dùng chung cho bài tập và luyện tập). */
  function formatHelp(allowEssay, src, onInsert) {
    var sample = allowEssay ? window.QuizFormat.SAMPLE_HW : window.QuizFormat.SAMPLE;
    modal('Cách viết đề', h('div', null,
      h('ul', { class: 'help' },
        h('li', null, 'Mỗi câu bắt đầu bằng ', h('code', null, 'Câu 1:'), ', ', h('code', null, 'Câu 2:'), '… Điểm của câu ghi trong ngoặc: ', h('code', null, 'Câu 1 (2 điểm):'), ' (không ghi = 1 điểm).'),
        h('li', null, h('strong', null, 'Trắc nghiệm'), ' (máy chấm): mỗi lựa chọn ', h('code', null, 'A.'), ' ', h('code', null, 'B.'), '… có thể cùng một dòng; thêm ', h('code', null, '*'), ' trước đáp án đúng (', h('code', null, '*B. 5'), ') hoặc viết ', h('code', null, 'Đáp án: B'), '.'),
        h('li', null, h('strong', null, 'Trả lời ngắn'), ' (máy chấm): không có A, B, C; viết ', h('code', null, 'Đáp án: 26'), '. Nhiều cách viết đúng ngăn bằng ', h('code', null, '|'), '. Máy bỏ qua chữ hoa/thường, dấu cách, coi 0,75 = 0.75.'),
        allowEssay ? h('li', null, h('strong', null, 'Tự luận'), ' (giáo viên chấm): ', h('code', null, 'Câu 3 (tự luận, 4 điểm):'), '; có thể thêm ', h('code', null, 'Hướng dẫn chấm: …'), '. Học sinh gõ bài và/hoặc chụp ảnh lời giải riêng cho câu này.') : null,
        h('li', null, 'Lời giải (không bắt buộc): dòng ', h('code', null, 'Giải thích: …'), ' — học sinh xem sau khi bài được chấm và đã hết hạn nộp.')),
      h('pre', { class: 'cred' }, sample)), function (close) {
      return [h('button', { class: 'btn btn-ghost', onclick: close }, 'Đóng'),
        h('button', { class: 'btn', onclick: function () {
          src.value = (src.value.trim() ? src.value.trim() + '\n\n' : '') + sample;
          close();
          onInsert();
        } }, 'Chèn mẫu vào đề')];
    });
  }

  function renderAssignment(id) {
    var key = 'bai:' + id;
    if (!viewCache[key]) fill(app, loading());
    showCached(key, function () { return loadItem('bai', id); }, function (d) {
      // Bài kiểm tra có giờ phụ thuộc giờ hiện tại → không dùng lại bản nhớ đệm lần sau.
      if (d.exam || d.liveExam) delete viewCache[key];
      if (d.canEdit) drawAssignmentTeacher(d); else drawAssignmentStudent(d);
    }, function (e) {
      fill(app, h('a', { href: '#/', class: 'back' }, '← Trang chủ'), errorBox(e.message, function () { renderAssignment(id); }));
    }, viewBusy);
  }

  function assignmentHeader(d, extra) {
    var a = d.assignment;
    var br = a.branch || d.branch || '';
    var fetcher = function () { return api('assignmentFile', { id: a.id }); };
    var info = ['Thang điểm ' + fmtScore(a.maxScore)];
    if (d.questions && d.questions.length) {
      var ess = d.questions.filter(function (x) { return x.type === 'essay'; }).length;
      info.push(d.questions.length + ' câu' + (ess ? ' (' + ess + ' tự luận)' : ' · máy chấm, thầy cô chốt điểm'));
    } else if (a.duration && a.questionCount) {
      info.push(a.questionCount + ' câu');
    }
    info.push('Giao bởi ' + a.createdBy);
    return [
      h('a', { href: '#/khoa/' + encodeURIComponent(d.course.id), class: 'back', onclick: br ? function () { setActiveBranch(d.course.id, br); } : null },
        '← ' + (br ? br + ' · ' : '') + d.course.name + ' · ' + d.course.grade),
      h('div', { class: 'page-head course-head', style: '--c:' + courseColor(d.course.id) },
        h('span', { class: 'tag' }, [br, a.topic].filter(Boolean).join(' · ') || 'Bài tập về nhà'),
        h('h1', null, a.title),
        h('p', { class: 'head-meta' },
          a.duration ? h('span', { class: 'pill p-blue' }, '⏱ Kiểm tra ' + a.duration + ' phút') : null,
          a.duration && a.openAt ? h('span', { class: 'due' }, 'Mở đề ' + fmtDateTime(a.openAt)) : null,
          a.duration && !a.dueAt ? null : dueBadge(a.dueAt, d.canEdit || (d.submission && d.submission.status !== 'todo'), a.duration ? 'Đóng đề ' : null),
          !a.duration && !d.canEdit && !(d.submission && d.submission.status === 'returned') ? countdownEl(a.dueAt) : null,
          h('span', { class: 'muted small' }, info.join(' · '))),
        extra || null),
      (a.instructions || a.file) ? h('div', { class: 'panel' },
        a.instructions ? h('p', { class: 'prewrap' }, a.instructions) : null,
        a.file ? h('div', { class: 'file-row' },
          h('span', { class: 'kind sm ' + fileKind(a.file.mimeType, a.file.name)[1] }, fileKind(a.file.mimeType, a.file.name)[0]),
          h('span', { class: 'file-name' }, a.file.name),
          fileButtons(a.title, a.file, 'asg:' + a.id + ':' + a.file.size + ':' + a.file.name, fetcher)) : null) : null
    ];
  }

  /* —— Học sinh: nộp bài —— */

  /** Chênh lệch giờ máy chủ − giờ máy này (ms), tính từ lúc tải bài; dùng cho đồng hồ bài kiểm tra có giờ. */
  function examOffset(d) { return d.exam && d.exam.now ? d.exam.now - (d.fetchedAt || Date.now()) : 0; }

  /** Đồng hồ đếm ngược tới mốc `target` (ms, giờ máy chủ); gọi onZero một lần khi về 0. */
  function examClock(target, off, onZero, cls) {
    var el = h('span', { class: 'exam-clock' + (cls ? ' ' + cls : '') });
    var timer = null;
    var fired = false;
    function tick() {
      if (timer && !el.isConnected) { clearInterval(timer); return; }
      var left = target - (Date.now() + off);
      if (left <= 0) {
        el.textContent = '00:00';
        if (!fired) { fired = true; clearInterval(timer); if (onZero) onZero(); }
        return;
      }
      el.textContent = fmtLeft(left);
      el.classList.toggle('soon', left < 5 * 60000);
    }
    tick();
    timer = setInterval(tick, 1000);
    return el;
  }

  /** Bài kiểm tra có giờ — giữ trật tự khi đang làm: ghi nhận lúc em rời trang (chuyển tab, thoát trình duyệt) cho thầy cô xem,
   *  chặn sao chép / dán / chuột phải, và nút vào toàn màn hình (chỉ hiện nếu máy hỗ trợ). Không chặn cứng, không phạt tự động. */
  function examGuard(a, form, warn) {
    var away = 0;       // lúc bắt đầu rời trang (0 = đang ở trang)
    var count = 0;      // số lần rời trong lần mở trang này
    var warnTimer = null;
    function alive() { return document.body.contains(form); }
    function leave() {
      if (away || !alive()) return;
      away = Date.now();
      count++;
      apiBeacon('examLeave', { assignmentId: a.id, n: 1, secs: 0 });
    }
    function back() {
      if (!away) return;
      var secs = Math.round((Date.now() - away) / 1000);
      away = 0;
      if (!alive()) return;
      api('examLeave', { assignmentId: a.id, n: 0, secs: secs }).then(null, function () {});
      warn.textContent = '⚠️ Em vừa rời khỏi trang bài làm (lần ' + count + '). Thầy cô xem được số lần và thời gian em rời trang. Hãy ở yên trên trang này đến khi nộp bài.';
      warn.style.display = 'block';
      clearTimeout(warnTimer);
      warnTimer = setTimeout(function () { warn.style.display = 'none'; }, 20000);
    }
    function onVis() { if (document.hidden) leave(); else if (!document.hasFocus || document.hasFocus()) back(); }
    function onBlur() { leave(); }
    function onFocus() { if (!document.hidden) back(); }
    function block(e) {
      if (!alive()) return;
      if (e.type === 'paste' && e.clipboardData && e.clipboardData.files && e.clipboardData.files.length) return;
      e.preventDefault();
      if (e.type === 'paste') toast('Bài kiểm tra không cho dán nội dung.', 'error');
    }
    function cleanup() {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      ['copy', 'cut', 'paste', 'contextmenu', 'dragstart'].forEach(function (t) { document.removeEventListener(t, block); });
      if (!document.querySelector('.exam-lock')) document.body.classList.remove('exam-on');
    }
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    ['copy', 'cut', 'paste', 'contextmenu', 'dragstart'].forEach(function (t) { document.addEventListener(t, block); });
    var watch = setInterval(function () { if (!alive()) { clearInterval(watch); cleanup(); } }, 2000);
    form.classList.add('exam-lock');
    document.body.classList.add('exam-on'); // ẩn bong bóng chat khi đang kiểm tra
    var de = document.documentElement;
    var canFs = !!(de.requestFullscreen || de.webkitRequestFullscreen);
    if (!canFs) return null;
    var btn = h('button', { type: 'button', class: 'btn btn-sm btn-ghost exam-fs' }, '⛶ Toàn màn hình');
    btn.addEventListener('click', function () {
      var fs = document.fullscreenElement || document.webkitFullscreenElement;
      try {
        if (fs) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); }
        else { (de.requestFullscreen || de.webkitRequestFullscreen).call(de); }
      } catch (e) { /* bỏ qua */ }
    });
    return btn;
  }

  /** Bài kiểm tra có giờ — màn chờ trước khi làm: chưa đến giờ mở · bấm Bắt đầu · đã hết giờ · đã đóng đề. */
  function examGate(d) {
    var a = d.assignment;
    var ex = d.exam;
    var off = examOffset(d);
    var reload = function () { delete viewCache['bai:' + a.id]; renderAssignment(a.id); };
    var facts = h('ul', { class: 'exam-facts' },
      h('li', null, '⏱ Thời gian làm bài: ', h('strong', null, ex.duration + ' phút')),
      ex.openAt ? h('li', null, '🕒 Mở đề lúc: ', h('strong', null, fmtDateTime(ex.openAt))) : null,
      ex.closeAt ? h('li', null, '🔒 Đóng đề lúc: ', h('strong', null, fmtDateTime(ex.closeAt)), ' (sau giờ này em không bắt đầu được)') : null,
      a.questionCount ? h('li', null, '📝 Số câu: ', h('strong', null, String(a.questionCount))) : null);
    if (ex.state === 'before') {
      var openMs = ex.openAt ? new Date(ex.openAt).getTime() : 0;
      return h('div', { class: 'panel exam-panel' },
        h('h2', null, 'Bài kiểm tra chưa mở'), facts,
        h('p', null, 'Còn ', examClock(openMs, off, reload, 'big'), ' nữa đến giờ mở đề.'),
        h('p', { class: 'muted small' }, 'Trang sẽ tự mở khi đến giờ. Em chưa xem được đề.'));
    }
    if (ex.state === 'ready') {
      var go = h('button', { class: 'btn btn-lg' }, '▶ Bắt đầu làm bài');
      go.addEventListener('click', function () {
        modal('Bắt đầu làm bài?', h('div', null,
          h('p', null, 'Đồng hồ ', h('strong', null, ex.duration + ' phút'), ' chạy ngay khi em bấm Bắt đầu và không dừng lại được, kể cả khi em thoát trang.'),
          h('p', null, 'Bài chỉ được nộp một lần. Hết giờ hệ thống tự nộp phần em đã làm.')), function (close) {
          var ok = h('button', { class: 'btn' }, 'Bắt đầu');
          ok.addEventListener('click', function () {
            busy(ok, true, 'Đang mở đề…');
            api('startExam', { assignmentId: a.id }).then(function () { close(); reload(); }, function (e) { busy(ok, false); toast(e.message, 'error'); });
          });
          return [h('button', { class: 'btn btn-ghost', onclick: close }, 'Chưa, em chờ thêm'), ok];
        });
      });
      return h('div', { class: 'panel exam-panel' },
        h('h2', null, 'Bài kiểm tra đã mở'), facts,
        h('ul', { class: 'exam-facts' },
          h('li', null, 'Chuẩn bị giấy nháp, bút. Câu tự luận em gõ lời giải hoặc chụp ảnh bài làm.'),
          h('li', null, 'Bài tự lưu nháp khi em làm; hết giờ hệ thống tự nộp.')),
        h('div', { class: 'actions-end' }, go));
    }
    if (ex.state === 'ended') {
      return h('div', { class: 'panel exam-panel' }, h('h2', null, 'Đã hết giờ làm bài'), facts,
        h('p', null, 'Em chưa nộp bài trong thời gian quy định. Hãy nhắn thầy cô nếu cần hỗ trợ.'));
    }
    return h('div', { class: 'panel exam-panel' }, h('h2', null, 'Đề kiểm tra đã đóng'), facts,
      h('p', null, 'Em chưa bắt đầu làm bài trước giờ đóng đề. Hãy nhắn thầy cô nếu cần hỗ trợ.'));
  }


  function drawAssignmentStudent(d) {
    var a = d.assignment;
    var s = d.submission;
    var hasQ = d.questions && d.questions.length;
    var box = h('div');
    fill(app, assignmentHeader(d), box);

    if (!d.canSubmit) {
      fill(box, h('div', { class: 'panel muted' }, 'Chỉ học sinh của khóa này mới nộp bài được.'));
      return;
    }
    if (d.exam && d.exam.state !== 'running' && d.exam.state !== 'free' && d.exam.state !== 'done') {
      fill(box, examGate(d));
      return;
    }
    if (!s) {
      // Chưa nộp: hỏi máy chủ bản nháp (làm dở trên máy khác vẫn mở được) rồi mới vẽ bài.
      var drawForm = function (sd) { fill(box, hasQ ? questionForm(d, null, sd) : submitForm(d, null, sd)); };
      if (Object.prototype.hasOwnProperty.call(serverDrafts, a.id)) return drawForm(serverDrafts[a.id]);
      fill(box, loading('Đang mở bài em làm dở…'));
      var seq = routeSeq;
      api('getDraft', { assignmentId: a.id }).then(function (r) {
        serverDrafts[a.id] = r.draft || null;
        return r.draft || null;
      }, function () { return null; }).then(function (sd) { if (seq === routeSeq) drawForm(sd); });
      return;
    }

    var graded = s.status === 'returned';
    var reopened = s.status === 'reopened';
    var dueMs = a.dueAt && !d.exam ? new Date(a.dueAt).getTime() : 0;
    // Chưa chốt điểm thì sửa / nộp bổ sung được, kể cả sau hạn (máy chủ ghi là nộp muộn).
    // Bài kiểm tra có giờ: nộp một lần (trừ khi thầy cô cho nộp lại).
    var canRedo = !graded && !(d.exam && d.exam.state === 'done');
    var pastDue = !!dueMs && Date.now() > dueMs && !reopened;
    var card = h('div', { class: 'panel status-card ' + (graded ? 'graded' : 'waiting') },
      graded
        ? h('div', { class: 'score-big' }, h('span', null, fmtScore(s.score)), h('small', null, '/' + fmtScore(a.maxScore)))
        : h('div', { class: 'status-icon' }, '✓'),
      h('div', { class: 'status-main' },
        h('h3', null, graded ? (s.gradedBy === 'Máy chấm tự động' ? 'Đã chấm tự động' : 'Đã chấm bài')
          : reopened ? 'Thầy cô đã cho em sửa và nộp lại bài' : d.exam ? 'Đã nộp bài kiểm tra, chờ thầy cô chấm' : 'Đã nộp bài, chờ thầy cô chốt điểm'),
        h('p', { class: 'muted small' }, 'Nộp lúc ' + fmtDateTime(s.submittedAt) + (s.late ? ' · nộp muộn' : '') +
          (graded ? ' · ' + s.gradedBy : '')),
        hasQ && graded && !d.reveal ? h('p', { class: 'muted small' }, a.dueAt ? 'Đáp án và lời giải sẽ hiện sau hạn nộp.' : 'Đáp án và lời giải sẽ hiện sau khi cả lớp được chấm bài.') : null,
        !graded ? h('p', { class: 'muted small' }, (hasQ ? 'Điểm và kết quả từng câu' : 'Điểm') + ' sẽ hiện khi thầy cô chốt điểm.') : null,
        canRedo && !reopened && dueMs && !pastDue ? h('p', { class: 'muted small' }, 'Em vẫn được sửa và nộp lại đến ' + fmtDateTime(a.dueAt) + '. Thầy cô chấm bài em nộp sau cùng.') : null,
        canRedo && !dueMs ? h('p', { class: 'muted small' }, 'Em vẫn được sửa và nộp lại cho đến khi thầy cô chốt điểm.') : null,
        pastDue ? h('p', { class: 'muted small' }, 'Đã hết hạn nộp, nhưng thầy cô chưa chốt điểm nên em vẫn nộp bổ sung được (bài sẽ ghi là nộp muộn).') : null,
        s.feedback ? h('div', { class: 'feedback' }, h('strong', null, 'Nhận xét của giáo viên'), h('p', { class: 'prewrap' }, s.feedback)) : null));

    var general = s.files.filter(function (f) { return f.q === null || f.q === undefined; });
    fill(box,
      card,
      h('h2', { class: 'section-title' }, 'Bài em đã nộp'),
      hasQ ? h('div', { class: 'review' }, d.review.map(function (r, i) { return hwReviewItem(r, i, s, graded, a.id); })) : null,
      s.text ? h('div', { class: 'panel prewrap' }, hasQ ? h('strong', null, 'Lời nhắn: ') : null, s.text) : null,
      general.length ? h('div', { class: 'file-grid' }, general.map(function (f) { return submissionFileTile(s, f); })) : null,
      canRedo ? h('div', { class: 'actions-end' },
        h('button', { class: reopened ? 'btn' : 'btn btn-ghost', onclick: function () { fill(box, hasQ ? questionForm(d, s) : submitForm(d, s)); } }, pastDue ? 'Nộp bổ sung' : 'Sửa / nộp lại')) : null);
  }

  /** Xem lại một câu của bài tập đã nộp (phía học sinh). */
  function hwReviewItem(r, i, s, graded, aid) {
    var head = h('div', { class: 'review-head' },
      h('span', { class: 'q-num' }, 'Câu ' + (i + 1) + ' · ' + TYPE_LABEL[r.type] + ' · ' + fmtScore(r.points) + ' điểm'),
      !graded ? h('span', { class: 'pill p-wait' }, 'Đã nộp')
        : r.earned === null ? h('span', { class: 'pill p-wait' }, 'Chờ chấm')
          : h('span', { class: 'pill ' + (r.earned >= r.points ? 'p-done' : r.earned > 0 ? 'p-wait' : 'p-bad') }, fmtScore(r.earned) + '/' + fmtScore(r.points) + ' điểm'));
    var body;
    var qText;
    if (r.type === 'mc') {
      qText = h('p', { class: 'q-text prewrap' }, mathNodes(r.text));
      body = h('div', { class: 'options review-opts' }, r.options.map(function (o, k) {
        var cls = 'option static';
        if (graded && r.correctAnswer === k) cls += ' correct';
        if (r.answer === k) cls += graded ? (r.correct ? ' correct' : ' wrong') : ' picked';
        return h('div', { class: cls }, h('span', { class: 'opt-letter' }, String.fromCharCode(65 + k)), h('span', { class: 'opt-text' }, mathNodes(o)),
          r.answer === k ? h('span', { class: 'opt-you' }, 'Em chọn') : null);
      }));
    } else if (r.type === 'short') {
      qText = h('p', { class: 'q-text prewrap' }, mathNodes(r.text));
      body = [h('p', null, 'Em trả lời: ', h('strong', { class: graded ? (r.correct ? 'ok' : 'err') : '' }, r.answer == null || r.answer === '' ? '(bỏ trống)' : mathNodes(r.answer))),
        graded && !r.correct && r.correctAnswer != null ? h('p', null, 'Đáp án đúng: ', h('strong', { class: 'ok' }, mathNodes(r.correctAnswer))) : null];
    } else if (r.type === 'fill') {
      var tooltips = r.blanks ? r.blanks.map(function (ok, k) { return 'Ô ' + (k + 1) + ': ' + (ok ? 'Đúng' : 'Sai'); }) : null;
      qText = h('div', { class: 'q-text prewrap fill-wrap' }, fillNodes(r.text, r.answer || [], {
        static: true,
        blanks: graded ? r.blanks : null,
        correctAnswers: graded && r.correctAnswer ? r.correctAnswer : null,
        tooltips: tooltips
      }));
      body = null;
    } else if (r.type === 'col') {
      qText = h('p', { class: 'q-text prewrap' }, mathNodes(r.text));
      body = colGrid(r.col, r.answer || [], { static: true, rowsOk: graded ? r.rowsOk : null, correct: graded ? r.correctAnswer : null });
    } else {
      qText = h('p', { class: 'q-text prewrap' }, mathNodes(r.text));
      var photos = s.files.filter(function (f) { return f.q === i; });
      body = [r.answer ? h('div', { class: 'essay-answer prewrap' }, mathNodes(r.answer)) : null,
        photos.length ? h('div', { class: 'file-grid' }, photos.map(function (f) { return submissionFileTile(s, f); })) : null,
        !r.answer && !photos.length ? h('p', { class: 'muted' }, '(bỏ trống)') : null];
    }
    var cls = 'panel review-item' + (graded && r.type !== 'essay' ? (r.correct ? ' is-ok' : ' is-bad') : '');
    return h('div', { class: cls }, head, qText,
      r.image ? qImageEl({ kind: 'assignment', id: aid, key: r.image }) : null, body,
      r.explain ? h('div', { class: 'explain' }, h('strong', null, (r.type === 'essay' ? 'Lời giải / hướng dẫn: ' : 'Lời giải: ')), h('span', { class: 'prewrap' }, mathNodes(r.explain))) : null);
  }

  /** Ô chụp / chọn ảnh dùng cho một câu tự luận (q) hoặc cả bài (q = null). */
  /** Hàng nút gõ nhanh ký hiệu (², ³, ×, π) cho ô trả lời: iPad/điện thoại không gõ được số mũ. */
  function symbolKeys(input) {
    return h('div', { class: 'sym-keys' }, ['²', '³', '×', 'π'].map(function (ch) {
      var b = h('button', { type: 'button', class: 'chip-btn', 'aria-label': 'Gõ ' + ch }, ch);
      // Giữ con trỏ trong ô trả lời (bấm nút không làm ô mất chọn)
      b.addEventListener('mousedown', function (e) { e.preventDefault(); });
      b.addEventListener('click', function () {
        var inp = typeof input === 'function' ? input() : input;
        if (!inp) return;
        var v = inp.value;
        var a = typeof inp.selectionStart === 'number' ? inp.selectionStart : v.length;
        var z = typeof inp.selectionEnd === 'number' ? inp.selectionEnd : a;
        inp.value = v.slice(0, a) + ch + v.slice(z);
        inp.focus();
        try { inp.setSelectionRange(a + ch.length, a + ch.length); } catch (e) { /* bỏ qua */ }
        var ev;
        try { ev = new Event('input'); } catch (e) { ev = document.createEvent('Event'); ev.initEvent('input', true, true); }
        inp.dispatchEvent(ev);
      });
      return b;
    }));
  }

  function photoPicker(s, q, state, onChange) {
    var grid = h('div', { class: 'file-grid' });
    var pick = h('input', { type: 'file', multiple: true, accept: 'image/*,application/pdf', hidden: true });
    var cam = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true });
    function total() { return state.kept.length + state.picked.length; }
    function onPick(e) {
      var add = function (f) {
        if (total() >= MAX_FILES) return toast('Tối đa ' + MAX_FILES + ' ảnh/file cho cả bài.', 'error');
        state.picked.push({ file: f, q: q, url: /^image\//.test(f.type) ? URL.createObjectURL(f) : null });
        draw();
      };
      Array.prototype.forEach.call(e.target.files, function (f) {
        // Ảnh HEIC đổi sang JPG ngay khi chọn: xem trước được, và biết ngay nếu máy không đọc được.
        if (isHeic(f)) compressImage(f).then(add, function (err) { toast(err.message, 'error'); });
        else add(f);
      });
      e.target.value = '';
      draw();
    }
    pick.addEventListener('change', onPick);
    cam.addEventListener('change', onPick);
    function draw() {
      var tiles = [];
      state.kept.forEach(function (f) {
        if ((f.q === undefined ? null : f.q) !== q) return;
        var t = submissionFileTile(s, f);
        t.appendChild(h('button', { class: 'tile-x', 'aria-label': 'Bỏ ảnh', onclick: function () { state.kept.splice(state.kept.indexOf(f), 1); draw(); } }, '×'));
        tiles.push(t);
      });
      state.picked.forEach(function (p) {
        if (p.q !== q) return;
        var k = fileKind(p.file.type, p.file.name);
        tiles.push(h('div', { class: 'tile new' },
          h('div', { class: 'tile-thumb' }, p.url ? h('img', { src: p.url, alt: p.file.name }) : h('span', { class: 'kind ' + k[1] }, k[0])),
          h('div', { class: 'tile-name', title: p.file.name }, p.file.name),
          h('span', { class: 'tile-badge' }, 'Mới'),
          h('button', { class: 'tile-x', 'aria-label': 'Bỏ ảnh', onclick: function () { if (p.url) URL.revokeObjectURL(p.url); state.picked.splice(state.picked.indexOf(p), 1); draw(); } }, '×')));
      });
      fill(grid, tiles);
      grid.hidden = !tiles.length;
      if (onChange && ready) onChange();
    }
    var ready = false;
    draw();
    ready = true;
    var el = h('div', { class: 'photo-picker' },
      h('div', { class: 'drop-actions start' },
        h('button', { type: 'button', class: 'btn btn-sm', onclick: function () { cam.click(); } }, '📷 Chụp ảnh'),
        h('button', { type: 'button', class: 'btn btn-sm btn-ghost', onclick: function () { pick.click(); } }, 'Chọn ảnh / file')),
      grid, pick, cam);
    // Vẽ lại sau khi ảnh đã lưu lên máy chủ: không tính là em vừa sửa bài.
    el.redraw = function () { ready = false; draw(); ready = true; };
    return el;
  }

  /* —— Nháp trên máy chủ (bài chưa nộp): đổi máy vẫn làm tiếp được —— */

  var serverDrafts = {}; // id bài → bản nháp máy chủ đã tải trong lần mở trang này (null = chưa có)
  var DRAFT_IDLE = 15000; // tự lưu sau 15 giây ngừng sửa…
  var DRAFT_MAX = 60000;  // …hoặc tối đa 60 giây khi sửa liên tục

  function draftFileKey(f) { return 'draft:' + f.aid + ':' + f.id; }
  function markDraftFiles(aid, files) {
    return (files || []).map(function (f) { var c = Object.assign({}, f); c.draft = true; c.aid = aid; return c; });
  }
  function fmtSavedAt(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return '';
    var t = d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
    return d.toDateString() === new Date().toDateString() ? t + ' hôm nay' : fmtDateTime(iso);
  }

  /**
   * Lưu nháp lên máy chủ: nút "Lưu nháp", tự lưu khi ngừng sửa, lưu khi chuyển trang, gửi nhanh (không kèm ảnh)
   * khi ẩn trang / đóng tab. getData() → { answers, text }. onFiles(): vẽ lại ô ảnh sau khi ảnh mới đã lên máy chủ.
   */
  function draftSaver(a, state, getData, onFiles, savedAt) {
    var statusEl = h('span', { class: 'muted small draft-status', role: 'status' });
    var dirty = false;
    var timer = null;
    var firstChange = 0;
    var inflight = null;
    var stopped = false;   // đã nộp / rời trang
    var autoOff = false;   // máy chủ từ chối (bài đã nộp, tài khoản demo, máy chủ cũ): thôi tự lưu
    var lastAt = savedAt || '';
    function show(text, cls) {
      statusEl.textContent = text;
      statusEl.className = 'muted small draft-status' + (cls ? ' ' + cls : '');
    }
    function savedText() { return lastAt ? 'Đã lưu nháp lúc ' + fmtSavedAt(lastAt) : ''; }
    show(savedText());

    function change() {
      dirty = true;
      if (stopped) return;
      if (!firstChange) firstChange = Date.now();
      if (!inflight) show(lastAt ? savedText() + ' · có thay đổi chưa lưu' : 'Chưa lưu nháp');
      if (autoOff) return;
      clearTimeout(timer);
      var wait = Math.max(500, Math.min(DRAFT_IDLE, firstChange + DRAFT_MAX - Date.now()));
      timer = setTimeout(function () {
        timer = null;
        // Trang đã đổi (đăng xuất, sang trang khác) thì thôi.
        if (!document.body.contains(statusEl)) { stopped = true; return; }
        save(false);
      }, wait);
    }

    function save(manual, btn) {
      clearTimeout(timer);
      timer = null;
      if (inflight) return inflight.then(function () { return save(manual, btn); });
      if (!manual && (stopped || (!dirty && !state.picked.length))) return Promise.resolve();
      var picked = state.picked.slice();
      var keptIds = state.kept.map(function (f) { return f.id; });
      var data = getData();
      dirty = false;
      firstChange = 0;
      if (btn) busy(btn, true, 'Đang lưu…');
      show(picked.length ? 'Đang lưu nháp và ảnh…' : 'Đang lưu nháp…');
      var blobs = [];
      inflight = Promise.all(picked.map(function (p) { return compressImage(p.file); })).then(function (files) {
        blobs = files;
        var size = files.reduce(function (n, f) { return n + f.size; }, 0);
        if (size > MAX_BYTES) throw new Error('Tổng dung lượng ảnh quá lớn (' + fmtSize(size) + ', tối đa 20 MB). Hãy bớt ảnh.');
        return Promise.all(files.map(function (f, i) {
          return readBase64(f).then(function (b64) { return { name: f.name, mimeType: f.type || 'application/octet-stream', data: b64, q: picked[i].q }; });
        }));
      }).then(function (files) {
        return api('saveDraft', { assignmentId: a.id, answers: data.answers, text: data.text, keepFileIds: keptIds, files: files });
      }).then(function (r) {
        inflight = null;
        if (btn) busy(btn, false);
        var sd = r.draft;
        lastAt = sd.savedAt;
        serverDrafts[a.id] = sd;
        var fresh = markDraftFiles(a.id, sd.files);
        // Ảnh cũ: giữ những ảnh em chưa bỏ trong lúc đang lưu. Ảnh mới (cuối danh sách, đúng thứ tự gửi) → thành ảnh đã lưu.
        var nowIds = state.kept.map(function (f) { return f.id; });
        var kept = fresh.filter(function (f) { return keptIds.indexOf(f.id) >= 0 && nowIds.indexOf(f.id) >= 0; });
        if (kept.length < nowIds.length) dirty = true;
        fresh.filter(function (f) { return keptIds.indexOf(f.id) < 0; }).forEach(function (f, i) {
          var p = picked[i];
          var k = p ? state.picked.indexOf(p) : -1;
          if (k < 0) { dirty = true; return; } // em đã bỏ ảnh này trong lúc lưu → lần lưu sau sẽ xóa
          state.picked.splice(k, 1);
          if (p.url) URL.revokeObjectURL(p.url);
          // Đã có ảnh trong máy: dùng luôn để xem, không tải lại từ máy chủ.
          if (blobs[i]) blobCache[draftFileKey(f)] = Promise.resolve({ name: f.name, blob: blobs[i] });
          kept.push(f);
        });
        state.kept = kept;
        if (picked.length && onFiles) onFiles();
        show(savedText(), 'ok');
        if (manual) toast('Đã lưu nháp. Lần sau mở bài (cả trên máy khác) em làm tiếp được.', 'success');
        if (dirty || state.picked.length) change();
      }, function (e) {
        inflight = null;
        if (btn) busy(btn, false);
        dirty = true;
        if (e.oldServer || e.code === 403 || e.code === 409 || e.code === 400 || /demo/i.test(e.message)) autoOff = true;
        show('Chưa lưu được nháp lên máy chủ: ' + e.message + ' Phần chữ em đã làm vẫn giữ trên máy này.', 'err');
        if (manual) toast(e.message, 'error');
      });
      return inflight;
    }

    return {
      el: statusEl,
      change: change,
      save: save,
      /** Còn phần chưa lên máy chủ (để hỏi khi đóng tab). */
      pending: function () { return !autoOff && (dirty || !!inflight || state.picked.length > 0); },
      /** Chờ lần lưu đang chạy xong rồi dừng tự lưu (trước khi nộp bài). */
      stop: function () { stopped = true; clearTimeout(timer); timer = null; return inflight || Promise.resolve(); },
      resume: function () { stopped = false; if (dirty || state.picked.length) change(); },
      /** Rời trang trong web: lưu nốt (chạy ngầm) rồi dừng. */
      leave: function () {
        if (stopped) return;
        if (!autoOff && (dirty || state.picked.length)) save(false);
        stopped = true;
      },
      /** Ẩn trang / đóng tab: gửi nhanh phần chữ (ảnh mới phải đợi lần lưu thường). */
      beacon: function () {
        if (stopped || autoOff || !dirty || inflight) return;
        var data = getData();
        if (apiBeacon('saveDraft', { assignmentId: a.id, answers: data.answers, text: data.text, keepFileIds: state.kept.map(function (f) { return f.id; }), files: [] })) {
          dirty = false;
          lastAt = new Date().toISOString();
          show(savedText());
        }
      }
    };
  }

  /** Cảnh báo rời trang khi có lưu nháp máy chủ: không hỏi khi chuyển trang trong web (đã tự lưu), chỉ hỏi khi đóng tab mà còn phần chưa lưu. */
  function draftLeaveGuard(saver, busyFn) {
    var g = function () { return true; };
    g.isDirty = busyFn;               // đang làm bài → không vẽ lại trang khi dữ liệu mới về
    g.unloadDirty = saver.pending;
    g.onLeave = saver.leave;
    g.onHide = saver.beacon;
    leaveGuard = g;
  }

  /** Gửi bài: nén ảnh, đọc base64, gửi kèm số câu. */
  /** Gọi 'submit'; tries > 0 (hết giờ kiểm tra): lỗi mạng / máy chủ bận thì tự thử lại. Báo "đã nộp" sau một lần thử hỏng nghĩa là lần trước đã tới nơi. */
  function submitTry(params, tries, btn, again) {
    return api('submit', params).catch(function (e) {
      if (again && e.code === 409) return {};
      var wait = !e.code || e.code >= 500;
      if (!wait || tries <= 0) throw e;
      btn.textContent = 'Máy chủ bận, đang thử lại…';
      return new Promise(function (ok) { setTimeout(ok, 4000 + Math.random() * 4000); }).then(function () { return submitTry(params, tries - 1, btn, true); });
    });
  }

  function sendSubmission(a, state, extra, btn, onFail, tries) {
    busy(btn, true, state.picked.length ? 'Đang chuẩn bị ảnh…' : 'Đang nộp…');
    return Promise.all(state.picked.map(function (p) { return compressImage(p.file); })).then(function (files) {
      var size = files.reduce(function (n, f) { return n + f.size; }, 0);
      if (size > MAX_BYTES) throw new Error('Tổng dung lượng quá lớn (' + fmtSize(size) + ', tối đa 20 MB). Hãy bớt ảnh.');
      btn.textContent = 'Đang gửi bài…';
      return Promise.all(files.map(function (f, i) {
        return readBase64(f).then(function (data) { return { name: f.name, mimeType: f.type || 'application/octet-stream', data: data, q: state.picked[i].q }; });
      }));
    }).then(function (files) {
      return submitTry(Object.assign({ assignmentId: a.id, keepFileIds: state.kept.map(function (f) { return f.id; }), files: files }, extra), tries || 0, btn, false);
    }).then(function () {
      leaveGuard = null;
      draft.clear('a:' + a.id);
      delete serverDrafts[a.id];
      state.picked.forEach(function (p) { if (p.url) URL.revokeObjectURL(p.url); });
      toast('Đã nộp bài!', 'success');
      renderAssignment(a.id);
    }, function (e) { busy(btn, false); toast(e.message, 'error'); if (onFail) onFail(); });
  }

  /** Bài tập có câu hỏi: làm trắc nghiệm / trả lời ngắn trên máy, tự luận gõ hoặc chụp ảnh từng câu. */
  function questionForm(d, s, sd) {
    var a = d.assignment;
    var qs = d.questions;
    var hasEssay = qs.some(function (x) { return x.type === 'essay'; });
    var answers = qs.map(function (x, i) {
      if (s && s.answers && s.answers[i] !== undefined && s.answers[i] !== null) return s.answers[i];
      if (x.type === 'col') return colEmpty(x);
      if (x.type === 'fill') {
        var bCount = window.QuizFormat ? window.QuizFormat.blankCount(x.text) : 2;
        var arr = [];
        for (var b = 0; b < bCount; b++) arr.push('');
        return arr;
      }
      return null;
    });
    var state = { kept: s ? s.files.slice() : sd ? markDraftFiles(a.id, sd.files) : [], picked: [] };
    // Nháp trong máy: tải lại trang / lỡ đóng tab vẫn giữ được phần đã gõ (ảnh thì phải chọn lại).
    // Nháp máy chủ (chỉ khi chưa nộp): dùng bản mới hơn giữa máy chủ và máy này.
    var dkey = 'a:' + a.id;
    var saved = draft.load(dkey);
    var sdAt = sd && sd.savedAt ? new Date(sd.savedAt).getTime() : 0;
    var useServer = !!sd && (!saved || sdAt >= (saved.at || 0));
    var localNewer = !!sd && !useServer;
    if (useServer) saved = { answers: sd.answers, note: sd.text };
    var touched = restoreAnswers(answers, saved);
    qs.forEach(function (x, i) {
      if (x.type === 'col') {
        var empty = colEmpty(x);
        if (!Array.isArray(answers[i]) || answers[i].length !== empty.length) answers[i] = empty;
      }
      if (x.type === 'fill') {
        var bCount = window.QuizFormat ? window.QuizFormat.blankCount(x.text) : 2;
        if (!Array.isArray(answers[i])) answers[i] = [];
        while (answers[i].length < bCount) answers[i].push('');
      }
    });
    var note;
    var saver = null;
    function saveDraft() {
      touched = true;
      draft.save(dkey, { answers: answers, note: note ? note.value : '' });
      if (saver) saver.change();
    }
    var pickers = [];
    var progress = h('span', { class: 'muted small' });
    function done() { return answers.filter(function (v, i) { return qs[i].type !== 'essay' ? isAnswered(qs[i], v) : true; }).length; }
    function drawProgress() {
      var auto = qs.filter(function (x) { return x.type !== 'essay'; }).length;
      var ans = answers.filter(function (v, i) { return qs[i].type !== 'essay' && isAnswered(qs[i], v); }).length;
      progress.textContent = auto ? 'Đã trả lời ' + ans + '/' + auto + ' câu máy chấm' : '';
    }

    var cards = qs.map(function (x, i) {
      var body;
      var qText;
      var activeInp = null;
      if (x.type === 'mc') {
        qText = h('p', { class: 'q-text prewrap' }, qNodes(x.text));
        body = h('div', { class: 'options' });
        var drawOpts = function () {
          fill(body, x.options.map(function (o, k) {
            return h('button', { type: 'button', class: 'option' + (answers[i] === k ? ' picked' : ''), onclick: function () { answers[i] = k; drawOpts(); drawProgress(); saveDraft(); } },
              h('span', { class: 'opt-letter' }, String.fromCharCode(65 + k)), h('span', { class: 'opt-text' }, mathNodes(o)));
          }));
        };
        drawOpts();
      } else if (x.type === 'short') {
        qText = h('p', { class: 'q-text prewrap' }, qNodes(x.text));
        var inp = h('input', { class: 'short-input', value: answers[i] || '', placeholder: 'Nhập đáp án…', autocomplete: 'off' });
        inp.addEventListener('input', function () { answers[i] = inp.value; drawProgress(); saveDraft(); });
        body = [h('div', { class: 'short-row' }, inp, fracHint(inp)), symbolKeys(inp)];
      } else if (x.type === 'fill') {
        var fNodes = fillNodes(x.text, answers[i], {
          onChange: function (k, val) {
            answers[i][k] = val;
            drawProgress();
            saveDraft();
          },
          onFocus: function (k, el) {
            activeInp = el;
          }
        });
        qText = h('div', { class: 'q-text prewrap fill-wrap' }, fNodes);
        body = [symbolKeys(function () { return activeInp; })];
      } else if (x.type === 'col') {
        qText = h('p', { class: 'q-text prewrap' }, qNodes(x.text));
        body = colGrid(x.col, answers[i], { onChange: function () { drawProgress(); saveDraft(); } });
      } else {
        qText = h('p', { class: 'q-text prewrap' }, qNodes(x.text));
        var ta = h('textarea', { rows: '4', maxlength: '5000', placeholder: 'Gõ lời giải (không bắt buộc nếu em chụp ảnh bài làm bên dưới)' });
        ta.value = answers[i] || '';
        ta.addEventListener('input', function () { answers[i] = ta.value; saveDraft(); });
        var pk = photoPicker(s, i, state, saveDraft);
        pickers.push(pk);
        body = [ta, symbolKeys(ta), h('p', { class: 'muted small photo-hint' }, 'Ảnh lời giải câu ' + (i + 1) + ':'), pk];
      }
      return h('div', { class: 'panel q-card' },
        h('div', { class: 'review-head' },
          h('span', { class: 'q-num' }, 'Câu ' + (i + 1)),
          h('span', { class: 'pill ' + (x.type === 'essay' ? 'p-todo' : 'p-blue') }, TYPE_LABEL[x.type] + ' · ' + fmtScore(x.points) + ' điểm')),
        qText,
        x.image ? qImageEl({ kind: 'assignment', id: a.id, key: x.image }) : null,
        body);
    });

    note = h('textarea', { rows: '2', maxlength: '5000', placeholder: 'Lời nhắn cho giáo viên (không bắt buộc)' });
    note.value = touched && typeof saved.note === 'string' ? saved.note : s ? s.text : '';
    note.addEventListener('input', saveDraft);
    // Chưa nộp lần nào → lưu nháp lên máy chủ (nút Lưu nháp + tự lưu). Đang sửa bài đã nộp thì chỉ giữ nháp trên máy này.
    if (!s) {
      saver = draftSaver(a, state, function () { return { answers: answers, text: note.value }; },
        function () { pickers.forEach(function (pk) { pk.redraw(); }); }, sd ? sd.savedAt : '');
      if (localNewer) saver.change(); // máy này có phần làm mới hơn bản trên máy chủ → lưu lên
    }
    if (useServer && touched) setTimeout(function () { toast('Đã mở bài em lưu nháp lúc ' + fmtSavedAt(sd.savedAt) + '. Em làm tiếp rồi bấm Nộp bài nhé.', 'success'); }, 0);
    else if (touched) setTimeout(function () { toast('Đã khôi phục bài em đang làm dở trên máy này.' + (hasEssay && !saver ? ' Ảnh chụp chưa nộp cần chọn lại.' : ''), 'success'); }, 0);
    var btn = h('button', { class: 'btn btn-lg' }, s ? 'Nộp lại bài' : 'Nộp bài');
    var draftBtn = saver ? h('button', { class: 'btn btn-ghost', onclick: function () { saver.save(true, draftBtn); } }, 'Lưu nháp') : null;
    var exam = d.exam && d.exam.state === 'running' ? d.exam : null; // bài kiểm tra có giờ đang làm
    var submitting = false;
    var go2 = function (auto) {
      if (submitting) return;
      submitting = true;
      var tries = exam ? (auto ? 12 : 3) : 0;
      var again = function () { submitting = false; formEl.style.pointerEvents = ''; };
      if (!saver) return sendSubmission(a, state, { answers: answers, text: note.value.trim() }, btn, again, tries);
      busy(btn, true, 'Đang nộp…');
      // Chờ lần lưu nháp đang chạy xong (để biết ảnh nào đã lên máy chủ), rồi mới nộp.
      saver.stop().then(function () {
        busy(btn, false);
        sendSubmission(a, state, { answers: answers, text: note.value.trim() }, btn, function () { again(); saver.resume(); }, tries);
      });
    };
    btn.addEventListener('click', function () {
      var missing = qs.filter(function (x, i) { return x.type !== 'essay' && !isAnswered(x, answers[i]); }).length;
      if (exam) {
        modal('Nộp bài kiểm tra?', h('div', null,
          missing ? h('p', null, 'Em còn ' + missing + ' câu trắc nghiệm / máy chấm chưa trả lời.') : null,
          h('p', null, 'Nộp xong em không sửa được nữa. Nộp bài chứ?')), function (close) {
          return [h('button', { class: 'btn btn-ghost', onclick: close }, 'Làm tiếp'), h('button', { class: 'btn', onclick: function () { close(); go2(); } }, 'Nộp bài')];
        });
      } else if (missing) {
        modal('Nộp bài?', h('p', null, 'Em còn ' + missing + ' câu trắc nghiệm / máy chấm chưa trả lời. Vẫn nộp bài chứ?'), function (close) {
          return [h('button', { class: 'btn btn-ghost', onclick: close }, 'Làm tiếp'), h('button', { class: 'btn', onclick: function () { close(); go2(); } }, 'Nộp bài')];
        });
      } else go2();
    });
    // Hết giờ: tự nộp phần đã làm (đóng hộp thoại đang mở nếu có).
    var examBar = exam ? h('div', { class: 'exam-bar' },
      h('span', null, '⏱ Còn lại'),
      examClock(exam.endsAt, examOffset(d), function () {
        var ov = document.querySelector('.overlay');
        if (ov && ov.parentNode) ov.parentNode.removeChild(ov);
        toast('Hết giờ! Hệ thống đang nộp bài của em, em đừng đóng trang…', 'error');
        // Cả lớp cùng hết giờ: mỗi máy nộp lệch nhau vài giây cho máy chủ kịp nhận.
        formEl.style.pointerEvents = 'none';
        if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
        setTimeout(function () { go2(true); }, Math.random() * 8000);
      }, 'big')) : null;
    if (saver) draftLeaveGuard(saver, function () { return touched || state.picked.length > 0; });
    else setLeaveGuard(function () { return touched || state.picked.length > 0; }, 'Em chưa nộp bài. Phần đã làm vẫn được lưu nháp trên máy này. Rời trang?');
    drawProgress();
    void done;

    var examWarn = exam ? h('div', { class: 'exam-warn', style: 'display:none' }) : null;
    var formEl = h('div', { class: 'q-form' },
      examBar,
      examWarn,
      exam ? h('div', { class: 'panel mode-note' }, h('strong', null, 'Bài kiểm tra có giờ'), ' · Làm xong bấm ', h('strong', null, 'Nộp bài'), '; hết giờ hệ thống tự nộp phần em đã làm. Bài chỉ nộp được một lần. Bài tự lưu nháp khi em làm.') : null,
      exam ? null : h('div', { class: 'panel mode-note' },
        h('strong', null, s ? 'Sửa bài nộp' : 'Làm bài'), ' · ',
        'Trắc nghiệm, điền khuyết và trả lời ngắn làm ngay trên máy' + (hasEssay ? '; câu tự luận gõ lời giải hoặc chụp ảnh riêng cho từng câu.' : '.') +
          ' Điểm hiện sau khi thầy cô chốt; trước khi chốt em được sửa và nộp lại' + (a.dueAt ? ' (sau hạn nộp thì ghi là nộp muộn).' : '.') +
          (saver ? ' Làm dở thì bấm Lưu nháp (bài cũng tự lưu khi em ngừng sửa); lần sau mở lại, kể cả trên máy khác, em làm tiếp được. Bài chỉ tính là đã nộp khi em bấm Nộp bài.' : ''),
        a.file ? [h('br'), 'Có thể bấm ', h('strong', null, 'Xem'), ' ở file đề phía trên để xem đề gốc (hình vẽ, bảng…).'] : null),
      cards,
      h('div', { class: 'panel' },
        field('Lời nhắn', note),
        saver ? h('p', { class: 'draft-line' }, saver.el) : null,
        h('div', { class: 'actions-end' }, progress, h('span', { class: 'spacer' }),
          s ? h('button', { class: 'btn btn-ghost', onclick: function () { leaveGuard = null; draft.clear(dkey); renderAssignment(a.id); } }, 'Hủy') : null,
          draftBtn, btn)));
    if (exam) {
      var fsBtn = examGuard(a, formEl, examWarn);
      if (fsBtn && examBar) examBar.appendChild(fsBtn);
    }
    return formEl;
  }

  function submissionFileTile(s, f) {
    // Ảnh trong bản nháp (chưa nộp): xin máy chủ theo bài tập, chỉ chính học sinh đó xem được.
    var key = f.draft ? draftFileKey(f) : 'sub:' + s.id + ':' + f.id;
    var fetcher = f.draft ? function () { return api('draftFile', { assignmentId: f.aid, fileId: f.id }); }
      : function () { return api('submissionFile', { submissionId: s.id, fileId: f.id }); };
    var isImg = /^image\//.test(f.mimeType);
    var thumb = h('button', { class: 'tile-thumb', 'aria-label': 'Xem ' + f.name, onclick: function () { openViewer(f.name, key, fetcher); } });
    if (isImg) {
      thumb.appendChild(h('span', { class: 'spinner' }));
      getBlob(key, fetcher).then(function (r) {
        fill(thumb, h('img', { src: blobUrl(r), alt: f.name, loading: 'lazy' }));
      }, function () { fill(thumb, h('span', { class: 'kind k-image' }, 'ẢNH')); });
    } else {
      var k = fileKind(f.mimeType, f.name);
      thumb.appendChild(h('span', { class: 'kind ' + k[1] }, k[0]));
    }
    return h('div', { class: 'tile' }, thumb,
      h('div', { class: 'tile-name', title: f.name }, f.name),
      h('button', { class: 'tile-dl', onclick: function (e) { download(key, fetcher, e.target); } }, 'Tải'));
  }

  /** Bài tập không có câu hỏi: chụp ảnh / chọn file cả bài + lời nhắn. */
  function submitForm(d, s, sd) {
    var a = d.assignment;
    var state = { kept: s ? s.files.slice() : sd ? markDraftFiles(a.id, sd.files) : [], picked: [] };
    var note = h('textarea', { rows: '3', maxlength: '5000', placeholder: 'Lời nhắn cho giáo viên hoặc câu trả lời ngắn (không bắt buộc)' });
    note.value = s ? s.text : sd ? sd.text : '';
    var picker;
    var saver = s ? null : draftSaver(a, state, function () { return { answers: null, text: note.value }; },
      function () { picker.redraw(); }, sd ? sd.savedAt : '');
    if (saver) note.addEventListener('input', saver.change);
    picker = photoPicker(s, null, state, saver ? saver.change : null);
    if (sd) setTimeout(function () { toast('Đã mở bài em lưu nháp lúc ' + fmtSavedAt(sd.savedAt) + '.', 'success'); }, 0);
    var drop = h('div', { class: 'dropzone' },
      h('div', { class: 'drop-icon' }, '📷'),
      h('p', null, h('strong', null, 'Chụp ảnh bài làm'), ' hoặc chọn ảnh / file PDF'),
      picker,
      h('p', { class: 'muted small' }, 'Tối đa ' + MAX_FILES + ' file. Ảnh được tự động thu nhỏ để gửi nhanh.'));
    ['dragenter', 'dragover'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('over'); }); });
    ['dragleave', 'drop'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('over'); }); });
    drop.addEventListener('drop', function (e) {
      var input = picker.querySelector('input[multiple]');
      try { input.files = e.dataTransfer.files; input.dispatchEvent(new Event('change')); } catch (err) { /* bỏ qua */ }
    });

    var btn = h('button', { class: 'btn btn-lg' }, s ? 'Nộp lại bài' : 'Nộp bài');
    btn.addEventListener('click', function () {
      if (!state.kept.length && !state.picked.length && !note.value.trim()) return toast('Hãy chụp ảnh / chọn file bài làm hoặc viết câu trả lời.', 'error');
      if (!saver) return sendSubmission(a, state, { text: note.value.trim() }, btn);
      busy(btn, true, 'Đang nộp…');
      saver.stop().then(function () {
        busy(btn, false);
        sendSubmission(a, state, { text: note.value.trim() }, btn, saver.resume);
      });
    });
    var note0 = note.value;
    var draftBtn = saver ? h('button', { class: 'btn btn-ghost', onclick: function () { saver.save(true, draftBtn); } }, 'Lưu nháp') : null;
    var dirtyFn = function () { return state.picked.length > 0 || note.value !== note0; };
    if (saver) draftLeaveGuard(saver, dirtyFn);
    else setLeaveGuard(dirtyFn, 'Em chưa nộp bài. Rời trang này?');

    return h('div', { class: 'panel submit-panel' },
      h('h2', null, s ? 'Sửa bài nộp' : 'Nộp bài'),
      drop,
      field('Lời nhắn', note),
      saver ? h('p', { class: 'draft-line' }, saver.el) : null,
      h('div', { class: 'actions-end' },
        s ? h('button', { class: 'btn btn-ghost', onclick: function () { leaveGuard = null; renderAssignment(a.id); } }, 'Hủy') : null,
        draftBtn, btn));
  }

  /* —— Giáo viên: danh sách nộp & chấm bài —— */

  var hwFilter = 'ungraded';

  /** Dữ liệu trang chấm vừa đổi tại chỗ → nhớ lại để lần sau mở hiện đúng (trừ bài kiểm tra có giờ, luôn tải mới). */
  function rememberTeacherView(d) {
    if (!d.exam && !d.liveExam) viewCache['bai:' + d.assignment.id] = d;
  }
  /** Vẽ lại trang chấm nếu thầy cô vẫn đang đứng ở trang bài đó. */
  function redrawTeacher(d) {
    if (location.hash === '#/bai/' + d.assignment.id) drawAssignmentTeacher(d);
  }

  function drawAssignmentTeacher(d) {
    var a = d.assignment;
    var list = d.students;
    var hasQ = d.fullQuestions && d.fullQuestions.length;
    var count = function (fn) { return list.filter(fn).length; };
    var isSub = function (x) { return !!x.submission; };
    var isGraded = function (x) { return x.submission && x.submission.status === 'returned'; };
    var isUngraded = function (x) { return x.submission && x.submission.status === 'submitted'; };
    var autoOnly = hasQ && !d.fullQuestions.some(function (q) { return q.type === 'essay'; });
    var filters = [
      ['ungraded', 'Chưa chấm', isUngraded],
      ['missing', 'Chưa nộp', function (x) { return !x.submission; }],
      ['graded', 'Đã chấm', isGraded],
      ['all', 'Tất cả', function () { return true; }]
    ];
    /** Ẩn / mở bài: đổi trên màn hình ngay, gửi ngầm. */
    function setHidden(hide) {
      var show = function (v) {
        a.hidden = v;
        rememberTeacherView(d);
        var cc = viewCache['course:' + d.course.id];
        var row = cc && findById(cc.assignments || [], a.id);
        if (row) row.hidden = v;
        redrawTeacher(d);
      };
      show(hide);
      sendLater('setAssignmentHidden', { id: a.id, hidden: hide }, {
        what: (hide ? 'ẩn' : 'mở') + ' bài "' + a.title + '"',
        ok: function () {
          coursesCache = null;
          toast(hide ? 'Đã ẩn bài với học sinh.' : 'Đã mở bài. Học sinh tải lại trang là thấy bài.', 'success');
        },
        fail: function () { show(!hide); },
        redo: function () { show(hide); }
      });
    }
    var openBtn = h('button', { class: 'btn' }, '🔓 Mở bài cho học sinh');
    openBtn.addEventListener('click', function () { setHidden(false); });
    var hideBtn = h('button', { class: 'btn btn-sm btn-ghost' }, '🔒 Ẩn với học sinh');
    hideBtn.addEventListener('click', function () {
      confirmBox('Ẩn bài với học sinh?', 'Học sinh sẽ không thấy và không nộp được bài này cho đến khi thầy cô mở lại. Bài đã nộp vẫn được giữ.', 'Ẩn bài', function () { setHidden(true); });
    });
    var whoNote = d.assignedTo && d.assignedTo.length ? h('div', { class: 'panel mode-note' },
      h('p', null, h('strong', null, '👥 Bài giao riêng cho ' + d.assignedTo.length + ' học sinh: '), d.assignedTo.join(', '),
        '. Các em khác trong lớp không thấy bài này.')) : null;
    var hiddenNote = a.hidden ? h('div', { class: 'panel mode-note' },
      h('p', null, h('strong', null, '🔒 Bài này chưa mở. '), 'Học sinh chưa thấy bài trong lớp và không làm được. Bấm nút dưới đây khi muốn cho cả lớp làm.'),
      openBtn) : null;
    var tools = h('div', { class: 'head-tools' },
      a.hidden ? null : hideBtn,
      h('button', { class: 'btn btn-sm btn-ghost', onclick: function () { go('#/giao-bai/' + encodeURIComponent(d.course.id) + '/' + a.id); } }, 'Sửa bài tập'),
      h('button', { class: 'btn btn-sm btn-ghost', onclick: function () { copyItemDialog('assignment', a, d.course.id); } }, 'Chép sang lớp khác'),
      h('button', { class: 'btn btn-sm btn-ghost danger-text', onclick: function () {
        confirmBox('Xóa bài tập?', 'Xóa "' + a.title + '" cùng toàn bộ bài nộp của học sinh. Không thể hoàn tác.', 'Xóa', function () {
          return api('deleteAssignment', { id: a.id }).then(function () { toast('Đã xóa bài tập.', 'success'); go('#/khoa/' + encodeURIComponent(d.course.id)); });
        });
      } }, 'Xóa'));

    var listBox = h('div', { class: 'student-list' });
    var chipBar = h('div', { class: 'chips filter' });
    /** Chữ dán vào nhóm Zalo của lớp: danh sách chưa nộp / kết quả đã chốt. */
    function zaloText(kind) {
      var head = d.course.name + ' · ' + d.course.grade + '\n' + a.title + (a.dueAt ? '\nHạn nộp: ' + fmtDateTime(a.dueAt) : '');
      var rows = list.filter(function (x) { return !x.left && (kind === 'missing' ? !x.submission || x.submission.status === 'reopened' : isGraded(x)); });
      var num = function (x, i) {
        return (i + 1) + '. ' + x.fullName + (kind === 'missing' ? (x.submission ? ' (cần nộp lại)' : '') : ': ' + fmtScore(x.submission.score) + '/' + fmtScore(a.maxScore));
      };
      return { n: rows.length, text: (kind === 'missing' ? '📌 CHƯA NỘP BÀI (' : '📊 KẾT QUẢ (') + rows.length + ' em)\n' + head + '\n\n' + rows.map(num).join('\n') };
    }
    function zaloBtn(kind, label) {
      var z = zaloText(kind);
      return z.n ? h('button', { class: 'chip-btn', title: 'Sao chép để dán vào Zalo', onclick: function () { copy(z.text, 'Đã sao chép ' + z.n + ' em. Dán vào Zalo để gửi.'); } }, '📋 ' + label) : null;
    }
    /** Điểm Gemini gợi ý sẵn cho bài chưa chốt: { score, unsure } hoặc null. */
    function aiGuess(x) {
      var s = x.submission, items = s && s.status === 'submitted' && s.ai && Array.isArray(s.ai.items) ? s.ai.items : [];
      if (!items.length) return null;
      var sum = 0, unsure = false;
      items.forEach(function (it) { if (it.score === null || it.score === undefined) unsure = true; else sum += Number(it.score); if (it.unsure) unsure = true; });
      if (hasQ) d.fullQuestions.forEach(function (q, i) { if (q.type !== 'essay' && s.itemScores) sum += Number(s.itemScores[i] || 0); });
      return { score: Math.round(sum * 100) / 100, unsure: unsure };
    }
    function drawList() {
      fill(chipBar, filters.map(function (f) {
        return h('button', { class: 'chip-btn' + (hwFilter === f[0] ? ' active' : ''), onclick: function () { hwFilter = f[0]; drawList(); } }, f[1] + ' (' + count(f[2]) + ')');
      }), zaloBtn('missing', 'Chép DS chưa nộp'), zaloBtn('graded', 'Chép kết quả'));
      var fn = filters.filter(function (f) { return f[0] === hwFilter; })[0][2];
      var shown = list.filter(fn);
      if (!shown.length) {
        fill(listBox, h('div', { class: 'panel empty' }, h('p', null,
          !list.length ? 'Khóa này chưa có học sinh nào. Vào Tài khoản để ghi danh học sinh.'
            : hwFilter === 'ungraded' ? 'Không còn bài nào chờ chấm 👍' : hwFilter === 'missing' ? 'Tất cả học sinh đã nộp bài.' : 'Chưa có học sinh nào ở mục này.')));
        return;
      }
      fill(listBox, shown.map(function (x) {
        var s = x.submission, g = aiGuess(x);
        var meta = s ? fmtDateTime(s.submittedAt) + (s.late ? ' · muộn' : '') + (s.files.length ? ' · ' + s.files.length + ' ảnh/file' : '') +
          (hasQ && s.autoScore != null && s.status !== 'returned' ? ' · máy chấm ' + fmtScore(s.autoScore) + 'đ' : '') : '';
        return h('button', { class: 'student-row', disabled: !s, onclick: function () { gradeView(d, list.indexOf(x)); } },
          h('span', { class: 'avatar sm' }, initials(x.fullName)),
          h('span', { class: 'student-name' }, x.fullName, x.left ? h('small', { class: 'muted' }, ' (đã rời khóa)') : null),
          h('span', { class: 'muted small' }, meta),
          h('span', { class: 'row-pills' }, g ? h('span', { class: 'pill ' + (g.unsure ? 'p-warn' : 'p-blue'), title: 'Gemini đã chấm sẵn, chờ thầy cô xem và chốt' }, '✨ ' + fmtScore(g.score) + 'đ' + (g.unsure ? ' · cần xem kỹ' : '')) : null,
          s ? (s.status === 'returned' ? h('span', { class: 'pill p-done' }, fmtScore(s.score) + '/' + fmtScore(a.maxScore))
            : s.status === 'reopened' ? h('span', { class: 'pill p-todo' }, 'Chờ nộp lại')
              : h('span', { class: 'pill p-wait' }, autoOnly ? 'Chờ chốt' : 'Chấm bài'))
            : h('span', { class: 'pill p-todo' }, 'Chưa nộp')));
      }));
    }

    // Bài kiểm tra có giờ: bảng "ai đang làm bài", tự làm mới mỗi 15 giây.
    var livePanel = d.liveExam ? h('div', { class: 'panel exam-live' }) : null;
    function drawLive() {
      if (!livePanel) return;
      var now = Date.now() + (d.liveExam.now - d.fetchedAt);
      var graceMs = d.liveExam.grace, durMs = d.liveExam.duration * 60000;
      var rowsRun = [], rowsEnd = [], rowsNo = [], nDone = 0;
      list.forEach(function (x) {
        if (x.submission) { nDone++; return; }
        var st = x.exam && new Date(x.exam.startedAt).getTime();
        if (!st || isNaN(st)) { rowsNo.push(x); return; }
        var left = st + durMs - now;
        if (left + graceMs < 0) rowsEnd.push(x); else rowsRun.push({ x: x, left: left, st: st });
      });
      var leavers = list.filter(function (x) { return x.exam && x.exam.leaves > 0; })
        .sort(function (p, q) { return q.exam.leaves - p.exam.leaves; });
      function mmss(ms) {
        var t = Math.max(0, Math.ceil(ms / 1000)), m = Math.floor(t / 60), sec = t % 60;
        return m + ':' + (sec < 10 ? '0' : '') + sec;
      }
      var runRows = rowsRun.map(function (r) {
        var sv = r.x.exam.savedAt ? new Date(r.x.exam.savedAt).getTime() : 0;
        return h('div', { class: 'student-row static' },
          h('span', { class: 'avatar sm' }, initials(r.x.fullName)),
          h('span', { class: 'student-name' }, r.x.fullName),
          r.x.exam.leaves ? h('span', { class: 'pill p-warn', title: 'Số lần rời trang bài làm' }, '⚠️ rời ' + r.x.exam.leaves + ' lần' + (r.x.exam.leaveSecs ? ' · ' + Math.max(1, Math.round(r.x.exam.leaveSecs / 60)) + ' phút' : '')) : null,
          h('span', { class: 'muted small' }, 'bắt đầu ' + new Date(r.st).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) +
            (sv ? ' · lưu nháp ' + Math.max(0, Math.round((now - sv) / 60000)) + ' phút trước' : ' · chưa lưu nháp')),
          h('span', { class: 'pill p-wait' }, r.left > 0 ? 'còn ' + mmss(r.left) : 'nộp bù'));
      });
      fill(livePanel,
        h('h3', null, '⏱ Đang làm bài'),
        h('p', { class: 'muted small' }, '🟢 Đang làm ' + rowsRun.length + ' · ✅ Đã nộp ' + nDone + ' · ⚠️ Hết giờ chưa nộp ' + rowsEnd.length + ' · ⚪ Chưa bấm Bắt đầu ' + rowsNo.length +
          ' (tự làm mới 15 giây/lần)'),
        runRows.length ? h('div', { class: 'student-list' }, runRows) : h('p', { class: 'muted' }, 'Chưa có em nào đang làm bài.'),
        leavers.length ? h('p', { class: 'small' }, h('strong', null, '⚠️ Đã rời trang bài làm: '), leavers.map(function (x) {
          return x.fullName + ' (' + x.exam.leaves + ' lần' + (x.exam.leaveSecs ? ', ' + Math.max(1, Math.round(x.exam.leaveSecs / 60)) + ' phút' : '') + ')';
        }).join(', ')) : null,
        rowsEnd.length ? h('p', { class: 'small' }, h('strong', null, 'Hết giờ chưa nộp: '), rowsEnd.map(function (x) { return x.fullName; }).join(', '), ' ', collectBtn(rowsEnd)) : null,
        rowsNo.length ? h('p', { class: 'small' }, h('strong', null, 'Chưa bấm Bắt đầu: '), rowsNo.map(function (x) { return x.fullName; }).join(', ')) : null,
        h('button', { class: 'btn btn-sm btn-ghost', onclick: function () { refreshLive(); } }, '↻ Làm mới ngay'));
    }
    /** Thu bài: lấy bản nháp trên máy chủ của các em hết giờ chưa nộp làm bài nộp. */
    function collectBtn(rows) {
      var b = h('button', { class: 'btn btn-sm' }, '📥 Thu bài ' + rows.length + ' em');
      b.addEventListener('click', function () {
        busy(b, true, 'Đang thu…');
        api('collectDrafts', { assignmentId: a.id, usernames: rows.map(function (x) { return x.username; }) }).then(function (r) {
          toast('Đã thu ' + r.collected.length + ' bài từ bản nháp.' + (r.empty.length ? ' ' + r.empty.length + ' em chưa làm gì nên không có bài để thu.' : ''), r.collected.length ? 'success' : 'error');
          if (r.collected.length) renderAssignment(a.id); else busy(b, false);
        }, function (e) { busy(b, false); toast(e.message, 'error'); });
      });
      return b;
    }
    var refreshing = false;
    function refreshLive() {
      if (refreshing) return;
      refreshing = true;
      api('assignment', { id: a.id }).then(function (res) {
        refreshing = false;
        if (!res.students || !res.liveExam) return;
        list = res.students; d.students = res.students; d.liveExam = res.liveExam; d.fetchedAt = Date.now();
        drawLive(); drawList();
      }, function () { refreshing = false; });
    }
    if (livePanel) {
      var liveTimer = setInterval(function () {
        if (!document.body.contains(livePanel)) { clearInterval(liveTimer); return; }
        if (document.hidden) return;
        refreshLive();
      }, 15000);
    }

    fill(app,
      assignmentHeader(d, tools),
      whoNote,
      hiddenNote,
      livePanel,
      hasQ ? h('details', { class: 'panel key-panel' },
        h('summary', null, 'Đề & đáp án (' + d.fullQuestions.length + ' câu)'),
        h('div', { class: 'review' }, d.fullQuestions.map(function (x, i) {
          return reviewItem({ type: x.type, text: x.text, options: x.options, points: x.points,
            correctAnswer: x.type === 'mc' ? x.correct : (x.answers || []).join('  |  '), answers: x.answers, explain: x.explain, col: x.col,
            imgEl: x.image ? qImageEl({ kind: 'assignment', id: a.id, key: x.image }) : null }, i, true);
        }))) : null,
      h('div', { class: 'stats' },
        stat(count(isSub) + '/' + list.length, 'Đã nộp'),
        stat(count(isUngraded), autoOnly ? 'Chờ chốt' : 'Chờ chấm', count(isUngraded) ? 'warn' : ''),
        stat(count(isGraded), 'Đã chốt điểm'),
        stat(avgScore(list), 'Điểm trung bình')),
      classSummaryPanel(d),
      autoOnly && count(isUngraded) ? finalizeBar() : null,
      chipBar, listBox);
    drawList();
    drawLive();

    /** Bài toàn trắc nghiệm / trả lời ngắn: chốt điểm máy chấm cho cả lớp một lần. */
    function finalizeBar() {
      var n = count(isUngraded);
      var open = a.dueAt && Date.now() < new Date(a.dueAt).getTime();
      var btn = h('button', { class: 'btn' }, '✓ Chốt điểm ' + n + ' bài');
      btn.addEventListener('click', function () {
        modal('Chốt điểm ' + n + ' bài?', h('div', null,
          h('p', null, 'Điểm máy chấm (kể cả câu thầy đã sửa) của ' + n + ' bài đang chờ sẽ được công bố cho học sinh.'),
          h('p', { class: 'err' }, (open ? 'Bài còn hạn nộp đến ' + fmtDateTime(a.dueAt) + '. ' : '') + 'Sau khi chốt, các em này không sửa / nộp bổ sung được nữa.'),
          h('p', { class: 'muted small' }, 'Nên mở từng bài xem các câu trả lời ngắn máy chấm Sai trước khi chốt — có thể em viết đúng mà đáp án chưa có cách viết đó.')), function (close) {
          var ok = h('button', { class: 'btn' }, 'Chốt điểm');
          ok.addEventListener('click', function () {
            busy(ok, true, 'Đang chốt…');
            var ids = list.filter(isUngraded).map(function (x) { return x.submission.id; });
            api('finalizeAll', { assignmentId: a.id, ids: ids }).then(function (r) {
              close();
              toast('Đã chốt điểm ' + r.finalized.length + ' bài.' + (r.skipped ? ' Bỏ qua ' + r.skipped + ' bài chưa đủ điểm.' : ''), 'success');
              renderAssignment(a.id);
            }, function (e) { busy(ok, false); toast(e.message, 'error'); });
          });
          return [h('button', { class: 'btn btn-ghost', onclick: close }, 'Hủy'), ok];
        });
      });
      return h('div', { class: 'panel finalize-bar' },
        h('div', null, h('strong', null, n + ' bài máy đã chấm, chờ thầy chốt điểm'),
          h('p', { class: 'muted small' }, 'Học sinh chưa thấy điểm cho đến khi chốt. Bấm vào tên từng em để xem và sửa điểm nếu máy chấm sai.')),
        btn);
    }
  }

  /** Khung tổng hợp: mặc định thu gọn, chỉ tính số liệu khi thầy bấm mở (trang chấm bài mở nhanh hơn). */
  function classSummaryPanel(d) {
    var qs = d.fullQuestions || [];
    var list = d.students || [];
    if (!qs.length || !window.QuizFormat || !window.QuizFormat.classStats) return null;
    if (!list.some(function (x) { return x.submission; })) return null;
    var body = h('div', { class: 'cs-body' }, h('p', { class: 'muted small' }, 'Đang tổng hợp…'));
    var box = h('details', { class: 'panel class-summary' }, h('summary', null, '📊 Tổng hợp bài làm cả lớp'), body);
    var built = false;
    box.addEventListener('toggle', function () {
      if (!box.open || built) return;
      built = true;
      // Để trình duyệt kịp vẽ chữ "Đang tổng hợp…" rồi mới tính.
      setTimeout(function () {
        var nodes = classSummaryBody(d);
        if (nodes) fill(body, nodes);
        else fill(body, h('p', { class: 'muted small' }, 'Chưa có bài nộp để tổng hợp.'));
      }, 20);
    });
    return box;
  }

  function classSummaryBody(d) {
    var a = d.assignment;
    var qs = d.fullQuestions || [];
    var list = d.students || [];
    var st = window.QuizFormat.classStats(qs, list);
    if (!st.total) return null;

    var pendingTotal = 0;
    var needFix = [];
    var goodNums = [];
    var ungradedNums = [];
    st.items.forEach(function (it) {
      pendingTotal += it.pending;
      if (it.scored === 0) ungradedNums.push(it.index + 1);
      else if (it.level === 'weak' || it.level === 'watch') needFix.push(it);
      else if (it.level === 'good') goodNums.push(it.index + 1);
    });
    needFix.sort(function (x, y) {
      if (x.avgRatio !== y.avgRatio) return x.avgRatio - y.avgRatio;
      return x.index - y.index;
    });

    function rightAnswerText(q) {
      if (q.type === 'mc') {
        var c = q.correct;
        var opt = q.options && q.options[c] != null ? String(q.options[c]) : '';
        return (typeof c === 'number' ? String.fromCharCode(65 + c) : '') + (opt ? '. ' + opt : '');
      }
      if (q.type === 'short') return (q.answers || []).join(' | ');
      if (q.type === 'col') {
        var CL = window.QuizFormat.colLayout(q.col);
        return CL ? CL.rows.map(function (r) { return r.value; }).join(' / ') : '';
      }
      if (q.type === 'fill') {
        return (q.answers || []).map(function (arr, k) {
          return 'Ô ' + (k + 1) + ': ' + (arr || []).join(' | ');
        }).join('; ');
      }
      if (q.type === 'essay') return q.explain ? String(q.explain) : '';
      return '';
    }

    function essayAiReasons(qIdx) {
      var out = [];
      for (var i = 0; i < list.length && out.length < 8; i++) {
        var s = list[i] && list[i].submission;
        if (!s || (s.status !== 'submitted' && s.status !== 'returned')) continue;
        var items = s.ai && Array.isArray(s.ai.items) ? s.ai.items : [];
        for (var j = 0; j < items.length && out.length < 8; j++) {
          var it = items[j];
          // Chỉ lấy nhận xét của bài chưa đạt đủ điểm; bài đúng không giúp gì cho việc chữa.
          if (it && it.q === qIdx && it.reason && String(it.reason).trim() && !(Number(it.score) >= Number(qs[qIdx].points || 1))) {
            out.push(String(it.reason).trim());
          }
        }
      }
      return out;
    }

    var fixNodes = needFix.length ? h('div', { class: 'cs-items' }, needFix.map(function (it) {
      var q = qs[it.index] || {};
      var pct = Math.round((it.avgRatio || 0) * 100);
      var pill = it.level === 'weak'
        ? h('span', { class: 'pill p-bad' }, 'Cần chữa')
        : h('span', { class: 'pill p-wait' }, 'Nên xem lại');
      var ansStr = rightAnswerText(q);
      var reasons = q.type === 'essay' ? essayAiReasons(it.index) : [];

      return h('details', { class: 'cs-item' },
        h('summary', { class: 'cs-item-sum' },
          h('strong', { class: 'cs-qnum' }, 'Câu ' + (it.index + 1)),
          pill,
          h('span', { class: 'cs-bar' }, h('span', { class: 'cs-bar-fill ' + it.level, style: 'width:' + pct + '%' })),
          h('strong', { class: 'cs-pct' }, pct + '%'),
          h('span', { class: 'muted small cs-counts' },
            'Sai ' + (it.wrongCount - it.blankZero) + ' · Đúng một phần ' + it.partialCount + ' · Bỏ trống ' + it.blankZero + ' / ' + it.scored + ' bài')),
        h('div', { class: 'cs-item-body' },
          h('div', { class: 'cs-qtext prewrap' }, qNodes(q.text || '')),
          ansStr ? h('div', { class: 'cs-row' },
            h('strong', null, q.type === 'essay' ? 'Hướng dẫn chấm: ' : 'Đáp án đúng: '),
            mathNodes(ansStr)) : null,
          it.wrongAnswers && it.wrongAnswers.length ? h('div', { class: 'cs-row' },
            h('strong', null, 'Câu trả lời sai phổ biến:'),
            h('ul', { class: 'cs-list' }, it.wrongAnswers.map(function (w) {
              return h('li', null, mathNodes(w.answer), ' — ' + w.count + ' em');
            }))) : null,
          it.blanks && it.blanks.length ? h('div', { class: 'cs-row' },
            h('strong', null, 'Theo từng ô:'),
            h('ul', { class: 'cs-list' }, it.blanks.map(function (b, k) {
              var wNodes = b.wrongAnswers && b.wrongAnswers.length ? [
                ' — sai phổ biến: ',
                b.wrongAnswers.map(function (w, wi) {
                  return h('span', null, wi ? '; ' : '', mathNodes(w.answer), ' — ' + w.count + ' em');
                })
              ] : null;
              return h('li', null, 'Ô ' + (k + 1) + ': ' + b.correctCount + '/' + b.total + ' đúng', wNodes);
            }))) : null,
          it.wrongNames && it.wrongNames.length ? h('div', { class: 'cs-row' },
            h('strong', null, 'Học sinh chưa đạt (' + it.wrongNames.length + '): '),
            h('span', { class: 'cs-names' }, it.wrongNames.join(', '))) : null,
          reasons.length ? h('div', { class: 'cs-row' },
            h('strong', null, 'Nhận xét từ Gemini:'),
            h('ul', { class: 'cs-list' }, reasons.map(function (r) {
              return h('li', null, mathNodes(r));
            }))) : null));
    })) : h('p', { class: 'muted small' }, 'Lớp làm tốt tất cả các câu đã chấm 👍');

    var weakStudents = st.students.filter(function (stu) {
      return stu.ratio !== null && stu.ratio < 0.5 - 1e-9;
    }).slice(0, 10);

    var aiBtn = h('button', { type: 'button', class: 'btn btn-ai' },
      d.aiSummary ? '✨ Tóm tắt lại' : '✨ Gemini tóm tắt phần lớp còn yếu');
    var aiBox = h('div', { class: 'cs-ai-box' });

    function drawAiBox() {
      var sum = d.aiSummary;
      aiBtn.textContent = sum ? '✨ Tóm tắt lại' : '✨ Gemini tóm tắt phần lớp còn yếu';
      if (!sum) { fill(aiBox); aiBox.hidden = true; return; }
      aiBox.hidden = false;
      var weakList = Array.isArray(sum.weak) ? sum.weak : [];
      fill(aiBox,
        weakList.length ? h('div', { class: 'cs-ai-list' }, weakList.map(function (w) {
          var qLabel = Array.isArray(w.questions) && w.questions.length ? ' (Câu ' + w.questions.join(', ') + ')' : '';
          return h('div', { class: 'cs-ai-item' },
            h('div', { class: 'cs-ai-topic' }, h('strong', null, w.topic || ''), qLabel),
            w.why ? h('p', { class: 'small' }, 'Lỗi chính: ', mathNodes(w.why)) : null,
            w.fix ? h('p', { class: 'small' }, 'Cách chữa: ', mathNodes(w.fix)) : null);
        })) : null,
        sum.note ? h('p', { class: 'small cs-ai-note' }, mathNodes(sum.note)) : null,
        h('p', { class: 'muted small' },
          'Tóm tắt lúc ' + fmtDateTime(sum.at) + ' trên ' + sum.count + ' bài' + aiUsageText(sum.usage) +
          (st.total !== sum.count ? ' · có bài mới, nên tóm tắt lại' : '')));
    }
    drawAiBox();

    aiBtn.addEventListener('click', function () {
      busy(aiBtn, true, 'Gemini đang tóm tắt…');
      var t0 = Date.now();
      var timer = setInterval(function () {
        aiBtn.textContent = 'Gemini đang tóm tắt… ' + Math.round((Date.now() - t0) / 1000) + ' giây';
      }, 1000);
      var stop = function () { clearInterval(timer); busy(aiBtn, false); };
      api('aiClassSummary', { assignmentId: a.id }).then(function (r) {
        d.aiSummary = r.summary;
        stop();
        drawAiBox();
      }, function (e) {
        stop();
        aiBtn.textContent = d.aiSummary ? '✨ Tóm tắt lại' : '✨ Gemini tóm tắt phần lớp còn yếu';
        toast(e.message, 'error');
      });
    });

    return [
        h('p', { class: 'muted small cs-meta' },
          'Tính trên ' + st.total + '/' + list.length + ' bài đã nộp' +
          (pendingTotal ? ' · còn ' + pendingTotal + ' lượt câu tự luận chưa chấm, số liệu sẽ đổi sau khi chấm' : '')),
        h('div', { class: 'cs-section' },
          h('h3', { class: 'cs-title' }, 'Câu cần chữa'),
          fixNodes,
          goodNums.length ? h('p', { class: 'muted small cs-extra' }, 'Các câu làm tốt: ' + goodNums.join(', ')) : null,
          ungradedNums.length ? h('p', { class: 'muted small cs-extra' }, 'Chưa chấm: ' + ungradedNums.join(', ')) : null),
        weakStudents.length ? h('div', { class: 'cs-section' },
          h('h3', { class: 'cs-title' }, 'Học sinh cần kèm'),
          h('ul', { class: 'cs-list cs-students' }, weakStudents.map(function (stu) {
            return h('li', null,
              h('strong', null, stu.fullName),
              ' — ' + Math.round(stu.ratio * 100) + '%' +
              (stu.wrongQuestions.length ? ' · sai câu ' + stu.wrongQuestions.join(', ') : ''));
          }))) : null,
        h('div', { class: 'cs-section cs-ai-wrap' },
          aiBtn,
          aiBox)];
  }

  function stat(value, label, cls) {
    return h('div', { class: 'stat ' + (cls || '') }, h('strong', null, String(value)), h('span', null, label));
  }
  function avgScore(list) {
    var g = list.filter(function (x) { return x.submission && x.submission.status === 'returned'; });
    if (!g.length) return '–';
    return fmtScore(g.reduce(function (n, x) { return n + x.submission.score; }, 0) / g.length);
  }
  function initials(name) {
    var parts = String(name).trim().split(/\s+/);
    return (parts.length > 1 ? parts[parts.length - 2][0] + parts[parts.length - 1][0] : parts[0].slice(0, 2)).toUpperCase();
  }

  /** Ảnh bài làm chụp nằm ngang: xoay từng 90°, nhớ góc xoay trong phiên (file gốc không đổi). */
  var turnOf = {};
  function turnedUrl(key, r) {
    var deg = turnOf[key] || 0;
    if (!deg) return Promise.resolve(blobUrl(r));
    r.turned = r.turned || {};
    if (r.turned[deg]) return Promise.resolve(r.turned[deg]);
    return new Promise(function (resolve, reject) {
      var im = new Image();
      im.onload = function () {
        var side = deg % 180 !== 0;
        var cv = document.createElement('canvas');
        cv.width = side ? im.naturalHeight : im.naturalWidth;
        cv.height = side ? im.naturalWidth : im.naturalHeight;
        var g = cv.getContext('2d');
        g.translate(cv.width / 2, cv.height / 2);
        g.rotate(deg * Math.PI / 180);
        g.drawImage(im, -im.naturalWidth / 2, -im.naturalHeight / 2);
        resolve(r.turned[deg] = cv.toDataURL('image/jpeg', 0.92));
      };
      im.onerror = function () { reject(new Error('Không xoay được ảnh này.')); };
      im.src = blobUrl(r);
    });
  }
  function turnBtn(key, r, img, cls) {
    return h('button', { type: 'button', class: cls, 'aria-label': 'Xoay ảnh', title: 'Xoay ảnh 90°', onclick: function () {
      turnOf[key] = ((turnOf[key] || 0) + 90) % 360;
      turnedUrl(key, r).then(function (u) { img.src = u; }, function (e) { toast(e.message, 'error'); });
    } }, '⟳');
  }

  function workImage(s, f) {
    var key = 'sub:' + s.id + ':' + f.id;
    var fetcher = function () { return api('submissionFile', { submissionId: s.id, fileId: f.id }); };
    if (/^image\//.test(f.mimeType)) {
      var holder = h('div', { class: 'work-img' }, loading('Đang tải ảnh…'));
      getBlob(key, fetcher).then(function (r) {
        var img = h('img', { alt: f.name });
        var show = function () { turnedUrl(key, r).then(function (u) { img.src = u; }, function () { img.src = blobUrl(r); }); };
        show();
        img.addEventListener('click', function () { openViewer(f.name, key, fetcher, show); });
        fill(holder, img, turnBtn(key, r, img, 'work-turn'));
      }, function (e) { fill(holder, h('p', { class: 'err' }, e.message)); });
      return holder;
    }
    var k = fileKind(f.mimeType, f.name);
    return h('div', { class: 'file-row' }, h('span', { class: 'kind sm ' + k[1] }, k[0]), h('span', { class: 'file-name' }, f.name), fileButtons(f.name, f, key, fetcher));
  }

  /** Màn chấm bài. Có câu hỏi: máy đã chấm trắc nghiệm/trả lời ngắn, giáo viên nhập điểm từng câu tự luận. */
  /** Ô "Cách Gemini nhận xét": giáo viên tự viết yêu cầu, máy nhớ cho các lần chấm sau. */
  function aiStyleBox() {
    var ta = h('textarea', { rows: '4', maxlength: '500', 'aria-label': 'Cách Gemini nhận xét', disabled: true });
    var saveBtn = h('button', { type: 'button', class: 'btn btn-sm', disabled: true }, 'Lưu');
    var resetBtn = h('button', { type: 'button', class: 'btn btn-sm btn-ghost', disabled: true }, 'Về mặc định');
    var note = h('p', { class: 'muted small' }, 'Đang tải…');
    var defaultStyle = '';
    var loaded = false;
    function setBusy(on) { ta.disabled = saveBtn.disabled = resetBtn.disabled = on; }
    function save(text) {
      setBusy(true);
      api('saveAiStyle', { style: text }).then(function (r) {
        ta.value = r.style;
        setBusy(false);
        toast('Đã lưu. Áp dụng từ lần Gemini chấm tiếp theo.', 'success');
      }, function (e) { setBusy(false); toast(e.message, 'error'); });
    }
    saveBtn.addEventListener('click', function () { save(ta.value); });
    resetBtn.addEventListener('click', function () { save(defaultStyle); });
    var box = h('details', { class: 'ai-style' },
      h('summary', null, '⚙️ Cách Gemini nhận xét'),
      ta,
      note,
      h('div', { class: 'ai-style-btns' }, saveBtn, resetBtn));
    box.addEventListener('toggle', function () {
      if (!box.open || loaded) return;
      loaded = true;
      api('aiStyle', {}).then(function (r) {
        defaultStyle = r.defaultStyle;
        ta.value = r.style;
        setBusy(false);
        note.textContent = 'Áp dụng cho các lần chấm sau; bài đã chấm cần bấm "Gemini chấm lại". Chỉ đổi cách viết nhận xét, không đổi cách cho điểm.';
      }, function (e) { loaded = false; note.textContent = e.message; });
    });
    return box;
  }

  function gradeView(d, index) {
    var a = d.assignment;
    var x = d.students[index];
    var s = x.submission;
    var qs = d.fullQuestions || [];
    var hasQ = qs.length && s.itemScores;
    var fb = h('textarea', { rows: '4', maxlength: '3000', placeholder: 'Nhận xét cho học sinh (không bắt buộc)' });
    fb.value = s.feedback || '';
    var nextUngraded = function () {
      for (var i = 1; i <= d.students.length; i++) {
        var j = (index + i) % d.students.length;
        var y = d.students[j];
        if (y.submission && y.submission.status === 'submitted' && j !== index) return j;
      }
      return -1;
    };

    var score = null;
    var essayInputs = {};
    var aiBoxes = {}; // ô hiện gợi ý của Gemini: theo chỉ số câu, hoặc 'all' khi chấm cả bài
    var totalEl = h('strong', { class: 'total-score' });
    var work;
    var side;

    var autoInputs = {}; // ô điểm câu trắc nghiệm / trả lời ngắn (máy chấm sẵn, thầy sửa được)
    function sumInputs(map) {
      var t = 0;
      Object.keys(map).forEach(function (i) { var v = Number(String(map[i].value).replace(',', '.')); if (!isNaN(v)) t += v; });
      return t;
    }
    function drawTotal() {
      totalEl.textContent = fmtScore(sumInputs(autoInputs) + sumInputs(essayInputs)) + ' / ' + fmtScore(a.maxScore);
    }

    if (hasQ) {
      var answers = s.answers || [];
      var general = s.files.filter(function (f) { return f.q === null || f.q === undefined; });
      work = h('div', { class: 'grade-work' },
        s.text ? h('div', { class: 'panel prewrap' }, h('strong', null, 'Lời nhắn: '), s.text) : null,
        general.map(function (f) { return workImage(s, f); }),
        qs.map(function (q, i) {
          var ans = answers[i];
          var head = h('div', { class: 'review-head' }, h('span', { class: 'q-num' }, 'Câu ' + (i + 1) + ' · ' + TYPE_LABEL[q.type] + ' · ' + fmtScore(q.points) + 'đ'));
          if (q.type !== 'essay') {
            var machine = s.auto && s.auto[i] != null ? s.auto[i] : (s.itemScores ? s.itemScores[i] || 0 : 0); // điểm máy chấm
            var ok = machine > 0;
            var cur = s.itemScores && s.itemScores[i] != null ? s.itemScores[i] : machine;
            var ainp = h('input', { type: 'text', inputmode: 'decimal', class: 'essay-score sm', 'aria-label': 'Điểm câu ' + (i + 1), value: String(cur).replace('.', ',') });
            var row = h('div', { class: 'panel review-item compact ' + (ok ? 'is-ok' : 'is-bad') });
            var mark = function () {
              var v = Number(String(ainp.value).replace(',', '.'));
              row.classList.toggle('overridden', String(ainp.value).trim() !== '' && v !== machine);
              drawTotal();
            };
            ainp.addEventListener('input', mark);
            autoInputs[i] = ainp;

            var qBody;
            if (q.type === 'col') {
              var CLg = window.QuizFormat.colLayout(q.col);
              head.appendChild(h('span', { class: 'pill ' + (machine >= q.points ? 'p-done' : machine > 0 ? 'p-wait' : 'p-bad') },
                'Máy: ' + fmtScore(machine) + '/' + fmtScore(q.points) + 'đ'));
              qBody = [h('p', { class: 'q-text sm prewrap' }, qNodes(q.text)),
                Array.isArray(ans) ? colGrid(q.col, ans, { static: true, rowsOk: window.QuizFormat.colRowsOk(q, ans), correct: CLg ? CLg.rows.map(function (r) { return r.value; }) : null })
                  : h('p', { class: 'muted' }, 'Học sinh bỏ trống câu này.')];
            } else if (q.type === 'fill') {
              var bCount = window.QuizFormat ? window.QuizFormat.blankCount(q.text) : 2;
              var blanksOk = [];
              var studentAns = Array.isArray(ans) ? ans : [];
              for (var b = 0; b < bCount; b++) {
                blanksOk.push(window.QuizFormat.isCorrect({ type: 'short', answers: q.answers[b] }, studentAns[b] || ''));
              }
              var rightBlanks = (q.answers || []).map(function (a) { return Array.isArray(a) ? a[0] : a; });
              var tooltips = (q.answers || []).map(function (a, idx) {
                return 'Ô ' + (idx + 1) + ': ' + (blanksOk[idx] ? 'Đúng' : 'Sai (đáp án: ' + (Array.isArray(a) ? a.join(' | ') : a) + ')');
              });
              head.appendChild(h('span', { class: 'pill ' + (machine >= q.points ? 'p-done' : machine > 0 ? 'p-wait' : 'p-bad') },
                'Máy: ' + fmtScore(machine) + '/' + fmtScore(q.points) + 'đ'));
              qBody = h('div', { class: 'q-text sm prewrap fill-wrap' },
                fillNodes(q.text, studentAns, {
                  static: true,
                  blanks: blanksOk,
                  correctAnswers: rightBlanks,
                  tooltips: tooltips
                }));
            } else {
              var said = q.type === 'mc' ? (ans === null || ans === undefined ? '(bỏ trống)' : String.fromCharCode(65 + ans) + '. ' + (q.options[ans] || ''))
                : (ans === null || ans === '' ? '(bỏ trống)' : ans);
              var right = q.type === 'mc' ? String.fromCharCode(65 + q.correct) + '. ' + q.options[q.correct] : (q.answers || []).join(' | ');
              head.appendChild(h('span', { class: 'pill ' + (ok ? 'p-done' : 'p-bad') }, 'Máy: ' + (ok ? 'Đúng' : 'Sai')));
              qBody = [
                h('p', { class: 'q-text sm prewrap' }, qNodes(q.text)),
                h('p', { class: 'small' }, 'Học sinh: ', h('strong', { class: ok ? 'ok' : 'err' }, mathNodes(said)), ok ? null : [' · Đáp án: ', h('strong', { class: 'ok' }, mathNodes(right))])
              ];
            }

            fill(row, head,
              qBody,
              q.image ? qImageEl({ kind: 'assignment', id: a.id, key: q.image }) : null,
              h('div', { class: 'essay-score-row auto-row' },
                h('span', null, 'Điểm:'), ainp, h('span', { class: 'muted' }, '/ ' + fmtScore(q.points)),
                h('button', { type: 'button', class: 'chip-btn', onclick: function () { ainp.value = String(q.points).replace('.', ','); mark(); } }, 'Cho đúng'),
                h('button', { type: 'button', class: 'chip-btn', onclick: function () { ainp.value = '0'; mark(); } }, 'Cho sai'),
                h('span', { class: 'override-tag' }, 'Thầy đã sửa điểm máy chấm')));
            mark();
            return row;
          }
          var inp = h('input', { type: 'text', inputmode: 'decimal', class: 'essay-score', placeholder: '0–' + fmtScore(q.points),
            value: s.itemScores && s.itemScores[i] != null ? String(s.itemScores[i]).replace('.', ',') : '' });
          inp.addEventListener('input', drawTotal);
          essayInputs[i] = inp;
          var photos = s.files.filter(function (f) { return f.q === i; });
          aiBoxes[i] = h('div', { class: 'ai-note', hidden: true });
          return h('div', { class: 'panel review-item essay-grade' }, head,
            h('p', { class: 'q-text sm prewrap' }, qNodes(q.text)),
            q.image ? qImageEl({ kind: 'assignment', id: a.id, key: q.image }) : null,
            q.explain ? h('div', { class: 'explain' }, h('strong', null, 'Hướng dẫn chấm: '), h('span', { class: 'prewrap' }, mathNodes(q.explain))) : null,
            ans ? h('div', { class: 'essay-answer prewrap' }, mathNodes(ans)) : null,
            photos.map(function (f) { return workImage(s, f); }),
            !ans && !photos.length ? h('p', { class: 'muted' }, 'Học sinh bỏ trống câu này.') : null,
            aiBoxes[i],
            h('div', { class: 'essay-score-row' },
              h('span', null, 'Điểm câu ' + (i + 1) + ':'), inp, h('span', { class: 'muted' }, '/ ' + fmtScore(q.points)),
              [q.points, q.points / 2, 0].map(function (v) {
                return h('button', { type: 'button', class: 'chip-btn', onclick: function () { inp.value = String(v).replace('.', ','); drawTotal(); } }, fmtScore(v));
              })));
        }));
      side = h('div', { class: 'grade-side' },
        h('div', { class: 'total-box' }, h('span', { class: 'muted small' }, 'Tổng điểm'), totalEl,
          h('span', { class: 'muted small' }, Object.keys(essayInputs).length ? 'Trắc nghiệm, trả lời ngắn + tự luận' : 'Máy đã chấm sẵn, thầy sửa từng câu nếu cần'),
          s.status !== 'returned' ? h('span', { class: 'pill p-wait' }, 'Học sinh chưa thấy điểm') : null),
        Object.keys(essayInputs).length ? aiPanel() : null,
        field('Nhận xét', fb),
        s.status === 'returned' ? h('p', { class: 'muted small' }, 'Đã chấm ' + fmtDateTime(s.gradedAt) + ' · ' + s.gradedBy) : null);
      drawTotal();
    } else {
      score = h('input', { type: 'text', inputmode: 'decimal', class: 'score-input', value: s.score != null ? String(s.score).replace('.', ',') : '', placeholder: '0–' + a.maxScore });
      work = h('div', { class: 'grade-work' },
        s.text ? h('div', { class: 'panel prewrap' }, s.text) : null,
        s.files.map(function (f) { return workImage(s, f); }),
        !s.text && !s.files.length ? h('p', { class: 'muted' }, 'Bài nộp trống.') : null);
      side = h('div', { class: 'grade-side' },
        h('label', { class: 'field' }, h('span', null, 'Điểm (thang ' + fmtScore(a.maxScore) + ')'), score),
        h('div', { class: 'quick-scores' }, quickScores(a.maxScore).map(function (v) {
          return h('button', { type: 'button', class: 'chip-btn', onclick: function () { score.value = String(v).replace('.', ','); } }, fmtScore(v));
        })),
        (aiBoxes.all = h('div', { class: 'ai-note', hidden: true })),
        aiPanel(),
        field('Nhận xét', fb),
        s.status === 'returned' ? h('p', { class: 'muted small' }, 'Đã chấm ' + fmtDateTime(s.gradedAt) + ' bởi ' + s.gradedBy) : null);
    }

    /* ── Gemini gợi ý điểm: chỉ điền sẵn, giáo viên xem lại rồi bấm Lưu điểm ── */
    var aiFeedback = '';
    var aiFbBox;
    function aiPanel() {
      var btn = h('button', { type: 'button', class: 'btn btn-ai' }, s.ai ? '✨ Gemini chấm lại' : '✨ Gemini gợi ý điểm');
      aiFbBox = h('div', { class: 'ai-fb', hidden: true });
      btn.addEventListener('click', function () {
        busy(btn, true, 'Gemini đang đọc bài…');
        var t0 = Date.now();
        var timer = setInterval(function () { btn.textContent = 'Gemini đang đọc bài… ' + Math.round((Date.now() - t0) / 1000) + ' giây'; }, 1000);
        var stop = function () { clearInterval(timer); busy(btn, false); };
        api('aiGrade', { submissionId: s.id }).then(function (r) {
          s.ai = r.ai;
          stop();
          btn.textContent = '✨ Gemini chấm lại';
          applyAi(r.ai, true);
          toast('Đã điền điểm Gemini gợi ý. Thầy xem lại từng câu rồi bấm Chốt điểm.', 'success');
        }, function (e) { stop(); toast(e.message, 'error'); });
      });
      return h('div', { class: 'ai-panel' }, btn,
        h('p', { class: 'muted small' }, 'Gemini đọc ảnh bài làm và hướng dẫn chấm rồi điền sẵn điểm (thường 20–60 giây, đừng đóng cửa sổ). Thầy xem lại trước khi lưu.'),
        aiStyleBox(),
        aiFbBox);
    }
    function scoreInput(q) { return q === null || q === undefined ? score : essayInputs[q]; }
    function applyAi(ai, force) {
      var lines = [];
      (ai.items || []).forEach(function (it) {
        var key = it.q === null || it.q === undefined ? 'all' : it.q;
        var box = aiBoxes[key];
        var inp = scoreInput(it.q);
        if (!box || !inp) return;
        if (!inp._aiWatch) { inp._aiWatch = true; inp.addEventListener('input', function () { inp.classList.remove('ai-filled'); }); }
        if (it.score !== null && (force || (!inp.value && s.status !== 'returned'))) {
          inp.value = String(it.score).replace('.', ',');
          inp.classList.add('ai-filled');
        }
        var useBtn = it.score === null ? null : h('button', { type: 'button', class: 'chip-btn', onclick: function () {
          inp.value = String(it.score).replace('.', ','); inp.classList.add('ai-filled'); if (hasQ) drawTotal();
        } }, 'Dùng ' + fmtScore(it.score) + 'đ');
        fill(box,
          h('div', { class: 'ai-head' }, h('strong', null, '✨ Gemini: ' + (it.score === null ? 'chưa chấm được' : fmtScore(it.score) + 'đ')),
            it.unsure ? h('span', { class: 'pill p-wait' }, 'Cần xem kỹ') : null, useBtn),
          it.reason ? h('p', { class: 'small' }, it.reason) : null,
          it.comment ? h('p', { class: 'small muted' }, 'Nhận xét: ' + it.comment) : null);
        box.hidden = false;
        if (it.comment) lines.push((hasQ && (ai.items || []).length > 1 ? 'Câu ' + (it.q + 1) + ': ' : '') + it.comment);
      });
      aiFeedback = [ai.feedback].concat(lines).filter(Boolean).join('\n');
      if (aiFeedback && (force || !fb.value.trim()) && !(s.status === 'returned' && !force)) fb.value = aiFeedback;
      if (aiFbBox) {
        fill(aiFbBox,
          ai.skipped ? h('p', { class: 'small err' }, ai.skipped + ' file không gửi được cho Gemini (quá lớn hoặc không phải ảnh/PDF) – thầy tự xem phần đó.') : null,
          aiFeedback ? h('button', { type: 'button', class: 'chip-btn', onclick: function () { fb.value = aiFeedback; } }, 'Dùng nhận xét của Gemini') : null,
          h('span', { class: 'muted small' }, 'Gợi ý lúc ' + fmtDateTime(ai.at) + (ai.secs ? ' · ' + ai.secs + ' giây' : '') + aiUsageText(ai.usage)));
        aiFbBox.hidden = false;
      }
      if (hasQ) drawTotal();
    }
    if (s.ai) applyAi(s.ai, false);

    var title = x.fullName + ' · nộp ' + fmtDateTime(s.submittedAt) + (s.late ? ' (muộn)' : '');
    modal(title, h('div', { class: 'grade' }, work, side), function (close) {
      function save(next) {
        var btn = next ? nextBtn : saveBtn;
        var params = { submissionId: s.id, feedback: fb.value };
        if (hasQ) {
          params.scores = {};
          Object.keys(autoInputs).forEach(function (i) { params.scores[i] = autoInputs[i].value; });
          Object.keys(essayInputs).forEach(function (i) { params.scores[i] = essayInputs[i].value; });
          params.essayScores = {}; // máy chủ cũ chỉ hiểu essayScores
          Object.keys(essayInputs).forEach(function (i) { params.essayScores[i] = essayInputs[i].value; });
        } else params.score = score.value;
        // Kiểm điểm ngay tại máy (cùng quy tắc với grade_ trong Code.gs) rồi mới gửi ngầm.
        var num = function (v) { v = String(v === null || v === undefined ? '' : v).replace(',', '.').trim(); return v === '' ? NaN : Number(v); };
        var r2 = function (n) { return Math.round(n * 100) / 100; };
        var guess = Object.assign({}, s, { status: 'returned', feedback: fb.value.trim(), gradedBy: me.fullName || me.username, gradedAt: new Date().toISOString() });
        if (hasQ) {
          guess.itemScores = s.itemScores.slice();
          for (var i = 0; i < qs.length; i++) {
            if (params.scores[i] === undefined) continue;
            var v = num(params.scores[i]);
            if (isNaN(v) || v < 0 || v > Number(qs[i].points)) return toast('Câu ' + (i + 1) + ': điểm phải là số từ 0 đến ' + fmtScore(qs[i].points) + '.', 'error');
            guess.itemScores[i] = r2(v);
          }
          guess.score = r2(guess.itemScores.reduce(function (t, y) { return t + Number(y || 0); }, 0));
        } else {
          var sc = num(params.score);
          if (isNaN(sc) || sc < 0 || sc > a.maxScore) return toast('Điểm phải là số từ 0 đến ' + fmtScore(a.maxScore) + '.', 'error');
          guess.score = r2(sc);
        }
        busy(btn, true);
        x.submission = guess;
        rememberTeacherView(d);
        sendLater('grade', params, {
          what: 'điểm của ' + x.fullName,
          ok: function (r) {
            if (r.submission.ai === undefined) r.submission.ai = s.ai || null;
            if (x.submission === guess) x.submission = r.submission;
            toast('Đã chốt điểm cho ' + x.fullName + '. Học sinh đã xem được điểm.', 'success');
          },
          fail: function () { if (x.submission === guess) x.submission = s; if (!document.querySelector('.overlay')) redrawTeacher(d); },
          redo: function () { x.submission = guess; if (!document.querySelector('.overlay')) redrawTeacher(d); }
        });
        close();
        var n = nextUngraded();
        if (next && n >= 0) gradeView(d, n); else drawAssignmentTeacher(d);
      }
      var again = s.status === 'returned';
      var saveBtn = h('button', { class: 'btn btn-ghost' }, again ? 'Lưu điểm' : 'Chốt điểm');
      var nextBtn = h('button', { class: 'btn' }, 'Chốt & chấm bài tiếp');
      saveBtn.addEventListener('click', function () { save(false); });
      nextBtn.addEventListener('click', function () { save(true); });
      var reopen = s.status !== 'reopened' ? h('button', { class: 'btn btn-ghost', title: 'Cho học sinh sửa và nộp lại (kể cả khi đã quá hạn). Bài đã chốt điểm thì sao giữ theo điểm đã chốt, nộp lại chỉ đổi điểm.', onclick: function () {
        // Chờ các điểm đang gửi ngầm xong đã, để không bị ghi đè ngược thứ tự.
        sendChain.then(function () { return api('grade', { submissionId: s.id, reopen: true }); }).then(function (r) {
          x.submission = r.submission;
          close();
          toast(s.status === 'returned' ? 'Đã mở lại cho học sinh nộp lại. Sao giữ theo điểm đã chốt.' : 'Đã mở lại cho học sinh nộp lại.', 'success');
          drawAssignmentTeacher(d);
        }, function (e) { toast(e.message, 'error'); });
      } }, 'Cho nộp lại') : null;
      return [reopen, h('span', { class: 'spacer' }), saveBtn, nextUngraded() >= 0 ? nextBtn : null];
    }, { wide: true, noFocus: true });
  }

  function quickScores(max) {
    if (max === 10) return [10, 9, 8, 7, 6, 5];
    if (max === 100) return [100, 90, 80, 70, 60, 50];
    return [max, max * 0.8, max * 0.6, max * 0.5].map(function (v) { return Math.round(v * 4) / 4; });
  }

  /* ═════════ Luyện tập ═════════ */

  function renderQuiz(id) {
    var key = 'quiz:' + id;
    if (!viewCache[key]) fill(app, loading());
    showCached(key, function () { return loadItem('luyen', id); }, function (d) {
      if (d.quiz.mode === 'flash') {
        if (d.canEdit) drawQuizTeacher(d); else drawFlashStart(d);
      } else {
        if (d.canEdit) drawQuizTeacher(d); else drawQuizStart(d);
      }
    }, function (e) {
      fill(app, h('a', { href: '#/', class: 'back' }, '← Trang chủ'), errorBox(e.message, function () { renderQuiz(id); }));
    }, viewBusy);
  }

  function quizHeader(d, extra) {
    var q = d.quiz;
    var br = q.branch || d.branch || '';
    var metaText = q.mode === 'flash'
      ? (q.count + ' thẻ · Tự do ôn tập')
      : (q.count + ' câu' + (q.timeLimit ? ' · ' + q.timeLimit + ' phút' : ' · không giới hạn thời gian'));
    return [
      h('a', { href: '#/khoa/' + encodeURIComponent(d.course.id), class: 'back', onclick: br ? function () { setActiveBranch(d.course.id, br); } : null },
        '← ' + (br ? br + ' · ' : '') + d.course.name + ' · ' + d.course.grade),
      h('div', { class: 'page-head course-head', style: '--c:' + courseColor(d.course.id) },
        h('span', { class: 'tag' }, [br, q.topic].filter(Boolean).join(' · ') || (q.mode === 'flash' ? 'Flashcard' : 'Luyện tập')),
        h('h1', null, q.title),
        h('p', { class: 'head-meta muted' }, metaText),
        extra || null)
    ];
  }

  function drawQuizStart(d) {
    var q = d.quiz;
    var best = d.myAttempts.reduce(function (b, t) { return !b || t.score > b.score ? t : b; }, null);
    fill(app,
      quizHeader(d),
      h('div', { class: 'panel quiz-start' },
        q.description ? h('p', { class: 'prewrap' }, q.description) : null,
        h('div', { class: 'stats' },
          stat(q.count, 'câu hỏi'),
          stat(q.timeLimit ? q.timeLimit + "'" : '∞', 'thời gian'),
          stat(best ? best.score + '/' + best.total : '–', 'điểm cao nhất'),
          stat(d.myAttempts.length, 'lần đã làm')),
        h('button', { class: 'btn btn-lg', onclick: function () { takeQuiz(d); } }, d.myAttempts.length ? 'Làm lại' : 'Bắt đầu làm bài')),
      d.myAttempts.length ? [
        h('h2', { class: 'section-title' }, 'Các lần đã làm'),
        h('div', { class: 'task-list compact' }, d.myAttempts.map(function (t) {
          return h('button', { class: 'task', onclick: function () { showAttempt(d, t.id); } },
            h('span', { class: 'kind ' + (t.score === t.total ? 'k-done' : 'k-quiz') }, t.score + '/' + t.total),
            h('div', { class: 'task-main' }, h('strong', null, 'Lần làm ' + fmtDateTime(t.submittedAt)), h('span', { class: 'muted small' }, Math.round(t.score / t.total * 100) + '% số câu đúng')),
            h('span', { class: 'chev' }, '›'));
        }))] : null);
  }

  function showAttempt(d, attemptId) {
    fill(app, loading());
    api('attempt', { attemptId: attemptId }).then(function (r) { drawResult(d, r); }, function (e) { toast(e.message, 'error'); renderQuiz(d.quiz.id); });
  }

  /** Làm bài: từng câu một, có thanh tiến độ, bảng câu hỏi, đồng hồ (nếu có giới hạn). */
  function takeQuiz(d) {
    var q = d.quiz;
    var qs = d.questions;
    var answers = qs.map(function (x) {
      if (x.type === 'fill') {
        var bCount = window.QuizFormat ? window.QuizFormat.blankCount(x.text) : 2;
        var arr = [];
        for (var b = 0; b < bCount; b++) arr.push('');
        return arr;
      }
      return null;
    });
    var cur = 0;
    var timer = null;
    var deadline = q.timeLimit ? Date.now() + q.timeLimit * 60000 : 0;
    var submitted = false;
    // Nháp: tải lại trang vẫn giữ câu đã chọn. Bài tính giờ giữ nguyên hạn cũ (không được cộng thêm giờ).
    var dkey = 'q:' + q.id;
    var saved = draft.load(dkey);
    if (restoreAnswers(answers, saved)) {
      if (deadline && saved.deadline) deadline = saved.deadline;
      if (typeof saved.cur === 'number') cur = Math.min(qs.length - 1, Math.max(0, saved.cur));
      setTimeout(function () { toast('Đã khôi phục bài em đang làm dở.', 'success'); }, 0);
    }
    qs.forEach(function (x, i) {
      if (x.type === 'fill') {
        var bCount = window.QuizFormat ? window.QuizFormat.blankCount(x.text) : 2;
        if (!Array.isArray(answers[i])) answers[i] = [];
        while (answers[i].length < bCount) answers[i].push('');
      }
    });
    function saveDraft() { draft.save(dkey, { answers: answers, cur: cur, deadline: deadline || 0 }); }
    function stop() { clearInterval(timer); timer = null; }

    var progress = h('div', { class: 'progress' }, h('div', { class: 'progress-bar' }));
    var clock = h('span', { class: 'clock' });
    var stage = h('div', { class: 'q-stage' });
    var nav = h('div', { class: 'q-nav' });
    var prev = h('button', { class: 'btn btn-ghost', onclick: function () { show(cur - 1); } }, '← Câu trước');
    var next = h('button', { class: 'btn', onclick: function () { if (cur < qs.length - 1) show(cur + 1); else finish(); } });

    function startGuard() {
      setLeaveGuard(function () { return !submitted; },
        deadline ? 'Em đang làm bài dở và đồng hồ vẫn tính giờ. Thoát?' : 'Em đang làm bài dở. Phần đã làm vẫn được lưu trên máy này. Thoát?',
        stop);
    }
    startGuard();

    function answered() { return answers.filter(function (a, i) { return isAnswered(qs[i], a); }).length; }

    function show(i) {
      cur = Math.max(0, Math.min(qs.length - 1, i));
      var x = qs[cur];
      var body;
      var qTextEl;
      if (x.type === 'mc') {
        body = h('div', { class: 'options' }, x.options.map(function (o, k) {
          return h('button', { class: 'option' + (answers[cur] === k ? ' picked' : ''), onclick: function () {
            // Chỉ tự sang câu sau khi chọn lần đầu: đổi đáp án thì ở lại, chạm hai lần cũng không chọn nhầm câu sau.
            var firstPick = answers[cur] === null;
            var at = cur;
            answers[cur] = k;
            saveDraft();
            show(cur);
            if (firstPick && at < qs.length - 1) setTimeout(function () { if (!submitted && cur === at && stage.isConnected) show(at + 1); }, 500);
          } }, h('span', { class: 'opt-letter' }, String.fromCharCode(65 + k)), h('span', { class: 'opt-text' }, mathNodes(o)));
        }));
        qTextEl = h('h2', { class: 'q-text prewrap' }, qNodes(x.text));
      } else if (x.type === 'fill') {
        var bCount = window.QuizFormat ? window.QuizFormat.blankCount(x.text) : 2;
        if (!Array.isArray(answers[cur])) {
          var arr = [];
          for (var b = 0; b < bCount; b++) arr.push('');
          answers[cur] = arr;
        }
        var activeBlank = null;
        var fNodes = fillNodes(x.text, answers[cur], {
          onChange: function (k, val) {
            answers[cur][k] = val;
            drawNav();
            saveDraft();
          },
          onFocus: function (k, el) {
            activeBlank = el;
          },
          onEnter: function (k, e) {
            if (k === bCount - 1) {
              next.click();
            }
          }
        });
        qTextEl = h('div', { class: 'q-text prewrap fill-wrap' }, fNodes);
        body = h('div', null, symbolKeys(function () { return activeBlank; }));
      } else {
        var inp = h('input', { class: 'short-input', value: answers[cur] || '', placeholder: 'Nhập đáp số…', autocomplete: 'off', inputmode: 'text' });
        inp.addEventListener('input', function () { answers[cur] = inp.value; drawNav(); saveDraft(); });
        inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') next.click(); });
        body = h('div', null, h('div', { class: 'short-row' }, inp, fracHint(inp)), symbolKeys(inp));
        setTimeout(function () { inp.focus(); }, 0);
        qTextEl = h('h2', { class: 'q-text prewrap' }, qNodes(x.text));
      }
      fill(stage,
        h('p', { class: 'q-num' }, 'Câu ' + (cur + 1) + ' / ' + qs.length),
        qTextEl,
        x.image ? qImageEl({ kind: 'quiz', id: q.id, key: x.image }) : null,
        body);
      prev.disabled = cur === 0;
      next.textContent = cur < qs.length - 1 ? 'Câu tiếp →' : 'Nộp bài';
      next.className = 'btn' + (cur === qs.length - 1 ? ' btn-accent' : '');
      drawNav();
    }

    function drawNav() {
      progress.firstChild.style.width = (answered() / qs.length * 100) + '%';
      fill(nav, qs.map(function (_, i) {
        var done = isAnswered(qs[i], answers[i]);
        return h('button', { class: 'q-dot' + (done ? ' done' : '') + (i === cur ? ' cur' : ''), 'aria-label': 'Câu ' + (i + 1), onclick: function () { show(i); } }, String(i + 1));
      }));
    }

    function tick() {
      // Đã rời trang làm bài (bằng bất kỳ đường nào) → dừng hẳn, không tự nộp.
      if (!clock.isConnected && !submitted) { stop(); return; }
      var left = Math.max(0, deadline - Date.now());
      var m = Math.floor(left / 60000);
      var s = Math.floor(left / 1000) % 60;
      clock.textContent = '⏱ ' + m + ':' + (s < 10 ? '0' : '') + s;
      clock.classList.toggle('low', left < 60000);
      if (left <= 0) { stop(); toast('Hết giờ! Bài được nộp tự động.', 'error'); send(); }
    }

    function finish() {
      var missing = qs.length - answered();
      if (missing > 0) {
        modal('Nộp bài?', h('p', null, 'Em còn ' + missing + ' câu chưa trả lời. Vẫn nộp bài chứ?'), function (close) {
          return [h('button', { class: 'btn btn-ghost', onclick: close }, 'Làm tiếp'),
            h('button', { class: 'btn', onclick: function () { close(); send(); } }, 'Nộp bài')];
        });
      } else send();
    }

    function send() {
      if (submitted) return;
      submitted = true;
      stop();
      var wait = loading('Đang chấm bài…');
      fill(app, wait);
      api('submitQuiz', { quizId: q.id, answers: answers }).then(function (r) {
        draft.clear(dkey);
        if (!wait.isConnected) return toast('Bài luyện tập đã được nộp và chấm.', 'success');
        leaveGuard = null;
        drawResult(d, r, true);
      }, function (e) {
        if (!wait.isConnected) return toast(e.message + ' Bài chưa nộp được, phần đã làm vẫn lưu trên máy.', 'error');
        submitted = false;
        toast(e.message + ' Bấm Nộp bài để thử lại.', 'error');
        draw();
        startGuard();
        // Hết giờ mà nộp lỗi thì chờ em bấm Nộp bài, không tự nộp lại liên tục.
        if (deadline && !timer && deadline > Date.now()) { timer = setInterval(tick, 1000); tick(); }
      });
    }

    function draw() {
      fill(app,
        h('div', { class: 'quiz-top' },
          h('strong', { class: 'quiz-title' }, q.title),
          deadline ? clock : null,
          h('button', { class: 'btn btn-sm btn-ghost', onclick: function () { if (leaveGuard && leaveGuard()) { leaveGuard = null; renderQuiz(q.id); } } }, 'Thoát')),
        progress,
        h('div', { class: 'panel quiz-card' }, stage, h('div', { class: 'q-buttons' }, prev, next)),
        h('div', { class: 'q-nav-wrap' }, h('p', { class: 'muted small' }, 'Bảng câu hỏi (bấm để chuyển câu)'), nav,
          h('button', { class: 'btn btn-ghost btn-sm', onclick: finish }, 'Nộp bài')));
      show(cur);
    }

    draw();
    if (deadline) { timer = setInterval(tick, 1000); tick(); }
  }

  function drawResult(d, r, fresh) {
    var t = r.attempt;
    var pct = t.total ? Math.round(t.score / t.total * 100) : 0;
    var msg = pct === 100 ? 'Xuất sắc! Đúng hết tất cả các câu 🎉' : pct >= 80 ? 'Rất tốt! Xem lại vài câu sai nhé.' : pct >= 50 ? 'Khá rồi, cố gắng thêm chút nữa!' : 'Hãy xem lời giải rồi làm lại nhé, em sẽ tiến bộ!';
    fill(app,
      quizHeader(d),
      h('div', { class: 'panel result-card' },
        h('div', { class: 'ring', style: '--p:' + pct },
          h('div', null, h('strong', null, t.score + '/' + t.total), h('span', null, pct + '%'))),
        h('div', null,
          h('h2', null, fresh ? 'Kết quả bài làm' : 'Lần làm ' + fmtDateTime(t.submittedAt)),
          h('p', null, msg),
          h('div', { class: 'actions-start' },
            h('button', { class: 'btn', onclick: function () { takeQuiz(d); } }, 'Làm lại'),
            h('button', { class: 'btn btn-ghost', onclick: function () { renderQuiz(d.quiz.id); } }, 'Xong')))),
      h('h2', { class: 'section-title' }, 'Xem lại từng câu'),
      !r.showAnswers ? h('p', { class: 'muted small' }, 'Giáo viên đã ẩn đáp án của bài này. Em chỉ xem được câu nào đúng, câu nào sai.') : null,
      h('div', { class: 'review' }, r.review.map(function (x, i) {
        if (x.image) x.imgEl = qImageEl({ kind: 'quiz', id: d.quiz.id, key: x.image });
        return reviewItem(x, i);
      })));
  }

  /** Một câu khi xem lại. key = true: giáo viên xem đề & đáp án (không có bài làm của học sinh). */
  function reviewItem(x, i, key) {
    var yours;
    var right = null;
    if (key) {
      var body;
      var qText;
      if (x.type === 'mc') {
        qText = h('p', { class: 'q-text prewrap' }, qNodes(x.text));
        body = h('div', { class: 'options review-opts' }, (x.options || []).map(function (o, k) {
          return h('div', { class: 'option static' + (x.correctAnswer === k ? ' correct' : '') },
            h('span', { class: 'opt-letter' }, String.fromCharCode(65 + k)), h('span', { class: 'opt-text' }, mathNodes(o)));
        }));
      } else if (x.type === 'fill') {
        var blanks = (x.answers || []).map(function () { return true; });
        var firstAnswers = (x.answers || []).map(function (a) { return Array.isArray(a) ? a[0] : a; });
        qText = h('div', { class: 'q-text prewrap fill-wrap' }, fillNodes(x.text, firstAnswers, { static: true, blanks: blanks }));
        var ansItems = (x.answers || []).map(function (ans, idx) {
          var aStr = Array.isArray(ans) ? ans.join('  |  ') : String(ans || '');
          return h('span', { class: 'fill-ans-item' }, 'Ô ' + (idx + 1) + ': ', h('strong', { class: aStr ? 'ok' : 'err' }, mathNodes(aStr || '(chưa có)')));
        });
        body = h('div', { class: 'fill-ans-list' }, h('strong', null, 'Đáp án: '), ansItems);
      } else if (x.type === 'col') {
        qText = h('p', { class: 'q-text prewrap' }, qNodes(x.text));
        var CLk = window.QuizFormat.colLayout(x.col);
        body = CLk ? [h('p', { class: 'muted small' }, 'Học sinh điền từng chữ số vào khung · máy chấm từng hàng. Đáp án:'),
          colGrid(x.col, CLk.rows.map(function (r) { return r.value; }), { static: true, rowsOk: CLk.rows.map(function () { return true; }) })]
          : h('p', { class: 'err' }, 'Chưa đọc được phép tính.');
      } else if (x.type === 'essay') {
        qText = h('p', { class: 'q-text prewrap' }, qNodes(x.text));
        body = h('p', { class: 'muted small' }, 'Học sinh gõ hoặc chụp ảnh lời giải · giáo viên chấm');
      } else {
        qText = h('p', { class: 'q-text prewrap' }, qNodes(x.text));
        body = h('p', null, 'Đáp án chấp nhận: ', h('strong', { class: x.correctAnswer ? 'ok' : 'err' }, x.correctAnswer ? mathNodes(x.correctAnswer) : '(chưa có — thêm dòng "Đáp án: …")'));
      }
      return h('div', { class: 'panel review-item is-key' },
        h('div', { class: 'review-head' }, h('span', { class: 'q-num' }, 'Câu ' + (i + 1)),
          h('span', { class: 'pill ' + (x.type === 'essay' ? 'p-todo' : 'p-blue') }, TYPE_LABEL[x.type] + (x.points != null ? ' · ' + fmtScore(x.points) + ' điểm' : ''))),
        qText,
        x.imgEl || null,
        x.tools || null,
        body,
        x.explain ? h('div', { class: 'explain' }, h('strong', null, x.type === 'essay' ? 'Hướng dẫn chấm: ' : 'Lời giải: '), h('span', { class: 'prewrap' }, mathNodes(x.explain))) : null);
    }
    var qTextRev;
    var fillOk = x.type === 'fill' && x.blanks ? x.blanks.filter(Boolean).length : 0;
    if (x.type === 'mc') {
      qTextRev = h('p', { class: 'q-text prewrap' }, qNodes(x.text));
      yours = h('div', { class: 'options review-opts' }, (x.options || []).map(function (o, k) {
        var cls = 'option static';
        if (x.correctAnswer === k) cls += ' correct';
        if (x.answer === k && !x.correct) cls += ' wrong';
        if (x.answer === k && x.correct) cls += ' correct';
        return h('div', { class: cls }, h('span', { class: 'opt-letter' }, String.fromCharCode(65 + k)), h('span', { class: 'opt-text' }, mathNodes(o)),
          x.answer === k ? h('span', { class: 'opt-you' }, 'Em chọn') : null);
      }));
    } else if (x.type === 'fill') {
      var tooltips = x.blanks ? x.blanks.map(function (ok, k) { return 'Ô ' + (k + 1) + ': ' + (ok ? 'Đúng' : 'Sai'); }) : null;
      qTextRev = h('div', { class: 'q-text prewrap fill-wrap' }, fillNodes(x.text, x.answer || [], {
        static: true,
        blanks: x.blanks,
        correctAnswers: x.correctAnswer,
        tooltips: tooltips
      }));
      yours = null;
    } else {
      qTextRev = h('p', { class: 'q-text prewrap' }, qNodes(x.text));
      yours = h('p', null, 'Em trả lời: ', h('strong', { class: x.correct ? 'ok' : 'err' }, x.answer == null || x.answer === '' ? '(bỏ trống)' : mathNodes(x.answer)));
      if (!x.correct && x.correctAnswer != null) right = h('p', null, 'Đáp án đúng: ', h('strong', { class: 'ok' }, mathNodes(x.correctAnswer)));
    }
    return h('div', { class: 'panel review-item ' + (x.correct ? 'is-ok' : 'is-bad') },
      h('div', { class: 'review-head' },
        h('span', { class: 'q-num' }, 'Câu ' + (i + 1)),
        h('span', { class: 'pill ' + (x.correct ? 'p-done' : fillOk ? 'p-wait' : 'p-bad') }, x.correct ? 'Đúng' : fillOk ? 'Đúng ' + fillOk + '/' + x.blanks.length + ' ô' : (!isAnswered(x, x.answer) ? 'Bỏ trống' : 'Sai'))),
      qTextRev,
      x.imgEl || null,
      yours, right,
      x.explain ? h('div', { class: 'explain' }, h('strong', null, 'Lời giải: '), h('span', { class: 'prewrap' }, mathNodes(x.explain))) : null);
  }

  function fmtMs(ms) {
    if (!ms) return '–';
    var sec = Number(ms) / 1000;
    var m = Math.floor(sec / 60);
    var s = (sec % 60).toFixed(1);
    if (m > 0) return m + 'm ' + (sec % 60 < 10 ? '0' : '') + s + 's';
    return s + 's';
  }

  function canSpeak() {
    try {
      return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance !== 'undefined';
    } catch (e) {
      return false;
    }
  }

  function isAsciiOnly(str) {
    return /^[\x20-\x7E\s]*$/.test(str);
  }

  function speakText(text) {
    if (!canSpeak() || !text) return;
    try {
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text);
      u.lang = isAsciiOnly(text) ? 'en-US' : 'vi-VN';
      window.speechSynthesis.speak(u);
    } catch (e) {}
  }

  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i];
      a[i] = a[j];
      a[j] = t;
    }
    return a;
  }

  function drawFlashStart(d) {
    var q = d.quiz;
    var cards = d.cards || (d.questions || []).map(function (x) { return { front: x.text, back: (x.answers && x.answers[0]) || '', image: x.image || null }; });
    var flips = 0;
    var bestKnown = null;
    var bestMatchMs = null;
    var bestChoose = null;
    (d.myAttempts || []).forEach(function (t) {
      if (t.kind === 'flip') {
        flips++;
        if (bestKnown === null || t.score > bestKnown) bestKnown = t.score;
      } else if (t.kind === 'match') {
        if (t.ms && (bestMatchMs === null || t.ms < bestMatchMs)) bestMatchMs = t.ms;
      } else if (t.kind === 'choose' || !t.kind) {
        if (bestChoose === null || t.score > bestChoose) bestChoose = t.score;
      }
    });

    var hasMin = cards.length >= 2;

    fill(app,
      quizHeader(d),
      h('div', { class: 'panel flash-start' },
        q.description ? h('p', { class: 'prewrap' }, q.description) : null,
        h('div', { class: 'flash-modes-grid' },
          h('button', { type: 'button', class: 'flash-mode-btn', onclick: function () { playFlashFlip(d); } },
            h('span', { class: 'flash-mode-icon' }, '🃏'),
            h('div', { class: 'flash-mode-info' },
              h('strong', null, 'Lật thẻ'),
              h('p', null, 'Tự kiểm tra mặt trước – sau theo tốc độ của em'))),
          h('button', { type: 'button', class: 'flash-mode-btn' + (hasMin ? '' : ' disabled'), disabled: !hasMin, onclick: function () { if (hasMin) playFlashMatch(d); } },
            h('span', { class: 'flash-mode-icon' }, '🧩'),
            h('div', { class: 'flash-mode-info' },
              h('strong', null, 'Ghép cặp tính giờ'),
              h('p', null, hasMin ? 'Nối nhanh thẻ và nghĩa để phá kỷ lục' : 'Cần ít nhất 2 thẻ'))),
          h('button', { type: 'button', class: 'flash-mode-btn' + (hasMin ? '' : ' disabled'), disabled: !hasMin, onclick: function () { if (hasMin) playFlashChoose(d); } },
            h('span', { class: 'flash-mode-icon' }, '🎯'),
            h('div', { class: 'flash-mode-info' },
              h('strong', null, 'Chọn đáp án'),
              h('p', null, hasMin ? 'Trắc nghiệm 4 lựa chọn có tính sao thưởng' : 'Cần ít nhất 2 thẻ')))),
        h('h3', { class: 'section-title', style: 'margin-top:28px' }, 'Kỷ lục của em'),
        h('div', { class: 'stats' },
          stat(q.count, 'tổng số thẻ'),
          stat(bestKnown != null ? (bestKnown + '/' + q.count) : '–', 'thuộc ngay lần 1'),
          stat(bestMatchMs != null ? fmtMs(bestMatchMs) : '–', 'ghép nhanh nhất'),
          stat(bestChoose != null ? (bestChoose + '/' + q.count) : '–', 'chọn đáp án'))),
      (d.myAttempts && d.myAttempts.length) ? [
        h('h2', { class: 'section-title' }, 'Lịch sử ôn tập'),
        h('div', { class: 'task-list compact' }, d.myAttempts.map(function (t) {
          var kindLabel = t.kind === 'flip' ? 'Lật thẻ' : t.kind === 'match' ? 'Ghép cặp' : 'Chọn đáp án';
          var scoreLabel = t.kind === 'match' ? fmtMs(t.ms) : (t.score + '/' + t.total);
          return h('div', { class: 'task static-task' },
            h('span', { class: 'kind ' + (t.kind === 'match' ? 'k-match' : t.score === t.total ? 'k-done' : 'k-flash') }, scoreLabel),
            h('div', { class: 'task-main' },
              h('strong', null, kindLabel + ' · ' + fmtDateTime(t.submittedAt)),
              h('span', { class: 'muted small' }, t.kind === 'match' ? ('Ghép đúng ' + t.score + ' cặp') : (t.kind === 'flip' ? ('Nhớ ngay ' + t.score + '/' + t.total + ' thẻ') : (Math.round(t.score / t.total * 100) + '% chính xác')))));
        }))] : null);
  }

  function playFlashFlip(d, opts) {
    opts = opts || {};
    var q = d.quiz;
    var rawCards = opts.cards || d.cards || (d.questions || []).map(function (x) { return { front: x.text, back: (x.answers && x.answers[0]) || '', image: x.image || null }; });
    if (!rawCards || !rawCards.length) return toast('Bài chưa có thẻ nào.', 'error');

    var isReviewOnly = !!opts.isReviewOnly;
    var shuffleCards = opts.shuffle !== undefined ? opts.shuffle : true;
    var backFirst = opts.backFirst !== undefined ? opts.backFirst : false;

    var initialItems = rawCards.map(function (c, idx) {
      return { id: idx, front: c.front, back: c.back, image: c.image || null, firstTry: true };
    });
    if (shuffleCards) initialItems = shuffle(initialItems);

    var queue = initialItems.slice();
    var total = rawCards.length;
    var firstTryKnown = 0;
    var masteredCount = 0;
    var missedList = [];
    var isFlipped = false;

    var container = h('div', { class: 'flash-game-wrap' });

    function cleanup() {
      window.removeEventListener('keydown', handleKey);
      leaveGuard = null;
    }

    function exitGame() {
      if (masteredCount > 0 && queue.length > 0) {
        confirmBox('Thoát lượt lật thẻ?', 'Tiến trình lượt này sẽ không được lưu.', 'Thoát', function () {
          cleanup();
          renderQuiz(q.id);
        });
      } else {
        cleanup();
        renderQuiz(q.id);
      }
    }

    function handleKey(e) {
      if (!document.body.contains(container)) { window.removeEventListener('keydown', handleKey); return; }
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
      if (queue.length === 0) return;
      if (e.code === 'Space' || e.keyCode === 32) {
        e.preventDefault();
        flipCard();
      } else if (e.code === 'ArrowLeft' || e.keyCode === 37) {
        e.preventDefault();
        if (isFlipped) markCard(false);
      } else if (e.code === 'ArrowRight' || e.keyCode === 39) {
        e.preventDefault();
        if (isFlipped) markCard(true);
      }
    }

    window.addEventListener('keydown', handleKey);
    setLeaveGuard(function () { return masteredCount > 0 && queue.length > 0; }, 'Tiến trình lật thẻ chưa xong. Rời trang?');

    function flipCard() {
      isFlipped = !isFlipped;
      // Đổi lớp trên thẻ đang hiện để có hiệu ứng lật, chỉ vẽ lại hàng nút.
      var inner = container.querySelector('.flash-flip-inner');
      var act = container.querySelector('.flash-flip-actions');
      if (!inner || !act) return renderCurrent();
      if (isFlipped) inner.classList.add('is-flipped'); else inner.classList.remove('is-flipped');
      act.parentNode.replaceChild(buildActions(), act);
    }

    function buildActions() {
      if (!isFlipped) {
        return h('div', { class: 'flash-flip-actions center' },
          h('button', { type: 'button', class: 'btn btn-lg flash-action-flip', onclick: flipCard }, 'Lật thẻ (Space)'));
      }
      return h('div', { class: 'flash-flip-actions two-btn' },
        h('button', { type: 'button', class: 'btn btn-lg btn-bad flash-action-bad', onclick: function () { markCard(false); } }, 'Chưa nhớ (←)'),
        h('button', { type: 'button', class: 'btn btn-lg btn-good flash-action-good', onclick: function () { markCard(true); } }, 'Đã nhớ (→)'));
    }

    function markCard(known) {
      if (queue.length === 0) return;
      var cur = queue[0];
      if (cur.firstTry) {
        if (known) {
          firstTryKnown++;
        } else {
          missedList.push({ front: cur.front, back: cur.back, image: cur.image || null });
        }
        cur.firstTry = false;
      }

      if (known) {
        masteredCount++;
        queue.shift();
      } else {
        queue.shift();
        queue.push(cur);
      }

      isFlipped = false;

      if (queue.length === 0) {
        finishGame();
      } else {
        renderCurrent();
      }
    }

    function finishGame() {
      cleanup();
      fill(container, loading());
      delete viewCache['quiz:' + q.id];
      delete viewCache['course:' + d.course.id];

      var savePromise = Promise.resolve({ ok: true });
      if (!isReviewOnly) {
        savePromise = api('saveFlash', { quizId: q.id, kind: 'flip', known: firstTryKnown }).catch(function (e) {
          return { ok: false, error: e.message };
        });
      }

      savePromise.then(function () {
        delete viewCache['quiz:' + q.id];
        delete viewCache['course:' + d.course.id];
        renderVictory();
      });
    }

    function renderVictory() {
      fill(container,
        h('div', { class: 'panel flash-victory' },
          h('div', { class: 'flash-victory-icon' }, '🎉'),
          h('h2', null, isReviewOnly ? 'Đã hoàn thành lượt ôn lại!' : 'Tuyệt vời! Em đã nhớ hết bộ thẻ!'),
          h('p', { class: 'flash-victory-stat' }, isReviewOnly ? ('Em đã ôn xong ' + total + ' thẻ chưa nhớ.') : ('Em nhớ ngay ' + firstTryKnown + '/' + total + ' thẻ')),
          h('div', { class: 'flash-victory-actions' },
            (!isReviewOnly && missedList.length > 0)
              ? h('button', { type: 'button', class: 'btn btn-lg btn-outline', onclick: function () {
                  playFlashFlip(d, { cards: missedList, isReviewOnly: true, shuffle: shuffleCards, backFirst: backFirst });
                } }, 'Ôn lại ' + missedList.length + ' thẻ chưa nhớ')
              : null,
            h('button', { type: 'button', class: 'btn btn-lg', onclick: function () {
              playFlashFlip(d, { shuffle: shuffleCards, backFirst: backFirst });
            } }, 'Chơi lại từ đầu'),
            h('button', { type: 'button', class: 'btn btn-lg btn-ghost', onclick: function () {
              renderQuiz(q.id);
            } }, 'Về trang đề'))));
    }

    function renderCurrent() {
      if (queue.length === 0) return;
      var cur = queue[0];
      var frontText = backFirst ? cur.back : cur.front;
      var backText = backFirst ? cur.front : cur.back;
      var showingText = isFlipped ? backText : frontText;

      var cb = h('input', { type: 'checkbox' });
      cb.checked = backFirst;
      cb.onchange = function () { backFirst = cb.checked; isFlipped = false; renderCurrent(); };

      var topBar = h('div', { class: 'flash-game-top' },
        h('button', { type: 'button', class: 'btn btn-sm btn-ghost', onclick: exitGame }, '✕ Thoát'),
        h('div', { class: 'flash-progress-wrap' },
          h('span', { class: 'flash-progress-label' }, 'Đã nhớ ' + masteredCount + '/' + total + ' thẻ' + (queue.length > (total - masteredCount) ? ' · còn ' + queue.length + ' lượt' : '')),
          h('div', { class: 'progress' }, h('div', { class: 'progress-bar', style: 'width:' + Math.round(masteredCount / total * 100) + '%' }))),
        h('label', { class: 'check small flash-opt-check' }, cb, 'Hiện mặt sau trước'));

      var soundBtn = canSpeak() ? h('button', {
        type: 'button',
        class: 'flash-sound-btn',
        title: 'Đọc âm thanh',
        onclick: function (e) {
          e.stopPropagation();
          speakText(frontText);
        }
      }, icon('volume')) : null;

      var soundBtnBack = canSpeak() ? h('button', {
        type: 'button',
        class: 'flash-sound-btn',
        title: 'Đọc âm thanh',
        onclick: function (e) {
          e.stopPropagation();
          speakText(backText);
        }
      }, icon('volume')) : null;

      var imgWrap = cur.image ? flashCardImgEl(q.id, cur.image) : null;

      var cardInner = h('div', { class: 'flash-flip-inner' + (isFlipped ? ' is-flipped' : '') },
        h('div', { class: 'flash-flip-face flash-flip-front' },
          soundBtn,
          h('div', { class: 'flash-card-tag' }, backFirst ? 'Mặt sau (nghĩa)' : 'Mặt trước (từ/câu hỏi)'),
          (!backFirst ? imgWrap : null),
          h('div', { class: 'flash-card-text' }, frontText),
          h('div', { class: 'flash-card-hint' }, 'Chạm thẻ hoặc bấm phím Space để lật')),
        h('div', { class: 'flash-flip-face flash-flip-back' },
          soundBtnBack,
          h('div', { class: 'flash-card-tag' }, backFirst ? 'Mặt trước (từ/câu hỏi)' : 'Mặt sau (đáp án/nghĩa)'),
          (backFirst ? imgWrap : null),
          h('div', { class: 'flash-card-text' }, backText),
          h('div', { class: 'flash-card-hint' }, 'Đánh giá mức độ nhớ của em bên dưới')));

      var cardEl = h('div', { class: 'flash-flip-card', onclick: flipCard }, cardInner);

      var actionBtns = buildActions();

      fill(container, topBar, cardEl, actionBtns);
    }

    fill(app, container);
    renderCurrent();
  }

  function playFlashMatch(d) {
    var q = d.quiz;
    var rawCards = d.cards || (d.questions || []).map(function (x) { return { front: x.text, back: (x.answers && x.answers[0]) || '' }; });
    if (!rawCards || rawCards.length < 2) return toast('Cần ít nhất 2 thẻ để ghép cặp.', 'error');

    var isMobile = window.innerWidth < 480;
    var maxK = isMobile ? 5 : 6;
    var k = Math.min(rawCards.length, maxK);

    var chosenCards = shuffle(rawCards).slice(0, k);

    var tiles = [];
    chosenCards.forEach(function (c, idx) {
      tiles.push({ id: 'f_' + idx, pairId: idx, side: 'front', text: c.front, matched: false });
      tiles.push({ id: 'b_' + idx, pairId: idx, side: 'back', text: c.back, matched: false });
    });
    tiles = shuffle(tiles);

    var container = h('div', { class: 'flash-game-wrap flash-match-wrap' });

    var startTime = 0;
    var penaltyMs = 0;
    var timerInterval = null;
    var firstTap = false;
    var selected = null;
    var locked = false;
    var matchedCount = 0;

    var clockEl = h('span', { class: 'flash-match-clock' }, '0.0s');
    var penaltyEl = h('span', { class: 'flash-penalty-badge' });

    function getOldBestMs() {
      var best = null;
      (d.myAttempts || []).forEach(function (t) {
        if (t.kind === 'match' && t.ms) {
          if (best === null || t.ms < best) best = t.ms;
        }
      });
      return best;
    }

    function cleanup() {
      if (timerInterval) {
        clearInterval(timerInterval);
        timerInterval = null;
      }
      leaveGuard = null;
    }

    function exitGame() {
      if (firstTap && matchedCount < k) {
        confirmBox('Thoát ghép cặp?', 'Lượt chơi này sẽ không được lưu.', 'Thoát', function () {
          cleanup();
          renderQuiz(q.id);
        });
      } else {
        cleanup();
        renderQuiz(q.id);
      }
    }

    setLeaveGuard(function () { return firstTap && matchedCount < k; }, 'Bạn đang ghép cặp. Rời trang?');

    function updateTimer() {
      if (!startTime) return;
      if (!document.body.contains(container)) { cleanup(); return; }
      var elapsed = Date.now() - startTime + penaltyMs;
      clockEl.textContent = (elapsed / 1000).toFixed(1) + 's';
    }

    function onTileClick(tile, tileEl) {
      if (locked || tile.matched) return;

      if (!firstTap) {
        firstTap = true;
        startTime = Date.now();
        timerInterval = setInterval(updateTimer, 50);
      }

      if (selected && selected.tile.id === tile.id) {
        tileEl.classList.remove('selected');
        selected = null;
        return;
      }

      if (!selected) {
        selected = { tile: tile, el: tileEl };
        tileEl.classList.add('selected');
        return;
      }

      var prev = selected;
      selected = null;

      // So khớp cặp
      if (prev.tile.pairId === tile.pairId && prev.tile.side !== tile.side) {
        prev.tile.matched = true;
        tile.matched = true;
        prev.el.classList.remove('selected');
        prev.el.classList.add('matched');
        tileEl.classList.add('matched');
        matchedCount++;

        if (matchedCount === k) {
          cleanup();
          var finalMs = Date.now() - startTime + penaltyMs;
          clockEl.textContent = (finalMs / 1000).toFixed(1) + 's';
          finishMatch(finalMs);
        }
      } else {
        locked = true;
        penaltyMs += 1000;
        updateTimer();
        showPenalty();
        prev.el.classList.add('wrong');
        tileEl.classList.add('wrong');
        setTimeout(function () {
          prev.el.classList.remove('selected');
          prev.el.classList.remove('wrong');
          tileEl.classList.remove('wrong');
          locked = false;
        }, 450);
      }
    }

    function showPenalty() {
      penaltyEl.textContent = '+1s';
      penaltyEl.classList.add('active');
      setTimeout(function () {
        penaltyEl.classList.remove('active');
      }, 700);
    }

    function finishMatch(finalMs) {
      delete viewCache['quiz:' + q.id];
      delete viewCache['course:' + d.course.id];

      var oldBest = getOldBestMs();
      var isNewRecord = !oldBest || finalMs < oldBest;

      api('saveFlash', { quizId: q.id, kind: 'match', pairs: k, ms: finalMs }).catch(function () {});

      setTimeout(function () {
        delete viewCache['quiz:' + q.id];
        delete viewCache['course:' + d.course.id];
        fill(container,
          h('div', { class: 'panel flash-victory' },
            h('div', { class: 'flash-victory-icon' }, '🧩'),
            h('h2', null, isNewRecord ? '🎉 Kỷ lục mới!' : 'Hoàn thành ghép cặp!'),
            h('p', { class: 'flash-victory-stat' }, (finalMs / 1000).toFixed(1) + ' giây (' + k + ' cặp)'),
            (oldBest && !isNewRecord) ? h('p', { class: 'muted' }, 'Kỷ lục của em: ' + (oldBest / 1000).toFixed(1) + 's') : null,
            h('div', { class: 'flash-victory-actions' },
              h('button', { type: 'button', class: 'btn btn-lg', onclick: function () { playFlashMatch(d); } }, 'Chơi lại'),
              h('button', { type: 'button', class: 'btn btn-lg btn-ghost', onclick: function () { renderQuiz(q.id); } }, 'Về trang đề'))));
      }, 600);
    }

    var topBar = h('div', { class: 'flash-game-top' },
      h('button', { type: 'button', class: 'btn btn-sm btn-ghost', onclick: exitGame }, '✕ Thoát'),
      h('div', { class: 'flash-match-status' },
        clockEl,
        penaltyEl),
      h('span', { class: 'muted small' }, 'Chạm để ghép cặp'));

    var gridEl = h('div', { class: 'flash-match-grid' });
    tiles.forEach(function (tile) {
      var isLong = (tile.text || '').length > 28;
      var isVeryLong = (tile.text || '').length > 55;
      var tileEl = h('button', {
        type: 'button',
        class: 'flash-tile' + (isVeryLong ? ' very-long' : isLong ? ' long' : '')
      }, h('span', { class: 'flash-tile-text' }, tile.text));
      tileEl.onclick = function () { onTileClick(tile, tileEl); };
      gridEl.appendChild(tileEl);
    });

    fill(container, topBar, gridEl);
    fill(app, container);
  }

  function playFlashChoose(d) {
    var q = d.quiz;
    var rawCards = d.cards || (d.questions || []).map(function (x) { return { front: x.text, back: (x.answers && x.answers[0]) || '', image: x.image || null }; });
    if (!rawCards || rawCards.length < 2) return toast('Cần ít nhất 2 thẻ để chọn đáp án.', 'error');

    var allUniqueBacks = [];
    var seenBack = {};
    rawCards.forEach(function (c) {
      var b = String(c.back || '').trim();
      if (b && !seenBack[b]) {
        seenBack[b] = true;
        allUniqueBacks.push(b);
      }
    });

    var cardOrder = shuffle(rawCards.map(function (c, origIdx) {
      return { origIdx: origIdx, front: c.front, back: c.back, image: c.image || null };
    }));

    var total = cardOrder.length;
    var curIdx = 0;
    var userAnswers = [];
    var wrongList = [];
    var autoNextTimer = null;

    var container = h('div', { class: 'flash-game-wrap flash-choose-wrap' });

    function cleanup() {
      if (autoNextTimer) {
        clearTimeout(autoNextTimer);
        autoNextTimer = null;
      }
      leaveGuard = null;
    }

    function exitGame() {
      if (curIdx > 0 && curIdx < total) {
        confirmBox('Thoát bài chọn đáp án?', 'Tiến trình bài này sẽ không được lưu.', 'Thoát', function () {
          cleanup();
          renderQuiz(q.id);
        });
      } else {
        cleanup();
        renderQuiz(q.id);
      }
    }

    setLeaveGuard(function () { return curIdx > 0 && curIdx < total; }, 'Bài chọn đáp án chưa xong. Rời trang?');

    function renderQuestion() {
      if (curIdx >= total) {
        finishChoose();
        return;
      }

      var card = cardOrder[curIdx];
      var correctBack = String(card.back || '').trim();

      var otherBacks = allUniqueBacks.filter(function (b) { return b !== correctBack; });
      otherBacks = shuffle(otherBacks);
      var maxOpts = Math.min(4, otherBacks.length + 1);
      var chosenDistractors = otherBacks.slice(0, maxOpts - 1);
      var options = shuffle([correctBack].concat(chosenDistractors));

      var answered = false;

      var topBar = h('div', { class: 'flash-game-top' },
        h('button', { type: 'button', class: 'btn btn-sm btn-ghost', onclick: exitGame }, '✕ Thoát'),
        h('div', { class: 'flash-progress-wrap' },
          h('span', { class: 'flash-progress-label' }, 'Câu ' + (curIdx + 1) + '/' + total),
          h('div', { class: 'progress' }, h('div', { class: 'progress-bar', style: 'width:' + Math.round(curIdx / total * 100) + '%' }))));

      var imgEl = card.image ? flashCardImgEl(q.id, card.image) : null;
      var promptCard = h('div', { class: 'flash-choose-card' },
        h('div', { class: 'flash-card-tag' }, 'Chọn nghĩa hoặc đáp án đúng:'),
        imgEl,
        h('div', { class: 'flash-choose-text' }, card.front));

      var optContainer = h('div', { class: 'flash-choose-options' });
      var nextBtn = h('button', {
        type: 'button',
        class: 'btn btn-lg flash-choose-next',
        style: 'display: none',
        onclick: function () {
          if (autoNextTimer) clearTimeout(autoNextTimer);
          curIdx++;
          renderQuestion();
        }
      }, (curIdx === total - 1) ? 'Xem kết quả' : 'Tiếp theo →');

      options.forEach(function (optText, optIdx) {
        var optBtn = h('button', {
          type: 'button',
          class: 'flash-choose-opt'
        },
        h('span', { class: 'opt-letter' }, String.fromCharCode(65 + optIdx)),
        h('span', { class: 'opt-text' }, optText));

        optBtn.onclick = function () {
          if (answered) return;
          answered = true;
          userAnswers[card.origIdx] = optText;

          var isCorrect = (optText === correctBack);

          var allBtns = optContainer.querySelectorAll('.flash-choose-opt');
          for (var b = 0; b < allBtns.length; b++) {
            allBtns[b].disabled = true;
            if (options[b] === correctBack) {
              allBtns[b].classList.add('correct');
            }
          }

          if (!isCorrect) {
            optBtn.classList.add('wrong');
            wrongList.push({ front: card.front, back: correctBack, chosen: optText });
            nextBtn.style.display = 'inline-flex';
          } else {
            nextBtn.style.display = 'inline-flex';
            autoNextTimer = setTimeout(function () {
              curIdx++;
              renderQuestion();
            }, 1000);
          }
        };

        optContainer.appendChild(optBtn);
      });

      fill(container, topBar, promptCard, optContainer, h('div', { class: 'flash-choose-footer' }, nextBtn));
    }

    function finishChoose() {
      cleanup();
      fill(container, loading());

      var answers = [];
      for (var i = 0; i < rawCards.length; i++) {
        answers.push(userAnswers[i] !== undefined ? userAnswers[i] : '');
      }

      delete viewCache['quiz:' + q.id];
      delete viewCache['course:' + d.course.id];

      api('submitQuiz', { quizId: q.id, answers: answers }).then(function (res) {
        delete viewCache['quiz:' + q.id];
        delete viewCache['course:' + d.course.id];

        var score = res.attempt.score;
        var totalScore = res.attempt.total;
        var pct = Math.round(score / totalScore * 100);

        var wrongItemsHtml = [];
        if (wrongList.length > 0) {
          wrongItemsHtml = [
            h('h3', { class: 'section-title', style: 'margin-top:24px' }, 'Các thẻ cần ôn thêm (' + wrongList.length + ')'),
            h('div', { class: 'flash-wrong-list' }, wrongList.map(function (w) {
              return h('div', { class: 'flash-wrong-item' },
                h('strong', { class: 'flash-wrong-front' }, w.front),
                h('div', { class: 'flash-wrong-details' },
                  h('span', { class: 'ok' }, '✓ Đáp án đúng: ' + w.back),
                  h('span', { class: 'err' }, '✗ Em chọn: ' + w.chosen)));
            }))
          ];
        }

        fill(container,
          h('div', { class: 'panel flash-victory' },
            h('div', { class: 'flash-victory-icon' }, pct >= 80 ? '🎯' : '💪'),
            h('h2', null, pct === 100 ? 'Tuyệt đối! 100% chính xác!' : pct >= 80 ? 'Rất tốt!' : 'Hoàn thành bài luyện tập'),
            h('p', { class: 'flash-victory-stat' }, score + '/' + totalScore + ' câu đúng (' + pct + '%)'),
            wrongItemsHtml,
            h('div', { class: 'flash-victory-actions' },
              h('button', { type: 'button', class: 'btn btn-lg', onclick: function () { playFlashChoose(d); } }, 'Làm lại'),
              h('button', { type: 'button', class: 'btn btn-lg btn-outline', onclick: function () { playFlashFlip(d); } }, 'Chuyển sang Lật thẻ'),
              h('button', { type: 'button', class: 'btn btn-lg btn-ghost', onclick: function () { renderQuiz(q.id); } }, 'Về trang đề'))));
      }, function (e) {
        fill(container, errorBox(e.message, function () { renderQuiz(q.id); }));
      });
    }

    fill(app, container);
    renderQuestion();
  }

  function drawQuizTeacher(d) {
    var q = d.quiz;
    var isFlash = q.mode === 'flash';
    var tab = 'results';
    var box = h('div');
    var chipBar = h('div', { class: 'chips filter' });

    var testPlayBtn;
    if (isFlash) {
      testPlayBtn = h('button', { type: 'button', class: 'btn btn-sm btn-ghost', onclick: function () {
        var closeFn = null;
        function pick(fn) { return function () { if (closeFn) closeFn(); fn(d); }; }
        modal('Chơi thử flashcard', [
          h('p', { class: 'muted' }, 'Chọn kiểu chơi muốn thử (giáo viên chơi thử thì kết quả không được lưu):'),
          h('div', { class: 'flash-modes-grid' },
            h('button', { type: 'button', class: 'flash-mode-btn', onclick: pick(playFlashFlip) },
              h('span', { class: 'flash-mode-icon' }, '🃏'),
              h('div', { class: 'flash-mode-info' }, h('strong', null, 'Lật thẻ'), h('p', null, 'Tự đánh giá mức độ nhớ'))),
            h('button', { type: 'button', class: 'flash-mode-btn', onclick: pick(playFlashMatch) },
              h('span', { class: 'flash-mode-icon' }, '🧩'),
              h('div', { class: 'flash-mode-info' }, h('strong', null, 'Ghép cặp tính giờ'), h('p', null, 'Nối nhanh thẻ và nghĩa'))),
            h('button', { type: 'button', class: 'flash-mode-btn', onclick: pick(playFlashChoose) },
              h('span', { class: 'flash-mode-icon' }, '🎯'),
              h('div', { class: 'flash-mode-info' }, h('strong', null, 'Chọn đáp án'), h('p', null, 'Trắc nghiệm 4 lựa chọn'))))
        ], function (close) { closeFn = close; return h('button', { type: 'button', class: 'btn btn-ghost', onclick: close }, 'Đóng'); }, { wide: true });
      } }, 'Chơi thử');
    } else {
      testPlayBtn = h('button', { type: 'button', class: 'btn btn-sm btn-ghost', onclick: function () { takeQuiz(d); } }, 'Làm thử');
    }

    var editUrl = isFlash
      ? ('#/soan-the/' + encodeURIComponent(d.course.id) + '/' + q.id)
      : ('#/soan-de/' + encodeURIComponent(d.course.id) + '/' + q.id);

    var tools = h('div', { class: 'head-tools' },
      h('button', { type: 'button', class: 'btn btn-sm', onclick: function () { go('#/dau-host/' + encodeURIComponent(q.id)); } }, '🎮 Đấu cả lớp'),
      testPlayBtn,
      h('button', { type: 'button', class: 'btn btn-sm btn-ghost', onclick: function () { go(editUrl); } }, 'Sửa đề'),
      h('button', { type: 'button', class: 'btn btn-sm btn-ghost', onclick: function () { copyItemDialog('quiz', q, d.course.id); } }, 'Chép sang lớp khác'),
      h('button', { type: 'button', class: 'btn btn-sm btn-ghost danger-text', onclick: function () {
        confirmBox('Xóa bài ' + (isFlash ? 'flashcard' : 'luyện tập') + '?', 'Xóa "' + q.title + '" cùng toàn bộ kết quả làm bài của học sinh.', 'Xóa', function () {
          return api('deleteQuiz', { id: q.id }).then(function () { toast('Đã xóa.', 'success'); go('#/khoa/' + encodeURIComponent(d.course.id)); });
        });
      } }, 'Xóa'));

    function draw() {
      fill(chipBar,
        h('button', { type: 'button', class: 'chip-btn' + (tab === 'results' ? ' active' : ''), onclick: function () { tab = 'results'; draw(); } }, 'Kết quả học sinh'),
        h('button', { type: 'button', class: 'chip-btn' + (tab === 'questions' ? ' active' : ''), onclick: function () { tab = 'questions'; draw(); } }, isFlash ? 'Danh sách thẻ' : 'Đề & đáp án'));

      if (tab === 'results') {
        var rows = d.results || [];
        var did = rows.filter(function (r) { return r.attempts > 0; });
        if (isFlash) {
          fill(box,
            h('div', { class: 'stats' },
              stat(did.length + '/' + rows.length, 'HS đã ôn'),
              stat(did.reduce(function (n, r) { return n + (r.attempts || 0); }, 0), 'tổng lượt ôn'),
              stat(q.count, 'số thẻ')),
            h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
              h('thead', null, h('tr', null,
                h('th', null, 'Học sinh'),
                h('th', null, 'Lượt ôn'),
                h('th', null, 'Thuộc'),
                h('th', null, 'Chọn đáp án'),
                h('th', null, 'Ghép nhanh nhất'),
                h('th', null, 'Lần cuối'))),
              h('tbody', null, rows.map(function (r) {
                var flipsStr = r.bestKnown != null ? (r.bestKnown + '/' + q.count) : '–';
                var chooseStr = r.bestChoose != null ? (r.bestChoose + '/' + q.count) : '–';
                var matchStr = r.bestMatchMs != null ? fmtMs(r.bestMatchMs) : '–';
                return h('tr', null,
                  h('td', null, r.fullName),
                  h('td', null, r.attempts ? String(r.attempts) : '–'),
                  h('td', null, flipsStr !== '–' ? h('span', { class: 'pill p-done' }, flipsStr) : '–'),
                  h('td', null, chooseStr !== '–' ? h('span', { class: 'pill p-blue' }, chooseStr) : '–'),
                  h('td', null, matchStr !== '–' ? h('span', { class: 'pill p-wait' }, matchStr) : '–'),
                  h('td', { class: 'muted' }, r.last ? fmtDateTime(r.last) : '–'));
              })))));
        } else {
          fill(box,
            h('div', { class: 'stats' },
              stat(did.length + '/' + rows.length, 'HS đã làm'),
              stat(did.reduce(function (n, r) { return n + r.attempts; }, 0), 'lượt làm'),
              stat(did.length ? fmtScore(did.reduce(function (n, r) { return n + r.best / r.total * 10; }, 0) / did.length) : '–', 'điểm TB (thang 10)')),
            h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
              h('thead', null, h('tr', null, h('th', null, 'Học sinh'), h('th', null, 'Điểm cao nhất'), h('th', null, 'Số lần làm'), h('th', null, 'Lần cuối'))),
              h('tbody', null, rows.map(function (r) {
                return h('tr', null,
                  h('td', null, r.fullName),
                  h('td', null, r.attempts ? h('span', { class: 'pill ' + (r.best === r.total ? 'p-done' : 'p-wait') }, r.best + '/' + r.total) : h('span', { class: 'muted' }, 'Chưa làm')),
                  h('td', null, String(r.attempts)),
                  h('td', { class: 'muted' }, r.last ? fmtDateTime(r.last) : ''));
              })))));
        }
      } else {
        if (isFlash) {
          var cards = d.cards || (d.fullQuestions || []).map(function (x) { return { front: x.text, back: (x.answers && x.answers[0]) || '', image: x.image || null }; });
          fill(box, h('div', { class: 'card-preview-grid', style: 'max-height:none' }, cards.map(function (c, i) {
            var imgEl = c.image ? qImageEl({ kind: 'quiz', id: q.id, key: c.image }) : null;
            return h('div', { class: 'mini-card' },
              h('span', { class: 'mini-card-idx' }, 'Thẻ #' + (i + 1)),
              imgEl ? h('div', { class: 'mini-card-img-wrap' }, imgEl) : null,
              h('strong', { class: 'mini-card-front' }, c.front),
              h('span', { class: 'mini-card-back' }, c.back));
          })));
        } else {
          fill(box, h('div', { class: 'review' }, d.fullQuestions.map(function (x, i) {
            return reviewItem({ type: x.type, text: x.text, options: x.options, correctAnswer: x.type === 'mc' ? x.correct : (x.answers || []).join('  |  '), answers: x.answers, explain: x.explain, col: x.col,
              imgEl: x.image ? qImageEl({ kind: 'quiz', id: q.id, key: x.image }) : null }, i, true);
          })));
        }
      }
    }
    fill(app, quizHeader(d, [
      q.gameOnly ? h('p', { class: 'head-meta muted small' }, '🎮 Bài này đang ẩn với học sinh – chỉ dùng để đấu cả lớp.') : null,
      tools
    ]), chipBar, box);
    draw();
  }

  /* —— Soạn đề luyện tập —— */

  function renderQuizEditor(courseId, quizId, initialMode) {
    fill(app, loading());
    Promise.all([api('course', { courseId: courseId }), quizId ? api('quiz', { id: quizId }) : Promise.resolve(null), getCourses()]).then(function (res) {
      var cd = res[0];
      var existing = res[1];
      var isFlash = (existing && existing.quiz && existing.quiz.mode === 'flash') || (!existing && initialMode === 'flash');
      if (isFlash) {
        drawCardEditor(cd, existing);
      } else {
        drawQuizEditor(cd, existing);
      }
    }, function (e) { fill(app, errorBox(e.message, function () { renderQuizEditor(courseId, quizId, initialMode); })); });
  }

  function cropCanvasBox(srcCanvas, box) {
    if (!box || box.length !== 4) return null;
    var W = srcCanvas.width;
    var H = srcCanvas.height;
    var padY = Math.round(H * 0.02);
    var padX = Math.round(W * 0.02);
    var y0 = Math.max(0, Math.floor((box[0] / 1000) * H) - padY);
    var x0 = Math.max(0, Math.floor((box[1] / 1000) * W) - padX);
    var y1 = Math.min(H, Math.ceil((box[2] / 1000) * H) + padY);
    var x1 = Math.min(W, Math.ceil((box[3] / 1000) * W) + padX);
    var cutW = x1 - x0;
    var cutH = y1 - y0;
    if (cutW <= 0 || cutH <= 0) return null;

    var maxDim = Math.max(cutW, cutH);
    var scale = Math.min(1, 480 / maxDim);
    var outW = Math.max(1, Math.round(cutW * scale));
    var outH = Math.max(1, Math.round(cutH * scale));

    var out = document.createElement('canvas');
    out.width = outW;
    out.height = outH;
    var octx = out.getContext('2d');
    octx.fillStyle = '#fff';
    octx.fillRect(0, 0, outW, outH);
    octx.drawImage(srcCanvas, x0, y0, cutW, cutH, 0, 0, outW, outH);
    return out.toDataURL('image/jpeg', 0.85);
  }

  function cropCardsPdf(file, cards, store) {
    var byPage = {};
    cards.forEach(function (c, idx) {
      if (c.box && c.page) {
        if (!byPage[c.page]) byPage[c.page] = [];
        byPage[c.page].push({ card: c, idx: idx });
      }
    });
    var pageNums = Object.keys(byPage).map(Number);
    if (!pageNums.length) return Promise.resolve();

    return loadPdfJs().then(function (lib) {
      return readArrayBuffer(file).then(function (buf) {
        return lib.getDocument({ data: buf }).promise;
      });
    }).then(function (doc) {
      var chain = Promise.resolve();
      pageNums.forEach(function (pNum) {
        chain = chain.then(function () {
          if (pNum < 1 || pNum > doc.numPages) return;
          return doc.getPage(pNum).then(function (page) {
            var unscaled = page.getViewport({ scale: 1 });
            var scale = 1600 / Math.max(unscaled.width, 1);
            var vp = page.getViewport({ scale: scale });
            var canvas = document.createElement('canvas');
            canvas.width = Math.round(vp.width);
            canvas.height = Math.round(vp.height);
            var ctx = canvas.getContext('2d');
            ctx.fillStyle = '#fff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            return page.render({ canvasContext: ctx, viewport: vp }).promise.then(function () {
              var items = byPage[pNum];
              items.forEach(function (it) {
                try {
                  var croppedUrl = cropCanvasBox(canvas, it.card.box);
                  if (croppedUrl) {
                    var key = newImageKey(it.idx);
                    store.put(key, croppedUrl);
                    it.card.imageKey = key;
                  }
                } catch (err) { /* bỏ qua lỗi cắt hình */ }
              });
            });
          }).catch(function () { /* bỏ qua lỗi trang */ });
        });
      });
      return chain;
    });
  }

  function cropCardsImage(file, cards, store) {
    var hasBoxes = cards.some(function (c) { return c.box; });
    if (!hasBoxes) return Promise.resolve();
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        var ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0);
        URL.revokeObjectURL(url);
        cards.forEach(function (c, idx) {
          if (c.box) {
            try {
              var croppedUrl = cropCanvasBox(canvas, c.box);
              if (croppedUrl) {
                var key = newImageKey(idx);
                store.put(key, croppedUrl);
                c.imageKey = key;
              }
            } catch (err) { /* bỏ qua lỗi cắt */ }
          }
        });
        resolve();
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        resolve();
      };
      img.src = url;
    });
  }

  function drawCardEditor(cd, existing) {
    var c = cd.course;
    if (!c.canEdit) return fill(app, errorBox('Bạn không có quyền soạn đề cho khóa này.'));
    var q = existing ? existing.quiz : null;
    var br = branchSelect(c, q ? (q.branch || existing.branch) : '');
    var ti = topicInput(cd.topics, q ? q.topic : openTopicOf(c.id));
    var title = h('input', { maxlength: '200', value: q ? q.title : '', placeholder: 'VD: Từ vựng Toán – Tiếng Anh' });
    var desc = h('textarea', { rows: '2', maxlength: '2000', placeholder: 'Lời dặn cho học sinh (không bắt buộc)' });
    desc.value = existing ? existing.description || '' : '';
    var gameOnly = h('input', { type: 'checkbox', checked: q ? !!q.gameOnly : false });
    var src = h('textarea', { class: 'quiz-src', rows: '18', spellcheck: 'false', placeholder: window.QuizFormat ? window.QuizFormat.CARD_SAMPLE : 'apple | quả táo\n7 × 8 | 56\nThủ đô của Việt Nam | Hà Nội' });
    src.value = existing ? existing.source || '' : '';
    var preview = h('div', { class: 'card-preview-grid' });
    var status = h('div', { class: 'parse-status' });
    var parsed = { questions: [], errors: [] };
    var dirty = false;
    var store = imageStore('quiz', q ? q.id : null, existing && existing.fullQuestions ? existing.fullQuestions.map(function (x) { return x.image; }).filter(Boolean) : []);
    var guessedFronts = {};
    var isProcessingFile = false;
    var loadedFileName = '';
    var pdfState = 'idle';

    if (br) br.addEventListener('change', function () { dirty = true; });

    function removeCardImage(cardIdx) {
      var lines = src.value.split('\n');
      var count = 0;
      for (var i = 0; i < lines.length; i++) {
        var line = lines[i].trim();
        if (!line || line.charAt(0) === '#') continue;
        var lastBar = line.lastIndexOf('|');
        var hasImg = false;
        var textPart = line;
        if (lastBar !== -1) {
          var afterLast = line.slice(lastBar + 1);
          if (/^\s*\[\s*(?:hình|ảnh|hinh|anh)\s*:?\s*[A-Za-z0-9_-]{1,40}\s*\]\s*$/i.test(afterLast)) {
            hasImg = true;
            textPart = line.slice(0, lastBar).trim();
          }
        }
        var barIdx = textPart.indexOf('|');
        if (barIdx === -1) continue;
        var front = textPart.slice(0, barIdx).trim();
        var back = textPart.slice(barIdx + 1).trim();
        if (!front || !back) continue;
        if (count === cardIdx) {
          if (hasImg) {
            lines[i] = lines[i].slice(0, lines[i].lastIndexOf('|')).trim();
            src.value = lines.join('\n');
            dirty = true;
            update();
          }
          return;
        }
        count++;
      }
    }

    function update() {
      parsed = window.QuizFormat ? window.QuizFormat.parseCards(src.value) : { questions: [], errors: [] };
      if (!src.value.trim()) {
        fill(status, h('span', { class: 'muted' }, 'Mỗi dòng một thẻ: mặt trước | mặt sau. Bấm "Xem mẫu" để thử.'));
        fill(preview);
        return;
      }
      fill(status, parsed.errors.length
        ? h('div', { class: 'errors' }, h('strong', null, 'Cần sửa ' + parsed.errors.length + ' lỗi:'), h('ul', null, parsed.errors.map(function (e) { return h('li', null, e); })))
        : h('span', { class: 'ok' }, '✓ Đọc được ' + parsed.questions.length + ' thẻ, không có lỗi.'));
      fill(preview, parsed.questions.map(function (x, i) {
        var back = (x.answers && x.answers[0]) || '';
        var isGuessed = !!guessedFronts[x.text.trim()];
        var imgWrap = null;
        if (x.image) {
          var el = store.el(x.image);
          var removeBtn = h('button', {
            type: 'button',
            class: 'mini-card-del-btn',
            title: 'Bỏ hình',
            onclick: function (e) {
              e.stopPropagation();
              removeCardImage(i);
            }
          }, 'Bỏ hình');
          imgWrap = h('div', { class: 'mini-card-img-wrap' }, el, removeBtn);
        }
        return h('div', { class: 'mini-card' + (isGuessed ? ' is-guessed' : '') },
          h('span', { class: 'mini-card-idx' }, '#' + (i + 1)),
          imgWrap,
          h('strong', { class: 'mini-card-front' }, x.text),
          isGuessed ? h('span', { class: 'mini-card-guessed' }, 'máy điền nghĩa') : null,
          h('span', { class: 'mini-card-back' }, back));
      }));
    }

    var t = null;
    src.addEventListener('input', function () { dirty = true; clearTimeout(t); t = setTimeout(update, 250); });

    setLeaveGuard(function () { return dirty; }, 'Bộ thẻ chưa được lưu. Rời trang?');

    var saveBtn = h('button', { type: 'button', class: 'btn btn-lg' }, q ? 'Lưu thay đổi' : 'Lưu bộ thẻ flashcard');
    saveBtn.addEventListener('click', function () {
      update();
      if (!title.value.trim()) return toast('Vui lòng nhập tên bài flashcard.', 'error');
      if (parsed.errors.length) return toast('Bộ thẻ còn lỗi, hãy kiểm tra danh sách lỗi.', 'error');
      busy(saveBtn, true, 'Đang lưu…');
      api('saveQuiz', {
        id: q ? q.id : undefined,
        courseId: c.id,
        title: title.value.trim(),
        topic: ti[0].value.trim(),
        branch: br ? br.value : '',
        description: desc.value.trim(),
        timeLimit: 0,
        showAnswers: true,
        gameOnly: gameOnly.checked,
        mode: 'flash',
        source: src.value,
        questions: parsed.questions,
        newImages: store.newImages(parsed.questions)
      }).then(function (r) {
        dirty = false;
        leaveGuard = null;
        coursesCache = null;
        delete viewCache['course:' + c.id];
        delete viewCache['quiz:' + r.id];
        if (br) setActiveBranch(c.id, br.value);
        toast('Đã lưu flashcard thành công.', 'success');
        go('#/luyen/' + r.id);
      }, function (e) { busy(saveBtn, false); toast(e.message, 'error'); });
    });

    var fileInput = h('input', { type: 'file', accept: 'application/pdf,.pdf,image/*', style: 'display:none' });
    var pdfDrop = null;
    var pdfBtn = null;

    function renderPdfDrop() {
      if (!pdfDrop) return;
      if (pdfState === 'busy') {
        pdfDrop.className = 'pdf-drop busy';
        fill(pdfDrop, loading('Đang đọc file… (có thể mất 20–60 giây)'));
      } else if (pdfState === 'done') {
        pdfDrop.className = 'pdf-drop done';
        fill(pdfDrop, '✓ Đã đọc từ ' + loadedFileName + ' · Chọn file khác');
      } else {
        pdfDrop.className = 'pdf-drop';
        fill(pdfDrop,
          h('div', { class: 'pdf-drop-icon' }, '📄'),
          h('div', { class: 'pdf-drop-title' }, 'Chọn file PDF hoặc ảnh – máy tự tạo thẻ'),
          h('div', { class: 'pdf-drop-sub' }, 'Hỗ trợ PDF chữ gõ, ảnh scan, thẻ có hình. Bạn xem lại trước khi lưu.'));
      }
    }

    function onFileChosen(file) {
      if (!file) return;
      if (file.size > 7 * 1024 * 1024) {
        return toast('File quá lớn (tối đa 7 MB). Hãy tách bớt trang.', 'error');
      }

      var mime = file.type || '';
      if (/\.pdf$/i.test(file.name)) mime = 'application/pdf';
      else if (/\.(jpe?g)$/i.test(file.name)) mime = 'image/jpeg';
      else if (/\.png$/i.test(file.name)) mime = 'image/png';
      else if (/\.webp$/i.test(file.name)) mime = 'image/webp';
      if (!mime) mime = 'application/pdf';

      isProcessingFile = true;
      if (!q) {
        pdfState = 'busy';
        renderPdfDrop();
      } else if (pdfBtn) {
        busy(pdfBtn, true, 'Đang đọc…');
      }

      readBase64(file).then(function (base64) {
        return api('cardsFromPdf', {
          courseId: c.id,
          data: base64,
          mimeType: mime,
          fileName: file.name
        });
      }).then(function (res) {
        var cards = (res && res.cards) || [];
        if (!cards.length) {
          toast('Không tìm thấy thẻ nào trong file.', 'error');
          isProcessingFile = false;
          if (!q) {
            pdfState = 'idle';
            renderPdfDrop();
          } else if (pdfBtn) {
            busy(pdfBtn, false);
          }
          return;
        }

        var isPdf = (mime === 'application/pdf' || /\.pdf$/i.test(file.name));
        var cropJob = isPdf ? cropCardsPdf(file, cards, store) : cropCardsImage(file, cards, store);

        return cropJob.then(function () {
          var lines = cards.map(function (card) {
            var line = card.front + ' | ' + card.back;
            if (card.imageKey) line += ' | [Hình: ' + card.imageKey + ']';
            return line;
          });
          src.value = lines.join('\n');
          dirty = true;

          if (!title.value.trim()) {
            var t = (res.title || '').trim();
            if (!t) t = file.name.replace(/\.[^.]+$/, '').trim();
            if (t) title.value = t;
          }

          var imgCount = 0;
          var guessedCount = 0;
          guessedFronts = {};
          cards.forEach(function (card) {
            if (card.imageKey) imgCount++;
            if (card.guessed) {
              guessedCount++;
              guessedFronts[card.front.trim()] = true;
            }
          });

          update();

          toast('Đã đọc ' + cards.length + ' thẻ (' + imgCount + ' thẻ có hình). Hãy xem lại trước khi lưu.');
          if (guessedCount > 0) {
            setTimeout(function () {
              toast(guessedCount + ' thẻ máy tự điền nghĩa — hãy kiểm tra.');
            }, 1500);
          }

          isProcessingFile = false;
          if (!q) {
            pdfState = 'done';
            loadedFileName = file.name;
            renderPdfDrop();
          } else if (pdfBtn) {
            busy(pdfBtn, false);
          }
        });
      }).catch(function (e) {
        isProcessingFile = false;
        toast(e.message, 'error');
        if (!q) {
          pdfState = 'idle';
          renderPdfDrop();
        } else if (pdfBtn) {
          busy(pdfBtn, false);
        }
      });
    }

    fileInput.addEventListener('change', function () {
      if (fileInput.files && fileInput.files[0]) {
        onFileChosen(fileInput.files[0]);
        fileInput.value = '';
      }
    });

    var sampleBtn = h('button', { type: 'button', class: 'btn btn-sm btn-ghost', onclick: function () {
      if (src.value.trim() && !confirm('Chèn ví dụ mẫu vào ô soạn thẻ?')) return;
      src.value = window.QuizFormat ? window.QuizFormat.CARD_SAMPLE : 'apple | quả táo\n7 × 8 | 56\nThủ đô của Việt Nam | Hà Nội';
      dirty = true;
      update();
    } }, 'Xem mẫu');

    var addBarItems = [];
    if (!q) {
      pdfDrop = h('div', { class: 'pdf-drop' });
      renderPdfDrop();
      pdfDrop.addEventListener('click', function () {
        if (isProcessingFile) return;
        if (src.value.trim() && !confirm('Thay các thẻ hiện tại bằng thẻ đọc từ file?')) return;
        fileInput.value = '';
        fileInput.click();
      });
      ['dragenter', 'dragover'].forEach(function (ev) {
        pdfDrop.addEventListener(ev, function (e) {
          e.preventDefault();
          if (!isProcessingFile) pdfDrop.classList.add('dragover');
        });
      });
      ['dragleave', 'drop'].forEach(function (ev) {
        pdfDrop.addEventListener(ev, function (e) {
          e.preventDefault();
          pdfDrop.classList.remove('dragover');
        });
      });
      pdfDrop.addEventListener('drop', function (e) {
        e.preventDefault();
        if (isProcessingFile) return;
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
          if (src.value.trim() && !confirm('Thay các thẻ hiện tại bằng thẻ đọc từ file?')) return;
          onFileChosen(e.dataTransfer.files[0]);
        }
      });
      addBarItems.push(sampleBtn);
    } else {
      pdfBtn = h('button', { type: 'button', class: 'btn btn-sm btn-ghost', onclick: function () {
        if (isProcessingFile) return;
        if (src.value.trim() && !confirm('Thay các thẻ hiện tại bằng thẻ đọc từ file?')) return;
        fileInput.value = '';
        fileInput.click();
      } }, '📄 Tạo thẻ từ PDF');
      addBarItems.push(pdfBtn, sampleBtn);
    }

    fill(app,
      h('a', { href: q ? '#/luyen/' + q.id : '#/khoa/' + encodeURIComponent(c.id), class: 'back' }, '← ' + (q ? q.title : c.name + ' · ' + c.grade)),
      h('div', { class: 'page-head' }, h('h1', null, q ? 'Sửa flashcard' : 'Soạn flashcard'), h('p', { class: 'muted' }, c.name + ' · ' + c.grade)),
      h('div', { class: 'panel form' },
        h('div', { class: 'row' + (br ? '' : ' two') }, field('Tên bài', title), br ? field('Nhánh', br) : null, field('Chủ đề', ti)),
        field('Lời dặn', desc),
        h('div', { class: 'field' },
          h('label', { class: 'check' }, gameOnly, '🎮 Chỉ dùng để đấu cả lớp (ẩn với học sinh)'),
          h('small', { class: 'muted small' }, 'Học sinh không thấy và không luyện được bài này. Bỏ chọn sau trận đấu để mở cho học sinh.'))),
      fileInput,
      (!q ? pdfDrop : null),
      h('div', { class: 'editor' },
        h('div', { class: 'editor-col' },
          h('div', { class: 'editor-head' },
            h('h2', null, 'Danh sách thẻ'),
            h('div', { class: 'add-bar' }, addBarItems)),
          src),
        h('div', { class: 'editor-col' },
          h('div', { class: 'editor-head' }, h('h2', null, 'Xem trước các thẻ')),
          status, preview)),
      h('div', { class: 'actions-end sticky-save' }, saveBtn));
    update();
  }

  function drawQuizEditor(cd, existing) {
    var c = cd.course;
    if (!c.canEdit) return fill(app, errorBox('Bạn không có quyền soạn đề cho khóa này.'));
    var q = existing ? existing.quiz : null;
    var br = branchSelect(c, q ? (q.branch || existing.branch) : '');
    var ti = topicInput(cd.topics, q ? q.topic : openTopicOf(c.id));
    var title = h('input', { maxlength: '200', value: q ? q.title : '', placeholder: 'VD: Luyện tập phân số – Đề 1' });
    var desc = h('textarea', { rows: '2', maxlength: '2000', placeholder: 'Lời dặn cho học sinh (không bắt buộc)' });
    desc.value = existing ? existing.description || '' : '';
    var limit = h('input', { type: 'number', min: '0', max: '300', value: q ? String(q.timeLimit || '') : '', placeholder: '0 = không giới hạn' });
    var show = h('input', { type: 'checkbox', checked: q ? q.showAnswers : true });
    var gameOnly = h('input', { type: 'checkbox', checked: q ? !!q.gameOnly : false });
    var src = h('textarea', { class: 'quiz-src', rows: '18', spellcheck: 'false', placeholder: window.QuizFormat.SAMPLE });
    src.value = existing ? existing.source || '' : '';
    var preview = h('div', { class: 'quiz-preview' });
    var status = h('div', { class: 'parse-status' });
    var parsed = { questions: [], errors: [] };
    var dirty = false;
    var store = imageStore('quiz', q ? q.id : null, existing && existing.fullQuestions ? existing.fullQuestions.map(function (x) { return x.image; }).filter(Boolean) : []);
    if (br) br.addEventListener('change', function () { dirty = true; });

    function update() {
      parsed = window.QuizFormat.parse(src.value);
      if (!src.value.trim()) {
        fill(status, h('span', { class: 'muted' }, 'Gõ hoặc dán đề vào ô bên trái. Bấm "Xem mẫu" để biết cách viết.'));
        fill(preview);
        return;
      }
      fill(status, parsed.errors.length
        ? h('div', { class: 'errors' }, h('strong', null, 'Cần sửa ' + parsed.errors.length + ' lỗi:'), h('ul', null, parsed.errors.map(function (e) { return h('li', null, e); })))
        : h('span', { class: 'ok' }, '✓ Đọc được ' + parsed.questions.length + ' câu, không có lỗi.'));
      fill(preview, parsed.questions.map(function (x, i) {
        return reviewItem({ type: x.type, text: x.text || '(thiếu nội dung)', options: x.options,
          correctAnswer: x.type === 'mc' ? x.correct : (x.answers || []).join('  |  '), answers: x.answers, explain: x.explain, col: x.col,
          imgEl: store.el(x.image), tools: imageTools(src, parsed, store, i, function () { dirty = true; update(); }) }, i, true);
      }));
    }
    var t = null;
    src.addEventListener('input', function () { dirty = true; clearTimeout(t); t = setTimeout(update, 250); });

    setLeaveGuard(function () { return dirty; }, 'Đề chưa được lưu. Rời trang?');

    var saveBtn = h('button', { class: 'btn btn-lg' }, q ? 'Lưu thay đổi' : 'Lưu bài luyện tập');
    saveBtn.addEventListener('click', function () {
      update();
      if (!title.value.trim()) return toast('Vui lòng nhập tên bài luyện tập.', 'error');
      if (parsed.errors.length) return toast('Đề còn lỗi, xem danh sách lỗi phía trên phần xem trước.', 'error');
      busy(saveBtn, true, 'Đang lưu…');
      api('saveQuiz', {
        id: q ? q.id : undefined, courseId: c.id, title: title.value.trim(), topic: ti[0].value.trim(),
        branch: br ? br.value : '',
        description: desc.value.trim(), timeLimit: Number(limit.value || 0), showAnswers: show.checked, gameOnly: gameOnly.checked,
        source: src.value, questions: parsed.questions, newImages: store.newImages(parsed.questions)
      }).then(function (r) {
        dirty = false;
        leaveGuard = null;
        coursesCache = null;
        delete viewCache['course:' + c.id];
        if (br) setActiveBranch(c.id, br.value);
        toast('Đã lưu bài luyện tập.', 'success');
        go('#/luyen/' + r.id);
      }, function (e) { busy(saveBtn, false); toast(e.message, 'error'); });
    });

    fill(app,
      h('a', { href: q ? '#/luyen/' + q.id : '#/khoa/' + encodeURIComponent(c.id), class: 'back' }, '← ' + (q ? q.title : c.name + ' · ' + c.grade)),
      h('div', { class: 'page-head' }, h('h1', null, q ? 'Sửa bài luyện tập' : 'Soạn bài luyện tập'), h('p', { class: 'muted' }, c.name + ' · ' + c.grade)),
      h('div', { class: 'panel form' },
        h('div', { class: 'row' + (br ? '' : ' two') }, field('Tên bài', title), br ? field('Nhánh', br) : null, field('Chủ đề', ti)),
        field('Lời dặn', desc),
        h('div', { class: 'row two' },
          field('Thời gian làm bài (phút)', limit),
          h('div', { class: 'field' },
            h('label', { class: 'check' }, show, 'Cho học sinh xem đáp án và lời giải sau khi nộp'),
            h('label', { class: 'check' }, gameOnly, '🎮 Chỉ dùng để đấu cả lớp (ẩn với học sinh)'),
            h('small', { class: 'muted small' }, 'Học sinh không thấy và không làm được bài này. Bỏ chọn sau trận đấu để mở cho học sinh luyện tập.')))),
      h('div', { class: 'editor' },
        h('div', { class: 'editor-col' },
          h('div', { class: 'editor-head' },
            h('h2', null, 'Nội dung đề'),
            h('div', { class: 'add-bar' },
              h('button', { class: 'btn btn-sm', onclick: function () {
                importPdfDialog(false, function (r, f) {
                  if (src.value.trim() && !confirm('Thay nội dung đề hiện tại bằng đề vừa đọc từ PDF?')) return;
                  src.value = r.source;
                  Object.keys(r.images || {}).forEach(function (k) { store.put(k, r.images[k]); });
                  dirty = true;
                  if (!title.value.trim() && f) title.value = f.name.replace(/\.pdf$/i, '') + (r.examName ? ' – ' + r.examName : '');
                  update();
                  toast('Đã đọc ' + r.count + ' câu' + (r.figureCount ? ', ' + r.figureCount + ' hình' : '') + (r.hasKey ? ', ' + r.keyed + ' câu có đáp án' : ', chưa thấy đáp án') + '. Hãy kiểm tra lại.', r.keyed === r.count ? 'success' : '');
                  if (r.guessed > 0) {
                    setTimeout(function () { toast(r.guessed + ' câu điền khuyết: máy đoán đáp án, hãy kiểm tra.'); }, 1500);
                  }
                });
              } }, '📄 Lấy đề từ PDF'),
              h('button', { class: 'btn btn-sm btn-ghost', onclick: function () { formatHelp(false, src, function () { dirty = true; update(); }); } }, 'Xem mẫu'))),
          src),
        h('div', { class: 'editor-col' },
          h('div', { class: 'editor-head' }, h('h2', null, 'Học sinh sẽ thấy')),
          status, preview)),
      h('div', { class: 'actions-end sticky-save' }, saveBtn));
    update();

  }

  /* ═════════ Quản lý tài khoản (admin) ═════════ */

  /* ═════════ Admin: thống kê sĩ số & học phí theo tháng ═════════ */

  function monthLabel(m) {
    var p = String(m || '').split('-');
    return p.length === 2 ? 'Tháng ' + Number(p[1]) + '/' + p[0] : m;
  }
  function shiftMonth(m, d) {
    var p = m.split('-').map(Number);
    var t = new Date(p[0], p[1] - 1 + d, 1);
    return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0');
  }
  function shortDate(iso) {
    var d = new Date(iso);
    return isNaN(d) ? '' : String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0');
  }

  var feeView = { course: '', status: 'all' };

  /**
   * Lưu học phí ở phía sau: bấm là đổi ngay trên màn hình, các lần bấm gần nhau được gộp
   * thành MỘT lần gọi máy chủ (setFees). Lỗi → trả ô đó về trạng thái cũ và báo.
   * Máy chủ chưa cập nhật (không có setFees) → gửi lần lượt từng setFee như trước.
   */
  var feeSync = {
    queue: [],        // {month, change, s, c, v}
    sending: false,
    timer: null,
    batch: true,
    view: null,       // {redraw} của trang học phí đang mở
    DELAY: 700,
    dirty: function () { return feeSync.queue.length > 0 || feeSync.sending; },
    detach: function () { feeSync.view = null; if (feeSync.queue.length) feeSync.flush(); },
    add: function (month, c, s, change) {
      if (s._server === undefined) s._server = { paid: s.paid, paidAt: s.paidAt, note: s.note };
      s._v = (s._v || 0) + 1;
      s.saving = true;
      s.paid = !!change.paid;
      if (s.paid && !s.paidAt) s.paidAt = new Date().toISOString();
      if (!s.paid) { s.paidAt = ''; s.note = ''; }
      if (change.note !== undefined) s.note = change.note;
      feeSync.queue.push({ month: month, c: c, s: s, v: s._v, change: Object.assign({ username: s.username, courseId: c.id }, change) });
      clearTimeout(feeSync.timer);
      feeSync.timer = setTimeout(feeSync.flush, feeSync.queue.length >= 30 ? 0 : feeSync.DELAY);
    },
    flush: function () {
      clearTimeout(feeSync.timer);
      if (feeSync.sending || !feeSync.queue.length) return;
      var items = feeSync.queue;
      feeSync.queue = [];
      feeSync.sending = true;
      var months = {};
      items.forEach(function (it) { (months[it.month] = months[it.month] || []).push(it); });
      var jobs = Object.keys(months).map(function (m) { return feeSync.send(m, months[m]); });
      Promise.all(jobs).then(function () {
        feeSync.sending = false;
        if (feeSync.view) feeSync.view.redraw();
        if (feeSync.queue.length) feeSync.timer = setTimeout(feeSync.flush, 0);
      });
    },
    send: function (month, items) {
      var done = function (it, fee, err) {
        var s = it.s;
        if (s._v !== it.v) return; // đã bấm tiếp sau đó → kết quả của lần bấm sau mới có hiệu lực
        s.saving = false;
        if (err) {
          s.paid = s._server.paid; s.paidAt = s._server.paidAt; s.note = s._server.note;
          return;
        }
        s.paid = fee.paid; s.paidAt = fee.paidAt; s.note = fee.note;
        s._server = { paid: s.paid, paidAt: s.paidAt, note: s.note };
        if (!s.paid && s.left) {
          var i = it.c.students.indexOf(s);
          if (i >= 0) it.c.students.splice(i, 1);
        }
      };
      var one = function (it) {
        return api('setFee', Object.assign({ month: month }, it.change)).then(function (r) { done(it, r.fee); }, function (e) { done(it, null, e); throw e; });
      };
      var sequential = function (list) {
        var errors = 0;
        return list.reduce(function (p, it) {
          return p.then(function () { return one(it).catch(function () { errors++; }); });
        }, Promise.resolve()).then(function () {
          if (errors) toast('Có ' + errors + ' thay đổi học phí chưa lưu được, đã trả lại như cũ.', 'error');
        });
      };
      if (!feeSync.batch) return sequential(items);
      return api('setFees', { month: month, changes: items.map(function (it) { return it.change; }) }).then(function (r) {
        var bad = [];
        items.forEach(function (it, i) {
          var x = r.results[i] || { error: 'Không có kết quả.' };
          if (x.error) bad.push(it.s.fullName + ': ' + x.error);
          done(it, x.fee, x.error);
        });
        if (bad.length) toast(bad.join(' · '), 'error');
      }, function (e) {
        if (e.oldServer) { feeSync.batch = false; return sequential(items); }
        items.forEach(function (it) { done(it, null, e); });
        toast('Chưa lưu được học phí: ' + e.message, 'error');
      });
    }
  };

  function renderFees(month) {
    if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) month = '';
    var key = 'fees:' + (month || 'now');
    if (!viewCache[key]) fill(app, loading());
    showCached(key, function () {
      return api('feeBoard', month ? { month: month } : {}).then(function (b) { delete b.ok; return b; });
    }, drawFees, function (e) { fill(app, errorBox(e.message, function () { renderFees(month); })); },
    function () { return feeSync.dirty(); });
  }

  function drawFees(b) {
    var month = b.month;
    var courses = b.courses;
    if (feeView.course && !courses.some(function (c) { return c.id === feeView.course; })) feeView.course = '';
    var cname = function (c) { return c.name + ' · ' + c.grade; };
    var enrolled = function (c) { return c.students.filter(function (s) { return !s.left; }); };
    var paidOf = function (c) { return enrolled(c).filter(function (s) { return s.paid; }).length; };

    var statsBox = h('div', { class: 'stats' });
    var classBody = h('tbody');
    var listBox = h('div');
    var courseChips = h('div', { class: 'chips filter' });
    var statusChips = h('div', { class: 'chips filter' });
    var search = h('input', { type: 'search', placeholder: 'Tìm học sinh…' });
    search.addEventListener('input', drawList);

    function drawStats() {
      var total = 0;
      var paid = 0;
      courses.forEach(function (c) { total += enrolled(c).length; paid += paidOf(c); });
      fill(statsBox,
        h('div', { class: 'stat' }, h('strong', null, String(b.activeStudents)), h('span', null, 'Học sinh đang học')),
        h('div', { class: 'stat' }, h('strong', null, String(total)), h('span', null, 'Lượt ghi danh (1 em học 2 lớp = 2)')),
        h('div', { class: 'stat' }, h('strong', null, paid + '/' + total), h('span', null, 'Lượt đã đóng ' + monthLabel(month).toLowerCase())),
        h('div', { class: 'stat' + (total - paid ? ' warn' : '') }, h('strong', null, String(total - paid)), h('span', null, 'Lượt chưa đóng')));
      fill(classBody, courses.map(function (c) {
        var n = enrolled(c).length;
        var p = paidOf(c);
        return h('tr', { class: 'click-row' + (feeView.course === c.id ? ' sel' : ''), onclick: function () { feeView.course = feeView.course === c.id ? '' : c.id; drawStats(); drawChips(); drawList(); } },
          h('td', { 'data-label': 'Lớp' }, h('strong', null, cname(c))),
          h('td', { class: 'col-teacher' }, c.teachers.length ? c.teachers.join(', ') : h('span', { class: 'muted' }, '—')),
          h('td', { 'data-label': 'Học sinh', class: 'num' }, String(n), c.inactive ? h('span', { class: 'muted small' }, ' (+' + c.inactive + ' khóa)') : null),
          h('td', { 'data-label': 'Đã đóng', class: 'num' }, h('span', { class: 'ok' }, String(p))),
          h('td', { 'data-label': 'Chưa đóng', class: 'num' }, n - p ? h('span', { class: 'pill p-todo' }, String(n - p)) : h('span', { class: 'muted' }, '0')));
      }));
    }

    function drawChips() {
      fill(courseChips, [['', 'Tất cả lớp']].concat(courses.map(function (c) { return [c.id, cname(c)]; })).map(function (f) {
        return h('button', { class: 'chip-btn' + (feeView.course === f[0] ? ' active' : ''), onclick: function () { feeView.course = f[0]; drawStats(); drawChips(); drawList(); } }, f[1]);
      }));
      fill(statusChips, [['all', 'Tất cả'], ['unpaid', 'Chưa đóng'], ['paid', 'Đã đóng']].map(function (f) {
        return h('button', { class: 'chip-btn' + (feeView.status === f[0] ? ' active' : ''), onclick: function () { feeView.status = f[0]; drawChips(); drawList(); } }, f[1]);
      }));
    }

    function shown(c) {
      var q = search.value.trim().toLowerCase();
      return c.students.filter(function (s) {
        if (feeView.status === 'paid' && !s.paid) return false;
        if (feeView.status === 'unpaid' && s.paid) return false;
        return !q || s.fullName.toLowerCase().indexOf(q) >= 0 || s.username.indexOf(q) >= 0;
      });
    }

    function drawList() {
      var groups = courses.filter(function (c) { return !feeView.course || c.id === feeView.course; });
      var any = false;
      fill(listBox, groups.map(function (c) {
        var list = shown(c);
        if (!list.length && (search.value.trim() || feeView.status !== 'all' || !feeView.course)) return null;
        any = true;
        var n = enrolled(c).length;
        return h('div', { class: 'panel fee-group' },
          h('div', { class: 'fee-group-head' },
            h('h3', null, cname(c)),
            h('span', { class: 'muted small' }, n + ' học sinh · ' + paidOf(c) + ' đã đóng')),
          list.length ? h('div', { class: 'fee-list' }, list.map(function (s) { return feeRow(c, s); }))
            : h('p', { class: 'muted' }, n ? 'Không có học sinh phù hợp.' : 'Lớp chưa có học sinh.'));
      }), any ? null : h('div', { class: 'panel empty' }, h('p', { class: 'muted' }, feeView.status === 'unpaid' ? '🎉 Tất cả đã đóng học phí ' + monthLabel(month).toLowerCase() + '.' : 'Không có học sinh phù hợp.')));
    }

    function feeRow(c, s) {
      var btn = h('button', { type: 'button', class: 'fee-btn' + (s.paid ? ' paid' : '') + (s.saving ? ' saving' : ''), title: s.saving ? 'Đang lưu…' : '' },
        s.paid ? '✓ Đã đóng' + (s.paidAt ? ' · ' + shortDate(s.paidAt) : '') : 'Chưa đóng');
      btn.addEventListener('click', function () {
        if (s.paid) return editPaid(c, s);
        save(c, s, { paid: true });
      });
      return h('div', { class: 'fee-row' + (s.left ? ' left' : '') },
        h('div', { class: 'fee-name' },
          h('strong', null, s.fullName),
          h('span', { class: 'muted small' }, s.username,
            s.left ? h('span', { class: 'pill p-wait' }, 'đã nghỉ / khóa') : null,
            s.note ? h('span', { class: 'fee-note' }, '· ' + s.note) : null)),
        btn);
    }

    /** Đổi ngay trên màn hình; lưu lên máy chủ ở phía sau (gộp nhiều lần bấm). */
    function save(c, s, change) {
      feeSync.add(month, c, s, change);
      drawStats();
      drawList();
    }

    function editPaid(c, s) {
      var note = h('input', { value: s.note || '', maxlength: '200', placeholder: 'vd: chuyển khoản, tiền mặt, giảm 50%…' });
      modal(s.fullName + ' · ' + cname(c), h('div', { class: 'form' },
        h('p', null, 'Đã đóng học phí ' + monthLabel(month).toLowerCase() + (s.paidAt ? ' (ghi nhận ' + fmtDate(s.paidAt) + ')' : '') + '.'),
        field('Ghi chú', note)), function (close) {
        var undo = h('button', { class: 'btn btn-ghost danger-text' }, 'Bỏ đánh dấu (chưa đóng)');
        var ok = h('button', { class: 'btn' }, 'Lưu ghi chú');
        undo.addEventListener('click', function () { close(); save(c, s, { paid: false }); });
        ok.addEventListener('click', function () { close(); save(c, s, { paid: true, note: note.value }); });
        return [undo, ok];
      });
    }

    function unpaidText() {
      var lines = ['Danh sách chưa đóng học phí ' + monthLabel(month).toLowerCase()];
      courses.forEach(function (c) {
        if (feeView.course && c.id !== feeView.course) return;
        var list = enrolled(c).filter(function (s) { return !s.paid; });
        if (!list.length) return;
        lines.push('', cname(c) + ' (' + list.length + ' em):');
        list.forEach(function (s, i) { lines.push((i + 1) + '. ' + s.fullName); });
      });
      return lines.length > 1 ? lines.join('\n') : '';
    }

    function csv() {
      var esc = function (v) { v = String(v == null ? '' : v); return /[",\n;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
      var rows = [['Lớp', 'Khối', 'Họ tên', 'Tên đăng nhập', 'Tháng', 'Trạng thái', 'Ngày ghi nhận', 'Ghi chú']];
      courses.forEach(function (c) {
        if (feeView.course && c.id !== feeView.course) return;
        c.students.forEach(function (s) {
          rows.push([c.name, c.grade, s.fullName, s.username, monthLabel(month), s.paid ? 'Đã đóng' : 'Chưa đóng', s.paidAt ? fmtDate(s.paidAt) : '', (s.left ? '(đã nghỉ) ' : '') + (s.note || '')]);
        });
      });
      var text = '﻿' + rows.map(function (r) { return r.map(esc).join(','); }).join('\r\n');
      saveBlob('hoc-phi-' + month + '.csv', new Blob([text], { type: 'text/csv;charset=utf-8' }));
    }

    var monthBar = h('div', { class: 'month-bar' },
      h('button', { class: 'icon-btn', 'aria-label': 'Tháng trước', onclick: function () { go('#/hoc-phi/' + shiftMonth(month, -1)); } }, '‹'),
      h('strong', { class: 'month-name' }, monthLabel(month)),
      h('button', { class: 'icon-btn', 'aria-label': 'Tháng sau', onclick: function () { go('#/hoc-phi/' + shiftMonth(month, 1)); } }, '›'),
      month !== b.today ? h('button', { class: 'btn btn-sm btn-ghost', onclick: function () { go('#/hoc-phi/' + b.today); } }, 'Về tháng này') : null);

    feeSync.view = { redraw: function () { drawStats(); drawList(); } };
    fill(app,
      h('div', { class: 'page-head' }, h('h1', null, 'Thống kê & học phí'),
        h('p', { class: 'muted' }, 'Sĩ số từng lớp và danh sách đóng học phí theo tháng. Bấm "Chưa đóng" để đánh dấu đã đóng.')),
      monthBar,
      statsBox,
      h('h2', { class: 'section-title' }, 'Sĩ số từng lớp'),
      h('div', { class: 'table-wrap' }, h('table', { class: 'table class-table' },
        h('thead', null, h('tr', null, h('th', null, 'Lớp'), h('th', { class: 'col-teacher' }, 'Giáo viên'), h('th', { class: 'num' }, 'Học sinh'), h('th', { class: 'num' }, 'Đã đóng'), h('th', { class: 'num' }, 'Chưa đóng'))),
        classBody)),
      h('p', { class: 'muted small' }, 'Chỉ đếm tài khoản học sinh đang mở; tài khoản bị khóa ghi riêng trong ngoặc. Bấm vào một lớp để xem danh sách lớp đó.'),
      h('div', { class: 'section-row' },
        h('h2', { class: 'section-title' }, 'Danh sách đóng học phí'),
        h('div', { class: 'add-bar' },
          h('button', { class: 'btn btn-sm btn-ghost', onclick: function () { var t = unpaidText(); if (t) copy(t); else toast('Không có ai chưa đóng.', 'success'); } }, 'Sao chép DS chưa đóng'),
          h('button', { class: 'btn btn-sm btn-ghost', onclick: csv }, 'Tải bảng (Excel)'))),
      h('div', { class: 'toolbar' }, search),
      courseChips,
      statusChips,
      listBox);
    drawStats();
    drawChips();
    drawList();
  }

  /** Trang chủ học sinh: học phí tháng này của em. Trang chủ admin: tóm tắt cả trung tâm. */
  function renderFeeBox(box, d) {
    if (d.fees && d.fees.length) {
      var month = d.fees[0].month;
      var unpaid = d.fees.filter(function (f) { return !f.paid; }).length;
      fill(box, h('div', { class: 'panel fee-mine' + (unpaid ? ' fee-due' : '') },
        h('div', { class: 'fee-group-head' },
          h('h3', null, 'Học phí ' + monthLabel(month).toLowerCase()),
          h('span', { class: 'muted small' }, unpaid ? 'Em nhắc bố mẹ giúp thầy nhé.' : 'Cảm ơn em và gia đình!')),
        h('div', { class: 'fee-list' }, d.fees.map(function (f) {
          return h('div', { class: 'fee-row' },
            h('div', { class: 'fee-name' }, h('strong', null, f.courseName), h('span', { class: 'muted small' }, f.courseGrade)),
            f.paid ? h('span', { class: 'pill p-done' }, '✓ Đã đóng') : h('span', { class: 'pill p-todo' }, 'Chưa đóng'));
        }))));
    } else if (d.feeSummary) {
      var s = d.feeSummary;
      fill(box, h('a', { class: 'task fee-summary', href: '#/hoc-phi' },
        h('span', { class: 'kind k-fee' }, 'HỌC PHÍ'),
        h('div', { class: 'task-main' }, h('strong', null, monthLabel(s.month) + ': ' + s.paid + '/' + s.total + ' lượt đã đóng'),
          h('span', { class: 'muted small' }, s.activeStudents + ' học sinh đang học · bấm để xem sĩ số và danh sách')),
        s.total - s.paid ? h('span', { class: 'pill p-todo' }, (s.total - s.paid) + ' chưa đóng') : h('span', { class: 'pill p-done' }, 'Đủ')));
    }
  }

  function renderUsers() {
    fill(app, loading());
    Promise.all([api('users'), getCourses()]).then(function (res) {
      drawUsers(res[0].users, res[1]);
    }, function (e) { fill(app, errorBox(e.message, renderUsers)); });
  }

  function courseChecks(courses, selected) {
    return h('div', { class: 'checks' }, courses.map(function (c) {
      var on = selected.indexOf(c.id) >= 0;
      var inp = h('input', { type: 'checkbox', value: c.id, checked: on });
      var lbl = h('label', { class: 'check' + (on ? ' checked' : '') },
        inp,
        c.name + ' ' + c.grade.replace('Lớp ', 'L'));
      inp.addEventListener('change', function () { lbl.classList.toggle('checked', inp.checked); });
      return lbl;
    }));
  }
  function checkedValues(box) {
    return Array.prototype.map.call(box.querySelectorAll('input:checked'), function (i) { return i.value; });
  }
  function roleSelect(value) {
    return h('select', null, ['student', 'teacher', 'khach', 'admin'].map(function (r) {
      return h('option', { value: r, selected: r === value }, ROLE_LABEL[r]);
    }));
  }

  /** Ẩn ô chọn khóa học khi vai trò là khách (khách không thuộc lớp nào). */
  function hideCoursesForGuest(select, courseField) {
    var sync = function () { courseField.style.display = select.value === 'khach' ? 'none' : ''; };
    select.addEventListener('change', sync);
    sync();
    return courseField;
  }

  function showPassword(username, password, role) {
    var text = (role === 'khach' ? 'Bảng hình học – Toán Thầy Minh' : 'Khu học tập Toán Thầy Minh') + '\nĐịa chỉ: ' + loginUrl() + '\nTên đăng nhập: ' + username + '\nMật khẩu: ' + password;
    modal('Thông tin đăng nhập', h('div', null,
      h('p', { class: 'muted' }, 'Mật khẩu chỉ hiện một lần. Hãy sao chép và gửi cho người dùng.'),
      h('pre', { class: 'cred' }, text)), function (close) {
      return [h('button', { class: 'btn btn-ghost', onclick: close }, 'Đóng'),
        h('button', { class: 'btn', onclick: function () { copy(text); } }, 'Sao chép')];
    });
  }

  function drawUsers(users, courses) {
    var nameOf = {};
    courses.forEach(function (c) { nameOf[c.id] = c.name + ' ' + c.grade.replace('Lớp ', 'L'); });

    var nU = h('input', { autocapitalize: 'none', spellcheck: 'false', placeholder: 'vd: hs001, gv.ngan' });
    var nN = h('input', { placeholder: 'Họ và tên' });
    var nR = roleSelect('student');
    var nC = courseChecks(courses, []);
    var nBtn = h('button', { class: 'btn', type: 'submit' }, 'Tạo tài khoản');
    var createForm = h('form', { class: 'form' },
      h('div', { class: 'row' }, field('Tên đăng nhập', nU, 'Chữ không dấu, số, dấu chấm'), field('Họ tên', nN), field('Vai trò', nR)),
      hideCoursesForGuest(nR, h('div', { class: 'field' }, h('span', null, 'Khóa học (học sinh: khóa được học · giáo viên: khóa được đăng bài, chấm bài)'), nC)),
      h('div', null, nBtn));
    createForm.addEventListener('submit', function (e) {
      e.preventDefault();
      busy(nBtn, true);
      api('createUser', { username: nU.value, fullName: nN.value, role: nR.value, courses: checkedValues(nC) }).then(function (d) {
        busy(nBtn, false);
        showPassword(d.user.username, d.password, d.user.role);
        renderUsers();
      }, function (err) { busy(nBtn, false); toast(err.message, 'error'); });
    });

    var bulkText = h('textarea', { rows: '5', spellcheck: 'false', placeholder: 'hs001, Nguyễn Văn An, toan4 tv4\nhs002, Trần Thị Bình, anh5\nhs003, Lê Minh Châu, toankhtn5 tvkhxh5 anh5' });
    var bulkRole = roleSelect('student');
    var bulkBtn = h('button', { class: 'btn', type: 'submit' }, 'Tạo hàng loạt');
    var bulkForm = h('form', { class: 'form' },
      field('Mỗi dòng một người: tên đăng nhập, họ tên, mã khóa (cách nhau bằng dấu cách)', bulkText,
        'Mã khóa: ' + courses.map(function (c) { return c.id + ' = ' + nameOf[c.id]; }).join(' · ')),
      h('div', { class: 'row' }, field('Vai trò cho cả danh sách', bulkRole)),
      h('div', null, bulkBtn));
    bulkForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var list = bulkText.value.split('\n').map(function (line) { return line.trim(); }).filter(Boolean).map(function (line) {
        var parts = line.split(/\s*[,;\t]\s*/);
        return { username: parts[0], fullName: parts[1] || '', courses: parts.slice(2).join(' '), role: bulkRole.value };
      });
      if (!list.length) return toast('Danh sách trống.', 'error');
      busy(bulkBtn, true, 'Đang tạo ' + list.length + ' tài khoản…');
      api('bulkCreate', { users: list }).then(function (d) {
        busy(bulkBtn, false);
        var okRows = d.results.filter(function (r) { return r.password; });
        var text = 'Khu học tập Toán Thầy Minh – ' + loginUrl() + '\n\n' +
          okRows.map(function (r) { return r.fullName + '\tTên đăng nhập: ' + r.username + '\tMật khẩu: ' + r.password; }).join('\n');
        modal('Kết quả tạo tài khoản', h('div', null,
          h('p', { class: 'muted' }, 'Tạo thành công ' + okRows.length + '/' + d.results.length + '. Mật khẩu chỉ hiện một lần, hãy sao chép lại.'),
          h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
            h('thead', null, h('tr', null, h('th', null, 'Tên đăng nhập'), h('th', null, 'Họ tên'), h('th', null, 'Mật khẩu / lỗi'))),
            h('tbody', null, d.results.map(function (r) {
              return h('tr', null, h('td', null, r.username), h('td', null, r.fullName),
                r.password ? h('td', { class: 'mono' }, r.password) : h('td', { class: 'err' }, r.error));
            }))))), function (close) {
          return [h('button', { class: 'btn btn-ghost', onclick: close }, 'Đóng'),
            okRows.length ? h('button', { class: 'btn', onclick: function () { copy(text); } }, 'Sao chép danh sách') : null];
        });
        if (okRows.length) { bulkText.value = ''; refreshList(); }
      }, function (err) { busy(bulkBtn, false); toast(err.message, 'error'); });
    });

    var search = h('input', { type: 'search', placeholder: 'Tìm theo tên hoặc tên đăng nhập…' });
    var filter = h('select', null,
      h('option', { value: '' }, 'Tất cả vai trò'),
      ['student', 'teacher', 'khach', 'admin'].map(function (r) { return h('option', { value: r }, ROLE_LABEL[r]); }));
    var tbody = h('tbody');
    var countEl = h('span', { class: 'muted small' });

    function drawRows() {
      var q = search.value.trim().toLowerCase();
      var list = users.filter(function (u) {
        return (!filter.value || u.role === filter.value) &&
          (!q || u.username.indexOf(q) >= 0 || u.fullName.toLowerCase().indexOf(q) >= 0);
      });
      countEl.textContent = list.length + ' tài khoản';
      fill(tbody, list.map(function (u) {
        return h('tr', { class: u.active ? '' : 'inactive' },
          h('td', { 'data-label': 'Tên đăng nhập', class: 'mono' }, u.username),
          h('td', { 'data-label': 'Họ tên' }, u.fullName),
          h('td', { 'data-label': 'Vai trò' }, h('span', { class: 'role-badge role-' + u.role }, ROLE_LABEL[u.role] || u.role)),
          h('td', { 'data-label': 'Khóa học' }, u.role === 'admin' ? h('span', { class: 'muted' }, 'Tất cả')
            : u.role === 'khach' ? h('span', { class: 'muted' }, '—')
            : u.courses.length ? h('div', { class: 'chips' }, u.courses.map(function (id) { return h('span', { class: 'chip' }, nameOf[id] || id); }))
              : h('span', { class: 'muted' }, 'Chưa có')),
          h('td', { 'data-label': 'Trạng thái', class: 'status' }, u.active ? 'Hoạt động' : h('span', { class: 'err' }, 'Đã khóa')),
          h('td', { class: 'actions' },
            h('button', { class: 'btn btn-sm btn-ghost', onclick: function () { editUser(u, courses); } }, 'Sửa'),
            h('button', { class: 'btn btn-sm btn-ghost', onclick: function () { resetPw(u); } }, 'Đặt lại MK'),
            u.username !== me.username ? h('button', { class: 'icon-btn danger', title: 'Xóa tài khoản', 'aria-label': 'Xóa tài khoản', onclick: function () { deleteUser(u); } }, '🗑') : null));
      }));
    }
    function refreshList() {
      api('users').then(function (d) { users = d.users; drawRows(); }, function (e) { toast(e.message, 'error'); });
    }
    search.addEventListener('input', drawRows);
    filter.addEventListener('change', drawRows);

    fill(app,
      h('div', { class: 'page-head' },
        h('h1', null, 'Quản lý tài khoản'),
        h('p', { class: 'muted' }, 'Cấp tài khoản cho học sinh và giáo viên, ghi danh theo khóa học.')),
      h('details', { class: 'panel', open: true }, h('summary', null, 'Tạo một tài khoản'), createForm),
      h('details', { class: 'panel' }, h('summary', null, 'Tạo nhiều học sinh một lúc'), bulkForm),
      h('div', { class: 'list-head' }, h('h2', { class: 'section-title' }, 'Danh sách tài khoản'), countEl),
      h('div', { class: 'toolbar' }, search, filter),
      h('div', { class: 'table-wrap' }, h('table', { class: 'table users' },
        h('thead', null, h('tr', null,
          h('th', null, 'Tên đăng nhập'), h('th', null, 'Họ tên'), h('th', null, 'Vai trò'),
          h('th', null, 'Khóa học'), h('th', null, 'Trạng thái'), h('th', null, ''))),
        tbody)));
    drawRows();
  }

  function editUser(u, courses) {
    var name = h('input', { value: u.fullName });
    var role = roleSelect(u.role);
    var checks = courseChecks(courses, u.courses);
    var active = h('input', { type: 'checkbox', checked: u.active });
    modal('Sửa tài khoản ' + u.username, h('div', { class: 'form' },
      field('Họ tên', name),
      field('Vai trò', role),
      hideCoursesForGuest(role, h('div', { class: 'field' }, h('span', null, 'Khóa học'), checks)),
      h('label', { class: 'check' }, active, 'Cho phép đăng nhập (bỏ chọn để khóa tài khoản)')), function (close) {
      var ok = h('button', { class: 'btn' }, 'Lưu');
      ok.addEventListener('click', function () {
        busy(ok, true);
        api('updateUser', { username: u.username, fullName: name.value, role: role.value, courses: checkedValues(checks), active: active.checked }).then(function () {
          close();
          toast('Đã lưu.', 'success');
          if (u.username === me.username) me.fullName = name.value;
          coursesCache = null;
          renderUsers();
        }, function (e) { busy(ok, false); toast(e.message, 'error'); });
      });
      return [h('button', { class: 'btn btn-ghost', onclick: close }, 'Hủy'), ok];
    });
  }

  function resetPw(u) {
    confirmBox('Đặt lại mật khẩu?', 'Tạo mật khẩu mới cho ' + u.fullName + ' (' + u.username + '). Mật khẩu cũ sẽ không dùng được nữa.', 'Đặt lại', function () {
      return api('resetPassword', { username: u.username }).then(function (d) { showPassword(d.username, d.password, u.role); });
    });
  }

  function deleteUser(u) {
    confirmBox('Xóa tài khoản?', 'Xóa vĩnh viễn tài khoản ' + u.fullName + ' (' + u.username + '). Nếu chỉ muốn tạm ngưng, hãy dùng "Sửa" và bỏ chọn "Cho phép đăng nhập".', 'Xóa', function () {
      return api('deleteUser', { username: u.username }).then(function () {
        toast('Đã xóa tài khoản.', 'success');
        coursesCache = null;
        renderUsers();
      });
    });
  }

  window.TTM = {
    app: app,
    h: h,
    fill: fill,
    append: append,
    toast: toast,
    busy: busy,
    loading: loading,
    errorBox: errorBox,
    modal: modal,
    confirmBox: confirmBox,
    api: api,
    go: go,
    route: route,
    modsReady: function () { if (waitMods) route(); },
    setLeaveGuard: setLeaveGuard,
    qImageEl: qImageEl,
    copy: copy,
    fmtScore: fmtScore,
    fmtDateTime: fmtDateTime,
    mathNodes: mathNodes,
    qNodes: qNodes,
    fracHint: fracHint,
    fillNodes: fillNodes,
    field: field,
    branchSelect: branchSelect,
    topicInput: topicInput,
    importPdfDialog: importPdfDialog,
    imageStore: imageStore,
    forgetCourse: function (id) { coursesCache = null; delete viewCache['course:' + id]; },
    store: store,
    getCourses: getCourses,
    mergedCourses: mergedCourses,
    courseColor: courseColor,
    classBadge: classBadge,
    pageHead: pageHead,
    icon: icon,
    getBlob: getBlob,
    blobUrl: blobUrl,
    compressImage: compressImage,
    isHeic: isHeic,
    readBase64: readBase64,
    openViewer: openViewer,
    fileKind: fileKind,
    fmtSize: fmtSize,
    fmtDate: fmtDate,
    isDemo: isDemo,
    MAX_BYTES: MAX_BYTES,
    forgetQaList: function () { qaListCache = qaListWait = null; },
    qaList: fetchQaListCached,
    getMe: function () { return me; },
    getSeq: function () { return routeSeq; },
    isCurrent: function (seq) { return seq === routeSeq; }
  };

  route();
  setTimeout(fileCache.prune, 8000);
})();
