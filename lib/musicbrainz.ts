import fs from "fs";
import path from "path";

// MusicBrainz search for albums first released on a calendar day.
//
// The indexed date field also matches year-only and year-month values
// (SEARCH-634), and those partial dates crowd the first pages. Search is
// capped at 500 hits, so a single wide query never reaches the real
// YYYY-MM-DD rows. We instead issue exact `firstreleasedate:YYYY-MM-DD`
// queries narrowed by a 2-hex artist-id prefix. Those slices are small
// enough to read completely; we then keep only full dates.

const MUSICBRAINZ_API = "https://musicbrainz.org/ws/2";
const USER_AGENT =
  "BirthdayAlbums/1.0.0 (birthday album finder; +https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting)";

const MIN_INTERVAL_MS = 1100;
const START_YEAR = 1950;

export type Album = {
  id: string;
  title: string;
  artist: string;
  artistId: string;
  releaseDate: string;
  year: number;
  primaryType: string;
  secondaryTypes: string[];
  coverUrl: string;
};

export type ListenLink = {
  key: string;
  label: string;
  url: string;
};

export type Slice = {
  year: number;
  prefix: string;
  primaryType: "album" | "ep";
};

type ReleaseGroup = {
  id: string;
  title: string;
  "first-release-date"?: string;
  "primary-type"?: string;
  "secondary-types"?: string[];
  "artist-credit"?: Array<{
    name?: string;
    joinphrase?: string;
    artist?: { id?: string; name?: string };
  }>;
};

type CacheEntry = {
  albums: Album[];
  scanned: string[];
};

const memory = new Map<string, CacheEntry>();
const listenCache = new Map<string, ListenLink[]>();
const keyLocks = new Map<string, Promise<unknown>>();
const cacheDir = path.join(process.cwd(), "data", "cache");

let rateChain: Promise<unknown> = Promise.resolve();
let lastRequestAt = 0;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cacheKey(month: number, day: number) {
  return `${month}-${day}`;
}

function sliceKey(slice: Slice) {
  return `${slice.primaryType}:${slice.year}:${slice.prefix}`;
}

async function withKeyLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = keyLocks.get(key) ?? Promise.resolve();
  let release: () => void = () => {};
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => current);
  keyLocks.set(key, tail);
  await previous.catch(() => {});
  try {
    return await fn();
  } finally {
    release();
    if (keyLocks.get(key) === tail) keyLocks.delete(key);
  }
}

async function mbFetch(url: string): Promise<Response> {
  const run = rateChain.then(async () => {
    const wait = MIN_INTERVAL_MS - (Date.now() - lastRequestAt);
    if (wait > 0) await sleep(wait);
    lastRequestAt = Date.now();
    return fetch(url, {
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "application/json",
      },
      cache: "no-store",
    });
  });
  rateChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function mbJson(url: string): Promise<unknown> {
  let lastStatus = 0;
  for (let attempt = 0; attempt < 4; attempt++) {
    const response = await mbFetch(url);
    lastStatus = response.status;
    if (response.status === 503 || response.status === 429) {
      await sleep(800 * (attempt + 1));
      continue;
    }
    if (!response.ok) {
      throw new Error(`MusicBrainz 返回 ${response.status}`);
    }
    return response.json();
  }
  throw new Error(`MusicBrainz 暂时繁忙（${lastStatus || 503}）`);
}

function artistCredit(group: ReleaseGroup): { name: string; id: string } {
  const credits = group["artist-credit"];
  if (!credits?.length) return { name: "未知艺术家", id: "" };
  const name = credits
    .map((credit, index) => {
      const part = credit.name || credit.artist?.name || "";
      const join =
        credit.joinphrase ?? (index < credits.length - 1 ? ", " : "");
      return `${part}${join}`;
    })
    .join("")
    .trim();
  return {
    name: name || "未知艺术家",
    id: credits[0].artist?.id || "",
  };
}

function toAlbum(group: ReleaseGroup, releaseDate: string): Album | null {
  if (!group.id || !group.title) return null;
  const artist = artistCredit(group);
  const year = Number(releaseDate.slice(0, 4));
  if (!Number.isFinite(year)) return null;
  return {
    id: group.id,
    title: group.title,
    artist: artist.name,
    artistId: artist.id,
    releaseDate,
    year,
    primaryType: group["primary-type"] || "Album",
    secondaryTypes: group["secondary-types"] || [],
    coverUrl: `https://coverartarchive.org/release-group/${group.id}/front-250`,
  };
}

