export function startHud(canvas, getMode, getAudioLevel = () => 0) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};

  let frame = 0;
  let width = 0;
  let height = 0;
  let pixelRatio = 1;
  let smoothedLevel = 0;

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  function resize() {
    pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;

    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  }

  function color(mode, alpha = 1) {
    if (mode === "listen") return `rgba(50, 175, 255, ${alpha})`;
    if (mode === "think") return `rgba(160, 110, 255, ${alpha})`;
    return `rgba(70, 220, 255, ${alpha})`;
  }

  function circle(x, y, radius, stroke, lineWidth = 1, start = 0, end = Math.PI * 2) {
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0, radius), start, end);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }

  function draw(time) {
    frame = requestAnimationFrame(draw);

    const mode = getMode() || "idle";
    const mobile = width < 600;
    const small = width < 380;
    const unit = Math.min(width, height);
    const cx = width / 2;
    const cy = height * (height > width ? 0.46 : 0.48);

    const rawLevel = Number(getAudioLevel()) || 0;
    const targetLevel = Math.max(0, Math.min(1, rawLevel));
    smoothedLevel += (targetLevel - smoothedLevel) * 0.18;

    const motion = reducedMotion.matches ? 0.25 : 1;
    const idle = mode === "idle" || mode === "boot";
    const listening = mode === "listen";
    const thinking = mode === "think";
    const speaking = smoothedLevel > 0.025;

    const pulse = Math.sin(time * 0.0015 * motion);
    const beat = Math.sin(time * 0.004 * motion);
    const energy = speaking ? smoothedLevel : listening ? 0.18 + Math.abs(beat) * 0.12 : thinking ? 0.2 : 0.035;

    ctx.clearRect(0, 0, width, height);

    // Fundo atmosférico
    const background = ctx.createRadialGradient(
      cx, cy, unit * 0.025,
      cx, cy, unit * 0.72
    );

    background.addColorStop(0, color(mode, 0.10 + energy * 0.12));
    background.addColorStop(0.48, "rgba(15, 65, 120, 0.035)");
    background.addColorStop(1, "rgba(0, 0, 0, 0)");

    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);

    // Grade holográfica discreta
    ctx.save();
    ctx.strokeStyle = "rgba(80, 170, 230, 0.055)";
    ctx.lineWidth = 0.7;

    const grid = mobile ? 34 : 48;

    for (let x = 0; x < width; x += grid) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }

    for (let y = 0; y < height; y += grid) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    ctx.restore();

    // Centro do reator
    const baseRadius = unit * (small ? 0.105 : mobile ? 0.115 : 0.13);
    const coreRadius = baseRadius * (1 + energy * 0.20 + pulse * 0.018 * motion);

    // Aura externa
    const aura = ctx.createRadialGradient(cx, cy, 0, cx, cy, baseRadius * 3.2);
    aura.addColorStop(0, color(mode, 0.22 + energy * 0.24));
    aura.addColorStop(0.35, color(mode, 0.10 + energy * 0.12));
    aura.addColorStop(1, "rgba(0,0,0,0)");

    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(cx, cy, baseRadius * 3.2, 0, Math.PI * 2);
    ctx.fill();

    // Ondas de voz
    for (let i = 0; i < 4; i++) {
      const phase = (time * 0.00045 * motion + i / 4) % 1;
      const radius = baseRadius * (1.7 + phase * (speaking ? 2.1 + smoothedLevel : 0.7));
      const alpha = speaking
        ? (1 - phase) * (0.12 + smoothedLevel * 0.55)
        : listening ? (1 - phase) * 0.16 : 0.035;

      circle(cx, cy, radius, color(mode, alpha), speaking ? 1.2 + smoothedLevel * 2 : 1);
    }

    // Anéis orbitais
    const rings = [
      { scale: 1.45, speed: 0.00022, width: 2.0, sweep: 1.65 },
      { scale: 1.78, speed: -0.00015, width: 1.4, sweep: 2.1 },
      { scale: 2.12, speed: 0.00010, width: 1.0, sweep: 1.25 },
      { scale: 2.48, speed: -0.00007, width: 0.8, sweep: 0.9 }
    ];

    rings.forEach((ring, index) => {
      const radius = baseRadius * ring.scale * (1 + energy * (index === 0 ? 0.12 : 0.035));
      const rotation = time * ring.speed * motion * (thinking ? 2.1 : 1);
      const start = rotation + index * 1.7;

      circle(
        cx, cy, radius,
        color(mode, 0.18 + energy * (index === 0 ? 0.65 : 0.25)),
        ring.width,
        start,
        start + ring.sweep
      );
    });

    // Detalhes tecnicos externos do reator
    const detailRotation = time * 0.00012 * motion * (thinking ? 2 : 1);

    ctx.save();

    // Anel externo de calibracao
    circle(
      cx,
      cy,
      baseRadius * 2.76,
      color(mode, 0.22 + energy * 0.18),
      0.8
    );

    // Marcacoes radiais
    for (let i = 0; i < 48; i++) {
      const angle = (Math.PI * 2 * i) / 48 + detailRotation;
      const major = i % 4 === 0;

      const inner = baseRadius * 2.68;
      const outer = inner + (major ? 0.13 : 0.055) * baseRadius;

      ctx.beginPath();
      ctx.strokeStyle = color(mode, major ? 0.65 : 0.25);
      ctx.lineWidth = major ? 1.2 : 0.7;

      ctx.moveTo(
        cx + Math.cos(angle) * inner,
        cy + Math.sin(angle) * inner
      );

      ctx.lineTo(
        cx + Math.cos(angle) * outer,
        cy + Math.sin(angle) * outer
      );

      ctx.stroke();
    }

    // Segmentos luminosos em rotacao
    for (let i = 0; i < 3; i++) {
      const rotation = -detailRotation * (i + 1) + i * 2.1;
      const radius = baseRadius * (2.88 + i * 0.12);

      ctx.beginPath();
      ctx.arc(
        cx,
        cy,
        radius,
        rotation,
        rotation + 0.42 + energy * 0.12
      );

      ctx.strokeStyle = color(mode, 0.38 + energy * 0.3);
      ctx.lineWidth = i === 0 ? 2 : 1;
      ctx.stroke();
    }

    ctx.restore();
    // Pontos orbitais
    for (let i = 0; i < 8; i++) {
      const angle = time * 0.00025 * motion * (i % 2 ? -1 : 1) + i * Math.PI / 4;
      const radius = baseRadius * (1.48 + (i % 3) * 0.34);
      const dot = mobile ? 1.5 : 2.2;

      ctx.beginPath();
      ctx.fillStyle = color(mode, 0.45 + energy * 0.5);
      ctx.arc(
        cx + Math.cos(angle) * radius,
        cy + Math.sin(angle) * radius,
        dot + energy * 2,
        0,
        Math.PI * 2
      );
      ctx.fill();
    }

    // Núcleo luminoso
    const coreGradient = ctx.createRadialGradient(
      cx - coreRadius * 0.3,
      cy - coreRadius * 0.35,
      coreRadius * 0.04,
      cx,
      cy,
      coreRadius
    );

    coreGradient.addColorStop(0, "rgba(235, 252, 255, 0.98)");
    coreGradient.addColorStop(0.16, "rgba(100, 220, 255, 0.92)");
    coreGradient.addColorStop(0.48, color(mode, 0.72));
    coreGradient.addColorStop(0.78, "rgba(15, 80, 150, 0.55)");
    coreGradient.addColorStop(1, "rgba(5, 25, 55, 0.08)");

    ctx.save();
    ctx.shadowBlur = 22 + energy * 38;
    ctx.shadowColor = color(mode, 0.8);
    ctx.fillStyle = coreGradient;
    ctx.beginPath();
    ctx.arc(cx, cy, coreRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Contorno do núcleo
    circle(cx, cy, coreRadius, "rgba(190, 245, 255, 0.85)", 1.3);

    // Reflexo interno
    ctx.beginPath();
    ctx.strokeStyle = "rgba(255,255,255,0.48)";
    ctx.lineWidth = 1;
    ctx.arc(cx, cy, coreRadius * 0.68, -2.4, -0.5);
    ctx.stroke();

    // Estrutura energetica interna
    ctx.save();

    const innerRotation = time * 0.00022 * motion * (thinking ? 2 : 1);
    const innerRadius = coreRadius * 0.48;

    // Hexagono central
    ctx.beginPath();

    for (let i = 0; i < 6; i++) {
      const angle = innerRotation + (Math.PI * 2 * i) / 6;
      const x = cx + Math.cos(angle) * innerRadius;
      const y = cy + Math.sin(angle) * innerRadius;

      if (i === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    }

    ctx.closePath();
    ctx.strokeStyle = color(mode, 0.48 + energy * 0.35);
    ctx.lineWidth = 1.1;
    ctx.stroke();

    // Conexoes internas
    for (let i = 0; i < 6; i++) {
      const angle = innerRotation + (Math.PI * 2 * i) / 6;

      const x1 = cx + Math.cos(angle) * innerRadius;
      const y1 = cy + Math.sin(angle) * innerRadius;

      const x2 = cx + Math.cos(angle) * innerRadius * 0.58;
      const y2 = cy + Math.sin(angle) * innerRadius * 0.58;

      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.strokeStyle = color(mode, 0.38);
      ctx.lineWidth = 0.8;
      ctx.stroke();

      // Pontos de energia
      ctx.beginPath();
      ctx.arc(x1, y1, 1.5 + energy, 0, Math.PI * 2);
      ctx.fillStyle = color(mode, 0.85);
      ctx.fill();
    }

    // Centro de energia
    ctx.beginPath();
    ctx.arc(cx, cy, coreRadius * 0.12, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(245, 255, 255, 0.95)";
    ctx.shadowBlur = 12 + energy * 18;
    ctx.shadowColor = color(mode, 0.9);
    ctx.fill();

    // Cruz de calibracao
    ctx.shadowBlur = 0;
    ctx.strokeStyle = color(mode, 0.55);
    ctx.lineWidth = 0.8;

    ctx.beginPath();
    ctx.moveTo(cx - coreRadius * 0.28, cy);
    ctx.lineTo(cx - coreRadius * 0.17, cy);
    ctx.moveTo(cx + coreRadius * 0.17, cy);
    ctx.lineTo(cx + coreRadius * 0.28, cy);
    ctx.moveTo(cx, cy - coreRadius * 0.28);
    ctx.lineTo(cx, cy - coreRadius * 0.17);
    ctx.moveTo(cx, cy + coreRadius * 0.17);
    ctx.lineTo(cx, cy + coreRadius * 0.28);
    ctx.stroke();

    ctx.restore();
    // Indicador de estado
    const label = speaking
      ? "VOICE OUTPUT"
      : listening
        ? "LISTENING"
        : thinking
          ? "PROCESSING"
          : "SYSTEM ONLINE";

    ctx.save();
    ctx.textAlign = "center";
    ctx.font = `${mobile ? 9 : 11}px ui-monospace, monospace`;
    ctx.letterSpacing = "2px";
    ctx.fillStyle = color(mode, 0.75);
    ctx.fillText(label, cx, cy + baseRadius * 3.05);
    ctx.restore();

    // Marcadores laterais responsivos
    const sideY = cy + baseRadius * 1.8;
    const sideDistance = Math.min(width * 0.34, unit * 0.42);

    for (const direction of [-1, 1]) {
      const x = cx + direction * sideDistance;

      ctx.save();
      ctx.strokeStyle = color(mode, 0.38);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x - direction * 12, sideY);
      ctx.lineTo(x + direction * 12, sideY);
      ctx.moveTo(x, sideY - 8);
      ctx.lineTo(x, sideY + 8);
      ctx.stroke();
      ctx.restore();
    }

    // Indicador de áudio na base
    const bars = mobile ? 25 : 39;
    const barWidth = mobile ? 2 : 3;
    const gap = mobile ? 4 : 5;
    const total = bars * (barWidth + gap);
    const startX = cx - total / 2;
    const visualizer = document.querySelector("#voice-visualizer");
    const visualizerRect = visualizer?.getBoundingClientRect();

    const baseY = visualizerRect
      ? visualizerRect.top + visualizerRect.height / 2
      : Math.min(height * 0.83, cy + baseRadius * 3.8);

    for (let i = 0; i < bars; i++) {
      const position = i / bars;
      const shape = Math.sin(position * Math.PI);
      const variation = speaking
        ? 0.18 + smoothedLevel * (0.35 + Math.abs(Math.sin(time * 0.008 + i * 0.72)))
        : listening
          ? 0.12 + Math.abs(Math.sin(time * 0.003 + i * 0.5)) * 0.28
          : 0.06 + Math.abs(pulse) * 0.06;

      const barHeight = 2 + shape * variation * (mobile ? 25 : 34);

      ctx.fillStyle = color(mode, 0.25 + shape * (speaking ? 0.65 : 0.25));
      ctx.fillRect(startX + i * (barWidth + gap), baseY - barHeight / 2, barWidth, barHeight);
    }

    // Cantos de interface
    ctx.save();
    ctx.strokeStyle = "rgba(100, 190, 255, 0.35)";
    ctx.lineWidth = 1;

    const margin = mobile ? 13 : 24;
    const length = mobile ? 17 : 25;
    const corners = [
      [margin, margin, 1, 1],
      [width - margin, margin, -1, 1],
      [margin, height - margin, 1, -1],
      [width - margin, height - margin, -1, -1]
    ];

    corners.forEach(([x, y, dx, dy]) => {
      ctx.beginPath();
      ctx.moveTo(x + dx * length, y);
      ctx.lineTo(x, y);
      ctx.lineTo(x, y + dy * length);
      ctx.stroke();
    });

    ctx.restore();

    // Movimento quase imperceptível em repouso
    if (idle && !speaking) {
      const orbit = baseRadius * (2.8 + pulse * 0.04 * motion);
      circle(cx, cy, orbit, "rgba(90, 190, 255, 0.08)", 1);
    }
  }

  resize();
  window.addEventListener("resize", resize);

  frame = requestAnimationFrame(draw);

  return () => {
    cancelAnimationFrame(frame);
    window.removeEventListener("resize", resize);
  };
}
