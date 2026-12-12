$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Runtime.WindowsRuntime

[Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await-WinRt($WinRtTask, $ResultType) {
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    return $netTask.Result
}

$ocrEngine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if (-not $ocrEngine) {
    $ocrEngine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('en-US'))
}

function New-RoiBitmap {
    param(
        [System.Drawing.Bitmap]$Source,
        [double]$Rx,
        [double]$Ry,
        [double]$Rw,
        [double]$Rh,
        [double]$Scale = 2.0,
        [string]$Filter = 'none'
    )
    $sx = [Math]::Max(0, [int][Math]::Floor($Source.Width * $Rx))
    $sy = [Math]::Max(0, [int][Math]::Floor($Source.Height * $Ry))
    $sw = [Math]::Max(8, [int][Math]::Min($Source.Width - $sx, [Math]::Ceiling($Source.Width * $Rw)))
    $sh = [Math]::Max(8, [int][Math]::Min($Source.Height - $sy, [Math]::Ceiling($Source.Height * $Rh)))

    $dw = [int][Math]::Round($sw * $Scale)
    $dh = [int][Math]::Round($sh * $Scale)

    $crop = New-Object System.Drawing.Bitmap($dw, $dh, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $g = [System.Drawing.Graphics]::FromImage($crop)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.DrawImage($Source, (New-Object System.Drawing.Rectangle(0, 0, $dw, $dh)), (New-Object System.Drawing.Rectangle($sx, $sy, $sw, $sh)), [System.Drawing.GraphicsUnit]::Pixel)
    $g.Dispose()

    if ($Filter -eq 'white_on_black_inv' -or $Filter -eq 'bright_inv' -or $Filter -eq 'white_soft_inv') {
        $rect = New-Object System.Drawing.Rectangle(0, 0, $dw, $dh)
        $bmpData = $crop.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadWrite, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
        $stride = $bmpData.Stride
        $bytes = New-Object byte[] ($stride * $dh)
        [System.Runtime.InteropServices.Marshal]::Copy($bmpData.Scan0, $bytes, 0, $bytes.Length)

        $threshold = if ($Filter -eq 'white_on_black_inv') { 210 } elseif ($Filter -eq 'white_soft_inv') { 180 } else { 170 }
        $maxDiff = if ($Filter -eq 'white_on_black_inv') { 45 } elseif ($Filter -eq 'white_soft_inv') { 60 } else { 120 }

        for ($y = 0; $y -lt $dh; $y++) {
            $rowOffset = $y * $stride
            for ($x = 0; $x -lt $dw; $x++) {
                $idx = $rowOffset + ($x * 3)
                $b = $bytes[$idx]
                $gVal = $bytes[$idx + 1]
                $r = $bytes[$idx + 2]
                $maxC = [Math]::Max($r, [Math]::Max($gVal, $b))
                $minC = [Math]::Min($r, [Math]::Min($gVal, $b))
                $isText = ($minC -ge $threshold) -and (($maxC - $minC) -le $maxDiff)
                $val = if ($isText) { [byte]0 } else { [byte]255 }
                $bytes[$idx] = $val
                $bytes[$idx + 1] = $val
                $bytes[$idx + 2] = $val
            }
        }
        [System.Runtime.InteropServices.Marshal]::Copy($bytes, 0, $bmpData.Scan0, $bytes.Length)
        $crop.UnlockBits($bmpData)
    }

    return $crop
}

function Invoke-OcrBitmap {
    param([System.Drawing.Bitmap]$Bitmap)
    $ms = New-Object System.IO.MemoryStream
    $Bitmap.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $ms.Position = 0
    $ras = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($ms)
    $decoder = Await-WinRt ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($ras)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $swBmp = Await-WinRt ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $ocrRes = Await-WinRt ($ocrEngine.RecognizeAsync($swBmp)) ([Windows.Media.Ocr.OcrResult])
    $lines = @()
    foreach ($line in $ocrRes.Lines) {
        $t = $line.Text.Trim()
        if ($t) { $lines += $t }
    }
    $swBmp.Dispose()
    $ras.Dispose()
    $ms.Dispose()
    return ,$lines
}

function Capture-ScreenBitmap {
    param([int]$MonitorIndex = 0)
    $screens = [System.Windows.Forms.Screen]::AllScreens
    $target = if ($MonitorIndex -ge 0 -and $MonitorIndex -lt $screens.Length) { $screens[$MonitorIndex] } else { [System.Windows.Forms.Screen]::PrimaryScreen }
    $bounds = $target.Bounds
    $bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
    $g.Dispose()
    return $bmp
}

function Get-RebirthNeedBadges {
    param([System.Drawing.Bitmap]$Bitmap)
    $boxes = @(
        @{ x0 = 0.365; x1 = 0.390; y0 = 0.605; y1 = 0.640 },
        @{ x0 = 0.432; x1 = 0.456; y0 = 0.605; y1 = 0.640 },
        @{ x0 = 0.496; x1 = 0.520; y0 = 0.605; y1 = 0.640 },
        @{ x0 = 0.560; x1 = 0.584; y0 = 0.605; y1 = 0.640 }
    )
    $out = @()
    foreach ($box in $boxes) {
        $xStart = [Math]::Max(0, [int]($Bitmap.Width * $box.x0))
        $xEnd = [Math]::Min($Bitmap.Width - 1, [int]($Bitmap.Width * $box.x1))
        $yStart = [Math]::Max(0, [int]($Bitmap.Height * $box.y0))
        $yEnd = [Math]::Min($Bitmap.Height - 1, [int]($Bitmap.Height * $box.y1))
        $gCnt = 0
        $rCnt = 0
        for ($y = $yStart; $y -le $yEnd; $y++) {
            for ($x = $xStart; $x -le $xEnd; $x++) {
                $px = $Bitmap.GetPixel($x, $y)
                if ($px.G -gt 140 -and ($px.G - $px.R) -gt 60 -and ($px.G - $px.B) -gt 40) { $gCnt++ }
                if ($px.R -gt 160 -and ($px.R - $px.G) -gt 80 -and ($px.R - $px.B) -gt 60) { $rCnt++ }
            }
        }
        if ($gCnt -ge 35 -and $gCnt -gt ($rCnt * 2)) {
            $out += 'met'
        } elseif ($rCnt -ge 35 -and $rCnt -gt ($gCnt * 2)) {
            $out += 'missing'
        } else {
            $out += 'unknown'
        }
    }
    return ,$out
}

function Analyze-Bitmap {
    param([System.Drawing.Bitmap]$Bitmap)
    $sw = [System.Diagnostics.Stopwatch]::StartNew()

    $rois = @{
        upgrade_header      = @{ rx = 0.16; ry = 0.12; rw = 0.68; rh = 0.18; scale = 1.8; filter = 'none' }
        upgrade_left        = @{ rx = 0.24; ry = 0.52; rw = 0.24; rh = 0.16; scale = 2.8; filter = 'white_on_black_inv' }
        upgrade_right       = @{ rx = 0.49; ry = 0.52; rw = 0.24; rh = 0.16; scale = 2.8; filter = 'white_on_black_inv' }
        upgrade_left_meta   = @{ rx = 0.25; ry = 0.58; rw = 0.22; rh = 0.10; scale = 2.4; filter = 'bright_inv' }
        upgrade_right_meta  = @{ rx = 0.50; ry = 0.58; rw = 0.22; rh = 0.10; scale = 2.4; filter = 'bright_inv' }
        upgrade_cost        = @{ rx = 0.36; ry = 0.65; rw = 0.26; rh = 0.18; scale = 2.4; filter = 'white_on_black_inv' }
        upgrade_cost_raw    = @{ rx = 0.36; ry = 0.65; rw = 0.26; rh = 0.18; scale = 2.2; filter = 'none' }
        droid_card_name     = @{ rx = 0.11; ry = 0.24; rw = 0.29; rh = 0.15; scale = 2.6; filter = 'white_on_black_inv' }
        droid_card_meta     = @{ rx = 0.11; ry = 0.34; rw = 0.30; rh = 0.34; scale = 2.4; filter = 'none' }
        droid_card_actions  = @{ rx = 0.43; ry = 0.18; rw = 0.39; rh = 0.62; scale = 2.2; filter = 'none' }
        hud_bottom_left     = @{ rx = 0.00; ry = 0.77; rw = 0.38; rh = 0.23; scale = 2.2; filter = 'none' }
        hud_numbers         = @{ rx = 0.00; ry = 0.77; rw = 0.30; rh = 0.16; scale = 2.6; filter = 'white_on_black_inv' }
        sandcrawler_feed    = @{ rx = 0.00; ry = 0.31; rw = 0.36; rh = 0.19; scale = 2.4; filter = 'none' }
        rebirth_header      = @{ rx = 0.00; ry = 0.00; rw = 0.28; rh = 0.09; scale = 2.6; filter = 'none' }
        rebirth_path        = @{ rx = 0.82; ry = 0.00; rw = 0.15; rh = 0.08; scale = 2.8; filter = 'white_soft_inv' }
    }

    $results = @{}
    foreach ($key in $rois.Keys) {
        $cfg = $rois[$key]
        $roiBmp = New-RoiBitmap -Source $Bitmap -Rx $cfg.rx -Ry $cfg.ry -Rw $cfg.rw -Rh $cfg.rh -Scale $cfg.scale -Filter $cfg.filter
        try {
            $lines = Invoke-OcrBitmap -Bitmap $roiBmp
            $results[$key] = $lines
        } finally {
            $roiBmp.Dispose()
        }
    }

    $badges = @{}
    $upgHeaderText = ($results['upgrade_header'] -join ' ')
    $cardMetaText = ($results['droid_card_meta'] -join ' ')
    $rbHeaderText = ($results['rebirth_header'] -join ' ')
    $rbPathText = ($results['rebirth_path'] -join ' ')

    $isSuperRebirth = ($upgHeaderText -match 'SUPER') -or (($upgHeaderText -match 'REBIRTH') -and ($cardMetaText -match 'REQUIREMENTS'))
    if ($isSuperRebirth) {
        $superRois = @{
            super_workshop = @{ rx = 0.80; ry = 0.18; rw = 0.16; rh = 0.08; scale = 2.5; filter = 'none' }
            super_reqs_inv = @{ rx = 0.10; ry = 0.41; rw = 0.22; rh = 0.33; scale = 2.4; filter = 'white_soft_inv' }
            super_gain     = @{ rx = 0.37; ry = 0.20; rw = 0.26; rh = 0.56; scale = 2.2; filter = 'none' }
        }
        foreach ($key in $superRois.Keys) {
            $cfg = $superRois[$key]
            $roiBmp = New-RoiBitmap -Source $Bitmap -Rx $cfg.rx -Ry $cfg.ry -Rw $cfg.rw -Rh $cfg.rh -Scale $cfg.scale -Filter $cfg.filter
            try {
                $results[$key] = Invoke-OcrBitmap -Bitmap $roiBmp
            } finally {
                $roiBmp.Dispose()
            }
        }
    } elseif ((($rbHeaderText -match 'REBIRTH') -or ($rbPathText -match 'PATH')) -and ($upgHeaderText -notmatch 'SUPER')) {
        $rankBmp = New-RoiBitmap -Source $Bitmap -Rx 0.14 -Ry 0.00 -Rw 0.16 -Rh 0.08 -Scale 3.2 -Filter 'white_soft_inv'
        try {
            $results['rebirth_rank'] = Invoke-OcrBitmap -Bitmap $rankBmp
        } finally {
            $rankBmp.Dispose()
        }
        $badges['rebirthNeed'] = Get-RebirthNeedBadges -Bitmap $Bitmap
    }

    $sw.Stop()
    return @{
        ok = $true
        width = $Bitmap.Width
        height = $Bitmap.Height
        elapsedMs = $sw.ElapsedMilliseconds
        rois = $results
        badges = $badges
    }
}

# Read commands line-by-line from stdin
while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { break }
    $trimmed = $line.Trim()
    if (-not $trimmed) { continue }

    try {
        $req = $trimmed | ConvertFrom-Json
        if ($req.cmd -eq 'exit') { break }

        if ($req.cmd -eq 'scan_file') {
            if (-not (Test-Path $req.path)) {
                (@{ ok = $false; error = "File not found: $($req.path)" } | ConvertTo-Json -Compress -Depth 5)
                continue
            }
            $bmp = [System.Drawing.Bitmap]::FromFile($req.path)
            try {
                $out = Analyze-Bitmap -Bitmap $bmp
                ($out | ConvertTo-Json -Compress -Depth 6)
            } finally {
                $bmp.Dispose()
            }
        }
        elseif ($req.cmd -eq 'scan_screen') {
            $monIdx = if ($null -ne $req.monitorIndex) { [int]$req.monitorIndex } else { 0 }
            $bmp = Capture-ScreenBitmap -MonitorIndex $monIdx
            try {
                $out = Analyze-Bitmap -Bitmap $bmp
                ($out | ConvertTo-Json -Compress -Depth 6)
            } finally {
                $bmp.Dispose()
            }
        }
        else {
            (@{ ok = $false; error = "Unknown cmd: $($req.cmd)" } | ConvertTo-Json -Compress)
        }
    } catch {
        (@{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress)
    }
}
