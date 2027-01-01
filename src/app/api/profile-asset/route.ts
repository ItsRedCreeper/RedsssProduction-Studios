import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient, hasAdminClient } from "@/lib/supabase/admin";
import { PROFILE_ASSET_MAX_BYTES } from "@/lib/compress-image";

const STATIC_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
]);

function isGifBytes(bytes: Uint8Array) {
  return (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  );
}

function sniffStaticImage(bytes: Uint8Array) {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

const GOOGLE_AVATAR =
  /^https:\/\/[a-z0-9.-]+\.googleusercontent\.com\/[^\s]+$/i;

function parseGoogleAvatar(src: string) {
  if (!GOOGLE_AVATAR.test(src)) return null;
  try {
    const url = new URL(src);
    if (url.protocol !== "https:") return null;
    if (!url.hostname.toLowerCase().endsWith(".googleusercontent.com")) {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}

function parseProfileAsset(src: string) {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (!base) return null;
  let url: URL;
  try {
    url = new URL(src);
  } catch {
    return null;
  }
  if (url.host !== new URL(base).host) return null;
  const match = url.pathname.match(
    /^\/storage\/v1\/object\/(?:public|sign|authenticated)\/profile-assets\/(.+)$/,
  );
  if (!match) return null;
  let path: string;
  try {
    path = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  if (!path || path.includes("..") || path.startsWith("/")) return null;
  return path;
}

async function requireUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const src = searchParams.get("src")?.trim() ?? "";
  if (!src) {
    return NextResponse.json({ error: "Missing src" }, { status: 400 });
  }
  const path = parseProfileAsset(src);
  const googleSrc = path ? null : parseGoogleAvatar(src);
  if (!path && !googleSrc) {
    return NextResponse.json({ error: "Invalid asset" }, { status: 400 });
  }
  const user = await requireUser();
  if (!user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }
  let bytes: Uint8Array;
  if (googleSrc) {
    const remote = await fetch(googleSrc, { redirect: "follow" });
    if (!remote.ok) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    const finalHost = new URL(remote.url).hostname.toLowerCase();
    if (!finalHost.endsWith(".googleusercontent.com")) {
      return NextResponse.json({ error: "Invalid asset" }, { status: 400 });
    }
    bytes = new Uint8Array(await remote.arrayBuffer());
    if (bytes.byteLength > PROFILE_ASSET_MAX_BYTES) {
      return NextResponse.json({ error: "Image is too large." }, { status: 400 });
    }
  } else {
    if (!hasAdminClient()) {
      return NextResponse.json({ error: "Asset unavailable" }, { status: 503 });
    }
    const admin = createAdminClient();
    const file = await admin.storage.from("profile-assets").download(path!);
    if (file.error || !file.data) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    bytes = new Uint8Array(await file.data.arrayBuffer());
  }
  if (isGifBytes(bytes)) {
    return NextResponse.json({ error: "GIFs aren't allowed here." }, { status: 415 });
  }
  const sniffed = sniffStaticImage(bytes);
  if (!sniffed) {
    return NextResponse.json({ error: "Unsupported image" }, { status: 415 });
  }
  return new NextResponse(Buffer.from(bytes), {
    headers: {
      "Content-Type": sniffed,
      "Cache-Control": "private, max-age=60",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox",
    },
  });
}

export async function POST(request: Request) {
  const user = await requireUser();
  if (!user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }
  if (!hasAdminClient()) {
    return NextResponse.json({ error: "Upload unavailable" }, { status: 503 });
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Invalid upload" }, { status: 400 });
  }
  const file = form.get("file");
  const kind = String(form.get("kind") ?? "");
  if (!(file instanceof File) || (kind !== "avatar" && kind !== "banner")) {
    return NextResponse.json({ error: "Invalid upload" }, { status: 400 });
  }
  if (file.size <= 0 || file.size > PROFILE_ASSET_MAX_BYTES) {
    return NextResponse.json({ error: "Image is too large." }, { status: 400 });
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (isGifBytes(bytes)) {
    return NextResponse.json(
      { error: "GIFs aren't allowed here. Use PNG, JPG, or WebP." },
      { status: 415 },
    );
  }
  const sniffed = sniffStaticImage(bytes);
  if (!sniffed || (file.type && !STATIC_TYPES.has(file.type) && file.type !== sniffed)) {
    return NextResponse.json(
      { error: "Use PNG, JPG, or WebP." },
      { status: 415 },
    );
  }
  const ext = sniffed === "image/png" ? "png" : sniffed === "image/webp" ? "webp" : "jpg";
  const path = `${user.id}/${kind}-${Date.now()}.${ext}`;
  const admin = createAdminClient();
  const { error } = await admin.storage.from("profile-assets").upload(path, bytes, {
    contentType: sniffed,
    upsert: true,
  });
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  const { data } = admin.storage.from("profile-assets").getPublicUrl(path);
  return NextResponse.json({ url: data.publicUrl });
}
