import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

const PRIVATE_IP_BLOCKLIST = new BlockList();
PRIVATE_IP_BLOCKLIST.addSubnet("0.0.0.0", 8, "ipv4");
PRIVATE_IP_BLOCKLIST.addSubnet("10.0.0.0", 8, "ipv4");
PRIVATE_IP_BLOCKLIST.addSubnet("100.64.0.0", 10, "ipv4");
PRIVATE_IP_BLOCKLIST.addSubnet("127.0.0.0", 8, "ipv4");
PRIVATE_IP_BLOCKLIST.addSubnet("169.254.0.0", 16, "ipv4");
PRIVATE_IP_BLOCKLIST.addSubnet("172.16.0.0", 12, "ipv4");
PRIVATE_IP_BLOCKLIST.addSubnet("192.0.0.0", 24, "ipv4");
PRIVATE_IP_BLOCKLIST.addSubnet("192.168.0.0", 16, "ipv4");
PRIVATE_IP_BLOCKLIST.addSubnet("198.18.0.0", 15, "ipv4");
PRIVATE_IP_BLOCKLIST.addSubnet("224.0.0.0", 4, "ipv4");
PRIVATE_IP_BLOCKLIST.addSubnet("240.0.0.0", 4, "ipv4");
PRIVATE_IP_BLOCKLIST.addAddress("::", "ipv6");
PRIVATE_IP_BLOCKLIST.addAddress("::1", "ipv6");
PRIVATE_IP_BLOCKLIST.addSubnet("::", 96, "ipv6");
// Do not add ::ffff:0:0/96. On current Node, that rule also matches every IPv4
// address, which blocks ordinary public unfurls. Mapped addresses are decoded below.
PRIVATE_IP_BLOCKLIST.addSubnet("64:ff9b::", 96, "ipv6");
PRIVATE_IP_BLOCKLIST.addSubnet("100::", 64, "ipv6");
PRIVATE_IP_BLOCKLIST.addSubnet("2001:db8::", 32, "ipv6");
PRIVATE_IP_BLOCKLIST.addSubnet("2002::", 16, "ipv6");
PRIVATE_IP_BLOCKLIST.addSubnet("fc00::", 7, "ipv6");
PRIVATE_IP_BLOCKLIST.addSubnet("fe80::", 10, "ipv6");
PRIVATE_IP_BLOCKLIST.addSubnet("ff00::", 8, "ipv6");

export type LinkPreviewPayload = {
  title?: string;
  description?: string;
  author_name?: string;
  thumbnail_url?: string;
  provider_name?: string;
  site_name?: string;
  url?: string;
  html?: string;
};

function metaContent(html: string, property: string): string | undefined {
  const patterns = [
    new RegExp(
      `<meta[^>]+(?:property|name)=["']${property}["'][^>]+content=["']([^"']+)["']`,
      "i",
    ),
    new RegExp(
      `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${property}["']`,
      "i",
    ),
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m?.[1]) return decodeHtml(m[1].trim());
  }
  return undefined;
}

function decodeHtml(value: string) {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'");
}

function absoluteUrl(base: URL, maybe: string | undefined) {
  if (!maybe) return undefined;
  try {
    return new URL(maybe, base).toString();
  } catch {
    return undefined;
  }
}

function isPrivateHost(hostname: string) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host === "::"
  ) {
    return true;
  }
  return isPrivateIp(host);
}

function mappedIpv4(host: string): string | null {
  const dotted = host.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
  if (dotted) return dotted[1];
  const hex = host.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (!hex) return null;
  const hi = Number.parseInt(hex[1], 16);
  const lo = Number.parseInt(hex[2], 16);
  return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
}

function isPrivateIp(value: string) {
  const host = value.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  const mapped = mappedIpv4(host);
  if (mapped) return PRIVATE_IP_BLOCKLIST.check(mapped, "ipv4");
  const family = isIP(host);
  if (family === 4) return PRIVATE_IP_BLOCKLIST.check(host, "ipv4");
  if (family === 6) return PRIVATE_IP_BLOCKLIST.check(host, "ipv6");
  // Reject non-canonical IPv4-mapped/dotted or malformed IP-like forms.
  if (host.includes(":")) return true;
  return false;
}

