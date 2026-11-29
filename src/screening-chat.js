import messageIcon from 'lucide-static/icons/message-circle.svg?raw';

function findCrops(question, results) {
  const words = new Set(question.split(/[^\p{L}\p{N}]+/u));
  return results.filter(({crop}) =>
    words.has(crop.name.toLowerCase().split(' ')[0]) ||
    question.includes(crop.species.toLowerCase()));
}

function describeScore(result, labels, format) {
  const {crop, score, coverage, verdict, checks} = result;
  const headline = score === null ? crop.name + ' belum memiliki skor.' :
    crop.name + ' mendapat ' + score + '/100 dari faktor yang tersedia. Cakupan data ' + coverage + '%.';
  const factors = checks.map(({label, score, weight, reason}) =>
    label + ' · ' + (score === null ? 'belum diketahui' : format(score, 4) + ' × ' + weight) + ' · ' + reason);
  const points = checks.reduce((sum, check) => sum + (check.score ?? 0) * check.weight, 0);
  return [
    headline + ' Status: ' + labels[verdict] + '.',
    ...factors,
    ...(coverage ? ['Rumus skor: ' + format(points, 4) + ' ÷ ' + coverage + ' × 100, lalu dibulatkan.'] : []),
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

export function createScreeningChat(labels, format) {
  const panel = document.getElementById('screening-chat');
  const log = document.getElementById('chat-messages');
  const form = document.getElementById('chat-form');
  const input = document.getElementById('chat-question');
  document.getElementById('chat-icon').innerHTML = messageIcon;
  let report, activeCrop;

  function appendMessage(role, paragraphs) {
    const bubble = document.createElement('div');
    bubble.className = 'chat-message ' + role;
    const name = document.createElement('strong');
    name.textContent = role === 'user' ? 'Kamu' : 'Asisten screening';
    bubble.append(name);
    for (const paragraph of paragraphs) {
      const text = document.createElement('p');
      text.textContent = paragraph;
      bubble.append(text);
    }
    log.append(bubble);
    log.scrollTop = log.scrollHeight;
  }

  function replyTo(text) {
    const query = text.toLowerCase();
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
      return describeScore(activeCrop, labels, format);
    }
    if (/skor|kenapa|nilai|faktor|hitung/.test(query)) return [
      'Skor dihitung dari jumlah kontribusi faktor, dibagi jumlah bobot faktor yang punya data, lalu dikali 100.',
      'Sebut nama tanaman yang muncul di hasil, misalnya “Kenapa skor ' + results[0].crop.name + ' segitu?”',
    ];
    return ['Aku bisa bantu jelasin kandidat, skor tanaman, faktor pembatas, data yang kurang, atau sumber cuaca dari hasil screening ini.'];
  }

  function ask(question, crop) {
    if (!report || !question.trim()) return;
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
  for (const button of panel.querySelectorAll('.chat-prompts button')) {
    button.addEventListener('click', () => {
      activeCrop = undefined;
      ask(button.textContent);
    });
  }

  return {
    setReport(nextReport) {
      report = nextReport;
      activeCrop = undefined;
      log.replaceChildren();
      input.value = '';
      panel.open = false;
      if (report) appendMessage('assistant', ['Mau bahas tanaman apa? Aku bisa jelasin skor, data yang kurang, atau sumber cuaca dari analisis ini.']);
    },
    askAbout(id) {
      const crop = report?.results.find(result => result.crop.id === id);
      if (!crop) return;
      panel.open = true;
      ask('Kenapa skor ' + crop.crop.name + ' segitu?', crop);
      input.focus();
    },
  };
}
