/* Hỏi thầy – nhắn tin 1–1 học sinh ↔ thầy cô của lớp (Toán Thầy Minh)
 * Trang danh sách (#/hoi-thay), hội thoại học sinh (#/hoi-thay/<courseId>),
 * hội thoại thầy cô (#/hoi-thay/<courseId>/<username>).
 * ES5 thuần; dùng tiện ích window.TTM, không dùng innerHTML với dữ liệu người dùng.
 */
(function () {
  'use strict';

  var T = window.TTM;
  if (!T) return;
  var h = T.h;
  var fill = T.fill;

  var QA_MAX_TEXT = 2000;
  var QA_MAX_FILES = 5;
  var POLL_FAST = 12000;
  var POLL_SLOW = 30000;
  var IDLE_SLOW_MS = 3 * 60 * 1000;
  var OLD_SERVER_MSG = 'Máy chủ chưa cập nhật phần Hỏi thầy.';

  // Giữ chữ đang gõ dở theo hội thoại trong phiên mở trang (quay lại vẫn còn)
  var drafts = {};
  // Nhớ URL ảnh đã tải để vẽ lại tin nhắn không bị nháy
  var loadedThumbs = {};

  function draftKeyOf(me, courseId, student) {
    return (me ? me.username : '') + '|' + courseId + '|' + (student || '');
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function fmtTime(iso, compact) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d)) return '';
    var now = new Date();
    var hhmm = pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    if (d.toDateString() === now.toDateString()) return hhmm;
    var y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return compact ? 'Hôm qua' : 'Hôm qua ' + hhmm;
    var dm = pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1);
    if (d.getFullYear() === now.getFullYear()) return compact ? dm : dm + ' ' + hhmm;
    var dmy = dm + '/' + d.getFullYear();
    return compact ? dmy : dmy + ' ' + hhmm;
  }

  function courseLabel(c, fallbackId) {
    if (!c) return fallbackId || '';
    return c.name + (c.grade ? ' · ' + c.grade : '');
  }

  function isTouchDevice() {
    if (window.matchMedia) {
      try {
        if (window.matchMedia('(pointer: coarse)').matches) return true;
        if (window.matchMedia('(pointer: fine)').matches) return false;
      } catch (e) { /* bỏ qua */ }
    }
    return ('ontouchstart' in window) && window.innerWidth <= 900;
  }

  function isAllowedFile(file) {
    if (!file) return false;
    var mt = String(file.type || '').toLowerCase();
    var nm = String(file.name || '').toLowerCase();
    if (/\.(svgz?|html?)$/i.test(nm)) return false;
    if (T.isHeic(file)) return true;
    if (mt === 'application/pdf' || /\.pdf$/i.test(nm)) return true;
    return /^image\//.test(mt) && mt.indexOf('svg') < 0;
  }

  function errText(e) {
    if (e && e.oldServer) return OLD_SERVER_MSG;
    return (e && e.message) || 'Có lỗi xảy ra.';
  }

  /* ═════════ Danh sách hội thoại (#/hoi-thay) ═════════ */

  function renderList() {
    var seq = T.getSeq();
    var me = T.getMe();
    if (!me) return;
    var isStaff = me.role !== 'student';
    var box = h('div', null, T.loading('Đang tải tin nhắn…'));
    fill(T.app,
      T.pageHead(
        isStaff ? 'Tin nhắn học sinh' : 'Hỏi thầy',
        isStaff ? 'Xem và trả lời câu hỏi riêng của học sinh trong lớp.' : 'Chọn lớp để nhắn tin riêng với thầy cô.'
      ),
      box);

    Promise.all([T.getCourses(), T.api('qaList')]).then(function (res) {
      if (!T.isCurrent(seq)) return;
      var courses = res[0] || [];
      var threads = (res[1] && res[1].threads) || [];
      if (!isStaff) drawStudentList(box, courses, threads);
      else drawStaffInbox(box, courses, threads);
    }, function (e) {
      if (!T.isCurrent(seq)) return;
      fill(box, T.errorBox(errText(e), renderList));
    });
  }

  function drawStudentList(box, courses, threads) {
    var cs = T.mergedCourses(courses);
    if (!cs.length) {
      fill(box, h('div', { class: 'panel empty' }, h('p', null, 'Em chưa có lớp nào.')));
      return;
    }
    // Em chỉ có một lớp → mở thẳng hội thoại
    if (cs.length === 1) {
      location.replace('#/hoi-thay/' + encodeURIComponent(cs[0].id));
      return;
    }
    var byCourse = {};
    threads.forEach(function (t) { byCourse[t.courseId] = t; });
    var rows = cs.map(function (c) {
      var t = byCourse[c.id] || null;
      var preview = t
        ? (t.lastFrom === 'student' ? 'Em: ' : 'Thầy cô: ') + (t.lastText || '')
        : 'Bấm để hỏi thầy cô';
      return h('a', {
        class: 'qa-item' + (t && t.unread ? ' qa-unread' : ''),
        href: '#/hoi-thay/' + encodeURIComponent(c.id),
        style: '--c:' + T.courseColor(c.id)
      },
        h('span', { class: 'class-dot' }, T.classBadge(c)),
        h('span', { class: 'qa-item-main' },
          h('span', { class: 'qa-item-top' },
            h('b', { class: 'qa-item-title' }, courseLabel(c, c.id)),
            t ? h('span', { class: 'qa-item-time' }, fmtTime(t.lastAt, true)) : null),
          h('span', { class: 'qa-item-preview' }, preview)),
        h('span', { class: 'qa-item-end' },
          t && t.unread ? h('span', { class: 'qa-dot', 'aria-label': 'Có tin mới', title: 'Có tin mới' }) : null,
          T.icon('right', 'chev')));
    });
    fill(box, h('div', { class: 'qa-list' }, rows));
  }

  function drawStaffInbox(box, courses, threads) {
    var byId = {};
    courses.forEach(function (c) { byId[c.id] = c; });
    var waitingCount = threads.filter(function (t) { return t.waiting; }).length;
    var filter = waitingCount > 0 ? 'waiting' : 'all';

    var filterBar = h('div', { class: 'qa-toolbar' });
    var listWrap = h('div', null);
    var hint = h('p', { class: 'muted small qa-inbox-hint' }, 'Muốn nhắn trước cho một học sinh: vào Lớp học → Học sinh → Nhắn tin.');

    function draw() {
      var seg = h('div', { class: 'segmented' },
        h('button', {
          type: 'button',
          class: 'seg' + (filter === 'waiting' ? ' active' : ''),
          onclick: function () { filter = 'waiting'; draw(); }
        }, 'Chưa trả lời (' + waitingCount + ')'),
        h('button', {
          type: 'button',
          class: 'seg' + (filter === 'all' ? ' active' : ''),
          onclick: function () { filter = 'all'; draw(); }
        }, 'Tất cả (' + threads.length + ')'));
      fill(filterBar, seg);

      if (!threads.length) {
        fill(listWrap, h('div', { class: 'panel empty' },
          h('p', null, 'Chưa có học sinh nào nhắn tin.'),
          h('p', { class: 'muted small' }, 'Muốn nhắn trước cho học sinh, vào Lớp học → Học sinh → Nhắn tin.')));
        hint.hidden = true;
        return;
      }
      hint.hidden = false;
      var shown = filter === 'waiting' ? threads.filter(function (t) { return t.waiting; }) : threads;
      if (!shown.length) {
        fill(listWrap, h('div', { class: 'panel empty' },
          h('p', null, 'Không có học sinh nào đang chờ trả lời.'),
          h('p', null, h('button', {
            type: 'button',
            class: 'btn btn-sm btn-ghost',
            onclick: function () { filter = 'all'; draw(); }
          }, 'Xem tất cả tin nhắn'))));
        return;
      }
      var rows = shown.map(function (t) {
        var c = byId[t.courseId];
        var tag = t.unread
          ? h('span', { class: 'chip qa-chip-new' }, 'Mới')
          : t.waiting
            ? h('span', { class: 'chip qa-chip-wait' }, 'Chưa trả lời')
            : null;
        var preview = (t.lastFrom === 'staff' ? 'Thầy cô: ' : '') + (t.lastText || '');
        return h('a', {
          class: 'qa-item' + (t.unread ? ' qa-unread' : ''),
          href: '#/hoi-thay/' + encodeURIComponent(t.courseId) + '/' + encodeURIComponent(t.student),
          style: '--c:' + T.courseColor(t.courseId)
        },
          h('span', { class: 'class-dot' }, c ? T.classBadge(c) : '?'),
          h('span', { class: 'qa-item-main' },
            h('span', { class: 'qa-item-top' },
              h('b', { class: 'qa-item-title' }, t.fullName),
              h('span', { class: 'qa-item-course' }, courseLabel(c, t.courseId)),
              h('span', { class: 'qa-item-time' }, fmtTime(t.lastAt, true))),
            h('span', { class: 'qa-item-preview' }, preview)),
          h('span', { class: 'qa-item-end' }, tag, T.icon('right', 'chev')));
      });
      fill(listWrap, h('div', { class: 'qa-list' }, rows));
    }

    fill(box, filterBar, listWrap, hint);
    draw();
  }

  /* ═════════ Màn hội thoại (#/hoi-thay/<courseId>[/<username>]) ═════════ */

  function renderThread(courseId, student) {
    var seq = T.getSeq();
    var me = T.getMe();
    if (!me) return;
    var isStaff = me.role !== 'student';
    if (isStaff && !student) {
      location.replace('#/hoi-thay');
      return;
    }
    fill(T.app, T.loading('Đang mở hội thoại…'));

    Promise.all([
      T.getCourses().catch(function () { return []; }),
      T.api('qaThread', { courseId: courseId, student: isStaff ? student : '' })
    ]).then(function (res) {
      if (!T.isCurrent(seq)) return;
      var courses = res[0] || [];
      var data = res[1] || {};
      T.forgetQaList();
      mountThread(seq, me, isStaff, courseId, courses, data);
    }, function (e) {
      if (!T.isCurrent(seq)) return;
      fill(T.app, T.errorBox(errText(e), function () { renderThread(courseId, student); }));
    });
  }

  function mountThread(seq, me, isStaff, courseId, courses, initial) {
    var course = courses.filter(function (c) { return c.id === courseId; })[0] || null;
    var merged = T.mergedCourses(courses);
    var canonicalStudent = initial.student || (isStaff ? '' : me.username);
    var studentName = initial.fullName || canonicalStudent;
    var rev = Number(initial.rev) || 0;
    var messages = initial.messages || [];
    var dKey = draftKeyOf(me, courseId, canonicalStudent);

    var picked = []; // [{ file, url }]
    var sending = false;
    var stopped = false;
    var polling = false;
    var pollTimer = null;
    var lastChangeAt = Date.now();
    var stick = true;                  // đang ở cuối khung tin → ảnh tải xong vẫn giữ ở cuối
    var fitTimer = null;
    var missed = false;                // còn tin của bên kia chưa tải
    var waiting = !!initial.waiting;   // tin cuối là của học sinh, thầy cô chưa trả lời

    var backHref = (!isStaff && merged.length <= 1) ? '#/' : '#/hoi-thay';
    var headTitle = isStaff ? studentName : ('Hỏi thầy · ' + courseLabel(course, courseId));
    var headSub = isStaff ? courseLabel(course, courseId) : (course && course.teachers && course.teachers.length ? course.teachers.join(', ') : 'Thầy cô của lớp');

    var listEl = h('div', { class: 'qa-messages', role: 'log', 'aria-live': 'polite' });
    var newBtn = h('button', {
      type: 'button',
      class: 'btn btn-sm qa-new-btn',
      hidden: true,
      onclick: function () { scrollToBottom(); newBtn.hidden = true; }
    }, 'Có tin mới ↓');

    var doneBtn = h('button', { type: 'button', class: 'btn btn-sm btn-ghost qa-done-btn', title: 'Tin cuối không cần trả lời', hidden: true }, '✓ Đã xong');

    var picksEl = h('div', { class: 'qa-picks', hidden: true });
    var fileInput = h('input', { type: 'file', multiple: true, accept: 'image/*,application/pdf', hidden: true });
    var camInput = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true });
    var camBtn = h('button', {
      type: 'button',
      class: 'btn btn-sm btn-ghost qa-tool-btn',
      onclick: function () { camInput.click(); }
    }, '📷 Chụp ảnh');
    var pickBtn = h('button', {
      type: 'button',
      class: 'btn btn-sm btn-ghost qa-tool-btn',
      onclick: function () { fileInput.click(); }
    }, 'Chọn ảnh / file');

    var ta = h('textarea', {
      class: 'qa-input',
      rows: '1',
      maxlength: String(QA_MAX_TEXT),
      placeholder: isStaff ? 'Nhập tin nhắn cho học sinh…' : 'Nhập câu hỏi cho thầy cô…',
      'aria-label': isStaff ? 'Tin nhắn cho học sinh' : 'Câu hỏi cho thầy cô'
    });
    ta.value = drafts[dKey] || '';

    var sendBtn = h('button', {
      type: 'button',
      class: 'btn qa-send-btn',
      onclick: function () { doSend(); }
    }, 'Gửi');

    function autoSize() {
      ta.style.height = 'auto';
      var maxH = 128;
      ta.style.height = Math.min(maxH, Math.max(40, ta.scrollHeight)) + 'px';
    }

    ta.addEventListener('input', function () {
      drafts[dKey] = ta.value;
      autoSize();
    });

    ta.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) {
        if (e.isComposing || e.keyCode === 229) return;
        if (isTouchDevice()) return;
        e.preventDefault();
        doSend();
      }
    });

    function onPick(e) {
      var list = Array.prototype.slice.call(e.target.files || []);
      e.target.value = '';
      list.forEach(function (f) {
        if (!isAllowedFile(f)) {
          T.toast('Chỉ gửi được ảnh hoặc file PDF.', 'error');
          return;
        }
        var add = function (file) {
          if (picked.length >= QA_MAX_FILES) {
            T.toast('Chỉ gửi tối đa ' + QA_MAX_FILES + ' ảnh hoặc file mỗi tin nhắn.', 'error');
            return;
          }
          var isImg = /^image\//.test(file.type || '');
          picked.push({ file: file, url: isImg ? URL.createObjectURL(file) : null });
          drawPicks();
        };
        if (T.isHeic(f)) T.compressImage(f).then(add, function (err) { T.toast(err.message, 'error'); });
        else add(f);
      });
    }
    fileInput.addEventListener('change', onPick);
    camInput.addEventListener('change', onPick);

    function drawPicks() {
      if (!picked.length) {
        fill(picksEl);
        picksEl.hidden = true;
        return;
      }
      picksEl.hidden = false;
      fill(picksEl, picked.map(function (p) {
        var k = T.fileKind(p.file.type, p.file.name);
        return h('div', { class: 'qa-pick' },
          p.url
            ? h('img', { class: 'qa-pick-img', src: p.url, alt: p.file.name })
            : h('span', { class: 'qa-pick-doc' }, h('span', { class: 'kind ' + k[1] }, k[0]), h('span', { class: 'qa-pick-name' }, p.file.name)),
          h('button', {
            type: 'button',
            class: 'qa-pick-x',
            'aria-label': 'Bỏ file',
            onclick: function () {
              if (p.url) URL.revokeObjectURL(p.url);
              var idx = picked.indexOf(p);
              if (idx >= 0) picked.splice(idx, 1);
              drawPicks();
            }
          }, '×'));
      }));
    }

    function isNearBottom() {
      return listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight < 72;
    }

    function scrollToBottom() {
      listEl.scrollTop = listEl.scrollHeight;
      stick = true;
      newBtn.hidden = true;
    }

    listEl.addEventListener('scroll', function () {
      stick = isNearBottom();
      if (isNearBottom()) newBtn.hidden = true;
    });

    function fileEl(msg, f) {
      var key = 'qa:' + msg.id + ':' + f.fileId;
      var fetcher = function () { return T.api('qaFile', { messageId: msg.id, fileId: f.fileId }); };
      var isImg = /^image\//i.test(f.mimeType || '');
      if (isImg) {
        var cachedUrl = loadedThumbs[key];
        var img = h('img', { class: 'qa-thumb', alt: f.name, src: cachedUrl || '' });
        img.addEventListener('load', function () { if (stick && !stopped) scrollToBottom(); });
        var btn = h('button', {
          type: 'button',
          class: 'qa-img-btn' + (cachedUrl ? '' : ' loading-img'),
          'aria-label': 'Xem ảnh ' + f.name,
          onclick: function () { T.openViewer(f.name, key, fetcher); }
        }, cachedUrl ? img : h('span', { class: 'qa-img-ph' }, 'Đang tải ảnh…'));
        if (!cachedUrl) {
          T.getBlob(key, fetcher).then(function (r) {
            var u = T.blobUrl(r);
            loadedThumbs[key] = u;
            if (!document.body.contains(btn)) return;
            img.src = u;
            btn.className = 'qa-img-btn';
            fill(btn, img);
          }, function () {
            if (!document.body.contains(btn)) return;
            btn.className = 'qa-img-btn';
            fill(btn, h('span', { class: 'qa-img-ph' }, '🖼 ' + f.name));
            if (stick) scrollToBottom();
          });
        }
        return btn;
      }
      var sizeTxt = f.size ? ' (' + T.fmtSize(f.size) + ')' : '';
      return h('button', {
        type: 'button',
        class: 'qa-pdf-btn',
        onclick: function () { T.openViewer(f.name, key, fetcher); }
      }, '📄 ' + f.name + sizeTxt);
    }

    /** Số phiên bản sau khi mình gửi/xóa. Nhảy quá 1 nghĩa là bên kia vừa nhắn mà mình chưa có → tải lại đủ tin. */
    function takeRev(r) {
      var next = Number(r && r.rev) || 0;
      if (next === rev + 1) rev = next;
      else if (next > rev) { rev = -1; missed = true; }
    }

    function deleteMsg(m) {
      T.confirmBox('Xóa tin nhắn này?', 'Tin nhắn và file đính kèm sẽ bị xóa khỏi hội thoại.', 'Xóa', function () {
        return T.api('qaDelete', { messageId: m.id }).then(function (r) {
          if (stopped || !T.isCurrent(seq)) return;
          takeRev(r);
          messages = messages.filter(function (x) { return x.id !== m.id; });
          lastChangeAt = Date.now();
          T.forgetQaList();
          waiting = !!messages.length && messages[messages.length - 1].role === 'student';
          drawMessages({ keepPos: true });
          schedulePoll(missed ? 200 : POLL_FAST);
          T.toast('Đã xóa tin nhắn.', 'success');
        });
      });
    }

    function drawMessages(opts) {
      opts = opts || {};
      doneBtn.hidden = !(isStaff && waiting && messages.length);
      fitShell();
      var wasBottom = stick;
      var prevTop = listEl.scrollTop;

      if (!messages.length) {
        fill(listEl, h('div', { class: 'qa-empty' },
          h('p', null, isStaff
            ? ('Chưa có tin nhắn nào với ' + studentName + '. Gửi tin nhắn đầu tiên ở bên dưới.')
            : 'Em có chỗ nào chưa hiểu thì nhắn hỏi thầy cô ở bên dưới nhé!')));
        newBtn.hidden = true;
        return;
      }

      fill(listEl, messages.map(function (m) {
        var delBtn = isStaff ? h('button', {
          type: 'button',
          class: 'qa-del-btn',
          onclick: function () { deleteMsg(m); }
        }, 'Xóa') : null;
        return h('div', { class: 'qa-row ' + (m.mine ? 'qa-mine' : 'qa-other') },
          !m.mine || (isStaff && m.name !== me.fullName) ? h('div', { class: 'qa-sender' }, m.name) : null,
          h('div', { class: 'qa-bubble' },
            m.text ? h('div', { class: 'qa-text' }, m.text) : null,
            m.files && m.files.length ? h('div', { class: 'qa-files' }, m.files.map(function (f) { return fileEl(m, f); })) : null),
          h('div', { class: 'qa-meta' },
            h('span', null, fmtTime(m.sentAt, false)),
            delBtn));
      }));

      if (opts.forceBottom) {
        scrollToBottom();
      } else if (opts.hasNew) {
        if (wasBottom) scrollToBottom();
        else {
          listEl.scrollTop = prevTop;
          newBtn.hidden = false;
        }
      } else if (opts.keepPos) {
        listEl.scrollTop = prevTop;
      }
    }

    function doSend() {
      if (sending || stopped) return;
      if (T.isDemo()) {
        T.toast('Tài khoản demo không gửi được tin nhắn.', 'error');
        return;
      }
      var sentRaw = ta.value;
      var text = sentRaw.replace(/\r\n/g, '\n').trim();
      if (!text && !picked.length) {
        ta.focus();
        return;
      }
      if (text.length > QA_MAX_TEXT) {
        T.toast('Tin nhắn dài quá ' + QA_MAX_TEXT + ' ký tự.', 'error');
        return;
      }
      var snapshot = picked.slice();
      sending = true;
      T.busy(sendBtn, true, snapshot.length ? 'Đang gửi ảnh…' : 'Đang gửi…');

      Promise.all(snapshot.map(function (p) {
        var f = p.file;
        return (/^image\//.test(f.type || '') || T.isHeic(f)) ? T.compressImage(f) : Promise.resolve(f);
      })).then(function (files) {
        var total = files.reduce(function (sum, f) { return sum + (f.size || 0); }, 0);
        if (total > T.MAX_BYTES) {
          throw new Error('Tổng dung lượng quá lớn (' + T.fmtSize(total) + ', tối đa 20 MB). Hãy bớt ảnh.');
        }
        return Promise.all(files.map(function (f) {
          return T.readBase64(f).then(function (b64) {
            return { name: f.name, mimeType: f.type || 'application/octet-stream', data: b64 };
          });
        }));
      }).then(function (payloadFiles) {
        return T.api('qaSend', {
          courseId: courseId,
          student: isStaff ? canonicalStudent : '',
          text: text,
          files: payloadFiles
        });
      }).then(function (r) {
        sending = false;
        T.busy(sendBtn, false);
        // Gửi xong thì bỏ chữ nháp; chữ gõ thêm trong lúc đang gửi được giữ lại.
        if (ta.value === sentRaw) ta.value = '';
        else if (ta.value.indexOf(sentRaw) === 0) ta.value = ta.value.slice(sentRaw.length).replace(/^\s+/, '');
        drafts[dKey] = ta.value;
        if (stopped || !T.isCurrent(seq)) { T.forgetQaList(); return; }
        autoSize();
        snapshot.forEach(function (p) {
          if (p.url) URL.revokeObjectURL(p.url);
          var idx = picked.indexOf(p);
          if (idx >= 0) picked.splice(idx, 1);
        });
        drawPicks();

        takeRev(r);
        waiting = !isStaff;
        if (r && r.message && !messages.some(function (x) { return x.id === r.message.id; })) {
          messages.push(r.message);
        }
        lastChangeAt = Date.now();
        T.forgetQaList();
        drawMessages({ forceBottom: true });
        schedulePoll(missed ? 200 : POLL_FAST);
      }, function (e) {
        sending = false;
        T.busy(sendBtn, false);
        // Lỗi: giữ nguyên chữ và ảnh đã chọn
        T.toast(errText(e), 'error');
      });
    }

    /* ── Tự hỏi tin mới (12s → 30s sau 3 phút yên ắng; dừng khi ẩn tab hoặc rời trang) ── */
    function pollDelay() {
      return (Date.now() - lastChangeAt >= IDLE_SLOW_MS) ? POLL_SLOW : POLL_FAST;
    }

    function schedulePoll(ms) {
      clearTimeout(pollTimer);
      pollTimer = null;
      if (stopped || !T.isCurrent(seq) || document.hidden) return;
      pollTimer = setTimeout(doPoll, typeof ms === 'number' ? ms : pollDelay());
    }

    /** Khung chat vừa khít từ chỗ bắt đầu tới thanh menu dưới (có thể có dải "Cài app" phía trên), để ô nhập không bị che. */
    function fitShell() {
      if (stopped || !T.isCurrent(seq)) { stopPoll(); return; }
      var nav = document.querySelector('.tab-bar');
      var top = shell.getBoundingClientRect().top + (window.pageYOffset || 0);
      var bottom = (nav && nav.offsetHeight) || 0;
      var hpx = Math.max(320, Math.floor(window.innerHeight - top - bottom - 12)) + 'px';
      if (shell.style.height === hpx) return;
      shell.style.height = hpx;
      if (stick) scrollToBottom();
    }

    function stopPoll() {
      stopped = true;
      clearTimeout(pollTimer);
      pollTimer = null;
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('resize', fitShell);
      clearInterval(fitTimer);
    }

    function onVis() {
      if (stopped || !T.isCurrent(seq)) { stopPoll(); return; }
      if (document.hidden) {
        clearTimeout(pollTimer);
        pollTimer = null;
      } else {
        schedulePoll(600);
      }
    }

    function doPoll() {
      pollTimer = null;
      if (stopped || !T.isCurrent(seq) || document.hidden || polling) return;
      if (sending) { schedulePoll(POLL_FAST); return; }
      polling = true;
      T.api('qaThread', {
        courseId: courseId,
        student: isStaff ? canonicalStudent : '',
        rev: rev
      }).then(function (r) {
        polling = false;
        if (stopped || !T.isCurrent(seq)) return;
        // Câu trả lời cũ về muộn (mình vừa gửi/xóa xong) thì bỏ qua.
        if (r && !r.same && Number(r.rev) >= rev) {
          missed = false;
          waiting = !!r.waiting;
          var prevLast = messages.length ? messages[messages.length - 1].id : '';
          var prevLen = messages.length;
          rev = Number(r.rev) || rev;
          messages = r.messages || [];
          var nextLast = messages.length ? messages[messages.length - 1].id : '';
          var hasNew = messages.length > prevLen || (nextLast && nextLast !== prevLast);
          lastChangeAt = Date.now();
          T.forgetQaList();
          drawMessages({ hasNew: hasNew, keepPos: !hasNew });
        }
        schedulePoll();
      }, function () {
        polling = false;
        if (stopped || !T.isCurrent(seq)) return;
        // Lỗi mạng khi hỏi ngầm thì im lặng
        schedulePoll();
      });
    }

    document.addEventListener('visibilitychange', onVis);
    T.setLeaveGuard(
      function () { return picked.length > 0; },
      isStaff
        ? 'Bạn còn ảnh/file chưa gửi. Rời trang sẽ bỏ các ảnh/file đang chọn?'
        : 'Em còn ảnh/file chưa gửi. Rời trang sẽ bỏ các ảnh/file đang chọn?',
      function () {
        stopPoll();
        picked.forEach(function (p) { if (p.url) URL.revokeObjectURL(p.url); });
        picked = [];
      }
    );

    doneBtn.addEventListener('click', function () {
      T.busy(doneBtn, true, 'Đang lưu…');
      T.api('qaDone', { courseId: courseId, student: canonicalStudent, rev: rev }).then(function (r) {
        T.busy(doneBtn, false);
        T.forgetQaList();
        if (stopped || !T.isCurrent(seq)) return;
        if (!r.done) { schedulePoll(200); return T.toast('Em vừa nhắn thêm tin mới.'); }
        waiting = false;
        doneBtn.hidden = true;
        T.toast('Đã chuyển khỏi mục Chưa trả lời.', 'success');
      }, function (e) { T.busy(doneBtn, false); T.toast(errText(e), 'error'); });
    });

    var header = h('div', { class: 'qa-head' },
      h('a', { class: 'qa-back', href: backHref, 'aria-label': 'Quay lại' }, '←'),
      h('div', { class: 'qa-head-info' },
        h('h1', { class: 'qa-head-title' }, headTitle),
        headSub ? h('div', { class: 'qa-head-sub' }, headSub) : null),
      doneBtn);

    var notice = !isStaff
      ? h('div', { class: 'qa-notice' }, 'Chỉ em và thầy cô của lớp đọc được. Thầy cô trả lời khi rảnh nhé.')
      : null;

    var composer = h('div', { class: 'qa-composer' },
      picksEl,
      h('div', { class: 'qa-tools' }, camBtn, pickBtn, camInput, fileInput),
      h('div', { class: 'qa-input-row' }, ta, sendBtn));

    var shell = h('div', { class: 'qa-shell' },
      header,
      notice,
      h('div', { class: 'qa-body-wrap' }, listEl, newBtn),
      composer);

    fill(T.app, shell);
    fitShell();
    window.addEventListener('resize', fitShell);
    fitTimer = setInterval(fitShell, 1000); // dải "Cài app" có thể hiện muộn hoặc bị đóng
    autoSize();
    drawMessages({ forceBottom: true });
    schedulePoll(POLL_FAST);
  }

  window.TTMHoiThay = {
    renderList: renderList,
    renderThread: renderThread
  };
})();
