/* Mê cung giải mã – chơi cả lớp (window.MCPhong). Dùng lại phòng rooms/$pin của Đấu cả lớp, không cần sửa luật Firebase.
 * state = {phase, index, total, startedAt, endedAt, mode:'mecung', limitSec, chuDe, hat, deck, tuyen:[số câu từng đường]}
 * players/$uid (chính em đó ghi) = {name, username, joinedAt, mau, o:'x,y', mana, diem, dung, sai, goiY, r:'0110' rương đã mở, no: rương đang nợ, so: số câu đã trả lời, k: số lần sai/gợi ý từng câu, xong}
 * Máy học sinh tự chấm (giống Ôn từ vựng); thầy cô điều khiển qua state.
 */
(function () {
  'use strict';
  var SDK = 'https://www.gstatic.com/firebasejs/10.14.1/', TS = { '.sv': 'timestamp' }, GIAN = 700, KHOA = 'ttm_mecung_host';
  var lech = 0, napSdk = null, ketNoi = [], henGio = [], M = window.MC, el = M.el, nut = M.nut;

  function $(id) { return document.getElementById(id); }
  function doc(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function ghi(k, v) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* bỏ qua */ } }
  function docJ(k) { try { return JSON.parse(doc(k) || 'null'); } catch (e) { return null; } }
  function nguoiDung() { var m = docJ('ttm_me'); return doc('ttm_token') && m && m.username ? m : null; }
  function laThay() { var m = nguoiDung(); return !!m && (m.role === 'teacher' || m.role === 'admin'); }
  function gioMay() { return Date.now() + lech; }
  function dep(pin) { return pin.slice(0, 3) + ' ' + pin.slice(3); }
  function dongHo(ms) { var s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + s % 60; }
  function dsKhoa(o) { var r = []; for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) r.push(k); return r; }

  function nap(src) { return new Promise(function (ok, hong) { var s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = function () { hong(new Error('Không tải được phần chơi chung. Kiểm tra mạng rồi thử lại nhé.')); }; document.head.appendChild(s); }); }
  function ketFirebase() {
    if (!napSdk) napSdk = nap(SDK + 'firebase-app-compat.js').then(function () { return Promise.all([nap(SDK + 'firebase-auth-compat.js'), nap(SDK + 'firebase-database-compat.js')]); }).then(function () {
      var F = window.firebase; if (!F.apps.length) F.initializeApp(window.FIREBASE_CONFIG);
      F.database().ref('.info/serverTimeOffset').on('value', function (s) { lech = Number(s.val() || 0); });
      // chờ khôi phục phiên cũ để tải lại trang vẫn là cùng một người
      return new Promise(function (ok, hong) { var bo = F.auth().onAuthStateChanged(function (u) { bo(); if (u) ok(u.uid); else F.auth().signInAnonymously().then(function (c) { ok(c.user.uid); }, hong); }, hong); });
    }).then(function (uid) { return { db: window.firebase.database(), uid: uid }; });
    napSdk.then(null, function () { napSdk = null; });
    return napSdk;
  }
  function nghe(ref, fn, hong) { var f = ref.on('value', fn, hong || function () {}); ketNoi.push([ref, f]); }
  function nhip(fn, ms) { henGio.push(setInterval(fn, ms)); }
  function thao() { ketNoi.forEach(function (k) { k[0].off('value', k[1]); }); henGio.forEach(clearInterval); ketNoi = []; henGio = []; }
  function veMenu() { thao(); if (/[?&]phong=/.test(location.search) && history.replaceState) history.replaceState(null, '', location.pathname); M.veMenu(); }
  function phu(cls) { var p = M.xoa($('phong')), t = el('div', 'mp-the ' + (cls || '')); p.appendChild(t); p.hidden = false; return t; }
  function anPhu() { $('phong').hidden = true; M.xoa($('phong')); }
  function baoLoi(chu) { thao(); M.dongHop(); M.xoa($('menuTrong')); M.moTranh(); var t = phu('mp-hep'); M.them(t, [el('h2', '', 'Chưa vào được phòng'), el('p', '', chu), nut('Về trang đầu', 'chinh', veMenu)]); }
  function loiChu(e) { return /permission/i.test(String(e && (e.code || e.message))) ? 'Phòng không cho phép thao tác này. Thử tải lại trang nhé.' : (e && e.message) || 'Mạng chưa ổn, thử lại nhé.'; }
  function dangCho(chu) { M.xoa($('menuTrong')); M.moTranh(); M.them(phu('mp-hep'), el('h2', '', chu)); }
  function hetLuc(st) { return st.startedAt ? (st.endedAt || Number(st.startedAt) + Number(st.limitSec || 600) * 1000) : 0; }

  /** Điểm cao trước; bằng điểm thì về đích sớm hơn, đúng nhiều hơn, vào phòng sớm hơn. */
  function xepHang(ps) {
    var ds = dsKhoa(ps || {}).map(function (id) {
      var p = ps[id] || {}, r = String(p.r || '');
      return { id: id, ten: p.name || 'Cáo con', username: p.username || '', mau: Number(p.mau) || 0, diem: Number(p.diem) || 0, dung: Number(p.dung) || 0, sai: Number(p.sai) || 0, mana: p.mana === undefined ? 100 : Number(p.mana), ruong: p.so === undefined ? r.split('1').length - 1 : Number(p.so) || 0, r: r, kho: String(p.k || ''), xong: Number(p.xong) || 0, vao: Number(p.joinedAt) || 0, o: p.o };
    });
    ds.sort(function (a, b) { return b.diem - a.diem || (a.xong || 1e15) - (b.xong || 1e15) || b.dung - a.dung || a.vao - b.vao; });
    ds.forEach(function (d, i) { d.hang = i + 1; }); return ds;
  }
  function bay(ds) { return ds.map(function (d) { return { id: d.id, ten: d.ten, mau: d.mau, o: d.o, xong: !!d.xong }; }); }
  function anhCao(mau, vui) { var c = el('canvas'); c.width = 190; c.height = 182; M.veCao(c, mau, vui ? 'vui' : ''); return c; }
  function veBay(hop, ds) { M.xoa(hop); ds.slice().sort(function (a, b) { return a.vao - b.vao; }).forEach(function (d) { M.them(hop, el('div', 'mp-cao', anhCao(d.mau), el('span', '', d.ten))); }); }
  function veBang(hop, ds, toi, thay) {
    M.xoa(hop); ds.forEach(function (d) {
      var c = el('i'); c.style.background = (M.MAU[d.mau] || M.MAU[0]).ma; var kho = thay && !d.xong && (d.mana <= 0 || d.sai >= 4);
      M.them(hop, el('div', 'mp-dong' + (d.id === toi ? ' mp-toi' : ''), el('span', 'mp-so', d.hang), c, el('b', '', (kho ? '🆘 ' : '') + d.ten), el('em', '', (d.xong ? '🏁 ' : '') + d.ruong + ' câu'), el('strong', '', d.diem)));
    });
  }
  function veBuc(ds) { return el('div', 'mp-buc', [1, 0, 2].map(function (i) { var d = ds[i]; return d ? el('div', 'mp-cot mp-' + (i + 1), anhCao(d.mau, true), el('b', '', d.ten), el('div', '', ['🥇', '🥈', '🥉'][i], el('br'), d.diem + ' điểm')) : null; })); }

  /* ═════════ Học sinh ═════════ */
  function vao(pin, bietDanh) {
    pin = String(pin || '').replace(/\D/g, ''); if (pin.length !== 6) return baoLoi('Mã phòng có đúng 6 chữ số.');
    thao(); dangCho('Đang vào phòng ' + dep(pin) + '…');
    ketFirebase().then(function (fb) {
      var phong = fb.db.ref('rooms/' + pin);
      return phong.child('state').once('value').then(function (s) {
        var st = s.val(); if (!st) return baoLoi('Phòng ' + dep(pin) + ' không tồn tại hoặc đã kết thúc. Con xem lại mã trên màn hình của thầy cô nhé.');
        if (st.mode !== 'mecung') { location.href = '../#/dau/' + pin; return; }
        ghi('ttm_last_pin', pin);
        return phong.child('players').once('value').then(function (ps) { hoiTen(ps.val() || {}, fb, phong, pin, st, bietDanh); });
      });
    }).then(null, function (e) { baoLoi(loiChu(e)); });
  }
  function hoiTen(ps, fb, phong, pin, st, bietDanh) {
    var nd = nguoiDung(), cu = ps[fb.uid], ten = nd ? nd.fullName || nd.username : (cu && cu.name) || bietDanh || doc('ttm_mecung_ten') || '';
    function vaoThat(t) {
      var mau = M.mauDangChon(), dem = [], i; for (i = 0; i < M.MAU.length; i++) dem.push(0); dsKhoa(ps).forEach(function (k) { dem[Number(ps[k].mau) || 0]++; });
      for (i = 0; i < dem.length; i++) if (dem[i] < dem[mau]) mau = i;
      var ta = cu || { name: String(t).slice(0, 80), username: String(nd ? nd.username : 'khach').slice(0, 60), joinedAt: TS, mau: mau };
      (cu ? Promise.resolve() : phong.child('players/' + fb.uid).set(ta)).then(function () { trongPhong(fb, phong, pin, ta, st); }, function (e) { baoLoi(loiChu(e)); });
    }
    if (ten) return vaoThat(ten);
    var o = el('input'), tb = el('p', 'tb'), t = phu('mp-hep'); o.maxLength = 18; o.placeholder = 'Ví dụ: Cáo Cam 7'; o.autocomplete = 'off'; o.setAttribute('aria-label', 'Biệt danh');
    M.them(t, [el('h2', '', 'Cáo con tên gì?'), el('div', 'nhap', o), tb, nut('Vào phòng', 'chinh', function () { var v = o.value.replace(/\s+/g, ' ').trim(); if (v.length < 2) { tb.textContent = 'Biệt danh cần ít nhất 2 ký tự.'; return; } ghi('ttm_mecung_ten', v); vaoThat(v); })]); o.focus();
  }
  function trongPhong(fb, phong, pin, ta, st) {
    var toiRef = phong.child('players/' + fb.uid), ps = {}, choi = false, het = false, bayEl = null, kyBay = '', moi = null, henGui = 0, guiCuoi = 0, daXong = !!ta.xong, gio = el('span', 'mp-gio'), hang = el('span', 'mp-hang');
    function gui() { clearTimeout(henGui); henGui = 0; guiCuoi = Date.now(); if (!moi) return; var p = moi; moi = null; toiRef.update(p).then(null, function () {}); }
    function baoCao(p) {
      var g = {}; ['o', 'mana', 'diem', 'dung', 'sai', 'goiY', 'r', 'no', 'so', 'k'].forEach(function (k) { g[k] = ta[k] = p[k]; });
      if (p.xong && !daXong) { daXong = true; g.xong = TS; ta.xong = gioMay(); } else if (moi && moi.xong) g.xong = moi.xong;
      moi = g; if (p.xong) return gui(); if (!henGui) henGui = setTimeout(gui, Math.max(0, GIAN - (Date.now() - guiCuoi)));
    }
    function sanh() {
      var t = phu(); bayEl = el('div', 'mp-bay'); kyBay = '';
      M.them(t, [el('h2', '', 'Chào ' + ta.name + '!'), el('p', '', 'Chọn màu cáo rồi chờ thầy cô bấm bắt đầu nhé.'), M.chonMau(ta.mau, function (i) { ta.mau = i; M.moAm(); toiRef.update({ mau: i }).then(null, function () {}); }), el('h3', '', 'Bầy cáo trong phòng'), bayEl, nut('Rời phòng', 'phu', function () { thao(); toiRef.remove().then(veMenu, veMenu); })]); veDs();
    }
    function batDau() {
      choi = true; anPhu();
      var thanh = M.xoa($('phongBar')); M.them(thanh, [el('span', 'mp-ma', dep(pin)), gio, hang]); thanh.hidden = false;
      M.batDau({ vai: 'tro', hat: st.hat, chuDe: Number(st.chuDe) || 1, boCau: st.deck, tuyen: st.tuyen, mau: ta.mau, ten: ta.name, kp: ta.r || ta.o ? ta : null, baoCao: baoCao }); veDs(); tic();
    }
    function veDs() {
      var ds = xepHang(ps);
      if (choi) { M.datBan(bay(ds.filter(function (d) { return d.id !== fb.uid; }))); ds.forEach(function (d) { if (d.id === fb.uid) hang.textContent = 'Hạng ' + d.hang + '/' + ds.length; }); }
      else if (bayEl) { var ky = ds.map(function (d) { return d.id + d.mau + d.ten; }).sort().join('|'); if (ky !== kyBay) { kyBay = ky; veBay(bayEl, ds); } }
    }
    function tic() { if (!choi || het || !st) return; var con = hetLuc(st) - gioMay(); gio.textContent = dongHo(con); gio.className = 'mp-gio' + (con < 30000 ? ' mp-gap' : ''); if (con <= 0) ketThuc(); }
    function ketThuc() {
      if (het) return; het = true; if (choi) { M.dung(); gui(); }
      setTimeout(function () {
        var ds = xepHang(ps), toi = ds.filter(function (d) { return d.id === fb.uid; })[0] || { hang: '–', diem: ta.diem || 0, dung: 0, ruong: 0 }, t = phu(), full = el('div', 'mp-full'); veBang(full, ds, fb.uid);
        M.tieng('cong'); M.them(t, [el('h2', '', 'Hết giờ rồi, cả bầy giỏi lắm!'), veBuc(ds), el('p', '', 'Con đứng hạng ' + toi.hang + '/' + ds.length + ' với ' + toi.diem + ' điểm, mở ' + toi.ruong + ' rương, tự làm đúng ngay ' + toi.dung + ' câu. ' + (toi.xong ? 'Về tới cổng rồi, tuyệt vời!' : toi.ruong ? 'Lần sau mình cùng chạy tới cổng nhé!' : 'Lần sau con thử dùng gợi ý để mở rương đầu tiên nhé!')), full, nut('Về trang đầu', 'chinh', veMenu)]);
        thao();
      }, choi ? 1400 : 0); // chờ điểm cuối của các bạn gửi lên
    }
    function bienMat() { if (het) return; het = true; thao(); M.dung(); M.them(phu('mp-hep'), [el('h2', '', 'Thầy cô đã đóng phòng'), choi ? el('p', '', 'Con được ' + (ta.diem || 0) + ' điểm trong lượt này.') : null, nut('Về trang đầu', 'chinh', veMenu)]); }
    sanh();
    nghe(phong.child('players'), function (s) {
      ps = s.val() || {}; if (!ps[fb.uid] && !het && st) { var l = { name: ta.name, username: ta.username, mau: ta.mau, joinedAt: typeof ta.joinedAt === 'number' ? ta.joinedAt : TS }; ['o', 'mana', 'diem', 'dung', 'sai', 'goiY', 'r', 'no', 'so', 'k', 'xong'].forEach(function (k) { if (ta[k] !== undefined) l[k] = ta[k]; }); toiRef.set(l).then(null, function () {}); }
      veDs();
    });
    nghe(phong.child('state'), function (s) { st = s.val(); if (!st) return bienMat(); if (st.phase === 'end') ketThuc(); else if (st.phase === 'question' && !choi && st.startedAt) { if (hetLuc(st) > gioMay()) batDau(); else ketThuc(); } });
    nhip(tic, 400);
  }

  /* ═════════ Thầy cô ═════════ */
  function maMoi(db, lan) { if (lan > 12) return Promise.reject(new Error('Không tạo được mã phòng trống. Thầy cô thử lại nhé.')); var p = String(Math.floor(100000 + Math.random() * 900000)); return db.ref('rooms/' + p + '/host').once('value').then(function (s) { return s.exists() ? maMoi(db, lan + 1) : p; }); }
  function moPhong(x) {
    var nd = nguoiDung() || {};
    return ketFirebase().then(function (fb) {
      return maMoi(fb.db, 0).then(function (pin) {
        return fb.db.ref('rooms/' + pin).set({ host: fb.uid, hostName: String(nd.fullName || 'Giáo viên').slice(0, 100), quizId: x.quizId, quizTitle: String(x.quizTitle || '').slice(0, 300), courseId: x.courseId || '', courseName: x.courseName || '', createdAt: TS,
          state: { phase: 'lobby', index: -1, total: x.deck.length, startedAt: 0, mode: 'mecung', limitSec: x.limitSec || 600, chuDe: x.chuDe || 1, hat: 1 + Math.floor(Math.random() * 999998), deck: x.deck } }).then(function () {
          ghi(KHOA, JSON.stringify({ pin: pin, quizId: x.quizId, daLuu: false, at: Date.now() })); if (history.replaceState) history.replaceState(null, '', '?phong=' + pin + '&vai=thay'); dieuKhien(pin); return pin;
        });
      });
    });
  }
  function dieuKhien(pin) {
    thao(); dangCho('Đang mở phòng ' + dep(pin) + '…');
    ketFirebase().then(function (fb) {
      var phong = fb.db.ref('rooms/' + pin);
      return phong.child('host').once('value').then(function (h) {
        if (!h.exists()) return baoLoi('Phòng ' + dep(pin) + ' đã đóng.'); if (h.val() !== fb.uid) return baoLoi('Phòng này do máy khác mở. Thầy cô dùng đúng máy và trình duyệt đã mở phòng nhé.');
        return Promise.all([phong.child('quizId').once('value'), phong.child('quizTitle').once('value')]).then(function (r) { banThay(phong, pin, r[0].val(), r[1].val() || ''); });
      });
    }).then(null, function (e) { baoLoi(loiChu(e)); });
  }
  function banThay(phong, pin, quizId, tieuDe) {
    var st = null, ps = {}, pha = '', ky = '', bayEl, demEl, nutBat, nutLuu = null, gio = el('span', 'mp-gio'), ve = el('span', 'mp-hang'), bang = el('div'), daGui = false, dangLuu = false;
    function sua(o) { return phong.child('state').update(o).then(null, function (e) { M.toast(loiChu(e)); throw e; }); }
    function dong() { M.hopChu('Đóng phòng ' + dep(pin) + '?', ['Phòng sẽ bị xóa, học sinh trở về trang đầu.'], 'Đóng phòng', function () { M.dongHop(); thao(); ghi(KHOA, null); if (quizId) ghi('ttm_host_room:' + quizId, null); phong.remove().then(veMenu, veMenu); }, {}); }
    function day(ds, dang, khoa) { return el('div', 'chonDay', ds.map(function (d) { return nut(d[1], d[0] === dang ? 'chon' : '', function () { var o = {}; o[khoa] = d[0]; for (var b = this.parentNode.children, k = 0; k < b.length; k++) b[k].className = b[k] === this ? 'chon' : ''; sua(o).then(null, function () {}); }); })); }
    function tuyen() { var c = M.chonTuyen((st.deck || []).length); return st.tuyen || c[1] || c[0]; }
    function dayTuyen() { // so theo chuỗi vì mảng đọc từ Firebase là mảng khác
      var ds = M.chonTuyen((st.deck || []).length), cu = tuyen().join();
      return el('div', 'chonDay', ds.map(function (t) { return nut(t[0] + '–' + t[t.length - 1] + ' câu', t.join() === cu ? 'chon' : '', function () { for (var b = this.parentNode.children, k = 0; k < b.length; k++) b[k].className = b[k] === this ? 'chon' : ''; sua({ tuyen: t }).then(null, function () {}); }); }));
    }
    function sanh() {
      var t = phu(); bayEl = el('div', 'mp-bay'); demEl = el('h3'); ky = '';
      nutBat = nut('Bắt đầu', 'chinh', function () { M.moAm(); nutBat.disabled = true; sua({ phase: 'question', index: 0, startedAt: TS }).then(null, function () { nutBat.disabled = false; }); });
      M.them(t, [el('h2', '', 'Mê cung bầy cáo · ' + tieuDe), el('p', '', 'Vào toanthayminh.vn/hoc → Trò chơi → nhập mã'), el('div', 'mp-pin', dep(pin)), demEl, bayEl,
        el('div', 'mp-hang2', el('div', '', el('h3', '', 'Số câu mỗi em, tùy đường đi'), dayTuyen()), el('div', '', el('h3', '', 'Cảnh'), day([1, 2, 3].map(function (n) { return [n, window.DH.CANH[n].ten]; }), Number(st.chuDe) || 1, 'chuDe')), el('div', '', el('h3', '', 'Thời gian'), day([5, 10, 15, 20].map(function (n) { return [n * 60, n + ' phút']; }), Number(st.limitSec), 'limitSec'))),
        el('div', 'mp-nut', nut('Đóng phòng', 'phu', dong), nutBat)]); veDs();
    }
    function chay() {
      anPhu(); ky = ''; var t = M.xoa($('phongBar')); M.them(t, [el('span', 'mp-ma', 'Phòng ' + dep(pin)), gio, ve, el('span', 'mp-day'), nut('Cộng 2 phút', 'phu', function () { sua({ limitSec: Number(st.limitSec) + 120 }).then(null, function () {}); }), nut('Kết thúc', 'phu', function () { M.hopChu('Kết thúc lượt chơi?', ['Cả lớp sẽ dừng lại và xem bảng xếp hạng.'], 'Kết thúc', function () { M.dongHop(); ketThuc(); }, {}); })]);
      t.hidden = false; var b = M.xoa($('phongBang')); M.them(b, [el('h3', '', 'Bảng xếp hạng'), bang]); b.hidden = false;
      M.batDau({ vai: 'xem', hat: st.hat, chuDe: Number(st.chuDe) || 1, boCau: st.deck, tuyen: st.tuyen }); veDs(); tic();
    }
    function ketThuc() { if (daGui) return; daGui = true; sua({ phase: 'end', endedAt: TS }).then(null, function () { daGui = false; }); }
    function veDs() {
      if (!st) return; var ds = xepHang(ps), k = JSON.stringify(ds.map(function (d) { return [d.id, d.ten, d.mau, d.diem, d.r, d.xong, d.mana <= 0, d.sai >= 4]; }));
      if (pha === 'question') { M.datBan(bay(ds)); var xong = ds.filter(function (d) { return d.xong; }).length; ve.textContent = xong + '/' + ds.length + ' cáo về đích'; if (ds.length && xong === ds.length) setTimeout(ketThuc, 2500); }
      if (k === ky) return; ky = k;
      if (pha === 'lobby') { demEl.textContent = ds.length ? ds.length + ' chú cáo đã vào' : 'Đang chờ chú cáo đầu tiên…'; nutBat.disabled = !ds.length; veBay(bayEl, ds); }
      if (pha === 'question') veBang(bang, ds, '', true);
    }
    function tic() { if (pha !== 'question' || !st.startedAt) return; var con = hetLuc(st) - gioMay(); gio.textContent = dongHo(con); gio.className = 'mp-gio' + (con < 30000 ? ' mp-gap' : ''); if (con <= 0) ketThuc(); }
    function ketQua() {
      M.dung(); M.dongHop(); var ds = xepHang(ps), full = el('div', 'mp-full'), kho = [], deck = st.deck || []; veBang(full, ds, '', false);
      deck.forEach(function (q, i) { var n = ds.filter(function (d) { return +d.kho.charAt(i) > 0; }).length; if (n) kho.push({ q: q, n: n }); }); kho.sort(function (a, b) { return b.n - a.n; });
      nutLuu = el('p', 'nho');
      M.them(phu(), [el('h2', '', 'Kết quả · ' + tieuDe), ds.length ? veBuc(ds) : el('p', '', 'Lượt này chưa có chú cáo nào.'), full,
        kho.length ? el('div', 'mp-full', el('h3', '', 'Câu nhiều bạn sai hoặc cần gợi ý, nên chữa lại'), kho.slice(0, 3).map(function (k) { return el('p', '', el('b', '', k.n + ' bạn: '), M.toan(k.q.text)); })) : null, nutLuu, el('div', 'mp-nut', nut('Đóng phòng', 'chinh', function () { thao(); ghi(KHOA, null); if (quizId) ghi('ttm_host_room:' + quizId, null); phong.remove().then(veMenu, veMenu); }))]);
      luu(ds);
    }
    function luu(ds) { // lưu vào Lịch sử trận của đề (Google Sheets); đề có sẵn 'me-cung' thì không lưu
      var h = docJ(KHOA) || {}; if (!quizId || quizId === 'me-cung' || !ds.length) return; if (h.pin === pin && h.daLuu) { nutLuu.textContent = '✓ Đã lưu kết quả vào lịch sử trận.'; return; } if (dangLuu) return; dangLuu = true; nutLuu.textContent = 'Đang lưu kết quả…';
      fetch(window.API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'saveMatch', token: doc('ttm_token'), quizId: quizId, questionCount: tuyen()[tuyen().length - 1], playerCount: ds.length, results: ds.map(function (d) { return { username: d.username, fullName: d.ten, score: d.diem, correctCount: Math.min(d.ruong, tuyen()[tuyen().length - 1]), rank: d.hang }; }) }) }).then(function (r) { return r.json(); }).then(function (r) { if (!r || r.ok === false || r.error) throw new Error(r && r.error ? String(r.error.message || r.error) : ''); ghi(KHOA, JSON.stringify({ pin: pin, quizId: quizId, daLuu: true, at: Date.now() })); dangLuu = false; nutLuu.textContent = '✓ Đã lưu kết quả vào lịch sử trận.'; }).then(null, function (e) { dangLuu = false; M.xoa(nutLuu); M.them(nutLuu, ['Chưa lưu được kết quả' + (e.message ? ' (' + e.message + ')' : '') + '. ', nut('Thử lưu lại', 'phu', function () { luu(ds); })]); });
    }
    nghe(phong.child('players'), function (s) { ps = s.val() || {}; veDs(); });
    nghe(phong.child('state'), function (s) {
      st = s.val(); if (!st) return baoLoi('Phòng đã đóng.'); if (st.phase === 'question' && !st.startedAt) return;
      if (st.phase !== pha) { pha = st.phase; if (pha === 'lobby') sanh(); else if (pha === 'question') chay(); else if (pha === 'end') setTimeout(ketQua, 1600); }
    });
    nhip(tic, 400);
  }

  window.MCPhong = { nguoiDung: nguoiDung, laThay: laThay, vao: vao, moPhong: moPhong, dieuKhien: dieuKhien, xepHang: xepHang,
    khoiDong: function () { var m = /[?&]phong=(\d{6})/.exec(location.search); if (!m) return false; if (/[?&]vai=thay/.test(location.search)) dieuKhien(m[1]); else vao(m[1], ''); return true; } };
})();
