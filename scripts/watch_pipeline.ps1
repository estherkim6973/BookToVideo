param(
    [string]$WatchDir = "c:\Users\minji\Documents\BookToVideo\01_raw_photos",
    [string]$OutRoot = "c:\Users\minji\Documents\BookToVideo\02_ocr_text",
    [string]$ScriptsDir = "c:\Users\minji\Documents\BookToVideo\scripts",
    [int]$PollSeconds = 5
)

$ErrorActionPreference = "Continue"
$logFile = Join-Path $OutRoot "watch_pipeline.log"
$stateFile = Join-Path $OutRoot ".processed_files.txt"
$pidFile = Join-Path $OutRoot ".watcher.pid"
$indexFile = Join-Path $OutRoot "README_INDEX.md"
New-Item -ItemType Directory -Force -Path $OutRoot | Out-Null

function Write-Log([string]$msg) {
    $ts = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
    $line = "[$ts] $msg"
    Write-Host $line
    Add-Content -Path $logFile -Value $line -Encoding UTF8
}

# PID lockfile to prevent duplicate watcher races
if (Test-Path $pidFile) {
    $oldPidRaw = (Get-Content -Path $pidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
    $oldPid = 0
    if ([int]::TryParse([string]$oldPidRaw, [ref]$oldPid) -and $oldPid -ne $PID) {
        $alive = Get-Process -Id $oldPid -ErrorAction SilentlyContinue
        if ($alive) {
            Write-Log "Another watcher is already running (PID $oldPid). Exiting cleanly."
            exit 0
        }
    }
}
[System.IO.File]::WriteAllText($pidFile, [string]$PID, [System.Text.Encoding]::UTF8)

function Get-NextBookFolderName([string]$baseName) {
    $maxNum = 0
    $dirs = Get-ChildItem -Path $OutRoot -Directory -ErrorAction SilentlyContinue
    foreach ($d in $dirs) {
        if ($d.Name -match '^(\d+)_') {
            $n = [int]$matches[1]
            if ($n -gt $maxNum) { $maxNum = $n }
        }
    }
    $nextNum = $maxNum + 1
    return ("{0:D2}_{1}" -f $nextNum, $baseName)
}

function Append-IndexRow([string]$folderName, [string]$pdfName, [int]$pageCount) {
    if (-not (Test-Path $indexFile)) { return }
    $num = if ($folderName -match '^(\d+)_') { $matches[1] } else { "-" }
    $row = "| $num | $folderName | ``$pdfName`` | ${pageCount}p | ``02_ocr_text/$folderName/`` |"
    Add-Content -Path $indexFile -Value $row -Encoding UTF8
}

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

try {
    $processed = @{}
    if (Test-Path $stateFile) {
        Get-Content $stateFile -Encoding UTF8 | ForEach-Object {
            if ($_.Trim()) { $processed[$_.Trim()] = $true }
        }
    }

    # Ensure already-processed initial book (01_소나기) is recorded
    $existingPdf = Join-Path $WatchDir "Scanned_20261220-1653.pdf"
    $existingSonagi = Join-Path $OutRoot "01_소나기\full_book.txt"
    if ((Test-Path $existingPdf) -and (Test-Path $existingSonagi) -and (-not $processed.ContainsKey($existingPdf))) {
        $processed[$existingPdf] = $true
        Add-Content -Path $stateFile -Value $existingPdf -Encoding UTF8
    }

    Write-Log "Watcher started (PID $PID). Monitoring: $WatchDir (every ${PollSeconds}s)"

    while ($true) {
        try {
            # 1. Check for new PDFs directly in 01_raw_photos
            $pdfs = Get-ChildItem -Path $WatchDir -File -Filter "*.pdf" -ErrorAction SilentlyContinue
            foreach ($pdf in $pdfs) {
                if ($processed.ContainsKey($pdf.FullName)) { continue }
                Write-Log "New PDF detected: $($pdf.Name). Waiting for upload to finish..."
                if (-not (Wait-FileReady $pdf.FullName)) {
                    Write-Log "Still syncing: $($pdf.Name). Will retry next cycle."
                    continue
                }

                $base = [System.IO.Path]::GetFileNameWithoutExtension($pdf.Name)
                $pagesDir = Join-Path $WatchDir "${base}_pages"
                $numberedFolder = Get-NextBookFolderName $base
                $ocrOutDir = Join-Path $OutRoot $numberedFolder

                Write-Log "Step 1/2: Extracting images from $($pdf.Name)..."
                & node (Join-Path $ScriptsDir "extract_pdf_images.mjs") $pdf.FullName 2>&1 | ForEach-Object { Write-Log "  $_" }
                $extractExit = $LASTEXITCODE
                if ($extractExit -ne 0) {
                    Write-Log "ERROR: PDF image extraction failed (exit $extractExit) for $($pdf.Name). Will NOT mark processed."
                    continue
                }

                Write-Log "Step 2/2: Running local Korean OCR on ${base}_pages -> $numberedFolder..."
                & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $ScriptsDir "local_ocr.ps1") -InputDir $pagesDir -OutDir $ocrOutDir -Lang "ko" 2>&1 | ForEach-Object { Write-Log "  $_" }
                $ocrExit = $LASTEXITCODE
                if ($ocrExit -ne 0) {
                    Write-Log "ERROR: Local OCR failed (exit $ocrExit) for $($pdf.Name). Will NOT mark processed."
                    continue
                }

                $pageCount = @(Get-ChildItem -Path (Join-Path $ocrOutDir "pages") -File -Filter "*.txt" -ErrorAction SilentlyContinue).Count
                Append-IndexRow $numberedFolder $pdf.Name $pageCount

                $processed[$pdf.FullName] = $true
                Add-Content -Path $stateFile -Value $pdf.FullName -Encoding UTF8
                Write-Log "Finished PDF pipeline for $($pdf.Name) (${pageCount}p) -> $ocrOutDir\full_book.txt"
            }

            # 2. Check for new standalone images dropped directly in 01_raw_photos
            $imgs = Get-ChildItem -Path $WatchDir -File -ErrorAction SilentlyContinue | Where-Object {
                $_.Extension -match '\.(jpg|jpeg|png|bmp|webp)$'
            }
            $newImgs = @($imgs | Where-Object { -not $processed.ContainsKey($_.FullName) })
            if ($newImgs.Count -gt 0) {
                $ready = $true
                foreach ($im in $newImgs) {
                    if (-not (Wait-FileReady $im.FullName)) { $ready = $false }
                }
                if ($ready) {
                    $standaloneOut = Join-Path $OutRoot "standalone"
                    Write-Log "Detected $($newImgs.Count) new image(s). Running local Korean OCR..."
                    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $ScriptsDir "local_ocr.ps1") -InputDir $WatchDir -OutDir $standaloneOut -Lang "ko" 2>&1 | ForEach-Object { Write-Log "  $_" }
                    $ocrExit = $LASTEXITCODE
                    if ($ocrExit -eq 0) {
                        foreach ($im in $newImgs) {
                            $processed[$im.FullName] = $true
                            Add-Content -Path $stateFile -Value $im.FullName -Encoding UTF8
                        }
                        Write-Log "Finished standalone image OCR -> $standaloneOut\full_book.txt"
                    } else {
                        Write-Log "ERROR: Standalone OCR failed (exit $ocrExit). Will NOT mark processed."
                    }
                }
            }
        } catch {
            Write-Log "ERROR: $($_.Exception.Message)"
        }

        Start-Sleep -Seconds $PollSeconds
    }
} finally {
    if (Test-Path $pidFile) {
        $cur = (Get-Content -Path $pidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
        if ($cur -eq [string]$PID) {
            Remove-Item -Path $pidFile -Force -ErrorAction SilentlyContinue
        }
    }
}
