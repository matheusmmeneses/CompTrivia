"use client";

import { useEffect, useRef, useState } from "react";
import { depthOf, TIERS, type TierId } from "@/lib/scoring";
import { mulberry32 } from "@/lib/daily";

/** Low-res canvas, scaled up with image-rendering: pixelated. */
export const SCENE_W = 128;
export const SCENE_H = 176;
const SURFACE_H = 56;
const LAYER_H = 104;
const LAYER_COUNT = 6;
const WORLD_H = SURFACE_H + LAYER_H * LAYER_COUNT;
const BUS_X = 64;

/** Shallow first: tape, ssd, ram, l2, l1, register. */
const LAYERS = [...TIERS].reverse();

const BASE: Record<TierId, string> = {
  tape: "#241912",
  ssd: "#1d150f",
  ram: "#10241a",
  l2: "#0c2118",
  l1: "#0b1530",
  register: "#150b29",
};

interface Props {
  /** Running total of the day's points; the packet sinks to depthOf(total). */
  total: number;
  /** Increment to play the page-fault glitch. */
  faultKey: number;
  labels: Record<TierId, string>;
  surfaceLabel: string;
  /** "Less motion" setting: draw one static frame per change instead of an animation loop. */
  lessMotion?: boolean;
}

function packetTargetY(total: number): number {
  const { layer, fraction } = depthOf(total);
  if (layer < 0) return SURFACE_H - 14;
  return SURFACE_H + layer * LAYER_H + 14 + fraction * (LAYER_H - 28);
}

function fontFamily(): string {
  if (typeof window === "undefined") return "monospace";
  const v = getComputedStyle(document.documentElement).getPropertyValue("--font-pixel").trim();
  return v || "monospace";
}

// ---------- tiny pixel primitives ----------

function rect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string) {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), w, h);
}

function disc(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string) {
  ctx.fillStyle = color;
  for (let dy = -r; dy <= r; dy++) {
    const half = Math.floor(Math.sqrt(r * r - dy * dy));
    ctx.fillRect(cx - half, cy + dy, half * 2 + 1, 1);
  }
}

// ---------- layers ----------

function drawSurface(ctx: CanvasRenderingContext2D, y0: number, t: number) {
  rect(ctx, 0, y0, SCENE_W, SURFACE_H, "#0d1526");
  // little desktop windows
  const wins = [
    [6, 8, 34, 22],
    [86, 6, 36, 18],
    [44, 22, 30, 16],
  ] as const;
  for (const [x, y, w, h] of wins) {
    rect(ctx, x, y0 + y, w, h, "#1b2a47");
    rect(ctx, x, y0 + y, w, 3, "#3a5a8f");
    for (let i = 0; i < 3; i++) rect(ctx, x + 3, y0 + y + 6 + i * 3, w - 10 - ((i * 7) % 9), 1, "#2f4673");
  }
  if (Math.floor(t * 2) % 2 === 0) rect(ctx, 47, y0 + 33, 3, 1, "#9fd1ff"); // blinking cursor
}

function drawSurfaceLabel(ctx: CanvasRenderingContext2D, label: string, font: string) {
  ctx.font = `8px ${font}`;
  const text = label.toUpperCase();
  const w = Math.ceil(ctx.measureText(text).width) + 4;
  rect(ctx, 0, SURFACE_H - 12, w, 9, "#0d1526cc");
  ctx.fillStyle = "#6f86b3";
  ctx.fillText(text, 2, SURFACE_H - 5);
}

function drawTape(ctx: CanvasRenderingContext2D, y0: number, t: number, accent: string) {
  const reels = [30, 98];
  const cy = y0 + 44;
  // tape path
  rect(ctx, reels[0]!, cy + 17, reels[1]! - reels[0]!, 1, "#5a3a22");
  rect(ctx, 56, cy + 12, 16, 8, "#3b3b44"); // read head
  rect(ctx, 58, cy + 14, 12, 2, accent);
  for (const [i, cx] of reels.entries()) {
    disc(ctx, cx, cy, 17, "#3a281b");
    disc(ctx, cx, cy, 15, "#6b4a2f");
    disc(ctx, cx, cy, 6, "#b9a58a");
    disc(ctx, cx, cy, 2, "#241912");
    const a0 = t * (i === 0 ? 0.9 : 1.2);
    for (let k = 0; k < 3; k++) {
      const a = a0 + (k * 2 * Math.PI) / 3;
      for (let r = 7; r <= 13; r++) {
        rect(ctx, cx + Math.cos(a) * r, cy + Math.sin(a) * r, 1, 1, "#2a1c12");
      }
    }
  }
}

