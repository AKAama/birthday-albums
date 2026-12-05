import { NextRequest, NextResponse } from "next/server";
import { isValidDate, searchBatch } from "@/lib/musicbrainz";

export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const month = Number(params.get("month"));
  const day = Number(params.get("day"));
  const yearRaw = params.get("year");
  const year = yearRaw ? Number(yearRaw) : null;
  const cursor = Number(params.get("cursor") || "0");
  const primaryType = params.get("type") === "ep" ? "ep" : "album";

  if (!params.get("month") || !params.get("day") || Number.isNaN(month) || Number.isNaN(day)) {
    return NextResponse.json({ error: "请提供月份和日期" }, { status: 400 });
  }

  if (yearRaw && Number.isNaN(year)) {
    return NextResponse.json({ error: "年份无效" }, { status: 400 });
  }

  if (!isValidDate(year, month, day)) {
    return NextResponse.json(
      { error: month === 2 && day === 29 ? "这一年不是闰年，没有 2 月 29 日" : "日期无效" },
      { status: 400 },
    );
  }

  try {
    const result = await searchBatch({
      month,
      day,
      birthYear: year,
      cursor: Number.isFinite(cursor) ? cursor : 0,
      primaryType,
    });

    return NextResponse.json({
      albums: result.albums,
      nextCursor: result.nextCursor,
      warning: result.warning,
      birthYear: year,
      month,
      day,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "获取专辑失败";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
