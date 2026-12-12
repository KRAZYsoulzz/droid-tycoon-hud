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
    public static string DetectScreenKind(Bitmap bmp) {
        int w = bmp.Width, h = bmp.Height;
        var rect = new Rectangle(0, 0, w, h);
        var bd = bmp.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
        try {
            int stride = bd.Stride;
            byte[] buf = new byte[stride * h];
            Marshal.Copy(bd.Scan0, buf, 0, buf.Length);

            Func<double, double, double, double, Func<int, int, int, bool>, int> countBox = (rx0, ry0, rx1, ry1, pred) => {
                int x0 = Math.Max(0, (int)(w * rx0)), x1 = Math.Min(w, (int)(w * rx1));
                int y0 = Math.Max(0, (int)(h * ry0)), y1 = Math.Min(h, (int)(h * ry1));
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

            // 1. Sell Confirmation Modal ("SELL DROID?" orange title + side-by-side gray CLOSE on left & yellow SELL on right)
            int sellOrange = countBox(0.17, 0.43, 0.72, 0.59, (r, g, b) => r > 210 && g > 125 && g < 215 && b < 55);
            int sellBtnYellow = countBox(0.43, 0.68, 0.72, 0.80, (r, g, b) => r > 215 && g > 195 && b < 45);
            int sellBtnGrayLeft = countBox(0.17, 0.68, 0.42, 0.80, (r, g, b) =>
                Math.Abs(r - g) < 18 && Math.Abs(g - b) < 18 && r > 100 && r < 210
            );
            if (sellBtnYellow >= 55 && sellBtnGrayLeft >= 55 && sellOrange >= 18) {
                return "sell_modal";
            }

            // 2. Upgrade Modal (centered yellow UPGRADE button stacked above gray CLOSE button)
            int upgYellow = countBox(0.37, 0.74, 0.60, 0.83, (r, g, b) => r > 215 && g > 195 && b < 40);
            if (upgYellow >= 140 && sellBtnGrayLeft < 40) return "upgrade_modal";

            // 3. Rebirth Modal (bright green GAIN/cards banner)
            int rbGreen = countBox(0.05, 0.26, 0.95, 0.51, (r, g, b) => g > 190 && r < 60 && b < 110);
            if (rbGreen >= 45) return "rebirth_modal";

            // 4. Droid Card vs Super Rebirth Modal
            int cardDark = countBox(0.10, 0.14, 0.84, 0.84, (r, g, b) => r < 28 && g < 28 && b < 28);
            int cardYellow = countBox(0.46, 0.16, 0.88, 0.80, (r, g, b) => r > 195 && g > 145 && b < 55);
            int cardCloseGray = countBox(0.50, 0.74, 0.86, 0.90, (r, g, b) =>
                Math.Abs(r - g) < 16 && Math.Abs(g - b) < 16 && r > 115 && r < 215
            );
            int srbDark = countBox(0.05, 0.10, 0.95, 0.90, (r, g, b) => r < 30 && g < 20 && b < 45);
            int srbPurple = countBox(0.02, 0.02, 0.98, 0.12, (r, g, b) => r > 60 && b > 120 && g < 70);

            if (srbDark >= 240 && srbPurple >= 3 && cardYellow < 22 && cardCloseGray < 25) {
                return "super_rebirth_modal";
            }

            // Require solid black modal body PLUS right-side yellow action buttons (or gray CLOSE + yellow buttons)
            // Prevents triggering droid_card while walking around a buddy's base or crafting hologram
            if (cardDark >= 60 && (cardYellow >= 28 || (cardCloseGray >= 25 && cardYellow >= 12))) {
                return "droid_card";
            }

            if (srbDark >= 240 && srbPurple >= 2) return "super_rebirth_modal";

            return "hud";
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
                int radius = 18, delta = 26, minFloor = 105;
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
                int threshold = mode == "white_on_black_inv" ? 210 : (mode == "white_soft_inv" ? 180 : 170);
                int maxDiff = mode == "white_on_black_inv" ? 45 : (mode == "white_soft_inv" ? 60 : 120);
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
                int xStart = Math.Max(0, (int)(bmp.Width * boxes[k, 0]));
                int xEnd = Math.Min(bmp.Width - 1, (int)(bmp.Width * boxes[k, 1]));
                int yStart = Math.Max(0, (int)(bmp.Height * boxes[k, 2]));
                int yEnd = Math.Min(bmp.Height - 1, (int)(bmp.Height * boxes[k, 3]));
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
        int x0 = (int)(src.Width * 0.12), x1 = (int)(src.Width * 0.24);
        int y0 = (int)(src.Height * 0.78), y1 = (int)(src.Height * 0.90);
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
        int dw = Math.Max(8, (int)Math.Round(sw * scale));
        int dh = Math.Max(8, (int)Math.Round(sh * scale));
        var crop = new Bitmap(dw, dh, PixelFormat.Format24bppRgb);
        using (var g = Graphics.FromImage(crop)) {
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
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
                        if (mode == "white") isText = (minC >= 195 && (maxC - minC) <= 55);
                        else if (mode == "white_soft") isText = (minC >= 170 && (maxC - minC) <= 75);
                        else if (mode == "green") isText = (g >= 175 && (g - r) >= 60 && (g - b) >= 40);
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
            int pad = 18;
            int prefW = (int)(dh * 2.5);
            var canvas = new Bitmap(prefW + dw + pad, dh + pad * 2, PixelFormat.Format24bppRgb);
            using (var g = Graphics.FromImage(canvas)) {
                g.Clear(Color.White);
                using (var font = new Font("Segoe UI", (float)(dh * 0.65), FontStyle.Bold, GraphicsUnit.Pixel)) {
                    g.DrawString(prefix, font, Brushes.Black, 10, pad);
                }
                g.DrawImage(crop, prefW - 10, pad);
            }
            crop.Dispose();
            return canvas;
        }
        return crop;
    }

    public static Bitmap BuildHudRebirthCrop(Bitmap src) {
        return BuildHudRebirthCrop(src, false);
    }

    public static Bitmap BuildHudRebirthCrop(Bitmap src, bool rawMode) {
        int x0 = (int)(src.Width * 0.10), x1 = (int)(src.Width * 0.24);
        int y0 = (int)(src.Height * 0.82), y1 = (int)(src.Height * 0.92);
        int w = Math.Max(1, x1 - x0), h = Math.Max(1, y1 - y0);
        int[] colCounts = new int[w];
        int minY = h, maxY = 0;
        var rect = new Rectangle(x0, y0, w, h);
        var bd = src.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
        try {
            int stride = bd.Stride;
            byte[] buf = new byte[stride * h];
            Marshal.Copy(bd.Scan0, buf, 0, buf.Length);
            for (int y = 0; y < h; y++) {
                int ro = y * stride;
                for (int x = 0; x < w; x++) {
                    int i = ro + x * 3;
                    byte b = buf[i], g = buf[i + 1], r = buf[i + 2];
                    if (g > 160 && (g - r) > 60 && (g - b) > 40) {
                        colCounts[x]++;
                        if (y < minY) minY = y;
                        if (y > maxY) maxY = y;
                    }
                }
            }
        } finally {
            src.UnlockBits(bd);
        }

        if (maxY <= minY) return null;
        int iconStart = -1, iconEnd = -1;
        for (int x = 0; x < w; x++) {
            if (colCounts[x] >= 2) {
                if (iconStart == -1) iconStart = x;
                iconEnd = x;
            } else if (iconStart != -1 && (x - iconStart) >= (maxY - minY) * 0.6) {
                break;
            }
        }
        if (iconStart == -1) return null;

        int dStart = -1, dEnd = -1;
        for (int x = iconEnd + 1; x < w; x++) {
            if (colCounts[x] >= 2) {
                if (dStart == -1) dStart = x;
                dEnd = x;
            } else if (dStart != -1 && (x - dEnd) >= Math.Max(4, (maxY - minY) / 2)) {
                break;
            }
        }
        if (dStart == -1) return null;

        int sx = Math.Max(0, x0 + Math.Max(iconEnd + 1, dStart - 2));
        int sy = Math.Max(0, y0 + minY - 2);
        int sw = Math.Min(src.Width - sx, Math.Max(8, (dEnd - dStart) + 5));
        int sh = Math.Min(src.Height - sy, Math.Max(10, (maxY - minY) + 4));
        double scale = Math.Max(2.0, 56.0 / sh);
        int dw = (int)Math.Round(sw * scale), dh = (int)Math.Round(sh * scale);

        var crop = new Bitmap(dw, dh, PixelFormat.Format24bppRgb);
        using (var g = Graphics.FromImage(crop)) {
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.DrawImage(src, new Rectangle(0, 0, dw, dh), new Rectangle(sx, sy, sw, sh), GraphicsUnit.Pixel);
        }
        if (!rawMode) {
            var cRect = new Rectangle(0, 0, dw, dh);
            var cbd = crop.LockBits(cRect, ImageLockMode.ReadWrite, PixelFormat.Format24bppRgb);
            try {
                int st = cbd.Stride;
                byte[] buf = new byte[st * dh];
                Marshal.Copy(cbd.Scan0, buf, 0, buf.Length);
                for (int y = 0; y < dh; y++) {
                    int ro = y * st;
                    for (int x = 0; x < dw; x++) {
                        int i = ro + x * 3;
                        int b = buf[i], gv = buf[i + 1], r = buf[i + 2];
                        int v = (gv >= 170 && gv > r + 25) ? Math.Max(0, 255 - (gv - 120) * 2) : 255;
                        byte bv = (byte)Math.Max(0, Math.Min(255, v));
                        buf[i] = bv; buf[i + 1] = bv; buf[i + 2] = bv;
                    }
                }
                Marshal.Copy(buf, 0, cbd.Scan0, buf.Length);
            } finally {
                crop.UnlockBits(cbd);
            }
        }

        int pad = 20;
        int prefixW = 165;
        var canvas = new Bitmap(prefixW + dw + pad, dh + pad * 2, PixelFormat.Format24bppRgb);
        using (var g = Graphics.FromImage(canvas)) {
            g.Clear(Color.White);
            using (var font = new Font("Segoe UI", (float)(dh * 0.72), FontStyle.Bold, GraphicsUnit.Pixel)) {
                g.DrawString("RANK", font, Brushes.Black, 12, pad - (float)(dh * 0.08));
            }
            g.DrawImage(crop, prefixW - 14, pad);
        }
        crop.Dispose();
        return canvas;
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
        $g.CopyFromScreen((New-Object System.Drawing.Point($bx, $by)), [System.Drawing.Point]::Empty, (New-Object System.Drawing.Size($bw, $bh)))
        $g.Dispose()
        return $bmp
    }
    $screens = [System.Windows.Forms.Screen]::AllScreens
    $target = if ($MonitorIndex -ge 0 -and $MonitorIndex -lt $screens.Length) { $screens[$MonitorIndex] } else { [System.Windows.Forms.Screen]::PrimaryScreen }
    $boundsRect = $target.Bounds
    $bmp = New-Object System.Drawing.Bitmap($boundsRect.Width, $boundsRect.Height, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($boundsRect.Location, [System.Drawing.Point]::Empty, $boundsRect.Size)
    $g.Dispose()
    return $bmp
}

function Invoke-RoiMap {
    param(
        [System.Drawing.Bitmap]$Bitmap,
        [hashtable]$Rois,
        [hashtable]$Results
    )
    foreach ($key in $Rois.Keys) {
        $cfg = $Rois[$key]
        $roiBmp = New-RoiBitmap -Source $Bitmap -Rx $cfg.rx -Ry $cfg.ry -Rw $cfg.rw -Rh $cfg.rh -Scale $cfg.scale -Filter $cfg.filter
        try {
            $Results[$key] = Invoke-OcrBitmap -Bitmap $roiBmp
        } finally {
            $roiBmp.Dispose()
        }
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

    $screenKind = [FastOcrHelper]::DetectScreenKind($Bitmap)
    $results = @{}
    $badges = @{}

    $cardRois = @{
        droid_card_name          = @{ rx = 0.05; ry = 0.20; rw = 0.40; rh = 0.18; scale = 2.2; filter = 'white_on_black_inv' }
        droid_card_name_raw      = @{ rx = 0.05; ry = 0.20; rw = 0.40; rh = 0.18; scale = 2.0; filter = 'none' }
        droid_card_name_adaptive = @{ rx = 0.05; ry = 0.20; rw = 0.40; rh = 0.18; scale = 2.2; filter = 'adaptive_bright_inv' }
        droid_card_tier_raw      = @{ rx = 0.06; ry = 0.30; rw = 0.38; rh = 0.14; scale = 2.4; filter = 'none' }
        droid_card_tier_adaptive = @{ rx = 0.06; ry = 0.30; rw = 0.38; rh = 0.14; scale = 2.5; filter = 'adaptive_bright_inv' }
        droid_card_income        = @{ rx = 0.06; ry = 0.48; rw = 0.34; rh = 0.20; scale = 2.6; filter = 'white_on_black_inv' }
        droid_card_meta          = @{ rx = 0.06; ry = 0.30; rw = 0.38; rh = 0.40; scale = 2.0; filter = 'none' }
        droid_card_actions       = @{ rx = 0.41; ry = 0.14; rw = 0.50; rh = 0.78; scale = 1.8; filter = 'none' }
        droid_card_sell_btn      = @{ rx = 0.64; ry = 0.64; rw = 0.27; rh = 0.18; scale = 2.4; filter = 'white_soft_inv' }
    }

    $sellRois = @{
        sell_header  = @{ rx = 0.14; ry = 0.40; rw = 0.72; rh = 0.28; scale = 2.0; filter = 'none' }
        sell_buttons = @{ rx = 0.14; ry = 0.66; rw = 0.72; rh = 0.16; scale = 2.0; filter = 'none' }
    }

    switch ($screenKind) {
        'sell_modal' {
            Invoke-RoiMap -Bitmap $Bitmap -Rois $sellRois -Results $results
        }
        'droid_card' {
            if ($IncludeCardImage) {
                $cx = [int]($Bitmap.Width * 0.08); $cy = [int]($Bitmap.Height * 0.10)
                $cw = [int]($Bitmap.Width * 0.42); $ch = [int]($Bitmap.Height * 0.65)
                $cardBmp = New-Object System.Drawing.Bitmap($cw, $ch, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
                $cg = [System.Drawing.Graphics]::FromImage($cardBmp)
                $cg.DrawImage($Bitmap, (New-Object System.Drawing.Rectangle(0, 0, $cw, $ch)), (New-Object System.Drawing.Rectangle($cx, $cy, $cw, $ch)), [System.Drawing.GraphicsUnit]::Pixel)
                $cg.Dispose()
                $cms = New-Object System.IO.MemoryStream
                $cardBmp.Save($cms, [System.Drawing.Imaging.ImageFormat]::Jpeg)
                $cardImageBase64 = [Convert]::ToBase64String($cms.ToArray())
                $cms.Dispose(); $cardBmp.Dispose()
            } else {
                Invoke-RoiMap -Bitmap $Bitmap -Rois $cardRois -Results $results
                $prefNameBmp = [FastOcrHelper]::CropAnchoredHudBox($Bitmap, [int]($Bitmap.Width * 0.21), [int]($Bitmap.Height * 0.25), [int]($Bitmap.Width * 0.20), [int]($Bitmap.Height * 0.11), 2.4, 'white', 'DROID')
                if ($null -ne $prefNameBmp) {
                    try {
                        $results['droid_card_name_prefixed'] = Invoke-OcrBitmap -Bitmap $prefNameBmp
                    } finally {
                        $prefNameBmp.Dispose()
                    }
                }
            }
        }
        'upgrade_modal' {
            $rois = @{
                upgrade_header     = @{ rx = 0.16; ry = 0.12; rw = 0.68; rh = 0.18; scale = 1.8; filter = 'none' }
                upgrade_left       = @{ rx = 0.24; ry = 0.52; rw = 0.24; rh = 0.16; scale = 2.6; filter = 'white_on_black_inv' }
                upgrade_right      = @{ rx = 0.49; ry = 0.52; rw = 0.24; rh = 0.16; scale = 2.6; filter = 'white_on_black_inv' }
                upgrade_left_meta  = @{ rx = 0.25; ry = 0.56; rw = 0.22; rh = 0.11; scale = 2.6; filter = 'adaptive_bright_inv' }
                upgrade_right_meta = @{ rx = 0.50; ry = 0.56; rw = 0.22; rh = 0.11; scale = 2.6; filter = 'adaptive_bright_inv' }
                upgrade_cost       = @{ rx = 0.36; ry = 0.65; rw = 0.26; rh = 0.18; scale = 2.2; filter = 'white_on_black_inv' }
                upgrade_cost_raw   = @{ rx = 0.36; ry = 0.65; rw = 0.26; rh = 0.18; scale = 2.0; filter = 'none' }
            }
            Invoke-RoiMap -Bitmap $Bitmap -Rois $rois -Results $results
        }
        'rebirth_modal' {
            $rois = @{
                rebirth_header = @{ rx = 0.00; ry = 0.00; rw = 0.28; rh = 0.09; scale = 2.6; filter = 'none' }
                rebirth_rank   = @{ rx = 0.14; ry = 0.00; rw = 0.16; rh = 0.08; scale = 3.2; filter = 'white_soft_inv' }
                rebirth_path   = @{ rx = 0.82; ry = 0.00; rw = 0.15; rh = 0.08; scale = 2.8; filter = 'white_soft_inv' }
            }
            Invoke-RoiMap -Bitmap $Bitmap -Rois $rois -Results $results
            $badges['rebirthNeed'] = [FastOcrHelper]::GetRebirthNeedBadges($Bitmap)
        }
        'super_rebirth_modal' {
            $rois = @{
                upgrade_header  = @{ rx = 0.16; ry = 0.12; rw = 0.68; rh = 0.18; scale = 1.8; filter = 'none' }
                droid_card_meta = @{ rx = 0.11; ry = 0.34; rw = 0.30; rh = 0.34; scale = 2.4; filter = 'none' }
                super_workshop  = @{ rx = 0.80; ry = 0.18; rw = 0.16; rh = 0.08; scale = 2.5; filter = 'none' }
                super_reqs_inv  = @{ rx = 0.10; ry = 0.41; rw = 0.22; rh = 0.33; scale = 2.4; filter = 'white_soft_inv' }
                super_gain      = @{ rx = 0.37; ry = 0.20; rw = 0.26; rh = 0.56; scale = 2.2; filter = 'none' }
            }
            Invoke-RoiMap -Bitmap $Bitmap -Rois $rois -Results $results
        }
        default {
            if (-not $SkipHudOcr -or $ForceCardCheck) {
                $rois = @{
                    hud_bottom_left  = @{ rx = 0.00; ry = 0.90; rw = 0.38; rh = 0.10; scale = 1.8; filter = 'none' }
                    sandcrawler_feed = @{ rx = 0.00; ry = 0.31; rw = 0.36; rh = 0.19; scale = 2.0; filter = 'none' }
                }
                Invoke-RoiMap -Bitmap $Bitmap -Rois $rois -Results $results

            $anchor = [FastOcrHelper]::FindRebirthAnchor($Bitmap)
            if ($null -ne $anchor) {
                $ax = $anchor[0]
                $ay = $anchor[1]
                $h = $anchor[2]
                $endX = $anchor[3]
                $sc = [Math]::Max(2.2, 54.0 / $h)

                $anchoredSpecs = @{
                    hud_credits = @{ sx = [int]($ax - $h * 7.6); sy = [int]($ay - $h * 1.9); sw = [int]($h * 7.2); sh = [int]($h * 2.2); scale = [Math]::Max(2.0, 48.0 / $h); mode = 'white'; prefix = '' }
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
                Invoke-RoiMap -Bitmap $Bitmap -Rois $cardRois -Results $results
                Invoke-RoiMap -Bitmap $Bitmap -Rois $sellRois -Results $results
            }
        }
    }

    $sw.Stop()
    $out = @{
        ok = $true
        screenKind = $screenKind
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
