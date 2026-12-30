export interface SseEvent {
  event: string;
  data: string;
}

/**
 * Turns the raw text of a Server-Sent Events response into events.
 * Network chunks can end anywhere, even mid-word, so unfinished text waits for the next chunk.
 */
export class SseParser {
  private unfinished = '';
  private event = '';
  private data: string[] = [];

  push(chunk: string): SseEvent[] {
    const lines = (this.unfinished + chunk).split('\n');
    this.unfinished = lines.pop() ?? '';

    const events: SseEvent[] = [];
    for (const rawLine of lines) {
      const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
      if (line === '') {
        // An empty line ends an event.
        if (this.data.length > 0) {
          events.push({ event: this.event || 'message', data: this.data.join('\n') });
        }
        this.event = '';
        this.data = [];
      } else if (line.startsWith('event:')) {
        this.event = line.slice(6).trimStart();
      } else if (line.startsWith('data:')) {
        this.data.push(line.slice(5).trimStart());
      }
      // Anything else, such as the ": ping" heartbeat, is ignored.
    }
    return events;
  }
}
