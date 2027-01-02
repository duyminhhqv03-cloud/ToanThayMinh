/* Mê cung giải mã – lõi game (window.MC): đi trong mê cung, rương câu hỏi, sói, ống năng lượng, gợi ý 3 mức, bảng Top 10.
 * Chơi một mình: 3 màn cố định, mỗi câu đúng cho một chữ số mật mã. Cả lớp (phong.js): mê cung sinh theo state.hat.
 * Mê cung có 2–3 đường tới cổng (S.tuyen = số câu từng đường), rương chắn ngang lối nên đã đến là phải trả lời.
 * Năng lượng (0–100): dùng gợi ý thì tụt, trả lời đúng / nhặt quả mọng thì hồi, hết cũng KHÔNG thua: cáo tự hồi dần tới 25.
 */
(function () {
  'use strict';
  var PHI = [10, 15, 25];          // năng lượng mất khi xem: gợi ý, sơ đồ, lời giải
  var SAI_DUOC_GIUP = 3;           // sai từng này lần ở một rương thì Bác Cú giúp miễn phí
  var MAT_KHI_BAT = 15, HOI_QUA = 12, HOI_DUNG = 10, HOI_TU_LUC = 20, TU_HOI_TOI = 25;
  var TOC_DO = 7.2, TOC_SOI = 2.3; // ô mỗi giây
  var H = [[0, -1], [-1, 0], [0, 1], [1, 0]];
  // Chơi một mình: hạt giống cố định để bảng Top 10 công bằng. tuyen = số câu trên từng đường tới cổng
  var MAN = { 1: { hat: 11, C: 23, R: 17, tuyen: [3, 4] }, 2: { hat: 27, C: 29, R: 19, tuyen: [3, 4, 5] }, 3: { hat: 35, C: 31, R: 21, tuyen: [4, 5] } };
  var TUYEN = [[2, 3], [3, 4], [3, 4, 5], [4, 5, 6]]; // các lựa chọn cho phòng cả lớp
  var BU_DIEM = 80, BU_GIAY = 20; // đi đường ít câu hơn: mỗi câu thiếu được bù điểm (cả lớp) / cộng giây (một mình)
  var D = window.DH;
  function $(id) { return document.getElementById(id); }
  function gio() { return window.performance && performance.now ? performance.now() : Date.now(); }
  function hai(v) { return (v < 10 ? '0' : '') + v; }
  function dongHo(ms) { var s = Math.floor(ms / 1000); return hai(Math.floor(s / 60)) + ':' + hai(s % 60); }
  function doc(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function ghi(k, v) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* máy chặn bộ nhớ */ } }
  function el(tag, cls) {
    var e = document.createElement(tag); if (cls) e.className = cls;
    for (var i = 2; i < arguments.length; i++) them(e, arguments[i]);
    return e;
  }
  function them(e, c) {
    if (c === null || c === undefined || c === false) return;
    if (Object.prototype.toString.call(c) === '[object Array]') { for (var i = 0; i < c.length; i++) them(e, c[i]); return; }
    e.appendChild(c.nodeType ? c : document.createTextNode(String(c)));
  }
  function xoa(e) { while (e.firstChild) e.removeChild(e.firstChild); return e; }
  function nut(chu, cls, fn) { var b = el('button', cls, chu); b.type = 'button'; b.onclick = fn; return b; }
  /** Chữ có phân số a/b viết chồng như trong Khu học tập. */
  function toan(s) {
    var Q = window.QuizFormat, tk = Q && Q.mathTokens ? Q.mathTokens(String(s)) : [{ t: 'text', v: s }], ra = [];
    for (var i = 0; i < tk.length; i++) {
      var k = tk[i];
      if (k.t === 'text') ra.push(k.v);
      else { if (k.t === 'mixed') ra.push(k.whole); ra.push(el('span', 'ps', el('span', '', k.n), el('span', '', k.d))); }
    }
    return ra;
  }

  /* ═════════ Âm thanh ═════════ */
  var am = null, batAm = doc('ttm_mecung_am') !== '0';
  function moAm() { if (!batAm) return; try { if (!am) { var C = window.AudioContext || window.webkitAudioContext; if (C) am = new C(); } if (am && am.state !== 'running') { var p = am.resume(); if (p && p.then) p.then(null, function () {}); } } catch (e) { /* không có âm thanh */ } }
  function not(f, luc, dai, to, kieu) {
    if (!batAm || !am) return;
    var o = am.createOscillator(), v = am.createGain(), t = am.currentTime + luc;
    o.type = kieu || 'triangle'; o.frequency.value = f; o.connect(v); v.connect(am.destination);
    v.gain.setValueAtTime(0.0001, t); v.gain.linearRampToValueAtTime(to || 0.09, t + 0.015); v.gain.exponentialRampToValueAtTime(0.0001, t + dai); o.start(t); o.stop(t + dai + 0.03);
  }
  function tieng(ten) {
    var i, n = { dung: [523, 659, 784, 1047], qua: [880, 1175], cong: [523, 659, 784, 1047, 1319, 1568], goi: [660, 590] }[ten];
    if (n) for (i = 0; i < n.length; i++) not(n[i], i * 0.085, 0.24);
    if (ten === 'buoc') not(170 + Math.random() * 40, 0, 0.05, 0.022, 'sine');
    if (ten === 'sai') { not(220, 0, 0.2, 0.09, 'sawtooth'); not(165, 0.16, 0.34, 0.09, 'sawtooth'); }
    if (ten === 'soi') { not(392, 0, 0.16, 0.06); not(466, 0.17, 0.16, 0.06); }
  }

  /* ═════════ Mê cung ═════════ */
  /** Mê cung nhiều đường: mỗi đường là một chuỗi vùng, giữa hai vùng liền nhau chỉ có MỘT lối, rương chắn đúng lối đó.
   *  Trả {rows, ruong, cauCua, cuoi}: cauCua[i] = số thứ tự câu của rương i, cuoi = các rương dẫn vào vùng có cổng. */
  function taoMeCung(hat, C, R, tuyen, soCau) {
    for (var lan = 0; lan < 400; lan++) { var m = thuMeCung(hat * 401 + lan, C, R, tuyen, soCau); if (m) return m; }
    throw new Error('Không dựng được mê cung');
  }
  function thuMeCung(hat, C, R, tuyen, soCau) {
    var r = D.rng(hat), cc = (C - 1) / 2, rr = (R - 1) / 2, N = cc * rr, vung = [], dai = [], i, k, n, a, b, so = 2, chuoi = [];
    function ke(o, h) { var x = o % cc + H[h][0], y = Math.floor(o / cc) + H[h][1]; return x < 0 || y < 0 || x >= cc || y >= rr ? -1 : y * cc + x; }
    for (i = 0; i < tuyen.length; i++) dai.push([]);
    var thu = tuyen.slice(); for (i = thu.length - 1; i > 0; i--) { k = Math.floor(r() * (i + 1)); a = thu[i]; thu[i] = thu[k]; thu[k] = a; }
    // Vùng 0 quanh chỗ xuất phát, vùng 1 quanh cổng, phần còn lại chia dải theo hướng đi
    for (i = 0; i < N; i++) {
      var x = i % cc, v = rr - 1 - Math.floor(i / cc), u = cc - 1 - x, w = rr - 1 - v;
      if (x + v <= 2) { vung[i] = 0; continue; } if (u + w <= 2) { vung[i] = 1; continue; }
      var X = x / (cc - 1), Y = v / (rr - 1), t = (X + Y) / 2, rong = Math.max(0.02, Math.min(t, 1 - t)) * 2, s = Math.max(0, Math.min(0.999, ((X - Y) / rong + 1) / 2 + (r() - 0.5) * 0.07));
      vung[i] = -1; dai[Math.floor(s * tuyen.length)].push([t + (r() - 0.5) * 0.04, i]);
    }
    for (n = 0; n < tuyen.length; n++) {
      var ds = dai[n].sort(function (p, q) { return p[0] - q[0]; }), khuc = thu[n] - 1, cs = [0]; if (ds.length < khuc * 3) return null;
      for (i = 0; i < ds.length; i++) vung[ds[i][1]] = so + Math.min(khuc - 1, Math.floor(i * khuc / ds.length));
      for (i = 0; i < khuc; i++) cs.push(so + i); so += khuc; cs.push(1); chuoi.push(cs);
    }
    // Mỗi vùng giữ mảng liền lớn nhất, ô rời nhập vào vùng bên cạnh
    var xem = [], giu = []; for (i = 0; i < so; i++) giu.push([]);
    for (i = 0; i < N; i++) if (!xem[i]) { var q = [i]; xem[i] = 1; for (k = 0; k < q.length; k++) for (b = 0; b < 4; b++) { a = ke(q[k], b); if (a >= 0 && !xem[a] && vung[a] === vung[i]) { xem[a] = 1; q.push(a); } } if (q.length > giu[vung[i]].length) giu[vung[i]] = q; }
    var moi = []; for (i = 0; i < so; i++) { if (!giu[i].length) return null; for (k = 0; k < giu[i].length; k++) moi[giu[i][k]] = i; }
    for (var doi = true; doi;) { doi = false; for (i = 0; i < N; i++) if (moi[i] === undefined) { b = Math.floor(r() * 4); for (k = 0; k < 4; k++) { a = ke(i, (k + b) % 4); if (a >= 0 && moi[a] !== undefined) { moi[i] = moi[a]; doi = true; break; } } } }
    vung = moi;
    var o = []; for (i = 0; i < R; i++) { o.push([]); for (k = 0; k < C; k++) o[i].push('#'); }
    function px(c) { return [c % cc * 2 + 1, Math.floor(c / cc) * 2 + 1]; }
    function duc(c, h) { var p = px(c); o[p[1] + H[h][1]][p[0] + H[h][0]] = '.'; }
    // Trong mỗi vùng: đường ngoằn ngoèo nối kín, mở bớt ngõ cụt để có lối vòng
    var qua = [];
    for (i = 0; i < N; i++) { var p0 = px(i); o[p0[1]][p0[0]] = '.'; if (qua[i]) continue; var ngan = [i]; qua[i] = 1;
      while (ngan.length) { var c = ngan[ngan.length - 1], ung = []; for (k = 0; k < 4; k++) { a = ke(c, k); if (a >= 0 && !qua[a] && vung[a] === vung[c]) ung.push(k); } if (!ung.length) { ngan.pop(); continue; } k = ung[Math.floor(r() * ung.length)]; duc(c, k); a = ke(c, k); qua[a] = 1; ngan.push(a); } }
    for (i = 0; i < N; i++) { var mo = 0, kin = [], p1 = px(i); for (k = 0; k < 4; k++) { a = ke(i, k); if (o[p1[1] + H[k][1]][p1[0] + H[k][0]] !== '#') mo++; else if (a >= 0 && vung[a] === vung[i]) kin.push(k); } if (mo === 1 && kin.length && r() < 0.7) duc(i, kin[Math.floor(r() * kin.length)]); }
    // Rương ở lối duy nhất giữa hai vùng liền nhau
    var ruong = [], cauCua = [], cuoi = [], dem = 0;
    for (n = 0; n < chuoi.length; n++) for (k = 1; k < chuoi[n].length; k++) {
      var cap = []; for (i = 0; i < N; i++) if (vung[i] === chuoi[n][k - 1]) for (b = 0; b < 4; b++) { a = ke(i, b); if (a >= 0 && vung[a] === chuoi[n][k]) cap.push([i, b]); }
      if (!cap.length) return null; var ch = cap[Math.floor(r() * cap.length)], p2 = px(ch[0]); duc(ch[0], ch[1]);
      if (k === chuoi[n].length - 1) cuoi.push(ruong.length); ruong.push([p2[0] + H[ch[1]][0], p2[1] + H[ch[1]][1]]); cauCua.push(dem++ % soCau);
    }
    o[1][C - 2] = 'E';
    return { rows: o.map(function (h) { return h.join(''); }), ruong: ruong, cauCua: cauCua, cuoi: cuoi };
  }
  /** Các lựa chọn số câu mà đề có đủ câu để dùng. */
  function chonTuyen(soCau) { return TUYEN.filter(function (t) { return t[t.length - 1] <= soCau; }); }
  function tuong(x, y) { var h = S.rows[y]; return !h || !h.charAt(x) || h.charAt(x) === '#'; }
  /** Đường ngắn nhất từ a tới b: mảng ô, không gồm a. null nếu không tới được. */
  function duong(a, b, duocQua) {
    var C = S.C, dau = a[1] * C + a[0], cuoi = b[1] * C + b[0], truoc = {}, hang = [dau]; truoc[dau] = -1;
    for (var q = 0; q < hang.length && truoc[cuoi] === undefined; q++) {
      var x = hang[q] % C, y = Math.floor(hang[q] / C);
      for (var k = 0; k < 4; k++) { var nx = x + H[k][0], ny = y + H[k][1], m = ny * C + nx; if (!tuong(nx, ny) && truoc[m] === undefined && (!duocQua || duocQua(x, y, nx, ny))) { truoc[m] = hang[q]; hang.push(m); } }
    }
    if (truoc[cuoi] === undefined) return null;
    var ra = []; for (var c = cuoi; c !== dau; c = truoc[c]) ra.unshift([c % C, Math.floor(c / C)]);
    return ra;
  }

  /** Rương chưa mở ở ô này (-1 nếu không có): chắn lối, chỉ được bước vào để trả lời hoặc lùi lại chỗ cũ. */
  function chan(x, y) { var i = oRuong(x, y); return i >= 0 && !S.mo[i] ? i : -1; }
  function buocDuoc(x, y, nx, ny) { return chan(x, y) < 0 || (!!S.vao && S.vao[0] === nx && S.vao[1] === ny); }

  /* ═════════ Trạng thái ván ═════════ */
  var S = null, canvas = $('map'), g = canvas.getContext('2d'), canh = null, o = 48, dpr = 1, W = 0, Hh = 0, cam = { x: 0, y: 0 }, hat = [], phimGiu = [], hopMo = null, chayVong = false;

  function batDau(cfg) {
    var tro = cfg.vai !== 'xem', lop = !!cfg.boCau, man = cfg.chuDe || 1, n, md, M = MAN[man], ty = lop ? cfg.tuyen || chonTuyen(cfg.boCau.length)[cfg.boCau.length > 3 ? 1 : 0] : M.tuyen, i, cau = [];
    if (lop) md = taoMeCung(cfg.hat || 1, ty.length > 2 ? 29 : 25, ty.length > 2 ? 17 : 15, ty, cfg.boCau.length); else md = taoMeCung(M.hat, M.C, M.R, ty, 99);
    n = md.ruong.length;
    for (i = 0; i < n; i++) cau.push(lop ? cfg.boCau[md.cauCua[i]] : window.MCCau.man(man)[i % 3]);
    S = { vai: cfg.vai, lop: lop, man: man, rows: md.rows, ruong: md.ruong, cauCua: md.cauCua, cuoi: md.cuoi, tuyen: ty, dai: ty[ty.length - 1], no: -1, vao: null, traLoi: 0, C: md.rows[0].length, R: md.rows.length, cau: cau, ten: cfg.ten || '', mau: cfg.mau || 0,
      x: 1, y: md.rows.length - 2, px: 1, py: md.rows.length - 2, di: [], trai: false, mana: 100, diem: 0, dung: 0, sai: 0, goiY: 0, phat: 0, thoat: 0, xong: false, khoa: false, tamDung: false,
      mo: [], ma: [], tro: [], saiCau: [], xem: [], an: [], lan: [], troi: 0, batDauDi: false, soi: null, qua: [], ban: {}, baoCao: cfg.baoCao || null, hoiLai: 0, kho: [] };
    for (i = 0; i < n; i++) { S.mo.push(false); S.tro.push(0); S.saiCau.push(0); S.xem.push(false); S.an.push([]); S.lan.push(0); }
    for (var y = 0; y < S.R; y++) if (S.rows[y].indexOf('E') >= 0) S.cong = [S.rows[y].indexOf('E'), y];
    if (cfg.kp) khoiPhuc(cfg.kp);
    raiQua();
    document.body.className = 'canh' + man + (tro ? '' : ' xem') + (lop ? ' lop' : '');
    $('menu').hidden = true; $('hud').hidden = false; $('pad').hidden = !tro || doc('ttm_mecung_pad') === '0';
    $('mana').style.display = $('oMa').style.display = tro ? '' : 'none'; $('nutDung').style.display = $('dongHo').style.display = lop ? 'none' : ''; $('nutLuat').style.display = tro ? '' : 'none';
    dongHop(true); hat = []; phimGiu = []; canh = null; coLai(); veMana(); veOMa();
    if (tro && !lop) bao('Chạm vào chỗ muốn đến, hoặc dùng phím mũi tên. Có ' + ty.length + ' đường tới cổng, mỗi đường một số câu khác nhau!', 5000);
    if (!chayVong) { chayVong = true; cuoi = gio(); requestAnimationFrame(khung); }
  }
  function khoiPhuc(k) {
    var m = /^(\d+),(\d+)$/.exec(k.o || '');
    if (m && !tuong(+m[1], +m[2])) { S.x = S.px = +m[1]; S.y = S.py = +m[2]; S.batDauDi = true; }
    if (typeof k.mana === 'number') S.mana = k.mana;
    S.diem = k.diem || 0; S.dung = k.dung || 0; S.sai = k.sai || 0; S.goiY = k.goiY || 0; S.xong = !!k.xong;
    for (var i = 0; i < S.mo.length; i++) S.mo[i] = String(k.r || '').charAt(i) === '1';
    S.traLoi = soCauMo(); S.no = typeof k.no === 'number' && S.mo[k.no] === false ? k.no : -1;
    String(k.k || '').split('').forEach(function (v, j) { S.kho[j] = +v || 0; });
  }
  function raiQua() {
    var r = D.rng(S.lop ? 77 : 5 + S.man), so = Math.round(S.C * S.R / 62), lan = 0;
    while (S.qua.length < so && lan++ < 900) {
      var x = 1 + Math.floor(r() * (S.C - 2)), y = 1 + Math.floor(r() * (S.R - 2)), xau = tuong(x, y) || Math.abs(x - 1) + Math.abs(y - S.R + 2) < 4 || oRuong(x, y) >= 0 || S.rows[y].charAt(x) === 'E';
      for (var i = 0; i < S.qua.length; i++) if (Math.abs(S.qua[i].x - x) + Math.abs(S.qua[i].y - y) < 5) xau = true;
      if (!xau) S.qua.push({ x: x, y: y, lai: 0 });
    }
  }
  function oRuong(x, y) { for (var i = 0; i < S.ruong.length; i++) if (S.ruong[i][0] === x && S.ruong[i][1] === y) return i; return -1; }
  function duRuong() { return S.cuoi.some(function (i) { return S.mo[i]; }); } // đã mở rương cuối của một đường
  function soCauMo() { var co = {}, n = 0; S.mo.forEach(function (v, i) { if (v && !co[S.cauCua[i]]) { co[S.cauCua[i]] = 1; n++; } }); return n; }
  function gapKho(i) { var c = S.cauCua[i]; S.kho[c] = Math.min(9, (S.kho[c] || 0) + 1); } // để thầy cô biết câu nào cần chữa
  function baoCao() {
    if (!S || !S.baoCao) return;
    var o = chan(S.x, S.y) >= 0 && S.vao ? S.vao : [S.x, S.y], k = ''; for (var j = 0; S.lop && j < 15; j++) k += S.kho[j] || 0;
    S.baoCao({ o: o[0] + ',' + o[1], no: S.no, so: S.traLoi, k: k, mana: Math.round(S.mana), diem: S.diem, dung: S.dung, sai: S.sai, goiY: S.goiY, r: S.mo.map(function (v) { return v ? '1' : '0'; }).join(''), xong: S.xong });
  }

  /* ═════════ Năng lượng, thanh trên ═════════ */
  function doiMana(d, x, y) {
    var cu = S.mana; S.mana = Math.max(0, Math.min(100, S.mana + d)); var that = Math.round(S.mana - cu);
    if (that) chuBay((that > 0 ? '+' : '') + that, that > 0 ? '#ff5f7c' : '#7a5cff', x, y);
    veMana(d < 0);
  }
  function veMana(rung) {
    var m = Math.round(S.mana), e = $('mana'); $('manaDay').style.width = m + '%'; $('manaSo').textContent = m; e.setAttribute('aria-valuenow', m);
    e.className = m <= 15 ? 'can' : m <= 45 ? 'vua' : '';
    if (rung) { void e.offsetWidth; e.className += ' rung'; }
    var t = document.querySelector('#hop .manaHop i'); if (t) { t.style.width = m + '%'; document.querySelector('#hop .manaHop b').textContent = m; }
  }
  function veOMa() {
    var b = xoa($('oMa')), i, so = 0;
    if (S.lop) { them(b, el('span', 'dem', 'Đã mở ', el('b', '', S.traLoi))); them(b, el('span', 'dem', el('b', '', S.diem), ' điểm')); return; }
    so = Math.max(S.tuyen[0], S.ma.length); for (i = 0; i < so; i++) them(b, el('span', 'o' + (S.ma[i] ? ' co' : ''), S.ma[i] || '?'));
  }
  var baoHen = 0;
  function bao(chu, ms) { var b = $('bao'); b.textContent = chu; b.className = 'hien'; clearTimeout(baoHen); baoHen = setTimeout(function () { b.className = ''; }, ms || 3200); }
  function chuBay(chu, mau, x, y) { hat.push({ k: 'chu', chu: chu, mau: mau, x: (x === undefined ? S.px : x) + 0.5, y: (y === undefined ? S.py : y) + 0.1, vx: 0, vy: -0.9, t: 0, d: 1200 }); }
  function no(x, y, n, maus) { for (var i = 0; i < n; i++) { var a = Math.random() * 6.28, v = 1 + Math.random() * 3.4; hat.push({ k: i % 3 ? 'tron' : 'sao', x: x + 0.5, y: y + 0.4, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 1.6, g: 5, t: 0, d: 600 + Math.random() * 600, r: 0.05 + Math.random() * 0.07, mau: maus[i % maus.length] }); } }

  /* ═════════ Di chuyển ═════════ */
  function duocDi() { return S && S.vai !== 'xem' && !hopMo && !S.xong && !S.khoa && !S.tamDung; }
  function toi(x, y) {
    if (!duocDi() || tuong(x, y)) return;
    var dau = S.di.length ? S.di[0] : [S.x, S.y], d;
    d = duong(dau, [x, y], function (ax, ay, bx, by) { return buocDuoc(ax, ay, bx, by) && (chan(bx, by) < 0 || (bx === x && by === y)); });
    if (!d) { // phải qua rương: đi tới rương đầu tiên trên đường
      d = duong(dau, [x, y], function (ax, ay, bx, by) { return ax !== dau[0] || ay !== dau[1] || buocDuoc(ax, ay, bx, by); }); if (!d) return;
      for (var c = 0; c < d.length; c++) if (chan(d[c][0], d[c][1]) >= 0) { d = d.slice(0, c + 1); x = d[c][0]; y = d[c][1]; break; }
    }
    if (!d.length && !S.di.length) return dungChan();
    S.di = S.di.length ? [dau].concat(d) : d; S.dich = [x, y];
  }
  function buoc(k) {
    if (!duocDi()) return; moAm();
    if (S.di.length) { S.di = [S.di[0]]; S.re = k; return; }
    var x = S.x + H[k][0], y = S.y + H[k][1]; if (!tuong(x, y) && buocDuoc(S.x, S.y, x, y)) S.di = [[x, y]];
  }
  function diTiep(ms) {
    var con = TOC_DO * ms / 1000;
    if (!S.di.length && phimGiu.length && duocDi()) buoc(phimGiu[phimGiu.length - 1]);
    while (con > 0 && S.di.length) {
      var t = S.di[0], dx = t[0] - S.px, dy = t[1] - S.py, xa = Math.abs(dx) + Math.abs(dy);
      if (dx) S.trai = dx < 0;
      if (xa > con) { S.px += (dx > 0 ? 1 : dx < 0 ? -1 : 0) * con; S.py += (dy > 0 ? 1 : dy < 0 ? -1 : 0) * con; return; }
      con -= xa; var cu = [S.x, S.y]; S.px = S.x = t[0]; S.py = S.y = t[1]; S.batDauDi = true; S.huong = [dx > 0.001 ? 1 : dx < -0.001 ? -1 : 0, dy > 0.001 ? 1 : dy < -0.001 ? -1 : 0]; S.di.shift(); if (chan(S.x, S.y) >= 0) { S.vao = cu; S.di = []; S.re = undefined; phimGiu = []; } toiO();
      if (hopMo) return;
      if (!S.di.length) {
        var k = phimGiu.length ? phimGiu[phimGiu.length - 1] : S.re; S.re = undefined;
        if (k !== undefined && !tuong(S.x + H[k][0], S.y + H[k][1]) && buocDuoc(S.x, S.y, S.x + H[k][0], S.y + H[k][1])) { S.di = [[S.x + H[k][0], S.y + H[k][1]]]; continue; }
        dungChan(); return;
      }
    }
  }
  function toiO() {
    tieng('buoc'); baoCao();
    if (Math.random() < 0.8) hat.push({ k: 'tron', x: S.px + 0.5, y: S.py + 0.82, vx: (Math.random() - 0.5) * 0.5, vy: -0.3, t: 0, d: 420, r: 0.07, mau: 'rgba(255,255,255,.6)' });
    for (var i = 0; i < S.qua.length; i++) { var q = S.qua[i]; if (q.x === S.x && q.y === S.y && !q.lai && S.mana < 100) { q.lai = S.troi + 45000; tieng('qua'); no(q.x, q.y, 9, ['#ff6d84', '#ffe08a']); doiMana(HOI_QUA); baoCao(); } }
  }
  function dungChan() { // rương chắn lối nên đã đến là phải trả lời; còn nợ câu cũ thì chưa được mở rương khác
    if (S.soi) return;
    var i = chan(S.x, S.y);
    if (i >= 0 && S.no >= 0 && S.no !== i) { bao('Con còn nợ câu hỏi ở rương ' + (S.no + 1) + '. Quay lại trả lời trước nhé!', 3600); return; }
    if (i >= 0) return hoi(i);
    if (S.x === S.cong[0] && S.y === S.cong[1]) vaoCong();
  }

  /* ═════════ Sói ═════════ */
  /** Lối chạy xa nhất (số ô) từ ô v mà không phải qua rương chưa mở. */
  function loiChay(v) {
    var q = [[v[0], v[1], 1]], co = {}, n = 0, xa = 1; co[v] = 1;
    while (n < q.length) { var p = q[n++]; xa = p[2]; for (var k = 0; k < 4; k++) { var t = [p[0] + H[k][0], p[1] + H[k][1]]; if (!tuong(t[0], t[1]) && !co[t] && chan(t[0], t[1]) < 0) { co[t] = 1; q.push([t[0], t[1], p[2] + 1]); } } }
    return xa;
  }
  function thaSoi(i) {
    // Sói xuất hiện phía SAU rương nên phía cáo đứng luôn còn đường chạy
    var v = S.vao || [S.x, S.y], xa = [2 * S.x - v[0], 2 * S.y - v[1]], sau = [], a = [S.x, S.y];
    if (tuong(xa[0], xa[1])) xa = S.cong;
    for (var y = Math.max(1, S.y - 5); y < Math.min(S.R - 1, S.y + 6); y++) for (var x = Math.max(1, S.x - 5); x < Math.min(S.C - 1, S.x + 6); x++) {
      if (tuong(x, y) || oRuong(x, y) >= 0) continue;
      var d = duong([x, y], a); if (d && d.length >= 3 && d.length <= 5 && (d[d.length - 2][0] !== v[0] || d[d.length - 2][1] !== v[1])) sau.push([x, y]);
    }
    if (sau.length) xa = sau[Math.floor(Math.random() * sau.length)];
    var cach = duong(xa, a), dai = loiChay(v), con = Math.max(1500, Math.min(5000, 350 + ((cach ? cach.length : 2) + dai - 1.2) / TOC_SOI * 850)); // lối ngắn thì sói bỏ cuộc sớm, lúc nào cũng chạy thoát được
    S.soi = { i: i, goc: [S.x, S.y], vao: S.vao, px: xa[0], py: xa[1], x: xa[0], y: xa[1], con: con, nhay: dai < 12 ? 1e9 : 1900 + Math.random() * 900, keu: 0, cho: 350, trai: false };
    document.body.classList.add('nguy'); tieng('sai'); bao('🐺 Chưa đúng rồi! Chạy khỏi sói trong ' + Math.ceil(con / 1000) + ' giây nhé!', 2600);
    no(xa[0], xa[1], 14, ['#8b93b5', '#c5cbe0']);
  }
  function soiDi(ms) {
    var s = S.soi; s.con -= ms; s.keu -= ms; s.cho -= ms; s.nhay -= ms;
    if (s.keu <= 0) { s.keu = 420; tieng('soi'); }
    if (s.nhay <= 0 && s.con > 1200) { // sói nhảy ra chặn đầu một lần, cách ít nhất 6 ô để kịp quay lại
      s.nhay = 1e9; var tx = S.x, ty = S.y, h = S.huong || [0, 0], k = 0;
      while (k < 8 && (h[0] || h[1]) && !tuong(tx + h[0], ty + h[1]) && chan(tx + h[0], ty + h[1]) < 0) { tx += h[0]; ty += h[1]; k++; }
      if (k >= 6) { s.px = s.x = tx; s.py = s.y = ty; s.cho = 650; no(tx, ty, 16, ['#fff47d', '#8b93b5']); bao('⚡ Sói chặn đầu! Quay lại!', 1300); }
    }
    if (s.cho <= 0) {
      var con = TOC_SOI * ms / 1000;
      var d = duong([s.x, s.y], [S.x, S.y]);
      if (d && d.length) {
        var t = d[0], dx = t[0] - s.px, dy = t[1] - s.py; if (Math.abs(dx) > 0.01) s.trai = dx < 0;
        // đi thẳng trục: về đúng tâm ô rồi mới rẽ
        if (Math.abs(dx) > 0.01 && Math.abs(dy) > 0.01) { if (Math.abs(s.px - s.x) > 0.01) { dx = s.x - s.px; dy = 0; } else { dx = 0; dy = s.y - s.py; } }
        s.px += Math.max(-con, Math.min(con, dx)); s.py += Math.max(-con, Math.min(con, dy));
        if (Math.abs(s.px - t[0]) + Math.abs(s.py - t[1]) < 0.02) { s.x = s.px = t[0]; s.y = s.py = t[1]; }
      }
    }
    if (Math.abs(s.px - S.px) + Math.abs(s.py - S.py) < 0.55) {
      var goc = s.goc, i = s.i; S.vao = s.vao; hetSoi(); tieng('sai'); no(S.px, S.py, 18, ['#ffb057', '#fff']);
      S.x = S.px = goc[0]; S.y = S.py = goc[1]; S.di = []; doiMana(-MAT_KHI_BAT); baoCao();
      hopChu('Sói tóm được đuôi cáo!', ['Cáo con vùng ra được và chạy về rương ' + (i + 1) + ', nhưng mất ' + MAT_KHI_BAT + ' năng lượng.', 'Lần này con đọc kỹ đề, dùng gợi ý nếu cần nhé.'], 'Thử lại rương ' + (i + 1), function () { dongHop(); hoi(i); });
      return;
    }
    if (s.con <= 0) { var ii = s.i; hetSoi(); S.thoat++; tieng('dung'); bao('Thoát rồi! Quay lại rương ' + (ii + 1) + ' để trả lời nhé.', 3600); if (chan(S.x, S.y) >= 0 && !S.di.length) dungChan(); }
  }
  function hetSoi() { S.soi = null; document.body.classList.remove('nguy'); }

  /* ═════════ Hộp thoại ═════════ */
  function moHop(noi, tuyChon) {
    tuyChon = tuyChon || {}; hopMo = tuyChon; phimGiu = [];
    var h = xoa($('hop')); h.className = tuyChon.cls || '';
    if (!tuyChon.batBuoc) { var x = nut('×', 'dong', function () { dongHop(); if (tuyChon.khiDong) tuyChon.khiDong(); }); x.setAttribute('aria-label', 'Đóng'); them(h, x); }
    them(h, noi); $('phuHop').hidden = false; h.scrollTop = 0;
  }
  function dongHop() { hopMo = null; $('phuHop').hidden = true; }
  function hopChu(tieuDe, doan, chuNut, fn, tc) {
    var b = nut(chuNut || 'Tiếp tục', 'chinh', fn || function () { dongHop(); });
    moHop([el('h2', '', tieuDe), doan.map(function (d) { return d && d.nodeType ? d : el('p', '', d); }), b], tc || { batBuoc: true }); b.focus();
  }
  function veSoDo(s) { // sơ đồ đoạn thẳng
    var b = el('div', 'soDo'), nhieu = 0, i, k;
    for (i = 0; i < s.dong.length; i++) nhieu = Math.max(nhieu, s.dong[i].phan + (s.dong[i].them ? 0.7 : 0));
    for (i = 0; i < s.dong.length; i++) {
      var t = el('div', 'thanh'), d = s.dong[i];
      for (k = 0; k < d.phan; k++) { var p = el('i'); p.style.width = 100 / nhieu + '%'; them(t, p); }
      if (d.them) { var q = el('i', 'them', d.them); q.style.width = 70 / nhieu + '%'; them(t, q); }
      them(b, el('div', 'dongSD', el('span', 'tenSD' + (s.hoi === i || s.hoi === 2 ? ' hoi' : ''), d.ten + (s.hoi === i ? ' ?' : '')), t));
    }
    them(b, el('div', 'tongSD', 'Tổng: ' + s.tong)); return b;
  }

  function hoi(i) {
    S.no = i; baoCao();
    var q = S.cau[i], mc = q.type === 'mc', muc = mucGiup(q), traLoi, chon = -1;
    var anh = !!q.en && doc('ttm_mecung_viet') !== '1';
    var de = el('p', 'de'), doiTieng = null;
    function veDe() { xoa(de); them(de, toan(anh ? q.en : q.text)); if (doiTieng) doiTieng.textContent = anh ? 'Xem tiếng Việt' : 'Xem tiếng Anh'; }
    if (q.en) doiTieng = nut('', 'phu', function () { anh = !anh; ghi('ttm_mecung_viet', anh ? null : '1'); veDe(); });
    veDe();
    var vungTL, oNhap = null;
    if (mc) {
      vungTL = el('div', 'luaChon');
      q.options.forEach(function (c, k) {
        var b = nut([el('b', '', 'ABCDEFGH'.charAt(k)), el('span', '', toan(c))], '', function () { if (chon >= 0) vungTL.children[chon].classList.remove('chon'); chon = k; b.classList.add('chon'); tb.textContent = ''; });
        if (S.an[i].indexOf(k) >= 0) { b.disabled = true; b.className = 'bo'; }
        them(vungTL, b);
      });
    } else {
      oNhap = el('input'); oNhap.type = 'text'; oNhap.autocomplete = 'off'; oNhap.placeholder = 'Đáp số của con'; oNhap.maxLength = 60; oNhap.setAttribute('aria-label', 'Đáp số');
      if (/^\d+$/.test(q.answers[0])) oNhap.setAttribute('inputmode', 'numeric');
      oNhap.onkeydown = function (e) { if (e.key === 'Enter' || e.keyCode === 13) { e.preventDefault(); nop(); } }; vungTL = el('div', 'nhap', oNhap);
    }
    var tb = el('p', 'tb'); tb.setAttribute('role', 'alert');
    var giup = el('div', 'giup'), hang = el('div', 'hangGiup');
    function veGiup() {
      xoa(giup); xoa(hang);
      for (var k = 0; k < S.tro[i]; k++) them(giup, muc[k].noi(i));
      var m = muc[S.tro[i]];
      if (!m) return;
      var free = S.saiCau[i] >= SAI_DUOC_GIUP, du = free || S.mana >= m.phi;
      var b = nut([m.ten, el('em', '', free ? 'Bác Cú tặng' : '−' + m.phi)], 'goi' + (free ? ' tang' : ''), function () {
        if (!free) { doiMana(-m.phi); S.phat += m.phi; } else S.saiCau[i] = 0;
        S.goiY++; S.tro[i]++; gapKho(i); if (m.loai === 'giai') S.xem[i] = true;
        if (m.an) { m.an(i); for (var z = 0; z < S.an[i].length; z++) { var bo = vungTL.children[S.an[i][z]]; bo.disabled = true; bo.className = 'bo'; if (chon === S.an[i][z]) chon = -1; } }
        tieng('goi'); baoCao(); veGiup();
      });
      b.disabled = !du; them(hang, b);
      if (free) them(hang, el('span', 'nho', '🦉 Con đã rất cố gắng, lần này Bác Cú giúp không mất năng lượng.'));
      else if (!du) them(hang, el('span', 'nho', 'Cáo đang mệt. Con đọc lại đề, chờ vài giây cho cáo hồi sức nhé.'));
    }
    function nop() {
      if (mc ? chon < 0 : !oNhap.value.replace(/\s/g, '')) { tb.textContent = mc ? 'Con chọn một đáp án đã nhé.' : 'Con nhập đáp số đã nhé.'; return; }
      traLoi = mc ? chon : oNhap.value;
      if (window.QuizFormat.isCorrect(q, traLoi)) return dungRoi(i);
      S.sai++; S.saiCau[i]++; gapKho(i);
      if (S.xem[i]) { tieng('sai'); tb.textContent = 'Chưa khớp. Con xem lại bước cuối của lời giải rồi nhập lại nhé.'; baoCao(); return; }
      if (mc) S.an[i].push(chon);
      dongHop(); baoCao(); thaSoi(i);
    }
    var mana = el('div', 'manaHop', el('span', 'tim'), el('div', 'ong', el('i'), el('b')));
    moHop([el('div', 'dau', el('h2', '', 'Rương ' + (i + 1) + (q.ten ? ' · ' + q.ten : '')), mana), de, doiTieng, giup, vungTL, tb, hang, nut('Mở rương', 'chinh', nop)], { cls: 'hoi', batBuoc: true, khiHoi: function () { var b = hang.querySelector('button'), m = muc[S.tro[i]]; if (b && b.disabled && m && S.mana >= m.phi) veGiup(); } });
    veGiup(); veMana(); if (oNhap && !('ontouchstart' in window)) oNhap.focus();
  }
  /** Các mức giúp của một câu: gợi ý lời → sơ đồ / loại đáp án → lời giải. */
  function mucGiup(q) {
    var ds = [], loi = q.goiY || [];
    function hopLoi(nhan, noi) { return function () { return el('div', 'loi', el('b', '', nhan), noi.nodeType ? noi.cloneNode(true) : el('span', '', toan(noi))); }; }
    if (loi.length) ds.push({ ten: '💡 Gợi ý', phi: PHI[0], noi: hopLoi('💡 Gợi ý', loi[0]) });
    if (q.soDo) ds.push({ ten: '📐 Vẽ sơ đồ', phi: PHI[1], noi: hopLoi('📐 Sơ đồ đoạn thẳng', veSoDo(q.soDo)) });
    if (q.type === 'mc' && q.options.length > 2) ds.push({ ten: '✂️ Bớt đáp án sai', phi: PHI[0], noi: hopLoi('✂️', 'Đã gạch bớt đáp án sai. Con cân nhắc các đáp án còn lại.'), an: function (i) {
      var sai = []; for (var k = 0; k < q.options.length; k++) if (k !== Number(q.correct) && S.an[i].indexOf(k) < 0) sai.push(k);
      for (var b = Math.floor(sai.length / 2) || (sai.length > 1 ? 1 : 0); b > 0; b--) S.an[i].push(sai.splice(Math.floor(Math.random() * sai.length), 1)[0]);
    } });
    if (q.type === 'short' && !q.soDo) { var a = String(q.answers[0]).replace(/\s/g, ''); if (a.length > 1) ds.push({ ten: '💡 Hé lộ', phi: PHI[0], noi: hopLoi('💡 Hé lộ', 'Đáp án bắt đầu bằng "' + a.charAt(0) + '" và có ' + a.length + ' ký tự.') }); }
    var dapAn = q.type === 'mc' ? 'Đáp án ' + 'ABCDEFGH'.charAt(Number(q.correct)) + '.' : 'Đáp án: ' + q.answers[0] + '.';
    ds.push({ ten: '📖 Xem lời giải', phi: PHI[2], loai: 'giai', noi: hopLoi('📖 Lời giải', (q.explain ? q.explain + ' ' : '') + dapAn) });
    return ds;
  }
  function dungRoi(i) {
    var q = S.cau[i], tuLuc = !S.tro[i] && !S.saiCau[i] && !S.lan[i], noi;
    if (S.xem[i] && q.taoLai && !S.lan[i]) { // đã xem lời giải: luyện lại một bài cùng dạng, số khác
      S.cau[i] = q.taoLai(); S.lan[i] = 1; S.tro[i] = 0; S.xem[i] = false; S.saiCau[i] = 0; tieng('qua');
      hopChu('Con hiểu cách làm rồi!', ['Giờ thử một bài cùng dạng nhưng đổi số. Làm đúng là rương mở.'], 'Làm bài tương tự', function () { dongHop(); hoi(i); }); return;
    }
    S.mo.forEach(function (v, j) { if (S.cauCua[j] === S.cauCua[i]) S.mo[j] = true; }); // câu dùng chung cho hai đường thì cùng mở
    S.no = -1; S.traLoi = soCauMo(); tieng('dung'); no(S.x, S.y, 34, ['#ffd44d', '#ff8a5c', '#7be0a4', '#fff']);
    var diem = S.xem[i] ? 20 : Math.max(30, 100 - S.saiCau[i] * 15 - (S.tro[i] ? [0, 10, 25, 25][Math.min(3, S.tro[i])] : 0));
    if (S.traLoi > S.dai) diem = 0; // đã đủ số câu của đường dài nhất: mở thêm để đi lại, không cộng điểm
    S.diem += diem; if (tuLuc) S.dung++;
    doiMana(tuLuc ? HOI_TU_LUC : HOI_DUNG); noi = [];
    if (S.lop) { noi.push('Con được ' + diem + ' điểm.' + (tuLuc ? ' Tự làm đúng ngay lần đầu, cáo hồi ' + HOI_TU_LUC + ' năng lượng!' : '')); if (q.explain) noi.push(el('div', 'loi', el('span', '', toan(q.explain)))); }
    else {
      var v = +q.answers[0], so = String(Math.floor(v / (q.hang === 'chục' ? 10 : 1)) % 10); S.ma.push(so);
      noi.push(el('div', 'loi', el('span', '', toan(q.explain)))); noi.push(el('p', '', 'Lấy chữ số hàng ' + q.hang + ' của ' + v + '. Mật mã số ' + S.ma.length + ' là ', el('b', 'maTo', so)));
    }
    veOMa(); baoCao();
    hopChu(tuLuc ? 'Tuyệt vời, mở rương!' : 'Mở rương thành công!', noi, 'Đi tiếp', function () { dongHop(); bao(duRuong() ? 'Lối đã thông! Chạy tới cổng ở góc trên bên phải.' : 'Lối đã mở, đi tiếp thôi!', 3800); });
  }
  function vaoCong() {
    if (S.lop) { S.diem += 50 + Math.round(S.mana / 2) + Math.max(0, S.dai - S.traLoi) * BU_DIEM; return veDich(); }
    var o1 = el('input'), tb = el('p', 'tb'); o1.maxLength = 12; o1.setAttribute('inputmode', 'numeric'); o1.placeholder = 'Mật mã'; o1.className = 'maCong'; o1.autocomplete = 'off';
    function thu() { if (o1.value.replace(/\s/g, '') !== S.ma.join('')) { tb.textContent = 'Chưa khớp. Con xem các ô mật mã ở thanh phía trên, đọc từ trái sang phải nhé.'; return; } dongHop(); veDich(); }
    o1.onkeydown = function (e) { if (e.key === 'Enter' || e.keyCode === 13) { e.preventDefault(); thu(); } };
    moHop([el('h2', '', 'Cổng đá cuối cùng'), el('p', '', 'Nhập ' + S.ma.length + ' chữ số theo thứ tự con đã mở rương.'), el('div', 'nhap', o1), tb, nut('Giải mã', 'chinh', thu)]); o1.focus();
  }
  function veDich() {
    S.xong = true; S.di = []; tieng('cong'); no(S.x, S.y, 60, ['#ffd44d', '#ff8a5c', '#7be0a4', '#8fd0ff', '#fff']); veOMa(); baoCao();
    if (S.lop) { bao('🏆 Về đích! Con được ' + S.diem + ' điểm. Cùng xem các bạn khác nhé!', 8000); return; }
    setTimeout(ketMan, 900);
  }
  function ketMan() {
    var bu = Math.max(0, S.dai - S.traLoi) * BU_GIAY, ms = S.troi + (S.phat + bu) * 1000, sao = S.goiY === 0 && S.sai <= 1 ? 3 : S.goiY <= 3 ? 2 : 1, man = S.man, hang = luuTop(man, ms);
    var s = el('div', 'sao3'); for (var i = 0; i < 3; i++) them(s, el('span', i < sao ? 'co' : '', '★'));
    var nutTiep = nut(man < 3 ? 'Vào màn ' + (man + 1) + ': ' + D.CANH[man + 1].ten : 'Chơi lại từ màn 1', 'chinh', function () { choiMan(man < 3 ? man + 1 : 1); });
    moHop([el('h2', '', man < 3 ? 'Qua màn ' + man + '!' : 'Hoàn thành cả ba màn!'), s,
      el('p', 'giua', dongHo(S.troi) + (S.phat ? ' + ' + S.phat + ' giây gợi ý' : '') + (bu ? ' + ' + bu + ' giây đường ngắn' : '') + (S.phat || bu ? ' = ' + dongHo(ms) : '') + ' · ' + S.sai + ' lần sai · ' + S.goiY + ' lần gợi ý'), el('h3', '', 'Top 10 hôm nay · Màn ' + man), bangTop(man, hang), nutTiep,
      el('div', 'hai', nut('Chơi lại màn ' + man, 'phu', function () { choiMan(man); }), nut('Về trang đầu', 'phu', veMenu))], { batBuoc: true, cls: 'ket' });
  }

  /* ═════════ Top 10 trong ngày (lưu trên máy) ═════════ */
  function docTop(man) {
    var ngay = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10), d = null;
    try { d = JSON.parse(doc('toanthayminh.maze.v3.' + man)); } catch (e) { d = null; }
    return d && d.ngay === ngay && d.ds ? d : { ngay: ngay, ds: [] };
  }
  function luuTop(man, ms) {
    if (!S.ten) return '';
    var d = docTop(man), t = { ten: S.ten, ms: Math.round(ms), sai: S.sai, mau: S.mau }, cu = -1;
    for (var i = 0; i < d.ds.length; i++) if (d.ds[i].ten.toLowerCase() === S.ten.toLowerCase()) cu = i;
    if (cu < 0) d.ds.push(t); else if (t.ms < d.ds[cu].ms) d.ds[cu] = t;
    d.ds.sort(function (a, b) { return a.ms - b.ms || a.sai - b.sai; }); d.ds = d.ds.slice(0, 10); ghi('toanthayminh.maze.v3.' + man, JSON.stringify(d)); return S.ten;
  }
  function bangTop(man, toi) {
    var d = docTop(man).ds, b = el('div', 'top');
    if (!d.length) them(b, el('p', 'nho', 'Hôm nay chưa có ai về đích. Con sẽ là người đầu tiên?'));
    d.forEach(function (t, i) { them(b, el('div', 'dongTop' + (t.ten === toi ? ' toi' : ''), el('span', '', ['🥇', '🥈', '🥉'][i] || i + 1), el('b', '', t.ten), el('span', '', dongHo(t.ms)))); });
    return b;
  }

  /* ═════════ Vẽ khung hình ═════════ */
  function coLai() {
    if (!S) return;
    var b = $('san'); W = b.clientWidth; Hh = b.clientHeight; if (!W || !Hh) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    var vua = Math.min(W / S.C, Hh / S.R), muon = S.vai === 'xem' || vua >= 29 ? vua : Math.max(vua, Math.min(54, W / 8.5)); // màn nhỏ: phóng to, máy quay chạy theo cáo
    o = Math.max(8, Math.floor(muon * dpr)); o = Math.min(o, 84);
    if (S.C * o * S.R * o * 1.7 > 15e6) o = Math.floor(Math.sqrt(15e6 / (S.C * S.R * 1.7)));
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(Hh * dpr); canvas.style.width = W + 'px'; canvas.style.height = Hh + 'px';
    if (!canh || canh.co !== o) canh = D.canh(S.rows, S.man, S.man * 31 + S.C, o);
    mayQuay(1);
  }
  function mayQuay(k) {
    var w = canvas.width, h = canvas.height, tw = S.C * o, th = S.R * o, tx = tw <= w ? (tw - w) / 2 : Math.max(0, Math.min(tw - w, (S.px + 0.5) * o - w / 2)), ty = th <= h ? (th - h) / 2 : Math.max(0, Math.min(th - h, (S.py + 0.5) * o - h / 2));
    cam.x += (tx - cam.x) * k; cam.y += (ty - cam.y) * k;
  }
  function nhan(chu, x, y, mau, toi) {
    var co = Math.max(11 * dpr, o * 0.27); g.font = '800 ' + co + 'px ui-rounded,system-ui,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    if (chu.length > 12) chu = chu.slice(0, 11) + '…';
    var w = g.measureText(chu).width + co * 0.9; g.globalAlpha = toi ? 1 : 0.88; g.fillStyle = toi ? '#fff8e4' : 'rgba(40,26,30,.78)'; D.hop(g, x - w / 2, y - co * 0.72, w, co * 1.44, co * 0.7); g.fill(); g.globalAlpha = 1;
    if (toi) { g.strokeStyle = mau; g.lineWidth = Math.max(2, o * 0.045); g.stroke(); } g.fillStyle = toi ? '#4a2b1a' : '#fff'; g.fillText(chu, x, y + co * 0.05);
  }
  function tenNgan(t) { var a = String(t || '').split(/\s+/); return a.length > 2 ? a.slice(-2).join(' ') : t; }
  var cuoi = 0;
  function khung(t) {
    if (!S) { chayVong = false; return; }
    requestAnimationFrame(khung);
    t = gio(); var that = Math.min(1500, t - cuoi), ms = Math.min(120, that); cuoi = t; if ($('menu').hidden === false) return;
    capNhat(ms, that); if (canh) ve(t, ms);
  }
  function capNhat(ms, that) {
    var dung = S.tamDung || document.hidden || S.khoa;
    if (S.vai !== 'xem' && !S.xong && !dung && S.batDauDi) S.troi += that;
    if (S.vai !== 'xem' && !dung && !hopMo) { diTiep(ms); if (S.soi) soiDi(ms); }
    if (S.vai !== 'xem' && !dung && S.mana < TU_HOI_TOI) { S.hoiLai += ms; if (S.hoiLai > 1500) { S.hoiLai = 0; S.mana = Math.min(TU_HOI_TOI, S.mana + 1); veMana(); if (hopMo && hopMo.khiHoi) hopMo.khiHoi(); } }
    for (var i = 0; i < S.qua.length; i++) if (S.qua[i].lai && S.qua[i].lai < S.troi) S.qua[i].lai = 0;
    for (var id in S.ban) if (S.ban.hasOwnProperty(id)) { // bạn khác: đi mượt theo đường ngắn nhất
      var b = S.ban[id], con = TOC_DO * 0.96 * (b.di.length > 7 ? 2.4 : 1) * ms / 1000; b.dang = b.di.length > 0;
      while (con > 0 && b.di.length) { var d = b.di[0], dx = d[0] - b.px, dy = d[1] - b.py, xa = Math.abs(dx) + Math.abs(dy); if (dx) b.trai = dx < 0; if (xa > con) { b.px += (dx > 0 ? 1 : dx < 0 ? -1 : 0) * con; b.py += (dy > 0 ? 1 : dy < 0 ? -1 : 0) * con; con = 0; } else { con -= xa; b.px = d[0]; b.py = d[1]; b.di.shift(); } }
    }
    if (!S.lop) { var dh = $('dongHo'), chu = S.soi ? '🐺 ' + (Math.max(0, S.soi.con) / 1000).toFixed(1) : dongHo(S.troi); if (dh.textContent !== chu) dh.textContent = chu; }
  }
  function ve(t, ms) {
    var i, j, w = canvas.width, h = canvas.height; mayQuay(Math.min(1, ms / 110));
    var cx = -Math.round(cam.x), cy = -Math.round(cam.y), C = D.CANH[S.man];
    g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = C.co[0]; g.fillRect(0, 0, w, h); g.drawImage(canh.nen, cx, cy);
    for (i = 0; i < canh.ao.length; i++) { // ánh nước
      var A = canh.ao[i]; g.fillStyle = 'rgba(255,255,255,.5)';
      for (j = 0; j < A[2] * 2; j++) { var sx = A[0] + 0.35 + ((j * 0.53 + t / 9000) % 1) * (A[2] - 0.8), sy = A[1] + 0.3 + (j * 37 % 10) * 0.045, sw = (0.1 + 0.07 * Math.sin(t / 500 + j * 2)) * o; g.fillRect(cx + sx * o, cy + sy * o, sw, Math.max(1, o * 0.028)); }
    }
    // Ai đứng hàng nào thì vẽ cùng hàng đó, tán cây hàng dưới che lên sau
    var hang = [], k; for (j = 0; j < S.R; j++) hang.push([]);
    function dat(y, fn) { var v = Math.max(0, Math.min(S.R - 1, Math.round(y))); hang[v].push({ y: y, ve: fn }); }
    S.ruong.forEach(function (r, n) { dat(r[1] - 0.2, function () { D.ruong(g, cx + (r[0] + 0.5) * o, cy + (r[1] + 0.8) * o, o * 0.95, n + 1, S.mo[n], t); }); });
    dat(S.cong[1] - 0.3, function () { D.cong(g, cx + (S.cong[0] + 0.5) * o, cy + (S.cong[1] + 0.9) * o, o * 0.98, S.vai === 'xem' || duRuong(), t); });
    S.qua.forEach(function (q, n) { if (!q.lai && S.vai !== 'xem') dat(q.y - 0.1, function () { D.qua(g, cx + (q.x + 0.5) * o, cy + (q.y + 0.74) * o, o * 1.05, t, n); }); });
    var tenNhan = [], oDem = {};
    for (var id in S.ban) if (S.ban.hasOwnProperty(id)) (function (b) {
      // nhiều cáo cùng một ô thì đứng tản ra
      var key = Math.round(b.px) + ',' + Math.round(b.py), n = oDem[key] = (oDem[key] || 0) + 1, gx = b.di.length ? 0 : [0, -0.24, 0.24, -0.12, 0.14, 0.3, -0.32][n % 7], gy = b.di.length ? 0 : [0, 0.05, -0.05, -0.1, 0.09, -0.02, 0.1][n % 7];
      b.gx += (gx - b.gx) * 0.12; b.gy += (gy - b.gy) * 0.12;
      var X = cx + (b.px + b.gx + 0.5) * o, Y = cy + (b.py + b.gy + 0.84) * o;
      dat(b.py + b.gy * 0.5, function () { D.dan(g, b.mau, X, Y, Math.round(o * (S.vai === 'xem' ? 1.16 : 0.96)), { t: t, lech: b.lech, di: b.dang, trai: b.trai, vui: b.xong, mo: S.vai === 'xem' ? 0 : 0.86 }); });
      tenNhan.push([b.ten, X, Y - o * 1.28]);
    })(S.ban[id]);
    if (S.soi) { var s = S.soi; dat(s.py, function () { D.dan(g, 'soi', cx + (s.px + 0.5) * o, cy + (s.py + 0.86) * o, o, { t: t * 1.25, lech: 0, di: s.cho <= 0, trai: s.trai }); }); }
    var mx = cx + (S.px + 0.5) * o, my = cy + (S.py + 0.84) * o;
    if (S.vai !== 'xem') dat(S.py + 0.02, function () {
      g.strokeStyle = 'rgba(255,255,255,' + (0.6 + Math.sin(t / 260) * 0.25) + ')'; g.lineWidth = o * 0.055; D.bau(g, mx, my, o * 0.4, o * 0.15); g.stroke();
      D.dan(g, S.mau, mx, my, o, { t: t, lech: 0.3, di: S.di.length > 0 && !hopMo, trai: S.trai, vui: S.xong });
    });
    if (S.di.length > 1 && S.dich) { g.strokeStyle = 'rgba(255,255,255,.85)'; g.lineWidth = o * 0.06; var rr = 0.2 + 0.06 * Math.sin(t / 130); D.bau(g, cx + (S.dich[0] + 0.5) * o, cy + (S.dich[1] + 0.6) * o, o * rr * 1.3, o * rr); g.stroke(); }
    var cao = canh.caoTan * o;
    for (j = 0; j < S.R; j++) {
      var yy = cy + (j + 1) * o - cao; if (yy > h || yy + cao < 0) { if (yy > h + o * 2) break; continue; }
      g.drawImage(canh.tan, 0, Math.round(j * cao), canh.tan.width, Math.floor(cao), cx, Math.round(yy), canh.tan.width, Math.floor(cao));
      hang[j].sort(function (a, b) { return a.y - b.y; }); for (k = 0; k < hang[j].length; k++) hang[j][k].ve();
    }
    for (i = 0; i < canh.den.length; i++) { var d = canh.den[i], X2 = cx + d[0] * o, Y2 = cy + d[1] * o, R2 = o * (1.1 + Math.sin(t / 300 + i) * 0.06), q = g.createRadialGradient(X2, Y2, 0, X2, Y2, R2); q.addColorStop(0, 'rgba(255,225,130,.5)'); q.addColorStop(1, 'rgba(255,200,90,0)'); g.fillStyle = q; g.fillRect(X2 - R2, Y2 - R2, R2 * 2, R2 * 2); }
    khongKhi(t, w, h); veHat(ms, cx, cy);
    for (i = 0; i < tenNhan.length; i++) if (S.vai === 'xem' || o > 26) nhan(tenNgan(tenNhan[i][0]), tenNhan[i][1], tenNhan[i][2]);
    if (S.vai !== 'xem' && S.lop) nhan('Con', mx, my - o * 1.32, D.MAU[S.mau].ma, true);
    if (S.vai !== 'xem' && (S.C * o > w + 4 || S.R * o > h + 4)) banDoNho(w, h);
  }
  function khongKhi(t, w, h) { // đom đóm, lá rơi, tuyết rơi
    var n = S.man === 3 ? 46 : 20, i;
    for (i = 0; i < n; i++) {
      var a = i * 137.5, v = 0.5 + (i % 5) * 0.16;
      if (S.man === 1) { var x = (a * 7 + Math.sin(t / 2600 + i) * 90) % w, y = (a * 11 + Math.cos(t / 3100 + i * 2) * 80) % h, s = 0.5 + 0.5 * Math.sin(t / 420 + i * 1.7); D.tron(g, Math.abs(x), Math.abs(y), (1.6 + s * 2.2) * dpr, 'rgba(255,250,170,' + (0.2 + s * 0.6) + ')'); }
      else {
        var yy = (a * 13 + t * 0.045 * v * dpr) % (h + 40) - 20, xx = (a * 9 + Math.sin(t / 1300 + i) * 34 * dpr + t * 0.012 * dpr) % (w + 40) - 20;
        if (S.man === 3) D.tron(g, xx, yy, (1.4 + i % 4) * dpr * 0.8, 'rgba(255,255,255,.85)');
        else { g.save(); g.translate(xx, yy); g.rotate(t / 700 * v + i); D.bau(g, 0, 0, 7 * dpr, 3.4 * dpr, ['#f0813a', '#ffc452', '#d8503f'][i % 3]); g.restore(); }
      }
    }
  }
  function veHat(ms, cx, cy) {
    for (var i = hat.length - 1; i >= 0; i--) {
      var p = hat[i]; p.t += ms; if (p.t > p.d) { hat.splice(i, 1); continue; }
      p.x += p.vx * ms / 1000; p.y += p.vy * ms / 1000; if (p.g) p.vy += p.g * ms / 1000;
      var X = cx + p.x * o, Y = cy + p.y * o; g.globalAlpha = Math.min(1, (1 - p.t / p.d) * 1.8);
      if (p.k === 'chu') { g.font = '900 ' + Math.round(o * 0.46) + 'px ui-rounded,system-ui,sans-serif'; g.textAlign = 'center'; g.lineWidth = o * 0.1; g.lineJoin = 'round'; g.strokeStyle = '#fff'; g.strokeText(p.chu, X, Y); g.fillStyle = p.mau; g.fillText(p.chu, X, Y); }
      else if (p.k === 'sao') D.sao(g, X, Y, p.r * o * 1.8, p.mau); else D.tron(g, X, Y, p.r * o, p.mau);
      g.globalAlpha = 1;
    }
  }
  function banDoNho(w, h) {
    var s = Math.max(2, Math.floor(Math.min(w * 0.34 / S.C, h * 0.2 / S.R))), bw = S.C * s, x0 = 12 * dpr, y0 = 12 * dpr, i, j;
    if ((S.px + 0.5) * o - cam.x < bw + 60 * dpr && (S.py + 0.5) * o - cam.y < S.R * s + 70 * dpr) x0 = w - bw - 12 * dpr; // cáo ở góc trái thì dời sang phải
    g.globalAlpha = 0.9; g.fillStyle = '#3a2a2c'; D.hop(g, x0 - 5, y0 - 5, bw + 10, S.R * s + 10, 8 * dpr); g.fill(); g.fillStyle = D.CANH[S.man].duong;
    for (j = 0; j < S.R; j++) for (i = 0; i < S.C; i++) if (S.rows[j].charAt(i) !== '#') g.fillRect(x0 + i * s, y0 + j * s, s, s);
    g.globalAlpha = 1; function cham(x, y, r, m) { D.tron(g, x0 + (x + 0.5) * s, y0 + (y + 0.5) * s, r * s, m); }
    for (i = 0; i < S.ruong.length; i++) cham(S.ruong[i][0], S.ruong[i][1], 1, S.mo[i] ? '#57b85a' : '#d9731f');
    cham(S.cong[0], S.cong[1], 1.1, '#8a4fe0'); if (S.soi) cham(S.soi.px, S.soi.py, 1.3, '#20243a'); cham(S.px, S.py, 1.7, '#fff'); cham(S.px, S.py, 1.2, '#e2302c');
  }

  /* ═════════ Trang đầu ═════════ */
  var tenChoi = '', mauChoi = Number(doc('ttm_mecung_mau')) || 0, tranhAnh = null, tranhCanh = 1;
  function choiMan(n) { dongHop(); batDau({ vai: 'don', chuDe: n, mau: mauChoi, ten: tenChoi }); }
  function chonMau(hien, doi) { // dãy chọn màu cáo, dùng chung với sảnh chờ
    var b = el('div', 'mauCao'); b.setAttribute('role', 'group'); b.setAttribute('aria-label', 'Màu cáo');
    D.MAU.forEach(function (m, i) { var c = el('canvas'); c.width = 96; c.height = 92; D.veCao(c, i); var n = nut(c, i === hien ? 'chon' : '', function () { for (var k = 0; k < b.children.length; k++) b.children[k].className = k === i ? 'chon' : ''; doi(i); }); n.title = m.ten; n.setAttribute('aria-label', 'Cáo màu ' + m.ten); them(b, n); });
    return b;
  }
  function veMenu() {
    S = null; canh = null; document.body.className = 'canh1'; dongHop(); $('menu').hidden = false; $('hud').hidden = true; $('pad').hidden = true; $('phongBar').hidden = $('phongBang').hidden = true; $('phong').hidden = true;
    var P = window.MCPhong, nd = P ? P.nguoiDung() : null, b = xoa($('menuTrong')), ten = el('input'); if (!tenChoi) tenChoi = doc('ttm_mecung_ten') || (nd && nd.role === 'student' ? String(nd.fullName || '').split(/\s+/).slice(-2).join(' ') : '');
    ten.maxLength = 18; ten.placeholder = 'Ví dụ: Cáo Cam 7'; ten.value = tenChoi; ten.autocomplete = 'off'; ten.id = 'tenCao';
    function giuTen() { tenChoi = ten.value.replace(/\s+/g, ' ').trim(); ghi('ttm_mecung_ten', tenChoi || null); moAm(); }
    var nhan1 = el('label', '', 'Biệt danh của cáo'); nhan1.htmlFor = 'tenCao';
    var ma = el('input'); ma.maxLength = 7; ma.placeholder = 'Mã 6 số'; ma.setAttribute('inputmode', 'numeric'); ma.setAttribute('aria-label', 'Mã phòng 6 chữ số'); ma.autocomplete = 'off';
    function vao() { var m = ma.value.replace(/\D/g, ''); if (m.length !== 6) { loi.textContent = 'Mã phòng có đúng 6 chữ số, con xem trên màn hình của thầy cô.'; return; } giuTen(); P.vao(m, tenChoi); }
    ma.onkeydown = function (e) { if (e.key === 'Enter' || e.keyCode === 13) { e.preventDefault(); vao(); } };
    var loi = el('p', 'tb'), lk = el('a', 've', '← Khu học tập'); lk.href = '../#/tro-choi';
    them(b, [lk, el('h1', '', 'Mê cung', el('span', '', 'giải mã')), el('div', 'the',
      nhan1, ten, chonMau(mauChoi, function (i) { mauChoi = i; ghi('ttm_mecung_mau', String(i)); }),
      nut('Chơi một mình', 'chinh to', function () { giuTen(); choiMan(1); }),
      el('div', 'vaoPhong', ma, nut('Vào phòng của lớp', 'xanh', vao)), loi,
      P && P.laThay() ? nut('👩‍🏫 Mở phòng cho cả lớp', 'thay', function () { giuTen(); moPhongThay(); }) : null,
      el('div', 'hai', nut('Luật chơi', 'phu', luat), nut('Top 10 hôm nay', 'phu', function () { moHop([el('h2', '', 'Top 10 hôm nay'), [1, 2, 3].map(function (n) { return [el('h3', '', 'Màn ' + n + ' · ' + D.CANH[n].ten), bangTop(n, tenChoi)]; }), el('p', 'nho', 'Bảng lưu trên máy này. Xếp theo thời gian, mỗi điểm năng lượng dùng cho gợi ý tính thêm 1 giây.')]); })))]);
    tranhCanh = 1 + Math.floor(Date.now() / 60000) % 3; tranhAnh = null; moTranh();
  }
  function moPhongThay() {
    var muc = 1, tb = el('p', 'tb');
    function day(ds, dang, fn) { var b = el('div', 'chonDay'); ds.forEach(function (d) { them(b, nut(d[1], d[0] === dang ? 'chon' : '', function () { for (var k = 0; k < b.children.length; k++) b.children[k].className = ''; this.className = 'chon'; fn(d[0]); })); }); return b; }
    var mo = nut('Mở phòng', 'chinh', function () {
      mo.disabled = true; tb.textContent = 'Đang tạo mã phòng…';
      window.MCPhong.moPhong({ deck: window.MCCau.bo(muc, 15), quizId: 'me-cung', quizTitle: 'Toán Tổng – Tỉ', courseId: '', courseName: '', chuDe: muc, limitSec: 600 }).then(dongHop, function (e) { mo.disabled = false; tb.textContent = e.message || 'Chưa mở được phòng, thầy cô thử lại nhé.'; });
    });
    moHop([el('h2', '', 'Mở phòng cho cả lớp'), el('p', '', 'Mỗi học sinh một chú cáo, cùng chạy trong một mê cung nhiều đường. Chọn số câu ở sảnh chờ.'), el('h3', '', 'Bài toán Tổng – Tỉ'), day([[1, 'Cơ bản'], [2, 'Khó hơn'], [3, 'Thử thách']], 1, function (v) { muc = v; }), tb, mo,
      el('p', 'nho', 'Muốn dùng đề của lớp: vào Khu học tập → Đấu cả lớp → chọn đề → kiểu chơi "Mê cung bầy cáo".')]);
  }
  function luat() {
    var b = nut('Đã hiểu', 'chinh', function () { dongHop(); });
    moHop([el('h2', '', 'Luật chơi'), el('ul', 'luat',
      el('li', '', 'Chạm vào chỗ muốn đến, cáo tự tìm đường. Trên máy tính dùng phím mũi tên hoặc WASD.'),
      el('li', '', 'Có nhiều đường tới cổng ở góc trên bên phải, mỗi đường số câu hơn kém nhau 1–2. Rương chắn ngang lối: đã đến thì phải trả lời mới được đi tiếp.'),
      el('li', '', 'Đường nhiều câu được nhiều điểm hơn một chút. Đường ít câu được bù ' + BU_DIEM + ' điểm mỗi câu khi chơi cả lớp, và cộng ' + BU_GIAY + ' giây mỗi câu khi chơi một mình.'),
      el('li', '', 'Trả lời sai thì sói đuổi vài giây. Bị tóm chỉ mất ' + MAT_KHI_BAT + ' năng lượng, không phải chơi lại từ đầu.'),
      el('li', '', 'Bí quá thì dùng gợi ý: lời gợi ý, rồi sơ đồ hoặc bớt đáp án, rồi lời giải. Mỗi lần dùng, ống năng lượng tụt xuống.'),
      el('li', '', 'Hồi năng lượng bằng cách trả lời đúng (tự làm đúng ngay được nhiều nhất) và nhặt quả mọng trên đường.'),
      el('li', '', 'Sai ' + SAI_DUOC_GIUP + ' lần ở một rương, Bác Cú sẽ giúp miễn phí.')), b]);
  }
  var tranhChay = false;
  function moTranh() { $('menu').hidden = false; if (!tranhChay) { tranhChay = true; veTranh(); } }
  function veTranh() {
    if ($('menu').hidden) { tranhChay = false; return; }
    var c = $('tranh'), w = c.clientWidth, h = c.clientHeight, p = Math.min(window.devicePixelRatio || 1, 1.5), t = gio(), q = c.getContext('2d'), i;
    if (w && h) {
      if (!tranhAnh || tranhAnh.width !== Math.round(w * p) || tranhAnh.height !== Math.round(h * p)) { tranhAnh = document.createElement('canvas'); tranhAnh.width = c.width = Math.round(w * p); tranhAnh.height = c.height = Math.round(h * p); D.nenTroi(tranhAnh.getContext('2d'), c.width, c.height, tranhCanh, 0); }
      q.drawImage(tranhAnh, 0, 0); var co = Math.round(Math.min(c.height * 0.15, c.width * 0.19)), dai = Math.max(c.width + co * 3, co * 9);
      for (i = 0; i < 6; i++) D.dan(q, (mauChoi + 5 - i) % 12, (t * 0.07 * p + i * co * 1.25) % dai - co * 1.5, c.height * (0.915 + (i % 2) * 0.012), co, { t: t + i * 90, lech: i, di: true });
    }
    requestAnimationFrame(veTranh);
  }

  /* ═════════ Điều khiển ═════════ */
  var PHIM = { ArrowUp: 0, ArrowLeft: 1, ArrowDown: 2, ArrowRight: 3, w: 0, a: 1, s: 2, d: 3, W: 0, A: 1, S: 2, D: 3, Up: 0, Left: 1, Down: 2, Right: 3 };
  function giu(k) { if (phimGiu.indexOf(k) < 0) phimGiu.push(k); buoc(k); }
  function tha(k) { var i = phimGiu.indexOf(k); if (i >= 0) phimGiu.splice(i, 1); }
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && hopMo && !hopMo.batBuoc) { dongHop(); return; }
    var k = PHIM[e.key]; if (k === undefined || !S || hopMo || /^(INPUT|TEXTAREA)$/.test((e.target || {}).tagName || '')) return; e.preventDefault(); if (!e.repeat) giu(k);
  });
  document.addEventListener('keyup', function (e) { if (PHIM[e.key] !== undefined) tha(PHIM[e.key]); });
  window.addEventListener('blur', function () { phimGiu = []; });
  function cham(e) {
    if (!S || S.vai === 'xem') return; moAm(); var r = canvas.getBoundingClientRect(), p = e.changedTouches ? e.changedTouches[0] : e, x = ((p.clientX - r.left) * dpr + cam.x) / o, y = ((p.clientY - r.top) * dpr + cam.y) / o, fx = Math.floor(x), fy = Math.floor(y);
    if (tuong(fx, fy)) { // chạm lệch vào bụi cây: lấy ô đường gần nhất
      var tot = null, xa = 1.3; for (var j = fy - 1; j <= fy + 1; j++) for (var i = fx - 1; i <= fx + 1; i++) if (!tuong(i, j)) { var d = Math.sqrt(Math.pow(i + 0.5 - x, 2) + Math.pow(j + 0.5 - y, 2)); if (d < xa) { xa = d; tot = [i, j]; } }
      if (!tot) return; fx = tot[0]; fy = tot[1];
    }
    S.re = undefined; toi(fx, fy);
  }
  canvas.addEventListener('click', cham);
  (function () {
    var b = $('pad').querySelectorAll('button');
    for (var i = 0; i < b.length; i++) (function (n) {
      var k = +n.getAttribute('data-h'), chamTay = false;
      n.addEventListener('touchstart', function (e) { e.preventDefault(); chamTay = true; giu(k); }, { passive: false }); n.addEventListener('touchend', function () { tha(k); }); n.addEventListener('touchcancel', function () { tha(k); });
      n.addEventListener('mousedown', function () { if (!chamTay) giu(k); }); n.addEventListener('mouseup', function () { tha(k); }); n.addEventListener('mouseleave', function () { tha(k); });
    })(b[i]);
  })();
  $('nutLuat').onclick = luat;
  function veNutAm() { $('nutAm').textContent = batAm ? '♪' : '✕'; $('nutAm').title = batAm ? 'Tắt âm' : 'Bật âm'; } veNutAm();
  $('nutAm').onclick = function () { batAm = !batAm; ghi('ttm_mecung_am', batAm ? null : '0'); moAm(); veNutAm(); if (batAm) tieng('qua'); };
  function tamDung() {
    if (!S || S.lop || S.xong || hopMo) return; S.tamDung = true;
    function tiep() { S.tamDung = false; dongHop(); }
    moHop([el('h2', '', 'Tạm dừng'), el('p', '', 'Sói và đồng hồ đã dừng. Khi sẵn sàng thì đi tiếp nhé.'), nut('Đi tiếp', 'chinh', tiep), el('div', 'hai', nut('Chơi lại màn này', 'phu', function () { choiMan(S.man); }), nut('Về trang đầu', 'phu', veMenu))], { khiDong: tiep, batBuoc: true });
  }
  $('nutDung').onclick = tamDung;
  document.addEventListener('visibilitychange', function () { if (document.hidden) { phimGiu = []; if (S && S.batDauDi) tamDung(); } });
  var hen = 0; window.addEventListener('resize', function () { clearTimeout(hen); hen = setTimeout(coLai, 120); });

  window.MC = {
    MAU: D.MAU, chonTuyen: chonTuyen, batDau: batDau, veCao: D.veCao, veMenu: veMenu, moTranh: moTranh, toast: bao, chonMau: chonMau, el: el, nut: nut, them: them, xoa: xoa, hopChu: hopChu, moHop: moHop, dongHop: dongHop, coLai: coLai, toan: toan, tieng: tieng, moAm: moAm,
    mauDangChon: function () { return mauChoi; },
    dung: function () { if (S) { S.khoa = true; S.di = []; if (S.soi) hetSoi(); dongHop(); } },
    datBan: function (ds) {
      if (!S) return; var con = {};
      ds.forEach(function (d) {
        var m = /^(\d+),(\d+)$/.exec(d.o || ''), v = m && !tuong(+m[1], +m[2]) ? [+m[1], +m[2]] : [1, S.R - 2], b = S.ban[d.id];
        if (!b) b = { px: v[0], py: v[1], dich: v, di: [], lech: Math.random() * 5, gx: 0, gy: 0, trai: false };
        b.ten = d.ten; b.mau = D.MAU[d.mau] ? d.mau : 0; b.xong = d.xong;
        if (b.dich[0] !== v[0] || b.dich[1] !== v[1]) { var n = duong(b.dich, v); b.di = n && b.di.length + n.length < 45 ? b.di.concat(n) : []; if (!b.di.length) { b.px = v[0]; b.py = v[1]; } b.dich = v; }
        con[d.id] = b;
      });
      S.ban = con;
    },
    khoiDong: function () { if (!(window.MCPhong && window.MCPhong.khoiDong())) veMenu(); }
  };
})();
