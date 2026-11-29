import messageIcon from 'lucide-static/icons/message-circle.svg?raw';
import './screening-chat.css';
import {factorChecklist, labels, scoreBar, scoreCalculation} from './screening-score.js';

const storageKey = 'automotion:screening-chat:v1';
const format = (value, digits = 1) => value.toLocaleString('id-ID', {maximumFractionDigits: digits});
const appGuide = 'Aku bisa bantu menemukan menu dan menjelaskan hasil screening setelah kamu menjalankan Analisis tanaman.';

function limitedReport(report) {
  const {calculation, field, version, coverage, landType, weather} = report.verification;
  const {status, provider, model, start, end, resolution} = weather;
  return {
    modelVersion: report.modelVersion, createdAt: report.createdAt,
    cropClimate: {temperature: report.cropClimate.temperature},
    verification: {calculation, field, version, coverage, landType, weather: {status, provider, model, start, end, resolution}},
    results: report.results.map(({crop, score, coverage, verdict, checks, blocks, risks, missing}) => ({
      crop: {id:crop.id, name:crop.name, species:crop.species, tempLimit:crop.tempLimit, phLimit:crop.phLimit}, score, coverage, verdict, checks, blocks, risks, missing,
    })),
  };
}

function findCrops(question, results) {
  const words = new Set(question.split(/[^\p{L}\p{N}]+/u));
  return results.filter(({crop}) =>
    words.has(crop.name.toLowerCase().split(' ')[0]) ||
    question.includes(crop.species.toLowerCase()));
}

function describeScore(result) {
  const {crop, score, coverage, verdict} = result;
  const heading = document.createElement('div');
  heading.className = 'chat-score-heading';
  const title = document.createElement('strong');
  title.textContent = crop.name;
  const value = document.createElement('span');
  value.textContent = score === null ? 'Belum ada skor' : score + '/100';
  heading.append(title, value);

  const context = document.createElement('p');
  context.className = 'ls-note';
  context.textContent = 'Cakupan data ' + coverage + '% · ' + labels[verdict];
  return [
    heading,
    ...(score === null ? [] : [scoreBar(score, 'Skor keseluruhan ' + crop.name)]),
    context,
    factorChecklist(result),
    scoreCalculation(result),
    ...result.blocks,
  ];
}

function describeWeather({verification, cropClimate}, format) {
  const {weather, coverage, landType} = verification;
  const temperature = Number.isFinite(cropClimate.temperature) ? format(cropClimate.temperature) + ' °C' : 'belum tersedia';
  const basis = landType === 'greenhouse' ? 'Suhu dalam greenhouse untuk skor: ' + temperature + ' (input pengguna).' :
    'Suhu luar yang masuk skor: ' + temperature + '.';
  if (weather.status === 'not-requested') return ['Historis cloud tidak diminta pada analisis ini.', basis];
  const source = weather.provider + ' ' + weather.model + ' · ' + weather.start + ' sampai ' + weather.end +
    ' · resolusi grid ' + weather.resolution + '.';
  if (!coverage) return [source, 'Data historis tidak tersedia atau gagal validasi.', basis];
  return [source, 'Hari valid: suhu ' + coverage.temperature.days + '/' + coverage.temperature.expected +
    ', hujan ' + coverage.rain.days + '/' + coverage.rain.expected + '.', basis];
}

