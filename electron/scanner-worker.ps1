$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Runtime.WindowsRuntime

[Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null

Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @"
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

public static class FastOcrHelper {
    // Returns [uiX0, uiY0, uiW, uiH] representing the 16:9 centered modal safe-area on ultrawide displays
    public static int[] GetModalSafeRect(int w, int h) {
        double aspect = (double)w / Math.Max(1, h);
        if (aspect > 1.85) {
            int safeW = (int)Math.Round(h * (16.0 / 9.0));
            int x0 = Math.Max(0, (w - safeW) / 2);
            return new int[] { x0, 0, Math.Min(w, safeW), h };
        }
        return new int[] { 0, 0, w, h };
    }

    public static string[] DetectScreenAndHash(Bitmap bmp) {
        int w = bmp.Width, h = bmp.Height;
        int[] safe = GetModalSafeRect(w, h);
        int ux = safe[0], uy = safe[1], uw = safe[2], uh = safe[3];

        var rect = new Rectangle(0, 0, w, h);
        var bd = bmp.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
        try {
            int stride = bd.Stride;
            byte[] buf = new byte[stride * h];
            Marshal.Copy(bd.Scan0, buf, 0, buf.Length);

            Func<double, double, double, double, Func<int, int, int, bool>, int> countBox = (rx0, ry0, rx1, ry1, pred) => {
                int x0 = Math.Max(0, ux + (int)(uw * rx0)), x1 = Math.Min(w, ux + (int)(uw * rx1));
                int y0 = Math.Max(0, uy + (int)(uh * ry0)), y1 = Math.Min(h, uy + (int)(uh * ry1));
                int stepX = Math.Max(1, (x1 - x0) / 24);
                int stepY = Math.Max(1, (y1 - y0) / 16);
                int hits = 0;
                for (int y = y0; y < y1; y += stepY) {
                    int ro = y * stride;
                    for (int x = x0; x < x1; x += stepX) {
                        int i = ro + x * 3;
                        if (pred(buf[i + 2], buf[i + 1], buf[i])) hits++;
                    }
                }
                return hits;
            };

            string kind = "hud";

            // 1. Sell Confirmation Modal ("SELL DROID?" orange title + side-by-side gray CLOSE on left & yellow SELL on right)
            int sellOrange = countBox(0.16, 0.42, 0.76, 0.60, (r, g, b) => r > 195 && g > 110 && g < 220 && b < 75);
            int sellBtnYellow = countBox(0.42, 0.67, 0.74, 0.81, (r, g, b) => r > 195 && g > 175 && b < 70);
            int sellBtnGrayLeft = countBox(0.16, 0.67, 0.43, 0.81, (r, g, b) =>
                Math.Abs(r - g) < 24 && Math.Abs(g - b) < 24 && r > 90 && r < 235
            );
            int sellTealPanel = countBox(0.10, 0.34, 0.78, 0.84, (r, g, b) => b > r + 12 && b > 40 && r < 65 && g < 110);

            if ((sellBtnYellow >= 42 && sellBtnGrayLeft >= 42 && sellOrange >= 14) ||
                (sellOrange >= 24 && sellTealPanel >= 85 && (sellBtnYellow >= 32 || sellBtnGrayLeft >= 32))) {
                kind = "sell_modal";
            }

            // 2. Upgrade Modal (centered yellow UPGRADE button stacked above gray CLOSE button)
            if (kind == "hud") {
                int upgYellow = countBox(0.36, 0.73, 0.61, 0.84, (r, g, b) => r > 205 && g > 185 && b < 55);
                if (upgYellow >= 120 && sellBtnGrayLeft < 40) kind = "upgrade_modal";
            }

            // 3. Rebirth Modal (bright green GAIN/cards banner)
            if (kind == "hud") {
                int rbGreen = countBox(0.05, 0.25, 0.95, 0.52, (r, g, b) => g > 185 && r < 65 && b < 115);
                if (rbGreen >= 45) kind = "rebirth_modal";
            }

            // 4. Droid Card vs Super Rebirth Modal
            if (kind == "hud") {
                int cardDark = countBox(0.09, 0.14, 0.85, 0.85, (r, g, b) => r < 30 && g < 30 && b < 30);
                int cardYellow = countBox(0.45, 0.16, 0.89, 0.81, (r, g, b) => r > 190 && g > 140 && b < 65);
                int cardCloseGray = countBox(0.49, 0.73, 0.87, 0.90, (r, g, b) =>
                    Math.Abs(r - g) < 20 && Math.Abs(g - b) < 20 && r > 110 && r < 225
                );
                int srbDark = countBox(0.05, 0.10, 0.95, 0.90, (r, g, b) => r < 30 && g < 20 && b < 45);
                int srbPurple = countBox(0.02, 0.02, 0.98, 0.12, (r, g, b) => r > 60 && b > 120 && g < 70);

                if (srbDark >= 240 && srbPurple >= 3 && cardYellow < 22 && cardCloseGray < 25) {
                    kind = "super_rebirth_modal";
                } else if (cardDark >= 55 && (cardYellow >= 24 || (cardCloseGray >= 22 && cardYellow >= 10))) {
                    kind = "droid_card";
                } else if (srbDark >= 240 && srbPurple >= 2) {
                    kind = "super_rebirth_modal";
                }
            }

            // Compute fast perceptual hash over STATIC text/UI regions (excludes rotating 3D droid model & hover shimmer)
            ulong hash = 14695981039346656037UL;
            Action<double, double, double, double, int, int> hashBox = (hx0, hy0, hx1, hy1, nx, ny) => {
                int sx0 = Math.Max(0, ux + (int)(uw * hx0)), sx1 = Math.Min(w - 1, ux + (int)(uw * hx1));
                int sy0 = Math.Max(0, uy + (int)(uh * hy0)), sy1 = Math.Min(h - 1, uy + (int)(uh * hy1));
                int dx = Math.Max(1, (sx1 - sx0) / Math.Max(1, nx));
                int dy = Math.Max(1, (sy1 - sy0) / Math.Max(1, ny));
                for (int y = sy0; y < sy1; y += dy) {
                    int ro = y * stride;
                    for (int x = sx0; x < sx1; x += dx) {
                        int i = ro + x * 3;
                        // Quantize to 3 bits per channel to tolerate subtle glow/sparkle while catching any text/tier change
                        uint q = (uint)(((buf[i + 2] >> 5) << 6) | ((buf[i + 1] >> 5) << 3) | (buf[i] >> 5));
                        hash ^= q;
                        hash *= 1099511628211UL;
                    }
                }
            };

            if (kind == "droid_card") {
                // Static left title/tier/stats text + right Sell value strip (avoids animated 3D droid preview)
                hashBox(0.06, 0.21, 0.42, 0.44, 12, 8);
                hashBox(0.64, 0.65, 0.88, 0.78, 8, 4);
            } else if (kind == "rebirth_modal") {
                // Top-left RB Rank header + NEED badges strip
                hashBox(0.02, 0.01, 0.30, 0.09, 10, 4);
                hashBox(0.35, 0.59, 0.65, 0.74, 12, 5);
            } else {
                hashBox(0.14, 0.20, 0.84, 0.80, 10, 8);
            }

            return new string[] { kind, hash.ToString("X16") };
        } finally {
            bmp.UnlockBits(bd);
        }
    }

    public static void FilterBitmap(Bitmap bmp, string mode) {
        if (string.IsNullOrEmpty(mode) || mode == "none") return;
        int w = bmp.Width, h = bmp.Height;
        var rect = new Rectangle(0, 0, w, h);
        var bd = bmp.LockBits(rect, ImageLockMode.ReadWrite, PixelFormat.Format24bppRgb);
        try {
            int stride = bd.Stride;
            byte[] buf = new byte[stride * h];
            Marshal.Copy(bd.Scan0, buf, 0, buf.Length);

            if (mode == "adaptive_bright_inv") {
                int radius = 14, delta = 24, minFloor = 100;
                int[] val = new int[w * h];
                long[] integ = new long[(w + 1) * (h + 1)];
                for (int y = 0; y < h; y++) {
                    int ro = y * stride;
                    long rowSum = 0;
                    for (int x = 0; x < w; x++) {
                        int i = ro + x * 3;
                        int maxC = Math.Max(buf[i + 2], Math.Max(buf[i + 1], buf[i]));
                        val[y * w + x] = maxC;
                        rowSum += maxC;
                        integ[(y + 1) * (w + 1) + (x + 1)] = integ[y * (w + 1) + (x + 1)] + rowSum;
                    }
                }
                for (int y = 0; y < h; y++) {
                    int y0 = Math.Max(0, y - radius);
                    int y1 = Math.Min(h - 1, y + radius);
                    int ro = y * stride;
                    for (int x = 0; x < w; x++) {
                        int x0 = Math.Max(0, x - radius);
                        int x1 = Math.Min(w - 1, x + radius);
                        int area = (x1 - x0 + 1) * (y1 - y0 + 1);
                        long sum = integ[(y1 + 1) * (w + 1) + (x1 + 1)]
                                 - integ[y0 * (w + 1) + (x1 + 1)]
                                 - integ[(y1 + 1) * (w + 1) + x0]
                                 + integ[y0 * (w + 1) + x0];
                        int avg = (int)(sum / area);
                        int cur = val[y * w + x];
                        byte outV = (cur >= minFloor && cur >= avg + delta) ? (byte)0 : (byte)255;
                        int i = ro + x * 3;
                        buf[i] = outV; buf[i + 1] = outV; buf[i + 2] = outV;
                    }
                }
            } else {
                int threshold = mode == "white_on_black_inv" ? 205 : (mode == "white_soft_inv" ? 175 : 165);
                int maxDiff = mode == "white_on_black_inv" ? 48 : (mode == "white_soft_inv" ? 64 : 120);
                for (int y = 0; y < h; y++) {
                    int ro = y * stride;
                    for (int x = 0; x < w; x++) {
                        int i = ro + x * 3;
                        byte b = buf[i], g = buf[i + 1], r = buf[i + 2];
                        int maxC = Math.Max(r, Math.Max(g, b));
                        int minC = Math.Min(r, Math.Min(g, b));
                        bool isText = (minC >= threshold) && ((maxC - minC) <= maxDiff);
                        byte outV = isText ? (byte)0 : (byte)255;
                        buf[i] = outV; buf[i + 1] = outV; buf[i + 2] = outV;
                    }
                }
            }
            Marshal.Copy(buf, 0, bd.Scan0, buf.Length);
        } finally {
            bmp.UnlockBits(bd);
        }
    }

    public static string[] GetRebirthNeedBadges(Bitmap bmp) {
        int[] safe = GetModalSafeRect(bmp.Width, bmp.Height);
        int ux = safe[0], uy = safe[1], uw = safe[2], uh = safe[3];
        double[,] boxes = new double[,] {
            { 0.365, 0.390, 0.605, 0.640 },
            { 0.432, 0.456, 0.605, 0.640 },
            { 0.496, 0.520, 0.605, 0.640 },
            { 0.560, 0.584, 0.605, 0.640 }
        };
        string[] results = new string[4];
        var rect = new Rectangle(0, 0, bmp.Width, bmp.Height);
        var bd = bmp.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
        try {
            int stride = bd.Stride;
            byte[] buf = new byte[stride * bmp.Height];
            Marshal.Copy(bd.Scan0, buf, 0, buf.Length);
            for (int k = 0; k < 4; k++) {
                int xStart = Math.Max(0, ux + (int)(uw * boxes[k, 0]));
                int xEnd = Math.Min(bmp.Width - 1, ux + (int)(uw * boxes[k, 1]));
                int yStart = Math.Max(0, uy + (int)(uh * boxes[k, 2]));
                int yEnd = Math.Min(bmp.Height - 1, uy + (int)(uh * boxes[k, 3]));
                int gCnt = 0, rCnt = 0;
                for (int y = yStart; y <= yEnd; y++) {
                    int ro = y * stride;
                    for (int x = xStart; x <= xEnd; x++) {
                        int i = ro + x * 3;
                        byte b = buf[i], g = buf[i + 1], r = buf[i + 2];
                        if (g > 140 && (g - r) > 60 && (g - b) > 40) gCnt++;
                        if (r > 160 && (r - g) > 80 && (r - b) > 60) rCnt++;
                    }
                }
                if (gCnt >= 35 && gCnt > rCnt * 2) results[k] = "met";
                else if (rCnt >= 35 && rCnt > gCnt * 2) results[k] = "missing";
                else results[k] = "unknown";
            }
        } finally {
            bmp.UnlockBits(bd);
        }
        return results;
    }

    public static int[] FindRebirthAnchor(Bitmap src) {
        int x0 = (int)(src.Width * 0.08), x1 = (int)(src.Width * 0.28);
        int y0 = (int)(src.Height * 0.78), y1 = (int)(src.Height * 0.91);
        int w = Math.Max(1, x1 - x0), h = Math.Max(1, y1 - y0);
        int[] colCounts = new int[w];
        int[] rowCounts = new int[h];
        var rect = new Rectangle(x0, y0, w, h);
        var bd = src.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
        try {
            int st = bd.Stride;
            byte[] buf = new byte[st * h];
            Marshal.Copy(bd.Scan0, buf, 0, buf.Length);
            for (int y = 0; y < h; y++) {
                int ro = y * st;
                for (int x = 0; x < w; x++) {
                    int i = ro + x * 3;
                    byte b = buf[i], g = buf[i + 1], r = buf[i + 2];
                    if (g > 165 && (g - r) > 70 && (g - b) > 50) {
                        colCounts[x]++;
                        rowCounts[y]++;
                    }
                }
            }
        } finally {
            src.UnlockBits(bd);
        }

        int minY = -1, maxY = -1;
        for (int y = 0; y < h; y++) {
            if (rowCounts[y] >= 3) {
                if (minY == -1) minY = y;
                maxY = y;
            }
        }
        if (minY == -1) return null;
        int iconH = maxY - minY + 1;
        if (iconH < 6 || iconH > (int)(src.Height * 0.06)) return null;

        int iconStart = -1, iconEnd = -1;
        for (int x = 0; x < w; x++) {
            if (colCounts[x] >= 2) {
                if (iconStart == -1) iconStart = x;
                iconEnd = x;
            } else if (iconStart != -1 && (x - iconStart) >= iconH * 0.65) {
                break;
            }
        }
        if (iconStart == -1 || (iconEnd - iconStart) > iconH * 1.8) return null;
        return new int[] { x0 + iconStart, y0 + minY, iconH, x0 + iconEnd };
    }

    public static Bitmap CropAnchoredHudBox(Bitmap src, int sx, int sy, int sw, int sh, double scale, string mode, string prefix) {
        sx = Math.Max(0, Math.Min(src.Width - 2, sx));
        sy = Math.Max(0, Math.Min(src.Height - 2, sy));
        sw = Math.Max(6, Math.Min(src.Width - sx, sw));
        sh = Math.Max(6, Math.Min(src.Height - sy, sh));
        double cappedScale = Math.Min(scale, 3.0);
        int dw = Math.Max(8, (int)Math.Round(sw * cappedScale));
        int dh = Math.Max(8, (int)Math.Round(sh * cappedScale));
        var crop = new Bitmap(dw, dh, PixelFormat.Format24bppRgb);
        using (var g = Graphics.FromImage(crop)) {
            g.InterpolationMode = InterpolationMode.Bilinear;
            g.DrawImage(src, new Rectangle(0, 0, dw, dh), new Rectangle(sx, sy, sw, sh), GraphicsUnit.Pixel);
        }
        if (!string.IsNullOrEmpty(mode) && mode != "none") {
            var bd = crop.LockBits(new Rectangle(0, 0, dw, dh), ImageLockMode.ReadWrite, PixelFormat.Format24bppRgb);
            try {
                int st = bd.Stride;
                byte[] buf = new byte[st * dh];
                Marshal.Copy(bd.Scan0, buf, 0, buf.Length);
                for (int y = 0; y < dh; y++) {
                    int ro = y * st;
                    for (int x = 0; x < dw; x++) {
                        int i = ro + x * 3;
                        byte b = buf[i], g = buf[i + 1], r = buf[i + 2];
                        int maxC = Math.Max(r, Math.Max(g, b)), minC = Math.Min(r, Math.Min(g, b));
                        bool isText = false;
                        if (mode == "white") isText = (minC >= 190 && (maxC - minC) <= 60);
                        else if (mode == "white_soft") isText = (minC >= 165 && (maxC - minC) <= 80);
                        else if (mode == "green") isText = (g >= 170 && (g - r) >= 55 && (g - b) >= 40);
                        byte v = isText ? (byte)0 : (byte)255;
                        buf[i] = v; buf[i + 1] = v; buf[i + 2] = v;
                    }
                }
                Marshal.Copy(buf, 0, bd.Scan0, buf.Length);
            } finally {
                crop.UnlockBits(bd);
            }
        }
        if (!string.IsNullOrEmpty(prefix)) {
            int pad = 14;
            int prefW = (int)(dh * 2.4);
            var canvas = new Bitmap(prefW + dw + pad, dh + pad * 2, PixelFormat.Format24bppRgb);
            using (var g = Graphics.FromImage(canvas)) {
                g.Clear(Color.White);
                using (var font = new Font("Segoe UI", (float)(dh * 0.65), FontStyle.Bold, GraphicsUnit.Pixel)) {
                    g.DrawString(prefix, font, Brushes.Black, 8, pad);
                }
                g.DrawImage(crop, prefW - 10, pad);
            }
            crop.Dispose();
            return canvas;
        }
        return crop;
    }
}
"@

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

$script:lastModalKind = ''
$script:lastModalHash = ''

function New-RoiBitmap {
    param(
        [System.Drawing.Bitmap]$Source,
        [int[]]$SafeRect,
        [double]$Rx,
        [double]$Ry,
        [double]$Rw,
        [double]$Rh,
        [double]$Scale = 1.6,
        [string]$Filter = 'none'
    )
    $ux = $SafeRect[0]; $uy = $SafeRect[1]; $uw = $SafeRect[2]; $uh = $SafeRect[3]
    $sx = [Math]::Max(0, $ux + [int][Math]::Floor($uw * $Rx))
    $sy = [Math]::Max(0, $uy + [int][Math]::Floor($uh * $Ry))
    $sw = [Math]::Max(8, [int][Math]::Min($Source.Width - $sx, [Math]::Ceiling($uw * $Rw)))
    $sh = [Math]::Max(8, [int][Math]::Min($Source.Height - $sy, [Math]::Ceiling($uh * $Rh)))

    # Normalize upscale so 4K monitors don't blow up WinRT OCR latency
    $resNorm = 1080.0 / [Math]::Max(720.0, [double]$uh)
    $effScale = [Math]::Max(0.85, [Math]::Min(2.4, $Scale * $resNorm))
    $dw = [Math]::Max(16, [int][Math]::Round($sw * $effScale))
    $dh = [Math]::Max(16, [int][Math]::Round($sh * $effScale))

    $crop = New-Object System.Drawing.Bitmap($dw, $dh, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $g = [System.Drawing.Graphics]::FromImage($crop)
    try {
        $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::Bilinear
        $g.DrawImage($Source, (New-Object System.Drawing.Rectangle(0, 0, $dw, $dh)), (New-Object System.Drawing.Rectangle($sx, $sy, $sw, $sh)), [System.Drawing.GraphicsUnit]::Pixel)
    } finally {
        $g.Dispose()
    }

    if ($Filter -ne 'none') {
        [FastOcrHelper]::FilterBitmap($crop, $Filter)
    }

    return $crop
}

function Invoke-OcrBitmap {
    param([System.Drawing.Bitmap]$Bitmap)
    $ms = New-Object System.IO.MemoryStream
    $Bitmap.Save($ms, [System.Drawing.Imaging.ImageFormat]::Bmp)
    $ms.Position = 0
    $ras = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($ms)
    $decoder = Await-WinRt ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($ras)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $swBmp = Await-WinRt ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $ocrRes = Await-WinRt ($ocrEngine.RecognizeAsync($swBmp)) ([Windows.Media.Ocr.OcrResult])
    $lines = @()
    foreach ($line in $ocrRes.Lines) {
        $t = ([regex]::Replace($line.Text, '[\x00-\x1F]', ' ')).Trim()
        if ($t) { $lines += $t }
    }
    $swBmp.Dispose()
    $ras.Dispose()
    $ms.Dispose()
    return ,$lines
}

function Capture-ScreenBitmap {
    param(
        [int]$MonitorIndex = 0,
        $Bounds = $null
    )
    if ($null -ne $Bounds -and $Bounds.width -gt 0 -and $Bounds.height -gt 0) {
        $bx = [int]$Bounds.x
        $by = [int]$Bounds.y
        $bw = [int]$Bounds.width
        $bh = [int]$Bounds.height
        $bmp = New-Object System.Drawing.Bitmap($bw, $bh, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        try {
            $g.CopyFromScreen((New-Object System.Drawing.Point($bx, $by)), [System.Drawing.Point]::Empty, (New-Object System.Drawing.Size($bw, $bh)))
        } finally {
            $g.Dispose()
        }
        return $bmp
    }
    $screens = [System.Windows.Forms.Screen]::AllScreens
    $target = if ($MonitorIndex -ge 0 -and $MonitorIndex -lt $screens.Length) { $screens[$MonitorIndex] } else { [System.Windows.Forms.Screen]::PrimaryScreen }
    $boundsRect = $target.Bounds
    $bmp = New-Object System.Drawing.Bitmap($boundsRect.Width, $boundsRect.Height, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    try {
        $g.CopyFromScreen($boundsRect.Location, [System.Drawing.Point]::Empty, $boundsRect.Size)
    } finally {
        $g.Dispose()
    }
    return $bmp
}

function Invoke-RoiMap {
    param(
        [System.Drawing.Bitmap]$Bitmap,
        [int[]]$SafeRect,
        [hashtable]$Rois,
        [hashtable]$Results
    )
    foreach ($key in $Rois.Keys) {
        $cfg = $Rois[$key]
        $roiBmp = New-RoiBitmap -Source $Bitmap -SafeRect $SafeRect -Rx $cfg.rx -Ry $cfg.ry -Rw $cfg.rw -Rh $cfg.rh -Scale $cfg.scale -Filter $cfg.filter
        try {
            $Results[$key] = Invoke-OcrBitmap -Bitmap $roiBmp
        } finally {
            $roiBmp.Dispose()
        }
    }
}

function Capture-CardJpegBase64 {
    param(
        [System.Drawing.Bitmap]$Bitmap,
        [int[]]$SafeRect
    )
    $ux = $SafeRect[0]; $uy = $SafeRect[1]; $uw = $SafeRect[2]; $uh = $SafeRect[3]
    $cx = [Math]::Max(0, $ux + [int]($uw * 0.06))
    $cy = [Math]::Max(0, $uy + [int]($uh * 0.14))
    $cw = [Math]::Min($Bitmap.Width - $cx, [int]($uw * 0.84))
    $ch = [Math]::Min($Bitmap.Height - $cy, [int]($uh * 0.72))
    # Downscale to compact 640px-wide JPEG (~25KB) for fast upload if Gemini Decision 1 is needed
    $dw = [Math]::Min(640, $cw)
    $dh = [Math]::Max(64, [int][Math]::Round($ch * ($dw / [Math]::Max(1.0, [double]$cw))))
    $cardBmp = New-Object System.Drawing.Bitmap($dw, $dh, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $cms = New-Object System.IO.MemoryStream
    try {
        $cg = [System.Drawing.Graphics]::FromImage($cardBmp)
        try {
            $cg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::Bilinear
            $cg.DrawImage($Bitmap, (New-Object System.Drawing.Rectangle(0, 0, $dw, $dh)), (New-Object System.Drawing.Rectangle($cx, $cy, $cw, $ch)), [System.Drawing.GraphicsUnit]::Pixel)
        } finally {
            $cg.Dispose()
        }
        $cardBmp.Save($cms, [System.Drawing.Imaging.ImageFormat]::Jpeg)
        return [Convert]::ToBase64String($cms.ToArray())
    } finally {
        $cms.Dispose()
        $cardBmp.Dispose()
    }
}

function Analyze-Bitmap {
    param(
        [System.Drawing.Bitmap]$Bitmap,
        [bool]$ForceCardCheck = $false,
        [bool]$IncludeCardImage = $false,
        [bool]$SkipHudOcr = $false
    )
    $sw = [System.Diagnostics.Stopwatch]::StartNew()

    $safeRect = [FastOcrHelper]::GetModalSafeRect($Bitmap.Width, $Bitmap.Height)
    $fullRect = [int[]]@(0, 0, $Bitmap.Width, $Bitmap.Height)
    $det = [FastOcrHelper]::DetectScreenAndHash($Bitmap)
    $screenKind = $det[0]
    $frameHash = $det[1]
    $results = @{}
    $badges = @{}
    $cardImageBase64 = $null

    # Fast-path static modal skip: if user is still viewing the exact same modal frame, return in ~18ms without burning OCR
    if (-not $ForceCardCheck -and $screenKind -ne 'hud' -and $screenKind -eq $script:lastModalKind -and $frameHash -eq $script:lastModalHash) {
        $sw.Stop()
        return @{
            ok = $true
            screenKind = $screenKind
            unchanged = $true
            frameHash = $frameHash
            width = $Bitmap.Width
            height = $Bitmap.Height
            elapsedMs = $sw.ElapsedMilliseconds
            rois = $results
            badges = $badges
        }
    }

    if ($screenKind -eq 'hud') {
        $script:lastModalKind = ''
        $script:lastModalHash = ''
    } else {
        $script:lastModalKind = $screenKind
        $script:lastModalHash = $frameHash
    }

    # Ultra-fast Pass 1 ROIs for Droid Card (3 compact crops -> ~130-190ms total!)
    $cardFastRois = @{
        droid_card_name_raw = @{ rx = 0.05; ry = 0.20; rw = 0.40; rh = 0.25; scale = 1.6; filter = 'none' }
        droid_card_actions  = @{ rx = 0.43; ry = 0.15; rw = 0.47; rh = 0.75; scale = 1.25; filter = 'none' }
        droid_card_sell_btn = @{ rx = 0.63; ry = 0.63; rw = 0.28; rh = 0.19; scale = 1.9; filter = 'white_soft_inv' }
    }

    # Pass 2 Fallback ROIs (triggered if Pass 1 header dropped the italic droid name or glowing variant text)
    $cardFallbackRois = @{
        droid_card_name          = @{ rx = 0.05; ry = 0.20; rw = 0.40; rh = 0.18; scale = 1.8; filter = 'white_on_black_inv' }
        droid_card_tier_adaptive = @{ rx = 0.06; ry = 0.30; rw = 0.38; rh = 0.15; scale = 1.9; filter = 'adaptive_bright_inv' }
        droid_card_income        = @{ rx = 0.06; ry = 0.48; rw = 0.34; rh = 0.20; scale = 2.0; filter = 'white_on_black_inv' }
        droid_card_meta          = @{ rx = 0.05; ry = 0.34; rw = 0.38; rh = 0.35; scale = 1.5; filter = 'none' }
    }

    $sellRois = @{
        sell_header = @{ rx = 0.15; ry = 0.41; rw = 0.70; rh = 0.27; scale = 1.35; filter = 'none' }
    }

    switch ($screenKind) {
        'sell_modal' {
            Invoke-RoiMap -Bitmap $Bitmap -SafeRect $safeRect -Rois $sellRois -Results $results
        }
        'droid_card' {
            # ALWAYS run Fast Pass OCR first (~150ms), even when Gemini Decision 1 is enabled
            Invoke-RoiMap -Bitmap $Bitmap -SafeRect $safeRect -Rois $cardFastRois -Results $results

            $headerLines = $results['droid_card_name_raw']
            $headerJoined = if ($headerLines) { ($headerLines -join ' ').ToUpper() } else { '' }
            $tierPattern = '(DEFAULT|GOLD|DIAMOND|RAINBOW|BESKAR|GALACTIC|STELLAR|KYBER|SCOURGE)'
            $hasTierWord = $headerJoined -match $tierPattern
            $firstLine = if ($headerLines -and $headerLines.Count -gt 0) { $headerLines[0].Trim().ToUpper() } else { '' }
            $firstLineIsTierOnly = $firstLine -match "^$tierPattern$"
            if ($ForceCardCheck -or -not $headerLines -or $headerLines.Count -lt 2 -or -not $hasTierWord -or $firstLineIsTierOnly) {
                Invoke-RoiMap -Bitmap $Bitmap -SafeRect $safeRect -Rois $cardFallbackRois -Results $results
            }
            if ($IncludeCardImage) {
                $cardImageBase64 = Capture-CardJpegBase64 -Bitmap $Bitmap -SafeRect $safeRect
            }
        }
        'upgrade_modal' {
            $rois = @{
                upgrade_header     = @{ rx = 0.16; ry = 0.12; rw = 0.68; rh = 0.18; scale = 1.4; filter = 'none' }
                upgrade_left       = @{ rx = 0.24; ry = 0.52; rw = 0.24; rh = 0.16; scale = 2.0; filter = 'white_on_black_inv' }
                upgrade_right      = @{ rx = 0.49; ry = 0.52; rw = 0.24; rh = 0.16; scale = 2.0; filter = 'white_on_black_inv' }
                upgrade_left_meta  = @{ rx = 0.25; ry = 0.56; rw = 0.22; rh = 0.11; scale = 2.0; filter = 'adaptive_bright_inv' }
                upgrade_right_meta = @{ rx = 0.50; ry = 0.56; rw = 0.22; rh = 0.11; scale = 2.0; filter = 'adaptive_bright_inv' }
                upgrade_cost_raw   = @{ rx = 0.36; ry = 0.65; rw = 0.26; rh = 0.18; scale = 1.6; filter = 'none' }
            }
            Invoke-RoiMap -Bitmap $Bitmap -SafeRect $safeRect -Rois $rois -Results $results
        }
        'rebirth_modal' {
            $rois = @{
                rebirth_header = @{ rx = 0.00; ry = 0.00; rw = 0.28; rh = 0.09; scale = 2.0; filter = 'none' }
                rebirth_rank   = @{ rx = 0.14; ry = 0.00; rw = 0.16; rh = 0.08; scale = 2.4; filter = 'white_soft_inv' }
                rebirth_path   = @{ rx = 0.82; ry = 0.00; rw = 0.15; rh = 0.08; scale = 2.2; filter = 'white_soft_inv' }
            }
            Invoke-RoiMap -Bitmap $Bitmap -SafeRect $safeRect -Rois $rois -Results $results
            $badges['rebirthNeed'] = [FastOcrHelper]::GetRebirthNeedBadges($Bitmap)
        }
        'super_rebirth_modal' {
            $rois = @{
                upgrade_header = @{ rx = 0.16; ry = 0.12; rw = 0.68; rh = 0.18; scale = 1.5; filter = 'none' }
                super_workshop = @{ rx = 0.80; ry = 0.18; rw = 0.16; rh = 0.08; scale = 2.0; filter = 'none' }
                super_reqs_inv = @{ rx = 0.10; ry = 0.41; rw = 0.22; rh = 0.33; scale = 1.9; filter = 'white_soft_inv' }
                super_gain     = @{ rx = 0.37; ry = 0.20; rw = 0.26; rh = 0.56; scale = 1.6; filter = 'none' }
            }
            Invoke-RoiMap -Bitmap $Bitmap -SafeRect $safeRect -Rois $rois -Results $results
        }
        default {
            if (-not $SkipHudOcr -or $ForceCardCheck) {
                $rois = @{
                    hud_bottom_left  = @{ rx = 0.00; ry = 0.90; rw = 0.38; rh = 0.10; scale = 1.5; filter = 'none' }
                    sandcrawler_feed = @{ rx = 0.00; ry = 0.31; rw = 0.36; rh = 0.19; scale = 1.6; filter = 'none' }
                }
                Invoke-RoiMap -Bitmap $Bitmap -SafeRect $fullRect -Rois $rois -Results $results

                $anchor = [FastOcrHelper]::FindRebirthAnchor($Bitmap)
                if ($null -ne $anchor) {
                    $ax = $anchor[0]
                    $ay = $anchor[1]
                    $h = $anchor[2]
                    $endX = $anchor[3]
                    $sc = [Math]::Max(1.8, 48.0 / $h)

                    $anchoredSpecs = @{
                        hud_credits = @{ sx = [int]($ax - $h * 7.6); sy = [int]($ay - $h * 1.9); sw = [int]($h * 7.2); sh = [int]($h * 2.2); scale = [Math]::Max(1.8, 44.0 / $h); mode = 'white'; prefix = '' }
                        hud_chips   = @{ sx = [int]($endX + 1); sy = [int]($ay - $h * 1.8); sw = [int]($h * 4.4); sh = [int]($h * 1.6); scale = $sc; mode = 'white_soft'; prefix = '' }
                        hud_nova    = @{ sx = [int]($ax + $h * 6.0); sy = [int]($ay - $h * 1.8); sw = [int]($h * 4.5); sh = [int]($h * 1.6); scale = $sc; mode = 'white_soft'; prefix = 'VAL' }
                        hud_rebirth = @{ sx = [int]($endX + 1); sy = [int]($ay - 3); sw = [int]($h * 2.0); sh = [int]($h + 6); scale = $sc; mode = 'green'; prefix = 'RANK' }
                        hud_kyber   = @{ sx = [int]($ax + $h * 3.8); sy = [int]($ay - 3); sw = [int]($h * 3.0); sh = [int]($h + 6); scale = $sc; mode = 'white_soft'; prefix = 'VAL' }
                    }

                    foreach ($key in $anchoredSpecs.Keys) {
                        $sp = $anchoredSpecs[$key]
                        $bmpCrop = [FastOcrHelper]::CropAnchoredHudBox($Bitmap, $sp.sx, $sp.sy, $sp.sw, $sp.sh, $sp.scale, $sp.mode, $sp.prefix)
                        if ($null -ne $bmpCrop) {
                            try {
                                $results[$key] = Invoke-OcrBitmap -Bitmap $bmpCrop
                            } finally {
                                $bmpCrop.Dispose()
                            }
                        }
                    }
                }
            }
            if ($ForceCardCheck) {
                Invoke-RoiMap -Bitmap $Bitmap -SafeRect $safeRect -Rois $cardFastRois -Results $results
                Invoke-RoiMap -Bitmap $Bitmap -SafeRect $safeRect -Rois $cardFallbackRois -Results $results
                Invoke-RoiMap -Bitmap $Bitmap -SafeRect $safeRect -Rois $sellRois -Results $results
            }
        }
    }

    $sw.Stop()
    $out = @{
        ok = $true
        screenKind = $screenKind
        unchanged = $false
        frameHash = $frameHash
        width = $Bitmap.Width
        height = $Bitmap.Height
        elapsedMs = $sw.ElapsedMilliseconds
        rois = $results
        badges = $badges
    }
    if ($cardImageBase64) { $out['cardImageBase64'] = $cardImageBase64 }
    return $out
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
                $forceCard = [bool]($req.forceCardCheck)
                $script:lastModalKind = ''
                $script:lastModalHash = ''
                $out = Analyze-Bitmap -Bitmap $bmp -ForceCardCheck $forceCard
                ($out | ConvertTo-Json -Compress -Depth 6)
            } finally {
                $bmp.Dispose()
            }
        }
        elseif ($req.cmd -eq 'scan_screen') {
            $monIdx = if ($null -ne $req.monitorIndex) { [int]$req.monitorIndex } else { 0 }
            $bmp = Capture-ScreenBitmap -MonitorIndex $monIdx -Bounds $req.bounds
            try {
                $forceCard = [bool]($req.forceCardCheck)
                $incImg = [bool]($req.includeCardImage)
                $skipHud = [bool]($req.skipHudOcr)
                $out = Analyze-Bitmap -Bitmap $bmp -ForceCardCheck $forceCard -IncludeCardImage $incImg -SkipHudOcr $skipHud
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
