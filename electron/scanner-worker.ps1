$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Runtime.WindowsRuntime

[Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType = WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapPixelFormat, Windows.Graphics.Imaging, ContentType = WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapAlphaMode, Windows.Graphics.Imaging, ContentType = WindowsRuntime] | Out-Null
[Windows.Security.Cryptography.CryptographicBuffer, Windows.Security.Cryptography, ContentType = WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null

Add-Type -ReferencedAssemblies System.Drawing, System.Windows.Forms, System.Core -TypeDefinition @"
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

public sealed class BandSheet {
    public byte[] BgraBytes;
    public int Width;
    public int Height;
    public string[] BandNames;
    public int[] BandYStart;
    public int[] BandYEnd;
    public Bitmap FallbackBitmap;

    public void DisposeFallback() {
        if (FallbackBitmap != null) {
            try { FallbackBitmap.Dispose(); } catch { }
            FallbackBitmap = null;
        }
    }
}

public sealed class CalibratedAnchor {
    public string Name;
    public string ResKey;
    public int Rx;
    public int Ry;
    public int Rw;
    public int Rh;
    public byte[] MeanRgb;
    public byte[] Mask;
    public int ActivePixels;
    public double Threshold;
}

public sealed class RawOcrRequest {
    public int Rid;
    public int Width;
    public int Height;
    public byte[] GrayBytes;
    public string[] BandNames;
    public int[] BandYStart;
    public int[] BandYEnd;
}

public sealed class ProbeDetection {
    public string ScreenKind;
    public string FrameHash;
    public double Confidence;
    public double HudScale;
    public string VisualVariant;
    public string VisualRarity;
    public bool UsedTemplate;
    // Normalized 0..1 inside safe 16:9 rect
    public double CardX0;
    public double CardY0;
    public double CardX1;
    public double CardY1;
    public double TopBtnX0;
    public double TopBtnY0;
    public double TopBtnX1;
    public double TopBtnY1;
    public double SellBtnX0;
    public double SellBtnY0;
    public double SellBtnX1;
    public double SellBtnY1;
    public double CloseBtnX0;
    public double CloseBtnY0;
    public double CloseBtnX1;
    public double CloseBtnY1;
    public double SellConfirmX0;
    public double SellConfirmY0;
    public double SellConfirmX1;
    public double SellConfirmY1;
    public double SellCloseX0;
    public double SellCloseY0;
    public double SellCloseX1;
    public double SellCloseY1;
    public int RawBars;
    public int AlignedButtons;
    public int CardDark;
    public int SellOrange;
    public int SellMatchedRows;
    public string RejectReason;
}

public sealed class OcrJob {
    public string ScreenKind;
    public string FrameHash;
    public string MonitorLabel;
    public int ScreenWidth;
    public int ScreenHeight;
    public double HudScale;
    public string VisualVariant;
    public string VisualRarity;
    public long EnqueuedTicks;
    public BandSheet Sheet;
    public string CardImageBase64;
    public string[] RebirthBadges;
}

public static class FastOcrHelper {
    public const int PROBE_W = 384;
    public const int PROBE_H = 216;
    private const int SRCCOPY = 0x00CC0020;
    private const int COLORONCOLOR = 3;
    private const uint DIB_RGB_COLORS = 0;

    [StructLayout(LayoutKind.Sequential)]
    private struct BITMAPINFOHEADER {
        public uint biSize;
        public int biWidth;
        public int biHeight;
        public ushort biPlanes;
        public ushort biBitCount;
        public uint biCompression;
        public uint biSizeImage;
        public int biXPelsPerMeter;
        public int biYPelsPerMeter;
        public uint biClrUsed;
        public uint biClrImportant;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct BITMAPINFO {
        public BITMAPINFOHEADER bmiHeader;
        public uint bmiColors;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT {
        public int X;
        public int Y;
    }

    [DllImport("user32.dll")]
    private static extern bool SetProcessDpiAwarenessContext(IntPtr value);

    [DllImport("user32.dll")]
    private static extern bool SetProcessDPIAware();

    [DllImport("user32.dll")]
    public static extern IntPtr GetDC(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);

    [DllImport("user32.dll")]
    public static extern short GetAsyncKeyState(int vKey);

    [DllImport("user32.dll")]
    public static extern bool GetCursorPos(out POINT lpPoint);

    [DllImport("gdi32.dll")]
    public static extern IntPtr CreateCompatibleDC(IntPtr hdc);

    [DllImport("gdi32.dll")]
    public static extern bool DeleteDC(IntPtr hdc);

    [DllImport("gdi32.dll")]
    public static extern IntPtr CreateCompatibleBitmap(IntPtr hdc, int nWidth, int nHeight);

    [DllImport("gdi32.dll")]
    public static extern IntPtr SelectObject(IntPtr hdc, IntPtr hgdiobj);

    [DllImport("gdi32.dll")]
    public static extern bool DeleteObject(IntPtr hObject);

    [DllImport("gdi32.dll")]
    public static extern int SetStretchBltMode(IntPtr hdc, int iStretchMode);

    [DllImport("gdi32.dll")]
    public static extern bool StretchBlt(
        IntPtr hdcDest, int nXOriginDest, int nYOriginDest, int nWidthDest, int nHeightDest,
        IntPtr hdcSrc, int nXOriginSrc, int nYOriginSrc, int nWidthSrc, int nHeightSrc,
        int dwRop);

    [DllImport("gdi32.dll")]
    public static extern bool BitBlt(
        IntPtr hdcDest, int nXDest, int nYDest, int nWidth, int nHeight,
        IntPtr hdcSrc, int nXSrc, int nYSrc, int dwRop);

    [DllImport("gdi32.dll")]
    private static extern int GetDIBits(
        IntPtr hdc, IntPtr hbmp, uint uStartScan, uint cScanLines,
        [Out] byte[] lpvBits, ref BITMAPINFO lpbi, uint uUsage);

    [DllImport("gdi32.dll")]
    private static extern IntPtr CreateDIBSection(
        IntPtr hdc, ref BITMAPINFO pbmi, uint iUsage,
        out IntPtr ppvBits, IntPtr hSection, uint dwOffset);

    [DllImport("user32.dll")]
    private static extern int GetWindowLong(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll")]
    private static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);

    [DllImport("user32.dll")]
    private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int dwAttribute, ref int pvAttribute, int cbAttribute);

    [DllImport("gdi32.dll")]
    private static extern IntPtr CreateRoundRectRgn(int nLeftRect, int nTopRect, int nRightRect, int nBottomRect, int nWidthEllipse, int nHeightEllipse);

    [DllImport("user32.dll")]
    private static extern int SetWindowRgn(IntPtr hWnd, IntPtr hRgn, bool bRedraw);

    [StructLayout(LayoutKind.Sequential)]
    private struct WIN_RECT {
        public int Left, Top, Right, Bottom;
    }

    [DllImport("user32.dll")]
    private static extern bool GetWindowRect(IntPtr hWnd, out WIN_RECT lpRect);

    public static bool ClearWindowRegion(long hwndLong) {
        try {
            IntPtr hwnd = new IntPtr(hwndLong);
            if (hwnd == IntPtr.Zero) return false;
            SetWindowRgn(hwnd, IntPtr.Zero, false);
            return true;
        } catch {
            return false;
        }
    }

    public static bool StripWindowFrame(long hwndLong, int diameter = 36) {
        try {
            IntPtr hwnd = new IntPtr(hwndLong);
            if (hwnd == IntPtr.Zero) return false;
            WIN_RECT rect;
            if (!GetWindowRect(hwnd, out rect)) return false;
            int w = rect.Right - rect.Left;
            int h = rect.Bottom - rect.Top;
            if (w <= 0 || h <= 0) return false;
            int d = diameter > 0 ? diameter : 36;
            IntPtr rgn = CreateRoundRectRgn(0, 0, w + 1, h + 1, d, d);
            if (rgn == IntPtr.Zero) return false;
            SetWindowRgn(hwnd, rgn, true);
            return true;
        } catch {
            return false;
        }
    }

    private static readonly object _probeGdiLock = new object();
    private static IntPtr _probeMemDc = IntPtr.Zero;
    private static IntPtr _probeDib = IntPtr.Zero;
    private static IntPtr _probeOldObj = IntPtr.Zero;
    private static IntPtr _probeBits = IntPtr.Zero;

    public static void EnsureDpiAware() {
        try {
            if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) {
                SetProcessDPIAware();
            }
        } catch {
            try { SetProcessDPIAware(); } catch { }
        }
    }

    public static int[] GetModalSafeRect(int w, int h) {
        double aspect = (double)w / Math.Max(1, h);
        if (aspect > 1.85) {
            int safeW = (int)Math.Round(h * (16.0 / 9.0));
            int x0 = Math.Max(0, (w - safeW) / 2);
            return new int[] { x0, 0, Math.Min(w, safeW), h };
        }
        return new int[] { 0, 0, w, h };
    }

    public static bool CaptureProbeRect(int srcX, int srcY, int srcW, int srcH, byte[] destBgr24) {
        lock (_probeGdiLock) {
            IntPtr screenDc = GetDC(IntPtr.Zero);
            if (screenDc == IntPtr.Zero) return false;
            try {
                if (_probeMemDc == IntPtr.Zero || _probeDib == IntPtr.Zero || _probeBits == IntPtr.Zero) {
                    _probeMemDc = CreateCompatibleDC(screenDc);
                    BITMAPINFO bmi = new BITMAPINFO();
                    bmi.bmiHeader.biSize = (uint)Marshal.SizeOf(typeof(BITMAPINFOHEADER));
                    bmi.bmiHeader.biWidth = PROBE_W;
                    bmi.bmiHeader.biHeight = -PROBE_H; // top-down
                    bmi.bmiHeader.biPlanes = 1;
                    bmi.bmiHeader.biBitCount = 24;
                    bmi.bmiHeader.biCompression = 0; // BI_RGB
                    _probeDib = CreateDIBSection(_probeMemDc, ref bmi, DIB_RGB_COLORS, out _probeBits, IntPtr.Zero, 0);
                    if (_probeDib == IntPtr.Zero || _probeBits == IntPtr.Zero) {
                        if (_probeMemDc != IntPtr.Zero) { DeleteDC(_probeMemDc); _probeMemDc = IntPtr.Zero; }
                        return false;
                    }
                    _probeOldObj = SelectObject(_probeMemDc, _probeDib);
                    SetStretchBltMode(_probeMemDc, COLORONCOLOR);
                }
                bool ok = StretchBlt(_probeMemDc, 0, 0, PROBE_W, PROBE_H, screenDc, srcX, srcY, srcW, srcH, SRCCOPY);
                if (!ok) return false;
                Marshal.Copy(_probeBits, destBgr24, 0, PROBE_W * PROBE_H * 3);
                return true;
            } finally {
                ReleaseDC(IntPtr.Zero, screenDc);
            }
        }
    }

    public static RawOcrRequest ParseRawGrayOcrLine(string line) {
        // Format: RAWOCR|<rid>|<w>|<h>|<name:y0:y1;...>|<gray8Base64>
        int p1 = line.IndexOf('|');
        if (p1 < 0) return null;
        int p2 = line.IndexOf('|', p1 + 1);
        int p3 = p2 > 0 ? line.IndexOf('|', p2 + 1) : -1;
        int p4 = p3 > 0 ? line.IndexOf('|', p3 + 1) : -1;
        int p5 = p4 > 0 ? line.IndexOf('|', p4 + 1) : -1;
        if (p5 < 0) return null;

        var req = new RawOcrRequest();
        req.Rid = int.Parse(line.Substring(p1 + 1, p2 - p1 - 1), CultureInfo.InvariantCulture);
        req.Width = int.Parse(line.Substring(p2 + 1, p3 - p2 - 1), CultureInfo.InvariantCulture);
        req.Height = int.Parse(line.Substring(p3 + 1, p4 - p3 - 1), CultureInfo.InvariantCulture);

        string bandSpec = line.Substring(p4 + 1, p5 - p4 - 1);
        string[] parts = bandSpec.Length > 0 ? bandSpec.Split(';') : new string[0];
        var names = new List<string>(parts.Length);
        var yStarts = new List<int>(parts.Length);
        var yEnds = new List<int>(parts.Length);
        for (int i = 0; i < parts.Length; i++) {
            string part = parts[i];
            if (string.IsNullOrEmpty(part)) continue;
            int c1 = part.IndexOf(':');
            int c2 = c1 > 0 ? part.IndexOf(':', c1 + 1) : -1;
            if (c2 < 0) continue;
            names.Add(part.Substring(0, c1));
            yStarts.Add(int.Parse(part.Substring(c1 + 1, c2 - c1 - 1), CultureInfo.InvariantCulture));
            yEnds.Add(int.Parse(part.Substring(c2 + 1), CultureInfo.InvariantCulture));
        }
        req.BandNames = names.ToArray();
        req.BandYStart = yStarts.ToArray();
        req.BandYEnd = yEnds.ToArray();
        req.GrayBytes = Convert.FromBase64String(line.Substring(p5 + 1));
        return req;
    }

    public static byte[] Gray8ToBgra32(byte[] gray) {
        int n = gray.Length;
        byte[] bgra = new byte[n * 4];
        for (int i = 0, j = 0; i < n; i++, j += 4) {
            byte v = gray[i];
            bgra[j] = v;
            bgra[j + 1] = v;
            bgra[j + 2] = v;
            bgra[j + 3] = 255;
        }
        return bgra;
    }

    public static string BuildOcrReplyJson(
        int rid, long elapsedMs,
        string[] bandNames, int[] bandYStart, int[] bandYEnd,
        string[] lineTexts, double[] lineMidYs)
    {
        var buckets = new Dictionary<string, List<string>>(bandNames.Length);
        var uniqueOrder = new List<string>(bandNames.Length);
        for (int i = 0; i < bandNames.Length; i++) {
            string bn = bandNames[i];
            if (!buckets.ContainsKey(bn)) {
                buckets[bn] = new List<string>(4);
                uniqueOrder.Add(bn);
            }
        }

        int lineCount = lineTexts != null ? lineTexts.Length : 0;
        for (int li = 0; li < lineCount; li++) {
            string raw = lineTexts[li];
            if (string.IsNullOrEmpty(raw)) continue;
            var cleanSb = new StringBuilder(raw.Length);
            for (int ci = 0; ci < raw.Length; ci++) {
                char c = raw[ci];
                cleanSb.Append(c < 32 ? ' ' : c);
            }
            string txt = cleanSb.ToString().Trim();
            if (txt.Length == 0) continue;

            double midY = lineMidYs[li];
            string assigned = null;
            for (int bi = 0; bi < bandNames.Length; bi++) {
                if (midY >= bandYStart[bi] && midY <= bandYEnd[bi]) {
                    assigned = bandNames[bi];
                    break;
                }
            }
            if (assigned == null && bandNames.Length > 0) {
                double bestDist = double.MaxValue;
                for (int bi = 0; bi < bandNames.Length; bi++) {
                    double bandMid = (bandYStart[bi] + bandYEnd[bi]) * 0.5;
                    double dist = Math.Abs(midY - bandMid);
                    if (dist < bestDist) {
                        bestDist = dist;
                        assigned = bandNames[bi];
                    }
                }
            }
            if (assigned != null) {
                buckets[assigned].Add(txt);
            }
        }

        var sb = new StringBuilder(256);
        sb.Append("{\"ok\":true,\"_rid\":");
        sb.Append(rid);
        sb.Append(",\"elapsedMs\":");
        sb.Append(elapsedMs);
        sb.Append(",\"rois\":{");
        for (int i = 0; i < uniqueOrder.Count; i++) {
            if (i > 0) sb.Append(',');
            string bn = uniqueOrder[i];
            sb.Append('"').Append(EscapeJson(bn)).Append("\":[");
            var list = buckets[bn];
            for (int j = 0; j < list.Count; j++) {
                if (j > 0) sb.Append(',');
                sb.Append('"').Append(EscapeJson(list[j])).Append('"');
            }
            sb.Append(']');
        }
        sb.Append("}}");
        return sb.ToString();
    }

    public static Bitmap CaptureRegionBitBlt(int srcX, int srcY, int srcW, int srcH) {
        int cw = Math.Max(16, srcW);
        int ch = Math.Max(16, srcH);
        var bmp = new Bitmap(cw, ch, PixelFormat.Format24bppRgb);
        using (var g = Graphics.FromImage(bmp)) {
            IntPtr destDc = g.GetHdc();
            IntPtr screenDc = GetDC(IntPtr.Zero);
            try {
                BitBlt(destDc, 0, 0, cw, ch, screenDc, srcX, srcY, SRCCOPY);
            } finally {
                ReleaseDC(IntPtr.Zero, screenDc);
                g.ReleaseHdc(destDc);
            }
        }
        return bmp;
    }

    public static byte[] DownsampleBitmapToProbe(Bitmap bmp, int[] safeRect) {
        byte[] probe = new byte[PROBE_W * PROBE_H * 3];
        using (var scaled = new Bitmap(PROBE_W, PROBE_H, PixelFormat.Format24bppRgb)) {
            using (var g = Graphics.FromImage(scaled)) {
                g.InterpolationMode = InterpolationMode.Bilinear;
                g.DrawImage(
                    bmp,
                    new Rectangle(0, 0, PROBE_W, PROBE_H),
                    new Rectangle(safeRect[0], safeRect[1], safeRect[2], safeRect[3]),
                    GraphicsUnit.Pixel
                );
            }
            var bd = scaled.LockBits(new Rectangle(0, 0, PROBE_W, PROBE_H), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
            try {
                int stride = bd.Stride;
                int rowBytes = PROBE_W * 3;
                if (stride == rowBytes) {
                    Marshal.Copy(bd.Scan0, probe, 0, probe.Length);
                } else {
                    for (int y = 0; y < PROBE_H; y++) {
                        Marshal.Copy(IntPtr.Add(bd.Scan0, y * stride), probe, y * rowBytes, rowBytes);
                    }
                }
            } finally {
                scaled.UnlockBits(bd);
            }
        }
        return probe;
    }

    public static double MatchCalibratedAnchor(byte[] probe, CalibratedAnchor tpl, double hudScale) {
        if (tpl == null || tpl.MeanRgb == null || tpl.Mask == null || tpl.ActivePixels < 20) return 0.0;
        double[] scales = (hudScale > 0.78 && Math.Abs(hudScale - 1.0) > 0.02)
            ? new double[] { hudScale, 1.0 }
            : new double[] { 1.0, 0.95, 1.05 };

        int rowBytes = PROBE_W * 3;
        double bestScore = 0.0;
        double centerX = tpl.Rx + tpl.Rw * 0.5;
        double centerY = tpl.Ry + tpl.Rh * 0.5;

        for (int si = 0; si < scales.Length; si++) {
            double sc = scales[si];
            double sumP = 0.0, sumT = 0.0;
            int matched = 0;
            long rgbDiff = 0;

            int idx = 0;
            for (int dy = 0; dy < tpl.Rh; dy++) {
                int py = (int)Math.Round(centerY + (tpl.Ry + dy - centerY) * sc);
                if (py < 0 || py >= PROBE_H) { idx += tpl.Rw; continue; }
                int ro = py * rowBytes;
                for (int dx = 0; dx < tpl.Rw; dx++) {
                    if (tpl.Mask[idx] != 0) {
                        int px = (int)Math.Round(centerX + (tpl.Rx + dx - centerX) * sc);
                        if (px >= 0 && px < PROBE_W) {
                            int pi = ro + px * 3;
                            int ti = idx * 3;
                            double pLum = 0.114 * probe[pi] + 0.587 * probe[pi + 1] + 0.299 * probe[pi + 2];
                            double tLum = 0.114 * tpl.MeanRgb[ti] + 0.587 * tpl.MeanRgb[ti + 1] + 0.299 * tpl.MeanRgb[ti + 2];
                            sumP += pLum;
                            sumT += tLum;
                            rgbDiff += Math.Abs(probe[pi + 2] - tpl.MeanRgb[ti + 2])
                                     + Math.Abs(probe[pi + 1] - tpl.MeanRgb[ti + 1])
                                     + Math.Abs(probe[pi] - tpl.MeanRgb[ti]);
                            matched++;
                        }
                    }
                    idx++;
                }
            }
            if (matched < 20) continue;

            double meanP = sumP / matched;
            double meanT = sumT / matched;
            double num = 0.0, denP = 0.0, denT = 0.0;

            idx = 0;
            for (int dy = 0; dy < tpl.Rh; dy++) {
                int py = (int)Math.Round(centerY + (tpl.Ry + dy - centerY) * sc);
                if (py < 0 || py >= PROBE_H) { idx += tpl.Rw; continue; }
                int ro = py * rowBytes;
                for (int dx = 0; dx < tpl.Rw; dx++) {
                    if (tpl.Mask[idx] != 0) {
                        int px = (int)Math.Round(centerX + (tpl.Rx + dx - centerX) * sc);
                        if (px >= 0 && px < PROBE_W) {
                            int pi = ro + px * 3;
                            int ti = idx * 3;
                            double dp = (0.114 * probe[pi] + 0.587 * probe[pi + 1] + 0.299 * probe[pi + 2]) - meanP;
                            double dt = (0.114 * tpl.MeanRgb[ti] + 0.587 * tpl.MeanRgb[ti + 1] + 0.299 * tpl.MeanRgb[ti + 2]) - meanT;
                            num += dp * dt;
                            denP += dp * dp;
                            denT += dt * dt;
                        }
                    }
                    idx++;
                }
            }

            double ncc = (denP > 1.0 && denT > 1.0) ? Math.Max(0.0, num / Math.Sqrt(denP * denT)) : 0.0;
            double colorSim = Math.Max(0.0, 1.0 - ((double)rgbDiff / (matched * 3.0 * 72.0)));
            double combined = 0.65 * ncc + 0.35 * colorSim;
            if (combined > bestScore) bestScore = combined;
        }
        return bestScore;
    }

    private static string ClassifyVisualVariant(byte[] probe, double cardX0, double cardY0, double cardW, double cardH) {
        int x0 = Math.Max(0, (int)Math.Floor((cardX0 + cardW * 0.03) * PROBE_W));
        int x1 = Math.Min(PROBE_W - 1, (int)Math.Ceiling((cardX0 + cardW * 0.28) * PROBE_W));
        int y0 = Math.Max(0, (int)Math.Floor((cardY0 + cardH * 0.30) * PROBE_H));
        int y1 = Math.Min(PROBE_H - 1, (int)Math.Ceiling((cardY0 + cardH * 0.40) * PROBE_H));
        int rowBytes = PROBE_W * 3;

        int gold = 0, cyan = 0, purple = 0, red = 0, blue = 0, green = 0, white = 0;
        int hueBuckets = 0;
        for (int y = y0; y <= y1; y++) {
            int ro = y * rowBytes;
            for (int x = x0; x <= x1; x++) {
                int i = ro + x * 3;
                int b = probe[i], g = probe[i + 1], r = probe[i + 2];
                int maxC = Math.Max(r, Math.Max(g, b));
                int minC = Math.Min(r, Math.Min(g, b));
                int sat = maxC - minC;
                if (maxC < 110) continue;
                if (sat < 26 && minC >= 185) { white++; continue; }
                if (sat < 45) continue;
                if (r > 190 && g > 130 && g < 225 && b < 95) { gold++; hueBuckets |= 1; }
                else if (b > 175 && g > 165 && r < 120) { cyan++; hueBuckets |= 2; }
                else if (r > 125 && b > 155 && g < 120) { purple++; hueBuckets |= 4; }
                else if (r > 185 && g < 90 && b < 95) { red++; hueBuckets |= 8; }
                else if (b > 175 && r < 110 && g > 70 && g <= 165) { blue++; hueBuckets |= 16; }
                else if (g > 170 && r < 110 && b < 130) { green++; hueBuckets |= 32; }
            }
        }
        int distinctHues = 0;
        for (int bit = 0; bit < 6; bit++) {
            if ((hueBuckets & (1 << bit)) != 0) distinctHues++;
        }
        if (distinctHues >= 4 && (gold + cyan + purple + red) >= 18) return "RAINBOW";
        if (gold >= 16 && gold > cyan * 2 && gold > purple * 2 && gold > red * 2) return "GOLD";
        if (red >= 16 && red > gold * 2 && red > purple * 2) return "SCOURGE";
        if (purple >= 18 && purple > gold * 2 && purple > red * 2) return "GALACTIC";
        if (blue >= 20 && blue > purple * 2 && blue > gold * 2) return "STELLAR";
        if (cyan >= 24 && cyan > gold * 2 && cyan > purple * 2 && white < cyan * 2) return "DIAMOND";
        return "";
    }

    public static ProbeDetection DetectScreenFromProbe(
        byte[] probe,
        CalibratedAnchor tplDroidCard,
        CalibratedAnchor tplSellModal,
        CalibratedAnchor tplDroidSold,
        string prevScreenKind,
        double lockedHudScale)
    {
        var det = new ProbeDetection();
        det.ScreenKind = "hud";
        det.FrameHash = "0000000000000000";
        det.Confidence = 0.0;
        det.HudScale = lockedHudScale > 0.5 ? lockedHudScale : 1.0;
        det.VisualVariant = "";
        det.VisualRarity = "";
        det.CardX0 = 0.14; det.CardY0 = 0.10; det.CardX1 = 0.86; det.CardY1 = 0.92;
        det.TopBtnX0 = 0.52; det.TopBtnY0 = 0.17; det.TopBtnX1 = 0.84; det.TopBtnY1 = 0.25;
        det.SellBtnX0 = 0.52; det.SellBtnY0 = 0.64; det.SellBtnX1 = 0.84; det.SellBtnY1 = 0.74;
        det.CloseBtnX0 = 0.54; det.CloseBtnY0 = 0.76; det.CloseBtnX1 = 0.82; det.CloseBtnY1 = 0.86;
        det.SellConfirmX0 = 0.44; det.SellConfirmY0 = 0.56; det.SellConfirmX1 = 0.76; det.SellConfirmY1 = 0.82;
        det.SellCloseX0 = 0.16; det.SellCloseY0 = 0.56; det.SellCloseX1 = 0.46; det.SellCloseY1 = 0.82;

        int rowBytes = PROBE_W * 3;

        Func<double, double, double, double, Func<int, int, int, bool>, int> countBox = (rx0, ry0, rx1, ry1, pred) => {
            int x0 = Math.Max(0, (int)(PROBE_W * rx0)), x1 = Math.Min(PROBE_W, (int)(PROBE_W * rx1));
            int y0 = Math.Max(0, (int)(PROBE_H * ry0)), y1 = Math.Min(PROBE_H, (int)(PROBE_H * ry1));
            int stepX = Math.Max(1, (x1 - x0) / 26);
            int stepY = Math.Max(1, (y1 - y0) / 18);
            int hits = 0;
            for (int y = y0; y < y1; y += stepY) {
                int ro = y * rowBytes;
                for (int x = x0; x < x1; x += stepX) {
                    int i = ro + x * 3;
                    if (pred(probe[i + 2], probe[i + 1], probe[i])) hits++;
                }
            }
            return hits;
        };

        // 0. Check calibrated masked SELL template first (instant <0.3ms!)
        if (tplSellModal != null) {
            double sScore = MatchCalibratedAnchor(probe, tplSellModal, det.HudScale);
            if (sScore >= tplSellModal.Threshold) {
                det.ScreenKind = "sell_modal";
                det.Confidence = sScore;
                det.UsedTemplate = true;
                det.FrameHash = "5E11000000000001";
                return det;
            }
        }

        // 1. Mathematically verified Yellow Button-Stack Locator (HDR, hover, and 50%-125% HUD scale resilient!)
        int bxMin = (int)(PROBE_W * 0.35), bxMax = (int)(PROBE_W * 0.97);
        int byMin = (int)(PROBE_H * 0.04), byMax = (int)(PROBE_H * 0.95);
        int[] rowYel = new int[PROBE_H];
        int[] rowX0 = new int[PROBE_H];
        int[] rowX1 = new int[PROBE_H];
        for (int y = 0; y < PROBE_H; y++) { rowX0[y] = PROBE_W; rowX1[y] = 0; }

        for (int y = byMin; y < byMax; y++) {
            int ro = y * rowBytes;
            for (int x = bxMin; x < bxMax; x++) {
                int i = ro + x * 3;
                int b = probe[i], g = probe[i + 1], r = probe[i + 2];
                if ((r > 170 && g > 125 && b < 155 && (r - b) > 50) ||
                    (r > 218 && g > 192 && b < 208 && (r - b) > 18)) {
                    rowYel[y]++;
                    if (x < rowX0[y]) rowX0[y] = x;
                    if (x > rowX1[y]) rowX1[y] = x;
                }
            }
        }

        var rawBars = new List<int[]>();
        bool inBar = false;
        int barStart = 0;
        for (int y = byMin; y <= byMax; y++) {
            bool isHit = (y < byMax && rowYel[y] >= 16);
            if (isHit && !inBar) { inBar = true; barStart = y; }
            else if (!isHit && inBar) {
                inBar = false;
                int bh = y - barStart;
                if (bh >= 3 && bh <= 38) {
                    int lx = PROBE_W, rx = 0;
                    for (int k = barStart; k < y; k++) {
                        if (rowX0[k] < lx) lx = rowX0[k];
                        if (rowX1[k] > rx) rx = rowX1[k];
                    }
                    if ((rx - lx) >= 28) rawBars.Add(new int[] { barStart, y - 1, lx, rx });
                }
            }
        }

        var alignedBars = new List<int[]>();
        int medX0 = 0, medX1 = 0;
        if (rawBars.Count >= 3) {
            int[] xs = new int[rawBars.Count];
            int[] x1s = new int[rawBars.Count];
            for (int k = 0; k < rawBars.Count; k++) { xs[k] = rawBars[k][2]; x1s[k] = rawBars[k][3]; }
            Array.Sort(xs); Array.Sort(x1s);
            medX0 = xs[xs.Length / 2];
            medX1 = x1s[x1s.Length / 2];
            for (int k = 0; k < rawBars.Count; k++) {
                if (Math.Abs(rawBars[k][2] - medX0) <= 14 && Math.Abs(rawBars[k][3] - medX1) <= 18) {
                    alignedBars.Add(rawBars[k]);
                }
            }
        }
        det.RawBars = rawBars.Count;
        det.AlignedButtons = alignedBars.Count;
        bool hasButtonStack = (alignedBars.Count >= 3);

        // 2. Row-aligned & scale-proof SELL DROID? confirmation detector (matches frameDetector.ts — zero false positives!)
        if (!hasButtonStack) {
            int sellOrange = countBox(0.14, 0.26, 0.84, 0.62, (r, g, b) => r > 180 && g > 90 && g < 232 && b < 98);
            det.SellOrange = sellOrange;
            int topRightYellowStack = countBox(0.62, 0.12, 0.92, 0.26, (r, g, b) => r > 190 && g > 140 && b < 115 && (r - b) > 70);

            int matchedBtnRows = 0;
            if (topRightYellowStack < 28 && sellOrange >= 8) {
                int yRowMin = (int)(PROBE_H * 0.53);
                int yRowMax = (int)(PROBE_H * 0.91);
                int leftX0 = (int)(PROBE_W * 0.14);
                int leftX1 = (int)(PROBE_W * 0.48);
                int rightX0 = (int)(PROBE_W * 0.50);
                int rightX1 = (int)(PROBE_W * 0.84);

                for (int y = yRowMin; y < yRowMax; y++) {
                    int ro = y * rowBytes;
                    int gCnt = 0;
                    for (int x = leftX0; x < leftX1; x++) {
                        int i = ro + x * 3;
                        int b = probe[i], g = probe[i + 1], r = probe[i + 2];
                        if (Math.Abs(r - g) < 26 && Math.Abs(g - b) < 26 && r >= 95 && r <= 232) gCnt++;
                    }
                    if (gCnt < 42) continue;

                    int yCnt = 0;
                    for (int x = rightX0; x < rightX1; x++) {
                        int i = ro + x * 3;
                        int b = probe[i], g = probe[i + 1], r = probe[i + 2];
                        if ((r > 188 && g > 145 && b < 165 && (r - b) > 48) ||
                            (r > 224 && g > 202 && b < 216 && (r - b) > 18)) {
                            yCnt++;
                        }
                    }
                    if (yCnt >= 42) matchedBtnRows++;
                }
            }
            det.SellMatchedRows = matchedBtnRows;

            if (matchedBtnRows >= 6) {
                det.ScreenKind = "sell_modal";
                det.Confidence = 0.96;
                det.FrameHash = "5E11000000000001";

                int syMin = PROBE_H, syMax = 0, sxMin = PROBE_W, sxMax = 0;
                for (int y = (int)(PROBE_H * 0.52); y < (int)(PROBE_H * 0.88); y++) {
                    int ro = y * rowBytes;
                    for (int x = (int)(PROBE_W * 0.42); x < (int)(PROBE_W * 0.84); x++) {
                        int i = ro + x * 3;
                        int b = probe[i], g = probe[i + 1], r = probe[i + 2];
                        if ((r > 188 && g > 145 && b < 170 && (r - b) > 48) ||
                            (r > 224 && g > 202 && b < 216 && (r - b) > 18)) {
                            if (x < sxMin) sxMin = x;
                            if (x > sxMax) sxMax = x;
                            if (y < syMin) syMin = y;
                            if (y > syMax) syMax = y;
                        }
                    }
                }
                if (sxMax > sxMin + 12 && syMax > syMin + 5) {
                    det.SellConfirmX0 = Math.Max(0.38, (double)sxMin / PROBE_W - 0.02);
                    det.SellConfirmX1 = Math.Min(0.86, (double)sxMax / PROBE_W + 0.02);
                    det.SellConfirmY0 = Math.Max(0.48, (double)syMin / PROBE_H - 0.02);
                    det.SellConfirmY1 = Math.Min(0.90, (double)syMax / PROBE_H + 0.02);
                    double btnW = det.SellConfirmX1 - det.SellConfirmX0;
                    det.SellCloseX1 = Math.Max(0.24, det.SellConfirmX0 - 0.02);
                    det.SellCloseX0 = Math.Max(0.10, det.SellCloseX1 - Math.Max(0.20, btnW));
                    det.SellCloseY0 = det.SellConfirmY0;
                    det.SellCloseY1 = det.SellConfirmY1;
                }
                return det;
            }
        }

        // 2b. Optional calibrated DROID SOLD toast detector right after sell_modal
        if (prevScreenKind == "sell_modal" && tplDroidSold != null) {
            double soldScore = MatchCalibratedAnchor(probe, tplDroidSold, det.HudScale);
            if (soldScore >= tplDroidSold.Threshold) {
                det.ScreenKind = "droid_sold";
                det.Confidence = soldScore;
                det.UsedTemplate = true;
                det.FrameHash = "501D000000000001";
                return det;
            }
        }

        // 3. Droid Card (Verified Button-Stack + HDR-safe Dark Interior OR Calibrated Template)
        int cardDark = countBox(0.09, 0.12, 0.88, 0.88, (r, g, b) => r < 52 && g < 54 && b < 60);
        det.CardDark = cardDark;
        bool tplCardHit = false;
        double tplCardScore = 0.0;
        if (tplDroidCard != null) {
            tplCardScore = MatchCalibratedAnchor(probe, tplDroidCard, det.HudScale);
            if (tplCardScore >= tplDroidCard.Threshold) tplCardHit = true;
        }

        int minDarkReq = (alignedBars.Count >= 4) ? 16 : 32;
        if (hasButtonStack && cardDark >= minDarkReq) {
            det.ScreenKind = "droid_card";
            det.UsedTemplate = tplCardHit;
            det.Confidence = tplCardHit ? Math.Max(0.95, tplCardScore) : 0.96;

            int[] topBar = alignedBars[0];
            int[] sellBar = alignedBars[alignedBars.Count - 1];

            double btnW = Math.Max(0.12, (double)(medX1 - medX0) / PROBE_W);
            double estCw = btnW / 0.4193;
            double estCardX0 = Math.Max(0.0, (double)medX0 / PROBE_W - estCw * 0.5271);
            double estCardX1 = Math.Min(1.0, estCardX0 + estCw);

            double stackSpan = Math.Max(0.18, (double)(sellBar[1] - topBar[0]) / PROBE_H);
            double expectedStackRel = (alignedBars.Count - 1) * 0.1175 + 0.0853;
            double estCh = Math.Min(0.96, Math.Max(0.45, stackSpan / expectedStackRel));
            double estCardY0 = Math.Max(0.0, (double)topBar[0] / PROBE_H - estCh * 0.0929);
            double estCardY1 = Math.Min(1.0, estCardY0 + estCh);

            det.CardX0 = estCardX0; det.CardY0 = estCardY0;
            det.CardX1 = estCardX1; det.CardY1 = estCardY1;
            det.TopBtnX0 = Math.Max(0.0, (double)topBar[2] / PROBE_W);
            det.TopBtnY0 = Math.Max(0.0, (double)topBar[0] / PROBE_H);
            det.TopBtnX1 = Math.Min(1.0, (double)topBar[3] / PROBE_W);
            det.TopBtnY1 = Math.Min(1.0, (double)topBar[1] / PROBE_H);
            det.SellBtnX0 = Math.Max(0.0, (double)sellBar[2] / PROBE_W);
            det.SellBtnY0 = Math.Max(0.0, (double)sellBar[0] / PROBE_H);
            det.SellBtnX1 = Math.Min(1.0, (double)sellBar[3] / PROBE_W);
            det.SellBtnY1 = Math.Min(1.0, (double)sellBar[1] / PROBE_H);
            det.HudScale = Math.Max(0.70, Math.Min(1.25, estCh / 0.822));

            // Locate gray CLOSE button directly below sellBar
            int clY0 = -1, clY1 = -1;
            int clSearchY0 = Math.Min(PROBE_H - 1, sellBar[1] + 2);
            int clSearchY1 = Math.Min(PROBE_H - 1, (int)Math.Ceiling(estCardY1 * PROBE_H) + 6);
            for (int y = clSearchY0; y <= clSearchY1; y++) {
                int ro = y * rowBytes;
                int gHits = 0;
                for (int x = medX0; x <= medX1; x++) {
                    int i = ro + x * 3;
                    int b = probe[i], g = probe[i + 1], r = probe[i + 2];
                    if (Math.Abs(r - g) < 22 && Math.Abs(g - b) < 22 && r > 95 && r < 220) gHits++;
                }
                if (gHits >= (medX1 - medX0) * 0.35) {
                    if (clY0 == -1) clY0 = y;
                    clY1 = y;
                }
            }
            if (clY0 != -1 && clY1 > clY0 + 2) {
                det.CloseBtnX0 = det.SellBtnX0;
                det.CloseBtnY0 = (double)clY0 / PROBE_H;
                det.CloseBtnX1 = det.SellBtnX1;
                det.CloseBtnY1 = (double)clY1 / PROBE_H;
            } else {
                det.CloseBtnX0 = estCardX0 + estCw * 0.54;
                det.CloseBtnY0 = estCardY0 + estCh * 0.80;
                det.CloseBtnX1 = estCardX0 + estCw * 0.93;
                det.CloseBtnY1 = estCardY0 + estCh * 0.91;
            }

            det.VisualVariant = ClassifyVisualVariant(probe, det.CardX0, det.CardY0, estCw, estCh);
        } else if (tplCardHit) {
            det.ScreenKind = "droid_card";
            det.UsedTemplate = true;
            det.Confidence = tplCardScore;
            det.VisualVariant = ClassifyVisualVariant(probe, det.CardX0, det.CardY0, det.CardX1 - det.CardX0, det.CardY1 - det.CardY0);
        } else {
            // 4. Upgrade Modal
            int upgYellow = countBox(0.35, 0.70, 0.64, 0.86, (r, g, b) => r > 198 && g > 170 && b < 150 && (r - b) > 62);
            int sellBtnGrayLeft = countBox(0.14, 0.60, 0.46, 0.86, (r, g, b) =>
                Math.Abs(r - g) < 28 && Math.Abs(g - b) < 28 && r > 80 && r < 248
            );
            if (upgYellow >= 90 && sellBtnGrayLeft < 40) {
                det.ScreenKind = "upgrade_modal";
                det.Confidence = 0.90;
            } else {
                // 5. Rebirth Modal
                int rbGreen = countBox(0.05, 0.25, 0.95, 0.52, (r, g, b) => g > 185 && r < 65 && b < 115);
                if (rbGreen >= 45) {
                    det.ScreenKind = "rebirth_modal";
                    det.Confidence = 0.92;
                } else {
                    // 6. Super Rebirth Modal
                    int srbDark = countBox(0.05, 0.10, 0.95, 0.90, (r, g, b) => r < 30 && g < 20 && b < 45);
                    int srbPurple = countBox(0.02, 0.02, 0.98, 0.12, (r, g, b) => r > 60 && b > 120 && g < 70);
                    if (srbDark >= 240 && srbPurple >= 3) {
                        det.ScreenKind = "super_rebirth_modal";
                        det.Confidence = 0.90;
                    }
                }
            }
        }

        // Compute fast static perceptual hash (excludes rotating 3D droid model & hover shimmer!)
        ulong hash = 14695981039346656037UL;
        Action<double, double, double, double, int, int> hashBox = (hx0, hy0, hx1, hy1, nx, ny) => {
            int sx0 = Math.Max(0, (int)(PROBE_W * hx0)), sx1 = Math.Min(PROBE_W - 1, (int)(PROBE_W * hx1));
            int sy0 = Math.Max(0, (int)(PROBE_H * hy0)), sy1 = Math.Min(PROBE_H - 1, (int)(PROBE_H * hy1));
            int dx = Math.Max(1, (sx1 - sx0) / Math.Max(1, nx));
            int dy = Math.Max(1, (sy1 - sy0) / Math.Max(1, ny));
            for (int y = sy0; y < sy1; y += dy) {
                int ro = y * rowBytes;
                for (int x = sx0; x < sx1; x += dx) {
                    int i = ro + x * 3;
                    uint q = (uint)(((probe[i + 2] >> 5) << 6) | ((probe[i + 1] >> 5) << 3) | (probe[i] >> 5));
                    hash ^= q;
                    hash *= 1099511628211UL;
                }
            }
        };

        if (det.ScreenKind == "droid_card") {
            double cw = det.CardX1 - det.CardX0;
            double ch = det.CardY1 - det.CardY0;
            hashBox(det.CardX0 + cw * 0.03, det.CardY0 + ch * 0.20, det.CardX0 + cw * 0.43, det.CardY0 + ch * 0.64, 12, 10);
            hashBox(det.SellBtnX0 + (det.SellBtnX1 - det.SellBtnX0) * 0.55, det.SellBtnY0, det.SellBtnX1, det.SellBtnY1, 8, 4);
        } else if (det.ScreenKind == "rebirth_modal") {
            hashBox(0.02, 0.01, 0.30, 0.09, 10, 4);
            hashBox(0.35, 0.59, 0.65, 0.74, 12, 5);
        } else {
            hashBox(0.14, 0.20, 0.84, 0.80, 10, 8);
        }

        det.FrameHash = hash.ToString("X16");
        return det;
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
                for (int y = 0; y < h; y++) {
                    int ro = y * stride;
                    for (int x = 0; x < w; x++) {
                        int i = ro + x * 3;
                        byte b = buf[i], g = buf[i + 1], r = buf[i + 2];
                        bool isCyan = (g >= 150 && b >= 160 && r <= 155 && (b - r) >= 40);
                        byte outV = isCyan ? (byte)0 : (byte)255;
                        buf[i] = outV; buf[i + 1] = outV; buf[i + 2] = outV;
                    }
                }
            } else {
                int threshold = mode == "white_on_black_inv" ? 198 : (mode == "white_soft_inv" ? 172 : 162);
                int maxDiff = mode == "white_on_black_inv" ? 56 : (mode == "white_soft_inv" ? 68 : 120);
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

    public static byte[] BitmapToBgraBytes(Bitmap bmp) {
        int w = bmp.Width, h = bmp.Height;
        byte[] bgra = new byte[w * h * 4];
        var bd = bmp.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppPArgb);
        try {
            int stride = bd.Stride;
            int rowBytes = w * 4;
            if (stride == rowBytes) {
                Marshal.Copy(bd.Scan0, bgra, 0, bgra.Length);
            } else {
                for (int y = 0; y < h; y++) {
                    Marshal.Copy(IntPtr.Add(bd.Scan0, y * stride), bgra, y * rowBytes, rowBytes);
                }
            }
        } finally {
            bmp.UnlockBits(bd);
        }
        return bgra;
    }

    // Stacks crops into ONE composite bitmap with EXACT Y-band boundaries (NO synthetic SECNAME text that OCR can garble!)
    public static BandSheet ComposeBandSheet(string[] bandNames, Bitmap[] crops) {
        int pad = 16;
        int maxW = 160;
        int totalH = pad;
        for (int i = 0; i < crops.Length; i++) {
            if (crops[i] == null) continue;
            if (crops[i].Width + pad * 2 > maxW) maxW = crops[i].Width + pad * 2;
            totalH += crops[i].Height + pad;
        }
        var sheet = new Bitmap(maxW, Math.Max(48, totalH), PixelFormat.Format32bppPArgb);
        var names = new List<string>();
        var yStarts = new List<int>();
        var yEnds = new List<int>();

        using (var g = Graphics.FromImage(sheet)) {
            g.Clear(Color.White);
            int y = pad;
            for (int i = 0; i < crops.Length; i++) {
                if (crops[i] == null) continue;
                names.Add(bandNames[i]);
                yStarts.Add(Math.Max(0, y - 6));
                g.DrawImage(crops[i], pad, y);
                y += crops[i].Height;
                yEnds.Add(y + 6);
                y += pad;
            }
        }

        var bs = new BandSheet();
        bs.Width = sheet.Width;
        bs.Height = sheet.Height;
        bs.BgraBytes = BitmapToBgraBytes(sheet);
        bs.BandNames = names.ToArray();
        bs.BandYStart = yStarts.ToArray();
        bs.BandYEnd = yEnds.ToArray();
        bs.FallbackBitmap = sheet;
        return bs;
    }

    // Stage 1 Turbo Fast-Pass Droid Card sheet (~10x fewer pixels than full 7-band sheet!)
    public static BandSheet BuildDroidCardFastBandSheet(Bitmap src, int[] safeRect, ProbeDetection det) {
        double cx0 = det != null ? det.CardX0 : 0.14;
        double cy0 = det != null ? det.CardY0 : 0.10;
        double cw  = det != null ? Math.Max(0.35, det.CardX1 - det.CardX0) : 0.72;
        double ch  = det != null ? Math.Max(0.45, det.CardY1 - det.CardY0) : 0.82;

        double topRx = det != null && det.TopBtnX1 > det.TopBtnX0 + 0.05 ? Math.Max(0.0, det.TopBtnX0 - 0.01) : (cx0 + cw * 0.50);
        double topRy = det != null && det.TopBtnY1 > det.TopBtnY0 + 0.02 ? Math.Max(0.0, det.TopBtnY0 - 0.01) : (cy0 + ch * 0.08);
        double topRw = det != null && det.TopBtnX1 > det.TopBtnX0 + 0.05 ? Math.Min(1.0 - topRx, Math.Max(0.18, (det.TopBtnX1 - det.TopBtnX0) + 0.02)) : (cw * 0.46);
        double topRh = det != null && det.TopBtnY1 > det.TopBtnY0 + 0.02 ? Math.Min(1.0 - topRy, Math.Max(0.055, (det.TopBtnY1 - det.TopBtnY0) + 0.02)) : (ch * 0.10);

        double sellRx = det != null && det.SellBtnX1 > det.SellBtnX0 + 0.05 ? Math.Max(0.0, det.SellBtnX0 - 0.012) : (cx0 + cw * 0.50);
        double sellRy = det != null && det.SellBtnY1 > det.SellBtnY0 + 0.02 ? Math.Max(0.0, det.SellBtnY0 - 0.012) : (cy0 + ch * 0.65);
        double sellRw = det != null && det.SellBtnX1 > det.SellBtnX0 + 0.05 ? Math.Min(1.0 - sellRx, Math.Max(0.18, (det.SellBtnX1 - det.SellBtnX0) + 0.024)) : (cw * 0.46);
        double sellRh = det != null && det.SellBtnY1 > det.SellBtnY0 + 0.02 ? Math.Min(1.0 - sellRy, Math.Max(0.055, (det.SellBtnY1 - det.SellBtnY0) + 0.024)) : (ch * 0.12);

        var cNameInv = CropSub(src, safeRect, cx0 + cw * 0.02, cy0 + ch * 0.185, cw * 0.43, ch * 0.12, 0.95, "white_on_black_inv");
        var cTierRaw = CropSub(src, safeRect, cx0 + cw * 0.02, cy0 + ch * 0.285, cw * 0.43, ch * 0.085, 1.15, "none");
        var cTopAct  = CropSub(src, safeRect, topRx, topRy, topRw, topRh, 1.0, "none");
        var cSellRaw = CropSub(src, safeRect, sellRx, sellRy, sellRw, sellRh, 1.45, "none");
        try {
            return ComposeBandSheet(
                new string[] { "droid_card_name", "droid_card_tier_raw", "droid_card_actions", "droid_card_sell_btn" },
                new Bitmap[] { cNameInv, cTierRaw, cTopAct, cSellRaw }
            );
        } finally {
            cNameInv.Dispose(); cTierRaw.Dispose(); cTopAct.Dispose(); cSellRaw.Dispose();
        }
    }

    // Builds Stage 2 deep Y-banded Droid Card sheet using DYNAMIC card bounding box (works at 1080p, 1440p, 4K, ANY HUD scale!)
    public static BandSheet BuildDroidCardBandSheet(Bitmap src, int[] safeRect, ProbeDetection det, bool includeAdaptive) {
        double cx0 = det != null ? det.CardX0 : 0.14;
        double cy0 = det != null ? det.CardY0 : 0.10;
        double cw  = det != null ? Math.Max(0.35, det.CardX1 - det.CardX0) : 0.72;
        double ch  = det != null ? Math.Max(0.45, det.CardY1 - det.CardY0) : 0.82;

        double sellRx = det != null && det.SellBtnX1 > det.SellBtnX0 + 0.05 ? Math.Max(0.0, det.SellBtnX0 - 0.015) : (cx0 + cw * 0.50);
        double sellRy = det != null && det.SellBtnY1 > det.SellBtnY0 + 0.02 ? Math.Max(0.0, det.SellBtnY0 - 0.015) : (cy0 + ch * 0.65);
        double sellRw = det != null && det.SellBtnX1 > det.SellBtnX0 + 0.05 ? Math.Min(1.0 - sellRx, (det.SellBtnX1 - det.SellBtnX0) + 0.03) : (cw * 0.46);
        double sellRh = det != null && det.SellBtnY1 > det.SellBtnY0 + 0.02 ? Math.Min(1.0 - sellRy, (det.SellBtnY1 - det.SellBtnY0) + 0.03) : (ch * 0.15);

        var cNameInv = CropSub(src, safeRect, cx0 + cw * 0.02, cy0 + ch * 0.18, cw * 0.43, ch * 0.16, 1.05, "white_on_black_inv");
        var cNameRaw = CropSub(src, safeRect, cx0 + cw * 0.02, cy0 + ch * 0.18, cw * 0.43, ch * 0.18, 1.0, "none");
        var cMeta    = CropSub(src, safeRect, cx0 + cw * 0.02, cy0 + ch * 0.28, cw * 0.44, ch * 0.39, 1.25, "none");
        var cAct     = CropSub(src, safeRect, cx0 + cw * 0.46, cy0 + ch * 0.07, cw * 0.52, ch * 0.86, 0.95, "none");
        var cSellCyn = CropSub(src, safeRect, sellRx, sellRy, sellRw, sellRh, 1.85, "sell_cyan_inv");
        Bitmap cAdap = includeAdaptive
            ? CropSub(src, safeRect, cx0 + cw * 0.02, cy0 + ch * 0.27, cw * 0.43, ch * 0.115, 1.65, "adaptive_bright_inv")
            : null;
        try {
            if (cAdap != null) {
                return ComposeBandSheet(
                    new string[] { "droid_card_name", "droid_card_name_raw", "droid_card_meta", "droid_card_actions", "droid_card_sell_btn", "droid_card_tier_adaptive" },
                    new Bitmap[] { cNameInv, cNameRaw, cMeta, cAct, cSellCyn, cAdap }
                );
            }
            return ComposeBandSheet(
                new string[] { "droid_card_name", "droid_card_name_raw", "droid_card_meta", "droid_card_actions", "droid_card_sell_btn" },
                new Bitmap[] { cNameInv, cNameRaw, cMeta, cAct, cSellCyn }
            );
        } finally {
            cNameInv.Dispose(); cNameRaw.Dispose(); cMeta.Dispose(); cAct.Dispose(); cSellCyn.Dispose();
            if (cAdap != null) cAdap.Dispose();
        }
    }

    public static BandSheet BuildUpgradeBandSheet(Bitmap src, int[] safeRect) {
        var cHead  = CropSub(src, safeRect, 0.16, 0.12, 0.68, 0.18, 1.35, "none");
        var cLeft  = CropSub(src, safeRect, 0.24, 0.52, 0.24, 0.16, 1.85, "white_on_black_inv");
        var cRight = CropSub(src, safeRect, 0.49, 0.52, 0.24, 0.16, 1.85, "white_on_black_inv");
        var cLMeta = CropSub(src, safeRect, 0.25, 0.56, 0.22, 0.11, 1.85, "adaptive_bright_inv");
        var cRMeta = CropSub(src, safeRect, 0.50, 0.56, 0.22, 0.11, 1.85, "adaptive_bright_inv");
        var cCost  = CropSub(src, safeRect, 0.36, 0.65, 0.26, 0.18, 1.50, "none");
        try {
            return ComposeBandSheet(
                new string[] { "upgrade_header", "upgrade_left", "upgrade_right", "upgrade_left_meta", "upgrade_right_meta", "upgrade_cost_raw" },
                new Bitmap[] { cHead, cLeft, cRight, cLMeta, cRMeta, cCost }
            );
        } finally {
            cHead.Dispose(); cLeft.Dispose(); cRight.Dispose(); cLMeta.Dispose(); cRMeta.Dispose(); cCost.Dispose();
        }
    }

    public static BandSheet BuildRebirthBandSheet(Bitmap src, int[] safeRect) {
        var cHead = CropSub(src, safeRect, 0.00, 0.00, 0.28, 0.09, 1.9, "none");
        var cRank = CropSub(src, safeRect, 0.14, 0.00, 0.16, 0.08, 2.2, "white_soft_inv");
        var cPath = CropSub(src, safeRect, 0.82, 0.00, 0.15, 0.08, 2.0, "white_soft_inv");
        try {
            return ComposeBandSheet(
                new string[] { "rebirth_header", "rebirth_rank", "rebirth_path" },
                new Bitmap[] { cHead, cRank, cPath }
            );
        } finally {
            cHead.Dispose(); cRank.Dispose(); cPath.Dispose();
        }
    }

    public static BandSheet BuildSuperRebirthBandSheet(Bitmap src, int[] safeRect) {
        var cHead = CropSub(src, safeRect, 0.16, 0.12, 0.68, 0.18, 1.4, "none");
        var cWork = CropSub(src, safeRect, 0.80, 0.18, 0.16, 0.08, 1.9, "none");
        var cReqs = CropSub(src, safeRect, 0.10, 0.41, 0.22, 0.33, 1.8, "white_soft_inv");
        var cGain = CropSub(src, safeRect, 0.37, 0.20, 0.26, 0.56, 1.5, "none");
        try {
            return ComposeBandSheet(
                new string[] { "upgrade_header", "super_workshop", "super_reqs_inv", "super_gain" },
                new Bitmap[] { cHead, cWork, cReqs, cGain }
            );
        } finally {
            cHead.Dispose(); cWork.Dispose(); cReqs.Dispose(); cGain.Dispose();
        }
    }

    public static string CaptureCardJpegBase64(Bitmap src, int[] safeRect, ProbeDetection det) {
        int ux = safeRect[0], uy = safeRect[1], uw = safeRect[2], uh = safeRect[3];
        double rx0 = det != null ? Math.Max(0.0, det.CardX0 - 0.02) : 0.06;
        double ry0 = det != null ? Math.Max(0.0, det.CardY0 - 0.02) : 0.12;
        double rw  = det != null ? Math.Min(1.0 - rx0, (det.CardX1 - det.CardX0) + 0.04) : 0.84;
        double rh  = det != null ? Math.Min(1.0 - ry0, (det.CardY1 - det.CardY0) + 0.04) : 0.78;
        int cx = Math.Max(0, ux + (int)(uw * rx0));
        int cy = Math.Max(0, uy + (int)(uh * ry0));
        int cw = Math.Max(32, Math.Min(src.Width - cx, (int)(uw * rw)));
        int ch = Math.Max(32, Math.Min(src.Height - cy, (int)(uh * rh)));
        int dw = Math.Min(560, cw);
        int dh = Math.Max(64, (int)Math.Round(ch * ((double)dw / Math.Max(1.0, (double)cw))));
        using (var cardBmp = new Bitmap(dw, dh, PixelFormat.Format24bppRgb))
        using (var ms = new MemoryStream()) {
            using (var g = Graphics.FromImage(cardBmp)) {
                g.InterpolationMode = InterpolationMode.Bilinear;
                g.DrawImage(src, new Rectangle(0, 0, dw, dh), new Rectangle(cx, cy, cw, ch), GraphicsUnit.Pixel);
            }
            cardBmp.Save(ms, ImageFormat.Jpeg);
            return Convert.ToBase64String(ms.ToArray());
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

    public static BandSheet BuildHudBandSheet(Bitmap src) {
        int[] fullRect = new int[] { 0, 0, src.Width, src.Height };
        var names = new List<string>();
        var crops = new List<Bitmap>();
        try {
            names.Add("hud_bottom_left");
            crops.Add(CropSub(src, fullRect, 0.00, 0.90, 0.38, 0.10, 1.35, "none"));
            names.Add("sandcrawler_feed");
            crops.Add(CropSub(src, fullRect, 0.00, 0.31, 0.36, 0.19, 1.45, "none"));

            int[] anchor = FindRebirthAnchor(src);
            if (anchor != null) {
                int ax = anchor[0], ay = anchor[1], h = anchor[2], endX = anchor[3];
                double sc = Math.Max(1.6, 42.0 / h);
                names.Add("hud_credits");
                crops.Add(CropAnchoredHudBox(src, (int)(ax - h * 7.6), (int)(ay - h * 1.9), (int)(h * 7.2), (int)(h * 2.2), Math.Max(1.6, 40.0 / h), "white", ""));
                names.Add("hud_chips");
                crops.Add(CropAnchoredHudBox(src, endX + 1, (int)(ay - h * 1.8), (int)(h * 4.4), (int)(h * 1.6), sc, "white_soft", ""));
                names.Add("hud_nova");
                crops.Add(CropAnchoredHudBox(src, (int)(ax + h * 6.0), (int)(ay - h * 1.8), (int)(h * 4.5), (int)(h * 1.6), sc, "white_soft", "VAL"));
                names.Add("hud_rebirth");
                crops.Add(CropAnchoredHudBox(src, endX + 1, ay - 3, (int)(h * 2.0), h + 6, sc, "green", "RANK"));
                names.Add("hud_kyber");
                crops.Add(CropAnchoredHudBox(src, (int)(ax + h * 3.8), ay - 3, (int)(h * 3.0), h + 6, sc, "white_soft", "VAL"));
            }
            return ComposeBandSheet(names.ToArray(), crops.ToArray());
        } finally {
            foreach (var b in crops) { if (b != null) b.Dispose(); }
        }
    }

    public static string EscapeJson(string s) {
        if (string.IsNullOrEmpty(s)) return "";
        var sb = new StringBuilder(s.Length + 8);
        for (int i = 0; i < s.Length; i++) {
            char c = s[i];
            if (c == '\\') sb.Append("\\\\");
            else if (c == '"') sb.Append("\\\"");
            else if (c == '\n') sb.Append("\\n");
            else if (c == '\r') sb.Append("\\r");
            else if (c == '\t') sb.Append("\\t");
            else if (c >= 32 && c != 127) sb.Append(c);
            else sb.Append(' ');
        }
        return sb.ToString();
    }
}

public struct RawInputItem {
    public string Kind;
    public int X;
    public int Y;
    public long Ts;
}

/// <summary>
/// Event-driven Windows Low-Level Hardware Input Hook (WH_MOUSE_LL + WH_KEYBOARD_LL).
/// Runs its own dedicated Win32 message pump on a background thread.
/// Hook callbacks execute in <3 microseconds with zero allocations and never trip LowLevelHooksTimeout.
/// Catches 100% of fast 10ms mouse clicks and F/Enter/Space/Esc key presses!
/// </summary>
public static class NativeInputHook {
    private const int WH_KEYBOARD_LL = 13;
    private const int WH_MOUSE_LL = 14;
    private const int WM_KEYDOWN = 0x0100;
    private const int WM_SYSKEYDOWN = 0x0104;
    private const int WM_LBUTTONDOWN = 0x0201;
    private const uint WM_QUIT = 0x0012;

    private delegate IntPtr HookProc(int nCode, IntPtr wParam, IntPtr lParam);

    // Static GC-pinned delegates (NEVER collected while hooks are active!)
    private static readonly HookProc _mouseProc = MouseHookCallback;
    private static readonly HookProc _keyProc = KeyHookCallback;

    private static IntPtr _mouseHookId = IntPtr.Zero;
    private static IntPtr _keyHookId = IntPtr.Zero;
    private static Thread _hookThread = null;
    private static Thread _dispatchThread = null;
    private static uint _hookNativeThreadId = 0;
    private static volatile bool _active = false;
    private static volatile bool _emitRawToStdout = false;
    private static readonly ConcurrentQueue<RawInputItem> _queue = new ConcurrentQueue<RawInputItem>();
    private static readonly AutoResetEvent _itemReady = new AutoResetEvent(false);

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr SetWindowsHookEx(int idHook, HookProc lpfn, IntPtr hMod, uint dwThreadId);

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool UnhookWindowsHookEx(IntPtr hhk);

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool PostThreadMessage(uint threadId, uint msg, UIntPtr wParam, IntPtr lParam);

    [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr GetModuleHandle(string lpModuleName);

    [DllImport("kernel32.dll")]
    private static extern uint GetCurrentThreadId();

    private static IntPtr MouseHookCallback(int nCode, IntPtr wParam, IntPtr lParam) {
        if (nCode >= 0 && wParam == (IntPtr)WM_LBUTTONDOWN) {
            // MSLLHOOKSTRUCT starts with POINT { int x; int y; } at offset 0 and 4
            int x = Marshal.ReadInt32(lParam, 0);
            int y = Marshal.ReadInt32(lParam, 4);
            _queue.Enqueue(new RawInputItem {
                Kind = "lbutton_down",
                X = x,
                Y = y,
                Ts = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
            });
            _itemReady.Set();
        }
        return CallNextHookEx(_mouseHookId, nCode, wParam, lParam);
    }

    private static IntPtr KeyHookCallback(int nCode, IntPtr wParam, IntPtr lParam) {
        if (nCode >= 0 && (wParam == (IntPtr)WM_KEYDOWN || wParam == (IntPtr)WM_SYSKEYDOWN)) {
            int vk = Marshal.ReadInt32(lParam, 0);
            string kind = null;
            if (vk == 0x77) kind = "hotkey_f8";
            else if (vk == 0x78) kind = "hotkey_f9";
            else if (vk == 0x79) kind = "hotkey_f10";
            else if (vk == 0x45) kind = "key_e";
            else if (vk == 0x46) kind = "key_f";
            else if (vk == 0x0D) kind = "key_enter";
            else if (vk == 0x20) kind = "key_space";
            else if (vk == 0x1B) kind = "key_esc";

            if (kind != null) {
                FastOcrHelper.POINT pt;
                FastOcrHelper.GetCursorPos(out pt);
                _queue.Enqueue(new RawInputItem {
                    Kind = kind,
                    X = pt.X,
                    Y = pt.Y,
                    Ts = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
                });
                _itemReady.Set();
            }
        }
        return CallNextHookEx(_keyHookId, nCode, wParam, lParam);
    }

    public static void Start(bool emitRawToStdout) {
        _emitRawToStdout = emitRawToStdout;
        if (_active) return;
        _active = true;

        _hookThread = new Thread(() => {
            _hookNativeThreadId = GetCurrentThreadId();
            IntPtr hMod = IntPtr.Zero;
            try {
                using (var proc = Process.GetCurrentProcess()) {
                    if (proc.MainModule != null) {
                        hMod = GetModuleHandle(proc.MainModule.ModuleName);
                    }
                }
            } catch { hMod = IntPtr.Zero; }

            _mouseHookId = SetWindowsHookEx(WH_MOUSE_LL, _mouseProc, hMod, 0);
            if (_mouseHookId == IntPtr.Zero) _mouseHookId = SetWindowsHookEx(WH_MOUSE_LL, _mouseProc, IntPtr.Zero, 0);
            _keyHookId = SetWindowsHookEx(WH_KEYBOARD_LL, _keyProc, hMod, 0);
            if (_keyHookId == IntPtr.Zero) _keyHookId = SetWindowsHookEx(WH_KEYBOARD_LL, _keyProc, IntPtr.Zero, 0);

            Application.Run();

            if (_mouseHookId != IntPtr.Zero) { UnhookWindowsHookEx(_mouseHookId); _mouseHookId = IntPtr.Zero; }
            if (_keyHookId != IntPtr.Zero) { UnhookWindowsHookEx(_keyHookId); _keyHookId = IntPtr.Zero; }
        });
        _hookThread.IsBackground = true;
        _hookThread.Start();

        _dispatchThread = new Thread(() => {
            while (_active) {
                _itemReady.WaitOne(120);
                RawInputItem item;
                while (_queue.TryDequeue(out item)) {
                    if (item.Kind == "hotkey_f8" || item.Kind == "hotkey_f9" || item.Kind == "hotkey_f10") {
                        string hk = item.Kind == "hotkey_f8" ? "F8" : (item.Kind == "hotkey_f9" ? "F9" : "F10");
                        NativeStreamWatcher.EmitLine("{\"push\":true,\"event\":\"hotkey\",\"key\":\"" + hk + "\"}");
                        continue;
                    }
                    if (_emitRawToStdout) {
                        string json = string.Format(
                            CultureInfo.InvariantCulture,
                            "{{\"push\":true,\"event\":\"raw_input\",\"kind\":\"{0}\",\"x\":{1},\"y\":{2},\"ts\":{3}}}",
                            item.Kind, item.X, item.Y, item.Ts
                        );
                        NativeStreamWatcher.EmitLine(json);
                    }
                    NativeStreamWatcher.HandleHookInput(item);
                }
            }
        });
        _dispatchThread.IsBackground = true;
        _dispatchThread.Start();
    }

    public static void Stop() {
        _emitRawToStdout = false;
        if (!_active) return;
        _active = false;
        _itemReady.Set();
        if (_hookNativeThreadId != 0) {
            try { PostThreadMessage(_hookNativeThreadId, WM_QUIT, UIntPtr.Zero, IntPtr.Zero); } catch { }
            _hookNativeThreadId = 0;
        }
    }
}

public static class NativeStreamWatcher {
    private static readonly object StdoutLock = new object();
    private static readonly object ConfigLock = new object();
    private static readonly object OcrSlotLock = new object();
    private static readonly object TemplateLock = new object();
    private static readonly AutoResetEvent OcrJobReady = new AutoResetEvent(false);

    private static volatile bool _running = false;
    private static volatile bool _shutdown = false;
    private static Thread _captureThread = null;

    // Stream config
    private static int _monX = 0, _monY = 0, _monW = 1920, _monH = 1080;
    private static string _monitorLabel = "Primary Display";
    private static int _targetFps = 30;
    private static bool _inputTriggersEnabled = true;
    private static bool _includeCardImage = false;

    // Calibrated masked templates
    private static CalibratedAnchor _tplDroidCard = null;
    private static CalibratedAnchor _tplSellModal = null;
    private static CalibratedAnchor _tplDroidSold = null;

    // Latest-wins 1-slot OCR job queue
    private static OcrJob _pendingOcrJob = null;
    private static volatile bool _forceDeepCardOnce = false;

    public static void RequestDeepCardOcr() {
        _forceDeepCardOnce = true;
    }

    // Live state tracked by Thread 1 (also read by NativeInputHook dispatcher!)
    private static string _lastKind = "hud";
    private static string _prevKind = "hud";
    private static string _lastHash = "";
    private static double _lockedHudScale = 1.0;
    private static long _lastCardSeenAtMs = 0;
    private static long _lastClickSellAtMs = 0;
    private static double _cardX0 = 0.14, _cardY0 = 0.10, _cardX1 = 0.86, _cardY1 = 0.92;
    private static double _sellBtnX0 = 0.52, _sellBtnY0 = 0.64, _sellBtnX1 = 0.84, _sellBtnY1 = 0.74;
    private static double _closeBtnX0 = 0.54, _closeBtnY0 = 0.76, _closeBtnX1 = 0.82, _closeBtnY1 = 0.86;
    private static double _sellConfirmX0 = 0.44, _sellConfirmY0 = 0.56, _sellConfirmX1 = 0.76, _sellConfirmY1 = 0.82;
    private static double _sellCloseX0 = 0.16, _sellCloseY0 = 0.56, _sellCloseX1 = 0.46, _sellCloseY1 = 0.82;

    public static void EmitLine(string jsonLine) {
        lock (StdoutLock) {
            Console.Out.WriteLine(jsonLine);
            Console.Out.Flush();
        }
    }

    public static void SetTemplate(string name, string resKey, int rx, int ry, int rw, int rh, string meanRgbB64, string maskB64, int activePixels, double threshold) {
        var tpl = new CalibratedAnchor();
        tpl.Name = name;
        tpl.ResKey = resKey;
        tpl.Rx = rx; tpl.Ry = ry; tpl.Rw = rw; tpl.Rh = rh;
        tpl.MeanRgb = Convert.FromBase64String(meanRgbB64);
        tpl.Mask = Convert.FromBase64String(maskB64);
        tpl.ActivePixels = activePixels;
        tpl.Threshold = threshold > 0.1 ? threshold : 0.72;
        lock (TemplateLock) {
            if (name == "droid_card") _tplDroidCard = tpl;
            else if (name == "sell_modal") _tplSellModal = tpl;
            else if (name == "droid_sold") _tplDroidSold = tpl;
        }
    }

    public static void ClearTemplates() {
        lock (TemplateLock) {
            _tplDroidCard = null;
            _tplSellModal = null;
            _tplDroidSold = null;
        }
    }

    public static CalibratedAnchor GetTemplate(string name) {
        lock (TemplateLock) {
            if (name == "droid_card") return _tplDroidCard;
            if (name == "sell_modal") return _tplSellModal;
            if (name == "droid_sold") return _tplDroidSold;
            return null;
        }
    }

    public static string GetCalibratedAnchorNamesJson() {
        var list = new List<string>();
        lock (TemplateLock) {
            if (_tplDroidCard != null) list.Add("\"droid_card\"");
            if (_tplSellModal != null) list.Add("\"sell_modal\"");
            if (_tplDroidSold != null) list.Add("\"droid_sold\"");
        }
        return "[" + string.Join(",", list.ToArray()) + "]";
    }

    public static CalibratedAnchor CalibrateFromLiveBurst(string anchorName, int monX, int monY, int monW, int monH) {
        int[] safe = FastOcrHelper.GetModalSafeRect(monW, monH);
        int sx = monX + safe[0], sy = monY + safe[1], sw = safe[2], sh = safe[3];

        // Define canonical probe ROI per anchor (on 384x216 normalized space)
        int rx = 0, ry = 0, rw = 100, rh = 60;
        if (anchorName == "sell_modal") {
            rx = (int)(FastOcrHelper.PROBE_W * 0.14);
            ry = (int)(FastOcrHelper.PROBE_H * 0.36);
            rw = (int)(FastOcrHelper.PROBE_W * 0.68);
            rh = (int)(FastOcrHelper.PROBE_H * 0.48);
        } else if (anchorName == "droid_sold") {
            rx = (int)(FastOcrHelper.PROBE_W * 0.22);
            ry = (int)(FastOcrHelper.PROBE_H * 0.12);
            rw = (int)(FastOcrHelper.PROBE_W * 0.56);
            rh = (int)(FastOcrHelper.PROBE_H * 0.26);
        } else {
            // droid_card: right-side button column + lower CLOSE button (100% static, excludes rotating 3D droid!)
            rx = (int)(FastOcrHelper.PROBE_W * 0.44);
            ry = (int)(FastOcrHelper.PROBE_H * 0.16);
            rw = (int)(FastOcrHelper.PROBE_W * 0.46);
            rh = (int)(FastOcrHelper.PROBE_H * 0.74);
        }

        const int FRAMES = 10;
        byte[][] frames = new byte[FRAMES][];
        for (int f = 0; f < FRAMES; f++) {
            frames[f] = new byte[FastOcrHelper.PROBE_W * FastOcrHelper.PROBE_H * 3];
            FastOcrHelper.CaptureProbeRect(sx, sy, sw, sh, frames[f]);
            if (f < FRAMES - 1) Thread.Sleep(32);
        }

        int pixCount = rw * rh;
        byte[] meanRgb = new byte[pixCount * 3];
        byte[] mask = new byte[pixCount];
        int activePixels = 0;
        int rowBytes = FastOcrHelper.PROBE_W * 3;

        int idx = 0;
        for (int dy = 0; dy < rh; dy++) {
            int ro = (ry + dy) * rowBytes;
            for (int dx = 0; dx < rw; dx++) {
                int pi = ro + (rx + dx) * 3;
                int sumB = 0, sumG = 0, sumR = 0;
                for (int f = 0; f < FRAMES; f++) {
                    sumB += frames[f][pi];
                    sumG += frames[f][pi + 1];
                    sumR += frames[f][pi + 2];
                }
                int mB = sumB / FRAMES;
                int mG = sumG / FRAMES;
                int mR = sumR / FRAMES;

                int maxDev = 0;
                for (int f = 0; f < FRAMES; f++) {
                    int d = Math.Abs(frames[f][pi] - mB) + Math.Abs(frames[f][pi + 1] - mG) + Math.Abs(frames[f][pi + 2] - mR);
                    if (d > maxDev) maxDev = d;
                }

                meanRgb[idx * 3] = (byte)mB;
                meanRgb[idx * 3 + 1] = (byte)mG;
                meanRgb[idx * 3 + 2] = (byte)mR;

                // Keep static pixels with low temporal variance (masks out moving 3D background!)
                // Prefer structured UI pixels (yellow buttons, orange title, gray close, cyan border, dark card interior)
                bool lowVariance = maxDev <= 26;
                bool structuredUi =
                    (mR > 180 && mG > 110 && mB < 165) || // yellow/orange UI
                    (mB > 175 && mG > 155 && mR < 110) || // cyan border/teal
                    (Math.Abs(mR - mG) < 25 && Math.Abs(mG - mB) < 25 && mR > 85 && mR < 235) || // gray buttons
                    (mR < 32 && mG < 32 && mB < 36); // dark card interior

                if (lowVariance && structuredUi) {
                    mask[idx] = 1;
                    activePixels++;
                } else {
                    mask[idx] = 0;
                }
                idx++;
            }
        }

        // Fallback if very few structured pixels matched: accept any low-variance pixel
        if (activePixels < 80) {
            activePixels = 0;
            idx = 0;
            for (int dy = 0; dy < rh; dy++) {
                int ro = (ry + dy) * rowBytes;
                for (int dx = 0; dx < rw; dx++) {
                    int pi = ro + (rx + dx) * 3;
                    int mB = meanRgb[idx * 3], mG = meanRgb[idx * 3 + 1], mR = meanRgb[idx * 3 + 2];
                    int maxDev = 0;
                    for (int f = 0; f < FRAMES; f++) {
                        int d = Math.Abs(frames[f][pi] - mB) + Math.Abs(frames[f][pi + 1] - mG) + Math.Abs(frames[f][pi + 2] - mR);
                        if (d > maxDev) maxDev = d;
                    }
                    if (maxDev <= 24) { mask[idx] = 1; activePixels++; }
                    idx++;
                }
            }
        }

        var tpl = new CalibratedAnchor();
        tpl.Name = anchorName;
        tpl.ResKey = monW.ToString(CultureInfo.InvariantCulture) + "x" + monH.ToString(CultureInfo.InvariantCulture);
        tpl.Rx = rx; tpl.Ry = ry; tpl.Rw = rw; tpl.Rh = rh;
        tpl.MeanRgb = meanRgb;
        tpl.Mask = mask;
        tpl.ActivePixels = activePixels;
        tpl.Threshold = anchorName == "sell_modal" ? 0.72 : 0.74;

        lock (TemplateLock) {
            if (anchorName == "droid_card") _tplDroidCard = tpl;
            else if (anchorName == "sell_modal") _tplSellModal = tpl;
            else if (anchorName == "droid_sold") _tplDroidSold = tpl;
        }
        return tpl;
    }

    public static void StartOrUpdateStream(int monX, int monY, int monW, int monH, string monitorLabel, int fps, bool inputTriggers, bool includeCardImage) {
        lock (ConfigLock) {
            bool resChanged = (monW != _monW || monH != _monH);
            _monX = monX;
            _monY = monY;
            _monW = Math.Max(320, monW);
            _monH = Math.Max(240, monH);
            _monitorLabel = string.IsNullOrEmpty(monitorLabel) ? "Primary Display" : monitorLabel;
            _targetFps = fps <= 0 ? 0 : Math.Max(5, Math.Min(60, fps));
            _inputTriggersEnabled = inputTriggers;
            _includeCardImage = includeCardImage;
            if (resChanged) {
                _lockedHudScale = 1.0;
                _lastKind = "hud";
                _lastHash = "";
            }
        }

        if (_targetFps <= 0) {
            _running = false;
            return;
        }

        if (!_running) {
            _running = true;
            _lastKind = "hud";
            _prevKind = "hud";
            _lastHash = "";
            if (inputTriggers) {
                NativeInputHook.Start(false);
            }
            if (_captureThread == null || !_captureThread.IsAlive) {
                _captureThread = new Thread(CaptureLoop);
                _captureThread.IsBackground = true;
                _captureThread.Priority = ThreadPriority.AboveNormal;
                _captureThread.Start();
            }
        } else if (inputTriggers) {
            NativeInputHook.Start(false);
        }
    }

    public static void StopStream() {
        _running = false;
    }

    public static void Shutdown() {
        _running = false;
        _shutdown = true;
        NativeInputHook.Stop();
        OcrJobReady.Set();
    }

    public static bool IsShutdown() {
        return _shutdown;
    }

    private static void EnqueueOcrJob(OcrJob job) {
        lock (OcrSlotLock) {
            if (_pendingOcrJob != null && _pendingOcrJob.Sheet != null) {
                _pendingOcrJob.Sheet.DisposeFallback();
            }
            _pendingOcrJob = job;
        }
        OcrJobReady.Set();
    }

    public static OcrJob DequeueOcrJob(int waitMs) {
        OcrJobReady.WaitOne(waitMs);
        lock (OcrSlotLock) {
            var job = _pendingOcrJob;
            _pendingOcrJob = null;
            return job;
        }
    }

    public static void HandleHookInput(RawInputItem ev) {
        if (!_running) return;
        int monX, monY, monW, monH;
        bool triggers;
        lock (ConfigLock) {
            monX = _monX; monY = _monY; monW = _monW; monH = _monH;
            triggers = _inputTriggersEnabled;
        }
        if (!triggers) return;

        int[] safe = FastOcrHelper.GetModalSafeRect(monW, monH);
        int sx = monX + safe[0], sy = monY + safe[1], sw = safe[2], sh = safe[3];
        double nx = (double)(ev.X - sx) / Math.Max(1, sw);
        double ny = (double)(ev.Y - sy) / Math.Max(1, sh);
        bool inMonitor = (nx >= -0.02 && nx <= 1.02 && ny >= -0.02 && ny <= 1.02);

        long nowMs = ev.Ts;
        bool cardActive = (_lastKind == "droid_card" || _prevKind == "droid_card" || (nowMs - _lastCardSeenAtMs) < 350);
        bool sellModalOpen = (_lastKind == "sell_modal" || _prevKind == "sell_modal");
        bool armedPostCard = (_lastClickSellAtMs > 0 && (nowMs - _lastClickSellAtMs) >= 55 && (nowMs - _lastClickSellAtMs) < 10000 && _lastKind != "droid_card");

        if (sellModalOpen || armedPostCard) {
            if (ev.Kind == "key_enter") {
                _lastClickSellAtMs = 0;
                EmitInputSignal("confirm_sell", "hook_enter", nx, ny);
                return;
            }
            if (ev.Kind == "key_space") {
                _lastClickSellAtMs = 0;
                EmitInputSignal("confirm_sell", "hook_space", nx, ny);
                return;
            }
            if (ev.Kind == "key_esc") {
                _lastClickSellAtMs = 0;
                EmitInputSignal("cancel_sell", "hook_esc", nx, ny);
                return;
            }
            if (ev.Kind == "lbutton_down" && inMonitor) {
                if (nx >= _sellConfirmX0 - 0.03 && nx <= _sellConfirmX1 + 0.03 &&
                    ny >= _sellConfirmY0 - 0.04 && ny <= _sellConfirmY1 + 0.04) {
                    _lastClickSellAtMs = 0;
                    EmitInputSignal("confirm_sell", "hook_mouse_confirm", nx, ny);
                    return;
                }
                if (nx >= _sellCloseX0 - 0.03 && nx <= _sellCloseX1 + 0.03 &&
                    ny >= _sellCloseY0 - 0.04 && ny <= _sellCloseY1 + 0.04) {
                    _lastClickSellAtMs = 0;
                    EmitInputSignal("cancel_sell", "hook_mouse_cancel", nx, ny);
                    return;
                }
            }
        }

        if (cardActive) {
            if (ev.Kind == "key_f") {
                _lastClickSellAtMs = nowMs;
                EmitInputSignal("click_sell", "hook_key_f", nx, ny);
                return;
            }
            if (ev.Kind == "key_esc") {
                EmitInputSignal("close_card", "hook_esc", nx, ny);
                return;
            }
            if (ev.Kind == "lbutton_down" && inMonitor) {
                if (nx >= _sellBtnX0 - 0.025 && nx <= _sellBtnX1 + 0.025 &&
                    ny >= _sellBtnY0 - 0.025 && ny <= _sellBtnY1 + 0.025) {
                    _lastClickSellAtMs = nowMs;
                    EmitInputSignal("click_sell", "hook_mouse_sell", nx, ny);
                    return;
                }
                if (nx >= _closeBtnX0 - 0.025 && nx <= _closeBtnX1 + 0.025 &&
                    ny >= _closeBtnY0 - 0.025 && ny <= _closeBtnY1 + 0.025) {
                    EmitInputSignal("close_card", "hook_mouse_close", nx, ny);
                    return;
                }
            }
        }
    }

    private static void EmitInputSignal(string action, string source, double nx, double ny) {
        string json = string.Format(
            CultureInfo.InvariantCulture,
            "{{\"push\":true,\"event\":\"input_signal\",\"action\":\"{0}\",\"source\":\"{1}\",\"nx\":{2:0.000},\"ny\":{3:0.000},\"screenKind\":\"{4}\",\"ts\":{5}}}",
            FastOcrHelper.EscapeJson(action),
            FastOcrHelper.EscapeJson(source),
            nx, ny,
            FastOcrHelper.EscapeJson(_lastKind),
            DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
        );
        EmitLine(json);
    }

    private static void CaptureLoop() {
        byte[] probeBuf = new byte[FastOcrHelper.PROBE_W * FastOcrHelper.PROBE_H * 3];
        var frameSw = new Stopwatch();
        var metricsSw = Stopwatch.StartNew();
        long lastModalAtMs = 0;
        long lastHudJobAtMs = 0;
        int framesInWindow = 0;
        double captureMsAccum = 0.0;

        while (!_shutdown) {
            if (!_running) {
                Thread.Sleep(50);
                continue;
            }

            int monX, monY, monW, monH, fps;
            string monLabel;
            bool incImg;
            lock (ConfigLock) {
                monX = _monX; monY = _monY; monW = _monW; monH = _monH;
                monLabel = _monitorLabel;
                fps = _targetFps;
                incImg = _includeCardImage;
            }
            if (fps <= 0) {
                _running = false;
                continue;
            }

            int frameBudgetMs = Math.Max(16, (int)Math.Round(1000.0 / fps));
            frameSw.Restart();

            int[] safe = FastOcrHelper.GetModalSafeRect(monW, monH);
            int sx = monX + safe[0], sy = monY + safe[1], sw = safe[2], sh = safe[3];

            bool ok = FastOcrHelper.CaptureProbeRect(sx, sy, sw, sh, probeBuf);
            long nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

            if (ok) {
                CalibratedAnchor tCard, tSell, tSold;
                lock (TemplateLock) {
                    tCard = _tplDroidCard;
                    tSell = _tplSellModal;
                    tSold = _tplDroidSold;
                }

                var det = FastOcrHelper.DetectScreenFromProbe(probeBuf, tCard, tSell, tSold, _lastKind, _lockedHudScale);
                if (det.ScreenKind == "droid_card") {
                    _lockedHudScale = det.HudScale;
                    _cardX0 = det.CardX0; _cardY0 = det.CardY0; _cardX1 = det.CardX1; _cardY1 = det.CardY1;
                    _sellBtnX0 = det.SellBtnX0; _sellBtnY0 = det.SellBtnY0; _sellBtnX1 = det.SellBtnX1; _sellBtnY1 = det.SellBtnY1;
                    _closeBtnX0 = det.CloseBtnX0; _closeBtnY0 = det.CloseBtnY0; _closeBtnX1 = det.CloseBtnX1; _closeBtnY1 = det.CloseBtnY1;
                    _lastCardSeenAtMs = nowMs;
                } else if (det.ScreenKind == "sell_modal") {
                    _sellConfirmX0 = det.SellConfirmX0; _sellConfirmY0 = det.SellConfirmY0;
                    _sellConfirmX1 = det.SellConfirmX1; _sellConfirmY1 = det.SellConfirmY1;
                    _sellCloseX0 = det.SellCloseX0; _sellCloseY0 = det.SellCloseY0;
                    _sellCloseX1 = det.SellCloseX1; _sellCloseY1 = det.SellCloseY1;
                }

                if (det.ScreenKind != "hud") {
                    lastModalAtMs = nowMs;
                }

                // 2. State transition detection & instant push! (Hardware clicks/keys handled by NativeInputHook!)
                bool kindChanged = (det.ScreenKind != _lastKind);
                bool cardHashChanged = (det.ScreenKind == "droid_card" && det.FrameHash != _lastHash);
                bool rbHashChanged = (det.ScreenKind == "rebirth_modal" && det.FrameHash != _lastHash);
                bool deepEscalation = (det.ScreenKind == "droid_card" && _forceDeepCardOnce);
                if (deepEscalation) _forceDeepCardOnce = false;

                if (kindChanged || cardHashChanged || rbHashChanged || deepEscalation) {
                    string prevKind = _lastKind;
                    _prevKind = prevKind;
                    _lastKind = det.ScreenKind;
                    _lastHash = det.FrameHash;

                    if (kindChanged || cardHashChanged || rbHashChanged) {
                        string transJson = string.Format(
                            CultureInfo.InvariantCulture,
                            "{{\"push\":true,\"event\":\"modal_transition\",\"screenKind\":\"{0}\",\"prevKind\":\"{1}\",\"frameHash\":\"{2}\",\"hudScale\":{3:0.00},\"visualVariant\":\"{4}\",\"confidence\":{5:0.00},\"usedTemplate\":{6},\"monitorLabel\":\"{7}\",\"width\":{8},\"height\":{9},\"ts\":{10}}}",
                            FastOcrHelper.EscapeJson(det.ScreenKind),
                            FastOcrHelper.EscapeJson(prevKind),
                            FastOcrHelper.EscapeJson(det.FrameHash),
                            det.HudScale,
                            FastOcrHelper.EscapeJson(det.VisualVariant),
                            det.Confidence,
                            det.UsedTemplate ? "true" : "false",
                            FastOcrHelper.EscapeJson(monLabel),
                            monW, monH, nowMs
                        );
                        EmitLine(transJson);
                    }

                    // Enqueue high-res ROI-only OCR job on Thread 2 (NEVER blocks Thread 1!)
                    if (det.ScreenKind == "droid_card") {
                        int capX = sx + Math.Max(0, (int)Math.Floor(sw * Math.Max(0.0, det.CardX0 - 0.02)));
                        int capY = sy + Math.Max(0, (int)Math.Floor(sh * Math.Max(0.0, det.CardY0 - 0.02)));
                        int capW = Math.Min(monX + monW - capX, (int)Math.Ceiling(sw * Math.Min(1.0, (det.CardX1 - det.CardX0) + 0.04)));
                        int capH = Math.Min(monY + monH - capY, (int)Math.Ceiling(sh * Math.Min(1.0, (det.CardY1 - det.CardY0) + 0.04)));
                        using (var cardRegion = FastOcrHelper.CaptureRegionBitBlt(capX, capY, capW, capH)) {
                            var localSafe = new int[] { 0, 0, cardRegion.Width, cardRegion.Height };
                            double relW = Math.Max(0.10, (det.CardX1 - det.CardX0) + 0.04);
                            double relH = Math.Max(0.10, (det.CardY1 - det.CardY0) + 0.04);
                            double rxOff = Math.Max(0.0, det.CardX0 - 0.02);
                            double ryOff = Math.Max(0.0, det.CardY0 - 0.02);
                            var localDet = new ProbeDetection();
                            localDet.CardX0 = (det.CardX0 - rxOff) / relW;
                            localDet.CardY0 = (det.CardY0 - ryOff) / relH;
                            localDet.CardX1 = (det.CardX1 - rxOff) / relW;
                            localDet.CardY1 = (det.CardY1 - ryOff) / relH;
                            localDet.TopBtnX0 = Math.Max(0.0, (det.TopBtnX0 - rxOff) / relW);
                            localDet.TopBtnY0 = Math.Max(0.0, (det.TopBtnY0 - ryOff) / relH);
                            localDet.TopBtnX1 = Math.Min(1.0, (det.TopBtnX1 - rxOff) / relW);
                            localDet.TopBtnY1 = Math.Min(1.0, (det.TopBtnY1 - ryOff) / relH);
                            localDet.SellBtnX0 = Math.Max(0.0, (det.SellBtnX0 - rxOff) / relW);
                            localDet.SellBtnY0 = Math.Max(0.0, (det.SellBtnY0 - ryOff) / relH);
                            localDet.SellBtnX1 = Math.Min(1.0, (det.SellBtnX1 - rxOff) / relW);
                            localDet.SellBtnY1 = Math.Min(1.0, (det.SellBtnY1 - ryOff) / relH);
                            // Stage 1 Turbo Fast-Pass first (~10x fewer pixels); Stage 2 Deep Pass only on escalation!
                            var sheet = deepEscalation
                                ? FastOcrHelper.BuildDroidCardBandSheet(cardRegion, localSafe, localDet, true)
                                : FastOcrHelper.BuildDroidCardFastBandSheet(cardRegion, localSafe, localDet);
                            var job = new OcrJob();
                            job.ScreenKind = "droid_card";
                            job.FrameHash = det.FrameHash;
                            job.MonitorLabel = monLabel;
                            job.ScreenWidth = monW;
                            job.ScreenHeight = monH;
                            job.HudScale = det.HudScale;
                            job.VisualVariant = det.VisualVariant;
                            job.VisualRarity = det.VisualRarity;
                            job.EnqueuedTicks = Stopwatch.GetTimestamp();
                            job.Sheet = sheet;
                            if (incImg && deepEscalation) {
                                job.CardImageBase64 = FastOcrHelper.CaptureCardJpegBase64(cardRegion, localSafe, localDet);
                            }
                            EnqueueOcrJob(job);
                        }
                    } else if (det.ScreenKind == "upgrade_modal" || det.ScreenKind == "rebirth_modal" || det.ScreenKind == "super_rebirth_modal") {
                        using (var fullSafeBmp = FastOcrHelper.CaptureRegionBitBlt(sx, sy, sw, sh)) {
                            var localSafe = new int[] { 0, 0, fullSafeBmp.Width, fullSafeBmp.Height };
                            BandSheet sheet = null;
                            string[] rbBadges = null;
                            if (det.ScreenKind == "upgrade_modal") {
                                sheet = FastOcrHelper.BuildUpgradeBandSheet(fullSafeBmp, localSafe);
                            } else if (det.ScreenKind == "rebirth_modal") {
                                sheet = FastOcrHelper.BuildRebirthBandSheet(fullSafeBmp, localSafe);
                                rbBadges = FastOcrHelper.GetRebirthNeedBadges(fullSafeBmp);
                            } else {
                                sheet = FastOcrHelper.BuildSuperRebirthBandSheet(fullSafeBmp, localSafe);
                            }
                            var job = new OcrJob();
                            job.ScreenKind = det.ScreenKind;
                            job.FrameHash = det.FrameHash;
                            job.MonitorLabel = monLabel;
                            job.ScreenWidth = monW;
                            job.ScreenHeight = monH;
                            job.HudScale = det.HudScale;
                            job.EnqueuedTicks = Stopwatch.GetTimestamp();
                            job.Sheet = sheet;
                            job.RebirthBadges = rbBadges;
                            EnqueueOcrJob(job);
                        }
                    }
                } else if (det.ScreenKind == "hud" && (nowMs - lastModalAtMs) >= 2500 && (nowMs - lastHudJobAtMs) >= 4000) {
                    // Periodic low-priority HUD telemetry refresh when idle (never runs near modal transitions!)
                    lastHudJobAtMs = nowMs;
                    using (var monBmp = FastOcrHelper.CaptureRegionBitBlt(monX, monY, monW, monH)) {
                        var sheet = FastOcrHelper.BuildHudBandSheet(monBmp);
                        var job = new OcrJob();
                        job.ScreenKind = "hud";
                        job.FrameHash = det.FrameHash;
                        job.MonitorLabel = monLabel;
                        job.ScreenWidth = monW;
                        job.ScreenHeight = monH;
                        job.HudScale = det.HudScale;
                        job.EnqueuedTicks = Stopwatch.GetTimestamp();
                        job.Sheet = sheet;
                        EnqueueOcrJob(job);
                    }
                }
            }

            frameSw.Stop();
            framesInWindow++;
            captureMsAccum += frameSw.Elapsed.TotalMilliseconds;

            if (metricsSw.ElapsedMilliseconds >= 1500) {
                double actualFps = framesInWindow / Math.Max(0.2, metricsSw.Elapsed.TotalSeconds);
                double avgCaptureMs = captureMsAccum / Math.Max(1, framesInWindow);
                string metricsJson = string.Format(
                    CultureInfo.InvariantCulture,
                    "{{\"push\":true,\"event\":\"stream_metrics\",\"engine\":\"Native\",\"fps\":{0:0.0},\"captureMs\":{1:0.0},\"width\":{2},\"height\":{3},\"hudScale\":{4:0.00},\"screenKind\":\"{5}\",\"monitorLabel\":\"{6}\",\"calibratedAnchors\":{7}}}",
                    actualFps, avgCaptureMs, monW, monH, _lockedHudScale,
                    FastOcrHelper.EscapeJson(_lastKind),
                    FastOcrHelper.EscapeJson(monLabel),
                    GetCalibratedAnchorNamesJson()
                );
                EmitLine(metricsJson);
                framesInWindow = 0;
                captureMsAccum = 0.0;
                metricsSw.Restart();
            }

            int sleepMs = frameBudgetMs - (int)frameSw.ElapsedMilliseconds;
            if (sleepMs > 1) Thread.Sleep(sleepMs);
        }
    }
}
"@

[FastOcrHelper]::EnsureDpiAware()

# Shared WinRT OCR helper scriptblock used by BOTH Thread 2 (background runspace) AND manual scan_screen/scan_file
$ocrHelperScript = {
    $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
    })[0]
    $script:asTaskDecoder = $asTaskGeneric.MakeGenericMethod([Windows.Graphics.Imaging.BitmapDecoder])
    $script:asTaskSwBmp   = $asTaskGeneric.MakeGenericMethod([Windows.Graphics.Imaging.SoftwareBitmap])
    $script:asTaskOcr     = $asTaskGeneric.MakeGenericMethod([Windows.Media.Ocr.OcrResult])

    $script:ocrEngine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
    if (-not $script:ocrEngine) {
        $script:ocrEngine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('en-US'))
    }
    $script:useDirectGray8 = $true

    # Pre-warm WinRT OcrEngine DLLs & language model at boot so the very first droid card has 0ms cold-start!
    if ($null -ne $script:ocrEngine) {
        $warmBmp = $null
        try {
            $warmBytes = New-Object byte[] 256
            $warmBuf = [System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions]::AsBuffer($warmBytes)
            $warmBmp = [Windows.Graphics.Imaging.SoftwareBitmap]::CreateCopyFromBuffer(
                $warmBuf,
                [Windows.Graphics.Imaging.BitmapPixelFormat]::Gray8,
                16,
                16,
                [Windows.Graphics.Imaging.BitmapAlphaMode]::Ignore
            )
            $tWarm = $script:asTaskOcr.Invoke($null, @($script:ocrEngine.RecognizeAsync($warmBmp)))
            $tWarm.Wait(-1) | Out-Null
        } catch {
            $script:useDirectGray8 = $false
            try {
                if ($null -ne $warmBmp) { $warmBmp.Dispose(); $warmBmp = $null }
                $warmBgra = [FastOcrHelper]::Gray8ToBgra32((New-Object byte[] 256))
                $warmBuf2 = [System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions]::AsBuffer($warmBgra)
                $warmBmp = [Windows.Graphics.Imaging.SoftwareBitmap]::CreateCopyFromBuffer(
                    $warmBuf2,
                    [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,
                    16,
                    16,
                    [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied
                )
                $tWarm2 = $script:asTaskOcr.Invoke($null, @($script:ocrEngine.RecognizeAsync($warmBmp)))
                $tWarm2.Wait(-1) | Out-Null
            } catch { }
        } finally {
            if ($null -ne $warmBmp) { $warmBmp.Dispose() }
        }
    }

    function Invoke-OcrRawGray8Json {
        param([RawOcrRequest]$Req)
        $sw = [System.Diagnostics.Stopwatch]::StartNew()
        $swBmp = $null
        try {
            if ($null -ne $script:ocrEngine -and $Req.Width -gt 0 -and $Req.Height -gt 0) {
                if ($script:useDirectGray8) {
                    try {
                        $ibuf = [System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions]::AsBuffer($Req.GrayBytes)
                        $swBmp = [Windows.Graphics.Imaging.SoftwareBitmap]::CreateCopyFromBuffer(
                            $ibuf,
                            [Windows.Graphics.Imaging.BitmapPixelFormat]::Gray8,
                            $Req.Width,
                            $Req.Height,
                            [Windows.Graphics.Imaging.BitmapAlphaMode]::Ignore
                        )
                    } catch {
                        $script:useDirectGray8 = $false
                        $swBmp = $null
                    }
                }
                if ($null -eq $swBmp) {
                    $bgra = [FastOcrHelper]::Gray8ToBgra32($Req.GrayBytes)
                    $ibuf2 = [System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions]::AsBuffer($bgra)
                    $swBmp = [Windows.Graphics.Imaging.SoftwareBitmap]::CreateCopyFromBuffer(
                        $ibuf2,
                        [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,
                        $Req.Width,
                        $Req.Height,
                        [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied
                    )
                }

                $t3 = $script:asTaskOcr.Invoke($null, @($script:ocrEngine.RecognizeAsync($swBmp)))
                $t3.Wait(-1) | Out-Null
                $ocrRes = $t3.Result
                if ($Req.BandNames.Length -eq 1 -and $Req.BandNames[0] -eq '__words__') {
                    $wordItems = New-Object 'System.Collections.Generic.List[object]'
                    foreach ($ln in $ocrRes.Lines) {
                        foreach ($w in $ln.Words) {
                            $r = $w.BoundingRect
                            $wordItems.Add(@{
                                text = ([regex]::Replace([string]$w.Text, '[\x00-\x1F\x7F]', ' ')).Trim()
                                x = [Math]::Round([double]$r.X, 1)
                                y = [Math]::Round([double]$r.Y, 1)
                                w = [Math]::Round([double]$r.Width, 1)
                                h = [Math]::Round([double]$r.Height, 1)
                            })
                        }
                    }
                    $sw.Stop()
                    return (@{
                        ok = $true
                        _rid = $Req.Rid
                        elapsedMs = $sw.ElapsedMilliseconds
                        words = $wordItems.ToArray()
                    } | ConvertTo-Json -Compress -Depth 4)
                }
                $textList = New-Object 'System.Collections.Generic.List[string]'
                $midYList = New-Object 'System.Collections.Generic.List[double]'
                foreach ($ln in $ocrRes.Lines) {
                    $textList.Add([string]$ln.Text)
                    [int]$wc = 0
                    [double]$sumY = 0.0
                    foreach ($w in $ln.Words) {
                        $rect = $w.BoundingRect
                        $sumY += ([double]$rect.Y + ([double]$rect.Height * 0.5))
                        $wc++
                    }
                    $midYList.Add($(if ($wc -gt 0) { $sumY / [double]$wc } else { 0.0 }))
                }
                $sw.Stop()
                return [FastOcrHelper]::BuildOcrReplyJson(
                    $Req.Rid,
                    $sw.ElapsedMilliseconds,
                    $Req.BandNames,
                    $Req.BandYStart,
                    $Req.BandYEnd,
                    $textList.ToArray(),
                    $midYList.ToArray()
                )
            }
            $sw.Stop()
            return [FastOcrHelper]::BuildOcrReplyJson(
                $Req.Rid,
                $sw.ElapsedMilliseconds,
                $Req.BandNames,
                $Req.BandYStart,
                $Req.BandYEnd,
                (New-Object string[] 0),
                (New-Object double[] 0)
            )
        } finally {
            if ($null -ne $swBmp) { $swBmp.Dispose() }
        }
    }

    function Invoke-OcrBandSheet {
        param([BandSheet]$Sheet)
        $buckets = @{}
        foreach ($bn in $Sheet.BandNames) {
            if (-not $buckets.ContainsKey($bn)) { $buckets[$bn] = @() }
        }
        $swBmp = $null
        try {
            # Fast zero-BMP direct SoftwareBitmap from raw BGRA32 bytes (<1ms!)
            try {
                $ibuf = [System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions]::AsBuffer($Sheet.BgraBytes)
                $swBmp = [Windows.Graphics.Imaging.SoftwareBitmap]::CreateCopyFromBuffer(
                    $ibuf,
                    [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,
                    $Sheet.Width,
                    $Sheet.Height,
                    [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied
                )
            } catch {
                $swBmp = $null
            }

            # Automatic safe fallback to BitmapDecoder if needed
            if ($null -eq $swBmp -and $null -ne $Sheet.FallbackBitmap) {
                $ms = New-Object System.IO.MemoryStream
                try {
                    $Sheet.FallbackBitmap.Save($ms, [System.Drawing.Imaging.ImageFormat]::Bmp)
                    $ms.Position = 0
                    $ras = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($ms)
                    try {
                        $t1 = $script:asTaskDecoder.Invoke($null, @([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($ras)))
                        $t1.Wait(-1) | Out-Null
                        $decoder = $t1.Result
                        $t2 = $script:asTaskSwBmp.Invoke($null, @($decoder.GetSoftwareBitmapAsync()))
                        $t2.Wait(-1) | Out-Null
                        $swBmp = $t2.Result
                    } finally {
                        $ras.Dispose()
                    }
                } finally {
                    $ms.Dispose()
                }
            }

            if ($null -eq $swBmp -or $null -eq $script:ocrEngine) {
                return $buckets
            }

            $t3 = $script:asTaskOcr.Invoke($null, @($script:ocrEngine.RecognizeAsync($swBmp)))
            $t3.Wait(-1) | Out-Null
            $ocrRes = $t3.Result

            # Partition OcrLines deterministically by exact vertical BoundingRect.Y band (0% dropped labels!)
            foreach ($line in $ocrRes.Lines) {
                $txt = ([regex]::Replace($line.Text, '[\x00-\x1F]', ' ')).Trim()
                if (-not $txt) { continue }
                [int]$wCount = 0
                [double]$sumY = 0.0
                foreach ($w in $line.Words) {
                    $sumY += ([double]$w.BoundingRect.Y + ([double]$w.BoundingRect.Height * 0.5))
                    $wCount++
                }
                $midY = if ($wCount -gt 0) { $sumY / [double]$wCount } else { 0.0 }
                $assigned = $null
                for ($bi = 0; $bi -lt $Sheet.BandNames.Length; $bi++) {
                    if ($midY -ge $Sheet.BandYStart[$bi] -and $midY -le $Sheet.BandYEnd[$bi]) {
                        $assigned = $Sheet.BandNames[$bi]
                        break
                    }
                }
                if (-not $assigned -and $Sheet.BandNames.Length -gt 0) {
                    # Nearest band fallback
                    $bestDist = [double]::MaxValue
                    for ($bi = 0; $bi -lt $Sheet.BandNames.Length; $bi++) {
                        $bandMid = ($Sheet.BandYStart[$bi] + $Sheet.BandYEnd[$bi]) * 0.5
                        $dist = [Math]::Abs($midY - $bandMid)
                        if ($dist -lt $bestDist) {
                            $bestDist = $dist
                            $assigned = $Sheet.BandNames[$bi]
                        }
                    }
                }
                if ($assigned) {
                    $buckets[$assigned] += $txt
                }
            }
            return $buckets
        } finally {
            if ($null -ne $swBmp) { $swBmp.Dispose() }
            $Sheet.DisposeFallback()
        }
    }

    function Invoke-OcrPngBandSheet {
        param([string]$PngBase64, $Bands)
        $bandList = @($Bands)
        $buckets = @{}
        foreach ($b in $bandList) {
            if ($null -eq $b) { continue }
            $bn = [string]$b.name
            if (-not $buckets.ContainsKey($bn)) { $buckets[$bn] = @() }
        }
        $swBmp = $null
        $ms = $null
        $ras = $null
        try {
            $bytes = [Convert]::FromBase64String($PngBase64)
            $ms = New-Object System.IO.MemoryStream(,$bytes)
            $ras = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($ms)
            $t1 = $script:asTaskDecoder.Invoke($null, @([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($ras)))
            $t1.Wait(-1) | Out-Null
            $decoder = $t1.Result
            $t2 = $script:asTaskSwBmp.Invoke($null, @($decoder.GetSoftwareBitmapAsync()))
            $t2.Wait(-1) | Out-Null
            $swBmp = $t2.Result

            if ($null -eq $swBmp -or $null -eq $script:ocrEngine) {
                return $buckets
            }

            $t3 = $script:asTaskOcr.Invoke($null, @($script:ocrEngine.RecognizeAsync($swBmp)))
            $t3.Wait(-1) | Out-Null
            $ocrRes = $t3.Result

            foreach ($line in $ocrRes.Lines) {
                $txt = ([regex]::Replace($line.Text, '[\x00-\x1F]', ' ')).Trim()
                if (-not $txt) { continue }
                [int]$wCount = 0
                [double]$sumY = 0.0
                foreach ($w in $line.Words) {
                    $sumY += ([double]$w.BoundingRect.Y + ([double]$w.BoundingRect.Height * 0.5))
                    $wCount++
                }
                $midY = if ($wCount -gt 0) { $sumY / [double]$wCount } else { 0.0 }
                $assigned = $null
                foreach ($b in $bandList) {
                    if ($null -ne $b -and $midY -ge [double]$b.yStart -and $midY -le [double]$b.yEnd) {
                        $assigned = [string]$b.name
                        break
                    }
                }
                if (-not $assigned -and $bandList.Count -gt 0) {
                    $bestDist = [double]::MaxValue
                    foreach ($b in $bandList) {
                        if ($null -eq $b) { continue }
                        $bandMid = ([double]$b.yStart + [double]$b.yEnd) * 0.5
                        $dist = [Math]::Abs($midY - $bandMid)
                        if ($dist -lt $bestDist) {
                            $bestDist = $dist
                            $assigned = [string]$b.name
                        }
                    }
                }
                if ($assigned) {
                    $buckets[$assigned] += $txt
                }
            }
            return $buckets
        } finally {
            if ($null -ne $swBmp) { $swBmp.Dispose() }
            if ($null -ne $ras) { $ras.Dispose() }
            if ($null -ne $ms) { $ms.Dispose() }
        }
    }
}

# Load WinRT OCR helpers on main thread (for manual scan_screen / scan_file)
. $ocrHelperScript

# Start Thread 2: dedicated background WinRT OCR consumer runspace (NEVER blocks Thread 1's 30 FPS capture!)
$ocrRunspace = [runspacefactory]::CreateRunspace()
$ocrRunspace.Open()
$ocrPs = [powershell]::Create()
$ocrPs.Runspace = $ocrRunspace
$ocrPs.AddScript($ocrHelperScript.ToString() + @"

while (-not [NativeStreamWatcher]::IsShutdown()) {
    try {
        `$job = [NativeStreamWatcher]::DequeueOcrJob(250)
        if (`$null -eq `$job) { continue }
        `$sw = [System.Diagnostics.Stopwatch]::StartNew()
        `$rois = Invoke-OcrBandSheet -Sheet `$job.Sheet
        `$sw.Stop()
        `$badges = @{}
        if (`$null -ne `$job.RebirthBadges) {
            `$badges['rebirthNeed'] = `$job.RebirthBadges
        }
        `$payload = @{
            push = `$true
            event = 'ocr_result'
            ok = `$true
            screenKind = `$job.ScreenKind
            unchanged = `$false
            frameHash = `$job.FrameHash
            monitorLabel = `$job.MonitorLabel
            width = `$job.ScreenWidth
            height = `$job.ScreenHeight
            hudScale = [Math]::Round(`$job.HudScale, 2)
            visualVariant = `$job.VisualVariant
            elapsedMs = `$sw.ElapsedMilliseconds
            rois = `$rois
            badges = `$badges
        }
        if (`$job.CardImageBase64) { `$payload['cardImageBase64'] = `$job.CardImageBase64 }
        `$json = (`$payload | ConvertTo-Json -Compress -Depth 6)
        [NativeStreamWatcher]::EmitLine(`$json)
    } catch {
        try {
            `$errJson = (@{ push = `$true; event = 'worker_error'; error = `$_.Exception.Message } | ConvertTo-Json -Compress)
            [NativeStreamWatcher]::EmitLine(`$errJson)
        } catch { }
    }
}
"@) | Out-Null
$ocrAsyncHandle = $ocrPs.BeginInvoke()

function Resolve-MonitorBounds {
    param([int]$MonitorIndex = 0, $Bounds = $null)
    if ($null -ne $Bounds -and $Bounds.width -gt 0 -and $Bounds.height -gt 0) {
        return @{ x = [int]$Bounds.x; y = [int]$Bounds.y; w = [int]$Bounds.width; h = [int]$Bounds.height }
    }
    $screens = [System.Windows.Forms.Screen]::AllScreens
    $target = if ($MonitorIndex -ge 0 -and $MonitorIndex -lt $screens.Length) { $screens[$MonitorIndex] } else { [System.Windows.Forms.Screen]::PrimaryScreen }
    return @{ x = $target.Bounds.X; y = $target.Bounds.Y; w = $target.Bounds.Width; h = $target.Bounds.Height }
}

function Analyze-StaticBitmap {
    param(
        [System.Drawing.Bitmap]$Bitmap,
        [bool]$ForceCardCheck = $false,
        [bool]$IncludeCardImage = $false,
        [bool]$SkipHudOcr = $false
    )
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $safeRect = [FastOcrHelper]::GetModalSafeRect($Bitmap.Width, $Bitmap.Height)
    $probe = [FastOcrHelper]::DownsampleBitmapToProbe($Bitmap, $safeRect)
    $det = [FastOcrHelper]::DetectScreenFromProbe(
        $probe,
        [NativeStreamWatcher]::GetTemplate('droid_card'),
        [NativeStreamWatcher]::GetTemplate('sell_modal'),
        [NativeStreamWatcher]::GetTemplate('droid_sold'),
        'hud',
        1.0
    )
    $screenKind = $det.ScreenKind
    $results = @{}
    $badges = @{}
    $cardImageBase64 = $null

    switch ($screenKind) {
        'sell_modal' {
            $results['sell_header'] = @('SELL DROID?')
            $results['sell_buttons'] = @('CLOSE', 'SELL')
        }
        'droid_sold' {
            $results['sell_header'] = @('DROID SOLD')
        }
        'droid_card' {
            $sheet = [FastOcrHelper]::BuildDroidCardBandSheet($Bitmap, $safeRect, $det, $ForceCardCheck)
            $results = Invoke-OcrBandSheet -Sheet $sheet
            if ($IncludeCardImage) {
                $cardImageBase64 = [FastOcrHelper]::CaptureCardJpegBase64($Bitmap, $safeRect, $det)
            }
        }
        'upgrade_modal' {
            $sheet = [FastOcrHelper]::BuildUpgradeBandSheet($Bitmap, $safeRect)
            $results = Invoke-OcrBandSheet -Sheet $sheet
        }
        'rebirth_modal' {
            $sheet = [FastOcrHelper]::BuildRebirthBandSheet($Bitmap, $safeRect)
            $results = Invoke-OcrBandSheet -Sheet $sheet
            $badges['rebirthNeed'] = [FastOcrHelper]::GetRebirthNeedBadges($Bitmap)
        }
        'super_rebirth_modal' {
            $sheet = [FastOcrHelper]::BuildSuperRebirthBandSheet($Bitmap, $safeRect)
            $results = Invoke-OcrBandSheet -Sheet $sheet
        }
        default {
            if (-not $SkipHudOcr -or $ForceCardCheck) {
                $hudSheet = [FastOcrHelper]::BuildHudBandSheet($Bitmap)
                $results = Invoke-OcrBandSheet -Sheet $hudSheet
            }
            if ($ForceCardCheck) {
                $cardSheet = [FastOcrHelper]::BuildDroidCardBandSheet($Bitmap, $safeRect, $det, $true)
                $cardRes = Invoke-OcrBandSheet -Sheet $cardSheet
                foreach ($k in $cardRes.Keys) { $results[$k] = $cardRes[$k] }
            }
        }
    }

    $sw.Stop()
    $out = @{
        ok = $true
        screenKind = $screenKind
        unchanged = $false
        frameHash = $det.FrameHash
        width = $Bitmap.Width
        height = $Bitmap.Height
        hudScale = [Math]::Round($det.HudScale, 2)
        visualVariant = $det.VisualVariant
        elapsedMs = $sw.ElapsedMilliseconds
        rois = $results
        badges = $badges
    }
    if ($cardImageBase64) { $out['cardImageBase64'] = $cardImageBase64 }
    return $out
}

# Main stdin command dispatcher (instant responses, never blocked by Thread 1 or Thread 2)
try {
    while ($true) {
        $line = [Console]::In.ReadLine()
        if ($null -eq $line) { break }
        $trimmed = $line.Trim()
        if (-not $trimmed) { continue }

        # Ultra-fast wire path: bypass ConvertFrom-Json & ConvertTo-Json completely for raw Gray8 OCR!
        if ($trimmed.StartsWith('RAWOCR|')) {
            try {
                $rawReq = [FastOcrHelper]::ParseRawGrayOcrLine($trimmed)
                if ($null -eq $rawReq) {
                    [NativeStreamWatcher]::EmitLine('{"ok":false,"error":"Malformed RAWOCR frame"}')
                } else {
                    $replyJson = Invoke-OcrRawGray8Json -Req $rawReq
                    [NativeStreamWatcher]::EmitLine($replyJson)
                }
            } catch {
                $errMsg = [FastOcrHelper]::EscapeJson($_.Exception.Message)
                [NativeStreamWatcher]::EmitLine("{`"ok`":false,`"error`":`"$errMsg`"}")
            }
            continue
        }

        $rid = -1
        try {
            $req = $trimmed | ConvertFrom-Json
            if ($null -ne $req._rid) { $rid = [int]$req._rid }
            if ($req.cmd -eq 'exit') { break }

            if ($req.cmd -eq 'ping') {
                $reply = @{ ok = $true; warm = $true }
                if ($rid -ge 0) { $reply['_rid'] = $rid }
                [NativeStreamWatcher]::EmitLine(($reply | ConvertTo-Json -Compress))
            }
            elseif ($req.cmd -eq 'strip_window_frame') {
                $okStrip = $false
                if ($null -ne $req.hwnd) {
                    if ($req.clear -eq $true) {
                        $okStrip = [NativeStreamWatcher]::ClearWindowRegion([int64]$req.hwnd)
                    } else {
                        $diam = if ($null -ne $req.diameter) { [int]$req.diameter } else { 36 }
                        $okStrip = [NativeStreamWatcher]::StripWindowFrame([int64]$req.hwnd, $diam)
                    }
                }
                $reply = @{ ok = $okStrip }
                if ($rid -ge 0) { $reply['_rid'] = $rid }
                [NativeStreamWatcher]::EmitLine(($reply | ConvertTo-Json -Compress))
            }
            elseif ($req.cmd -eq 'retry_card_deep') {
                [NativeStreamWatcher]::RequestDeepCardOcr()
                $reply = @{ ok = $true }
                if ($rid -ge 0) { $reply['_rid'] = $rid }
                [NativeStreamWatcher]::EmitLine(($reply | ConvertTo-Json -Compress))
            }
            elseif ($req.cmd -eq 'start_stream') {
                $monIdx = if ($null -ne $req.monitorIndex) { [int]$req.monitorIndex } else { 0 }
                $b = Resolve-MonitorBounds -MonitorIndex $monIdx -Bounds $req.bounds
                $fps = if ($null -ne $req.fps) { [int]$req.fps } else { 30 }
                $triggers = if ($null -ne $req.inputTriggers) { [bool]$req.inputTriggers } else { $true }
                $incImg = [bool]($req.includeCardImage)
                $label = if ($req.monitorLabel) { [string]$req.monitorLabel } else { "Display $($monIdx + 1) ($($b.w)x$($b.h))" }
                [NativeStreamWatcher]::StartOrUpdateStream($b.x, $b.y, $b.w, $b.h, $label, $fps, $triggers, $incImg)
                $reply = @{ ok = $true; streaming = ($fps -gt 0); fps = $fps; width = $b.w; height = $b.h }
                if ($rid -ge 0) { $reply['_rid'] = $rid }
                [NativeStreamWatcher]::EmitLine(($reply | ConvertTo-Json -Compress))
            }
            elseif ($req.cmd -eq 'stop_stream') {
                [NativeStreamWatcher]::StopStream()
                $reply = @{ ok = $true; streaming = $false }
                if ($rid -ge 0) { $reply['_rid'] = $rid }
                [NativeStreamWatcher]::EmitLine(($reply | ConvertTo-Json -Compress))
            }
            elseif ($req.cmd -eq 'load_templates') {
                [NativeStreamWatcher]::ClearTemplates()
                $loaded = @()
                if ($req.templates) {
                    foreach ($t in $req.templates) {
                        if ($t.name -and $t.meanRgb -and $t.mask) {
                            [NativeStreamWatcher]::SetTemplate(
                                [string]$t.name, [string]$t.resKey,
                                [int]$t.rx, [int]$t.ry, [int]$t.rw, [int]$t.rh,
                                [string]$t.meanRgb, [string]$t.mask,
                                [int]$t.activePixels, [double]$t.threshold
                            )
                            $loaded += [string]$t.name
                        }
                    }
                }
                $reply = @{ ok = $true; loaded = $loaded }
                if ($rid -ge 0) { $reply['_rid'] = $rid }
                [NativeStreamWatcher]::EmitLine(($reply | ConvertTo-Json -Compress))
            }
            elseif ($req.cmd -eq 'calibrate_anchor') {
                $anchor = if ($req.anchor) { [string]$req.anchor } else { 'droid_card' }
                $monIdx = if ($null -ne $req.monitorIndex) { [int]$req.monitorIndex } else { 0 }
                $b = Resolve-MonitorBounds -MonitorIndex $monIdx -Bounds $req.bounds
                $tpl = [NativeStreamWatcher]::CalibrateFromLiveBurst($anchor, $b.x, $b.y, $b.w, $b.h)
                $reply = @{
                    ok = $true
                    template = @{
                        name = $tpl.Name
                        resKey = $tpl.ResKey
                        rx = $tpl.Rx
                        ry = $tpl.Ry
                        rw = $tpl.Rw
                        rh = $tpl.Rh
                        meanRgb = [Convert]::ToBase64String($tpl.MeanRgb)
                        mask = [Convert]::ToBase64String($tpl.Mask)
                        activePixels = $tpl.ActivePixels
                        threshold = $tpl.Threshold
                    }
                }
                if ($rid -ge 0) { $reply['_rid'] = $rid }
                [NativeStreamWatcher]::EmitLine(($reply | ConvertTo-Json -Compress -Depth 5))
            }
            elseif ($req.cmd -eq 'reset_calibration') {
                [NativeStreamWatcher]::ClearTemplates()
                $reply = @{ ok = $true }
                if ($rid -ge 0) { $reply['_rid'] = $rid }
                [NativeStreamWatcher]::EmitLine(($reply | ConvertTo-Json -Compress))
            }
            elseif ($req.cmd -eq 'start_input_hooks') {
                [NativeInputHook]::Start($true)
                $reply = @{ ok = $true; hooks = $true }
                if ($rid -ge 0) { $reply['_rid'] = $rid }
                [NativeStreamWatcher]::EmitLine(($reply | ConvertTo-Json -Compress))
            }
            elseif ($req.cmd -eq 'stop_input_hooks') {
                [NativeInputHook]::Stop()
                $reply = @{ ok = $true; hooks = $false }
                if ($rid -ge 0) { $reply['_rid'] = $rid }
                [NativeStreamWatcher]::EmitLine(($reply | ConvertTo-Json -Compress))
            }
            elseif ($req.cmd -eq 'ocr_band_sheet') {
                $sw = [System.Diagnostics.Stopwatch]::StartNew()
                $rois = Invoke-OcrPngBandSheet -PngBase64 ([string]$req.pngBase64) -Bands $req.bands
                $sw.Stop()
                $reply = @{
                    ok = $true
                    elapsedMs = $sw.ElapsedMilliseconds
                    rois = $rois
                }
                if ($rid -ge 0) { $reply['_rid'] = $rid }
                [NativeStreamWatcher]::EmitLine(($reply | ConvertTo-Json -Compress -Depth 6))
            }
            elseif ($req.cmd -eq 'scan_file') {
                if (-not (Test-Path $req.path)) {
                    $errReply = @{ ok = $false; error = "File not found: $($req.path)" }
                    if ($rid -ge 0) { $errReply['_rid'] = $rid }
                    [NativeStreamWatcher]::EmitLine(($errReply | ConvertTo-Json -Compress))
                    continue
                }
                $bmp = [System.Drawing.Bitmap]::FromFile($req.path)
                try {
                    $forceCard = [bool]($req.forceCardCheck)
                    $out = Analyze-StaticBitmap -Bitmap $bmp -ForceCardCheck $forceCard
                    if ($rid -ge 0) { $out['_rid'] = $rid }
                    [NativeStreamWatcher]::EmitLine(($out | ConvertTo-Json -Compress -Depth 6))
                } finally {
                    $bmp.Dispose()
                }
            }
            elseif ($req.cmd -eq 'capture_debug_snapshot') {
                $monIdx = if ($null -ne $req.monitorIndex) { [int]$req.monitorIndex } else { 0 }
                $b = Resolve-MonitorBounds -MonitorIndex $monIdx -Bounds $req.bounds
                $bmp = [FastOcrHelper]::CaptureRegionBitBlt($b.x, $b.y, $b.w, $b.h)
                try {
                    $safeRect = [FastOcrHelper]::GetModalSafeRect($bmp.Width, $bmp.Height)
                    $probe = [FastOcrHelper]::DownsampleBitmapToProbe($bmp, $safeRect)
                    $det = [FastOcrHelper]::DetectScreenFromProbe(
                        $probe,
                        [NativeStreamWatcher]::GetTemplate('droid_card'),
                        [NativeStreamWatcher]::GetTemplate('sell_modal'),
                        [NativeStreamWatcher]::GetTemplate('droid_sold'),
                        'hud',
                        1.0
                    )
                    $ms = New-Object System.IO.MemoryStream
                    try {
                        $snapW = [Math]::Min(960, $bmp.Width)
                        $snapH = [Math]::Max(120, [int][Math]::Round($bmp.Height * ($snapW / [double]$bmp.Width)))
                        $scaled = New-Object System.Drawing.Bitmap($snapW, $snapH)
                        try {
                            $g = [System.Drawing.Graphics]::FromImage($scaled)
                            try {
                                $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::Bilinear
                                $g.DrawImage($bmp, 0, 0, $snapW, $snapH)
                            } finally { $g.Dispose() }
                            $scaled.Save($ms, [System.Drawing.Imaging.ImageFormat]::Jpeg)
                        } finally { $scaled.Dispose() }
                        $jpgB64 = [Convert]::ToBase64String($ms.ToArray())
                    } finally { $ms.Dispose() }

                    $reply = @{
                        ok = $true
                        ts = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
                        screenKind = $det.ScreenKind
                        confidence = [Math]::Round($det.Confidence, 3)
                        hudScale = [Math]::Round($det.HudScale, 2)
                        usedTemplate = $det.UsedTemplate
                        visualVariant = $det.VisualVariant
                        width = $bmp.Width
                        height = $bmp.Height
                        diagnostics = @{
                            rawBars = $det.RawBars
                            alignedButtons = $det.AlignedButtons
                            cardDark = $det.CardDark
                            sellOrange = $det.SellOrange
                            sellMatchedRows = $det.SellMatchedRows
                            tplCardScore = 0
                            tplSellScore = 0
                            rejectReason = $(if ($det.RejectReason) { $det.RejectReason } else { '' })
                        }
                        rawFramePngDataUrl = "data:image/jpeg;base64,$jpgB64"
                    }
                    if ($rid -ge 0) { $reply['_rid'] = $rid }
                    [NativeStreamWatcher]::EmitLine(($reply | ConvertTo-Json -Compress -Depth 6))
                } finally {
                    $bmp.Dispose()
                }
            }
            elseif ($req.cmd -eq 'scan_screen') {
                $monIdx = if ($null -ne $req.monitorIndex) { [int]$req.monitorIndex } else { 0 }
                $b = Resolve-MonitorBounds -MonitorIndex $monIdx -Bounds $req.bounds
                $bmp = [FastOcrHelper]::CaptureRegionBitBlt($b.x, $b.y, $b.w, $b.h)
                try {
                    $forceCard = [bool]($req.forceCardCheck)
                    $incImg = [bool]($req.includeCardImage)
                    $skipHud = [bool]($req.skipHudOcr)
                    $out = Analyze-StaticBitmap -Bitmap $bmp -ForceCardCheck $forceCard -IncludeCardImage $incImg -SkipHudOcr $skipHud
                    if ($rid -ge 0) { $out['_rid'] = $rid }
                    [NativeStreamWatcher]::EmitLine(($out | ConvertTo-Json -Compress -Depth 6))
                } finally {
                    $bmp.Dispose()
                }
            }
            else {
                $errReply = @{ ok = $false; error = "Unknown cmd: $($req.cmd)" }
                if ($rid -ge 0) { $errReply['_rid'] = $rid }
                [NativeStreamWatcher]::EmitLine(($errReply | ConvertTo-Json -Compress))
            }
        } catch {
            $errReply = @{ ok = $false; error = $_.Exception.Message; stack = $_.ScriptStackTrace }
            if ($rid -ge 0) { $errReply['_rid'] = $rid }
            [NativeStreamWatcher]::EmitLine(($errReply | ConvertTo-Json -Compress))
        }
    }
} finally {
    [NativeStreamWatcher]::Shutdown()
    try { $ocrPs.EndInvoke($ocrAsyncHandle) | Out-Null } catch { }
    try { $ocrPs.Dispose() } catch { }
    try { $ocrRunspace.Close() } catch { }
}