function drawSsd(ctx: CanvasRenderingContext2D, y0: number, t: number, accent: string) {
  // PCB traces
  const rand = mulberry32(11);
  for (let i = 0; i < 18; i++) {
    const y = y0 + 14 + Math.floor(rand() * 80);
    rect(ctx, 0, y, SCENE_W, 1, "#2a1f15");
  }
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 2; col++) {
      const x = col === 0 ? 10 : 76;
      const y = y0 + 20 + row * 40;
      rect(ctx, x, y, 42, 26, "#17171c");
      rect(ctx, x + 2, y + 2, 38, 1, "#2b2b33");
      rect(ctx, x + 4, y + 11, 16, 2, accent);
      for (let p = 0; p < 10; p++) {
        rect(ctx, x + 2 + p * 4, y - 2, 2, 2, "#9a9aa6");
        rect(ctx, x + 2 + p * 4, y + 26, 2, 2, "#9a9aa6");
      }
    }
  }
  if (Math.floor(t * 3) % 2 === 0) rect(ctx, 118, y0 + 8, 3, 3, accent); // activity LED
}

function drawRam(ctx: CanvasRenderingContext2D, y0: number, t: number, accent: string) {
  const sticks = [8, 34, 82, 108];
  for (const [i, x] of sticks.entries()) {
    rect(ctx, x, y0 + 12, 14, 82, "#1e6a3b");
    rect(ctx, x, y0 + 12, 1, 82, "#2c8a50");
    for (let c = 0; c < 4; c++) rect(ctx, x + 3, y0 + 18 + c * 18, 8, 12, "#111317");
    for (let g = 0; g < 7; g++) rect(ctx, x + 1 + g * 2, y0 + 90, 1, 4, accent);
    // a bit of data flowing along the stick
    const phase = (t * 40 + i * 23) % 82;
    rect(ctx, x + 6, y0 + 12 + phase, 2, 2, "#d6ffe4");
  }
}

function drawCells(
  ctx: CanvasRenderingContext2D,
  y0: number,
  t: number,
  accent: string,
  cell: number,
  gap: number,
  speed: number,
  seed: number,
  dim: string,
) {
  const step = cell + gap;
  const cols = Math.floor((SCENE_W - 8) / step);
  const rows = Math.floor((LAYER_H - 16) / step);
  const offX = Math.floor((SCENE_W - cols * step) / 2);
  const tick = Math.floor(t * speed);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = offX + c * step;
      if (Math.abs(x + cell / 2 - BUS_X) < cell + 2) continue; // keep the bus clear
      const lit = mulberry32(seed + r * 977 + c * 131 + tick * 7919)() < 0.18;
      rect(ctx, x, y0 + 10 + r * step, cell, cell, lit ? accent : dim);
    }
  }
}

function drawRegister(ctx: CanvasRenderingContext2D, y0: number, t: number, accent: string) {
  // glow in the center of the core
  disc(ctx, BUS_X, y0 + LAYER_H / 2, 34, "#1f1238");
  disc(ctx, BUS_X, y0 + LAYER_H / 2, 22, "#2a1650");
  const tick = Math.floor(t * 6);
  for (let r = 0; r < 6; r++) {
    for (let b = 0; b < 8; b++) {
      for (const side of [0, 1]) {
        const x = side === 0 ? 6 + b * 6 : 74 + b * 6;
        const on = mulberry32(r * 64 + b + side * 512 + tick * 104729)() < 0.5;
        rect(ctx, x, y0 + 16 + r * 13, 5, 8, on ? (r % 2 ? "#f3e9ff" : accent) : "#2b1c47");
      }
    }
  }
}

function drawLayer(ctx: CanvasRenderingContext2D, index: number, y0: number, t: number) {
  const tier = LAYERS[index]!;
  rect(ctx, 0, y0, SCENE_W, LAYER_H, BASE[tier.id]);
  switch (tier.id) {
    case "tape":
      drawTape(ctx, y0, t, tier.color);
      break;
    case "ssd":
      drawSsd(ctx, y0, t, tier.color);
      break;
    case "ram":
      drawRam(ctx, y0, t, tier.color);
      break;
    case "l2":
      drawCells(ctx, y0, t, tier.color, 4, 2, 2, 21, "#173a2a");
      break;
    case "l1":
      drawCells(ctx, y0, t, tier.color, 3, 1, 5, 42, "#16264d");
      break;
    case "register":
      drawRegister(ctx, y0, t, tier.color);
      break;
  }
  // boundary line, dashed in the tier color
  for (let x = 0; x < SCENE_W; x += 4) rect(ctx, x, y0, 2, 1, tier.color);
}

/** Drawn after the bus so the bus never cuts through a label. */
function drawLabel(ctx: CanvasRenderingContext2D, index: number, y0: number, label: string, font: string) {
  const tier = LAYERS[index]!;
  ctx.font = `8px ${font}`;
  const text = label.toUpperCase();
  const w = Math.ceil(ctx.measureText(text).width) + 4;
  rect(ctx, 0, y0 + 1, w, 9, "#000000aa");
  ctx.fillStyle = tier.color;
  ctx.fillText(text, 2, y0 + 8);
}

