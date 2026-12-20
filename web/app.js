// BookToVideo — Nano Banana Editorial 5-Step Flow Engine (Gemini 2.5 AI TTS Player)

(function () {
  const DATA = window.BOOK_TO_VIDEO_DATA;

  const STYLES = {
    photoreal: { label: '35mm 실사 영화 (Nano Banana)', vintage: false, photoreal: true },
    watercolor: { label: '따뜻한 수채화 동화', vintage: false, photoreal: false },
    comic: { label: '한국 전래동화 만화', vintage: false, photoreal: false },
    vintage: { label: '시적인 노을 필름', vintage: true, photoreal: false }
  };

  const MOODS = {
    calm: { label: '잔잔한 심야 라디오', rate: 0.96 },
    fun: { label: '유쾌한 전래 예능', rate: 1.04 },
    cinema: { label: '뭉클한 영화 예고편', rate: 0.98 }
  };

  const VOICES = {
    single: '내레이션 1명',
    multi: '멀티 보이스'
  };

  const LENGTHS = {
    short: { label: '1분 하이라이트 요약' },
    long: { label: '감성 풀 내레이션' }
  };

  const state = {
    liveServer: false,
    geminiLiveReady: false,
    book: 'sonagi',
    photos: [],
    style: 'watercolor',
    mood: 'calm',
    voice: 'single',
    aiVoice: 'Aoede',
    length: 'short',
    versions: [
      { num: 1, book: 'sonagi', style: 'watercolor', mood: 'calm', voice: 'single', aiVoice: 'Aoede', length: 'short', note: '' }
    ],
    activeVer: 0,
    activeStep: 1,
    generatedOnce: false,
    uploaded: false,
    generating: false,
    // Real HTML5 AI Audio Player
    cueIdx: 0,
    playing: false,
    voiceOn: true,
    loadedSrc: '',
    rafId: null,
    // Voice audition
    auditioning: false,
    auditionEndSec: null,
    auditionObjectUrl: null
  };

  const mainAudio = new Audio();
  mainAudio.preload = 'metadata';
  if ('preservesPitch' in mainAudio) mainAudio.preservesPitch = true;

  const auditionAudio = new Audio();
  auditionAudio.preload = 'none';

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  let toastTimer = null;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('is-visible'), 2500);
  }

  function formatSec(sec) {
    const safe = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
    const m = Math.floor(safe / 60);
    const s = safe % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function curVer() {
    return state.versions[state.activeVer] || state.versions[0];
  }

  function getVoicePreset(id) {
    return (DATA.geminiVoicePresets || []).find((p) => p.id === id) || DATA.geminiVoicePresets[0];
  }

  function getTrackForVersion(v) {
    const w = DATA.works[v.book];
    if (v.voice === 'multi' && w.audioTracks?.multi) return w.audioTracks.multi;
    if (v.length === 'long' && w.audioTracks?.single_long) return w.audioTracks.single_long;
    return w.audioTracks?.single_short || w.audioTracks?.single_long;
  }

  function syncDraftVersion() {
    if (state.generatedOnce) return;
    state.versions[0] = {
      num: 1,
      book: state.book,
      style: state.style,
      mood: state.mood,
      voice: state.voice,
      aiVoice: state.aiVoice,
      length: state.length,
      note: ''
    };
    state.activeVer = 0;
    state.cueIdx = 0;
    stopTv(true);
    renderVersions();
    renderTv();
    syncPublish();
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
    const preset = getVoicePreset(state.aiVoice);
    const src = state.photos.length ? `촬영/업로드 사진 ${state.photos.length}장` : `${w.title} (${w.ocrPages}p)`;
    $('#badge-s2').textContent = STYLES[state.style].label;
    $('#badge-s3').textContent = `${MOODS[state.mood].label} · ${preset.name}`;
    $('#composer-summary').textContent = `${src} · ${STYLES[state.style].label} · ${VOICES[state.voice]} (${preset.id}) · ${LENGTHS[state.length].label}`;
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
    stopTv(true);
    stopAudition();
    state.book = id;
    $$('[data-book]').forEach((b) => b.classList.toggle('is-selected', b.dataset.book === id));

    const w = DATA.works[id];
    $('#badge-s1').textContent = state.photos.length ? `✓ 사진 ${state.photos.length}장 업로드됨` : `${w.title} ${w.ocrPages}쪽 준비됨`;

    if (id === 'sonagi') {
      selectStyle('photoreal', false);
      selectChip('mood', 'calm', false);
      selectChip('voice', 'single', false);
      selectAiVoice('Aoede', false);
    } else {
      selectStyle('comic', false);
      selectChip('mood', 'fun', false);
      selectChip('voice', 'multi', false);
      selectAiVoice('Puck', false);
    }

    state.versions = [
      {
        num: 1,
        book: id,
        style: state.style,
        mood: state.mood,
        voice: state.voice,
        aiVoice: state.aiVoice,
        length: state.length,
        note: ''
      }
    ];
    state.activeVer = 0;
    state.cueIdx = 0;
    state.uploaded = false;
    resetUploadUI();
    renderSummary();
    renderVersions();
    renderTv();
    syncPublish();
    renderStepper();
  }

  // ==========================================
  // STEP 2 & 3: STYLE, MOOD & PRETTY AI VOICE
  // ==========================================
  function selectStyle(style, notify = true) {
    state.style = style;
    $$('[data-style]').forEach((c) => c.classList.toggle('is-selected', c.dataset.style === style));
    renderSummary();
    if (notify) {
      syncDraftVersion();
      state.activeStep = 3;
      renderStepper();
      toast(`스타일 선택: ${STYLES[style].label}`);
    }
  }

  function selectChip(group, val, syncPreview = true) {
    if (group === 'mood') state.mood = val;
    if (group === 'voice') state.voice = val;
    if (group === 'length') state.length = val;
    $$(`[data-group="${group}"]`).forEach((b) => b.classList.toggle('is-selected', b.dataset.val === val));
    renderSummary();
    if (syncPreview) syncDraftVersion();
  }

  function renderAiVoices() {
    const grid = $('#ai-voice-grid');
    if (!grid) return;
    grid.innerHTML = (DATA.geminiVoicePresets || [])
      .map((v) => {
        const selected = v.id === state.aiVoice;
        return `
          <button type="button" class="ai-voice-card${selected ? ' is-selected' : ''}" data-aivoice="${v.id}" role="radio" aria-checked="${selected}">
            <span class="ai-voice-name">${v.name} <span class="ai-voice-id">${v.id}</span></span>
            <span class="ai-voice-tag">${v.tag}</span>
          </button>`;
      })
      .join('');

    $$('[data-aivoice]').forEach((btn) => {
      btn.addEventListener('click', () => selectAiVoice(btn.dataset.aivoice, true));
    });
  }

  function selectAiVoice(voiceId, notify = true) {
    state.aiVoice = voiceId;
    const preset = getVoicePreset(voiceId);
    $$('[data-aivoice]').forEach((b) => {
      const active = b.dataset.aivoice === voiceId;
      b.classList.toggle('is-selected', active);
      b.setAttribute('aria-checked', String(active));
    });
    const descEl = $('#voice-preview-desc');
    if (descEl) {
      descEl.textContent = `${preset.name} (${preset.id}) · ${preset.desc}`;
    }
    renderSummary();
    if (notify) {
      stopAudition();
      syncDraftVersion();
      toast(`AI 성우 선택: ${preset.name} (${preset.tag})`);
    }
  }

  function setAuditionUi(playing, loading = false) {
    const btn = $('#btn-voice-audition');
    const icon = $('#audition-icon');
    const label = $('#audition-label');
    if (!btn) return;
    btn.disabled = loading;
    btn.classList.toggle('is-playing', playing);
    if (loading) {
      icon.textContent = '⋯';
      label.textContent = 'AI 음성 생성 중...';
    } else if (playing) {
      icon.textContent = '⏹';
      label.textContent = '샘플 중지';
    } else {
      icon.textContent = '▶';
      label.textContent = 'AI 목소리 미리듣기';
    }
  }

  function stopAudition() {
    state.auditioning = false;
    state.auditionEndSec = null;
    auditionAudio.pause();
    if (state.auditionObjectUrl) {
      URL.revokeObjectURL(state.auditionObjectUrl);
      state.auditionObjectUrl = null;
    }
    setAuditionUi(false, false);
  }

  async function playVoiceAudition() {
    if (state.auditioning) {
      stopAudition();
      return;
    }
    stopTv(false);
    const preset = getVoicePreset(state.aiVoice);

    // 1) If connected to local server WITH GEMINI_API_KEY, synthesize live Gemini 2.5 AI voice!
    if (state.liveServer && state.geminiLiveReady) {
      setAuditionUi(false, true);
      try {
        const customText = $('#video-note').value.trim();
        const text = customText && customText.length <= 200 ? customText : preset.sampleLine;
        const res = await fetch('/api/tts-preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, voiceName: preset.id })
        });
        if (res.ok) {
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          state.auditionObjectUrl = url;
          state.auditionEndSec = null;
          auditionAudio.src = url;
          auditionAudio.currentTime = 0;
          state.auditioning = true;
          setAuditionUi(true, false);
          await auditionAudio.play();
          toast(`실시간 Gemini 2.5 AI (${preset.name}) 음성으로 재생 중`);
          return;
        }
      } catch {}
      setAuditionUi(false, false);
    }

    // 2) Play real pre-recorded Gemini 2.5 Flash AI MP3 sample cleanly!
    try {
      state.auditionEndSec = preset.sampleEnd ?? null;
      if (!auditionAudio.src || !auditionAudio.src.endsWith(preset.sampleTrack)) {
        auditionAudio.src = preset.sampleTrack;
      }
      const startPlay = async () => {
        auditionAudio.currentTime = preset.sampleStart || 0;
        state.auditioning = true;
        setAuditionUi(true, false);
        await auditionAudio.play();
        toast(`Gemini 2.5 AI · ${preset.name}(${preset.id}) 실제 음성 샘플 재생 중`);
      };
      if (auditionAudio.readyState >= 1) {
        await startPlay();
      } else {
        auditionAudio.addEventListener('loadedmetadata', () => { startPlay().catch(() => stopAudition()); }, { once: true });
        auditionAudio.load();
      }
    } catch {
      stopAudition();
      toast('오디오를 재생할 수 없어요. 브라우저 소리 설정을 확인해 주세요.');
    }
  }

  auditionAudio.addEventListener('timeupdate', () => {
    if (state.auditioning && state.auditionEndSec !== null && auditionAudio.currentTime >= state.auditionEndSec) {
      stopAudition();
    }
  });
  auditionAudio.addEventListener('ended', () => stopAudition());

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
    stopTv(true);
    stopAudition();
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
          aiVoice: state.aiVoice,
          lengthMode: LENGTHS[state.length].label,
          videoNote: $('#video-note').value.trim(),
          version: nextNum
        })
      }).catch(() => {});
    }

    const preset = getVoicePreset(state.aiVoice);
    const stages = [
      [28, '1/4 · 책 내용 분석 및 스토리 정리 중...'],
      [58, `2/4 · "${STYLES[state.style].label}" 일러스트 장면 구성 중...`],
      [84, `3/4 · Gemini 2.5 AI "${preset.name}(${preset.id})" 자연음성과 자막 싱크 맞추는 중...`],
      [100, `4/4 · 결과물 v${nextNum} 완성!`]
    ];

    for (const [pct, msg] of stages) {
      $('#prog-fill').style.width = `${pct}%`;
      $('#prog-msg').textContent = msg;
      await sleep(380);
    }

    const newVer = {
      num: nextNum,
      book: state.book,
      style: state.style,
      mood: state.mood,
      voice: state.voice,
      aiVoice: state.aiVoice,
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
    state.cueIdx = 0;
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
    toast(`결과물 v${nextNum} 완성! ▶ 버튼을 눌러 실제 Gemini AI 음성을 들어보세요.`);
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
        stopTv(true);
        state.activeVer = Number(b.dataset.ver);
        state.cueIdx = 0;
        renderVersions();
        renderTv();
        syncPublish();
      });
    });
  }

  function findCueIndex(cues, sec) {
    for (let i = cues.length - 1; i >= 0; i--) {
      if (sec >= cues[i].start - 0.05) return i;
    }
    return 0;
  }

  function ensureTrackLoaded(track) {
    if (state.loadedSrc !== track.src) {
      state.loadedSrc = track.src;
      mainAudio.src = track.src;
      mainAudio.load();
    }
    const v = curVer();
    mainAudio.playbackRate = MOODS[v.mood]?.rate || 1.0;
    mainAudio.muted = !state.voiceOn;
  }

  function renderTv(currentTimeOverride = null) {
    const v = curVer();
    const track = getTrackForVersion(v);
    ensureTrackLoaded(track);

    const totalSec = Number.isFinite(mainAudio.duration) && mainAudio.duration > 0 ? mainAudio.duration : track.durationSec;
    const nowSec = currentTimeOverride !== null
      ? currentTimeOverride
      : state.playing || mainAudio.currentTime > 0
        ? mainAudio.currentTime
        : track.cues[state.cueIdx]?.start || 0;

    state.cueIdx = findCueIndex(track.cues, nowSec);
    const cue = track.cues[state.cueIdx] || track.cues[0];

    const img = $('#tv-img');
    const w = DATA.works[v.book];
    const desiredSrc =
      v.style === 'photoreal' && w.photorealImages?.[cue.sceneIdx]
        ? w.photorealImages[cue.sceneIdx]
        : v.style === 'vintage' && cue.sceneIdx === 0
          ? 'assets/style_vintage_film.jpg'
          : cue.image;
    if (img.getAttribute('src') !== desiredSrc) {
      img.setAttribute('src', desiredSrc);
    }
    img.className = `cinema-img${STYLES[v.style].vintage ? ' is-vintage' : ''}`;

    const styleSuffix = v.style === 'photoreal' && w.photorealImages ? ' · 35mm 실사' : '';
    $('#voice-pill').textContent = `✦ ${track.voiceBadge}${styleSuffix}`;
    $('#spec-pill').textContent = track.spec;
    $('#tv-sub').textContent = cue.speaker !== '내레이션' ? `[${cue.speaker}] ${cue.text}` : cue.text;

    const pct = totalSec > 0 ? Math.min(100, Math.max(0, (nowSec / totalSec) * 100)) : 0;
    $('#scrubber-fill').style.width = `${pct.toFixed(1)}%`;
    $('#cinema-time').textContent = `${formatSec(nowSec)} / ${formatSec(totalSec)}`;
  }

  function tickPlayer() {
    if (!state.playing) return;
    renderTv(mainAudio.currentTime);
    state.rafId = requestAnimationFrame(tickPlayer);
  }

  function stopTv(resetPosition = false) {
    state.playing = false;
    cancelAnimationFrame(state.rafId);
    mainAudio.pause();
    if (resetPosition) {
      try { mainAudio.currentTime = 0; } catch {}
      state.cueIdx = 0;
    }
    $('#tv-play').textContent = '▶';
  }

  async function togglePlayTv() {
    if (state.playing) {
      stopTv(false);
      return;
    }
    stopAudition();
    const v = curVer();
    const track = getTrackForVersion(v);
    ensureTrackLoaded(track);

    if (mainAudio.ended || mainAudio.currentTime >= (track.durationSec - 0.2)) {
      mainAudio.currentTime = 0;
      state.cueIdx = 0;
    }

    try {
      await mainAudio.play();
      state.playing = true;
      $('#tv-play').textContent = '⏸';
      tickPlayer();
    } catch {
      stopTv(false);
      toast('오디오 재생을 시작할 수 없어요. 다시 한 번 ▶ 버튼을 눌러 주세요.');
    }
  }

  function seekToCue(nextCueIdx) {
    const track = getTrackForVersion(curVer());
    ensureTrackLoaded(track);
    const clamped = Math.max(0, Math.min(track.cues.length - 1, nextCueIdx));
    state.cueIdx = clamped;
    const targetSec = track.cues[clamped].start;
    const applySeek = () => {
      try { mainAudio.currentTime = targetSec; } catch {}
      renderTv(targetSec);
    };
    if (mainAudio.readyState >= 1) {
      applySeek();
    } else {
      mainAudio.addEventListener('loadedmetadata', applySeek, { once: true });
      renderTv(targetSec);
    }
  }

  mainAudio.addEventListener('timeupdate', () => {
    if (state.playing) renderTv(mainAudio.currentTime);
  });

  mainAudio.addEventListener('ended', () => {
    stopTv(false);
    renderTv(getTrackForVersion(curVer()).durationSec);
    toast('Gemini AI 낭독 미리보기가 끝났어요! 아래에서 바로 유튜브에 올릴 수 있습니다.');
  });

  // ==========================================
  // STEP 5: REVIEW & YOUTUBE PUBLISH OK
  // ==========================================
  function syncPublish() {
    const v = curVer();
    const w = DATA.works[v.book];
    const thumb = $('#yt-thumb');
    thumb.src =
      v.style === 'photoreal' && w.photorealImages?.[0]
        ? w.photorealImages[0]
        : v.style === 'vintage'
          ? 'assets/style_vintage_film.jpg'
          : w.scenes[0].image;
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
        const status = await r.json();
        state.liveServer = true;
        state.geminiLiveReady = Boolean(status?.environment?.geminiApiKey);
        $('#conn-badge').textContent = state.geminiLiveReady ? 'LIVE · AI TTS' : 'LIVE · 내 PC';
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
  $('#btn-voice-audition').addEventListener('click', playVoiceAudition);
  $('#btn-mic').addEventListener('click', startMic);
  $('#btn-generate').addEventListener('click', () => generateVideo(''));

  // Step 4
  $$('[data-tweak]').forEach((b) => b.addEventListener('click', () => {
    $('#tweak-input').value = b.dataset.tweak;
    generateVideo(b.dataset.tweak);
  }));
  $('#btn-rerun').addEventListener('click', () => generateVideo($('#tweak-input').value || '느낌 살짝 다듬어서 다시 생성'));

  $('#tv-play').addEventListener('click', togglePlayTv);
  $('#tv-prev').addEventListener('click', () => seekToCue(state.cueIdx - 1));
  $('#tv-next').addEventListener('click', () => seekToCue(state.cueIdx + 1));

  $('#scrubber').addEventListener('click', (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const track = getTrackForVersion(curVer());
    ensureTrackLoaded(track);
    const totalSec = Number.isFinite(mainAudio.duration) && mainAudio.duration > 0 ? mainAudio.duration : track.durationSec;
    const targetSec = ratio * totalSec;
    try { mainAudio.currentTime = targetSec; } catch {}
    renderTv(targetSec);
  });

  $('#tv-voice').addEventListener('click', (e) => {
    state.voiceOn = !state.voiceOn;
    mainAudio.muted = !state.voiceOn;
    e.currentTarget.textContent = state.voiceOn ? '🔊' : '🔇';
    toast(state.voiceOn ? 'AI 음성을 켰습니다.' : 'AI 음성을 음소거했습니다.');
  });

  // Step 5
  $('#btn-cancel-yt').addEventListener('click', () => {
    $('#step-4').scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('#tweak-input').focus();
    toast('수정할 내용을 적고 다시 돌려보세요!');
  });
  $('#btn-ok-yt').addEventListener('click', publishYoutube);
  $('#btn-another').addEventListener('click', () => $('#btn-reset').click());

  renderAiVoices();
  selectBook('sonagi');
  detectServer();
})();
