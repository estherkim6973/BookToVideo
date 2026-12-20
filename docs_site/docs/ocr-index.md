---
id: ocr-index
title: "OCR 텍스트 인덱스"
---

# OCR 텍스트 인덱스 (`02_ocr_text`)

작품별 번호 폴더로 정리된 OCR 결과 목록입니다.

| 번호 | 작품명 | 원본 PDF | 페이지 수 | 폴더 경로 | 통합 텍스트 |
| :--- | :--- | :--- | :---: | :--- | :--- |
| 01 | 소나기·별 | `Scanned_20261220-1653.pdf` | 125 | `02_ocr_text/01_소나기/` | `02_ocr_text/01_소나기/full_book.txt` |
| 02 | 흥부전 | `Scanned_20261220-1723.pdf` | 106 | `02_ocr_text/02_흥부전/` | `02_ocr_text/02_흥부전/full_book.txt` |

## 폴더 구조

```text
02_ocr_text/
├── 01_소나기/
│   ├── pages/          (125개 파일)
│   └── full_book.txt
├── 02_흥부전/
│   ├── pages/          (106개 파일)
│   └── full_book.txt
├── .processed_files.txt
├── watch_pipeline.log
└── README_INDEX.md
```

## 참고

- `.processed_files.txt` 및 `watch_pipeline.log`는 백그라운드 감시 파이프라인에서 사용하므로 루트(`02_ocr_text/`)에 유지합니다.
- 새 작품이 추가되면 `03_작품명/`, `04_작품명/` 형식으로 번호를 이어 붙여 정리하고 이 표를 업데이트합니다.
