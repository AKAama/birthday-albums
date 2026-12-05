"use client";

import { useEffect, useMemo, useState } from "react";
import { AlbumCard, type Album, type ListenLink } from "@/components/album-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const NOISE = new Set([
  "Remix",
  "DJ-mix",
  "Mixtape/Street",
  "Demo",
  "Interview",
  "Audiobook",
  "Audio drama",
  "Bootleg",
]);

type SearchResponse = {
  albums?: Album[];
  nextCursor?: number | null;
  warning?: string | null;
  error?: string;
  birthYear?: number | null;
};

function isLeapYear(year: number) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function validate(year: string, month: string, day: string): string | null {
  if (!month || !day) return "请填写月份和日期";
  const monthNum = Number(month);
  const dayNum = Number(day);
  const yearNum = year ? Number(year) : null;
  if (!Number.isInteger(monthNum) || monthNum < 1 || monthNum > 12) return "月份要在 1 到 12 之间";
  if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > 31) return "日期不对";
  if (monthNum === 2 && dayNum === 29) {
    if (yearNum != null && !isLeapYear(yearNum)) return "这一年不是闰年，没有 2 月 29 日";
    return null;
  }
  const days = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (dayNum > days[monthNum - 1]) return "这个月份没有这一天";
  if (yearNum != null && (!Number.isInteger(yearNum) || yearNum < 1880 || yearNum > new Date().getFullYear())) {
    return "年份请填在 1880 和今年之间";
  }
  return null;
}

function isNoise(album: Album) {
  return album.secondaryTypes.some((type) => NOISE.has(type));
}

function isSoundtrack(album: Album) {
  return album.secondaryTypes.includes("Soundtrack");
}

function studioRank(album: Album) {
  if (album.secondaryTypes.includes("Soundtrack")) return 3;
  if (album.secondaryTypes.some((type) => type === "Live" || type === "Compilation")) return 2;
  return 0;
}

async function pullAlbums(
  month: string,
  day: string,
  year: string,
  type: "album" | "ep",
  startCursor: number,
  rounds: number,
  signal: AbortSignal,
  onBatch: (albums: Album[], cursor: number | null, warning: string | null) => void,
) {
  let cursor: number | null = startCursor;
  let warning: string | null = null;
  let albums: Album[] = [];
  for (let round = 0; round < rounds && cursor != null; round++) {
    const params = new URLSearchParams({ month, day, cursor: String(cursor), type });
    if (year) params.set("year", year);
    const response = await fetch(`/api/albums?${params}`, { signal });
    const data = (await response.json()) as SearchResponse;
    if (!response.ok) {
      throw new Error(data.error || "检索失败");
    }
    warning = data.warning || null;
    albums = data.albums || [];
    cursor = data.nextCursor ?? null;
    onBatch(albums, cursor, warning);
    if (warning) break;
  }
  return { cursor, warning, albums };
}

