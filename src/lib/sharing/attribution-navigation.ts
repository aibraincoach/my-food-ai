export function attributionDocumentNavigation(headers: Headers): boolean {
  const mode = headers.get('sec-fetch-mode');
  const destination = headers.get('sec-fetch-dest');
  const purpose = headers.get('sec-purpose') ?? headers.get('purpose') ?? '';
  return (!mode || mode === 'navigate') && (!destination || destination === 'document') &&
    !headers.has('next-router-prefetch') && !/prefetch/i.test(purpose);
}

export function attributionActiveNavigation(headers: Headers): boolean {
  return attributionDocumentNavigation(headers) &&
    (headers.get('sec-fetch-user') === '?1' || headers.get('sec-fetch-site') === 'none');
}
