// A character, a costume, a hairstyle and a head accessory to choose. ?mirror= names a raw-bundle mirror (docs/api.md), by default the
// one the development server passes on; ?w=&h= fix the size of the canvas.
import { createHaruki3DKernel, createMirrorContent, listRoleParts, type HarukiRolePart } from "../src/costume_shop";

const NAMES = ["一歌", "咲希", "穗波", "志步", "实乃理", "遥", "爱莉", "雫", "心羽", "杏", "彰人", "冬弥", "司", "笑梦", "宁宁", "类", "奏", "真冬", "绘名", "瑞希",
  "初音未来", "镜音铃", "镜音连", "巡音流歌", "MEIKO", "KAITO"];
const UNITS = ["light_sound", "idol", "street", "theme_park", "school_refusal"];
const roleId = (character: number) => `${character}:${UNITS[Math.floor((character - 1) / 4)] ?? "piapro"}`;

const params = new URLSearchParams(location.search), canvas = document.querySelector("canvas")!, form = document.querySelector("form")!;
const fields = form.elements as unknown as Record<"role" | "body" | "hair" | "head", HTMLSelectElement>, status = form.querySelector("output")!;
const content = await createMirrorContent(params.get("mirror") ?? "/mirror/", { masterLayout: "characters" });
const kernel = createHaruki3DKernel({ canvas, content });
const resize = () => kernel.resize(Number(params.get("w")) || innerWidth, Number(params.get("h")) || innerHeight);
addEventListener("resize", resize);
resize();
document.addEventListener("visibilitychange", () => document.hidden ? kernel.pause() : kernel.play());

const option = (value: string | number, text: string) => new Option(text, String(value));
fields.role.append(...NAMES.map((name, i) => option(roleId(i + 1), name)));
fields.role.value = params.get("role") ?? roleId(21);

async function chooseRole() {
  const { role, parts } = await listRoleParts(content, fields.role.value);
  const fill = (field: HTMLSelectElement, types: string[], chosen: number | null) => {
    const rows = parts.filter(({ partType, status }) => types.includes(partType) && status === "ready");
    const label = ({ name, colorName, costume3dId }: HarukiRolePart) => [name ?? costume3dId, colorName].filter(Boolean).join(" ");
    field.replaceChildren(...(chosen === null ? [option("", "无头饰")] : []), ...rows.map(part => option(part.costume3dId, label(part))));
    field.value = chosen === null ? "" : String(chosen);
  };
  fill(fields.body, ["body"], role.bodyCostume3dId);
  fill(fields.hair, ["hair"], role.hairCostume3dId);
  fill(fields.head, ["head_optional"], null);
  fields.role.dataset.head = String(role.headCostume3dId);
  await wear();
}

async function wear() {
  status.value = "读取中…";
  try {
    await kernel.load({ roleId: fields.role.value, bodyCostume3dId: Number(fields.body.value), headCostume3dId: Number(fields.role.dataset.head),
      hairCostume3dId: Number(fields.hair.value), headOptionalCostume3dId: Number(fields.head.value) || null });
    kernel.play();
    status.value = "";
  } catch (error) {
    status.value = error instanceof Error ? error.message : String(error);
  }
}

form.addEventListener("change", event => void (event.target === fields.role ? chooseRole() : wear()));
let from: number | null = null, yaw = 0;
canvas.addEventListener("pointerdown", event => { from = event.clientX; canvas.setPointerCapture(event.pointerId); });
canvas.addEventListener("pointermove", event => {
  if (from === null) return;
  yaw += (event.clientX - from) * 0.4;
  from = event.clientX;
  kernel.setViewYawDegrees(yaw);
});
canvas.addEventListener("pointerup", () => { from = null; });
let zoom = 1;
canvas.addEventListener("wheel", event => {
  event.preventDefault();
  zoom = kernel.setViewZoom(zoom * Math.exp(-event.deltaY / 1000)).zoom;
}, { passive: false });
await chooseRole();