async function resolvesToPrivate(hostname: string) {
  if (isPrivateHost(hostname)) return true;
  const bare = hostname.replace(/^\[|\]$/g, "");
  if (isIP(bare)) return isPrivateIp(bare);
  try {
    const records = await lookup(bare, { all: true });
    return records.length === 0 || records.some((row) => isPrivateIp(row.address));
  } catch {
    return true;
  }
}

function pinnedLookup(
  hostname: string,
  options: { all?: boolean } | number | undefined,
  callback: (
    err: NodeJS.ErrnoException | null,
    address: string | { address: string; family: number }[],
    family?: number,
  ) => void,
) {
  lookup(hostname, { all: true })
    .then((records) => {
      if (
        records.length === 0 ||
        records.some((row) => isPrivateIp(row.address))
      ) {
        callback(new Error("Blocked host"), "", 4);
        return;
      }
      const wantAll =
        typeof options === "object" && options != null && options.all === true;
      if (wantAll) {
        callback(
          null,
          records.map((row) => ({ address: row.address, family: row.family })),
        );
        return;
      }
      callback(null, records[0].address, records[0].family);
    })
    .catch((error: NodeJS.ErrnoException) => {
      callback(error, "", 4);
    });
}

function requestPublicHtml(target: URL, signal: AbortSignal) {
  return new Promise<Response>((resolve, reject) => {
    const lib = target.protocol === "https:" ? https : http;
    const req = lib.request(
      target,
      {
        method: "GET",
        headers: {
          Accept: "text/html,application/xhtml+xml",
          "User-Agent":
            "Mozilla/5.0 (compatible; RedsssBot/1.0; +https://redsss.gg)",
        },
        lookup: pinnedLookup as never,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > 1_000_000) {
            req.destroy();
            reject(new Error("Response too large"));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          const headers = new Headers();
          for (const [key, value] of Object.entries(res.headers)) {
            if (typeof value === "string") headers.set(key, value);
            else if (Array.isArray(value)) headers.set(key, value.join(", "));
          }
          resolve(
            new Response(Buffer.concat(chunks), {
              status: res.statusCode ?? 502,
              headers,
            }),
          );
        });
        res.on("error", reject);
      },
    );
    const onAbort = () => {
      req.destroy();
      reject(new Error("Aborted"));
    };
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
    req.on("error", reject);
    req.end();
  });
}

async function fetchPublicHtml(start: URL, signal: AbortSignal) {
  let current = start;
  for (let hop = 0; hop < 5; hop += 1) {
    if (current.protocol !== "http:" && current.protocol !== "https:") return null;
    if (await resolvesToPrivate(current.hostname)) return null;
    const res = await requestPublicHtml(current, signal);
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) return null;
      try {
        current = new URL(location, current);
      } catch {
        return null;
      }
      continue;
    }
    return res;
  }
  return null;
}