function drawBus(ctx: CanvasRenderingContext2D, camY: number, t: number) {
  rect(ctx, BUS_X - 2, 0, 4, SCENE_H, "#00000066");
  rect(ctx, BUS_X - 1, 0, 2, SCENE_H, "#8a6a1e");
  const flow = Math.floor(t * 30);
  for (let y = -((camY + flow) % 8); y < SCENE_H; y += 8) rect(ctx, BUS_X - 1, y, 2, 2, "#e8c35a");
}

function drawPacket(ctx: CanvasRenderingContext2D, y: number, color: string, trail: number, shake: number) {
  const x = BUS_X + shake;
  for (let i = 1; i <= 3 && trail > 0; i++) {
    rect(ctx, x - 1, y - 3 - i * 4 * Math.min(1, trail), 2, 2, `${color}${["aa", "66", "33"][i - 1]}`);
  }
  rect(ctx, x - 4, y - 4, 8, 8, `${color}55`);
  rect(ctx, x - 3, y - 3, 6, 6, color);
  rect(ctx, x - 2, y - 2, 4, 4, "#ffffff");
}

export default function DepthScene({ total, faultKey, labels, surfaceLabel, lessMotion = false }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const targetRef = useRef(packetTargetY(total));
  const glitchUntil = useRef(0);
  const firstFault = useRef(faultKey);
  const [osReduce, setOsReduce] = useState(false);
  const staticMode = lessMotion || osReduce;

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setOsReduce(mq.matches);
    const onChange = () => setOsReduce(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    targetRef.current = packetTargetY(total);
  }, [total]);

  useEffect(() => {
    if (faultKey !== firstFault.current) glitchUntil.current = performance.now() + 700;
  }, [faultKey]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const reduceMotion = staticMode;
    const font = fontFamily();
    let packetY = targetRef.current;
    let raf = 0;
    let last = performance.now();

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const t = reduceMotion ? 0 : now / 1000;
      const target = targetRef.current;
      const before = packetY;
      packetY = reduceMotion ? target : packetY + (target - packetY) * Math.min(1, dt * 2.2);
      const moving = Math.abs(packetY - before) / Math.max(dt, 0.001) / 60;

      const camY = Math.max(0, Math.min(WORLD_H - SCENE_H, packetY - SCENE_H * 0.45));
      const visible = (i: number) => {
        const y0 = SURFACE_H + i * LAYER_H;
        return y0 + LAYER_H >= camY && y0 <= camY + SCENE_H;
      };
      ctx.clearRect(0, 0, SCENE_W, SCENE_H);
      ctx.save();
      ctx.translate(0, -Math.round(camY));
      if (camY < SURFACE_H) drawSurface(ctx, 0, t);
      for (let i = 0; i < LAYER_COUNT; i++) if (visible(i)) drawLayer(ctx, i, SURFACE_H + i * LAYER_H, t);
      ctx.restore();
      drawBus(ctx, camY, t);
      ctx.save();
      ctx.translate(0, -Math.round(camY));
      if (camY < SURFACE_H) drawSurfaceLabel(ctx, surfaceLabel, font);
      for (let i = 0; i < LAYER_COUNT; i++) {
        if (visible(i)) drawLabel(ctx, i, SURFACE_H + i * LAYER_H, labels[LAYERS[i]!.id], font);
      }
      ctx.restore();

      const layerIndex = Math.floor((packetY - SURFACE_H) / LAYER_H);
      const color = layerIndex >= 0 ? LAYERS[Math.min(LAYER_COUNT - 1, layerIndex)]!.color : "#9fd1ff";
      const glitching = now < glitchUntil.current && !reduceMotion;
      const shake = glitching ? Math.round(Math.sin(now / 25) * 3) : 0;
      drawPacket(ctx, Math.round(packetY - camY), color, moving, shake);

      if (glitching) {
        for (let i = 0; i < 6; i++) {
          const y = Math.floor(Math.random() * SCENE_H);
          const h = 2 + Math.floor(Math.random() * 6);
          const dx = Math.floor((Math.random() - 0.5) * 16);
          ctx.drawImage(canvas, 0, y, SCENE_W, h, dx, y, SCENE_W, h);
        }
        ctx.fillStyle = "#ff2a4a33";
        ctx.fillRect(0, 0, SCENE_W, SCENE_H);
      }
      // Static mode stops here: the effect re-runs (one new frame) when the total changes.
      if (!reduceMotion) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [labels, surfaceLabel, staticMode, staticMode ? total : null]);

  return (
    <canvas
      ref={canvasRef}
      width={SCENE_W}
      height={SCENE_H}
      className="scene-canvas"
      role="img"
      aria-label="Depth inside the computer"
    />
  );
}
