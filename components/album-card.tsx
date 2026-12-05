"use client";

import { useState } from "react";

export type Album = {
  id: string;
  title: string;
  artist: string;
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

const BADGES: Record<string, string> = {
  Live: "现场",
  Compilation: "合集",
  Soundtrack: "原声",
  Remix: "重混",
  EP: "EP",
};

function tone(id: string) {
  let hash = 0;
  for (const char of id) hash = (hash * 33 + char.charCodeAt(0)) % 360;
  return `hsl(${hash} 32% 38%)`;
}

export function AlbumCard({
  album,
  birthYear,
  links,
}: {
  album: Album;
  birthYear: number | null;
  links?: ListenLink[];
}) {
  const [coverFailed, setCoverFailed] = useState(false);
  const fromBirthYear = birthYear != null && album.year === birthYear;
  const badges = [
    album.primaryType.toLowerCase() === "ep" ? "EP" : null,
    ...album.secondaryTypes.filter((type) => BADGES[type]),
  ].filter((badge): badge is string => Boolean(badge));

  return (
    <article
      className={`group flex h-full min-w-0 flex-col overflow-hidden rounded-2xl bg-white shadow-[0_10px_30px_-18px_rgba(40,24,8,0.45)] ring-1 ring-black/5 ${
        fromBirthYear ? "ring-2 ring-[#b8882f]" : ""
      }`}
    >
      <div className="relative aspect-square overflow-hidden bg-[#e7e0d4]">
        {coverFailed ? (
          <div
            className="flex h-full w-full items-center justify-center text-5xl font-semibold text-white/90"
            style={{ background: tone(album.id) }}
          >
            {album.title.slice(0, 1)}
          </div>
        ) : (
          <img
            src={album.coverUrl}
            alt={`${album.title} 的封面`}
            className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]"
            loading="lazy"
            onError={() => setCoverFailed(true)}
          />
        )}
        {fromBirthYear ? (
          <span className="absolute top-2 right-2 rounded-full bg-[#f3d48a] px-2 py-1 text-[11px] font-semibold tracking-wide text-[#3d2a08]">
            出生年
          </span>
        ) : null}
      </div>
      <div className="flex flex-1 flex-col gap-1 px-3 pt-3 pb-3">
        <h3 className="line-clamp-2 text-[15px] leading-snug font-semibold break-words text-[#1c1915]">{album.title}</h3>
        <p className="truncate text-sm text-[#5c564c]">{album.artist}</p>
        <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-2">
          <span className="text-xs font-medium tracking-wide text-[#8a8175]">{album.year}</span>
          {badges.map((badge) => (
            <span key={badge} className="rounded-full bg-[#f3efe6] px-1.5 py-0.5 text-[10px] text-[#6d6458]">
              {BADGES[badge] || badge}
            </span>
          ))}
        </div>
        {links && links.length > 0 ? (
          <div className="flex flex-wrap gap-1.5 pt-2">
            {links.map((link) => (
              <a
                key={link.key}
                href={link.url}
                target="_blank"
                rel="noreferrer"
                className="rounded-full border border-[#e4dccb] px-2 py-0.5 text-[11px] text-[#3f4f3a] hover:bg-[#eef3ea]"
              >
                {link.label}
              </a>
            ))}
          </div>
        ) : null}
      </div>
    </article>
  );
}
