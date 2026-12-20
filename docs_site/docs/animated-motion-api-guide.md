---
id: animated-motion-api-guide
title: 모션 & 립싱크 API 비교·연동 가이드
---

# 이미지 → 움직이는 영상(Image-to-Video) & 립싱크 API 비교표

> **현실 체크:** 2026년 기준, Image-to-Video 및 립싱크 **개발자 API에는 완전 무료 티어가 사실상 없습니다.** 소액 선불 크레딧($5~$10)으로 테스트하는 것이 가장 현실적입니다.

| 서비스 | 역할 | 예상 단가 (초당) | 5초 클립 1개 | 무료 API 티어 | 특징 |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **fal.ai** *(추천)* | Kling · Veo · Seedance 통합 허브 | 약 **$0.05 ~ $0.17** | 약 $0.25 ~ $0.85 | 없음 | API 키 하나로 여러 모델 전환 가능 |
| **Runway Dev API** | Gen-4 Turbo / Gen-4.5 영상화 | 약 **$0.05 ~ $0.12** | 약 $0.25 ~ $0.60 | 없음 | 안정적 모션 제어 |
| **Kling Official API** | Flash/Turbo 720p ~ 4K | 약 **$0.09 ~ $0.15+** | 약 $0.45 ~ $0.75+ | 없음 | 리소스 팩 선불 구매 필요 |
| **Hedra / 립싱크** | 오디오 기반 입 모양·표정 동기화 | 약 **$0.15 ~ $0.20** | 약 $0.75 ~ $1.00 | 없음 | 대사 WAV에 맞춰 인물이 직접 말함 |

## 바로 연결해서 실행하는 법

1. [https://fal.ai](https://fal.ai) 가입 후 소액 크레딧($5 등) 충전 및 API 키 발급
2. **`C:\Users\minji\.booktovideo.env`** 에 한 줄 추가 (Google Drive 비동기화 안전 경로):
   ```env
   FAL_KEY=발급받은_키
   ```
3. 미리보기 확인(과금 0원):
   ```powershell
   node scripts/generate_video_clip_fal.mjs all --dry-run
   ```
4. **1컷 먼저 테스트 생성** → `04_assets/clips/sonagi/01_meeting.mp4`:
   ```powershell
   node scripts/generate_video_clip_fal.mjs 01_meeting
   ```

> **참고:** 1컷 테스트 품질이 마음에 들면 `all`로 나머지 4장면도 변환하고, 기존 `render_video.mjs`가 정지 이미지 대신 `04_assets/clips/sonagi/*.mp4`를 이어 붙이도록 확장합니다.
