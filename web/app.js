// BookToVideo — Nano Banana Editorial 5-Step Flow Engine

(function () {
  const DATA = window.BOOK_TO_VIDEO_DATA;

  const STYLES = {
    watercolor: { label: '따뜻한 수채화 동화', vintage: false },
    comic: { label: '한국 전래동화 만화', vintage: false },
    vintage: { label: '시적인 노을 필름', vintage: true }
  };

  const MOODS = {
    calm: { label: '잔잔한 심야 라디오', rate: 0.9 },
    fun: { label: '유쾌한 전래 예능', rate: 1.08 },
    cinema: { label: '뭉클한 영화 예고편', rate: 0.94 }
  };

  const VOICES = {
    single: '내레이션 1명',
    multi: '멀티 보이스'
  };

  const LENGTHS = {
    short: { label: '3~4분 요약', spec: '720p · 16:9 · 3:45' },
    long: { label: '8~10분 풀버전', spec: '720p · 16:9 · 9:20' }
  };

  const state = {
    liveServer: false,
    book: 'sonagi',
    photos: [],
    style: 'watercolor',
    mood: 'calm',
    voice: 'single',
    length: 'short',
    versions: [
      { num: 1, book: 'sonagi', style: 'watercolor', mood: 'calm', voice: 'single', length: 'short', note: '' }
    ],
    activeVer: 0,
    activeStep: 1,
    generatedOnce: false,
    uploaded: false,
    generating: false,
    // Player
    sceneIdx: 0,
    lineIdx: 0,
    playing: false,
    voiceOn: true,
    timerId: null
  };

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  let toastTimer = null;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('is-visible'), 2200);
  }

  function curVer() {
    return state.versions[state.activeVer] || state.versions[0];
  }

  function renderStepper() {
    const doneMap = [
      true,
      true,
      Boolean($('#video-note').value.trim() || state.generatedOnce),
      state.generatedOnce,
      state.uploaded
    ];

    for (let i = 1; i <= 5; i++) {
      const node = $(`#node-${i}`);
      const num = $(`#num-${i}`);
      const isUploadedStep5 = i === 5 && state.uploaded;
      const isActive = i === state.activeStep && !isUploadedStep5;
      const isDone = isUploadedStep5 || (!isActive && doneMap[i - 1] && (i <= 2 || state.generatedOnce || state.uploaded));
      node.classList.toggle('is-active', isActive);
      node.classList.toggle('is-done', isDone);
      num.textContent = isDone ? '✓' : String(i);
    }
  }

  function renderSummary() {
    const w = DATA.works[state.book];
    const src = state.photos.length ? `촬영/업로드 사진 ${state.photos.length}장` : `${w.title} (${w.ocrPages}p)`;
    $('#badge-s2').textContent = STYLES[state.style].label;
    $('#badge-s3').textContent = MOODS[state.mood].label;
    $('#composer-summary').textContent = `${src} · ${STYLES[state.style].label} · ${VOICES[state.voice]} · ${LENGTHS[state.length].label}`;
  }

  // ==========================================
  // STEP 1: PHOTO CAPTURE / UPLOAD & BOOK PICK
  // ==========================================
  async function handleFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;

    for (const file of files) {
      const url = file.type.startsWith('image/') ? URL.createObjectURL(file) : null;
      state.photos.push({ name: file.name, url });
      if (state.liveServer) {
        try {
          const base64 = await new Promise((resolve, reject) => {
            const r = new FileReader();
            r.onload = () => resolve(String(r.result).split(',')[1] || '');
            r.onerror = reject;
            r.readAsDataURL(file);
          });
          await fetch('/api/upload-raw', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filename: file.name, base64 })
          });
        } catch {}
      }
    }

    $('#photo-strip').innerHTML = state.photos
      .map((p) => `<span class="photo-chip">${p.url ? `<img src="${p.url}" alt="${p.name}" />` : '📄'}<span>${p.name}</span></span>`)
      .join('');
    $('#badge-s1').textContent = `✓ 사진 ${state.photos.length}장 업로드됨`;
    state.activeStep = 2;
    renderSummary();
    renderStepper();
    toast(`파일 ${files.length}장을 가져왔어요! 이제 비주얼 스타일을 골라 주세요.`);
  }

  function selectBook(id) {
    stopTv();
    state.book = id;
    $$('[data-book]').forEach((b) => b.classList.toggle('is-selected', b.dataset.book === id));

    const w = DATA.works[id];
    $('#badge-s1').textContent = state.photos.length ? `✓ 사진 ${state.photos.length}장 업로드됨` : `${w.title} ${w.ocrPages}쪽 준비됨`;

    if (id === 'sonagi') {
      selectStyle('watercolor', false);
      selectChip('mood', 'calm');
      selectChip('voice', 'single');
    } else {
      selectStyle('comic', false);
      selectChip('mood', 'fun');
      selectChip('voice', 'multi');
    }

    state.versions = [
      { num: 1, book: id, style: state.style, mood: state.mood, voice: state.voice, length: state.length, note: '' }
    ];
    state.activeVer = 0;
    state.sceneIdx = 0;
    state.lineIdx = 0;
    state.uploaded = false;
    resetUploadUI();
    renderSummary();
    renderVersions();
    renderTv();
    syncPublish();
    renderStepper();
  }

  // ==========================================
  // STEP 2 & 3: STYLE & MOOD CHIPS
  // ==========================================
  function selectStyle(style, notify = true) {
    state.style = style;
    $$('[data-style]').forEach((c) => c.classList.toggle('is-selected', c.dataset.style === style));
    renderSummary();
    if (notify) {
      state.activeStep = 3;
      renderStepper();
      toast(`스타일 선택: ${STYLES[style].label}`);
    }
  }

  function selectChip(group, val) {
    if (group === 'mood') state.mood = val;
    if (group === 'voice') state.voice = val;
    if (group === 'length') state.length = val;
    $$(`[data-group="${group}"]`).forEach((b) => b.classList.toggle('is-selected', b.dataset.val === val));
    renderSummary();
  }

  function startMic() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      toast('이 브라우저는 음성 입력을 지원하지 않아요. 직접 적어 주세요!');
      $('#video-note').focus();
      return;
    }
    const rec = new SR();
    rec.lang = 'ko-KR';
    const labelSpan = $('#btn-mic span');
    labelSpan.textContent = '듣는 중...';
    rec.onresult = (e) => {
      const said = e.results[0][0].transcript;
      const cur = $('#video-note').value.trim();
      $('#video-note').value = cur ? `${cur} ${said}` : said;
      toast('음성으로 말씀하신 느낌을 입력했어요!');
    };
    rec.onend = () => { labelSpan.textContent = '음성 입력'; };
    rec.start();
  }

  // ==========================================
  // STEP 4: GENERATE & RE-RUN VERSIONS
  // ==========================================
  async function generateVideo(tweakText = '') {
    if (state.generating) return;
    stopTv();
    state.generating = true;
    state.uploaded = false;
    resetUploadUI();

    if (tweakText.trim()) {
      const prev = $('#video-note').value.trim();
      $('#video-note').value = prev ? `${prev}\n[수정 요청] ${tweakText.trim()}` : tweakText.trim();
      $('#tweak-input').value = '';
    }

    const nextNum = state.generatedOnce ? state.versions.length + 1 : 1;
    state.activeStep = 4;
    renderStepper();

    $('#btn-generate').disabled = true;
    $('#btn-rerun').disabled = true;
    $('#gen-progress').classList.add('is-visible');
    $('#step-4').scrollIntoView({ behavior: 'smooth', block: 'start' });

    if (state.liveServer) {
      fetch('/api/save-preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          book: state.book,
          artStyle: STYLES[state.style].label,
          artNote: $('#art-note').value.trim(),
          videoMood: MOODS[state.mood].label,
          voiceMode: VOICES[state.voice],
          lengthMode: LENGTHS[state.length].label,
          videoNote: $('#video-note').value.trim(),
          version: nextNum
        })
      }).catch(() => {});
    }

    const stages = [
      [28, '1/4 · 책 내용 분석 및 스토리 정리 중...'],
      [58, `2/4 · "${STYLES[state.style].label}" 일러스트 장면 구성 중...`],
      [84, `3/4 · "${MOODS[state.mood].label}" 목소리와 자막 입히는 중...`],
      [100, `4/4 · 결과물 v${nextNum} 완성!`]
    ];

    for (const [pct, msg] of stages) {
      $('#prog-fill').style.width = `${pct}%`;
      $('#prog-msg').textContent = msg;
      await sleep(420);
    }

    const newVer = {
      num: nextNum,
      book: state.book,
      style: state.style,
      mood: state.mood,
      voice: state.voice,
      length: state.length,
      note: tweakText.trim()
    };

    if (!state.generatedOnce) {
      state.versions = [newVer];
      state.generatedOnce = true;
    } else {
      state.versions.push(newVer);
    }
    state.activeVer = state.versions.length - 1;
    state.sceneIdx = 0;
    state.lineIdx = 0;
    state.generating = false;

    $('#btn-generate').disabled = false;
    $('#btn-rerun').disabled = false;
    $('#badge-s4').textContent = `✓ v${nextNum} 생성 완료`;
    $('#badge-s4').className = 'pill-sage';

    renderVersions();
    renderTv();
    syncPublish();
    state.activeStep = 5;
    renderStepper();
    toast(`결과물 v${nextNum} 완성! 재생해 보거나 마음에 들면 바로 유튜브에 올려 보세요.`);
  }

  function renderVersions() {
    const total = state.versions.length;
    $('#ver-stack').innerHTML = state.versions
      .slice()
      .reverse()
      .map((v) => {
        const realIdx = state.versions.indexOf(v);
        const isLatest = realIdx === total - 1;
        const active = realIdx === state.activeVer;
        return `<button type="button" class="ver-pill${active ? ' is-active' : ''}" data-ver="${realIdx}">v${v.num}${isLatest && state.generatedOnce ? ' (최신)' : ''}</button>`;
      })
      .join('');

    $$('[data-ver]').forEach((b) => {
      b.addEventListener('click', () => {
        stopTv();
        state.activeVer = Number(b.dataset.ver);
        renderVersions();
        renderTv();
        syncPublish();
      });
    });
  }

  function renderTv() {
    const v = curVer();
    const w = DATA.works[v.book];
    const sc = w.scenes[state.sceneIdx];
    const l = sc.lines[state.lineIdx] || sc.lines[0];

    const img = $('#tv-img');
    img.src = v.style === 'vintage' && state.sceneIdx === 0 ? 'assets/style_vintage_film.jpg' : sc.image;
    img.className = `cinema-img${STYLES[v.style].vintage ? ' is-vintage' : ''}`;
    $('#spec-pill').textContent = LENGTHS[v.length].spec;
    $('#tv-sub').textContent = l.speaker !== '내레이션' ? `[${l.speaker}] ${l.text}` : l.text;

    const totalLines = w.scenes.reduce((s, x) => s + x.lines.length, 0);
    let cur = state.lineIdx + 1;
    for (let i = 0; i < state.sceneIdx; i++) cur += w.scenes[i].lines.length;
    $('#scrubber-fill').style.width = `${Math.round((cur / totalLines) * 100)}%`;
    $('#cinema-time').textContent = `장면 ${state.sceneIdx + 1} / ${w.scenes.length}`;
  }

  function stopTv() {
    state.playing = false;
    clearTimeout(state.timerId);
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    $('#tv-play').textContent = '▶';
  }

  function nextLine() {
    if (!state.playing) return;
    const w = DATA.works[curVer().book];
    const sc = w.scenes[state.sceneIdx];
    if (state.lineIdx + 1 < sc.lines.length) {
      state.lineIdx += 1;
      renderTv();
      playLine();
    } else if (state.sceneIdx + 1 < w.scenes.length) {
      state.sceneIdx += 1;
      state.lineIdx = 0;
      renderTv();
      playLine();
    } else {
      stopTv();
      toast('결과물 재생이 끝났어요! 아래에서 바로 유튜브에 올릴 수 있습니다.');
    }
  }

  function playLine() {
    clearTimeout(state.timerId);
    const v = curVer();
    const l = DATA.works[v.book].scenes[state.sceneIdx].lines[state.lineIdx];
    const rate = MOODS[v.mood].rate;
    const fallbackMs = Math.max(2400, Math.round((l.text.length / (5.2 * rate)) * 1000) + 700);

    if (state.voiceOn && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(l.text);
      u.lang = 'ko-KR';
      u.rate = rate;
      let done = false;
      const fin = () => {
        if (!done && state.playing) {
          done = true;
          clearTimeout(state.timerId);
          state.timerId = setTimeout(nextLine, 450);
        }
      };
      u.onend = fin;
      u.onerror = () => { if (!done && state.playing) state.timerId = setTimeout(nextLine, fallbackMs); };
      state.timerId = setTimeout(fin, fallbackMs + 4000);
      window.speechSynthesis.speak(u);
    } else {
      state.timerId = setTimeout(nextLine, fallbackMs);
    }
  }

  // ==========================================
  // STEP 5: REVIEW & YOUTUBE PUBLISH OK
  // ==========================================
  function syncPublish() {
    const v = curVer();
    const w = DATA.works[v.book];
    const thumb = $('#yt-thumb');
    thumb.src = v.style === 'vintage' ? 'assets/style_vintage_film.jpg' : w.scenes[0].image;
    $('#yt-title').value = `${w.title} ${LENGTHS[v.length].label} | ${STYLES[v.style].label}`;
    $('#confirm-q').textContent = `이 결과물(v${v.num})을 유튜브 채널에 바로 게시하시겠습니까?`;
  }

  function resetUploadUI() {
    $('#confirm-box').style.display = 'flex';
    $('#done-box').classList.remove('is-visible');
    $('#badge-s5').textContent = '최종 승인 대기';
    $('#badge-s5').className = 'pill-soft';
  }

  async function publishYoutube() {
    const btn = $('#btn-ok-yt');
    btn.disabled = true;
    btn.querySelector('span').textContent = '업로드 중...';

    const privacy = $('#yt-privacy').value;
    const privLabel = privacy === 'private' ? '비공개 · 안전 확인 후 공개' : privacy === 'unlisted' ? '일부공개' : '전체 공개';
    const title = $('#yt-title').value.trim();

    let detail = '내 PC에서 start_studio.bat 실행 시 실제 유튜브 채널로 바로 업로드됩니다.';
    if (state.liveServer) {
      try {
        const res = await fetch('/api/upload-youtube', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ book: state.book, title, description: DATA.works[state.book].youtubeDesc, privacy })
        });
        const data = await res.json();
        detail = data.message || (data.mode === 'dry_run' ? 'YouTube OAuth 설정 전이라 안전한 사전 검증(dry-run)으로 완료되었습니다.' : 'YouTube Data API로 업로드가 시작되었습니다.');
      } catch {}
    } else {
      await sleep(750);
    }

    state.uploaded = true;
    btn.disabled = false;
    btn.querySelector('span').textContent = 'OK · 유튜브에 업로드';
    $('#confirm-box').style.display = 'none';
    $('#done-box').classList.add('is-visible');
    $('#done-title').textContent = `✓ 유튜브 업로드 완료! (${privLabel})`;
    $('#done-desc').textContent = `"${title}" — ${detail}`;
    $('#badge-s5').textContent = '✓ 업로드 완료';
    $('#badge-s5').className = 'pill-sage';
    renderStepper();
    toast('유튜브 업로드가 완료되었습니다!');
  }

  async function detectServer() {
    try {
      const r = await fetch('/api/status', { cache: 'no-store' });
      if (r.ok) {
        state.liveServer = true;
        $('#conn-badge').textContent = 'LIVE · 내 PC';
      }
    } catch {}
  }

  // ==========================================
  // EVENTS
  // ==========================================
  $$('[data-go]').forEach((b) => b.addEventListener('click', () => {
    const id = b.dataset.go;
    state.activeStep = Number(id.replace('step-', ''));
    renderStepper();
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));

  $('#btn-top-create').addEventListener('click', () => generateVideo(''));
  $('#btn-reset').addEventListener('click', () => {
    state.photos = [];
    $('#photo-strip').innerHTML = '';
    $('#art-note').value = '';
    $('#video-note').value = '';
    $('#tweak-input').value = '';
    $('#gen-progress').classList.remove('is-visible');
    state.generatedOnce = false;
    state.activeStep = 1;
    selectBook('sonagi');
    $('#step-1').scrollIntoView({ behavior: 'smooth' });
    toast('처음 상태로 초기화했어요.');
  });

  // Step 1
  $('#btn-camera').addEventListener('click', () => $('#input-camera').click());
  $('#input-camera').addEventListener('change', (e) => handleFiles(e.target.files));
  const dropBox = $('#drop-box');
  dropBox.addEventListener('click', () => $('#input-files').click());
  dropBox.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#input-files').click(); } });
  $('#input-files').addEventListener('change', (e) => handleFiles(e.target.files));
  dropBox.addEventListener('dragover', (e) => { e.preventDefault(); dropBox.classList.add('is-dragover'); });
  dropBox.addEventListener('dragleave', () => dropBox.classList.remove('is-dragover'));
  dropBox.addEventListener('drop', (e) => { e.preventDefault(); dropBox.classList.remove('is-dragover'); handleFiles(e.dataTransfer.files); });
  $$('[data-book]').forEach((b) => b.addEventListener('click', () => selectBook(b.dataset.book)));

  // Step 2
  $$('[data-style]').forEach((c) => c.addEventListener('click', () => selectStyle(c.dataset.style)));

  // Step 3
  $$('.vibe-chip').forEach((b) => b.addEventListener('click', () => selectChip(b.dataset.group, b.dataset.val)));
  $('#btn-mic').addEventListener('click', startMic);
  $('#btn-generate').addEventListener('click', () => generateVideo(''));

  // Step 4
  $$('[data-tweak]').forEach((b) => b.addEventListener('click', () => {
    $('#tweak-input').value = b.dataset.tweak;
    generateVideo(b.dataset.tweak);
  }));
  $('#btn-rerun').addEventListener('click', () => generateVideo($('#tweak-input').value || '느낌 살짝 다듬어서 다시 생성'));

  $('#tv-play').addEventListener('click', () => {
    if (state.playing) { stopTv(); return; }
    state.playing = true;
    $('#tv-play').textContent = '⏸';
    playLine();
  });
  $('#tv-prev').addEventListener('click', () => {
    const w = DATA.works[curVer().book]; stopTv();
    if (state.lineIdx > 0) state.lineIdx--;
    else if (state.sceneIdx > 0) { state.sceneIdx--; state.lineIdx = w.scenes[state.sceneIdx].lines.length - 1; }
    renderTv();
  });
  $('#tv-next').addEventListener('click', () => {
    const w = DATA.works[curVer().book]; stopTv();
    if (state.lineIdx + 1 < w.scenes[state.sceneIdx].lines.length) state.lineIdx++;
    else if (state.sceneIdx + 1 < w.scenes.length) { state.sceneIdx++; state.lineIdx = 0; }
    renderTv();
  });
  $('#tv-voice').addEventListener('click', (e) => {
    state.voiceOn = !state.voiceOn;
    e.currentTarget.textContent = state.voiceOn ? '🔊' : '🔇';
    if (!state.voiceOn && 'speechSynthesis' in window) window.speechSynthesis.cancel();
  });

  // Step 5
  $('#btn-cancel-yt').addEventListener('click', () => {
    $('#step-4').scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('#tweak-input').focus();
    toast('수정할 내용을 적고 다시 돌려보세요!');
  });
  $('#btn-ok-yt').addEventListener('click', publishYoutube);
  $('#btn-another').addEventListener('click', () => $('#btn-reset').click());

  selectBook('sonagi');
  detectServer();
})();
