const HOSTS = ["www.youtube.com", "music.youtube.com"];

/** The video a tab's address points to, or null. */
export function videoOf(address) {
  if (!URL.canParse(address ?? "")) return null;
  const { protocol, hostname, pathname, searchParams } = new URL(address);
  if (protocol !== "https:" || !HOSTS.includes(hostname)) return null;
  const id = pathname === "/watch" ? searchParams.get("v") : pathname.match(/^\/shorts\/([^/]+)\/?$/)?.[1];
  return /^[\w-]{11}$/.test(id ?? "") ? id : null;
}
