param(
    [string]$WatchDir = "c:\Users\minji\Documents\BookToVideo\01_raw_photos",
    [string]$OutRoot = "c:\Users\minji\Documents\BookToVideo\02_ocr_text",
    [string]$ScriptsDir = "c:\Users\minji\Documents\BookToVideo\scripts",
    [int]$PollSeconds = 5
)

$ErrorActionPreference = "Continue"
$logFile = Join-Path $OutRoot "watch_pipeline.log"
$stateFile = Join-Path $OutRoot ".processed_files.txt"
New-Item -ItemType Directory -Force -Path $OutRoot | Out-Null

function Write-Log([string]$msg) {
    $ts = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
    $line = "[$ts] $msg"
    Write-Host $line
    Add-Content -Path $logFile -Value $line -Encoding UTF8
}

$processed = @{}
if (Test-Path $stateFile) {
    Get-Content $stateFile -Encoding UTF8 | ForEach-Object {
        if ($_.Trim()) { $processed[$_.Trim()] = $true }
    }
}

# Mark already-extracted PDF from earlier so we don't duplicate work
$existingPdf = Join-Path $WatchDir "Scanned_20261220-1653.pdf"
$existingFullBook = Join-Path $OutRoot "full_book.txt"
if ((Test-Path $existingPdf) -and (Test-Path $existingFullBook) -and (-not $processed.ContainsKey($existingPdf))) {
    $processed[$existingPdf] = $true
    Add-Content -Path $stateFile -Value $existingPdf -Encoding UTF8
}

Write-Log "Watcher started. Monitoring: $WatchDir (every ${PollSeconds}s)"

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
            $ocrOutDir = Join-Path $OutRoot $base

            Write-Log "Step 1/2: Extracting images from $($pdf.Name)..."
            & node (Join-Path $ScriptsDir "extract_pdf_images.mjs") $pdf.FullName 2>&1 | ForEach-Object { Write-Log "  $_" }

            Write-Log "Step 2/2: Running local Korean OCR on ${base}_pages..."
            & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $ScriptsDir "local_ocr.ps1") -InputDir $pagesDir -OutDir $ocrOutDir -Lang "ko" 2>&1 | ForEach-Object { Write-Log "  $_" }

            $processed[$pdf.FullName] = $true
            Add-Content -Path $stateFile -Value $pdf.FullName -Encoding UTF8
            Write-Log "Finished PDF pipeline for $($pdf.Name) -> $ocrOutDir\full_book.txt"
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
                foreach ($im in $newImgs) {
                    $processed[$im.FullName] = $true
                    Add-Content -Path $stateFile -Value $im.FullName -Encoding UTF8
                }
                Write-Log "Finished standalone image OCR -> $standaloneOut\full_book.txt"
            }
        }
    } catch {
        Write-Log "ERROR: $($_.Exception.Message)"
    }

    Start-Sleep -Seconds $PollSeconds
}
