import { NextRequest, NextResponse } from "next/server";
import { listenLinksFor } from "@/lib/musicbrainz";

export const maxDuration = 60;

const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest) {
  const ids = (request.nextUrl.searchParams.get("ids") || "")
    .split(",")
    .map((id) => id.trim().toLowerCase())
    .filter((id) => MBID.test(id))
    .slice(0, 4);

  if (ids.length === 0) {
    return NextResponse.json({ error: "缺少专辑编号" }, { status: 400 });
  }

  const links: Record<string, Awaited<ReturnType<typeof listenLinksFor>>> = {};
  for (const id of ids) {
    try {
      links[id] = await listenLinksFor(id);
    } catch {
      links[id] = [];
    }
  }

  return NextResponse.json({ links });
}
