export interface CredentialsImageParams {
  shopName: string;
  storeId?: string | null;
  logoDataUrl?: string | null;
  localFullName: string;
  localUsername: string;
  localPassword: string;
  remoteUsername?: string | null;
  remotePassword?: string | null;
  remoteLoginUrl?: string | null;
  createdAtLabel: string;
}

const FONT_FAMILY = 'Vazirmatn, "Segoe UI", Tahoma, sans-serif';
const MONO_FAMILY = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    if (/^https?:\/\//i.test(src)) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawFittedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number
) {
  let out = text;
  if (ctx.measureText(out).width <= maxWidth) {
    ctx.fillText(out, x, y);
    return;
  }
  while (out.length > 4 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  ctx.fillText(`${out}…`, x, y);
}

interface CardRow {
  label: string;
  value: string;
  dir: 'rtl' | 'ltr';
  mono?: boolean;
  muted?: boolean;
}

export async function downloadCredentialsImage(params: CredentialsImageParams): Promise<void> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Proceed with fallback fonts if FontFaceSet rejects
    }
  }

  const width = 920;
  const padX = 48;
  const innerW = width - padX * 2;
  const rowH = 44;
  const sectionPadY = 20;
  const sectionHeaderH = 42;

  const localRows: CardRow[] = [
    { label: 'نام و نام خانوادگی', value: params.localFullName || '—', dir: 'rtl' },
    { label: 'نقش کاربری', value: 'مدیر محلی سامانه', dir: 'rtl' },
    { label: 'نام کاربری', value: params.localUsername, dir: 'ltr', mono: true },
    { label: 'رمز عبور', value: params.localPassword, dir: 'ltr', mono: true },
  ];

  const hasRemote = Boolean(params.remoteUsername);
  const remoteRows: CardRow[] = hasRemote
    ? [
        { label: 'نقش کاربری', value: 'مدیر دسترسی از راه دور (سرور مرکزی)', dir: 'rtl' },
        { label: 'نام کاربری', value: params.remoteUsername || '—', dir: 'ltr', mono: true },
        params.remotePassword
          ? { label: 'رمز عبور', value: params.remotePassword, dir: 'ltr', mono: true }
          : {
              label: 'رمز عبور',
              value: 'تنظیم‌شده قبلاً (محفوظ در سرور)',
              dir: 'rtl',
              muted: true,
            },
      ]
    : [];
  if (hasRemote && params.remoteLoginUrl) {
    remoteRows.push({
      label: 'آدرس پنل مرکزی',
      value: params.remoteLoginUrl,
      dir: 'ltr',
      mono: true,
    });
  }

  const headerH = 148;
  const storeIdBarH = params.storeId ? 58 : 0;
  const localBoxH = sectionHeaderH + localRows.length * rowH + sectionPadY;
  const remoteBoxH = hasRemote
    ? sectionHeaderH + remoteRows.length * rowH + sectionPadY
    : 0;
  const footerH = 92;
  const gapY = 22;

  let height = 36 + headerH + gapY;
  if (storeIdBarH) height += storeIdBarH + gapY;
  height += localBoxH + gapY;
  if (remoteBoxH) height += remoteBoxH + gapY;
  height += footerH + 32;

  const dpr = 2;
  const canvas = document.createElement('canvas');
  canvas.width = width * dpr;
  canvas.height = height * dpr;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('امکان ایجاد تصویر در این مرورگر وجود ندارد.');
  }
  ctx.scale(dpr, dpr);

  // Outer soft background
  ctx.fillStyle = '#f2f4f7';
  ctx.fillRect(0, 0, width, height);

  // Main white card
  const cardX = 20;
  const cardY = 18;
  const cardW = width - 40;
  const cardH = height - 36;
  ctx.save();
  ctx.shadowColor = 'rgba(15, 23, 42, 0.08)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 8;
  roundRect(ctx, cardX, cardY, cardW, cardH, 24);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();

  roundRect(ctx, cardX, cardY, cardW, cardH, 24);
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.08)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Dark header banner
  const bannerH = headerH;
  ctx.save();
  roundRect(ctx, cardX, cardY, cardW, bannerH, 24);
  ctx.clip();
  ctx.fillStyle = '#18181b';
  ctx.fillRect(cardX, cardY, cardW, bannerH);
  // Subtle geometric accent glow
  const grad = ctx.createRadialGradient(
    cardX + 120,
    cardY + 20,
    10,
    cardX + 120,
    cardY + 20,
    260
  );
  grad.addColorStop(0, 'rgba(16, 185, 129, 0.25)');
  grad.addColorStop(1, 'rgba(16, 185, 129, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(cardX, cardY, cardW, bannerH);
  ctx.restore();

  // Optional logo on right side of banner
  let textRightX = cardX + cardW - 36;
  const logoImg = params.logoDataUrl ? await loadImage(params.logoDataUrl) : null;
  if (logoImg) {
    const logoSize = 72;
    const lx = textRightX - logoSize;
    const ly = cardY + (bannerH - logoSize) / 2;
    ctx.save();
    roundRect(ctx, lx, ly, logoSize, logoSize, 16);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.clip();
    const ratio = Math.min((logoSize - 10) / logoImg.width, (logoSize - 10) / logoImg.height);
    const dw = logoImg.width * ratio;
    const dh = logoImg.height * ratio;
    ctx.drawImage(logoImg, lx + (logoSize - dw) / 2, ly + (logoSize - dh) / 2, dw, dh);
    ctx.restore();
    textRightX = lx - 22;
  }

  // Banner title & subtitle (RTL)
  ctx.direction = 'rtl';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';

  ctx.fillStyle = '#a1a1aa';
  ctx.font = `500 15px ${FONT_FAMILY}`;
  ctx.fillText('کارت اطلاعات ورود سامانه', textRightX, cardY + 50);

  ctx.fillStyle = '#ffffff';
  ctx.font = `700 28px ${FONT_FAMILY}`;
  drawFittedText(ctx, params.shopName || 'فروشگاه', textRightX, cardY + 90, innerW - 120);

  ctx.fillStyle = '#d4d4d8';
  ctx.font = `400 13.5px ${FONT_FAMILY}`;
  ctx.fillText(`تاریخ صدور: ${params.createdAtLabel}`, textRightX, cardY + 122);

  let cursorY = cardY + bannerH + gapY;

  // Store ID bar
  if (params.storeId) {
    roundRect(ctx, padX, cursorY, innerW, storeIdBarH, 14);
    ctx.fillStyle = '#ecfdf5';
    ctx.fill();
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.35)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.direction = 'rtl';
    ctx.textAlign = 'right';
    ctx.fillStyle = '#065f46';
    ctx.font = `600 14.5px ${FONT_FAMILY}`;
    ctx.fillText('شناسه رسمی فروشگاه (Store ID)', padX + innerW - 20, cursorY + storeIdBarH / 2);

    ctx.direction = 'ltr';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#064e3b';
    ctx.font = `700 16px ${MONO_FAMILY}`;
    drawFittedText(ctx, params.storeId, padX + 20, cursorY + storeIdBarH / 2, innerW * 0.56);

    cursorY += storeIdBarH + gapY;
  }

  const drawSection = (title: string, badgeText: string, badgeBg: string, badgeFg: string, rows: CardRow[]) => {
    const boxH = sectionHeaderH + rows.length * rowH + sectionPadY;
    roundRect(ctx, padX, cursorY, innerW, boxH, 16);
    ctx.fillStyle = '#f8fafc';
    ctx.fill();
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.08)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Header
    ctx.direction = 'rtl';
    ctx.textAlign = 'right';
    ctx.fillStyle = '#14181f';
    ctx.font = `700 16.5px ${FONT_FAMILY}`;
    ctx.fillText(title, padX + innerW - 22, cursorY + 28);

    // Subtle left pill badge
    ctx.font = `600 12.5px ${FONT_FAMILY}`;
    const bw = ctx.measureText(badgeText).width + 24;
    const bh = 26;
    const bx = padX + 20;
    const by = cursorY + 15;
    roundRect(ctx, bx, by, bw, bh, 13);
    ctx.fillStyle = badgeBg;
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillStyle = badgeFg;
    ctx.fillText(badgeText, bx + bw / 2, by + bh / 2 + 0.5);

    // Divider below header
    let ry = cursorY + sectionHeaderH + 8;
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.07)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padX + 20, ry);
    ctx.lineTo(padX + innerW - 20, ry);
    ctx.stroke();

    rows.forEach((row, idx) => {
      const centerY = ry + rowH / 2 + 2;
      ctx.direction = 'rtl';
      ctx.textAlign = 'right';
      ctx.fillStyle = '#525b66';
      ctx.font = `500 14.5px ${FONT_FAMILY}`;
      ctx.fillText(row.label, padX + innerW - 22, centerY);

      ctx.direction = row.dir;
      ctx.textAlign = row.dir === 'ltr' ? 'left' : 'right';
      const vx = row.dir === 'ltr' ? padX + 22 : padX + innerW - 220;
      const maxValW = innerW - 240;

      if (row.mono) {
        ctx.font = `600 15.5px ${MONO_FAMILY}`;
      } else {
        ctx.font = `${row.muted ? '500' : '600'} 15px ${FONT_FAMILY}`;
      }
      ctx.fillStyle = row.muted ? '#64748b' : '#14181f';
      drawFittedText(ctx, row.value, vx, centerY, maxValW);

      if (idx < rows.length - 1) {
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.05)';
        ctx.beginPath();
        ctx.moveTo(padX + 22, ry + rowH + 2);
        ctx.lineTo(padX + innerW - 22, ry + rowH + 2);
        ctx.stroke();
      }
      ry += rowH;
    });

    cursorY += boxH + gapY;
  };

  drawSection('حساب مدیر محلی (این رایانه)', 'محلی', '#e2e8f0', '#1e293b', localRows);

  if (hasRemote) {
    drawSection(
      'حساب مدیر سرور مرکزی (دسترسی از راه دور)',
      'سرور مرکزی',
      '#dbeafe',
      '#1d4ed8',
      remoteRows
    );
  }

  // Security warning footer
  roundRect(ctx, padX, cursorY, innerW, footerH, 14);
  ctx.fillStyle = '#fff7ed';
  ctx.fill();
  ctx.strokeStyle = 'rgba(234, 88, 12, 0.28)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.direction = 'rtl';
  ctx.textAlign = 'right';
  ctx.fillStyle = '#9a3412';
  ctx.font = `700 14px ${FONT_FAMILY}`;
  ctx.fillText('توصیه امنیتی', padX + innerW - 20, cursorY + 30);

  ctx.fillStyle = '#c2410c';
  ctx.font = `400 13.5px ${FONT_FAMILY}`;
  ctx.fillText(
    'این تصویر حاوی رمز عبور ورود به فروشگاه است. آن را در جای امن نگهداری کرده و با دیگران به اشتراک نگذارید.',
    padX + innerW - 20,
    cursorY + 60
  );

  // Trigger download via blob URL
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/png')
  );
  if (!blob) {
    throw new Error('تولید فایل PNG ناموفق بود.');
  }

  const datePart = new Date().toISOString().slice(0, 10);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `login-credentials-${datePart}.png`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
