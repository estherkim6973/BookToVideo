param(
    [string]$InputDir = "",
    [string]$OutDir = "",
    [string]$Lang = "ko",
    [int]$MaxPages = 0
)

$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $PSScriptRoot
if ([string]::IsNullOrWhiteSpace($InputDir)) {
    if (-not [string]::IsNullOrWhiteSpace($env:BOOKTOVIDEO_RAW_DIR)) {
        $InputDir = $env:BOOKTOVIDEO_RAW_DIR
    } else {
        $InputDir = Join-Path $RepoRoot "01_raw_photos"
    }
}
if ([string]::IsNullOrWhiteSpace($OutDir)) {
    $OutDir = Join-Path $RepoRoot "02_ocr_text"
}

if (-not (Test-Path $InputDir)) {
    Write-Error "Input directory not found: '$InputDir'."
    exit 1
}

$files = @(Get-ChildItem -Path $InputDir -File | Where-Object {
    $_.Extension -match '\.(jpg|jpeg|png|bmp|webp)$'
} | Sort-Object Name)

if ($MaxPages -gt 0) {
    $files = @($files | Select-Object -First $MaxPages)
}

if ($files.Count -eq 0) {
    Write-Error "No image files found in '$InputDir'."
    exit 1
}

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await($WinRtTask, $ResultType) {
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    return $netTask.Result
}

[Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
[Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime] | Out-Null

$language = New-Object Windows.Globalization.Language($Lang)
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($language)
if (-not $engine) {
    Write-Error "OCR engine for language '$Lang' is not available."
    exit 1
}

$pagesOutDir = Join-Path $OutDir "pages"
New-Item -ItemType Directory -Force -Path $pagesOutDir | Out-Null
$mergedPath = Join-Path $OutDir "full_book.txt"

Write-Host "Found $($files.Count) images. Running local Windows OCR ($Lang)..."
$merged = New-Object System.Collections.Generic.List[string]
$idx = 0
$errCount = 0

foreach ($f in $files) {
    $idx++
    $base = [System.IO.Path]::GetFileNameWithoutExtension($f.Name)
    $txtPath = Join-Path $pagesOutDir ("{0}.txt" -f $base)
    $text = ""

    if (Test-Path $txtPath) {
        $text = Get-Content -Path $txtPath -Raw -Encoding UTF8
        Write-Host "[$idx/$($files.Count)] Skipped (exists): $($f.Name)"
    } else {
        $stream = $null
        $bitmap = $null
        try {
            $storageFile = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($f.FullName)) ([Windows.Storage.StorageFile])
            $stream = Await ($storageFile.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
            $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
            $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
            $ocrResult = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
            $lines = @()
            foreach ($line in $ocrResult.Lines) {
                $lines += $line.Text
            }
            $text = ($lines -join "`n").Trim()
            [System.IO.File]::WriteAllText($txtPath, $text, [System.Text.Encoding]::UTF8)
            Write-Host "[$idx/$($files.Count)] Done: $($f.Name) ($($text.Length) chars)"
        } catch {
            $errCount++
            $text = "[OCR_ERROR] $($_.Exception.Message)"
            [System.IO.File]::WriteAllText($txtPath, $text, [System.Text.Encoding]::UTF8)
            Write-Warning "[$idx/$($files.Count)] Failed: $($f.Name) - $($_.Exception.Message)"
        } finally {
            if ($bitmap) { $bitmap.Dispose() }
            if ($stream) { $stream.Dispose() }
        }
    }

    $merged.Add("=== [$idx] $($f.Name) ===`n$text")

    if (($idx % 25) -eq 0) {
        [GC]::Collect()
        [GC]::WaitForPendingFinalizers()
    }
}

[System.IO.File]::WriteAllText($mergedPath, ($merged -join "`n`n"), [System.Text.Encoding]::UTF8)
Write-Host "ALL DONE! Merged text saved to: $mergedPath (errors: $errCount)"
exit 0
