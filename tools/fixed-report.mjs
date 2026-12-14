// Read-only source comparison. PNGs are decoded in memory, never re-encoded.
import {
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { checkFixedViews, viewPlan } from "./fixed-views.mjs";

const roles = { gunner: "外景", driver: "駕駛內裝", loader: "裝填手內裝" };
const maps = { hill: "高地", village: "村莊" };
const compare = String.raw`
import sys,json
from PIL import Image,ImageChops
def decode(path):
 with Image.open(path,formats=["PNG"]) as p:
  if p.width*p.height>32_000_000:raise ValueError("oversize")
  return p.convert("RGBA")
def diff(a,b):
 left,right=decode(a),decode(b)
 if left.size!=right.size:return {"issue":"尺寸不同"}
 for im in [left,right]:
  extrema=im.getextrema()
  if extrema[3][1]==0 or all(lo==hi for lo,hi in extrema[:3]):return {"issue":"透明或單色畫布"}
 d=ImageChops.difference(left,right)
 r,g,b,a=d.split()
 high=ImageChops.lighter(ImageChops.lighter(r,g),ImageChops.lighter(b,a))
 hist=high.histogram()
 total=left.width*left.height
 return dict(width=left.width,height=left.height,pixels=total,changed=total-hist[0],over8=sum(hist[9:]),max=high.getextrema()[1],meanRGB=sum((i%256)*n for i,n in enumerate(d.histogram()[:768]))/(3*total))
results=[]
for a,b in json.load(sys.stdin):
 try:results.append(diff(a,b))
 except Exception as e:results.append({"issue":"PNG 解碼失敗 "+str(e)})
print(json.dumps(results))
`;

function parseShots(dir, port, issues) {
  const entries = new Map();
  for (const file of readdirSync(dir)
    .sort()
    .filter(
      (f) => f.startsWith("fixed-" + port + "-") && f.endsWith(".json"),
    )) {
    const { map, role, shots } = JSON.parse(
      readFileSync(join(dir, file), "utf8"),
    );
    if (
      !Object.hasOwn(maps, map) ||
      !Object.hasOwn(roles, role) ||
      !Array.isArray(shots)
    )
      throw Error("Unsupported capture " + file);
    for (const shot of shots) {
      const { frame, label, file: name, view } = shot;
      const key = [map, role, frame].join("/");
      if (
        !Number.isInteger(frame) ||
        frame < 0 ||
        typeof name !== "string" ||
        name !== basename(name) ||
        !name.toLowerCase().endsWith(".png")
      ) {
        issues.push(port + " 無效畫面 " + key);
        continue;
      }
      if (entries.has(key)) {
        issues.push(port + " 重複 " + key);
        entries.set(key, null);
        continue;
      }
      const path = join(dir, name);
      if (!existsSync(path) || realpathSync(path) !== path) {
        issues.push(port + " 找不到原始 PNG " + key);
        continue;
      }
      entries.set(key, {
        map,
        role,
        frame,
        label: String(label || roles[role]),
        file: name,
        view,
      });
    }
  }
  return entries;
}
export function compileReport(dir) {
  dir = realpathSync(dir);
  const issues = [];
  const [a, b] = [4301, 4302].map((port) => parseShots(dir, port, issues));
  const pairs = [];
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const left = a.get(key),
      right = b.get(key);
    if (!left || !right) {
      issues.push("缺少配對 " + key);
      continue;
    }
    const { map, role, frame, label } = left;
    if (left.file === right.file) issues.push("重用同一檔案 " + key);
    if (label !== right.label) issues.push("標籤不同 " + key);
    pairs.push({ map, role, frame, label, left: left.file, right: right.file });
  }
  pairs.sort(
    (a, b) =>
      a.map.localeCompare(b.map) ||
      a.role.localeCompare(b.role) ||
      a.frame - b.frame,
  );
  const checks = {};
  for (const map of Object.keys(maps)) {
    const get = (entries) =>
      viewPlan(map).map(
        ({ frame }) => entries.get([map, "gunner", frame].join("/"))?.view,
      );
    checks[map] = checkFixedViews(map, get(a), get(b));
    if (checks[map].length)
      issues.push(maps[map] + " 鏡位或分級待驗 " + checks[map].length + " 項");
  }
  for (const role of ["loader", "driver"])
    if (!pairs.some((row) => row.role === role))
      issues.push("缺少" + roles[role]);
  if (
    !pairs.some(
      (row) => row.role === "gunner" && row.frame >= 1680 && row.frame <= 1760,
    )
  )
    issues.push("缺少特效時段");
  if (pairs.length) {
    const result = spawnSync("python3", ["-c", compare], {
      cwd: dir,
      encoding: "utf8",
      input: JSON.stringify(pairs.map((p) => [p.left, p.right])),
    });
    if (result.error || result.status !== 0)
      throw Error(
        "python3 and Pillow required. " + (result.error ?? result.stderr),
      );
    const metrics = JSON.parse(result.stdout);
    pairs.forEach((p, i) => {
      p.stats = metrics[i];
      if (p.stats.issue)
        issues.push(
          [maps[p.map], roles[p.role], p.frame, p.stats.issue].join(" "),
        );
      const key = [p.map, p.role, p.frame].join("/");
      for (const view of [a.get(key).view, b.get(key).view]) {
        if (
          view &&
          (view.frame !== p.frame ||
            view.width !== p.stats.width ||
            view.height !== p.stats.height)
        )
          issues.push("畫面資料與原檔不符 " + key);
      }
    });
  }
  const compared = pairs.filter((row) => !row.stats.issue);
  return {
    status: issues.length ? "待驗" : "待人工複核",
    issues,
    checks,
    count: pairs.length,
    compared: compared.length,
    identical: compared.filter((row) => row.stats.changed === 0).length,
    pairs,
  };
}

