// QR codes as crisp SVG (one path), for the lodge's "Call us on WhatsApp" link.
import qrcode from "qrcode-generator";

export function qrSvg(text: string, opts: { margin?: number; title?: string; fg?: string; bg?: string } = {}): string {
  const q = qrcode(0, "M");
  q.addData(text, "Byte");
  q.make();
  const n = q.getModuleCount();
  const m = opts.margin ?? 4;
  const size = n + m * 2;
  let d = "";
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!q.isDark(r, c)) continue;
      // Merge runs of dark modules on a row into one rectangle.
      let run = 1;
      while (c + run < n && q.isDark(r, c + run)) run++;
      d += `M${c + m} ${r + m}h${run}v1h-${run}z`;
      c += run - 1;
    }
  }
  const title = opts.title ? `<title>${opts.title.replace(/[<&>"]/g, "")}</title>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img">${title}<rect width="${size}" height="${size}" fill="${opts.bg ?? "#fff"}"/><path d="${d}" fill="${opts.fg ?? "#000"}"/></svg>`;
}
