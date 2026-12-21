/** Feed-sized variant for admin Reports list/detail (avoids audited original-photo proxy per row). */
export function adminReportThumbnail(mealOwnerId: string, postId: string, photoId: string) {
  return `/api/media/feed/${mealOwnerId}/${postId}/${photoId}/sharp-v2-320.webp`;
}