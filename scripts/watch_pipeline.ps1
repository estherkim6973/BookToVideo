param(
    [string]$WatchDir = "",
    [string]$OutRoot = "",
    [string]$ScriptsDir = "",
    [int]$PollSeconds = 5
)

$ErrorActionPreference = "Continue"

$RepoRoot = Split-Path -Parent $PSScriptRoot

function Import-BookToVideoEnv {
    param([string]$RootDir)

    $homeDir = $env:USERPROFILE
    if ([string]::IsNullOrWhiteSpace($homeDir)) {
        $homeDir = $HOME
    }

    $candidates = @()
    if (-not [string]::IsNullOrWhiteSpace($homeDir)) {
        $candidates += (Join-Path $homeDir ".booktovideo.env")
    }
    $candidates += (Join-Path $RootDir ".env")

    foreach ($envPath in $candidates) {
        if (-not (Test-Path $envPath)) { continue }
        try {
            $lines = Get-Content -Path $envPath -Encoding UTF8 -ErrorAction Stop
            foreach ($line in $lines) {
                $trimmed = $line.Trim()
                if ([string]::IsNullOrWhiteSpace($trimmed) -or $trimmed.StartsWith("#")) { continue }
                $eq = $trimmed.IndexOf("=")
                if ($eq -lt 1) { continue }
                $k = $trimmed.Substring(0, $eq).Trim()
                $v = $trimmed.Substring($eq + 1).Trim().Trim('"', "'")
                $existing = [System.Environment]::GetEnvironmentVariable($k, "Process")
                if ([string]::IsNullOrWhiteSpace($existing)) {
                    [System.Environment]::SetEnvironmentVariable($k, $v, "Process")
                }
            }
        } catch {
            # Ignore unreadable env file
        }
    }
}

Import-BookToVideoEnv -RootDir $RepoRoot

if ([string]::IsNullOrWhiteSpace($WatchDir)) {
    if (-not [string]::IsNullOrWhiteSpace($env:BOOKTOVIDEO_RAW_DIR)) {
        $WatchDir = $env:BOOKTOVIDEO_RAW_DIR
    } else {
        $WatchDir = Join-Path $RepoRoot "01_raw_photos"
    }
}
if ([string]::IsNullOrWhiteSpace($OutRoot)) {
    $OutRoot = Join-Path $RepoRoot "02_ocr_text"
}
if ([string]::IsNullOrWhiteSpace($ScriptsDir)) {
    $ScriptsDir = $PSScriptRoot
}

$logFile = Join-Path $OutRoot "watch_pipeline.log"
$stateFile = Join-Path $OutRoot ".processed_files.txt"
New-Item -ItemType Directory -Force -Path $OutRoot | Out-Null
if (-not (Test-Path $WatchDir)) {
    New-Item -ItemType Directory -Force -Path $WatchDir | Out-Null
}

function Write-Log([string]$msg) {
    $ts = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
    $line = "[$ts] $msg"
    Write-Host $line
    Add-Content -Path $logFile -Value $line -Encoding UTF8
}

function Get-NextBookFolderName {
    param(
        [Parameter(Mandatory = $true)][string]$OutRoot,
        [Parameter(Mandatory = $true)][string]$BaseSlug
    )

    $maxNum = 0
    $dirs = @(Get-ChildItem -Path $OutRoot -Directory -ErrorAction SilentlyContinue)
    foreach ($d in $dirs) {
        if ($d.Name -match '^(\d{2,})_') {
            $num = [int]$Matches[1]
            if ($num -gt $maxNum) {
                $maxNum = $num
            }
        }
    }

    $sanitized = $BaseSlug.Trim()
    $sanitized = $sanitized -replace '[\\/:*?"<>|\s]+', '_'
    $sanitized = $sanitized -replace '_+', '_'
    $sanitized = $sanitized.Trim('_', '.')
    if ([string]::IsNullOrWhiteSpace($sanitized)) {
        $sanitized = "book"
    }
    if ($sanitized.Length -gt 60) {
        $sanitized = $sanitized.Substring(0, 60).TrimEnd('_', '.')
    }

    $nextNum = $maxNum + 1
    while ($true) {
        $prefix = "{0:D2}" -f $nextNum
        $candidate = "${prefix}_${sanitized}"
        if (-not (Test-Path (Join-Path $OutRoot $candidate))) {
            return $candidate
        }
        $nextNum++
    }
}

