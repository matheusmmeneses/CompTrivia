import { MAX_POINTS, QUESTIONS_PER_DAY, TIERS, depthOf, tierForPoints, tierForTotal, type TierId } from "./scoring";
import { GAME_NAME } from "./share";

export interface ShareImageInput {
  edition: number;
  points: readonly number[];
  tierLabels: Record<TierId, string>;
  /** Shown when the day ends with no points at all. */
  pageFault: string;
  /** Footer, e.g. the site's host. */
  footer?: string;
}

/** Story-sized (9:16) so it fits Instagram/WhatsApp stories without cropping. */
export const SHARE_IMAGE_SIZE = { width: 1080, height: 1920 } as const;

const BG = "#070a10";
const PANEL = "#0b1220";
const LINE = "#1f3340";
const DIM = "#5f7f88";
const TEXT = "#c8f7e6";
const PHOSPHOR = "#5ef2c8";
const MISS = "#26323a";

/** Font family behind a next/font CSS variable (falls back to monospace). */
function cssFont(variable: string): string {
  const value = typeof document === "undefined" ? "" : getComputedStyle(document.documentElement).getPropertyValue(variable).trim();
  return value || "monospace";
}

/** Draws the day's result as a PNG. Browser only. */
export async function renderShareImage(input: ShareImageInput): Promise<Blob> {
  const { width: W, height: H } = SHARE_IMAGE_SIZE;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas 2d unavailable");
  ctx.imageSmoothingEnabled = false;

  const pixel = cssFont("--font-pixel");
  const term = cssFont("--font-term");
  if (document.fonts?.ready) await document.fonts.ready;

  const total = input.points.reduce((s, p) => s + p, 0);
  const maxTotal = MAX_POINTS * QUESTIONS_PER_DAY;
  const tier = tierForTotal(total);

  // background + scanlines
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#ffffff06";
  for (let y = 0; y < H; y += 6) ctx.fillRect(0, y, W, 2);

  // pixel frame
  const frame = (x: number, y: number, w: number, h: number, color: string, t = 6) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, t);
    ctx.fillRect(x, y + h - t, w, t);
    ctx.fillRect(x, y, t, h);
    ctx.fillRect(x + w - t, y, t, h);
  };
  frame(36, 36, W - 72, H - 72, LINE, 8);

  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "center";

  // logo
  ctx.font = `700 96px ${pixel}`;
  const comp = "Comp";
  const trivia = "Trivia";
  const wComp = ctx.measureText(comp).width;
  const wTrivia = ctx.measureText(trivia).width;
  const logoX = (W - wComp - wTrivia) / 2;
  ctx.textAlign = "left";
  ctx.fillStyle = "#000";
  ctx.fillText(comp, logoX + 8, 228);
  ctx.fillText(trivia, logoX + wComp + 8, 228);
  ctx.fillStyle = "#ffffff";
  ctx.fillText(comp, logoX, 220);
  ctx.fillStyle = PHOSPHOR;
  ctx.fillText(trivia, logoX + wComp, 220);

  ctx.textAlign = "center";
  ctx.fillStyle = DIM;
  ctx.font = `400 44px ${pixel}`;
  ctx.fillText(`#${input.edition}`, W / 2, 300);

  // tier + total
  ctx.fillStyle = tier?.color ?? "#ff4d6a";
  ctx.font = `700 104px ${pixel}`;
  ctx.fillText(tier ? input.tierLabels[tier.id] : input.pageFault, W / 2, 470);
  ctx.fillStyle = TEXT;
  ctx.font = `400 110px ${term}`;
  ctx.fillText(`${total}/${maxTotal}`, W / 2, 590);

  // squares, one per question
  const n = input.points.length || QUESTIONS_PER_DAY;
  const size = 112;
  const gap = 22;
  const rowW = n * size + (n - 1) * gap;
  const rowX = (W - rowW) / 2;
  const rowY = 670;
  input.points.forEach((p, i) => {
    const t = tierForPoints(p);
    const x = rowX + i * (size + gap);
    ctx.fillStyle = "#000";
    ctx.fillRect(x + 8, rowY + 8, size, size);
    ctx.fillStyle = t?.color ?? MISS;
    ctx.fillRect(x, rowY, size, size);
    ctx.fillStyle = "#ffffff30";
    ctx.fillRect(x, rowY, size, 10);
    ctx.fillStyle = DIM;
    ctx.font = `400 48px ${term}`;
    ctx.fillText(String(p), x + size / 2, rowY + size + 56);
  });

  // memory hierarchy cutaway with the packet at the day's depth
  const bandX = 150;
  const bandW = W - 300;
  const bandY = 930;
  const bandH = 118;
  const shallowFirst = [...TIERS].reverse();
  ctx.font = `400 40px ${pixel}`;
  shallowFirst.forEach((t, i) => {
    const y = bandY + i * bandH;
    ctx.fillStyle = PANEL;
    ctx.fillRect(bandX, y, bandW, bandH - 10);
    ctx.fillStyle = t.color;
    ctx.fillRect(bandX, y, 14, bandH - 10);
    ctx.globalAlpha = tier && t.id === tier.id ? 1 : 0.45;
    ctx.textAlign = "left";
    ctx.fillText(input.tierLabels[t.id].toUpperCase(), bandX + 44, y + 70);
    ctx.globalAlpha = 1;
  });
  const depth = depthOf(total);
  const busX = bandX + bandW - 110;
  const bottom = bandY + shallowFirst.length * bandH - 10;
  ctx.fillStyle = "#ffd24a55";
  ctx.fillRect(busX - 4, bandY - 40, 8, bottom - bandY + 40);
  const packetY = depth.layer < 0 ? bandY - 40 : bandY + depth.layer * bandH + depth.fraction * (bandH - 50) + 10;
  ctx.fillStyle = "#000";
  ctx.fillRect(busX - 26, packetY + 6, 52, 40);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(busX - 30, packetY, 52, 40);
  ctx.fillStyle = PHOSPHOR;
  ctx.fillRect(busX - 22, packetY + 8, 36, 8);

  // footer
  ctx.textAlign = "center";
  ctx.fillStyle = DIM;
  ctx.font = `400 40px ${pixel}`;
  ctx.fillText(input.footer ?? GAME_NAME, W / 2, H - 110);

  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob failed"))), "image/png"),
  );
}
