// BookToVideo Automation Pipeline Studio — Structured Data synced with scripts/, 02_ocr_text/, 03_scripts/, PROJECT_RULES.md

window.BOOK_TO_VIDEO_DATA = {
  geminiVoices: ['Aoede', 'Leda', 'Sulafat', 'Despina', 'Kore', 'Puck', 'Orus'],

  geminiVoicePresets: [
    {
      id: 'Aoede',
      name: '아오이데',
      tag: '따뜻한 에세이 여성',
      badge: '✦ 추천 · 감성 여성',
      desc: '심야 라디오처럼 포근하고 자연스러운 호흡',
      sampleTrack: 'assets/audio/sonagi_full_ai.mp3',
      sampleStart: 0,
      sampleEnd: 7.4,
      sampleLine: '누군가를 떠올릴 때, 얼굴보다 먼저 그날의 날씨나 옷 색깔이 기억나는 분 계신가요?'
    },
    {
      id: 'Leda',
      name: '레다',
      tag: '맑고 청아한 소녀',
      badge: '청아한 동화톤',
      desc: '투명하고 사랑스러운 감성 동화·소녀 목소리',
      sampleTrack: 'assets/audio/sonagi_drama_ai.mp3',
      sampleStart: 6.9,
      sampleEnd: 11.6,
      sampleLine: '거기 너, 며칠째 거기 앉아서 나만 쳐다보지?'
    },
    {
      id: 'Sulafat',
      name: '술라팟',
      tag: '부드러운 힐링 라디오',
      badge: '로컬 API 실시간',
      desc: '나긋나긋한 힐링 톤 (로컬 API 연결 시 Sulafat 실시간 생성 · 웹에선 Aoede AI 샘플)',
      sampleTrack: 'assets/audio/sonagi_short_ai.mp3',
      sampleStart: 47.4,
      sampleEnd: 61.5,
      sampleLine: '그날의 소나기처럼 짧고도 선명했던 만남. 가장 순수했던 기억을 깨워 줍니다.'
    },
    {
      id: 'Kore',
      name: '코레',
      tag: '또렷한 아나운서 여성',
      badge: '선명한 발음',
      desc: '명쾌하고 생기 넘치는 여성 해설·캐릭터 톤',
      sampleTrack: 'assets/audio/heungbu_multi_ai.mp3',
      sampleStart: 14.65,
      sampleEnd: 17.65,
      sampleLine: '좋아요, 그럼 이거 드세요!'
    },
    {
      id: 'Puck',
      name: '퍽',
      tag: '경쾌한 전래 이야기꾼',
      badge: '전래동화 추천',
      desc: '리듬감 있고 찰진 스토리텔러 톤',
      sampleTrack: 'assets/audio/heungbu_single_ai.mp3',
      sampleStart: 0,
      sampleEnd: 7.5,
      sampleLine: '옛날 어느 마을에 마음씨 고약한 형 놀부와, 가난하지만 착한 동생 흥부가 살았습니다.'
    },
    {
      id: 'Orus',
      name: '오루스',
      tag: '담백하고 정겨운 남성',
      badge: '따뜻한 남성',
      desc: '순박하고 진심이 담긴 부드러운 남성 톤',
      sampleTrack: 'assets/audio/heungbu_multi_ai.mp3',
      sampleStart: 8.25,
      sampleEnd: 14.55,
      sampleLine: '형수님! 먹여 주시면서 치니 고맙습니다. 이쪽도 마저 쳐 주십시오!'
    }
  ],

  works: {
    sonagi: {
      id: 'sonagi',
      number: '01',
      title: '「소나기」',
      author: '황순원 원작',
      artStyle: '따뜻한 수채화 동화책풍',
      copyrightStatus: '비퍼블릭도메인 현대 문학',
      copyrightBadge: '100% 자체 요약·해설 각색',
      copyrightLevel: 'warn',
      ocrFile: '02_ocr_text/01_소나기/full_book.txt',
      ocrPdf: 'Scanned_20261220-1653.pdf',
      ocrPages: 125,
      ocrSizeKb: 83.5,
      scriptFile: '03_scripts/sonagi_full_script.md',
      imagesDir: '05_export_for_edit/sonagi_pilot/',
      audioPath: '06_voice_and_bgm/sonagi_full_gemini_tts.wav',
      srtPath: '07_subtitles/subtitles_sonagi_pilot.srt',
      outPath: '08_final_video/sonagi_pilot.mp4',
      reportPath: '08_final_video/sonagi_pipeline_report.json',
      ttsTarget: 'sonagi_full',
      runtimeSec: 152,
      youtubeTitle: '황순원 「소나기」 3분 감성 요약·해설 | 수채화 스토리텔링',
      youtubeDesc:
        '원작: 황순원 「소나기」\n본 영상은 원작을 그대로 낭독하지 않고 감성적으로 요약·해설한 창작 스토리텔링 콘텐츠입니다.\n\n#소나기 #황순원 #한국문학 #북리뷰 #오디오북',
      youtubeTags: ['소나기', '황순원', '한국문학', '단편소설', '스토리텔링', '수채화'],
      photorealImages: [
        'assets/sonagi_photo_01.jpg',
        'assets/sonagi_photo_02.jpg',
        'assets/sonagi_photo_03.jpg',
        'assets/sonagi_photo_04.jpg',
        'assets/sonagi_photo_05.jpg'
      ],
      audioTracks: {
        single_short: {
          src: 'assets/audio/sonagi_short_ai.mp3',
          voiceBadge: 'Gemini 2.5 AI · Aoede 여성 에세이',
          durationSec: 61.63,
          spec: '720p · 16:9 · 1:01',
          cues: [
            { start: 0.0, end: 5.2, sceneIdx: 0, image: 'assets/sonagi_01.jpg', speaker: '내레이션', text: '어느 맑은 가을날, 시골 마을의 개울가 징검다리.' },
            { start: 5.2, end: 12.6, sceneIdx: 0, image: 'assets/sonagi_01.jpg', speaker: '내레이션', text: '소년은 며칠째 그곳에 앉아 물장난하는 한 소녀를 몰래 지켜보고 있었습니다.' },
            { start: 12.6, end: 16.0, sceneIdx: 0, image: 'assets/sonagi_01.jpg', speaker: '내레이션', text: '서울에서 전학 온 소녀였죠.' },
            { start: 16.0, end: 21.1, sceneIdx: 1, image: 'assets/sonagi_02.jpg', speaker: '내레이션', text: '말 한마디 건네지 못하던 소년이 쭈뼛거리고 있을 때,' },
            { start: 21.1, end: 28.4, sceneIdx: 1, image: 'assets/sonagi_02.jpg', speaker: '내레이션', text: '소녀가 먼저 조약돌을 집어 던지며 장난스레 외쳤습니다. “이 바보!”' },
            { start: 28.4, end: 36.6, sceneIdx: 2, image: 'assets/sonagi_03.jpg', speaker: '내레이션', text: '어느새 가까워진 두 아이는 함께 산을 오르며 도라지꽃과 마타리꽃을 꺾었습니다.' },
            { start: 36.6, end: 47.4, sceneIdx: 3, image: 'assets/sonagi_04.jpg', speaker: '내레이션', text: '하지만 갑자기 쏟아진 소나기 속에서, 두 사람은 수숫단 아래 몸을 숨기며 말없이 서로의 온기를 나누었습니다.' },
            { start: 47.4, end: 53.0, sceneIdx: 4, image: 'assets/sonagi_05.jpg', speaker: '내레이션', text: '그날의 소나기처럼 짧고도 선명했던 만남.' },
            { start: 53.0, end: 61.63, sceneIdx: 4, image: 'assets/sonagi_05.jpg', speaker: '내레이션', text: '황순원의 소나기는 누구나 마음속에 하나쯤 간직한 가장 순수했던 기억을 깨워 줍니다.' }
          ]
        },
        single_long: {
          src: 'assets/audio/sonagi_full_ai.mp3',
          voiceBadge: 'Gemini 2.5 AI · Aoede 심야 라디오 풀버전',
          durationSec: 151.7,
          spec: '720p · 16:9 · 2:31',
          cues: [
            { start: 0.0, end: 7.5, sceneIdx: 0, image: 'assets/sonagi_01.jpg', speaker: '내레이션', text: '누군가를 떠올릴 때, 얼굴보다 먼저 그날의 날씨나 옷 색깔이 기억나는 분 계신가요?' },
            { start: 7.5, end: 22.0, sceneIdx: 0, image: 'assets/sonagi_01.jpg', speaker: '내레이션', text: '황순원의 「소나기」는 사실 거창한 사랑 이야기를 하지 않습니다. 맑은 날 갑자기 쏟아진 비, 분홍빛 스웨터 앞자락에 남은 검붉은 자국 하나에 대한 조용한 기억이죠.' },
            { start: 22.0, end: 36.8, sceneIdx: 0, image: 'assets/sonagi_01.jpg', speaker: '내레이션', text: '이야기는 시골 개울가 징검다리에서 시작됩니다. 서울에서 내려온 소녀는 며칠째 물장난을 하고, 시골 소년은 말 한마디 건네지 못한 채 바라보기만 합니다.' },
            { start: 36.8, end: 47.6, sceneIdx: 1, image: 'assets/sonagi_02.jpg', speaker: '내레이션', text: '그 어색한 침묵을 먼저 깬 건 소녀였습니다. 쭈뼛거리는 소년에게 조약돌 하나를 집어 던지며 장난스레 타박한 거죠.' },
            { start: 47.6, end: 55.6, sceneIdx: 1, image: 'assets/sonagi_02.jpg', speaker: '내레이션', text: '소년은 얼굴이 화끈거렸지만, 이상하게도 그 조약돌을 버리지 못하고 주머니 속에 꼭 챙겨 넣습니다.' },
            { start: 55.6, end: 64.2, sceneIdx: 1, image: 'assets/sonagi_02.jpg', speaker: '내레이션', text: '“좋아한다”는 말 한마디 없이도, 돌멩이 하나와 귓불의 붉은 기운만으로 마음을 보여 주는 게 이 작품의 힘입니다.' },
            { start: 64.2, end: 78.2, sceneIdx: 2, image: 'assets/sonagi_03.jpg', speaker: '내레이션', text: '어느 맑은 오후, 두 아이는 함께 산길을 걸었습니다. 소년은 도라지꽃과 마타리꽃을 꺾어 건네고, 어설픈 손길로 소녀의 걸음에 속도를 맞춥니다.' },
            { start: 78.2, end: 88.2, sceneIdx: 2, image: 'assets/sonagi_03.jpg', speaker: '내레이션', text: '어른이 되어 보면 알죠. 매끈한 말보다, 이렇게 땀을 흘리며 내 속도에 맞춰 주던 서투른 다정함이 훨씬 오래 남는다는 걸요.' },
            { start: 88.2, end: 105.2, sceneIdx: 3, image: 'assets/sonagi_04.jpg', speaker: '내레이션', text: '하지만 맑던 하늘이 갑자기 어두워지며 굵은 소나기가 쏟아집니다. 소년은 수숫단을 덧세워 소녀를 들여보내고, 자신은 비를 맞으며 입구를 막아 섭니다.' },
            { start: 105.2, end: 114.2, sceneIdx: 3, image: 'assets/sonagi_04.jpg', speaker: '내레이션', text: '비가 그친 뒤 불어난 도랑물을 업혀 건너면서, 소녀의 분홍 스웨터 앞자락에는 검붉은 진흙물 자국이 남고 맙니다.' },
            { start: 114.2, end: 124.2, sceneIdx: 4, image: 'assets/sonagi_05.jpg', speaker: '내레이션', text: '그 뒤 소녀는 대추를 건네며 곧 이사를 간다는 말을 남겼고, 소년은 밤새 호두를 따다 주머니에 채웠지만 끝내 전하지 못했습니다.' },
            { start: 124.2, end: 133.2, sceneIdx: 4, image: 'assets/sonagi_05.jpg', speaker: '내레이션', text: '그리고 전해진 마지막 소식. 세상을 떠나면서 그 얼룩진 분홍 스웨터를 그대로 입혀 달라고 부탁했다는 이야기였죠.' },
            { start: 133.2, end: 145.0, sceneIdx: 4, image: 'assets/sonagi_05.jpg', speaker: '내레이션', text: '소나기는 금방 그칩니다. 우리 마음속에도 짧았지만 헛되지 않았던 계절 하나쯤은 남아 있기 때문일 겁니다.' },
            { start: 145.0, end: 151.7, sceneIdx: 4, image: 'assets/sonagi_05.jpg', speaker: '내레이션', text: '여러분 마음속에는 어떤 날의 소나기가 남아 있나요? 댓글로 조용히 남겨 주세요.' }
          ]
        },
        multi: {
          src: 'assets/audio/sonagi_drama_ai.mp3',
          voiceBadge: 'Gemini 2.5 AI · Aoede · Leda · Orus 드라마',
          durationSec: 53.45,
          spec: '720p · 16:9 · 0:53',
          cues: [
            { start: 0.0, end: 6.8, sceneIdx: 0, image: 'assets/sonagi_01.jpg', speaker: '내레이션', text: '맑은 가을날 오후, 시골 개울가 징검다리였습니다.' },
            { start: 6.8, end: 11.7, sceneIdx: 0, image: 'assets/sonagi_01.jpg', speaker: '소녀', text: '거기 너, 며칠째 거기 앉아서 나만 쳐다보지?' },
            { start: 11.7, end: 15.8, sceneIdx: 0, image: 'assets/sonagi_01.jpg', speaker: '소년', text: '아… 아니야. 그냥 물 구경한 거야.' },
            { start: 15.8, end: 20.2, sceneIdx: 0, image: 'assets/sonagi_01.jpg', speaker: '소녀', text: '거짓말. 비켜 봐, 나 먼저 건너갈래.' },
            { start: 20.2, end: 22.0, sceneIdx: 1, image: 'assets/sonagi_02.jpg', speaker: '소녀', text: '이 바보!' },
            { start: 22.0, end: 25.0, sceneIdx: 1, image: 'assets/sonagi_02.jpg', speaker: '소년', text: '…너, 이 돌 왜 던져?' },
            { start: 25.0, end: 28.8, sceneIdx: 1, image: 'assets/sonagi_02.jpg', speaker: '소녀', text: '아직도 그 조약돌 주머니에 넣고 다녀?' },
            { start: 28.8, end: 34.7, sceneIdx: 2, image: 'assets/sonagi_03.jpg', speaker: '소년', text: '그냥… 버리기 아까워서. 너는 무슨 꽃 좋아해?' },
            { start: 34.7, end: 39.5, sceneIdx: 2, image: 'assets/sonagi_03.jpg', speaker: '소녀', text: '저기 보라색 꽃. 도라지꽃이랑 색이 꼭 같아.' },
            { start: 39.5, end: 43.4, sceneIdx: 2, image: 'assets/sonagi_03.jpg', speaker: '소년', text: '잠깐만 기다려. 내가 저쪽 가서 꺾어 올게.' },
            { start: 43.4, end: 46.1, sceneIdx: 2, image: 'assets/sonagi_03.jpg', speaker: '소녀', text: '조심해, 넘어질라.' },
            { start: 46.1, end: 49.0, sceneIdx: 2, image: 'assets/sonagi_03.jpg', speaker: '소년', text: '안 넘어져. 자, 받아.' },
            { start: 49.0, end: 53.45, sceneIdx: 3, image: 'assets/sonagi_04.jpg', speaker: '소녀', text: '어! 하늘이 갑자기 까매졌어. 비 온다!' }
          ]
        }
      },
      voiceCast: [
        {
          speaker: '내레이션',
          voiceName: 'Aoede',
          style: '심야 라디오 에세이 진행자처럼 차분하고 여백 있는 따뜻한 낭독 톤 (속도 0.94x)',
          sample: '누군가를 떠올릴 때, 얼굴보다 먼저 그날의 날씨나 옷 색깔이 기억나는 분 계신가요.'
        }
      ],
      scenes: [
        {
          id: 'sonagi-1',
          code: 'Scene 1',
          title: '프롤로그 & 첫 만남 — 징검다리의 소녀',
          timeRange: '0:00 ~ 0:50',
          startSec: 0,
          endSec: 50,
          image: 'assets/sonagi_01.jpg',
          camera: '아주 느린 줌인 (100% → 106%)',
          cameraClass: 'cam-zoom-in',
          bgm: '솔로 피아노 단음 (느리고 여백 있게, -20dB)',
          sfx: '먼 빗소리 2초 페이드인 → 잔잔한 시냇물 소리 (-26dB)',
          lines: [
            { speaker: '내레이션', text: '누군가를 떠올릴 때, 얼굴보다 먼저 그날의 날씨나 옷 색깔이 기억나는 분 계신가요.' },
            { speaker: '내레이션', text: '황순원의 「소나기」는 사실 거창한 사랑 이야기를 하지 않습니다. 맑은 날 갑자기 쏟아진 비, 그리고 분홍빛 스웨터 앞자락에 남은 검붉은 자국 하나에 대한 조용한 기억이죠.' },
            { speaker: '내레이션', text: '이야기는 시골 개울가 징검다리에서 시작됩니다. 서울에서 내려온 소녀는 며칠째 징검다리에 앉아 물장난을 하고, 시골 소년은 말 한마디 건네지 못한 채 둑에 앉아 바라보기만 합니다.' }
          ]
        },
        {
          id: 'sonagi-2',
          code: 'Scene 2',
          title: '조약돌 하나가 남긴 마음',
          timeRange: '0:50 ~ 1:35',
          startSec: 50,
          endSec: 95,
          image: 'assets/sonagi_02.jpg',
          camera: '좌에서 우로 부드러운 패닝',
          cameraClass: 'cam-pan-right',
          bgm: '맑은 어쿠스틱 피아노 선율로 전환 (-20dB)',
          sfx: '가벼운 물수제비 소리 "퐁" 1회 (-22dB)',
          lines: [
            { speaker: '내레이션', text: '그 어색한 침묵을 먼저 깬 건 소녀였습니다.' },
            { speaker: '내레이션', text: '쭈뼛거리며 다리를 건너려는 소년에게 조약돌 하나를 집어 던지며 장난스레 타박한 거죠. 소년은 얼굴이 화끈거렸지만, 이상하게도 그 조약돌을 버리지 못하고 주머니 속에 꼭 챙겨 넣습니다.' },
            { speaker: '내레이션', text: '"좋아한다"는 말 한마디 없이도, 돌멩이 하나와 귓불의 붉은 기운만으로 마음을 보여 주는 게 이 작품의 힘입니다.' }
          ]
        },
        {
          id: 'sonagi-3',
          code: 'Scene 3',
          title: '산길의 오후, 보랏빛 들꽃',
          timeRange: '1:35 ~ 2:15',
          startSec: 95,
          endSec: 135,
          image: 'assets/sonagi_03.jpg',
          camera: '느린 줌아웃 (108% → 100%)',
          cameraClass: 'cam-zoom-out',
          bgm: '따뜻한 피아노 + 잔잔한 스트링 (-19dB)',
          sfx: '산바람 소리, 먼 새소리 (-26dB)',
          lines: [
            { speaker: '내레이션', text: '어느 맑은 오후, 두 아이는 함께 산길을 걸었습니다.' },
            { speaker: '내레이션', text: '소녀가 보랏빛이 좋다고 말하자 소년은 도라지꽃과 마타리꽃을 꺾어 건네고, 어설픈 손길로 소녀의 걸음에 속도를 맞춥니다.' },
            { speaker: '내레이션', text: '어른이 되어 보면 알죠. 매끈한 말보다, 이렇게 땀을 흘리며 내 속도에 맞춰 주던 서투른 다정함이 훨씬 오래 남는다는 걸요.' }
          ]
        },
        {
          id: 'sonagi-4',
          code: 'Scene 4',
          title: '갑자기 쏟아진 소나기, 수숫단 아래',
          timeRange: '2:15 ~ 3:00',
          startSec: 135,
          endSec: 180,
          image: 'assets/sonagi_04.jpg',
          camera: '두 인물 쪽으로 느린 줌인',
          cameraClass: 'cam-zoom-in',
          bgm: '피아노와 첼로 듀오 (감정 클라이맥스, -18dB)',
          sfx: '거센 빗소리 메인으로 상승 (-22dB)',
          lines: [
            { speaker: '내레이션', text: '하지만 맑던 하늘이 갑자기 어두워지며 굵은 소나기가 쏟아집니다.' },
            { speaker: '내레이션', text: '소년은 들판의 수숫단을 덧세워 소녀를 들여보내고, 자신은 비를 맞으며 입구를 막아 섭니다. 좁고 어두운 공간, 요란한 빗소리만 둘 사이를 감쌉니다.' },
            { speaker: '내레이션', text: '비가 그친 뒤 불어난 도랑물을 업혀 건너면서, 소녀의 분홍 스웨터 앞자락에는 검붉은 진흙물 자국이 남고 맙니다.' }
          ]
        },
        {
          id: 'sonagi-5',
          code: 'Scene 5',
          title: '에필로그 — 비가 그친 뒤의 여운',
          timeRange: '3:00 ~ 3:45',
          startSec: 180,
          endSec: 225,
          image: 'assets/sonagi_05.jpg',
          camera: '미세한 줌아웃 후 블랙 페이드',
          cameraClass: 'cam-zoom-out',
          bgm: 'Scene 1 피아노 테마 재등장 후 긴 페이드아웃 (-18dB → 0)',
          sfx: '잦아드는 빗방울 소리 후 정적',
          lines: [
            { speaker: '내레이션', text: '그 뒤 소녀는 대추를 건네며 곧 이사를 간다는 말을 남겼고, 소년은 밤새 호두를 따다 주머니에 채웠지만 끝내 전하지 못했습니다.' },
            { speaker: '내레이션', text: '그리고 전해진 마지막 소식. 세상을 떠나면서 그 얼룩진 분홍 스웨터를 그대로 입혀 달라고 부탁했다는 이야기였죠.' },
            { speaker: '내레이션', text: '소나기는 금방 그칩니다. 아마 이 이야기가 해피엔딩이 아닌데도 따뜻한 건, 우리 마음속에도 짧았지만 헛되지 않았던 계절 하나쯤은 남아 있기 때문일 겁니다.' }
          ]
        }
      ],
      planActs: [
        ['Act 1', '0:00 ~ 0:35', '프롤로그: 왜 자꾸 「소나기」를 떠올릴까', '분홍 스웨터 얼룩 역순 훅 → 어른의 눈으로 다시 읽기', '호기심 · 향수'],
        ['Act 2', '0:35 ~ 2:00', '개울가 징검다리, 조약돌 하나', '서울 소녀와 시골 소년의 첫 대면, 말 없는 절제미', '수줍음 · 설렘'],
        ['Act 3', '2:00 ~ 3:35', '산길의 오후: 보랏빛 꽃과 다정함', '도라지꽃·마타리꽃을 꺾으며 스며드는 둘만의 오후', '밝음 · 포근함'],
        ['Act 4', '3:35 ~ 4:45', '맑은 하늘 끝에서 피어오른 먹구름', '소녀의 잦은 기침과 비구름 — 조용한 불안의 복선', '아련함 · 복선'],
        ['Act 5', '4:45 ~ 6:25', '갑자기 쏟아진 소나기, 수숫단 아래', '빗소리 속 침묵의 온기, 스웨터에 남은 검붉은 자국', '몰입 · 먹먹함'],
        ['Act 6', '6:25 ~ 7:55', '전하지 못한 호두, 다음 날의 소식', '대추와 호두에 담긴 마음, 끝내 닿지 못한 간절함', '안타까움'],
        ['Act 7', '7:55 ~ 9:20', '에필로그: 비가 그친 뒤 남는 것들', '절제된 비극미 해설 + 시청자 댓글 유도 질문', '여운 · 위로']
      ]
    },

    heungbu: {
      id: 'heungbu',
      number: '02',
      title: '「흥부전」',
      author: '작가 미상 (한국 고전)',
      artStyle: '경쾌한 한국 전래동화 만화풍',
      copyrightStatus: '퍼블릭도메인 고전 문학',
      copyrightBadge: '고전 원전 코믹 각색',
      copyrightLevel: 'safe',
      ocrFile: '02_ocr_text/02_흥부전/full_book.txt',
      ocrPdf: 'Scanned_20261220-1723.pdf',
      ocrPages: 106,
      ocrSizeKb: 70.0,
      scriptFile: '03_scripts/heungbu_full_script.md',
      imagesDir: '05_export_for_edit/heungbu_pilot/',
      audioPath: '06_voice_and_bgm/heungbu_gemini_tts.wav',
      srtPath: '07_subtitles/subtitles_heungbu_pilot.srt',
      outPath: '08_final_video/heungbu_pilot.mp4',
      reportPath: '08_final_video/heungbu_pipeline_report.json',
      ttsTarget: 'heungbu',
      runtimeSec: 53,
      youtubeTitle: '작가 미상 「흥부전」 3분 코믹 요약 | 한국 전래동화 만화풍',
      youtubeDesc:
        '원전: 작가 미상 「흥부전」\n유쾌하고 찰진 스토리텔링으로 다시 만나는 우리 고전!\n\n#흥부전 #전래동화 #한국고전 #스토리텔링 #만화',
      youtubeTags: ['흥부전', '놀부', '전래동화', '한국고전', '스토리텔링', '만화'],
      audioTracks: {
        single_short: {
          src: 'assets/audio/heungbu_single_ai.mp3',
          voiceBadge: 'Gemini 2.5 AI · Puck 이야기꾼',
          durationSec: 52.56,
          spec: '720p · 16:9 · 0:52',
          cues: [
            { start: 0.0, end: 7.6, sceneIdx: 0, image: 'assets/heungbu_00.jpg', speaker: '내레이션', text: '옛날 어느 마을에 마음씨 고약한 형 놀부와, 가난하지만 착한 동생 흥부가 살았습니다.' },
            { start: 7.6, end: 14.9, sceneIdx: 0, image: 'assets/heungbu_00.jpg', speaker: '내레이션', text: '흥부가 굶주린 식구들을 위해 쌀을 빌리러 갔다가, 형수에게 밥주걱으로 뺨을 맞고 쫓겨났죠!' },
            { start: 14.9, end: 20.6, sceneIdx: 2, image: 'assets/heungbu_02.jpg', speaker: '내레이션', text: '어느 봄날, 흥부네 처마 밑에서 아기 제비가 다리가 부러져 떨어졌습니다.' },
            { start: 20.6, end: 27.6, sceneIdx: 2, image: 'assets/heungbu_02.jpg', speaker: '내레이션', text: '흥부가 정성껏 다리를 싸매 주자, 다음 해 봄 제비는 고마움의 표시로 박씨 하나를 물어다 주었습니다.' },
            { start: 27.6, end: 34.8, sceneIdx: 3, image: 'assets/heungbu_03.jpg', speaker: '내레이션', text: '흥부가 신나게 박을 타자, 세상에! 쌀과 황금, 비단이 폭포처럼 쏟아져 나왔습니다!' },
            { start: 34.8, end: 44.6, sceneIdx: 4, image: 'assets/heungbu_04.jpg', speaker: '내레이션', text: '욕심쟁이 놀부는 일부러 제비 다리를 부러뜨려 박씨를 얻었지만, 박 속에선 도깨비들이 우르르 튀어나와 집안을 쑥대밭으로 만들어 버렸죠.' },
            { start: 44.6, end: 52.56, sceneIdx: 5, image: 'assets/heungbu_05.jpg', speaker: '내레이션', text: '결국 잘못을 빈 놀부를 흥부가 따뜻하게 안아 주며, 착하게 살면 복이 온다는 기분 좋은 이야기가 마무리됩니다.' }
          ]
        },
        single_long: {
          src: 'assets/audio/heungbu_single_ai.mp3',
          voiceBadge: 'Gemini 2.5 AI · Puck 이야기꾼',
          durationSec: 52.56,
          spec: '720p · 16:9 · 0:52',
          cues: [
            { start: 0.0, end: 7.6, sceneIdx: 0, image: 'assets/heungbu_00.jpg', speaker: '내레이션', text: '옛날 어느 마을에 마음씨 고약한 형 놀부와, 가난하지만 착한 동생 흥부가 살았습니다.' },
            { start: 7.6, end: 14.9, sceneIdx: 0, image: 'assets/heungbu_00.jpg', speaker: '내레이션', text: '흥부가 굶주린 식구들을 위해 쌀을 빌리러 갔다가, 형수에게 밥주걱으로 뺨을 맞고 쫓겨났죠!' },
            { start: 14.9, end: 20.6, sceneIdx: 2, image: 'assets/heungbu_02.jpg', speaker: '내레이션', text: '어느 봄날, 흥부네 처마 밑에서 아기 제비가 다리가 부러져 떨어졌습니다.' },
            { start: 20.6, end: 27.6, sceneIdx: 2, image: 'assets/heungbu_02.jpg', speaker: '내레이션', text: '흥부가 정성껏 다리를 싸매 주자, 다음 해 봄 제비는 고마움의 표시로 박씨 하나를 물어다 주었습니다.' },
            { start: 27.6, end: 34.8, sceneIdx: 3, image: 'assets/heungbu_03.jpg', speaker: '내레이션', text: '흥부가 신나게 박을 타자, 세상에! 쌀과 황금, 비단이 폭포처럼 쏟아져 나왔습니다!' },
            { start: 34.8, end: 44.6, sceneIdx: 4, image: 'assets/heungbu_04.jpg', speaker: '내레이션', text: '욕심쟁이 놀부는 일부러 제비 다리를 부러뜨려 박씨를 얻었지만, 박 속에선 도깨비들이 우르르 튀어나와 집안을 쑥대밭으로 만들어 버렸죠.' },
            { start: 44.6, end: 52.56, sceneIdx: 5, image: 'assets/heungbu_05.jpg', speaker: '내레이션', text: '결국 잘못을 빈 놀부를 흥부가 따뜻하게 안아 주며, 착하게 살면 복이 온다는 기분 좋은 이야기가 마무리됩니다.' }
          ]
        },
        multi: {
          src: 'assets/audio/heungbu_multi_ai.mp3',
          voiceBadge: 'Gemini 2.5 AI · Puck · Orus · Kore 멀티',
          durationSec: 41.83,
          spec: '720p · 16:9 · 0:41',
          cues: [
            { start: 0.0, end: 8.22, sceneIdx: 0, image: 'assets/heungbu_00.jpg', speaker: '내레이션', text: '굶어 죽기 직전, 형님 댁 부엌에 숨어든 동생. 밥을 푸던 형수가 냅다 밥주걱으로 뺨을 갈깁니다!' },
            { start: 8.22, end: 14.62, sceneIdx: 0, image: 'assets/heungbu_00.jpg', speaker: '흥부', text: '형수님! 먹여 주시면서 치니 고맙습니다. 이쪽도 마저 쳐 주십시오!' },
            { start: 14.62, end: 17.7, sceneIdx: 0, image: 'assets/heungbu_00.jpg', speaker: '놀부 아내', text: '좋아요, 그럼 이거 드세요!' },
            { start: 17.7, end: 26.46, sceneIdx: 0, image: 'assets/heungbu_00.jpg', speaker: '내레이션', text: '돌아온 건 시커먼 부지깽이! 동화책으로만 알던 「흥부전」, 원전은 훨씬 맵고 웃깁니다.' },
            { start: 26.46, end: 41.83, sceneIdx: 1, image: 'assets/heungbu_01.jpg', speaker: '내레이션', text: '형 놀부는 논에 물 터 놓기, 다 된 밥에 돌 퍼붓기, 호박에 말뚝 박기까지 일삼는 조선 1티어 트롤이었습니다. 반대로 흥부는 소처럼 일하며 굶는 이에겐 밥을 덜어 주는 착한 아우였죠.' }
          ]
        }
      },
      voiceCast: [
        { speaker: '내레이션', voiceName: 'Puck', style: '밝고 경쾌하며 리듬감 있는 전래동화 이야기꾼 톤', sample: '굶어 죽기 직전, 형님 댁 부엌에 숨어든 동생. 형수가 냅다 밥주걱으로 뺨을 갈깁니다!' },
        { speaker: '흥부', voiceName: 'Orus', style: '순박하고 정겨우며 진심이 담긴 따뜻한 남성 목소리', sample: '형수님! 먹여 주시면서 치니 고맙습니다. 이쪽도 마저 쳐 주십시오!' },
        { speaker: '놀부', voiceName: 'Fenrir', style: '거만하고 욕심 많지만 허당기가 느껴지는 코믹 악역 톤', sample: '왜 안 떨어져! 시간 없네! 으아아악! 내 금덩이 어디 갔어!' },
        { speaker: '놀부 아내', voiceName: 'Kore', style: '매섭고 얄미우며 톡 쏘는 여성 목소리', sample: '좋아요, 그럼 이거 드세요!' },
        { speaker: '제비', voiceName: 'Leda', style: '맑고 귀엽고 깜찍한 아기 새 같은 밝은 톤', sample: '짹! 은혜 꼭 갚겠습니다!' },
        { speaker: '도깨비들', voiceName: 'Charon', style: '익살스럽고 우당탕탕 장난기 넘치는 굵은 도깨비 목소리', sample: '못된 놀부야! 혼 좀 나 봐라!' }
      ],
      scenes: [
        {
          id: 'heungbu-0',
          code: 'Prologue',
          title: "전설의 '밥주걱 뺨' 사건",
          timeRange: '0:00 ~ 0:25',
          startSec: 0,
          endSec: 25,
          image: 'assets/heungbu_00.jpg',
          camera: '주걱 스매시 순간 짧은 줌인 (100% → 110%)',
          cameraClass: 'cam-zoom-in',
          bgm: '익살스러운 국악 퓨전 킥 인',
          sfx: '짝! (0.5초 정적) → 탕! 연기 푸시익',
          lines: [
            { speaker: '내레이션', text: '굶어 죽기 직전, 형님 댁 부엌에 숨어든 동생. 밥을 푸던 형수가 냅다 밥주걱으로 뺨을 갈깁니다!' },
            { speaker: '흥부', text: '형수님! 먹여 주시면서 치니 고맙습니다. 이쪽도 마저 쳐 주십시오!' },
            { speaker: '놀부 아내', text: '좋아요, 그럼 이거 드세요!' },
            { speaker: '내레이션', text: '돌아온 건 시커먼 부지깽이! 동화책으로만 알던 「흥부전」, 원전은 훨씬 맵고 웃깁니다.' }
          ]
        },
        {
          id: 'heungbu-1',
          code: 'Scene 1',
          title: '심술쟁이 형 vs 착한 동생, 그리고 마당쇠',
          timeRange: '0:25 ~ 1:05',
          startSec: 25,
          endSec: 65,
          image: 'assets/heungbu_01.jpg',
          camera: '놀부에서 흥부로 좌우 패닝 교차',
          cameraClass: 'cam-pan-right',
          bgm: '경쾌한 해금 · 장구 루프',
          sfx: '뚝! 탁! 호박 말뚝 소리 · 밤바람 소리',
          lines: [
            { speaker: '내레이션', text: '형 놀부는 논에 물 터 놓기, 다 된 밥에 돌 퍼붓기, 호박에 말뚝 박기까지 일삼는 조선 1티어 트롤이었습니다. 반대로 흥부는 소처럼 일하며 굶는 이에겐 밥을 덜어 주는 착한 아우였죠.' },
            { speaker: '내레이션', text: '낡은 묘막에서 다섯 아이가 울던 밤, 몽둥이 맞고 돌아온 흥부를 살린 건 놀부 집에서 함께 쫓겨난 하인 마당쇠였어요. 쌀 두 바가지와 돈 열 냥을 몰래 챙겨 온 거죠! 형보다 나은 의리였네요.' }
          ]
        },
        {
          id: 'heungbu-2',
          code: 'Scene 2',
          title: "구렁이 퇴치와 '보은표' 박씨",
          timeRange: '1:05 ~ 1:50',
          startSec: 65,
          endSec: 110,
          image: 'assets/heungbu_02.jpg',
          camera: '마루 위 흥부와 제비로 부드러운 줌인',
          cameraClass: 'cam-zoom-in',
          bgm: '따뜻한 가야금 · 플루트 선율',
          sfx: '스르륵… 휙! → 반짝반짝~ 짹짹!',
          lines: [
            { speaker: '내레이션', text: '이른 봄, 흥부는 구렁이에게서 살아남아 다리가 부러진 막내 제비를 대나무 껍질과 오색 당사로 정성껏 동여매 줬습니다.' },
            { speaker: '흥부', text: '얼른 나아서 강남에 잘 다녀오거라.' },
            { speaker: '제비', text: '짹! 은혜 꼭 갚겠습니다!' },
            { speaker: '내레이션', text: '다음 해 삼짇날, 돌아온 제비가 떨어뜨린 씨앗엔 ‘보은표(報恩瓢)’ — 은혜 갚는 박이라 적혀 있었습니다.' }
          ]
        },
        {
          id: 'heungbu-3',
          code: 'Scene 3',
          title: '어기여라 톱질이야! 인생 역전 대박',
          timeRange: '1:50 ~ 2:30',
          startSec: 110,
          endSec: 150,
          image: 'assets/heungbu_03.jpg',
          camera: '황금 박 중심 경쾌한 줌아웃',
          cameraClass: 'cam-zoom-out',
          bgm: '신명 나는 사물놀이 · 장구 장단',
          sfx: '스근스근… 쩍! 펑! → 짤랑짤랑~ 와아!',
          lines: [
            { speaker: '흥부', text: '어기여라 톱질이야~ 당겨 주소 톱질이야~' },
            { speaker: '내레이션', text: '큰북만 한 박이 갈라지자 하얀 쌀밥, 엽전, 오색 비단, 나중엔 커다란 기와집까지 쏟아져 나왔습니다! 흥부는 뜨거운 밥그릇을 안고 울고 웃었죠.' },
            { speaker: '흥부', text: '아가 아가, 옥을 줘도 안 바꾼다 내 밥이야!' }
          ]
        },
        {
          id: 'heungbu-4',
          code: 'Scene 4',
          title: "욕심쟁이 놀부의 '보구풍' 대참사",
          timeRange: '2:30 ~ 3:15',
          startSec: 150,
          endSec: 195,
          image: 'assets/heungbu_04.jpg',
          camera: '폭발과 날아가는 갓 추적 패닝',
          cameraClass: 'cam-pan-left',
          bgm: '음흉한 저음 현악 → 타악기 난타',
          sfx: '우두둑! → 콰앙!! 와장창!',
          lines: [
            { speaker: '놀부', text: '왜 안 떨어져! 시간 없네!' },
            { speaker: '내레이션', text: '멀쩡한 제비 다리를 직접 꺾어 묶어 준 놀부! 박을 열자 능천낭과 장비 장군, 거기에 방망이 든 도깨비 떼까지 우르르 쏟아져 마당을 뒤집어 놓습니다!' },
            { speaker: '도깨비들', text: '못된 놀부야! 혼 좀 나 봐라!' },
            { speaker: '놀부', text: '으아아악! 내 금덩이 어디 갔어!' }
          ]
        },
        {
          id: 'heungbu-5',
          code: 'Ending',
          title: '흥부의 용서 & 한 줄 교훈',
          timeRange: '3:15 ~ 3:45',
          startSec: 195,
          endSec: 225,
          image: 'assets/heungbu_05.jpg',
          camera: '노을 지는 대문 앞 따뜻한 줌아웃',
          cameraClass: 'cam-zoom-out',
          bgm: '따뜻한 국악 발라드 · 피아노 엔딩',
          sfx: '짹짹~ 딩동!',
          lines: [
            { speaker: '내레이션', text: '하루아침에 알거지가 된 놀부가 흥부네 대문 앞에서 눈물로 빌었습니다.' },
            { speaker: '흥부', text: '형님, 형제는 한 몸입니다. 어서 따뜻한 진지부터 드시지요.' },
            { speaker: '내레이션', text: '오늘의 한 줄 교훈! 제비 다리는 고쳐 주는 것이지, 꺾는 게 아닙니다. 구독과 좋아요, 다음 이야기로 또 만나요!' }
          ]
        }
      ],
      planActs: [
        ['Prologue', '0:00 ~ 0:35', "전설의 '밥주걱 뺨' 사건", '콜드 오픈 주걱 스매시 → 밥알 먹기 → 부지깽이 반전', '폭소 · 훅'],
        ['Act 1', '0:35 ~ 1:45', '극과 극 형제: 심술 종합선물세트', '놀부 악행 리스트 vs 착한 흥부, 재산 독차지', '풍자 · 대비'],
        ['Act 2', '1:45 ~ 2:55', '낡은 묘막 & 마당쇠의 의리', '함께 쫓겨난 하인 마당쇠가 쌀·돈 열 냥을 건네는 반전', '짠함 · 감동'],
        ['Act 3', '2:55 ~ 4:05', "레전드 '매 품팔이' & 명당", '곤장 30대 대신 맞으러 갔다 사면으로 허탕 친 원전 디테일', '의외성 · 해학'],
        ['Act 4', '4:05 ~ 5:15', "구렁이 퇴치와 '보은표' 박씨", '처마 밑 제비 치료와 다음 해 삼짇날 박씨 귀환', '따뜻함 · 기대'],
        ['Act 5', '5:15 ~ 6:35', '어기여라 톱질이야! 3연타 대박', '1통 쌀·돈 궤, 2통 비단 패션쇼, 3통 기와집 건설', '통쾌 · 신명'],
        ['Act 6', '6:35 ~ 8:25', "6통짜리 '보구풍' 대참사", '능천낭·걸인·장비 장군 + 도깨비 떼 습격 몽타주', '절정 · 슬랩스틱'],
        ['Act 7', '8:25 ~ 9:30', '흥부의 따뜻한 용서와 교훈', '조건 없는 형제 화해 & 오늘의 한 줄 여운', '훈훈 · 여운']
      ]
    }
  },

  tools: [
    { name: 'Microsoft Clipchamp', category: 'editor', tier: 'free', tierLabel: '무료 1080p', koreanQuality: '상 (Azure 신경망 TTS)', caution: '프리미엄(다이아몬드) 스톡 혼용 금지', lowSpecTip: '단일 탭 3~5분 분할 내보내기 (8GB RAM)' },
    { name: 'Typecast', category: 'tts', tier: 'paid', tierLabel: '유료 Plus (~$19/월~)', koreanQuality: '최상 (감정 연기 특화)', caution: '무료 출처 표기 · 수익화는 유료 권장', lowSpecTip: '100% 웹 · 「흥부전」 캐릭터 연기 최적' },
    { name: 'ElevenLabs', category: 'tts', tier: 'paid', tierLabel: 'Starter (~$6/월)', koreanQuality: '최상 (에세이 내레이션)', caution: '무료 플랜 상업적 이용 불가', lowSpecTip: '100% 웹 · 「소나기」 심야 라디오풍 최적' },
    { name: 'NAVER CLOVA Dubbing', category: 'tts', tier: 'free', tierLabel: '무료 월 ~15,000자', koreanQuality: '상~최상 (한국어 안정)', caution: '무료 출처 표시 필수', lowSpecTip: '웹 기반 · 초기 0원 파일럿 테스트' },
    { name: 'Vrew', category: 'editor', tier: 'free', tierLabel: '무료 / 유료 (~$10/월)', koreanQuality: '상 (자동 자막·TTS)', caution: '프리미엄 보이스 크레딧 확인', lowSpecTip: '경량 데스크톱 · 대본 기반 컷편집' },
    { name: 'Canva', category: 'editor', tier: 'free', tierLabel: '무료 1080p', koreanQuality: '보통 (자막·썸네일)', caution: '왕관(Pro) 요소 절대 혼용 금지', lowSpecTip: '썸네일·표지 제작 병행 추천' }
  ]
};