function Update-OcrIndex {
    param(
        [Parameter(Mandatory = $true)][string]$OutRoot,
        [Parameter(Mandatory = $true)][string]$Number,
        [Parameter(Mandatory = $true)][string]$Title,
        [Parameter(Mandatory = $true)][string]$SourceName,
        [Parameter(Mandatory = $true)][string]$PageCount,
        [Parameter(Mandatory = $true)][string]$FolderName
    )

    $indexPath = Join-Path $OutRoot "README_INDEX.md"
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    $bt = [char]96
    $folderRel = "02_ocr_text/$FolderName/"
    $fullBookRel = "02_ocr_text/$FolderName/full_book.txt"
    $safeTitle = ($Title -replace '\|', '\|').Trim()
    $safeSource = ($SourceName -replace '\|', '\|' -replace [string]$bt, "'").Trim()
    $newRow = "| $Number | $safeTitle | ${bt}${safeSource}${bt} | $PageCount | ${bt}${folderRel}${bt} | ${bt}${fullBookRel}${bt} |"

    if (-not (Test-Path $indexPath)) {
        $initial = @(
            "# OCR 텍스트 인덱스 (${bt}02_ocr_text${bt})",
            "",
            "작품별 번호 폴더로 정리된 OCR 결과 목록입니다.",
            "",
            "| 번호 | 작품명 | 원본 PDF | 페이지 수 | 폴더 경로 | 통합 텍스트 |",
            "| :--- | :--- | :--- | :---: | :--- | :--- |",
            $newRow,
            ""
        ) -join "`n"
        [System.IO.File]::WriteAllText($indexPath, $initial, $utf8NoBom)
        return
    }

    $content = [System.IO.File]::ReadAllText($indexPath, [System.Text.Encoding]::UTF8)
    if ($content.Contains($folderRel) -or $content.Contains("/$FolderName/")) {
        return
    }

    $nl = "`n"
    if ($content.Contains("`r`n")) {
        $nl = "`r`n"
    }

    $lines = New-Object System.Collections.Generic.List[string]
    foreach ($ln in ($content -split '\r?\n')) {
        $lines.Add($ln)
    }

    $lastTableIdx = -1
    for ($i = 0; $i -lt $lines.Count; $i++) {
        if ($lines[$i].TrimStart().StartsWith("|")) {
            $lastTableIdx = $i
        } elseif ($lastTableIdx -ge 0) {
            break
        }
    }

    if ($lastTableIdx -ge 0) {
        $lines.Insert($lastTableIdx + 1, $newRow)
    } else {
        $lines.Add("")
        $lines.Add("| 번호 | 작품명 | 원본 PDF | 페이지 수 | 폴더 경로 | 통합 텍스트 |")
        $lines.Add("| :--- | :--- | :--- | :---: | :--- | :--- |")
        $lines.Add($newRow)
    }

    $updated = ($lines -join $nl)
    if (-not $updated.EndsWith($nl)) {
        $updated += $nl
    }
    [System.IO.File]::WriteAllText($indexPath, $updated, $utf8NoBom)
}

