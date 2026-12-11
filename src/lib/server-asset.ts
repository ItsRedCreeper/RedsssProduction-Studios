/** Route private server icons, emojis, and stickers through an access-checked proxy. */
export function serverAssetSrc(
  url: string | null | undefined,
  invite?: string,
) {
  if (!url) return "";
  if (!url.includes("/server-emojis/") && !url.includes("/server-icons/")) {
    return url;
  }
  const params = new URLSearchParams({ src: url });
  if (invite) params.set("invite", invite);
  return `/api/server-asset?${params.toString()}`;
}
