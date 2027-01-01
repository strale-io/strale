/** The API counts each use of its rendering service here. An Actor has its own browser, so there is nothing to count. */
export function browserlessFetch(
  _url: string | URL,
  _init: RequestInit,
  _units: number,
  run: () => Promise<Response>,
): Promise<Response> {
  return run();
}
