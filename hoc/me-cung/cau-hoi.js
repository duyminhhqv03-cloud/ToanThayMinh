/* Mê cung giải mã – câu hỏi Toán Tổng – Tỉ song ngữ (window.MCCau). Mỗi lần chơi số liệu một khác.
 * Câu: {type:'short', ten, en, text, answers:[số], hang, goiY:[chữ], soDo:{dong:[{ten, phan, them}], tong, hoi}, explain, taoLai()}
 * soDo là sơ đồ đoạn thẳng (gợi ý mức 2); them là phần nhiều hơn vẽ thêm ở cuối đoạn.
 */
(function () {
  'use strict';
  function ng(a, b) { return a + Math.floor(Math.random() * (b - a + 1)); }
  function chon(ds) { return ds[ng(0, ds.length - 1)]; }

  function tongTi(vat, tiSo, motPhan, hoi) { // hoi: 0 tìm loại thứ nhất, 1 loại thứ hai, 2 tìm hiệu
    return function () {
      var v = chon(vat), ti = chon(tiSo), a = ti[0], b = ti[1], m = ng(motPhan[0], motPhan[1]), S = (a + b) * m, kq, en, vi, cuoi;
      if (hoi === 2) {
        var n = a < b ? 1 : 0, lon = Math.max(a, b), be = Math.min(a, b);
        kq = (lon - be) * m; en = 'How many more ' + v.en[n] + ' than ' + v.en[1 - n] + ' are there?'; vi = 'Số ' + v.vi[n] + ' nhiều hơn số ' + v.vi[1 - n] + ' bao nhiêu ' + v.dv + '?';
        cuoi = 'Hiệu số phần là ' + lon + ' − ' + be + ' = ' + (lon - be) + '. Đáp số: ' + m + ' × ' + (lon - be) + ' = ' + kq + ' ' + v.dv + '.';
      } else {
        kq = (hoi ? b : a) * m; en = 'How many ' + v.en[hoi] + ' are there?'; vi = 'Có bao nhiêu ' + v.dv + ' ' + v.vi[hoi] + '?';
        cuoi = 'Số ' + v.vi[hoi] + ' là ' + m + ' × ' + (hoi ? b : a) + ' = ' + kq + ' ' + v.dv + '.';
      }
      return { ten: v.ten, en: 'There are ' + S + ' ' + v.en[0] + ' and ' + v.en[1] + ' altogether. The ratio of ' + v.en[0] + ' to ' + v.en[1] + ' is ' + a + ' : ' + b + '. ' + en,
        text: 'Có tất cả ' + S + ' ' + v.dv + ' ' + v.vi[0] + ' và ' + v.vi[1] + '. Tỉ số của số ' + v.vi[0] + ' và số ' + v.vi[1] + ' là ' + a + ' : ' + b + '. ' + vi, kq: kq,
        goiY: 'Coi số ' + v.vi[0] + ' là ' + a + ' phần bằng nhau thì số ' + v.vi[1] + ' là ' + b + ' phần như thế. Cả hai loại có bao nhiêu phần?' + (hoi === 2 ? ' Hai loại hơn kém nhau mấy phần?' : ''),
        soDo: { dong: [{ ten: v.vi[0], phan: a }, { ten: v.vi[1], phan: b }], tong: S + ' ' + v.dv, hoi: hoi },
        explain: 'Tổng số phần bằng nhau là ' + a + ' + ' + b + ' = ' + (a + b) + '. Một phần là ' + S + ' ÷ ' + (a + b) + ' = ' + m + '. ' + cuoi };
    };
  }
  function gapLan(vat, lan, be) {
    return function () {
      var v = chon(vat), k = ng(lan[0], lan[1]), m = ng(be[0], be[1]), S = (k + 1) * m;
      return { ten: v.ten, en: 'There are ' + S + ' ' + v.en[0] + ' and ' + v.en[1] + ' altogether. There are ' + k + ' times as many ' + v.en[0] + ' as ' + v.en[1] + '. How many ' + v.en[0] + ' are there?',
        text: 'Có tất cả ' + S + ' ' + v.dv + ' ' + v.vi[0] + ' và ' + v.vi[1] + '. Số ' + v.vi[0] + ' gấp ' + k + ' lần số ' + v.vi[1] + '. Có bao nhiêu ' + v.dv + ' ' + v.vi[0] + '?', kq: k * m,
        goiY: 'Coi số ' + v.vi[1] + ' là 1 phần thì số ' + v.vi[0] + ' là ' + k + ' phần như thế. Tổng cộng có mấy phần?',
        soDo: { dong: [{ ten: v.vi[0], phan: k }, { ten: v.vi[1], phan: 1 }], tong: S + ' ' + v.dv, hoi: 0 },
        explain: 'Tổng số phần bằng nhau là ' + k + ' + 1 = ' + (k + 1) + '. Một phần là ' + S + ' ÷ ' + (k + 1) + ' = ' + m + '. Số ' + v.vi[0] + ' là ' + m + ' × ' + k + ' = ' + k * m + ' ' + v.dv + '.' };
    };
  }
  function chuNhat(noi, tiSo, phan) {
    return function () {
      var v = chon(noi), ti = chon(tiSo), m = ng(phan[0], phan[1]), w = ti[0] * m, l = ti[1] * m, P = 2 * (w + l);
      return { ten: v.ten, en: 'A rectangular ' + v.en + ' has a perimeter of ' + P + ' m. Its width is ' + ti[0] + '/' + ti[1] + ' of its length. What is its area in square metres?',
        text: 'Một ' + v.vi + ' hình chữ nhật có chu vi ' + P + ' m. Chiều rộng bằng ' + ti[0] + '/' + ti[1] + ' chiều dài. Diện tích ' + v.vi + ' là bao nhiêu mét vuông?', kq: w * l,
        goiY: 'Tổng của chiều dài và chiều rộng bằng nửa chu vi. Con tính nửa chu vi trước nhé.',
        soDo: { dong: [{ ten: 'chiều rộng', phan: ti[0] }, { ten: 'chiều dài', phan: ti[1] }], tong: 'nửa chu vi', hoi: -1 },
        explain: 'Nửa chu vi là ' + P + ' ÷ 2 = ' + P / 2 + ' m. Tổng số phần là ' + ti[0] + ' + ' + ti[1] + ' = ' + (ti[0] + ti[1]) + ', một phần là ' + P / 2 + ' ÷ ' + (ti[0] + ti[1]) + ' = ' + m + ' m. Chiều rộng ' + w + ' m, chiều dài ' + l + ' m. Diện tích là ' + w + ' × ' + l + ' = ' + w * l + ' m².' };
    };
  }
  function botDi(kieu) {
    return function () {
      var k = ng(3, 5), m = ng(kieu ? 18 : 12, kieu ? 34 : 25), d = ng(2, 7) * 2, S = (k + 1) * m + d, kq = k * m + d;
      return { ten: kieu ? 'Kho pha lê' : 'Bí mật cổng đá',
        en: kieu ? 'Two chests hold ' + S + ' crystals altogether. After ' + d + ' crystals are removed from the fuller chest, it holds ' + k + ' times as many as the other chest. How many crystals were in the fuller chest at first?'
          : 'Two numbers add up to ' + S + '. Subtracting ' + d + ' from the larger number makes it ' + k + ' times the smaller one. What was the original larger number?',
        text: kieu ? 'Hai rương có tổng cộng ' + S + ' viên pha lê. Sau khi lấy ra ' + d + ' viên từ rương nhiều hơn, số viên còn lại trong rương đó gấp ' + k + ' lần số viên ở rương kia. Lúc đầu rương nhiều hơn có bao nhiêu viên?'
          : 'Tổng hai số là ' + S + '. Bớt số lớn đi ' + d + ' thì được một số gấp ' + k + ' lần số bé. Tìm số lớn ban đầu.', kq: kq,
        goiY: 'Khi bớt ' + d + ' ở số lớn thì tổng cũng bớt ' + d + '. Tìm tổng mới trước, cuối cùng nhớ cộng trả lại ' + d + '.',
        soDo: { dong: [{ ten: 'số bé', phan: 1 }, { ten: 'số lớn', phan: k, them: String(d) }], tong: String(S), hoi: 1 },
        explain: 'Tổng mới là ' + S + ' − ' + d + ' = ' + (S - d) + '. Tổng số phần là ' + k + ' + 1 = ' + (k + 1) + ', một phần là ' + (S - d) + ' ÷ ' + (k + 1) + ' = ' + m + '. Số lớn ban đầu là ' + m + ' × ' + k + ' + ' + d + ' = ' + kq + '.' };
    };
  }

  var V = {
    qua: { ten: 'Giỏ trái cây', en: ['apples', 'oranges'], vi: ['táo', 'cam'], dv: 'quả' }, qua2: { ten: 'Vườn cây', en: ['mangoes', 'pears'], vi: ['xoài', 'lê'], dv: 'quả' },
    ga: { ten: 'Trang trại', en: ['chickens', 'ducks'], vi: ['gà', 'vịt'], dv: 'con' }, tho: { ten: 'Đồng cỏ', en: ['rabbits', 'goats'], vi: ['thỏ', 'dê'], dv: 'con' },
    but: { ten: 'Hộp bút màu', en: ['red pencils', 'blue pencils'], vi: ['bút đỏ', 'bút xanh'], dv: 'cây' }, bi: { ten: 'Túi bi', en: ['green marbles', 'yellow marbles'], vi: ['bi xanh', 'bi vàng'], dv: 'viên' },
    vit: { ten: 'Bên hồ', en: ['ducks', 'geese'], vi: ['vịt', 'ngỗng'], dv: 'con' }, den: { ten: 'Đèn hội băng', en: ['blue lanterns', 'gold lanterns'], vi: ['đèn xanh', 'đèn vàng'], dv: 'chiếc' }, sao: { ten: 'Kho báu tuyết', en: ['silver stars', 'gold stars'], vi: ['sao bạc', 'sao vàng'], dv: 'ngôi' }
  };
  var DANG = {
    1: [tongTi([V.qua, V.qua2], [[2, 3], [1, 4], [3, 5]], [3, 9], 0), gapLan([V.ga, V.tho], [2, 4], [6, 15]), tongTi([V.but, V.bi], [[3, 4], [2, 5], [4, 5]], [4, 9], 1)],
    2: [tongTi([V.vit, V.ga], [[3, 5], [2, 5], [3, 7]], [15, 36], 2), chuNhat([{ ten: 'Vườn bí ngô', en: 'garden', vi: 'khu vườn' }, { ten: 'Sân chơi', en: 'playground', vi: 'sân chơi' }], [[2, 5], [3, 4], [2, 3]], [4, 9]), botDi(0)],
    3: [tongTi([V.den, V.sao], [[2, 5], [3, 8], [4, 9]], [18, 45], 2), chuNhat([{ ten: 'Sân trượt băng', en: 'ice rink', vi: 'sân trượt băng' }, { ten: 'Quảng trường tuyết', en: 'square', vi: 'quảng trường' }], [[4, 5], [3, 5], [5, 7]], [4, 8]), botDi(1)]
  };
  function dung(f, hang) {
    var c = f();
    return { type: 'short', ten: c.ten, en: c.en, text: c.text, answers: [String(c.kq)], hang: hang, goiY: [c.goiY], soDo: c.soDo, explain: c.explain, taoLai: function () { return dung(f, hang); } };
  }
  window.MCCau = {
    /** 3 câu của một màn. */
    man: function (n) { return DANG[n].map(function (f, i) { return dung(f, i === 1 ? 'chục' : 'đơn vị'); }); },
    /** Bộ n câu cho phòng cả lớp (dữ liệu thuần, gửi được qua Firebase). */
    bo: function (mucDo, n) {
      var ds = [], f = mucDo ? DANG[mucDo] : DANG[1].concat(DANG[2]), co = {};
      for (var i = 0, lan = 0; ds.length < n && lan < 300; lan++) {
        var c = dung(f[i % f.length], 'đơn vị'); if (co[c.text]) continue;
        co[c.text] = 1; i++; delete c.taoLai; delete c.hang; ds.push(c);
      }
      return ds;
    }
  };
})();
