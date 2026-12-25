/** Route profile avatars and banners through a magic-byte checked proxy. */
export function profileAssetSrc(url: string | null | undefined) {
  if (!url) return "";
  if (!url.includes("/profile-assets/")) return url;
  const params = new URLSearchParams({ src: url });
  return `/api/profile-asset?${params.toString()}`;
}
