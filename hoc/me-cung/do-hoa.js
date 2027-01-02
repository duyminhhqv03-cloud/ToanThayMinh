/* Mê cung giải mã – đồ họa (window.DH). Mọi hình vẽ bằng nét vector trên canvas, không dùng ảnh ngoài.
 * Quy ước: 1 ô mê cung = 100 đơn vị vẽ. Nhân vật, cây có gốc tọa độ ở CHÂN (giữa, sát đất), y âm là lên trên.
 * canh() dựng sẵn nền và tán cây thành ảnh lớn nên mỗi khung hình chỉ cần dán ảnh (chạy được trên iPad cũ).
 */
(function () {
  'use strict';
  var TAU = Math.PI * 2;

  var MAU = [
    { ten: 'Cam', ma: '#f47a2c' }, { ten: 'Xanh dương', ma: '#4a97ea' }, { ten: 'Hồng', ma: '#f07bb0' },
    { ten: 'Xanh lá', ma: '#62b84e' }, { ten: 'Tím', ma: '#9a70e4' }, { ten: 'Vàng', ma: '#f5bd35' },
    { ten: 'Đỏ', ma: '#e24c42' }, { ten: 'Xanh ngọc', ma: '#2bb9a6' }, { ten: 'Nâu', ma: '#a66d47' },
    { ten: 'Trắng', ma: '#efe3d2' }, { ten: 'Xám', ma: '#8f9bb0' }, { ten: 'Đen', ma: '#55536a' }
  ];

  var CANH = {
    1: { ten: 'Rừng xanh', co: ['#3f9152', '#4aa15b', '#357f49', '#5cb566'], bo: '#2c6b41', vien: '#b98a4e', duong: '#f0d69c', sang: '#f9e7b9', soi: '#d9b575',
      tan: [['#2f8f4e', '#57b85a', '#a5dd6c'], ['#23805a', '#43ab74', '#8bdc94'], ['#4f9a3a', '#84c247', '#cfe873'], ['#1f7350', '#3a9a63', '#79cb80']],
      than: '#7a4b2b', hoa: ['#ffffff', '#ff9ec0', '#ffd34d', '#c9a6ff'], nuoc: ['#2f93b8', '#63c7dc', '#b9f0ee'], troi: ['#8fdcf0', '#e8f8d8'], toi: '20,60,40' },
    2: { ten: 'Rừng lá đỏ', co: ['#8d5a3c', '#9c6840', '#7b4c38', '#b07c45'], bo: '#5f3730', vien: '#a5673c', duong: '#f3d3a0', sang: '#fbe5bf', soi: '#d8a670',
      tan: [['#c2442f', '#ea6f3c', '#ffb25c'], ['#d9822b', '#f5ab3d', '#ffdd7e'], ['#a8324a', '#d65257', '#ff977e'], ['#8a7a2f', '#b9a63e', '#e9d76c']],
      than: '#5c3626', hoa: ['#ffcf5a', '#ff8d4d', '#ffe9b8', '#e8614d'], nuoc: ['#2f6f8d', '#5aa5b5', '#c3e6dc'], troi: ['#ffb978', '#ffe9bd'], toi: '60,25,35' },
    3: { ten: 'Vương quốc băng', co: ['#5f93c0', '#6ea3cd', '#5284b2', '#8dbcde'], bo: '#3f6d9d', vien: '#9ccbe8', duong: '#e3f2fb', sang: '#f8fdff', soi: '#b9d9ec',
      tan: [['#2a6f86', '#3f93a3', '#77c3c6'], ['#2b5f8c', '#4384b4', '#86bfe0'], ['#2f7c78', '#4ba398', '#8fd6c4'], ['#3b5f95', '#5b86bd', '#a0c4ea']],
      than: '#5b4a52', hoa: ['#ffffff', '#bdeaff', '#d9ccff', '#ffffff'], nuoc: ['#5aa9d8', '#9bd9f3', '#eafaff'], troi: ['#7fb2e6', '#e6f4ff'], toi: '20,40,90' }
  };

  function rng(seed) {
    var s = (Math.floor(Math.abs(seed)) % 2147483646) + 1;
    return function () { s = (s * 48271) % 2147483647; return (s - 1) / 2147483646; };
  }
  function pha(hex, k) { // k > 0 pha trắng, k < 0 pha đen
    var n = parseInt(hex.slice(1), 16), t = k < 0 ? 0 : 255, a = Math.abs(k);
    function c(v) { return Math.round(v + (t - v) * a); }
    return 'rgb(' + c(n >> 16) + ',' + c((n >> 8) & 255) + ',' + c(n & 255) + ')';
  }
  function tron(g, x, y, r, mau) { g.fillStyle = mau; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); }
  function bau(g, x, y, rx, ry, mau, goc) {
    g.save(); g.translate(x, y); if (goc) g.rotate(goc); g.scale(rx, ry);
    g.beginPath(); g.arc(0, 0, 1, 0, TAU); g.restore(); if (mau) { g.fillStyle = mau; g.fill(); }
  }
  function hop(g, x, y, w, h, r) {
    g.beginPath(); g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r);
    g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r);
    g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y); g.closePath();
  }
  function doc(g, y0, y1, ds) {
    var q = g.createLinearGradient(0, y0, 0, y1);
    for (var i = 0; i < ds.length; i++) q.addColorStop(i / (ds.length - 1), ds[i]);
    return q;
  }
  function sao(g, x, y, r, mau) {
    g.fillStyle = mau; g.beginPath();
    for (var i = 0; i < 8; i++) { var a = i * Math.PI / 4, k = i % 2 ? r * 0.28 : r; g.lineTo(x + Math.cos(a) * k, y + Math.sin(a) * k); }
    g.closePath(); g.fill();
  }

  /* ═════════ Cáo và sói ═════════ */

  /** o: {soi, nham, vui}. buoc: pha bước chân 0..1, dungYen: đứng thở nhẹ. */
  function thu(g, ma, buoc, o) {
    o = o || {};
    var soi = o.soi, net = pha(ma, -0.58), toi = pha(ma, -0.22), sang = pha(ma, 0.28), kem = soi ? '#dfe5f0' : (ma === '#efe3d2' ? '#ffffff' : '#fff4e2');
    var vo = soi ? '#2f3348' : pha(ma, -0.62);
    var a = buoc * TAU, di = o.dung ? 0 : 1, nhun = di ? Math.abs(Math.sin(a)) * -4 : 0;
    g.lineJoin = g.lineCap = 'round'; g.lineWidth = 3.4; g.strokeStyle = net;
    // Đuôi bông
    g.save(); g.translate(-20, -24 + nhun); g.rotate((di ? Math.sin(a) * 0.16 : 0.05) + (o.vui ? 0.25 : 0));
    g.beginPath(); g.moveTo(4, 8); g.bezierCurveTo(-18, 20, -46, 8, -42, -18); g.bezierCurveTo(-41, -32, -32, -42, -24, -44);
    g.bezierCurveTo(-26, -30, -14, -26, -6, -16); g.bezierCurveTo(0, -10, 4, -6, 6, -2); g.closePath();
    g.fillStyle = doc(g, -44, 14, [sang, ma, toi]); g.fill(); g.stroke();
    g.beginPath(); g.moveTo(-42, -18); g.bezierCurveTo(-41, -32, -32, -42, -24, -44); g.bezierCurveTo(-26, -34, -22, -30, -17, -26);
    g.bezierCurveTo(-24, -26, -26, -18, -32, -20); g.bezierCurveTo(-35, -16, -38, -16, -42, -18); g.closePath();
    g.fillStyle = soi ? '#3b4058' : kem; g.fill();
    g.restore();
    // Chân: hai chân xa tối hơn
    function chan(x, lech, mau) {
      var s = di ? Math.sin(a + lech) : 0, n = di ? Math.max(0, Math.cos(a + lech)) * 6 : 0;
      g.fillStyle = mau; hop(g, x - 5.5 + s * 9, -19 - n, 11, 19, 5); g.fill(); g.stroke();
      g.fillStyle = vo; hop(g, x - 5.5 + s * 9, -9 - n, 12.5, 9, 4.5); g.fill();
    }
    chan(-11, Math.PI, toi); chan(13, 0, toi);
    // Thân
    bau(g, 0, -27 + nhun, 25, 17.5, doc(g, -44, -10, [sang, ma, toi])); g.stroke();
    bau(g, 7, -20 + nhun, 15, 9.5, kem);
    chan(-15, 0, ma); chan(9, Math.PI, ma);
    // Khăn quàng
    if (!soi) {
      var kh = ma === '#4a97ea' || ma === '#2bb9a6' || ma === '#55536a' ? '#ffcf4a' : '#2f7fc4';
      if (ma === '#e24c42' || ma === '#62b84e') kh = '#ffe08a';
      g.fillStyle = kh; hop(g, -4, -41 + nhun, 29, 10, 5); g.fill(); g.stroke();
      g.save(); g.translate(0, -34 + nhun); g.rotate(0.35 + (di ? Math.sin(a) * 0.25 : 0)); hop(g, -5, 0, 9, 17, 3); g.fill(); g.stroke(); g.restore();
    }
    // Đầu to kiểu hoạt hình
    g.save(); g.translate(11, -58 + nhun * 1.5); if (di) g.rotate(Math.sin(a) * 0.035);
    var cao = soi ? 33 : 30;
    function tai(d) {
      g.beginPath(); g.moveTo(d * 27, -9); g.quadraticCurveTo(d * 31, -30, d * 24, -cao - 9); g.quadraticCurveTo(d * 10, -32, d * 5, -19); g.closePath();
      g.fillStyle = ma; g.fill(); g.stroke();
      g.beginPath(); g.moveTo(d * 23, -17); g.quadraticCurveTo(d * 26, -27, d * 22, -cao - 1); g.quadraticCurveTo(d * 14, -28, d * 12, -20); g.closePath();
      g.fillStyle = soi ? '#3b4058' : '#ffc9c4'; g.fill();
    }
    tai(-1); tai(1);
    g.beginPath(); g.moveTo(-31, -2); g.bezierCurveTo(-31, -26, -14, -28, 0, -28); g.bezierCurveTo(14, -28, 31, -26, 31, -2);
    g.bezierCurveTo(33, 8, 24, 13, 16, 17); g.quadraticCurveTo(7, 24, 0, 24); g.quadraticCurveTo(-7, 24, -16, 17); g.bezierCurveTo(-24, 13, -33, 8, -31, -2); g.closePath();
    g.fillStyle = doc(g, -28, 24, [sang, ma, ma]); g.fill(); g.stroke();
    // Má trắng
    g.save(); g.clip();
    bau(g, -19, 11, 19, 13, kem, 0.35); bau(g, 19, 11, 19, 13, kem, -0.35); bau(g, 0, 17, 12, 10, kem);
    g.restore(); g.stroke();
    // Mắt
    if (o.nham || o.vui) {
      g.strokeStyle = '#33222a'; g.lineWidth = 3.4;
      for (var d = -1; d < 2; d += 2) { g.beginPath(); g.arc(d * 13, o.vui ? 2 : -3, 5.5, o.vui ? Math.PI : 0, o.vui ? TAU : Math.PI); g.stroke(); }
    } else if (soi) {
      for (var e = -1; e < 2; e += 2) {
        bau(g, e * 12, -2, 7, 6.5, '#ffe45c'); tron(g, e * 11 + 1, -1, 3.2, '#c3202a');
        g.strokeStyle = '#23263a'; g.lineWidth = 4.5; g.beginPath(); g.moveTo(e * 21, -12); g.lineTo(e * 5, -6); g.stroke();
      }
    } else {
      for (var f = -1; f < 2; f += 2) { bau(g, f * 13 + 1, -1, 5.6, 7.4, '#33222a'); tron(g, f * 13 + 3, -4, 2.4, '#fff'); tron(g, f * 13 - 0.5, 2.5, 1.3, '#fff'); }
    }
    if (!soi) { bau(g, -22, 8, 5, 3, 'rgba(255,120,110,.45)'); bau(g, 22, 8, 5, 3, 'rgba(255,120,110,.45)'); }
    bau(g, 1, 9, 5, 3.6, '#33222a'); tron(g, -0.5, 8, 1.2, '#fff');
    g.strokeStyle = '#33222a'; g.lineWidth = 2.2; g.beginPath();
    if (soi) {
      g.moveTo(-11, 15); g.quadraticCurveTo(0, 21, 12, 14); g.stroke();
      g.fillStyle = '#fff'; g.beginPath(); g.moveTo(-8, 16); g.lineTo(-5, 22); g.lineTo(-2, 17.5); g.moveTo(3, 17.5); g.lineTo(6, 22); g.lineTo(9, 15.5); g.fill();
    } else { g.arc(-3, 13, 4, 0.1, Math.PI * 0.95); g.stroke(); g.beginPath(); g.arc(5, 13, 4, 0.05, Math.PI * 0.9); g.stroke(); }
    g.restore();
  }

  /* Ảnh dựng sẵn cho nhân vật: 8 khung bước chân + đứng + nhắm mắt + vui */
  var kho = {}, khoCo = 0;
  function khungThu(loai, kieu, co) {
    if (khoCo !== co) { kho = {}; khoCo = co; }
    var k = loai + '|' + kieu;
    if (kho[k]) return kho[k];
    var c = document.createElement('canvas'), f = co / 100;
    c.width = Math.ceil(150 * f); c.height = Math.ceil(130 * f);
    var g = c.getContext('2d');
    g.scale(f, f); g.translate(72, 122);
    var soi = loai === 'soi', o = { soi: soi };
    if (soi) g.scale(1.14, 1.14);
    if (kieu === 'dung') o.dung = 1; else if (kieu === 'nham') { o.dung = 1; o.nham = 1; } else if (kieu === 'vui') { o.dung = 1; o.vui = 1; }
    thu(g, soi ? '#6d7794' : MAU[loai].ma, typeof kieu === 'number' ? kieu / 8 : 0, o);
    kho[k] = c;
    return c;
  }
  /** Dán nhân vật: (x, y) là chân, tính bằng điểm ảnh; co = cỡ một ô. */
  function dan(g, loai, x, y, co, o) {
    var kieu = o.di ? Math.floor(o.t / 62) % 8 : o.vui ? 'vui' : (o.t + o.lech * 900) % 3600 < 150 ? 'nham' : 'dung';
    var im = khungThu(loai, kieu, co), tho = o.di ? 1 : 1 + Math.sin(o.t / 420 + o.lech) * 0.018;
    var nhay = o.vui ? Math.abs(Math.sin(o.t / 210 + o.lech)) * co * 0.16 : 0;
    bau(g, x, y, co * 0.3, co * 0.095, 'rgba(40,20,20,.28)');
    g.save(); g.translate(x, y - nhay); g.scale(o.trai ? -1 : 1, tho);
    if (o.mo) g.globalAlpha = o.mo;
    g.drawImage(im, -72 * co / 100, -122 * co / 100); g.restore();
  }

  /* ═════════ Cây cối, đồ trang trí ═════════ */

  function cayTron(g, c, r) {
    var t = c.tan[Math.floor(r() * 4)], k = 0.92 + r() * 0.16;
    g.save(); g.scale(k, k);
    g.fillStyle = c.than; g.beginPath(); g.moveTo(-9, 0); g.quadraticCurveTo(-5, -14, -7, -34); g.lineTo(7, -34); g.quadraticCurveTo(5, -14, 10, 0); g.closePath(); g.fill();
    g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(1, -34, 6, 33);
    var b = [[-22, -44, 22], [22, -46, 22], [0, -38, 24], [-12, -66, 23], [14, -68, 22], [0, -84, 19]], i;
    for (i = 0; i < b.length; i++) tron(g, b[i][0], b[i][1] + 3, b[i][2] + 2.5, pha(t[0], -0.38));
    for (i = 0; i < b.length; i++) tron(g, b[i][0], b[i][1], b[i][2], t[0]);
    for (i = 0; i < b.length; i++) tron(g, b[i][0] - 3, b[i][1] - 5, b[i][2] * 0.78, t[1]);
    for (i = 3; i < b.length; i++) tron(g, b[i][0] - 7, b[i][1] - 9, b[i][2] * 0.42, t[2]);
    for (i = 0; i < 9; i++) bau(g, -28 + r() * 56, -88 + r() * 54, 4, 2.4, i % 2 ? t[2] : pha(t[0], -0.1), r() * 3);
    g.restore();
  }
  function cayThong(g, c, r, tuyet) {
    var t = c.tan[Math.floor(r() * 4)], k = 0.94 + r() * 0.16;
    g.save(); g.scale(k, k);
    g.fillStyle = c.than; g.fillRect(-6, -18, 12, 18); g.fillStyle = 'rgba(0,0,0,.2)'; g.fillRect(1, -18, 5, 18);
    var tg = [[-12, 37, 40], [-36, 31, 38], [-60, 24, 42]];
    for (var i = 0; i < 3; i++) {
      var y = tg[i][0], w = tg[i][1], h = tg[i][2];
      var ve = function (dy, ww, mau) {
        g.fillStyle = mau; g.beginPath(); g.moveTo(0, y - h + dy); g.quadraticCurveTo(ww * 0.42, y - h * 0.42, ww, y - 2 + dy);
        g.quadraticCurveTo(ww * 0.72, y + 6 + dy, ww * 0.42, y + 1 + dy); g.quadraticCurveTo(0, y + 10 + dy, -ww * 0.42, y + 1 + dy);
        g.quadraticCurveTo(-ww * 0.72, y + 6 + dy, -ww, y - 2 + dy); g.quadraticCurveTo(-ww * 0.42, y - h * 0.42, 0, y - h + dy); g.fill();
      };
      ve(5, w + 2, pha(t[0], -0.4)); ve(0, w, t[0]);
      g.save(); g.beginPath(); g.rect(-60, -140, 56, 150); g.clip(); ve(0, w, t[1]); g.restore();
      if (tuyet) {
        g.fillStyle = '#f7fcff'; g.beginPath(); g.moveTo(0, y - h - 2); g.quadraticCurveTo(w * 0.36, y - h * 0.5, w * 0.72, y - h * 0.2);
        g.quadraticCurveTo(w * 0.45, y - h * 0.18, w * 0.3, y - h * 0.32); g.quadraticCurveTo(w * 0.1, y - h * 0.1, -w * 0.1, y - h * 0.3);
        g.quadraticCurveTo(-w * 0.4, y - h * 0.02, -w * 0.82, y - h * 0.1); g.quadraticCurveTo(-w * 0.36, y - h * 0.5, 0, y - h - 2); g.fill();
      } else {
        g.strokeStyle = t[2]; g.lineWidth = 2.4; g.lineCap = 'round'; g.globalAlpha = 0.75; g.beginPath();
        g.moveTo(-3, y - h + 9); g.quadraticCurveTo(-w * 0.38, y - h * 0.42, -w * 0.78, y - 5); g.stroke(); g.globalAlpha = 1;
      }
    }
    g.restore();
  }
  function bongHoa(g, x, y, r, mau) {
    for (var i = 0; i < 5; i++) { var a = i * TAU / 5 - 0.3; tron(g, x + Math.cos(a) * r, y + Math.sin(a) * r, r * 0.72, mau); }
    tron(g, x, y, r * 0.62, '#ffc53d');
  }
  function buiHoa(g, c, r, tuyet) {
    var t = c.tan[Math.floor(r() * 4)];
    bau(g, 0, -12, 40, 20, pha(t[0], -0.3)); bau(g, -16, -20, 24, 19, t[0]); bau(g, 17, -19, 23, 18, t[0]); bau(g, 0, -28, 22, 17, t[1]);
    bau(g, -18, -25, 15, 10, t[1]); bau(g, 16, -25, 13, 9, t[1]);
    if (tuyet) { bau(g, 0, -40, 17, 6, '#fff'); bau(g, -20, -34, 12, 5, '#fff'); bau(g, 20, -32, 12, 5, '#fff'); return; }
    var h = c.hoa[Math.floor(r() * 4)];
    bongHoa(g, -20, -24, 5.5, h); bongHoa(g, 3, -33, 6, h); bongHoa(g, 21, -20, 5.5, h); bongHoa(g, -3, -13, 5, h);
  }
  function nam(g, x, y, k, mau) {
    g.save(); g.translate(x, y); g.scale(k, k);
    g.fillStyle = '#fff1d8'; hop(g, -8, -22, 16, 22, 6); g.fill(); g.fillStyle = 'rgba(120,70,40,.18)'; g.fillRect(2, -20, 5, 18);
    g.fillStyle = pha(mau, -0.3); g.beginPath(); g.moveTo(-25, -18); g.quadraticCurveTo(0, -9, 25, -18); g.quadraticCurveTo(24, -50, 0, -51); g.quadraticCurveTo(-24, -50, -25, -18); g.fill();
    g.fillStyle = mau; g.beginPath(); g.moveTo(-24, -21); g.quadraticCurveTo(0, -14, 24, -21); g.quadraticCurveTo(22, -50, 0, -51); g.quadraticCurveTo(-22, -50, -24, -21); g.fill();
    bau(g, -9, -37, 6, 5, '#fff6e6'); bau(g, 8, -41, 4.5, 3.6, '#fff6e6'); bau(g, 13, -27, 5, 3.6, '#fff6e6'); bau(g, -16, -25, 3.6, 2.6, '#fff6e6');
    g.restore();
  }
  function da(g, r, tuyet) {
    bau(g, 0, -5, 38, 11, 'rgba(0,0,0,.2)');
    g.fillStyle = '#6f7f86'; g.beginPath(); g.moveTo(-36, -4); g.quadraticCurveTo(-38, -32, -14, -40); g.quadraticCurveTo(10, -50, 24, -32); g.quadraticCurveTo(40, -24, 36, -4); g.closePath(); g.fill();
    g.fillStyle = '#9fb0b3'; g.beginPath(); g.moveTo(-32, -14); g.quadraticCurveTo(-32, -32, -13, -38); g.quadraticCurveTo(8, -46, 19, -32); g.quadraticCurveTo(2, -30, -6, -20); g.quadraticCurveTo(-20, -22, -32, -14); g.fill();
    bau(g, -8, -35, 13, 5, tuyet ? '#fff' : '#c9d6d2', -0.25); if (tuyet) bau(g, 14, -32, 12, 5, '#fff', 0.3); else bau(g, 20, -6, 12, 6, '#6aa84f');
  }
  function nha(g, c, tuyet) { // nhà nấm của dân rừng
    bau(g, 0, -3, 44, 10, 'rgba(0,0,0,.22)');
    g.fillStyle = doc(g, -50, 0, ['#fff0cf', '#e9c891']); hop(g, -27, -50, 54, 50, 10); g.fill();
    g.fillStyle = '#7b4a2c'; hop(g, -10, -30, 20, 30, 9); g.fill(); tron(g, 5, -14, 2, '#ffd257');
    tron(g, 18, -36, 7, '#7b4a2c'); tron(g, 18, -36, 5, '#ffe08a'); tron(g, -18, -36, 7, '#7b4a2c'); tron(g, -18, -36, 5, '#ffe08a');
    var m = tuyet ? '#4f79c4' : '#dc4b3c';
    g.fillStyle = pha(m, -0.3); g.beginPath(); g.moveTo(-46, -42); g.quadraticCurveTo(0, -28, 46, -42); g.quadraticCurveTo(36, -98, 0, -100); g.quadraticCurveTo(-36, -98, -46, -42); g.fill();
    g.fillStyle = m; g.beginPath(); g.moveTo(-44, -46); g.quadraticCurveTo(0, -34, 44, -46); g.quadraticCurveTo(32, -98, 0, -100); g.quadraticCurveTo(-32, -98, -44, -46); g.fill();
    if (tuyet) { g.fillStyle = '#fff'; g.beginPath(); g.moveTo(-31, -76); g.quadraticCurveTo(-20, -66, -10, -76); g.quadraticCurveTo(0, -64, 12, -76); g.quadraticCurveTo(22, -66, 31, -76); g.quadraticCurveTo(20, -100, 0, -101); g.quadraticCurveTo(-20, -100, -31, -76); g.fill(); }
    else { bau(g, -18, -70, 9, 7, '#fff3e0'); bau(g, 10, -82, 8, 6, '#fff3e0'); bau(g, 24, -58, 8, 6, '#fff3e0'); bau(g, -4, -54, 7, 5, '#fff3e0'); }
  }
  function denLong(g) {
    bau(g, 0, -3, 16, 6, 'rgba(0,0,0,.22)'); g.fillStyle = '#54392f'; hop(g, -4, -62, 8, 62, 3); g.fill(); hop(g, -4, -64, 30, 7, 3); g.fill();
    g.fillStyle = '#3c2a2a'; g.fillRect(19, -58, 2, 7); hop(g, 10, -52, 20, 5, 2); g.fill(); hop(g, 10, -25, 20, 5, 2); g.fill();
    g.fillStyle = doc(g, -48, -24, ['#fff6bf', '#ffb93f']); hop(g, 11, -48, 18, 24, 6); g.fill();
  }
  function bi(g) {
    bau(g, 0, -4, 34, 8, 'rgba(0,0,0,.22)'); bau(g, -14, -21, 18, 20, '#e2721f'); bau(g, 14, -21, 18, 20, '#e2721f'); bau(g, 0, -21, 16, 21, '#ff9636');
    bau(g, -5, -27, 5, 11, '#ffb866'); g.strokeStyle = '#5b7a33'; g.lineWidth = 6; g.lineCap = 'round'; g.beginPath(); g.moveTo(0, -41); g.quadraticCurveTo(1, -50, 9, -52); g.stroke();
  }
  function nguoiTuyet(g) {
    bau(g, 0, -4, 30, 8, 'rgba(30,60,110,.22)'); tron(g, 0, -24, 25, '#dcecf8'); tron(g, -3, -27, 22, '#fff'); tron(g, 0, -61, 18, '#dcecf8'); tron(g, -2, -63, 16, '#fff');
    g.fillStyle = '#e2483d'; hop(g, -17, -50, 34, 8, 4); g.fill(); hop(g, 6, -48, 8, 18, 3); g.fill();
    tron(g, -7, -65, 2.6, '#2b2f45'); tron(g, 6, -65, 2.6, '#2b2f45'); g.fillStyle = '#ff8c2e'; g.beginPath(); g.moveTo(0, -61); g.lineTo(16, -57); g.lineTo(0, -56); g.fill();
    g.fillStyle = '#37415f'; hop(g, -19, -80, 38, 5, 2); g.fill(); hop(g, -12, -99, 24, 21, 3); g.fill(); g.fillStyle = '#e2483d'; g.fillRect(-12, -85, 24, 5);
  }
  function phaLe(g) {
    var ds = [[-16, 12, 44, -0.35], [14, 12, 50, 0.3], [0, 15, 76, 0]];
    bau(g, 0, -3, 32, 9, 'rgba(30,80,150,.25)');
    for (var i = 0; i < 3; i++) {
      g.save(); g.translate(ds[i][0], -2); g.rotate(ds[i][3]); var w = ds[i][1], h = ds[i][2];
      g.fillStyle = doc(g, -h, 0, ['#f4feff', '#8fdcff', '#5d8fe8']); g.beginPath(); g.moveTo(0, -h); g.lineTo(w, -h * 0.68); g.lineTo(w * 0.8, 0); g.lineTo(-w * 0.8, 0); g.lineTo(-w, -h * 0.68); g.closePath(); g.fill();
      g.fillStyle = 'rgba(255,255,255,.55)'; g.beginPath(); g.moveTo(0, -h); g.lineTo(-w, -h * 0.68); g.lineTo(-w * 0.8, 0); g.lineTo(-w * 0.2, 0); g.closePath(); g.fill(); g.restore();
    }
  }

  /* ═════════ Dựng cảnh ═════════ */

  /** rows: mảng chuỗi ('#' là tường). co: số điểm ảnh một ô. Trả {nen, tan, caoTan, den, ao}. */
  function canh(rows, chuDe, hat, co) {
    var c = CANH[chuDe], R = rows.length, C = rows[0].length, r = rng(hat * 7 + 13), f = co / 100, i, j, k;
    var tuyet = chuDe === 3, nen = document.createElement('canvas'), g = nen.getContext('2d');
    nen.width = C * co; nen.height = R * co; g.scale(f, f);
    function tuong(x, y) { return y < 0 || x < 0 || y >= R || x >= C || rows[y].charAt(x) === '#'; }
    // Thảm cỏ nhiều sắc độ
    g.fillStyle = c.co[0]; g.fillRect(0, 0, C * 100, R * 100);
    for (i = 0; i < C * R * 1.6; i++) { g.globalAlpha = 0.32; bau(g, r() * C * 100, r() * R * 100, 30 + r() * 70, 18 + r() * 34, c.co[1 + Math.floor(r() * 3)], r() * 3); }
    g.globalAlpha = 1;
    // Ao: dải tường ngang từ 3 ô trở lên, nằm phía trong
    var ao = {}, dsAo = [];
    for (j = 2; j < R - 2; j++) for (i = 2; i < C - 4; i++) {
      var dai = 0; while (i + dai < C - 2 && tuong(i + dai, j) && dai < 5) dai++;
      var doc2 = false; for (k = 0; k < dai; k++) if (ao[(i + k) + ',' + (j - 2)] || ao[(i + k) + ',' + (j + 2)]) doc2 = true;
      if (dai >= 3 && !doc2 && r() < 0.3 && dsAo.length < 5) { dsAo.push([i, j, dai]); for (k = 0; k < dai; k++) ao[(i + k) + ',' + j] = 1; }
      if (dai) i += dai;
    }
    // Lối đi: nét tròn đầu chồng nhiều lớp nên góc cua tự bo mềm
    function loi(day, dx, mau) {
      g.strokeStyle = mau; g.lineWidth = day; g.lineCap = g.lineJoin = 'round'; g.beginPath();
      for (var y = 0; y < R; y++) for (var x = 0; x < C; x++) if (!tuong(x, y)) {
        var px = x * 100 + 50, py = y * 100 + 50 + dx;
        g.moveTo(px, py); g.lineTo(px + 0.1, py);
        if (!tuong(x + 1, y)) { g.moveTo(px, py); g.lineTo(px + 100, py); }
        if (!tuong(x, y + 1)) { g.moveTo(px, py); g.lineTo(px, py + 100); }
      }
      g.stroke();
    }
    loi(108, 4, c.bo); loi(98, 0, c.vien); loi(90, 3, c.duong); loi(56, 0, c.sang);
    for (j = 0; j < R; j++) for (i = 0; i < C; i++) {
      var x0 = i * 100, y0 = j * 100;
      if (!tuong(i, j)) {
        for (k = 0; k < 3; k++) { bau(g, x0 + 18 + r() * 64, y0 + 20 + r() * 62, 3 + r() * 5, 2 + r() * 2.5, c.soi); }
        if (tuyet && r() < 0.4) { g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = 3; g.beginPath(); var sx = x0 + 25 + r() * 30, sy = y0 + 35 + r() * 30; g.moveTo(sx, sy + 12); g.lineTo(sx + 24, sy); g.stroke(); }
        // Cỏ lòa xòa ở mép
        for (k = 0; k < 4; k++) {
          var dx = [0, 1, 0, -1][k], dy = [-1, 0, 1, 0][k];
          if (!tuong(i + dx, j + dy) || r() < 0.3) continue;
          var ex = x0 + 50 + dx * 46 + (dy ? (r() - 0.5) * 56 : 0), ey = y0 + 53 + dy * 46 + (dx ? (r() - 0.5) * 56 : 0);
          if (tuyet) { bau(g, ex, ey, 15, 8, '#f2faff'); continue; }
          g.strokeStyle = c.co[3]; g.lineWidth = 4; g.lineCap = 'round';
          for (var m = -1; m < 2; m++) { g.beginPath(); g.moveTo(ex + m * 5, ey + 5); g.lineTo(ex + m * 9, ey - 8 - r() * 5); g.stroke(); }
          if (r() < 0.16) bongHoa(g, ex, ey - 4, 4.5, c.hoa[Math.floor(r() * 4)]);
        }
      }
    }
    for (k = 0; k < dsAo.length; k++) {
      var A = dsAo[k], ax = A[0] * 100 + 8, ay = A[1] * 100 + 14, aw = A[2] * 100 - 16;
      g.fillStyle = tuyet ? '#e9f6ff' : pha(c.co[2], -0.25); hop(g, ax - 5, ay - 5, aw + 10, 84, 36); g.fill();
      g.fillStyle = doc(g, ay, ay + 74, [c.nuoc[0], c.nuoc[1]]); hop(g, ax, ay, aw, 74, 32); g.fill();
      g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 3; g.stroke();
      if (!tuyet) for (i = 0; i < A[2]; i++) {
        var lx = ax + 34 + i * 92 + r() * 16, ly = ay + 24 + r() * 30;
        bau(g, lx, ly + 3, 15, 9, 'rgba(0,40,60,.3)'); g.fillStyle = '#62b24a'; g.beginPath(); g.moveTo(lx, ly); g.save(); g.translate(lx, ly); g.scale(1, 0.62); g.arc(0, 0, 15, 0.5, TAU - 0.1); g.restore(); g.fill();
        if (r() < 0.6) bongHoa(g, lx + 2, ly - 5, 4.5, chuDe === 1 ? '#ffb3d0' : '#ffe2a0');
      }
    }
    // Tán cây: mỗi hàng một dải ảnh cao 1,7 ô để che đúng thứ tự trước – sau
    var tan = document.createElement('canvas'), caoTan = 170, den = [];
    tan.width = C * co; tan.height = Math.ceil(R * caoTan * f); g = tan.getContext('2d'); g.scale(f, f);
    for (j = 0; j < R; j++) {
      g.save(); g.beginPath(); g.rect(0, j * caoTan, C * 100, caoTan); g.clip();
      for (i = 0; i < C; i++) {
        if (!tuong(i, j) || ao[i + ',' + j]) continue;
        var tren = !tuong(i, j - 1) && j > 0, q = r(), bien = i === 0 || j === 0 || i === C - 1 || j === R - 1;
        g.save(); g.translate(i * 100 + 50 + (r() - 0.5) * 8, (j + 1) * caoTan - 12 - r() * 5);
        bau(g, 0, 0, 40, 11, 'rgba(' + c.toi + ',.34)');
        // Ô phía trên là đường đi thì cây thấp lại, không che chân cáo
        if (tren) g.scale(0.84, 0.76); else g.scale(1.06, 1.05);
        if (!bien && q < 0.035) nha(g, c, tuyet);
        else if (!bien && q < 0.07) { denLong(g); den.push([i + 0.68, j + 0.55]); }
        else if (q < 0.1) da(g, r, tuyet);
        else if (q < 0.14) { if (chuDe === 1) { nam(g, -12, -2, 1.05, '#e5533d'); nam(g, 20, 0, 0.7, '#f0913a'); } else if (chuDe === 2) bi(g); else if (q < 0.12) nguoiTuyet(g); else phaLe(g); }
        else if (q < 0.27) buiHoa(g, c, r, tuyet);
        else if (tuyet || q < (chuDe === 1 ? 0.55 : 0.4)) cayThong(g, c, r, tuyet);
        else cayTron(g, c, r);
        g.restore();
      }
      g.restore();
    }
    return { nen: nen, tan: tan, caoTan: caoTan / 100, den: den, ao: dsAo, R: R, C: C, co: co };
  }

  /* ═════════ Đồ vật động ═════════ */

  function ruong(g, x, y, co, so, mo, t) {
    var f = co / 100, nay = mo ? 0 : Math.max(0, Math.sin(t / 380 + so)) * 4;
    g.save(); g.translate(x, y); g.scale(f, f);
    if (!mo) { var q = g.createRadialGradient(0, -24, 5, 0, -24, 62); q.addColorStop(0, 'rgba(255,224,110,.65)'); q.addColorStop(1, 'rgba(255,224,110,0)'); g.fillStyle = q; g.fillRect(-62, -86, 124, 124); }
    bau(g, 0, 0, 36, 9, 'rgba(50,20,10,.3)');
    g.lineWidth = 3.4; g.strokeStyle = '#4b2415'; g.lineJoin = 'round';
    if (mo) { g.fillStyle = '#7d4a2c'; hop(g, -30, -58, 60, 24, 10); g.fill(); g.stroke(); bau(g, 0, -34, 26, 9, '#ffdf6b'); tron(g, -10, -38, 6, '#ffc83a'); tron(g, 8, -39, 7, '#ffe48a'); }
    g.fillStyle = doc(g, -36, 0, ['#c9773c', '#96502a']); hop(g, -31, -35, 62, 35, 6); g.fill(); g.stroke();
    g.fillStyle = '#ffc83a'; g.fillRect(-23, -35, 8, 35); g.fillRect(15, -35, 8, 35);
    if (!mo) {
      g.save(); g.translate(0, -nay * 0.6); g.fillStyle = doc(g, -58, -32, ['#e69048', '#b96631']); g.beginPath(); g.moveTo(-33, -32); g.quadraticCurveTo(-33, -60, 0, -60); g.quadraticCurveTo(33, -60, 33, -32); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = '#ffd75e'; g.fillRect(-24, -52, 8, 20); g.fillRect(16, -52, 8, 20); g.restore();
    }
    tron(g, 0, -25, 14.5, '#4b2415'); tron(g, 0, -25, 12, mo ? '#57b85a' : '#fff3c9');
    g.fillStyle = mo ? '#fff' : '#6b3413'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '900 18px system-ui,sans-serif'; g.fillText(mo ? '✓' : String(so), 0, -24);
    if (!mo) { sao(g, -30 + (t / 25) % 60, -66 + Math.sin(t / 300) * 5, 6, 'rgba(255,255,255,.9)'); }
    g.restore();
  }
  function cong(g, x, y, co, moRoi, t) {
    var f = co / 100, m = moRoi ? ['#eafff4', '#3fe0b0', '#0d8f86'] : ['#f3e2ff', '#a86bf0', '#4b2b92'];
    g.save(); g.translate(x, y); g.scale(f, f);
    var q = g.createRadialGradient(0, -44, 8, 0, -44, 92); q.addColorStop(0, moRoi ? 'rgba(90,255,200,.6)' : 'rgba(180,110,255,.45)'); q.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = q; g.fillRect(-92, -136, 184, 184);
    bau(g, 0, 0, 48, 11, 'rgba(30,10,40,.35)');
    g.fillStyle = '#5b5670'; g.beginPath(); g.moveTo(-45, 2); g.lineTo(-45, -52); g.quadraticCurveTo(-44, -104, 0, -106); g.quadraticCurveTo(44, -104, 45, -52); g.lineTo(45, 2); g.closePath(); g.fill();
    g.fillStyle = '#8d88a6'; g.beginPath(); g.moveTo(-45, -4); g.lineTo(-45, -54); g.quadraticCurveTo(-44, -106, 0, -108); g.quadraticCurveTo(44, -106, 45, -54); g.lineTo(45, -4); g.closePath(); g.fill();
    g.strokeStyle = '#6e6988'; g.lineWidth = 2.5; for (var i = 0; i < 7; i++) { var a = Math.PI + i * Math.PI / 6; g.beginPath(); g.moveTo(Math.cos(a) * 31, -56 + Math.sin(a) * 36); g.lineTo(Math.cos(a) * 45, -56 + Math.sin(a) * 51); g.stroke(); }
    g.beginPath(); g.moveTo(-31, 0); g.lineTo(-31, -54); g.quadraticCurveTo(-30, -90, 0, -91); g.quadraticCurveTo(30, -90, 31, -54); g.lineTo(31, 0); g.closePath();
    var p = g.createRadialGradient(0, -44, 3, 0, -44, 56); p.addColorStop(0, m[0]); p.addColorStop(0.45, m[1]); p.addColorStop(1, m[2]); g.fillStyle = p; g.fill();
    g.save(); g.clip(); g.translate(0, -44); g.rotate(t / (moRoi ? 700 : 1700)); g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 4; g.lineCap = 'round';
    for (i = 0; i < 3; i++) { g.rotate(TAU / 3); g.beginPath(); g.arc(13, 0, 17, 0.3, 2.3); g.stroke(); g.beginPath(); g.arc(24, 0, 28, 0.6, 1.9); g.stroke(); }
    g.restore();
    bau(g, -38, -84, 13, 8, '#4f9e50', -0.8); bau(g, -44, -66, 10, 7, '#6cbb58', -1.1); bau(g, 38, -88, 12, 8, '#4f9e50', 0.7); bau(g, 45, -28, 9, 6, '#6cbb58', 1.2);
    if (!moRoi) { g.fillStyle = '#ffcf4a'; g.strokeStyle = '#7a4a12'; g.lineWidth = 3; hop(g, -12, -44, 24, 20, 5); g.fill(); g.stroke(); g.beginPath(); g.arc(0, -45, 8, Math.PI, 0); g.stroke(); tron(g, 0, -35, 3, '#7a4a12'); }
    g.restore();
  }
  function qua(g, x, y, co, t, lech) { // quả mọng hồi năng lượng
    var f = co / 100, n = Math.sin(t / 360 + lech) * 4;
    g.save(); g.translate(x, y); g.scale(f, f); bau(g, 0, 0, 15, 5, 'rgba(60,20,20,.26)'); g.translate(0, -10 + n);
    tron(g, 0, -13, 27, 'rgba(255,255,255,.34)');
    g.fillStyle = '#d92f4a'; g.beginPath(); g.moveTo(0, 6); g.bezierCurveTo(-25, -9, -20, -31, 0, -24); g.bezierCurveTo(20, -31, 25, -9, 0, 6); g.fill();
    bau(g, -7, -17, 5, 6, '#ff7d8c', 0.4); for (var i = 0; i < 5; i++) bau(g, [-9, 1, 9, -3, 5][i], [-10, -14, -12, -4, -5][i], 1.4, 2.1, '#ffe59a');
    g.fillStyle = '#4fa548'; for (i = -1; i < 2; i++) { g.save(); g.translate(0, -24); g.rotate(i * 0.9); bau(g, 0, -4, 4, 8, '#4fa548'); g.restore(); }
    g.restore();
  }
  function nenTroi(g, W, H, chuDe, t) { // tranh nền cho trang mở đầu
    var c = CANH[chuDe], r = rng(chuDe * 91 + 5), i;
    g.fillStyle = doc(g, 0, H * 0.75, c.troi); g.fillRect(0, 0, W, H);
    var mx = W * 0.8, my = H * 0.19, q = g.createRadialGradient(mx, my, 10, mx, my, H * 0.42); q.addColorStop(0, 'rgba(255,252,220,.95)'); q.addColorStop(0.16, 'rgba(255,246,190,.55)'); q.addColorStop(1, 'rgba(255,246,200,0)');
    g.fillStyle = q; g.fillRect(0, 0, W, H); tron(g, mx, my, H * 0.062, '#fffbe2');
    for (i = 0; i < 4; i++) { var cx = ((r() * W + t * 0.006 * (i + 1)) % (W + 300)) - 150, cy = H * (0.08 + r() * 0.22), s = H / 700; g.globalAlpha = 0.85; bau(g, cx, cy, 70 * s, 20 * s, '#fff'); tron(g, cx - 22 * s, cy - 14 * s, 26 * s, '#fff'); tron(g, cx + 18 * s, cy - 18 * s, 32 * s, '#fff'); g.globalAlpha = 1; }
    var lop = [[0.56, 0.05, pha(c.tan[1][1], 0.52)], [0.66, 0.06, pha(c.tan[1][1], 0.24)], [0.78, 0.045, c.co[1]]];
    for (i = 0; i < 3; i++) {
      g.fillStyle = lop[i][2]; g.beginPath(); g.moveTo(0, H); for (var x = 0; x <= W + 20; x += 20) g.lineTo(x, H * (lop[i][0] + Math.sin(x / W * (5 + i * 2) + i * 2) * lop[i][1])); g.lineTo(W, H); g.closePath(); g.fill();
      if (i === 2) break;
      var n = Math.ceil(W / (i ? 74 : 46));
      for (var k = 0; k <= n; k++) { var tx = (k + r() * 0.8) * W / n, ty = H * (lop[i][0] + Math.sin(tx / W * (5 + i * 2) + i * 2) * lop[i][1]) + 8; g.save(); g.translate(tx, ty); var z = H / 700 * (i ? 1.1 : 0.62) * (0.8 + r() * 0.5); g.scale(z, z); if (r() < 0.6) cayThong(g, c, r, chuDe === 3); else if (chuDe === 3) cayThong(g, c, r, true); else cayTron(g, c, r); if (!i) { g.restore(); continue; } g.restore(); }
    }
    g.strokeStyle = c.vien; g.lineWidth = H * 0.135; g.lineCap = 'round'; g.beginPath(); g.moveTo(-50, H * 0.895); g.bezierCurveTo(W * 0.3, H * 0.84, W * 0.6, H * 0.94, W + 50, H * 0.875); g.stroke(); g.strokeStyle = c.duong; g.lineWidth = H * 0.118; g.stroke(); g.strokeStyle = c.sang; g.lineWidth = H * 0.07; g.stroke();
    for (i = 0; i < 7; i++) { g.save(); g.translate(W * (i + 0.2 + r() * 0.6) / 7, H * (0.985 + r() * 0.05)); var z2 = H / 700 * 1.15; g.scale(z2, z2); if (i % 3 === 1 && chuDe === 1) nam(g, 0, 0, 1.2, '#e5533d'); else if (i % 3 === 1 && chuDe === 2) bi(g); else buiHoa(g, c, r, chuDe === 3); g.restore(); }
  }

  window.DH = { MAU: MAU, CANH: CANH, rng: rng, canh: canh, thu: thu, dan: dan, ruong: ruong, cong: cong, qua: qua, sao: sao, bau: bau, tron: tron, nenTroi: nenTroi, hop: hop,
    /** Chân dung cáo vào một thẻ canvas. */
    veCao: function (cv, mau, kieu) {
      var g = cv.getContext('2d'), s = Math.min(cv.width / 118, cv.height / 112); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height);
      g.setTransform(s, 0, 0, s, cv.width / 2 + 6 * s, cv.height - 7 * s); DH.bau(g, 0, 0, 30, 7, 'rgba(40,20,20,.22)'); thu(g, (MAU[mau] || MAU[0]).ma, 0, { dung: 1, vui: kieu === 'vui' });
    } };
})();
