using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

internal sealed class ZyShareLauncher : Form
{
    private readonly Timer animationTimer;
    private readonly Image logo;
    private readonly byte[] installerBytes;
    private int frame;
    private bool launching;
    private float progress;

    private ZyShareLauncher()
    {
        Text = "ZY SHARE";
        StartPosition = FormStartPosition.CenterScreen;
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        MinimizeBox = false;
        ClientSize = new Size(760, 600);
        BackColor = Color.FromArgb(5, 9, 24);
        DoubleBuffered = true;
        ShowInTaskbar = true;

        Assembly assembly = Assembly.GetExecutingAssembly();
        using (Stream logoStream = assembly.GetManifestResourceStream("ZYSHARELOGO"))
        {
            if (logoStream == null) throw new InvalidOperationException("No se encontró el logotipo integrado.");
            using (Image source = Image.FromStream(logoStream))
                logo = new Bitmap(source);
        }

        using (Stream installerStream = assembly.GetManifestResourceStream("ZYSHARESETUP"))
        {
            if (installerStream == null) throw new InvalidOperationException("No se encontró el instalador integrado.");
            using (MemoryStream buffer = new MemoryStream())
            {
                installerStream.CopyTo(buffer);
                installerBytes = buffer.ToArray();
            }
        }

        animationTimer = new Timer();
        animationTimer.Interval = 33;
        animationTimer.Tick += OnAnimationTick;
        Shown += delegate { animationTimer.Start(); };
        FormClosing += delegate { animationTimer.Stop(); };
    }

    private void OnAnimationTick(object sender, EventArgs e)
    {
        frame++;
        progress = Math.Min(100f, frame * 1.12f);
        Opacity = Math.Min(1.0, frame / 22.0);
        Invalidate();

        if (progress >= 100f)
            LaunchInstaller();
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        Graphics g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        g.PixelOffsetMode = PixelOffsetMode.HighQuality;

        Rectangle area = ClientRectangle;
        using (LinearGradientBrush background = new LinearGradientBrush(
            area, Color.FromArgb(4, 8, 22), Color.FromArgb(14, 8, 38), 90f))
            g.FillRectangle(background, area);

        // Soft animated light rings around the brand mark.
        float pulse = (float)(Math.Sin(frame / 8.0) * 7.0);
        for (int i = 0; i < 5; i++)
        {
            int inset = 25 + (i * 13);
            int alpha = Math.Max(8, 35 - (i * 5));
            using (Pen cyan = new Pen(Color.FromArgb(alpha, 22, 205, 245), 1.2f))
                g.DrawEllipse(cyan, inset - pulse, inset + 28 - pulse,
                    ClientSize.Width - ((inset - pulse) * 2),
                    ClientSize.Height - ((inset + 28 - pulse) * 2));
        }

        using (Pen topLine = new Pen(Color.FromArgb(90, 20, 211, 245), 1f))
            g.DrawLine(topLine, 86, 38, ClientSize.Width - 86, 38);
        using (Pen bottomLine = new Pen(Color.FromArgb(100, 126, 61, 245), 1f))
            g.DrawLine(bottomLine, 86, ClientSize.Height - 38, ClientSize.Width - 86, ClientSize.Height - 38);

        int logoSize = 350 + (int)(Math.Sin(frame / 10.0) * 5.0);
        int logoX = (ClientSize.Width - logoSize) / 2;
        int logoY = 48 + (int)(Math.Sin(frame / 15.0) * 3.0);
        float opacity = Math.Min(1f, frame / 24f);

        using (ImageAttributes attributes = new ImageAttributes())
        {
            ColorMatrix matrix = new ColorMatrix();
            matrix.Matrix33 = opacity;
            attributes.SetColorMatrix(matrix, ColorMatrixFlag.Default, ColorAdjustType.Bitmap);
            g.DrawImage(logo, new Rectangle(logoX, logoY, logoSize, logoSize),
                0, 0, logo.Width, logo.Height, GraphicsUnit.Pixel, attributes);
        }

        using (Font headline = new Font("Segoe UI Semibold", 18f, FontStyle.Bold))
        using (SolidBrush white = new SolidBrush(Color.FromArgb(245, 245, 250)))
        using (StringFormat centered = new StringFormat())
        {
            centered.Alignment = StringAlignment.Center;
            centered.LineAlignment = StringAlignment.Center;
            g.DrawString("TU ESPACIO MULTIMEDIA", headline, white,
                new RectangleF(40, 420, ClientSize.Width - 80, 34), centered);
        }

        string status = progress < 35f ? "Preparando tu experiencia..." :
                        progress < 75f ? "Cargando el asistente de instalación..." :
                        "Iniciando configuración segura...";
        using (Font statusFont = new Font("Segoe UI", 9.5f, FontStyle.Regular))
        using (SolidBrush statusBrush = new SolidBrush(Color.FromArgb(185, 197, 218)))
        using (StringFormat centered = new StringFormat())
        {
            centered.Alignment = StringAlignment.Center;
            centered.LineAlignment = StringAlignment.Center;
            g.DrawString(status, statusFont, statusBrush,
                new RectangleF(40, 466, ClientSize.Width - 80, 24), centered);
        }

        Rectangle bar = new Rectangle(150, 515, 460, 5);
        using (SolidBrush track = new SolidBrush(Color.FromArgb(55, 105, 130, 170)))
            g.FillRectangle(track, bar);
        int fillWidth = (int)(bar.Width * (progress / 100f));
        if (fillWidth > 0)
        {
            using (LinearGradientBrush fill = new LinearGradientBrush(
                new Rectangle(bar.X, bar.Y, Math.Max(1, fillWidth), bar.Height),
                Color.FromArgb(24, 213, 245), Color.FromArgb(153, 75, 245), 0f))
                g.FillRectangle(fill, new Rectangle(bar.X, bar.Y, fillWidth, bar.Height));
        }

        using (Font footer = new Font("Segoe UI", 8f, FontStyle.Regular))
        using (SolidBrush footerBrush = new SolidBrush(Color.FromArgb(105, 163, 190)))
        using (StringFormat centered = new StringFormat())
        {
            centered.Alignment = StringAlignment.Center;
            g.DrawString("ZY INTERTECHNOLOGY  •  INSTALADOR PARA WINDOWS",
                footer, footerBrush, new RectangleF(30, 545, ClientSize.Width - 60, 20), centered);
        }
    }