export function createScreeningChat({standalone = false} = {}) {
  const emptyMessage = standalone ? 'Klik Analisis tanaman untuk mulai. Setelah itu aku bisa menjelaskan skor dan faktor pembatasnya.' : appGuide;
  const launcher = document.createElement('button');
  launcher.type = 'button';
  launcher.className = 'chat-launcher';
  launcher.setAttribute('aria-haspopup', 'dialog');
  launcher.setAttribute('aria-controls', 'screening-chat');
  launcher.innerHTML = '<span aria-hidden="true">' + messageIcon + '</span> Chat';
  const panel = document.createElement('dialog');
  panel.id = 'screening-chat';
  panel.className = 'screening-chat';
  panel.setAttribute('aria-labelledby', 'chat-title');
  panel.innerHTML = `
    <div class="screening-chat-content">
      <div class="chat-heading">
        <div><h2 id="chat-title">Asisten Automotion</h2><p id="chat-context"></p></div>
        <form method="dialog"><button type="submit" class="chat-close" aria-label="Tutup chat">×</button></form>
      </div>
      <div id="chat-messages" role="log" aria-label="Percakapan"></div>
      <a id="chat-link" href="./index.html">Masuk</a>
      <div class="chat-prompts" role="group" aria-label="Contoh pertanyaan"></div>
      <form id="chat-form">
        <input id="chat-question" type="text" aria-label="Pertanyaan" placeholder="Ketik pertanyaan" maxlength="250" required>
        <button type="submit">Kirim</button>
      </form>
    </div>`;
  document.body.append(launcher, panel);
  const log = panel.querySelector('#chat-messages');
  const form = panel.querySelector('#chat-form');
  const input = panel.querySelector('#chat-question');
  const context = panel.querySelector('#chat-context');
  const link = panel.querySelector('#chat-link');
  const prompts = panel.querySelector('.chat-prompts');
  let report, activeCrop, scope, landName;
  const currentPage = location.pathname.split('/').at(-1) || 'index.html';

  function open() {
    if (!panel.open) panel.showModal();
    if (matchMedia('(pointer: fine)').matches) input.focus();
    log.scrollTop = log.scrollHeight;
  }

  launcher.addEventListener('click', open);

  function updateChat() {
    activeCrop = undefined;
    log.replaceChildren();
    input.value = '';
    context.textContent = report ? 'Hasil terakhir · ' + landName + ' · ' +
      new Date(report.createdAt).toLocaleString('id-ID', {dateStyle: 'short', timeStyle: 'short'}) : 'Panduan aplikasi';
    const onRecommendation = currentPage === 'recommendation.html';
    link.hidden = standalone || (onRecommendation && Boolean(scope));
    link.href = !scope ? './index.html' : report ? './recommendation.html' : './scan.html';
    link.textContent = !scope ? 'Masuk atau lanjut sebagai tamu' : report ? 'Buka rekomendasi tanaman' : 'Buka Scan lahan';
    const examples = report ? ['Kandidat teratas apa?', 'Data apa yang kurang?', 'Dari mana data cuaca?'] :
      standalone ? ['Cara analisis tanaman?'] : ['Cara scan lahan?', 'Cara analisis tanaman?', 'Di mana layout?'];
    prompts.replaceChildren(...examples.map(question => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = question;
      button.addEventListener('click', () => {
        activeCrop = undefined;
        ask(question);
      });
      return button;
    }));
    appendMessage('assistant', [report ? 'Mau bahas skor, data yang kurang, atau sumber cuaca dari hasil ini?' : emptyMessage]);
  }

  function appendMessage(role, paragraphs) {
    const bubble = document.createElement('div');
    bubble.className = 'chat-message ' + role;
    const name = document.createElement('strong');
    name.textContent = role === 'user' ? 'Kamu' : 'Asisten screening';
    bubble.append(name);
    for (const paragraph of paragraphs) {
      if (typeof paragraph === 'string') {
        const text = document.createElement('p');
        text.textContent = paragraph;
        bubble.append(text);
      } else {
        bubble.append(paragraph);
      }
    }
    log.append(bubble);
    if (bubble.offsetHeight > log.clientHeight) {
      log.scrollTop += bubble.getBoundingClientRect().top - log.getBoundingClientRect().top;
    } else {
      log.scrollTop = log.scrollHeight;
    }
  }

  function replyTo(text) {
    const query = text.toLowerCase();
    if (standalone && /cara.*analisis|cara.*rekomendasi|cara.*scan|ukur lahan|layout|patok/.test(query)) return [
      'Pilih contoh uji atau isi kondisi budidaya, lalu klik Analisis tanaman. Buka Rincian skor atau tanya soal tanaman di chat.',
    ];
    if (/cara.*scan|patok|ukur lahan/.test(query)) return [
      'Buka Scan lahan. Rekam patok GPS berurutan mengelilingi batas lahan, lalu simpan profil.',
    ];
    if (/layout|desain|simulasi/.test(query) && /cara|mana|buka|simpan/.test(query)) return [
      'Pilih Layout di menu atas untuk membuka rancangan tersimpan atau membuat layout baru.',
    ];
    if (/cara.*analisis|cara.*rekomendasi/.test(query)) return [
      'Simpan profil di Scan lahan, lanjut ke Analisis iklim lalu Rekomendasi tanaman. Isi kondisi budidaya dan klik Analisis tanaman.',
    ];
    if (!report) return [emptyMessage, 'Pertanyaan tentang skor dan cuaca bisa dijawab setelah hasil screening tersedia.'];
    const mentioned = findCrops(query, report.results);
    if (mentioned.length > 1) return ['Sebut satu tanaman per pertanyaan untuk melihat rincian skornya.'];
    if (mentioned.length) activeCrop = mentioned[0];
    const {results, verification} = report;

    if (/cuaca|iklim|era5|open.?meteo/.test(query)) return describeWeather(report, format);
    if (/kurang|belum ada|belum lengkap|data apa|cakupan/.test(query)) {
      const missing = activeCrop?.missing ?? [...new Set(results.flatMap(result => result.missing))];
      const context = activeCrop ? 'Untuk ' + activeCrop.crop.name + ', data' : 'Data';
      return missing.length ? [context + ' yang belum diketahui: ' + missing.join(', ') + '.'] :
        ['Semua faktor penilaian punya input. Validasi lapangan masih diperlukan.'];
    }
    if (/valid|audit|terpercaya|versi|sumber|rujukan/.test(query)) return [
      'Pemeriksaan hitungan lulus dengan metode ' + verification.version + ' dan profil ' + report.modelVersion + '.',
      'Ambang dan bobot masih asumsi prototipe. Hasil belum divalidasi di lapangan. Rujukan tersedia di Cek perhitungan.',
    ];
    if (/teratas|terbaik|paling cocok|kandidat/.test(query) && !mentioned.length) {
      const candidates = results.filter(result => result.verdict === 'candidate').slice(0, 3);
      if (!candidates.length) return ['Belum ada yang berstatus Kandidat awal pada analisis ini. Cek data yang kurang atau faktor pembatas tiap tanaman.'];
      return ['Kandidat awal teratas: ' + candidates.map(({crop, score}) => crop.name + ' (' + score + '/100)').join(', ') + '.'];
    }
    if (activeCrop && (mentioned.length || /skor|kenapa|nilai|faktor|pembatas|hitung|risiko/.test(query))) {
      if (/risiko|pembatas/.test(query)) {
        const concerns = [...activeCrop.blocks, ...activeCrop.risks];
        return concerns.length ? [activeCrop.crop.name + ' punya catatan berikut.', ...concerns] :
          ['Screening ' + activeCrop.crop.name + ' tidak mencatat faktor pembatas atau risiko tambahan.'];
      }
      return describeScore(activeCrop);
    }
    if (/skor|kenapa|nilai|faktor|hitung/.test(query)) return [
      'Skor dihitung dari jumlah kontribusi faktor, dibagi jumlah bobot faktor yang punya data, lalu dikali 100.',
      'Sebut nama tanaman yang muncul di hasil, misalnya “Kenapa skor ' + results[0].crop.name + ' segitu?”',
    ];
    return ['Aku bisa bantu jelasin kandidat, skor tanaman, faktor pembatas, data yang kurang, atau sumber cuaca dari hasil screening ini.'];
  }

  function ask(question, crop) {
    if (!question.trim()) return;
    if (crop) activeCrop = crop;
    appendMessage('user', [question]);
    appendMessage('assistant', replyTo(question));
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    ask(input.value.trim());
    input.value = '';
    input.focus();
  });
  updateChat();
  return {
    setAccount(account) {
      const next = account ? (account.mode === 'guest' ? 'guest' : account.mode + ':' + account.uid) : null;
      try {
        const cached = JSON.parse(sessionStorage.getItem(storageKey));
        if (cached?.scope === next && next && cached.report?.createdAt === report?.createdAt && next === scope) return;
        scope = next;
        report = next && cached?.scope === next ? cached.report : undefined;
        landName = report ? cached.landName : undefined;
        if (cached && cached.scope !== next) sessionStorage.removeItem(storageKey);
      } catch {
        if (next === scope) return;
        scope = next;
        report = undefined;
      }
      updateChat();
    },
    setReport(nextReport, name) {
      report = limitedReport(nextReport);
      landName = name;
      if (scope) {
        try { sessionStorage.setItem(storageKey, JSON.stringify({scope, report, landName})); }
        catch { /* The latest result is still available on this page. */ }
      }
      updateChat();
    },
    askAbout(id) {
      const crop = report?.results.find(result => result.crop.id === id);
      if (!crop) return;
      open();
      ask('Kenapa skor ' + crop.crop.name + ' segitu?', crop);
    },
  };
}
