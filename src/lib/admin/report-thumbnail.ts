/** Stored sharp-v2-320 via the admin thumb proxy (not the session-owner feed route). */
export function adminReportThumbnail(postId: string, photoId: string) {
  return `/api/admin/meals/${postId}/photos/${photoId}/thumb`;
}