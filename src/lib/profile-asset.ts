const GOOGLE_AVATAR =
  /^https:\/\/[a-z0-9.-]+\.googleusercontent\.com\/[^\s]+$/i;

/** Route profile avatars and banners through a magic-byte checked proxy. */
export function profileAssetSrc(url: string | null | undefined) {
  if (!url) return "";
  if (url.includes("/profile-assets/") || GOOGLE_AVATAR.test(url)) {
    const params = new URLSearchParams({ src: url });
    return `/api/profile-asset?${params.toString()}`;
  }
  return url;
}
