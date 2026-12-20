import { NextResponse } from "next/server";
import { publicRequestUrl } from "@/lib/request-origin";

/** Legacy path — GIF search now uses /api/media-search. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const target = publicRequestUrl(request, "/api/media-search");
  target.search = url.search;
  return NextResponse.redirect(target, 307);
}
