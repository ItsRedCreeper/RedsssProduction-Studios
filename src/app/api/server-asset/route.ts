import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient, hasAdminClient } from "@/lib/supabase/admin";

const BUCKETS = new Set(["server-emojis", "server-icons"]);

function parseAsset(src: string) {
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
    /^\/storage\/v1\/object\/(?:public|sign|authenticated)\/(server-emojis|server-icons)\/(.+)$/,
  );
  if (!match || !BUCKETS.has(match[1])) return null;
  let path: string;
  try {
    path = decodeURIComponent(match[2]);
  } catch {
    return null;
  }
  if (!path || path.includes("..") || path.startsWith("/")) return null;
  return { bucket: match[1], path };
}

const SAFE_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/apng",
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

async function fileResponse(blob: Blob, bucket: string, path: string) {
  const rawType = (blob.type || "").split(";")[0]?.trim().toLowerCase() ?? "";
  const stickerPath = bucket === "server-emojis" && path.includes("/stickers/");
  const sniffGifBytes = stickerPath || bucket === "server-icons";
  let body: Blob = blob;
  let sniffedGif = false;
  if (sniffGifBytes) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    sniffedGif = isGifBytes(bytes) || rawType === "image/gif";
    body = new Blob([bytes], { type: blob.type });
  }
  const isSafeImage =
    SAFE_IMAGE_TYPES.has(rawType) &&
    !(bucket === "server-icons" && rawType === "image/gif") &&
    !sniffedGif;
  const headers: Record<string, string> = {
    "Content-Type": isSafeImage ? rawType : "application/octet-stream",
    "Cache-Control": "private, max-age=60",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox",
  };
  if (!isSafeImage) {
    headers["Content-Disposition"] = "attachment";
  }
  return new NextResponse(body, { headers });
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const src = searchParams.get("src")?.trim() ?? "";
  const invite = searchParams.get("invite")?.trim() ?? "";
  const parsed = parseAsset(src);
  if (!parsed) {
    return NextResponse.json({ error: "Invalid asset" }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const own = await supabase.storage.from(parsed.bucket).download(parsed.path);
  if (!own.error && own.data) {
    return fileResponse(own.data, parsed.bucket, parsed.path);
  }

  if (
    invite &&
    parsed.bucket === "server-icons" &&
    hasAdminClient()
  ) {
    const { data: preview } = await supabase.rpc("get_invite_preview", {
      p_code: invite,
    });
    const payload = preview as {
      invite?: { expired?: boolean };
      server?: { id?: string };
      joined?: boolean;
    } | null;
    const serverId = payload?.server?.id;
    if (
      serverId &&
      parsed.path.startsWith(`${serverId}/icon.`) &&
      (!payload?.invite?.expired || payload.joined)
    ) {
      const admin = createAdminClient();
      const file = await admin.storage
        .from("server-icons")
        .download(parsed.path);
      if (!file.error && file.data) {
        return fileResponse(file.data, "server-icons", parsed.path);
      }
    }
  }

  return NextResponse.json({ error: "Not found" }, { status: 404 });
}