    private void LaunchInstaller()
    {
        if (launching) return;
        launching = true;
        animationTimer.Stop();

        try
        {
            string tempDirectory = Path.Combine(Path.GetTempPath(), "ZY-SHARE-Setup");
            Directory.CreateDirectory(tempDirectory);
            string installerPath = Path.Combine(tempDirectory,
                "ZY-SHARE-Setup-" + Guid.NewGuid().ToString("N") + ".exe");
            File.WriteAllBytes(installerPath, installerBytes);

            ProcessStartInfo startInfo = new ProcessStartInfo(installerPath);
            startInfo.UseShellExecute = true;
            startInfo.Verb = "runas";
            startInfo.WorkingDirectory = tempDirectory;

            Process installer = Process.Start(startInfo);
            if (installer == null)
                throw new InvalidOperationException("Windows no pudo iniciar el asistente de instalación.");

            installer.EnableRaisingEvents = true;
            installer.Exited += delegate
            {
                try { if (File.Exists(installerPath)) File.Delete(installerPath); }
                catch { /* Windows may still be releasing the installer file. */ }
                try { BeginInvoke((MethodInvoker)delegate { Close(); }); }
                catch { }
            };

            if (installer.HasExited)
            {
                try { if (File.Exists(installerPath)) File.Delete(installerPath); } catch { }
                Close();
                return;
            }

            Hide();
        }
        catch (Exception ex)
        {
            MessageBox.Show(
                "No se pudo iniciar el instalador de ZY SHARE.\r\n\r\n" + ex.Message,
                "ZY SHARE", MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        }
    }

    [STAThread]
    private static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new ZyShareLauncher());
    }
}
