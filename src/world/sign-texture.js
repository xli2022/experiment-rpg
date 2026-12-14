import * as THREE from 'three';

function hashText(text) {
  let h = 2166136261;
  for (const ch of String(text)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

function drawEmblem(ctx, x, y, r, variant, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 5;
  if (variant === 0) {
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, r * 0.42, 0, Math.PI * 2); ctx.fill();
  } else if (variant === 1) {
    ctx.rotate(Math.PI / 4);
    ctx.strokeRect(-r * 0.72, -r * 0.72, r * 1.44, r * 1.44);
    ctx.fillRect(-r * 0.3, -r * 0.3, r * 0.6, r * 0.6);
  } else if (variant === 2) {
    ctx.beginPath();
    ctx.moveTo(0, -r); ctx.lineTo(r * 0.9, r * 0.75); ctx.lineTo(-r * 0.9, r * 0.75); ctx.closePath();
    ctx.stroke();
  } else {
    for (let i = -1; i <= 1; i++) ctx.fillRect(-r * 0.75, i * r * 0.44 - 5, r * 1.5, 10);
  }
  ctx.restore();
}

// Canvas signs shared by building signs and wayfinding boards.
export function drawSign(ctx, title, subtitle, color, vertical = false) {
  const w = vertical ? 256 : 1024, h = vertical ? 1024 : 384;
  const variant = hashText(title) % 4;
  ctx.save();

  if (vertical) {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#0a1420');
    grad.addColorStop(1, '#122234');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = color + '22';
    ctx.fillRect(10, 10, w - 20, h - 20);
    ctx.strokeStyle = color;
    ctx.lineWidth = 5;
    ctx.strokeRect(12, 12, w - 24, h - 24);
    ctx.fillStyle = color;
    ctx.fillRect(28, 30, w - 56, 12);
    ctx.fillRect(28, h - 42, w - 56, 12);
    ctx.shadowColor = color;
    ctx.shadowBlur = 18;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 132px "Barlow Condensed", sans-serif';
    [...title].forEach((ch, i) => ctx.fillText(ch, w / 2, 130 + i * ((h - 260) / Math.max(title.length - 1, 1))));
    ctx.restore();
    return;
  }

  if (variant === 0) {
    // Editorial color-block poster: vibrant tinted panel with bold dark/light typography.
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, color);
    grad.addColorStop(0.75, color + 'cc');
    grad.addColorStop(1, '#121b26');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#09111a';
    ctx.fillRect(0, h - 86, w, 86);
    ctx.fillStyle = '#09111a26';
    for (let x = 28; x < w; x += 64) ctx.fillRect(x, 18, 2, h - 122);
    drawEmblem(ctx, 118, 148, 56, hashText(subtitle) % 4, '#09111a');
    ctx.fillStyle = '#09111a';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${title.length > 10 ? 112 : 148}px "Barlow Condensed", sans-serif`;
    ctx.fillText(title, 212, 150, w - 252);
    ctx.fillStyle = color;
    ctx.font = '600 32px "Barlow", sans-serif';
    ctx.fillText(subtitle, 46, h - 42, w - 190);
    ctx.fillStyle = color + 'aa';
    for (let i = 0; i < 6; i++) ctx.fillRect(w - 135 + i * 16, h - 56, i % 2 ? 6 : 10, 28);
  } else if (variant === 1) {
    // Cyber neon glass frame with scanlines and bright backlit lettering.
    ctx.fillStyle = '#070f18';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = color + '1a';
    ctx.fillRect(10, 10, w - 20, h - 20);
    ctx.fillStyle = '#ffffff0a';
    for (let y = 16; y < h - 16; y += 12) ctx.fillRect(16, y, w - 32, 3);
    ctx.strokeStyle = color;
    ctx.lineWidth = 6;
    ctx.strokeRect(14, 14, w - 28, h - 28);
    ctx.strokeStyle = color + '77';
    ctx.lineWidth = 2;
    ctx.strokeRect(28, 28, w - 56, h - 56);
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 22;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${title.length > 11 ? 114 : 154}px "Barlow Condensed", sans-serif`;
    ctx.fillText(title, w / 2, h * 0.43, w - 108);
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#e6f1f6';
    ctx.font = '600 30px "Barlow", sans-serif';
    ctx.fillText(subtitle, w / 2, h * 0.77, w - 96);
    ctx.fillStyle = color;
    ctx.fillRect(44, h - 44, 108, 6);
    ctx.fillRect(w - 152, h - 44, 108, 6);
  } else if (variant === 2) {
    // Split-panel brand banner: bold accent column + crisp pill subtitle.
    ctx.fillStyle = '#0e1722';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 206, h);
    drawEmblem(ctx, 103, h / 2, 60, (hashText(title) + 1) % 4, '#0b121b');
    ctx.strokeStyle = color + '55';
    ctx.lineWidth = 4;
    ctx.strokeRect(216, 14, w - 230, h - 28);
    ctx.fillStyle = '#f2f7fa';
    ctx.shadowColor = color;
    ctx.shadowBlur = 12;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${title.length > 10 ? 112 : 144}px "Barlow Condensed", sans-serif`;
    ctx.fillText(title, 248, h * 0.41, w - 290);
    ctx.shadowBlur = 0;
    ctx.fillStyle = color + '2e';
    ctx.fillRect(248, h * 0.65, w - 310, 56);
    ctx.fillStyle = color;
    ctx.fillRect(248, h * 0.65, 10, 56);
    ctx.fillStyle = '#e7f2f7';
    ctx.font = '600 28px "Barlow", sans-serif';
    ctx.fillText(subtitle, 276, h * 0.65 + 29, w - 356);
  } else {
    // Illuminated architectural plaque: brushed dark metal with glowing stripe.
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#1c2834');
    grad.addColorStop(0.5, '#121b24');
    grad.addColorStop(1, '#0b1219');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 18;
    ctx.fillRect(36, 30, w - 72, 10);
    ctx.fillRect(36, h - 40, w - 72, 10);
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${title.length > 11 ? 108 : 146}px "Barlow Condensed", sans-serif`;
    ctx.fillText(title, w / 2, h * 0.44, w - 120);
    ctx.fillStyle = color;
    ctx.font = '600 30px "Barlow", sans-serif';
    ctx.fillText(subtitle, w / 2, h * 0.76, w - 110);
    drawEmblem(ctx, 76, h * 0.44, 24, 0, color);
    drawEmblem(ctx, w - 76, h * 0.44, 24, 0, color);
  }

  ctx.restore();
}

export function signTexture(title, subtitle, color, vertical = false) {
  const canvas = document.createElement('canvas'); canvas.width = vertical ? 256 : 1024; canvas.height = vertical ? 1024 : 384;
  drawSign(canvas.getContext('2d'), title, subtitle, color, vertical);
  const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  return tex;
}