function Load-IndexedPdfSources {
    param([string]$OutRoot)

    $sources = @{}
    $indexPath = Join-Path $OutRoot "README_INDEX.md"
    if (-not (Test-Path $indexPath)) { return $sources }

    try {
        $content = [System.IO.File]::ReadAllText($indexPath, [System.Text.Encoding]::UTF8)
        $bt = [char]96
        $pattern = "${bt}([^${bt}]+\.pdf)${bt}"
        $matchesFound = [regex]::Matches($content, $pattern, [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
        foreach ($m in $matchesFound) {
            $name = $m.Groups[1].Value.Trim()
            if (-not [string]::IsNullOrWhiteSpace($name)) {
                $sources[$name] = $true
            }
        }
    } catch {
        # Non-fatal
    }
    return $sources
}

$processed = @{}
if (Test-Path $stateFile) {
    Get-Content $stateFile -Encoding UTF8 | ForEach-Object {
        if ($_.Trim()) { $processed[$_.Trim()] = $true }
    }
}

$indexedSources = Load-IndexedPdfSources -OutRoot $OutRoot
$retryAfter = @{}
$imageBatchRetryAfter = [DateTime]::MinValue

Write-Log "Watcher started. RepoRoot: $RepoRoot | WatchDir: $WatchDir | OutRoot: $OutRoot (every ${PollSeconds}s)"

function Wait-FileReady([string]$path) {
    $prevSize = -1
    for ($i = 0; $i -lt 6; $i++) {
        try {
            $fi = Get-Item -Path $path -ErrorAction Stop
            if ($fi.Length -gt 0 -and $fi.Length -eq $prevSize) {
                return $true
            }
            $prevSize = $fi.Length
        } catch {}
        Start-Sleep -Seconds 2
    }
    return $false
}

while ($true) {
    try {
        $now = Get-Date

        # 1. Check for new PDFs directly in WatchDir
        $pdfs = @(Get-ChildItem -Path $WatchDir -File -Filter "*.pdf" -ErrorAction SilentlyContinue | Sort-Object Name)
        foreach ($pdf in $pdfs) {
            if ($processed.ContainsKey($pdf.FullName) -or $indexedSources.ContainsKey($pdf.Name)) {
                continue
            }
            if ($retryAfter.ContainsKey($pdf.FullName) -and $now -lt $retryAfter[$pdf.FullName]) {
                continue
            }

            Write-Log "New PDF detected: $($pdf.Name). Waiting for upload to finish..."
            if (-not (Wait-FileReady $pdf.FullName)) {
                Write-Log "Still syncing: $($pdf.Name). Will retry next cycle."
                continue
            }

            $base = [System.IO.Path]::GetFileNameWithoutExtension($pdf.Name)
            $pagesDir = Join-Path $WatchDir "${base}_pages"

            Write-Log "Step 1/2: Extracting content from $($pdf.Name) -> $pagesDir..."
            $global:LASTEXITCODE = 0
            & node (Join-Path $ScriptsDir "extract_pdf_images.mjs") $pdf.FullName --out $pagesDir 2>&1 | ForEach-Object { Write-Log "  $_" }
            $extractExit = $LASTEXITCODE

            if ($extractExit -ne 0) {
                Write-Log "ERROR: PDF extraction failed (exit code $extractExit) for $($pdf.Name). NOT marking as processed."
                $retryAfter[$pdf.FullName] = (Get-Date).AddSeconds(60)
                continue
            }

            $manifestPath = Join-Path $pagesDir "manifest.json"
            if (-not (Test-Path $manifestPath)) {
                Write-Log "ERROR: manifest.json missing at $manifestPath for $($pdf.Name). NOT marking as processed."
                $retryAfter[$pdf.FullName] = (Get-Date).AddSeconds(60)
                continue
            }

            $manifest = Get-Content -Path $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
            $imgCount = 0
            if ($null -ne $manifest.imageCount) {
                $imgCount = [int]$manifest.imageCount
            }
            $textExtracted = ($manifest.textExtracted -eq $true)

            if (($imgCount -le 0) -and (-not $textExtracted)) {
                Write-Log "ERROR: Extracted 0 images and 0 text from $($pdf.Name). NOT marking as processed."
                $retryAfter[$pdf.FullName] = (Get-Date).AddSeconds(60)
                continue
            }

            $folderName = Get-NextBookFolderName -OutRoot $OutRoot -BaseSlug $base
            $bookNumber = ($folderName -split '_', 2)[0]
            $ocrOutDir = Join-Path $OutRoot $folderName
            New-Item -ItemType Directory -Force -Path $ocrOutDir | Out-Null
            $fullBookPath = Join-Path $ocrOutDir "full_book.txt"
            $pageCountLabel = "$imgCount"

            if ($textExtracted -and ($imgCount -eq 0)) {
                $srcText = Join-Path $pagesDir "extracted_text.txt"
                if ($manifest.textFile -and (Test-Path $manifest.textFile)) {
                    $srcText = $manifest.textFile
                }
                if (-not (Test-Path $srcText)) {
                    Write-Log "ERROR: extracted_text.txt not found for $($pdf.Name). NOT marking as processed."
                    Remove-Item -Path $ocrOutDir -Recurse -Force -ErrorAction SilentlyContinue
                    $retryAfter[$pdf.FullName] = (Get-Date).AddSeconds(60)
                    continue
                }
                Copy-Item -Path $srcText -Destination $fullBookPath -Force
                $pageCountLabel = "텍스트"
                Write-Log "Step 2/2: Embedded text PDF ($($manifest.method)). Copied extracted_text.txt -> $fullBookPath"
            } else {
                Write-Log "Step 2/2: Running local Korean OCR on $pagesDir ($imgCount pages) -> $ocrOutDir..."
                $global:LASTEXITCODE = 0
                & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $ScriptsDir "local_ocr.ps1") -InputDir $pagesDir -OutDir $ocrOutDir -Lang "ko" 2>&1 | ForEach-Object { Write-Log "  $_" }
                $ocrExit = $LASTEXITCODE

                if (($ocrExit -ne 0) -or (-not (Test-Path $fullBookPath))) {
                    Write-Log "ERROR: Local OCR failed (exit code $ocrExit) for $($pdf.Name). NOT marking as processed."
                    if (-not (Test-Path $fullBookPath)) {
                        Remove-Item -Path $ocrOutDir -Recurse -Force -ErrorAction SilentlyContinue
                    }
                    $retryAfter[$pdf.FullName] = (Get-Date).AddSeconds(60)
                    continue
                }
            }

            Update-OcrIndex -OutRoot $OutRoot -Number $bookNumber -Title $base -SourceName $pdf.Name -PageCount $pageCountLabel -FolderName $folderName
            $processed[$pdf.FullName] = $true
            $indexedSources[$pdf.Name] = $true
            $retryAfter.Remove($pdf.FullName)
            Add-Content -Path $stateFile -Value $pdf.FullName -Encoding UTF8
            Write-Log "Finished PDF pipeline for $($pdf.Name) -> $fullBookPath (indexed as $folderName)"
        }

        # 2. Check for new loose images dropped directly in WatchDir
        $imgs = @(Get-ChildItem -Path $WatchDir -File -ErrorAction SilentlyContinue | Where-Object {
            $_.Extension -match '\.(jpg|jpeg|png|bmp|webp)$'
        } | Sort-Object Name)
        $newImgs = @($imgs | Where-Object { -not $processed.ContainsKey($_.FullName) })
        if (($newImgs.Count -gt 0) -and ($now -ge $imageBatchRetryAfter)) {
            $ready = $true
            foreach ($im in $newImgs) {
                if (-not (Wait-FileReady $im.FullName)) { $ready = $false }
            }
            if ($ready) {
                $batchStamp = (Get-Date).ToString("yyyyMMdd_HHmmss")
                $batchDirName = "batch_${batchStamp}"
                $batchDir = Join-Path $WatchDir $batchDirName
                $suffix = 1
                while (Test-Path $batchDir) {
                    $batchDirName = "batch_${batchStamp}_${suffix}"
                    $batchDir = Join-Path $WatchDir $batchDirName
                    $suffix++
                }
                New-Item -ItemType Directory -Force -Path $batchDir | Out-Null

                foreach ($im in $newImgs) {
                    Copy-Item -Path $im.FullName -Destination (Join-Path $batchDir $im.Name) -Force
                }

                $photoSlug = "photos_${batchStamp}"
                $folderName = Get-NextBookFolderName -OutRoot $OutRoot -BaseSlug $photoSlug
                $bookNumber = ($folderName -split '_', 2)[0]
                $ocrOutDir = Join-Path $OutRoot $folderName
                $fullBookPath = Join-Path $ocrOutDir "full_book.txt"

                Write-Log "Detected $($newImgs.Count) new image(s). Staged in $batchDirName -> running local Korean OCR to $folderName..."
                $global:LASTEXITCODE = 0
                & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $ScriptsDir "local_ocr.ps1") -InputDir $batchDir -OutDir $ocrOutDir -Lang "ko" 2>&1 | ForEach-Object { Write-Log "  $_" }
                $ocrExit = $LASTEXITCODE

                if (($ocrExit -ne 0) -or (-not (Test-Path $fullBookPath))) {
                    Write-Log "ERROR: Batch image OCR failed (exit code $ocrExit) for $batchDirName. NOT marking images as processed."
                    if (-not (Test-Path $fullBookPath)) {
                        Remove-Item -Path $ocrOutDir -Recurse -Force -ErrorAction SilentlyContinue
                    }
                    Remove-Item -Path $batchDir -Recurse -Force -ErrorAction SilentlyContinue
                    $imageBatchRetryAfter = (Get-Date).AddSeconds(60)
                } else {
                    Update-OcrIndex -OutRoot $OutRoot -Number $bookNumber -Title $photoSlug -SourceName "$batchDirName ($($newImgs.Count) images)" -PageCount "$($newImgs.Count)" -FolderName $folderName
                    foreach ($im in $newImgs) {
                        $processed[$im.FullName] = $true
                        Add-Content -Path $stateFile -Value $im.FullName -Encoding UTF8
                    }
                    Write-Log "Finished batch image OCR ($($newImgs.Count) images) -> $fullBookPath (indexed as $folderName)"
                }
            }
        }
    } catch {
        Write-Log "ERROR: $($_.Exception.Message)"
    }

    Start-Sleep -Seconds $PollSeconds
}