async function scrapeOpenGraph(
  target: URL,
): Promise<LinkPreviewPayload | null> {
  if (await resolvesToPrivate(target.hostname)) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetchPublicHtml(target, controller.signal);
    if (!res || !res.ok) return null;
    const type = res.headers.get("content-type") ?? "";
    if (!type.includes("text/html") && !type.includes("application/xhtml")) {
      return null;
    }
    const html = (await res.text()).slice(0, 400_000);
    const title =
      metaContent(html, "og:title") ||
      metaContent(html, "twitter:title") ||
      html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim();
    const description =
      metaContent(html, "og:description") ||
      metaContent(html, "twitter:description") ||
      metaContent(html, "description");
    const image =
      metaContent(html, "og:image:secure_url") ||
      metaContent(html, "og:image") ||
      metaContent(html, "twitter:image");
    const siteName =
      metaContent(html, "og:site_name") || target.hostname.replace(/^www\./, "");
    const thumb = absoluteUrl(target, image);
    let safeThumb: string | undefined;
    if (thumb) {
      try {
        const thumbUrl = new URL(thumb);
        if (
          (thumbUrl.protocol === "http:" || thumbUrl.protocol === "https:") &&
          !(await resolvesToPrivate(thumbUrl.hostname))
        ) {
          safeThumb = thumb;
        }
      } catch {
        safeThumb = undefined;
      }
    }

    return {
      title: title ? decodeHtml(title) : undefined,
      description,
      thumbnail_url: safeThumb,
      site_name: siteName,
      provider_name: siteName,
      url: target.toString(),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function safePublicThumbUrl(raw: unknown): Promise<string | undefined> {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  try {
    const thumbUrl = new URL(raw.trim());
    if (
      (thumbUrl.protocol === "http:" || thumbUrl.protocol === "https:") &&
      !(await resolvesToPrivate(thumbUrl.hostname))
    ) {
      return thumbUrl.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const raw = searchParams.get("url")?.trim();
  if (!raw) {
    return NextResponse.json({ error: "Missing url" }, { status: 400 });
  }

  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    return NextResponse.json({ error: "Invalid url" }, { status: 400 });
  }

  if (target.protocol !== "http:" && target.protocol !== "https:") {
    return NextResponse.json({ error: "Invalid protocol" }, { status: 400 });
  }

  if (await resolvesToPrivate(target.hostname)) {
    return NextResponse.json({ error: "Blocked host" }, { status: 400 });
  }

  const host = target.hostname.replace(/^www\./, "").toLowerCase();
  const isYouTube =
    host === "youtube.com" ||
    host === "youtu.be" ||
    host === "m.youtube.com" ||
    host === "music.youtube.com";

  // YouTube: prefer official oEmbed (thumbnails + title).
  if (isYouTube) {
    try {
      const res = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(target.toString())}&format=json`,
        { headers: { Accept: "application/json" }, next: { revalidate: 3600 } },
      );
      if (res.ok) {
        const data = (await res.json()) as Record<string, unknown>;
        return NextResponse.json({
          title: typeof data.title === "string" ? data.title : undefined,
          author_name:
            typeof data.author_name === "string" ? data.author_name : undefined,
          thumbnail_url: await safePublicThumbUrl(data.thumbnail_url),
          provider_name: "YouTube",
          site_name: "YouTube",
          url: target.toString(),
        } satisfies LinkPreviewPayload);
      }
    } catch {
      // Fall through to OG scrape.
    }
  }

  const og = await scrapeOpenGraph(target);
  if (og && (og.title || og.description || og.thumbnail_url)) {
    return NextResponse.json(og);
  }

  // Last resort: noembed for known providers.
  try {
    const res = await fetch(
      `https://noembed.com/embed?url=${encodeURIComponent(target.toString())}`,
      { headers: { Accept: "application/json" }, next: { revalidate: 3600 } },
    );
    if (res.ok) {
      const data = (await res.json()) as Record<string, unknown>;
      if (!data.error) {
        return NextResponse.json({
          title: typeof data.title === "string" ? data.title : undefined,
          description:
            typeof data.description === "string" ? data.description : undefined,
          author_name:
            typeof data.author_name === "string" ? data.author_name : undefined,
          thumbnail_url: await safePublicThumbUrl(data.thumbnail_url),
          provider_name:
            typeof data.provider_name === "string"
              ? data.provider_name
              : undefined,
          site_name:
            typeof data.provider_name === "string"
              ? data.provider_name
              : target.hostname.replace(/^www\./, ""),
          url: target.toString(),
        } satisfies LinkPreviewPayload);
      }
    }
  } catch {
    // ignore
  }

  // Minimal fallback so the card can still show the site hostname.
  return NextResponse.json({
    site_name: target.hostname.replace(/^www\./, ""),
    provider_name: target.hostname.replace(/^www\./, ""),
    title: target.hostname.replace(/^www\./, ""),
    url: target.toString(),
  } satisfies LinkPreviewPayload);
}
