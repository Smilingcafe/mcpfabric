/** Offline-only projection and edit_status viewer. No bridge access or approvals. */
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { z } from "zod";

const cell = z.object({ state: z.string().min(1).max(2048), nbt: z.string().optional() });
const block = cell.extend({ x: z.int32(), y: z.int32(), z: z.int32(), before: cell.optional() });
const page = z.object({
  id: z.string().optional(),
  dimension: z.string().optional(),
  total: z.int32().nonnegative().optional(),
  blocks: z.array(block),
});

function unpack(input: unknown) {
  const result = z.object({ structuredContent: z.unknown() }).safeParse(input);
  const content = result.success ? result.data.structuredContent : input;
  const wrapper = z.object({ untrusted: z.literal(true), data: z.unknown() }).safeParse(content);
  const parsed = page.safeParse(wrapper.success ? wrapper.data.data : content);
  if (!parsed.success) throw new Error("Expected projection JSON or an edit_status page with a blocks array.");
  return parsed.data;
}

/** Retain only the coordinates, states and change flags. Never embed NBT or bridge metadata. */
export function previewHtml(inputs: unknown[]): string {
  const pages = inputs.flatMap((input) => (Array.isArray(input) ? input : [input])).map(unpack);
  const first = pages[0];
  if (!first || pages.some((p) => p.id !== first.id || p.dimension !== first.dimension || p.total !== first.total)) {
    throw new Error("Use pages from the same edit in the same dimension.");
  }
  const seen = new Set<string>();
  const points = pages.flatMap((p) => p.blocks.map(({ x, y, z, state, nbt, before }) => {
    const key = [x, y, z].join(",");
    if (seen.has(key)) throw new Error("Duplicate coordinates. Check pagination.");
    seen.add(key);
    return { x, y, z, state, before: before?.state, nbtChanged: !!before && nbt !== before.nbt };
  }));
  if (!points.length) throw new Error("No blocks to show.");
  const data = JSON.stringify({ points, total: first.total }).replaceAll("<", "\\u003c");
  const nonce = randomUUID();
  return `<!doctype html>
<html lang="zh-CN">
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'">
<title>MCPFabric Enhanced · 建筑预览</title>
<style nonce="${nonce}">
*{box-sizing:border-box}
body{margin:0;background:#0e1722;color:#f4f8ff;font:15px/1.6 system-ui,sans-serif}
main{max-width:1180px;margin:auto;padding:20px}
h1{font-size:1.4rem;margin:0}
p{color:#b4c4ce;margin:.45em 0}
#summary{color:#ffce88}
nav{display:flex;flex-wrap:wrap;align-items:center;gap:14px;margin:14px 0}
select,input,button{accent-color:#54cfad;vertical-align:middle}
select,button{cursor:pointer;background:#253849;color:inherit;font:inherit;border:1px solid #486273;border-radius:6px;padding:5px 12px}
canvas{display:block;width:100%;height:58vh;background:#101d2c;border-radius:10px;touch-action:none;cursor:crosshair}
#inspect{min-height:3em;overflow-wrap:anywhere;white-space:pre-line;color:#88ecd6}
</style>
<main>
<h1>MCPFabric Enhanced · 建筑预览</h1>
<p id="summary"></p>
<nav>
<select aria-label="查看内容" id="view"><option>目标</option><option>原状</option><option>仅变更</option></select>
<select aria-label="投影方式" id="projection"><option>俯视</option><option>单层</option></select>
<label>Y <input id="layer" type="range" min="0"><output id="height"></output></label>
<button id="reset">适应画面</button>
</nav>
<canvas id="canvas" aria-label="北朝上的方块平面图"></canvas>
<p>北 ↑　东 →　滚轮缩放，拖动平移，移动或轻触查看方块。俯视图显示所选 Y 及以下各列的顶格。</p>
<p>相同颜色代表相同材质或相近的色值。红色代表目标为空气，橙框表示方块实体数据变化。这里只绘制输入区域。</p>
<p id="inspect"></p>
</main>
<script nonce="${nonce}">
const {points,total} = ${data};
const get = id => document.getElementById(id);
const canvas = get('canvas'), ctx = canvas.getContext('2d');
const view = get('view'), projection = get('projection'), layer = get('layer');
const levels = [...new Set(points.map(p => p.y))].sort((a,b) => a-b);
const changed = p => p.state !== p.before || p.nbtChanged;
const hasBefore = points.every(p => p.before !== undefined);
view.disabled = !hasBefore;
layer.max = levels.length - 1;
layer.value = layer.max;
get('summary').textContent = points.length + ' 格 · ' + levels.length + ' 层'
  + (hasBefore ? ' · ' + points.filter(changed).length + ' 格变更' : '')
  + (total !== undefined && total !== points.length ? ' · 页数可能不全，任务总量 ' + total : '');
const bounds = {x: Infinity, z: Infinity, east: -Infinity, south: -Infinity};
for (const p of points) {
  bounds.x = Math.min(bounds.x,p.x); bounds.z = Math.min(bounds.z,p.z);
  bounds.east = Math.max(bounds.east,p.x); bounds.south = Math.max(bounds.south,p.z);
}
const visible = new Map(), palette = new Map();
const key = (x,z) => x + ',' + z;
function color(state) {
  const id = state.split('[')[0];
  if (/^minecraft:(air|void_air|cave_air)$/.test(id)) return '#c25765';
  if (!palette.has(id)) {
    let hash = 0;
    for (const c of id) hash = Math.imul(hash,31) + c.charCodeAt(0) | 0;
    palette.set(id,'hsl(' + (Math.abs(hash)%360) + ',50%,60%)');
  }
  return palette.get(id);
}
let size, left, topPx, drag, frame;
function draw() {
  frame = null;
  ctx.clearRect(0,0,canvas.width,canvas.height);
  for (const p of visible.values()) {
    const x = left + size * (p.x - bounds.x), y = topPx + size * (p.z - bounds.z);
    if (x+size < 0 || y+size < 0 || x >= canvas.width || y >= canvas.height) continue;
    ctx.fillStyle = color(view.selectedIndex === 1 ? p.before : p.state);
    const w = size >= 6 ? size-1 : Math.max(1,size);
    ctx.fillRect(x,y,w,w);
    if (p.nbtChanged && size >= 6) { ctx.strokeStyle = '#ffa52a'; ctx.strokeRect(x+1,y+1,w-2,w-2); }
  }
}
function queue() { if (!frame) frame = requestAnimationFrame(draw); }
function slice() {
  const level = levels[+layer.value];
  get('height').value = level;
  get('inspect').textContent = '';
  visible.clear();
  for (const p of points) {
    if ((projection.selectedIndex ? p.y !== level : p.y > level) || (view.selectedIndex === 2 && !changed(p))) continue;
    const k = key(p.x,p.z);
    if (!visible.has(k) || visible.get(k).y < p.y) visible.set(k,p);
  }
  queue();
}
function fit() {
  canvas.width = canvas.clientWidth; canvas.height = canvas.clientHeight;
  const w = bounds.east - bounds.x + 1, h = bounds.south - bounds.z + 1;
  size = .94 * Math.min(canvas.width/w,canvas.height/h);
  left = (canvas.width-size*w)/2; topPx = (canvas.height-size*h)/2;
  queue();
}
function hover(e) {
  const x = bounds.x + Math.floor((e.offsetX-left)/size), z = bounds.z + Math.floor((e.offsetY-topPx)/size);
  const p = visible.get(key(x,z));
  get('inspect').textContent = !p ? '' : [p.x,p.y,p.z].join(', ') + '  '
    + (p.before === undefined ? '' : p.before + ' → ') + p.state + (p.nbtChanged ? ' · NBT 有变化' : '');
}
canvas.onwheel = e => {
  e.preventDefault();
  const zoom = Math.max(1e-7,Math.min(2048,size * (e.deltaY > 0 ? .8 : 1.25))) / size;
  left = e.offsetX - zoom * (e.offsetX-left);
  topPx = e.offsetY - zoom * (e.offsetY-topPx);
  size *= zoom; queue(); hover(e);
};
canvas.onpointerdown = e => {
  canvas.setPointerCapture(e.pointerId); hover(e); drag = [e.clientX-left,e.clientY-topPx];
};
canvas.onlostpointercapture = () => { drag = null; };
canvas.onpointermove = e => {
  if (drag) { left = e.clientX-drag[0]; topPx = e.clientY-drag[1]; queue(); }
  hover(e);
};
projection.onchange = view.onchange = layer.oninput = slice;
window.onresize = get('reset').onclick = fit;
fit(); slice();
</script>
</html>`;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const [output, ...files] = process.argv.slice(2);
    if (!output?.endsWith(".html") || !files.length) {
      throw new Error("Usage: node dist/preview.js output.html projection.json [page2.json ...]");
    }
    let bytes = 0;
    const inputs = files.map((file) => {
      const stats = statSync(file);
      if (!stats.isFile() || (bytes += stats.size) > 128 * 1024 * 1024) throw new Error("Expected regular JSON files totaling at most 128 MiB.");
      try {
        return JSON.parse(readFileSync(file, "utf8")) as unknown;
      } catch {
        throw new Error("Failed to read JSON input.");
      }
    });
    writeFileSync(output, previewHtml(inputs), { flag: "wx", mode: 0o600 });
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