async function fetchGroups(query: string): Promise<ReleaseGroup[]> {
  const collected: ReleaseGroup[] = [];
  let total = 0;
  for (let offset = 0; offset < 200; offset += 100) {
    const url = `${MUSICBRAINZ_API}/release-group?${new URLSearchParams({
      query,
      fmt: "json",
      limit: "100",
      offset: String(offset),
    })}`;
    const data = (await mbJson(url)) as {
      count?: number;
      "release-groups"?: ReleaseGroup[];
    };
    const page = data["release-groups"] || [];
    total = data.count ?? page.length;
    collected.push(...page);
    // Slices are sized to fit in one page. Read a second page only when the
    // remainder is small enough that the full-date rows are still reachable.
    if (page.length === 0 || collected.length >= total || total > 200) break;
  }
  return collected;
}

export async function searchSlice(slice: Slice, month: number, day: number): Promise<Album[]> {
  const monthText = String(month).padStart(2, "0");
  const dayText = String(day).padStart(2, "0");
  const date = `${slice.year}-${monthText}-${dayText}`;
  const query = `firstreleasedate:${date} AND primarytype:${slice.primaryType} AND status:official AND arid:${slice.prefix}*`;
  const groups = await fetchGroups(query);
  const albums: Album[] = [];
  for (const group of groups) {
    const releaseDate = group["first-release-date"] || "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(releaseDate)) continue;
    if (releaseDate !== date) continue;
    const album = toAlbum(group, releaseDate);
    if (album) albums.push(album);
  }
  return albums;
}

export function isLeapYear(year: number) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function isValidDate(year: number | null, month: number, day: number) {
  if (!Number.isInteger(month) || month < 1 || month > 12) return false;
  if (!Number.isInteger(day) || day < 1 || day > 31) return false;
  const daysInMonth = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month === 2 && day === 29) {
    if (year == null) return true;
    return isLeapYear(year);
  }
  if (day > daysInMonth[month - 1]) return false;
  if (year != null) {
    const current = new Date().getFullYear();
    if (!Number.isInteger(year) || year < 1880 || year > current) return false;
  }
  return true;
}

function yearsFor(month: number, day: number) {
  const current = new Date().getFullYear();
  const years: number[] = [];
  for (let year = current; year >= START_YEAR; year--) {
    if (month === 2 && day === 29 && !isLeapYear(year)) continue;
    years.push(year);
  }
  return years;
}

function prefixesFor(month: number, day: number) {
  const rotation = (month * 17 + day * 13) % 256;
  const prefixes: string[] = [];
  for (let index = 0; index < 256; index++) {
    prefixes.push(((index + rotation) % 256).toString(16).padStart(2, "0"));
  }
  return prefixes;
}

export function buildPlan(
  month: number,
  day: number,
  birthYear: number | null,
  primaryType: "album" | "ep",
): Slice[] {
  const years = yearsFor(month, day);
  const prefixes = prefixesFor(month, day);
  const slices: Slice[] = [];
  const seen = new Set<string>();

  const push = (year: number, prefix: string) => {
    const slice: Slice = { year, prefix, primaryType };
    const key = sliceKey(slice);
    if (seen.has(key)) return;
    seen.add(key);
    slices.push(slice);
  };

  const history = years.filter((year) => year !== birthYear);
  const openingOffsets = [0, 3, 8, 14, 22, 34, 48];
  openingOffsets.forEach((offset, index) => {
    const year = history[offset];
    if (year != null) push(year, prefixes[index % prefixes.length]);
  });

  // Full dates are sparse inside a single year (often about one album per
  // few dozen artist slices), so the birth year gets a wide pass. Other
  // years stay in the list so the page is not only that one year.
  if (birthYear != null && !(month === 2 && day === 29 && !isLeapYear(birthYear))) {
    let historyIndex = openingOffsets.length;
    for (let index = 0; index < 80 && index < prefixes.length; index++) {
      push(birthYear, prefixes[index]);
      if (index % 4 === 3) {
        const year = history[historyIndex++];
        if (year != null) push(year, prefixes[(index + 5) % prefixes.length]);
      }
    }
  }

  history.forEach((year, index) => {
    push(year, prefixes[index % 12]);
  });

  return slices;
}

function mergeAlbums(current: Album[], incoming: Album[]) {
  const byId = new Map(current.map((album) => [album.id, album]));
  for (const album of incoming) byId.set(album.id, album);
  return [...byId.values()].sort((a, b) => b.year - a.year || a.title.localeCompare(b.title, "zh"));
}

function cacheFile(month: number, day: number) {
  return path.join(
    cacheDir,
    `${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}.json`,
  );
}

function persistEntry(month: number, day: number, entry: CacheEntry) {
  try {
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(cacheFile(month, day), JSON.stringify({ version: 1, ...entry }));
  } catch {
    // The in-memory cache still serves this process.
  }
}