export default function HomePage() {
  const [year, setYear] = useState("");
  const [month, setMonth] = useState("");
  const [day, setDay] = useState("");
  const [albums, setAlbums] = useState<Album[]>([]);
  const [eps, setEps] = useState<Album[]>([]);
  const [birthYear, setBirthYear] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [albumCursor, setAlbumCursor] = useState<number | null>(null);
  const [epCursor, setEpCursor] = useState<number | null>(0);
  const [includeSoundtrack, setIncludeSoundtrack] = useState(false);
  const [includeEp, setIncludeEp] = useState(false);
  const [epLoading, setEpLoading] = useState(false);
  const [links, setLinks] = useState<Record<string, ListenLink[]>>({});
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const urlMonth = params.get("month");
    const urlDay = params.get("day");
    const urlYear = params.get("year") || "";
    if (!urlMonth || !urlDay) return;
    setMonth(urlMonth);
    setDay(urlDay);
    setYear(urlYear);
    const controller = new AbortController();
    void startSearch(urlYear, urlMonth, urlDay, controller.signal);
    return () => controller.abort();
    // The shareable URL is the source of the first search.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function startSearch(searchYear: string, searchMonth: string, searchDay: string, signal?: AbortSignal) {
    const problem = validate(searchYear, searchMonth, searchDay);
    setHasSearched(true);
    setError(problem);
    setAlbums([]);
    setEps([]);
    setLinks({});
    linkedIds.clear();
    setIncludeEp(false);
    setEpCursor(0);
    if (problem) return;

    const controller = signal ? null : new AbortController();
    const active = signal || controller!.signal;
    setLoading(true);
    setStatus("正在按年份翻查 MusicBrainz…");
    setBirthYear(searchYear ? Number(searchYear) : null);

    const params = new URLSearchParams({ month: searchMonth, day: searchDay });
    if (searchYear) params.set("year", searchYear);
    window.history.pushState({}, "", `/?${params}`);

    try {
      let cursor: number | null = 0;
      let roundsSeen = 0;
      const birth = searchYear ? Number(searchYear) : null;
      const maxRounds = birth != null ? 16 : 7;
      let warning: string | null = null;
      while (cursor != null && roundsSeen < maxRounds) {
        const result = await pullAlbums(
          searchMonth,
          searchDay,
          searchYear,
          "album",
          cursor,
          1,
          active,
          (nextAlbums, nextCursor, batchWarning) => {
            setAlbums(nextAlbums);
            setAlbumCursor(nextCursor);
            const usable = nextAlbums.filter((album) => !isNoise(album));
            const birthHits = birth == null ? 0 : usable.filter((album) => album.year === birth).length;
            setStatus(
              usable.length > 0
                ? `已找到 ${usable.length} 张专辑${birth != null && birthHits === 0 ? "，出生年还在继续找" : ""}`
                : `正在核对 ${searchMonth} 月 ${searchDay} 日`,
            );
            if (batchWarning) setError(batchWarning);
          },
        );
        roundsSeen += 1;
        warning = result.warning;
        cursor = result.cursor;
        if (warning) break;
        const usable = (result.albums || []).filter((album) => !isNoise(album));
        const birthHits = birth == null ? 1 : usable.filter((album) => album.year === birth).length;
        const otherHits = usable.filter((album) => birth == null || album.year !== birth).length;
        if (roundsSeen >= 4 && birthHits > 0 && otherHits >= 3) break;
        if (birth == null && roundsSeen >= 4 && usable.length >= 8) break;
      }
      if (warning) setError(warning);
    } catch (caught) {
      if (active.aborted) return;
      setError(caught instanceof Error ? caught.message : "检索失败");
    } finally {
      if (!active.aborted) setLoading(false);
    }
  }

  const linkedIds = useMemo(() => new Set<string>(), []);

  useEffect(() => {
    if (loading || albums.length === 0) return;
    const controller = new AbortController();
    const ranked = [...albums].sort((a, b) => {
      const aBirth = birthYear != null && a.year === birthYear ? 0 : 1;
      const bBirth = birthYear != null && b.year === birthYear ? 0 : 1;
      return aBirth - bBirth || b.year - a.year;
    });
    const ids = ranked
      .map((album) => album.id)
      .filter((id) => !linkedIds.has(id))
      .slice(0, 8);
    ids.forEach((id) => linkedIds.add(id));
    if (ids.length === 0) return;

    void (async () => {
      for (let index = 0; index < ids.length; index += 4) {
        const chunk = ids.slice(index, index + 4);
        try {
          const response = await fetch(`/api/listen?ids=${chunk.join(",")}`, { signal: controller.signal });
          if (!response.ok) continue;
          const data = (await response.json()) as { links?: Record<string, ListenLink[]> };
          setLinks((current) => ({ ...current, ...(data.links || {}) }));
        } catch {
          if (controller.signal.aborted) return;
        }
      }
    })();

    return () => controller.abort();
  }, [loading, albums, birthYear, linkedIds]);

  const visibleAlbums = useMemo(() => {
    return albums
      .filter((album) => !isNoise(album))
      .filter((album) => includeSoundtrack || !isSoundtrack(album))
      .sort((a, b) => studioRank(a) - studioRank(b) || b.year - a.year || a.title.localeCompare(b.title, "zh"));
  }, [albums, includeSoundtrack]);

  const visibleEps = useMemo(() => {
    if (!includeEp) return [];
    return eps
      .filter((album) => !isNoise(album))
      .sort((a, b) => b.year - a.year || a.title.localeCompare(b.title, "zh"));
  }, [eps, includeEp]);

  const birthAlbums = visibleAlbums.filter((album) => birthYear != null && album.year === birthYear);
  const otherAlbums = visibleAlbums.filter((album) => birthYear == null || album.year !== birthYear);
  const decades = new Map<number, Album[]>();
  for (const album of otherAlbums) {
    const decade = Math.floor(album.year / 10) * 10;
    const list = decades.get(decade) || [];
    list.push(album);
    decades.set(decade, list);
  }

  async function continueSearch() {
    if (albumCursor == null || loading) return;
    setLoading(true);
    setError(null);
    try {
      const result = await pullAlbums(month, day, year, "album", albumCursor, 3, new AbortController().signal, (next, cursor, warning) => {
        setAlbums(next);
        setAlbumCursor(cursor);
        if (warning) setError(warning);
      });
      setAlbumCursor(result.cursor);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "检索失败");
    } finally {
      setLoading(false);
    }
  }

  async function enableEps() {
    setIncludeEp(true);
    if (eps.length > 0 || epLoading || !month || !day) return;
    setEpLoading(true);
    try {
      const result = await pullAlbums(month, day, year, "ep", epCursor ?? 0, 4, new AbortController().signal, (next, cursor) => {
        setEps(next);
        setEpCursor(cursor);
      });
      setEpCursor(result.cursor);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "EP 检索失败");
    } finally {
      setEpLoading(false);
    }
  }

  async function copyLink() {
    const url = window.location.href;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  const showEmpty = hasSearched && !loading && !error && visibleAlbums.length === 0 && visibleEps.length === 0;

  return (
    <main className="flex-1">
      <div className="mx-auto w-full max-w-6xl px-4 pt-8 pb-16 sm:px-6 sm:pt-14">
        <header className="mx-auto max-w-2xl text-center">
          <p className="text-xs tracking-[0.28em] text-[#8a6a32] uppercase">MusicBrainz</p>
          <h1 className="mt-3 text-4xl text-[#1c1915] sm:text-6xl [font-family:Palatino,Songti_SC,Noto_Serif_SC,WenQuanYi_Micro_Hei,serif]">
            生日专辑
          </h1>
          <p className="mx-auto mt-3 max-w-md text-base leading-relaxed text-[#5c564c] sm:text-lg">
            输入一个月日，看看这些年里有哪些专辑赶在这一天发行。填了出生年的话，那一年会单独亮出来。
          </p>
        </header>

        <form
          className="mx-auto mt-8 max-w-xl rounded-3xl bg-white/80 p-4 shadow-[0_20px_50px_-32px_rgba(40,24,8,0.6)] ring-1 ring-black/5 sm:p-6"
          onSubmit={(event) => {
            event.preventDefault();
            void startSearch(year, month, day);
          }}
        >
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <label className="col-span-2 block text-sm text-[#5c564c]">
              出生年
              <span className="ml-1 text-[#a39888]">可选</span>
              <Input
                inputMode="numeric"
                value={year}
                placeholder="2000"
                onChange={(event) => setYear(event.target.value)}
                className="mt-1.5 h-12 bg-[#faf7f1] text-base"
              />
            </label>
            <label className="block text-sm text-[#5c564c]">
              月
              <Input
                required
                inputMode="numeric"
                value={month}
                placeholder="8"
                onChange={(event) => setMonth(event.target.value)}
                className="mt-1.5 h-12 bg-[#faf7f1] text-base"
              />
            </label>
            <label className="block text-sm text-[#5c564c]">
              日
              <Input
                required
                inputMode="numeric"
                value={day}
                placeholder="17"
                onChange={(event) => setDay(event.target.value)}
                className="mt-1.5 h-12 bg-[#faf7f1] text-base"
              />
            </label>
          </div>
          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <Button type="submit" disabled={loading} className="h-12 w-full shrink-0 text-base sm:flex-1">
              {loading ? "正在查找…" : "查找这一天的专辑"}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-12 w-full shrink-0 sm:w-auto"
              onClick={() => {
                setYear("2000");
                setMonth("8");
                setDay("17");
                void startSearch("2000", "8", "17");
              }}
            >
              试试 2000-08-17
            </Button>
          </div>
          <p className="mt-3 text-center text-xs leading-relaxed text-[#8a8175]">
            2 月 29 日只会查闰年。MusicBrainz 大约每秒只能问一次，第一次查找会先列出其他年份，出生年要再等一会儿。查过的日期会缓存在本机。
          </p>
        </form>

        {error ? (
          <div className="mx-auto mt-6 max-w-xl rounded-2xl border border-[#e7c7b4] bg-[#fff6f1] px-4 py-3 text-center text-sm text-[#8a3d22]">
            {error}
            {!loading && hasSearched ? (
              <button type="button" className="ml-2 underline" onClick={() => void startSearch(year, month, day)}>
                重试
              </button>
            ) : null}
          </div>
        ) : null}

        {loading ? (
          <div className="mx-auto mt-8 max-w-xl text-center">
            <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-[#e4dccb] border-t-[#1c1915]" />
            <p className="mt-3 text-sm text-[#5c564c]">{status}</p>
          </div>
        ) : null}

        {showEmpty ? (
          <div className="mx-auto mt-12 max-w-md text-center">
            <p className="font-serif text-3xl text-[#1c1915]">这一天还是空的</p>
            <p className="mt-2 text-sm leading-relaxed text-[#5c564c]">
              MusicBrainz 里没有查到精确记到这一天的正式专辑。可以换一天，或再继续翻查更冷门的艺人。
            </p>
            {albumCursor != null ? (
              <Button type="button" variant="outline" className="mt-4 h-10" onClick={() => void continueSearch()}>
                继续翻查
              </Button>
            ) : null}
          </div>
        ) : null}

        {visibleAlbums.length > 0 || visibleEps.length > 0 ? (
          <section className="mt-10">
            <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h2 className="font-serif text-3xl text-[#1c1915]">
                  {month} 月 {day} 日
                </h2>
                <p className="mt-1 text-sm text-[#5c564c]">
                  {visibleAlbums.length} 张专辑
                  {birthYear ? ` · ${birthYear} 年的已标出来` : ""}
                  {loading ? " · 列表还会增加" : ""}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" className="h-9" onClick={() => void copyLink()}>
                  {copied ? "已复制链接" : "复制分享链接"}
                </Button>
                <Button
                  type="button"
                  variant={includeSoundtrack ? "default" : "outline"}
                  className="h-9"
                  aria-pressed={includeSoundtrack}
                  onClick={() => setIncludeSoundtrack((value) => !value)}
                >
                  原声带
                </Button>
                <Button
                  type="button"
                  variant={includeEp ? "default" : "outline"}
                  className="h-9"
                  aria-pressed={includeEp}
                  onClick={() => {
                    if (includeEp) {
                      setIncludeEp(false);
                      return;
                    }
                    void enableEps();
                  }}
                >
                  {epLoading ? "正在找 EP…" : "EP"}
                </Button>
              </div>
            </div>

            {birthAlbums.length > 0 ? (
              <div className="mb-10">
                <h3 className="mb-3 text-sm font-medium tracking-wide text-[#8a6a32]">{birthYear} 年发行</h3>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-5">
                  {birthAlbums.map((album) => (
                    <AlbumCard key={album.id} album={album} birthYear={birthYear} links={links[album.id]} />
                  ))}
                </div>
              </div>
            ) : null}

            {[...decades.entries()]
              .sort((a, b) => b[0] - a[0])
              .map(([decade, group]) => (
                <div key={decade} className="mb-10">
                  <h3 className="mb-3 text-sm font-medium tracking-wide text-[#8a8175]">{decade} 年代</h3>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-5">
                    {group.map((album) => (
                      <AlbumCard key={album.id} album={album} birthYear={birthYear} links={links[album.id]} />
                    ))}
                  </div>
                </div>
              ))}

            {visibleEps.length > 0 ? (
              <div className="mb-10">
                <h3 className="mb-3 text-sm font-medium tracking-wide text-[#8a8175]">EP</h3>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-5">
                  {visibleEps.map((album) => (
                    <AlbumCard key={album.id} album={album} birthYear={birthYear} links={links[album.id]} />
                  ))}
                </div>
              </div>
            ) : null}

            {albumCursor != null ? (
              <div className="text-center">
                <Button type="button" variant="outline" className="h-11" disabled={loading} onClick={() => void continueSearch()}>
                  {loading ? "还在查找…" : "继续查找更多年份"}
                </Button>
              </div>
            ) : hasSearched && !loading ? (
              <p className="text-center text-xs text-[#8a8175]">这一天能覆盖到的年份已经查完。</p>
            ) : null}
          </section>
        ) : null}
      </div>
      <footer className="border-t border-black/5 py-6 text-center text-xs text-[#8a8175]">
        专辑资料来自 MusicBrainz，封面来自 Cover Art Archive。未精确到日的发行日不会算进来。
      </footer>
    </main>
  );
}
