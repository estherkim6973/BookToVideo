<#
.SYNOPSIS
    Safely separates the BookToVideo Git repository and tools/ out of Google Drive
    while keeping only 01_raw_photos and 08_final_video synced with Google Drive.

.DESCRIPTION
    Defaults to DRY-RUN mode (no files, folders, junctions, or .env files are modified).
    Pass -Apply explicitly to perform the separation.

    Modes:
      - Env      (Default, no admin needed): Writes BOOKTOVIDEO_RAW_DIR and
                 BOOKTOVIDEO_FINAL_DIR into $env:USERPROFILE\.booktovideo.env
      - Junction (Transparent folder links): Creates NTFS Directory Junctions for
                 01_raw_photos and 08_final_video pointing into Google Drive
      - Both     : Applies both .booktovideo.env and Directory Junctions

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File scripts\setup_drive_separation.ps1

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File scripts\setup_drive_separation.ps1 -Mode Env -Apply

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File scripts\setup_drive_separation.ps1 -DriveSyncRoot "G:\My Drive\BookToVideo" -Mode Both -Apply
#>

[CmdletBinding()]
param(
    [string]$SourceRepo = (Split-Path -Parent $PSScriptRoot),
    [string]$TargetRepo = (Join-Path $env:USERPROFILE "Projects\BookToVideo"),
    [string]$DriveSyncRoot = "",
    [ValidateSet("Env", "Junction", "Both")]
    [string]$Mode = "Env",
    [switch]$Apply,
    [switch]$DryRun
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

# Default is strictly DRY-RUN unless -Apply is explicitly provided without -DryRun
$isApply = $Apply.IsPresent -and (-not $DryRun.IsPresent)

# Korean Google Drive folder labels constructed from Unicode codepoints for PowerShell 5.1 ASCII safety
$koMyDrive = -join ([char[]]@(0xB0B4, 0x0020, 0xB4DC, 0xB77C, 0xC774, 0xBE0C))
$koSharedDrive = -join ([char[]]@(0xACF5, 0xC720, 0x0020, 0xB4DC, 0xB77C, 0xC774, 0xBE0C))
$koGoogleDrive = "Google " + (-join ([char[]]@(0xB4DC, 0xB77C, 0xC774, 0xBE0C)))

function Normalize-FullPath([string]$PathValue) {
    if ([string]::IsNullOrWhiteSpace($PathValue)) {
        return ""
    }
    return ([System.IO.Path]::GetFullPath($PathValue)).TrimEnd('\', '/')
}

function Test-CloudDrivePath([string]$PathValue) {
    if ([string]::IsNullOrWhiteSpace($PathValue)) {
        return $false
    }
    $escapedKoMy = [regex]::Escape($koMyDrive)
    $escapedKoShared = [regex]::Escape($koSharedDrive)
    $escapedKoGoogle = [regex]::Escape($koGoogleDrive)
    $pattern = "(^|[\\/])(Google\s*Drive|GoogleDrive|My\s*Drive|Shared\s*drives?|GDrive|OneDrive|Dropbox|iCloud(\s*Drive)?|$escapedKoMy|$escapedKoShared|$escapedKoGoogle)([\\/]|$)"
    return ($PathValue -imatch $pattern)
}

function Test-SubPath([string]$ParentPath, [string]$ChildPath) {
    $p = (Normalize-FullPath $ParentPath) + "\"
    $c = (Normalize-FullPath $ChildPath) + "\"
    return $c.StartsWith($p, [System.StringComparison]::OrdinalIgnoreCase)
}

function Find-DefaultDriveSyncRoot([string]$CurrentSource) {
    if (Test-CloudDrivePath $CurrentSource) {
        return $CurrentSource
    }

    $candidates = @(
        (Join-Path (Join-Path "G:\" $koMyDrive) "BookToVideo"),
        "G:\My Drive\BookToVideo",
        (Join-Path (Join-Path $env:USERPROFILE "Google Drive") "BookToVideo"),
        (Join-Path (Join-Path $env:USERPROFILE $koGoogleDrive) "BookToVideo")
    )

    foreach ($cand in $candidates) {
        if (Test-Path -LiteralPath $cand) {
            return (Normalize-FullPath $cand)
        }
    }
    return ""
}

function Upsert-EnvFile([string]$EnvPath, [System.Collections.IDictionary]$Updates, [bool]$DoApply) {
    $existingLines = @()
    if (Test-Path -LiteralPath $EnvPath) {
        $existingLines = @(Get-Content -LiteralPath $EnvPath -Encoding UTF8)
    }

    $seen = @{}
    $newLines = New-Object System.Collections.Generic.List[string]

    foreach ($line in $existingLines) {
        $replaced = $false
        foreach ($key in $Updates.Keys) {
            if ($line -match ("^\s*" + [regex]::Escape($key) + "\s*=")) {
                $newLines.Add("${key}=$($Updates[$key])")
                $seen[$key] = $true
                $replaced = $true
                break
            }
        }
        if (-not $replaced) {
            $newLines.Add($line)
        }
    }

    $addedHeader = $false
    foreach ($key in $Updates.Keys) {
        if (-not $seen.ContainsKey($key)) {
            if (-not $addedHeader -and $newLines.Count -gt 0 -and -not [string]::IsNullOrWhiteSpace($newLines[$newLines.Count - 1])) {
                $newLines.Add("")
            }
            if (-not $addedHeader) {
                $newLines.Add("# Google Drive separated media directories (managed by setup_drive_separation.ps1)")
                $addedHeader = $true
            }
            $newLines.Add("${key}=$($Updates[$key])")
        }
    }

    if (-not $DoApply) {
        Write-Host "  [DRY-RUN] Would update env file: $EnvPath"
        foreach ($key in $Updates.Keys) {
            Write-Host "            ${key}=$($Updates[$key])"
        }
        return
    }

    if (Test-Path -LiteralPath $EnvPath) {
        $backupPath = "${EnvPath}.bak"
        Copy-Item -LiteralPath $EnvPath -Destination $backupPath -Force
        Write-Host "  [Backup] Saved previous env file to: $backupPath"
    }

    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllLines($EnvPath, $newLines.ToArray(), $utf8NoBom)
    Write-Host "  [OK] Updated env file: $EnvPath"
}

function Set-SafeDirectoryJunction([string]$LinkPath, [string]$TargetPath, [bool]$DoApply) {
    if (Test-Path -LiteralPath $LinkPath) {
        $item = Get-Item -LiteralPath $LinkPath -Force
        $isReparse = (($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0)
        if ($isReparse) {
            Write-Host "  [Skip] Already a junction/symlink: $LinkPath"
            return
        }

        $children = @(Get-ChildItem -LiteralPath $LinkPath -Force -ErrorAction SilentlyContinue)
        if ($children.Count -gt 0) {
            throw "Refusing to replace non-empty directory with junction: $LinkPath ($($children.Count) item(s) inside). Move or back up those files into '$TargetPath' first, or use -Mode Env."
        }

        if (-not $DoApply) {
            Write-Host "  [DRY-RUN] Would replace empty directory '$LinkPath' with Junction -> '$TargetPath'"
            return
        }
        Remove-Item -LiteralPath $LinkPath
    } elseif (-not $DoApply) {
        Write-Host "  [DRY-RUN] Would create Junction '$LinkPath' -> '$TargetPath'"
        return
    }

    New-Item -ItemType Junction -Path $LinkPath -Target $TargetPath | Out-Null
    Write-Host "  [OK] Created Junction: $LinkPath -> $TargetPath"
}

# 1. Resolve and validate paths
$SourceRepo = Normalize-FullPath $SourceRepo
$TargetRepo = Normalize-FullPath $TargetRepo

if (-not (Test-Path -LiteralPath $SourceRepo)) {
    throw "Source repository path does not exist: $SourceRepo"
}

if ([string]::IsNullOrWhiteSpace($DriveSyncRoot)) {
    $DriveSyncRoot = Find-DefaultDriveSyncRoot $SourceRepo
}
if ([string]::IsNullOrWhiteSpace($DriveSyncRoot)) {
    throw "Could not auto-detect Google Drive BookToVideo folder. Please pass -DriveSyncRoot `"<DrivePath>\BookToVideo`" explicitly."
}
$DriveSyncRoot = Normalize-FullPath $DriveSyncRoot

if (Test-CloudDrivePath $TargetRepo) {
    throw "TargetRepo appears to be inside a cloud-sync Drive folder: $TargetRepo. Choose a local folder outside Google Drive (e.g. $env:USERPROFILE\Projects\BookToVideo)."
}

$sameRepoPath = $SourceRepo.Equals($TargetRepo, [System.StringComparison]::OrdinalIgnoreCase)
if (-not $sameRepoPath) {
    if ((Test-SubPath $SourceRepo $TargetRepo) -or (Test-SubPath $TargetRepo $SourceRepo)) {
        throw "SourceRepo ('$SourceRepo') and TargetRepo ('$TargetRepo') cannot be nested inside each other."
    }
    if (Test-Path -LiteralPath $TargetRepo) {
        $existingTargetItems = @(Get-ChildItem -LiteralPath $TargetRepo -Force -ErrorAction SilentlyContinue)
        if ($existingTargetItems.Count -gt 0) {
            throw "TargetRepo already exists and is not empty: $TargetRepo. Refusing to overwrite. Inspect it or specify a new -TargetRepo."
        }
    }
}

$driveRawDir = Join-Path $DriveSyncRoot "01_raw_photos"
$driveFinalDir = Join-Path $DriveSyncRoot "08_final_video"
$envFilePath = Join-Path $env:USERPROFILE ".booktovideo.env"

# 2. Print execution plan
Write-Host ""
if ($isApply) {
    Write-Host "========== [BookToVideo Google Drive Separation: APPLY MODE] ==========" -ForegroundColor Yellow
} else {
    Write-Host "========== [BookToVideo Google Drive Separation: DRY-RUN PREVIEW] ==========" -ForegroundColor Cyan
    Write-Host "No files or settings will be changed. Pass -Apply to execute." -ForegroundColor Cyan
}
Write-Host "  Source Repo:        $SourceRepo"
Write-Host "  Local Target Repo:  $TargetRepo"
Write-Host "  Drive Sync Root:    $DriveSyncRoot"
Write-Host "  Drive Raw Photos:   $driveRawDir"
Write-Host "  Drive Final Video:  $driveFinalDir"
Write-Host "  Separation Mode:    $Mode"
Write-Host "  Env Config File:    $envFilePath"
Write-Host ""

# 3. Step 1: Copy Git repository out of Google Drive (safe copy, never deletes original)
Write-Host "[Step 1/4] Local Git repository placement"
if ($sameRepoPath) {
    Write-Host "  [Skip] SourceRepo and TargetRepo are identical ($TargetRepo). Keeping existing local repo."
} else {
    $excludeDirs = @(".tmp.drivedownload", ".tmp.driveupload")
    $copyingFromDrive = $SourceRepo.Equals($DriveSyncRoot, [System.StringComparison]::OrdinalIgnoreCase)
    if ($copyingFromDrive -or $Mode -eq "Junction" -or $Mode -eq "Both") {
        $excludeDirs += @("01_raw_photos", "08_final_video")
    }

    if (-not $isApply) {
        Write-Host "  [DRY-RUN] Would safely COPY '$SourceRepo' -> '$TargetRepo'"
        Write-Host "            Excluding dirs: $($excludeDirs -join ', ')"
        Write-Host "            Original folder in Drive is NOT deleted automatically."
    } else {
        New-Item -ItemType Directory -Force -Path $TargetRepo | Out-Null
        $roboArgs = @($SourceRepo, $TargetRepo, "/E", "/COPY:DAT", "/R:2", "/W:2", "/NFL", "/NDL", "/NP", "/XD") + $excludeDirs
        & robocopy @roboArgs | Out-Null
        $rc = $LASTEXITCODE
        if ($rc -ge 8) {
            throw "robocopy failed with exit code $rc while copying '$SourceRepo' to '$TargetRepo'."
        }
        Write-Host "  [OK] Copied repository to local folder: $TargetRepo (robocopy exit code $rc)"
        Write-Host "       NOTE: Original files in '$SourceRepo' were preserved as a backup."
    }
}

# 4. Step 2: Ensure Drive-synced media folders exist
Write-Host "[Step 2/4] Google Drive media folders (01_raw_photos & 08_final_video)"
foreach ($dir in @($driveRawDir, $driveFinalDir)) {
    if (Test-Path -LiteralPath $dir) {
        Write-Host "  [OK] Exists: $dir"
    } elseif (-not $isApply) {
        Write-Host "  [DRY-RUN] Would create directory: $dir"
    } else {
        New-Item -ItemType Directory -Force -Path $dir | Out-Null
        Write-Host "  [OK] Created: $dir"
    }
}

# 5. Step 3: Wire up Drive separation via Env and/or NTFS Junctions
Write-Host "[Step 3/4] Wiring up Drive-separated paths (Mode: $Mode)"
if ($Mode -eq "Env" -or $Mode -eq "Both") {
    $envUpdates = [ordered]@{
        "BOOKTOVIDEO_RAW_DIR"   = $driveRawDir
        "BOOKTOVIDEO_FINAL_DIR" = $driveFinalDir
    }
    Upsert-EnvFile -EnvPath $envFilePath -Updates $envUpdates -DoApply $isApply
}

if ($Mode -eq "Junction" -or $Mode -eq "Both") {
    $localRawDir = Join-Path $TargetRepo "01_raw_photos"
    $localFinalDir = Join-Path $TargetRepo "08_final_video"
    Set-SafeDirectoryJunction -LinkPath $localRawDir -TargetPath $driveRawDir -DoApply $isApply
    Set-SafeDirectoryJunction -LinkPath $localFinalDir -TargetPath $driveFinalDir -DoApply $isApply
}

# 6. Step 4: Verification / Next Steps
Write-Host "[Step 4/4] Verification"
if (-not $isApply) {
    Write-Host "  DRY-RUN complete. Review the plan above, then run with -Apply:"
    Write-Host "    powershell -ExecutionPolicy Bypass -File `"$PSCommandPath`" -SourceRepo `"$SourceRepo`" -TargetRepo `"$TargetRepo`" -DriveSyncRoot `"$DriveSyncRoot`" -Mode $Mode -Apply"
} else {
    $gitCmd = Get-Command git -ErrorAction SilentlyContinue
    if ($gitCmd) {
        Write-Host "  Checking git status in $TargetRepo ..."
        & git -C $TargetRepo status --short
    }

    $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
    $pipelineScript = Join-Path (Join-Path $TargetRepo "scripts") "run_pipeline.mjs"
    if ($nodeCmd -and (Test-Path -LiteralPath $pipelineScript)) {
        Write-Host "  Checking pipeline registry in $TargetRepo ..."
        & node $pipelineScript --list
    }

    Write-Host ""
    Write-Host "NEXT STEPS:"
    Write-Host "  1. Open a new terminal in '$TargetRepo' and confirm 'git status' is clean."
    Write-Host "  2. Once confirmed, exclude or remove '.git' and 'tools' from your Google Drive folder"
    Write-Host "     so only '01_raw_photos' and '08_final_video' stay synced in Drive."
    Write-Host "  3. See DRIVE_SYNC_SETUP.md for full verification steps."
}
Write-Host ""
