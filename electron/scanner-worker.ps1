$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Runtime.WindowsRuntime

[Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null

Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

public static class FastOcrHelper {
    [DllImport("user32.dll")]
    private static extern bool SetProcessDpiAwarenessContext(IntPtr value);

    [DllImport("user32.dll")]
    private static extern bool SetProcessDPIAware();

    public static void EnsureDpiAware() {
        try {
            // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
            if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) {
                SetProcessDPIAware();
            }
        } catch {
            try { SetProcessDPIAware(); } catch { }
        }
    }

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

            // 1. Sell Confirmation Modal ("SELL DROID?" orange title + side-by-side gray CLOSE on left & yellow/hovered SELL on right)
            // Hover-proof: allows hovered bright-lemon SELL button (b up to 175) AND hovered bright-gray CLOSE button
            int sellOrange = countBox(0.16, 0.42, 0.74, 0.59, (r, g, b) => r > 188 && g > 105 && g < 228 && b < 90);
            int sellBtnYellow = countBox(0.42, 0.67, 0.72, 0.80, (r, g, b) => r > 195 && g > 175 && b < 175 && (r - b) > 55);
            int sellBtnGrayLeft = countBox(0.16, 0.67, 0.44, 0.80, (r, g, b) =>
                Math.Abs(r - g) < 28 && Math.Abs(g - b) < 28 && r > 85 && r < 245
            );
            int sellTealPanel = countBox(0.10, 0.34, 0.78, 0.84, (r, g, b) =>
                (b > r + 8 && b > 35 && r < 75 && g < 130) || (g > 150 && b > 175 && r < 95)
            );

            if ((sellOrange >= 12 && sellBtnYellow >= 28 && sellBtnGrayLeft >= 24) ||
                (sellOrange >= 18 && sellTealPanel >= 60 && (sellBtnYellow >= 24 || sellBtnGrayLeft >= 24))) {
                kind = "sell_modal";
            }

            // 2. Upgrade Modal (centered yellow UPGRADE button stacked above gray CLOSE button)
            if (kind == "hud") {
                int upgYellow = countBox(0.36, 0.73, 0.61, 0.84, (r, g, b) => r > 200 && g > 180 && b < 150 && (r - b) > 65);
                if (upgYellow >= 100 && sellBtnGrayLeft < 40) kind = "upgrade_modal";
            }

            // 3. Rebirth Modal (bright green GAIN/cards banner)
            if (kind == "hud") {
                int rbGreen = countBox(0.05, 0.25, 0.95, 0.52, (r, g, b) => g > 185 && r < 65 && b < 115);
                if (rbGreen >= 45) kind = "rebirth_modal";
            }

            // 4. Droid Card vs Super Rebirth Modal
            if (kind == "hud") {
                int cardDark = countBox(0.09, 0.14, 0.85, 0.85, (r, g, b) => r < 30 && g < 30 && b < 30);
                int cardYellow = countBox(0.45, 0.16, 0.89, 0.81, (r, g, b) => r > 190 && g > 140 && b < 115 && (r - b) > 75);
                int cardCloseGray = countBox(0.49, 0.73, 0.87, 0.90, (r, g, b) =>
                    Math.Abs(r - g) < 24 && Math.Abs(g - b) < 24 && r > 105 && r < 235
                );
                int srbDark = countBox(0.05, 0.10, 0.95, 0.90, (r, g, b) => r < 30 && g < 20 && b < 45);
                int srbPurple = countBox(0.02, 0.02, 0.98, 0.12, (r, g, b) => r > 60 && b > 120 && g < 70);

                if (srbDark >= 240 && srbPurple >= 3 && cardYellow < 22 && cardCloseGray < 25) {
                    kind = "super_rebirth_modal";
                } else if (cardDark >= 55 && (cardYellow >= 20 || (cardCloseGray >= 20 && cardYellow >= 10))) {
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
                        uint q = (uint)(((buf[i + 2] >> 5) << 6) | ((buf[i + 1] >> 5) << 3) | (buf[i] >> 5));
                        hash ^= q;
                        hash *= 1099511628211UL;
                    }
                }
            };

            if (kind == "droid_card") {
                // Static left title/tier/income box (excludes rotating 3D droid top area) + right Sell value strip
                hashBox(0.08, 0.27, 0.42, 0.65, 12, 10);
                hashBox(0.68, 0.69, 0.89, 0.79, 8, 4);
            } else if (kind == "rebirth_modal") {
                hashBox(0.02, 0.01, 0.30, 0.09, 10, 4);
                hashBox(0.35, 0.59, 0.65, 0.74, 12, 5);
            } else if (kind == "sell_modal") {
                hash = 0x5E11000000000001UL;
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
            } else if (mode == "sell_cyan_inv") {
                // Extracts bright cyan SELL credit figures (e.g. 1.68M, 750.12B, 1.07B) cleanly off yellow SELL button
                for (int y = 0; y < h; y++) {
                    int ro = y * stride;
                    for (int x = 0; x < w; x++) {
                        int i = ro + x * 3;
                        byte b = buf[i], g = buf[i + 1], r = buf[i + 2];
                        bool isCyan = (g >= 155 && b >= 165 && r <= 150 && (b - r) >= 45);
                        byte outV = isCyan ? (byte)0 : (byte)255;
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

    public static Bitmap CropSub(Bitmap src, int[] safeRect, double rx, double ry, double rw, double rh, double scale, string filter) {
        int ux = safeRect[0], uy = safeRect[1], uw = safeRect[2], uh = safeRect[3];
        int sx = Math.Max(0, ux + (int)Math.Floor(uw * rx));
        int sy = Math.Max(0, uy + (int)Math.Floor(uh * ry));
        int sw = Math.Max(8, Math.Min(src.Width - sx, (int)Math.Ceiling(uw * rw)));
        int sh = Math.Max(8, Math.Min(src.Height - sy, (int)Math.Ceiling(uh * rh)));

        double resNorm = 1080.0 / Math.Max(720.0, (double)uh);
        double effScale = Math.Max(0.80, Math.Min(2.3, scale * resNorm));
        int dw = Math.Max(16, (int)Math.Round(sw * effScale));
        int dh = Math.Max(16, (int)Math.Round(sh * effScale));

        var crop = new Bitmap(dw, dh, PixelFormat.Format24bppRgb);
        using (var g = Graphics.FromImage(crop)) {
            g.InterpolationMode = InterpolationMode.Bilinear;
            g.DrawImage(src, new Rectangle(0, 0, dw, dh), new Rectangle(sx, sy, sw, sh), GraphicsUnit.Pixel);
        }
        if (!string.IsNullOrEmpty(filter) && filter != "none") {
            FilterBitmap(crop, filter);
        }
        return crop;
    }

    // Stacks multiple labeled crops into ONE composite bitmap so WinRT OCR runs in a SINGLE fast call (~65-95ms)!
    public static Bitmap ComposeLabeledSheet(string[] labels, Bitmap[] crops) {
        int headerH = 26;
        int pad = 10;
        int maxW = 160;
        int totalH = pad;
        for (int i = 0; i < crops.Length; i++) {
            if (crops[i] == null) continue;
            if (crops[i].Width + pad * 2 > maxW) maxW = crops[i].Width + pad * 2;
            totalH += headerH + crops[i].Height + pad;
        }
        var sheet = new Bitmap(maxW, Math.Max(40, totalH), PixelFormat.Format24bppRgb);
        using (var g = Graphics.FromImage(sheet)) {
            g.Clear(Color.White);
            using (var font = new Font("Consolas", 16f, FontStyle.Bold, GraphicsUnit.Pixel)) {
                int y = pad;
                for (int i = 0; i < crops.Length; i++) {
                    if (crops[i] == null) continue;
                    g.DrawString(labels[i], font, Brushes.Black, pad, y + 3);
                    y += headerH;
                    g.DrawImage(crops[i], pad, y);
                    y += crops[i].Height + pad;
                }
            }
        }
        return sheet;
    }

    // 1-Call Composite Contact Sheet for Droid Card (Name + Meta/Income + Owner Actions + Raw Sell + Cyan Sell Credits)
    public static Bitmap BuildDroidCardSheet(Bitmap src, int[] safeRect) {
        var cName = CropSub(src, safeRect, 0.06, 0.22, 0.39, 0.16, 1.75, "white_on_black_inv");
        var cMeta = CropSub(src, safeRect, 0.06, 0.34, 0.38, 0.34, 1.45, "none");
        var cAct  = CropSub(src, safeRect, 0.48, 0.16, 0.42, 0.75, 1.15, "none");
        // ry=0.61..0.81 covers SELL on BOTH 5-button non-fusion cards and 6-button fusion cards
        var cSell = CropSub(src, safeRect, 0.67, 0.61, 0.23, 0.20, 1.95, "none");
        var cCyan = CropSub(src, safeRect, 0.67, 0.61, 0.23, 0.20, 1.95, "sell_cyan_inv");
        try {
            return ComposeLabeledSheet(
                new string[] { "SECNAME", "SECMETA", "SECACT", "SECSELL", "SECCYAN" },
                new Bitmap[] { cName, cMeta, cAct, cSell, cCyan }
            );
        } finally {
            cName.Dispose(); cMeta.Dispose(); cAct.Dispose(); cSell.Dispose(); cCyan.Dispose();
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
        double cappedScale = Math.Min(scale, 2.5);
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
            int pad = 10;
            int prefW = (int)(dh * 2.2);
            var canvas = new Bitmap(prefW + dw + pad, dh + pad * 2, PixelFormat.Format24bppRgb);
            using (var g = Graphics.FromImage(canvas)) {
                g.Clear(Color.White);
                using (var font = new Font("Segoe UI", (float)(dh * 0.62), FontStyle.Bold, GraphicsUnit.Pixel)) {
                    g.DrawString(prefix, font, Brushes.Black, 6, pad);
                }
                g.DrawImage(crop, prefW - 8, pad);
            }
            crop.Dispose();
            return canvas;
        }
        return crop;
    }

    // 1-Call Composite HUD Sheet (reads bottom-left companions, sandcrawler feed, credits, chips, nova, rb, kyber in ONE WinRT OCR call!)
    public static Bitmap BuildHudSheet(Bitmap src) {
        int[] fullRect = new int[] { 0, 0, src.Width, src.Height };
        var labels = new List<string>();
        var crops = new List<Bitmap>();
        try {
            labels.Add("SECHUD");
            crops.Add(CropSub(src, fullRect, 0.00, 0.90, 0.38, 0.10, 1.35, "none"));
            labels.Add("SECFEED");
            crops.Add(CropSub(src, fullRect, 0.00, 0.31, 0.36, 0.19, 1.45, "none"));

            int[] anchor = FindRebirthAnchor(src);
            if (anchor != null) {
                int ax = anchor[0], ay = anchor[1], h = anchor[2], endX = anchor[3];
                double sc = Math.Max(1.6, 42.0 / h);
                labels.Add("SECCRED");
                crops.Add(CropAnchoredHudBox(src, (int)(ax - h * 7.6), (int)(ay - h * 1.9), (int)(h * 7.2), (int)(h * 2.2), Math.Max(1.6, 40.0 / h), "white", ""));
                labels.Add("SECCHIPS");
                crops.Add(CropAnchoredHudBox(src, endX + 1, (int)(ay - h * 1.8), (int)(h * 4.4), (int)(h * 1.6), sc, "white_soft", ""));
                labels.Add("SECNOVA");
                crops.Add(CropAnchoredHudBox(src, (int)(ax + h * 6.0), (int)(ay - h * 1.8), (int)(h * 4.5), (int)(h * 1.6), sc, "white_soft", "VAL"));
                labels.Add("SECRB");
                crops.Add(CropAnchoredHudBox(src, endX + 1, ay - 3, (int)(h * 2.0), h + 6, sc, "green", "RANK"));
                labels.Add("SECKYBER");
                crops.Add(CropAnchoredHudBox(src, (int)(ax + h * 3.8), ay - 3, (int)(h * 3.0), h + 6, sc, "white_soft", "VAL"));
            }
            return ComposeLabeledSheet(labels.ToArray(), crops.ToArray());
        } finally {
            foreach (var b in crops) { if (b != null) b.Dispose(); }
        }
    }
}
"@

[FastOcrHelper]::EnsureDpiAware()

# Cache WinRT AsTask generic methods ONCE at worker startup (eliminates per-ROI reflection overhead)
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
$script:asTaskDecoder = $asTaskGeneric.MakeGenericMethod([Windows.Graphics.Imaging.BitmapDecoder])
$script:asTaskSwBmp   = $asTaskGeneric.MakeGenericMethod([Windows.Graphics.Imaging.SoftwareBitmap])
$script:asTaskOcr     = $asTaskGeneric.MakeGenericMethod([Windows.Media.Ocr.OcrResult])

$ocrEngine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if (-not $ocrEngine) {
    $ocrEngine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('en-US'))
}

$script:lastModalKind = ''
$script:lastModalHash = ''

function Invoke-OcrBitmap {
    param([System.Drawing.Bitmap]$Bitmap)
    $ms = New-Object System.IO.MemoryStream
    try {
        $Bitmap.Save($ms, [System.Drawing.Imaging.ImageFormat]::Bmp)
        $ms.Position = 0
        $ras = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($ms)
        try {
            $t1 = $script:asTaskDecoder.Invoke($null, @([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($ras)))
            $t1.Wait(-1) | Out-Null
            $decoder = $t1.Result

            $t2 = $script:asTaskSwBmp.Invoke($null, @($decoder.GetSoftwareBitmapAsync()))
            $t2.Wait(-1) | Out-Null
            $swBmp = $t2.Result
            try {
                $t3 = $script:asTaskOcr.Invoke($null, @($ocrEngine.RecognizeAsync($swBmp)))
                $t3.Wait(-1) | Out-Null
                $ocrRes = $t3.Result
                $lines = @()
                foreach ($line in $ocrRes.Lines) {
                    $t = ([regex]::Replace($line.Text, '[\x00-\x1F]', ' ')).Trim()
                    if ($t) { $lines += $t }
                }
                return ,$lines
            } finally {
                $swBmp.Dispose()
            }
        } finally {
            $ras.Dispose()
        }
    } finally {
        $ms.Dispose()
    }
}

function Split-LabeledLines {
    param(
        [string[]]$Lines,
        [hashtable]$TagMap
    )
    $out = @{}
    foreach ($v in $TagMap.Values) { $out[$v] = @() }
    $curKey = $null
    foreach ($line in $Lines) {
        $u = ($line -replace '[^A-Za-z0-9]', '').ToUpper().Replace('5', 'S').Replace('0', 'O').Replace('1', 'I')
        $matchedTag = $null
        foreach ($tag in $TagMap.Keys) {
            if ($u -eq $tag -or $u.StartsWith($tag)) {
                $matchedTag = $TagMap[$tag]
                break
            }
        }
        if ($matchedTag) {
            $curKey = $matchedTag
            continue
        }
        if ($curKey) {
            $out[$curKey] += $line
        }
    }
    return $out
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

function Invoke-SingleRoi {
    param(
        [System.Drawing.Bitmap]$Bitmap,
        [int[]]$SafeRect,
        [double]$Rx, [double]$Ry, [double]$Rw, [double]$Rh,
        [double]$Scale = 1.6,
        [string]$Filter = 'none'
    )
    $roiBmp = [FastOcrHelper]::CropSub($Bitmap, $SafeRect, $Rx, $Ry, $Rw, $Rh, $Scale, $Filter)
    try {
        return ,(Invoke-OcrBitmap -Bitmap $roiBmp)
    } finally {
        $roiBmp.Dispose()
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
    $dw = [Math]::Min(560, $cw)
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

function Run-DroidCardComposite {
    param(
        [System.Drawing.Bitmap]$Bitmap,
        [int[]]$SafeRect,
        [hashtable]$Results,
        [bool]$ForceAdaptive = $false
    )
    $sheet = [FastOcrHelper]::BuildDroidCardSheet($Bitmap, $SafeRect)
    try {
        $lines = Invoke-OcrBitmap -Bitmap $sheet
    } finally {
        $sheet.Dispose()
    }

    $split = Split-LabeledLines -Lines $lines -TagMap @{
        'SECNAME' = 'droid_card_name'
        'SECMETA' = 'droid_card_meta'
        'SECACT'  = 'droid_card_actions'
        'SECSELL' = 'droid_card_sell_raw'
        'SECCYAN' = 'droid_card_sell_cyan'
    }

    $Results['droid_card_name'] = $split['droid_card_name']
    $Results['droid_card_meta'] = $split['droid_card_meta']
    $Results['droid_card_actions'] = $split['droid_card_actions']
    $Results['droid_card_sell_btn'] = @($split['droid_card_sell_raw']) + @($split['droid_card_sell_cyan'])

    # Only run 1 tiny adaptive tier crop if BOTH text tier AND sell/income signals are absent
    $metaJoined = (($split['droid_card_meta'] -join ' ') + ' ' + ($split['droid_card_name'] -join ' ')).ToUpper()
    $hasTierWord = $metaJoined -match '(DEFAULT|GOLD|DIAMOND|RAINBOW|BESKAR|GALACTIC|STELLAR|KYBER|SCOURGE)'
    $hasIncome = $metaJoined -match '/S\b'
    $hasSellNums = ($Results['droid_card_sell_btn'] -join ' ') -match '\d'
    if ($ForceAdaptive -or (-not $hasTierWord -and -not $hasIncome -and -not $hasSellNums)) {
        $Results['droid_card_tier_adaptive'] = Invoke-SingleRoi -Bitmap $Bitmap -SafeRect $SafeRect -Rx 0.06 -Ry 0.30 -Rw 0.38 -Rh 0.14 -Scale 1.8 -Filter 'adaptive_bright_inv'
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
    $det = [FastOcrHelper]::DetectScreenAndHash($Bitmap)
    $screenKind = $det[0]
    $frameHash = $det[1]
    $results = @{}
    $badges = @{}
    $cardImageBase64 = $null

    # Fast-path static modal skip (~12-18ms, zero OCR)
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

    switch ($screenKind) {
        'sell_modal' {
            # ZERO OCR NEEDED! Pixel detection already proved SELL DROID? in ~12ms (catches instant F -> SELL clicks!)
            $results['sell_header'] = @('SELL DROID?')
        }
        'droid_card' {
            # SINGLE WinRT OCR call via composite sheet (~65-95ms total!)
            Run-DroidCardComposite -Bitmap $Bitmap -SafeRect $safeRect -Results $results -ForceAdaptive $ForceCardCheck
            if ($IncludeCardImage) {
                $cardImageBase64 = Capture-CardJpegBase64 -Bitmap $Bitmap -SafeRect $safeRect
            }
        }
        'upgrade_modal' {
            $cHead = [FastOcrHelper]::CropSub($Bitmap, $safeRect, 0.16, 0.12, 0.68, 0.18, 1.35, 'none')
            $cLeft = [FastOcrHelper]::CropSub($Bitmap, $safeRect, 0.24, 0.52, 0.24, 0.16, 1.85, 'white_on_black_inv')
            $cRight = [FastOcrHelper]::CropSub($Bitmap, $safeRect, 0.49, 0.52, 0.24, 0.16, 1.85, 'white_on_black_inv')
            $cLMeta = [FastOcrHelper]::CropSub($Bitmap, $safeRect, 0.25, 0.56, 0.22, 0.11, 1.85, 'adaptive_bright_inv')
            $cRMeta = [FastOcrHelper]::CropSub($Bitmap, $safeRect, 0.50, 0.56, 0.22, 0.11, 1.85, 'adaptive_bright_inv')
            $cCost = [FastOcrHelper]::CropSub($Bitmap, $safeRect, 0.36, 0.65, 0.26, 0.18, 1.50, 'none')
            try {
                $sheet = [FastOcrHelper]::ComposeLabeledSheet(
                    @('SECHEAD', 'SECLEFT', 'SECRIGHT', 'SECLMETA', 'SECRMETA', 'SECCOST'),
                    @($cHead, $cLeft, $cRight, $cLMeta, $cRMeta, $cCost)
                )
                try {
                    $uLines = Invoke-OcrBitmap -Bitmap $sheet
                } finally {
                    $sheet.Dispose()
                }
            } finally {
                $cHead.Dispose(); $cLeft.Dispose(); $cRight.Dispose(); $cLMeta.Dispose(); $cRMeta.Dispose(); $cCost.Dispose()
            }
            $uSplit = Split-LabeledLines -Lines $uLines -TagMap @{
                'SECHEAD'  = 'upgrade_header'
                'SECLEFT'  = 'upgrade_left'
                'SECRIGHT' = 'upgrade_right'
                'SECLMETA' = 'upgrade_left_meta'
                'SECRMETA' = 'upgrade_right_meta'
                'SECCOST'  = 'upgrade_cost_raw'
            }
            foreach ($k in $uSplit.Keys) { $results[$k] = $uSplit[$k] }
        }
        'rebirth_modal' {
            $cHead = [FastOcrHelper]::CropSub($Bitmap, $safeRect, 0.00, 0.00, 0.28, 0.09, 1.9, 'none')
            $cRank = [FastOcrHelper]::CropSub($Bitmap, $safeRect, 0.14, 0.00, 0.16, 0.08, 2.2, 'white_soft_inv')
            $cPath = [FastOcrHelper]::CropSub($Bitmap, $safeRect, 0.82, 0.00, 0.15, 0.08, 2.0, 'white_soft_inv')
            try {
                $sheet = [FastOcrHelper]::ComposeLabeledSheet(@('SECHEAD', 'SECRANK', 'SECPATH'), @($cHead, $cRank, $cPath))
                try {
                    $rLines = Invoke-OcrBitmap -Bitmap $sheet
                } finally {
                    $sheet.Dispose()
                }
            } finally {
                $cHead.Dispose(); $cRank.Dispose(); $cPath.Dispose()
            }
            $rSplit = Split-LabeledLines -Lines $rLines -TagMap @{
                'SECHEAD' = 'rebirth_header'
                'SECRANK' = 'rebirth_rank'
                'SECPATH' = 'rebirth_path'
            }
            foreach ($k in $rSplit.Keys) { $results[$k] = $rSplit[$k] }
            $badges['rebirthNeed'] = [FastOcrHelper]::GetRebirthNeedBadges($Bitmap)
        }
        'super_rebirth_modal' {
            $cHead = [FastOcrHelper]::CropSub($Bitmap, $safeRect, 0.16, 0.12, 0.68, 0.18, 1.4, 'none')
            $cWork = [FastOcrHelper]::CropSub($Bitmap, $safeRect, 0.80, 0.18, 0.16, 0.08, 1.9, 'none')
            $cReqs = [FastOcrHelper]::CropSub($Bitmap, $safeRect, 0.10, 0.41, 0.22, 0.33, 1.8, 'white_soft_inv')
            $cGain = [FastOcrHelper]::CropSub($Bitmap, $safeRect, 0.37, 0.20, 0.26, 0.56, 1.5, 'none')
            try {
                $sheet = [FastOcrHelper]::ComposeLabeledSheet(@('SECHEAD', 'SECWORK', 'SECREQS', 'SECGAIN'), @($cHead, $cWork, $cReqs, $cGain))
                try {
                    $sLines = Invoke-OcrBitmap -Bitmap $sheet
                } finally {
                    $sheet.Dispose()
                }
            } finally {
                $cHead.Dispose(); $cWork.Dispose(); $cReqs.Dispose(); $cGain.Dispose()
            }
            $sSplit = Split-LabeledLines -Lines $sLines -TagMap @{
                'SECHEAD' = 'upgrade_header'
                'SECWORK' = 'super_workshop'
                'SECREQS' = 'super_reqs_inv'
                'SECGAIN' = 'super_gain'
            }
            foreach ($k in $sSplit.Keys) { $results[$k] = $sSplit[$k] }
        }
        default {
            if (-not $SkipHudOcr -or $ForceCardCheck) {
                $hudSheet = [FastOcrHelper]::BuildHudSheet($Bitmap)
                try {
                    $hLines = Invoke-OcrBitmap -Bitmap $hudSheet
                } finally {
                    $hudSheet.Dispose()
                }
                $hSplit = Split-LabeledLines -Lines $hLines -TagMap @{
                    'SECHUD'   = 'hud_bottom_left'
                    'SECFEED'  = 'sandcrawler_feed'
                    'SECCRED'  = 'hud_credits'
                    'SECCHIPS' = 'hud_chips'
                    'SECNOVA'  = 'hud_nova'
                    'SECRB'    = 'hud_rebirth'
                    'SECKYBER' = 'hud_kyber'
                }
                foreach ($k in $hSplit.Keys) { $results[$k] = $hSplit[$k] }
            }
            if ($ForceCardCheck) {
                Run-DroidCardComposite -Bitmap $Bitmap -SafeRect $safeRect -Results $results -ForceAdaptive $true
                $results['sell_header'] = Invoke-SingleRoi -Bitmap $Bitmap -SafeRect $safeRect -Rx 0.15 -Ry 0.41 -Rw 0.70 -Rh 0.27 -Scale 1.35 -Filter 'none'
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