function renderReport(report) {
  const data = JSON.stringify(report).replaceAll("<", "\\u003c");
  return `<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>固定鏡位畫質對照</title>
<style>
:root{color-scheme:dark;background:#111820;color:#eef2f4;font:15px/1.5 system-ui}body{max-width:1750px;margin:auto;padding:16px}
h1{font-size:22px;display:inline;margin:0 12px 0 0}a{color:#8edcca}button,select{font:inherit;padding:5px 10px;border:1px solid #55646b;border-radius:5px;background:#202d36;max-width:100%}button{cursor:pointer}button:hover,button:focus{border-color:#8edcca}nav,header{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
nav{margin:12px 0}small,summary{color:#bccecf}summary{cursor:pointer}#grid,.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}img{width:100%;height:auto;display:block}figure{margin:0}figcaption{padding:4px 0}#grid article{padding:8px;background:#1d2933}#detail{margin-bottom:10px}#grid button{text-align:left;width:100%}#review{color:#ffda9e}
@media(max-width:850px){#grid,.pair{grid-template-columns:1fr}#grid .pair{grid-template-columns:1fr 1fr}}
</style>
<header><h1>固定鏡位畫質對照</h1><span id="review"></span><a href="report.json">數據</a></header>
<small>左為第二階段，右為第三階段。點圖開原始 PNG。改變比例按 RGBA 任一通道計，平均差按 RGB 色階計。像素差異須搭配畫面判讀。</small>
<details><summary>待驗項目與鏡位檢查</summary><pre id="notes"></pre></details>
<nav><button id="all">總覽</button><button id="prev">上一幀</button><select aria-label="選擇配對"></select><button id="next">下一幀</button><button id="side">並排</button><button id="flip">原位切換</button></nav>
<section id="detail"></section><div id="grid"></div>
<script>
const report=${data},pairs=report.pairs,find=s=>document.querySelector(s),select=find("select"),grid=find("#grid"),detail=find("#detail");
const make=(tag,label)=>{const el=document.createElement(tag);el.textContent=label;return el};
find("#review").textContent=report.status+" · "+report.count+" 對 · "+report.compared+" 對已量測 · "+report.identical+" 對像素一致";
find("#notes").textContent=[...report.issues,...Object.entries(report.checks).flatMap(([map,list])=>list.map(line=>map+" "+line))].join("\\n")||"鏡位與分級數據符合，仍須人工核對畫面及特效時序。";
const title=(p,i)=>(i+1)+" · "+(p.map==="hill"?"高地":"村莊")+" · "+p.label+" · 第 "+p.frame+" 幀";
function stats(s){if(s.issue)return s.issue;const pct=n=>(100*n/s.pixels).toFixed(4)+"%";return s.width+" × "+s.height+"　改變 "+pct(s.changed)+"　超過 8 級 "+pct(s.over8)+"　平均差 "+s.meanRGB.toFixed(4)+"　最大差 "+s.max}
function image(p,side,mini){
 const name=side==="left"?"第二階段":"第三階段",a=make("a",""),img=new Image();
 a.href=encodeURIComponent(p[side]);a.target="_blank";a.rel="noopener";img.loading=mini?"lazy":"eager";img.alt=p.label+" "+name;img.src=a.href;
 a.append(img);const fig=make("figure","");fig.append(make("figcaption",name),a);return fig
}
function pair(p,mini){const el=make("div","");el.className="pair";el.append(image(p,"left",mini),image(p,"right",mini));return el}
let current=0,side="";
function show(i,solo=""){
 if(!pairs.length)return;
 current=(i+pairs.length)%pairs.length;side=solo;select.selectedIndex=current;
 const p=pairs[current];grid.replaceChildren();detail.replaceChildren(make("div",stats(p.stats)),side?image(p,side,false):pair(p,false));window.scrollTo(0,0);
}
function all(){
 side="";detail.replaceChildren();grid.replaceChildren();
 pairs.forEach((p,i)=>{const row=make("article",""),button=make("button",title(p,i));button.onclick=()=>show(i);row.append(button,pair(p,true),make("small",stats(p.stats)));grid.append(row)});
}
pairs.forEach((p,i)=>select.add(new Option(title(p,i),i)));
select.onchange=()=>show(select.selectedIndex);
find("#prev").onclick=()=>show(current-1,side);
find("#next").onclick=()=>show(current+1,side);
find("#all").onclick=all;find("#side").onclick=()=>show(current);
find("#flip").onclick=()=>show(current,side==="left"?"right":"left");
document.addEventListener("keydown",e=>{if(e.target===select)return;if(e.key==="ArrowLeft")show(current-1,side);if(e.key==="ArrowRight")show(current+1,side)});
if(pairs.length)show(0);else detail.textContent="沒有可用配對。請查看待驗項目。";
</script></html>`;
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  const dir = process.argv[2];
  if (!dir) throw Error("Usage: node tools/fixed-report.mjs <dir>");
  const index = join(dir, "index.html"),
    json = join(dir, "report.json");
  if (existsSync(index) || existsSync(json))
    throw Error("Report exists. Choose a fresh evidence directory.");
  const report = compileReport(dir);
  writeFileSync(json, JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
  writeFileSync(index, renderReport(report), { flag: "wx" });
  const { pairs, checks, ...summary } = report;
  console.log(summary);
}
