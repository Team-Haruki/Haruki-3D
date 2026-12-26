// Reads the stored pixels of a Texture2D out of its bundle, in the part worker.

import { ASTC_BLOCK,ETC_ALPHA,PLAIN,RGB565,type OriginalTexturePayload } from "./texturePixels";
import { ClassId,type OriginalBundle } from "./unityBundle";

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

type UnityTexture2D = {
  m_Name: string;
  m_Width: number;
  m_Height: number;
  m_TextureFormat: number;
  m_MipCount: number;
  "image data": Uint8Array;
  m_StreamData: { offset: bigint; size: number; path: string };
};

export function extractTexturePayload(bundle: OriginalBundle, pathId: bigint): OriginalTexturePayload {
  const object = bundle.object(pathId);
  check(object && object.classId === ClassId.Texture2D, `${bundle.name}: ${pathId} is not a Texture2D`);
  const t = object.readOnce<UnityTexture2D>();
  const data = t.m_StreamData.path
    ? bundle.stream(t.m_StreamData.path, Number(t.m_StreamData.offset), t.m_StreamData.size)
    : t["image data"];
  check(ASTC_BLOCK[t.m_TextureFormat] || t.m_TextureFormat in ETC_ALPHA || t.m_TextureFormat === RGB565
    || t.m_TextureFormat in PLAIN, `${t.m_Name}: texture format ${t.m_TextureFormat} is not supported`);
  return { name: t.m_Name, width: t.m_Width, height: t.m_Height, format: t.m_TextureFormat, data, mipCount: t.m_MipCount };
}