function loadEntry(month: number, day: number): CacheEntry {
  const key = cacheKey(month, day);
  const existing = memory.get(key);
  if (existing) return existing;
  try {
    const raw = fs.readFileSync(cacheFile(month, day), "utf8");
    const parsed = JSON.parse(raw) as { version?: number; albums?: Album[]; scanned?: string[] };
    if (parsed.version === 1 && Array.isArray(parsed.albums) && Array.isArray(parsed.scanned)) {
      const restored = { albums: parsed.albums, scanned: parsed.scanned };
      memory.set(key, restored);
      return restored;
    }
  } catch {
    // No cache yet.
  }
  const created = { albums: [], scanned: [] };
  memory.set(key, created);
  return created;
}

export async function searchBatch(options: {
  month: number;
  day: number;
  birthYear: number | null;
  cursor: number;
  primaryType: "album" | "ep";
  batchSize?: number;
}): Promise<{ albums: Album[]; nextCursor: number | null; warning: string | null; scanned: number }> {
  const batchSize = options.batchSize ?? 4;
  const plan = buildPlan(options.month, options.day, options.birthYear, options.primaryType);
  const key = cacheKey(options.month, options.day);

  return withKeyLock(key, async () => {
    const entry = loadEntry(options.month, options.day);
    const scanned = new Set(entry.scanned);
    let index = Math.max(0, options.cursor);
    let done = 0;
    let warning: string | null = null;

    while (index < plan.length && done < batchSize) {
      const slice = plan[index];
      const id = sliceKey(slice);
      if (scanned.has(id)) {
        index += 1;
        continue;
      }
      try {
        const found = await searchSlice(slice, options.month, options.day);
        entry.albums = mergeAlbums(entry.albums, found);
        scanned.add(id);
        entry.scanned = [...scanned];
        index += 1;
        done += 1;
      } catch (error) {
        warning = error instanceof Error ? error.message : "检索中断，请再试一次";
        break;
      }
    }

    const nextCursor = index < plan.length ? index : null;
    persistEntry(options.month, options.day, entry);
    return {
      albums: entry.albums.filter((album) =>
        options.primaryType === "ep"
          ? album.primaryType.toLowerCase() === "ep"
          : album.primaryType.toLowerCase() === "album",
      ),
      nextCursor,
      warning,
      scanned: done,
    };
  });
}

const LISTEN_RULES: Array<{ key: string; label: string; test: (host: string) => boolean }> = [
  { key: "spotify", label: "Spotify", test: (host) => host.includes("spotify.com") },
  { key: "apple", label: "Apple Music", test: (host) => host.includes("music.apple.com") || host.includes("itunes.apple.com") },
  { key: "youtube", label: "YouTube", test: (host) => host.includes("youtube.com") || host === "youtu.be" },
  { key: "deezer", label: "Deezer", test: (host) => host.includes("deezer.com") },
  { key: "tidal", label: "TIDAL", test: (host) => host.includes("tidal.com") },
  { key: "bandcamp", label: "Bandcamp", test: (host) => host.includes("bandcamp.com") },
  { key: "soundcloud", label: "SoundCloud", test: (host) => host.includes("soundcloud.com") },
];

function linkFromUrl(raw: string): ListenLink | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, "");
  const rule = LISTEN_RULES.find((item) => item.test(host));
  if (!rule) return null;
  return { key: rule.key, label: rule.label, url: raw };
}

export async function listenLinksFor(releaseGroupId: string): Promise<ListenLink[]> {
  const cached = listenCache.get(releaseGroupId);
  if (cached) return cached;

  const groupUrl = `${MUSICBRAINZ_API}/release-group/${releaseGroupId}?inc=url-rels&fmt=json`;
  const releaseUrl = `${MUSICBRAINZ_API}/release?${new URLSearchParams({
    "release-group": releaseGroupId,
    inc: "url-rels",
    fmt: "json",
    limit: "100",
  })}`;

  const found = new Map<string, ListenLink>();
  const absorb = (relations: Array<{ type?: string; url?: { resource?: string } }> | undefined) => {
    for (const relation of relations || []) {
      const type = (relation.type || "").toLowerCase();
      if (!type.includes("stream") && !type.includes("youtube")) continue;
      const link = linkFromUrl(relation.url?.resource || "");
      if (link && !found.has(link.key)) found.set(link.key, link);
    }
  };

  try {
    const group = (await mbJson(groupUrl)) as { relations?: Array<{ type?: string; url?: { resource?: string } }> };
    absorb(group.relations);
  } catch {
    // Group links are optional; release links are the usual source.
  }

  if (found.size < 3) {
    try {
      const releases = (await mbJson(releaseUrl)) as {
        releases?: Array<{ relations?: Array<{ type?: string; url?: { resource?: string } }> }>;
      };
      for (const release of releases.releases || []) absorb(release.relations);
    } catch {
      // Leave whatever we already collected.
    }
  }

  const links = [...found.values()];
  listenCache.set(releaseGroupId, links);
  return links;
}
