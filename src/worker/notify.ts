// Notifications through ntfy (ADR 0007): plain-text title and message to a private, random topic. All
// sending goes through here, so moving to web push or a self-hosted ntfy changes this file only.

export const NTFY_SERVER = 'https://ntfy.sh';

export interface Message {
  title: string;
  message: string;
  /** ntfy priority 1–5; 4 = high. */
  priority?: number;
  /** Where tapping the notification opens (#270): one of the app's own pages. */
  click?: string;
}

/**
 * Sends one message to a topic, as JSON to the server's root: HTTP headers can't carry an emoji or "ó"
 * ("🐕 Sat 5 Dec: Czarna Góra 74"), JSON can. Throws when ntfy refuses it, so the caller doesn't count
 * it as sent.
 */
export async function notify(fetchFn: typeof fetch, topic: string, m: Message): Promise<void> {
  const res = await fetchFn(NTFY_SERVER, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ topic, title: m.title, message: m.message, priority: m.priority ?? 3, ...(m.click && { click: m.click }) }),
  });
  // The topic is the secret: never in an error message or a log.
  if (!res.ok) throw new Error(`ntfy: HTTP ${res.status}`);
}
