import { TranscriptService, type TranscriptEntry } from './transcript.service.js';

const entry = (id: string, startedAt: string, text = id): TranscriptEntry => ({
  id,
  socketId: 's',
  userId: 'u',
  userName: 'Asha',
  text,
  startedAt,
});

describe('TranscriptService', () => {
  it('keeps entries in speech order even when finals arrive out of order', () => {
    const t = new TranscriptService();
    t.add('r', entry('a', '2026-12-09T06:30:00.000Z'));
    t.add('r', entry('c', '2026-12-09T06:30:10.000Z'));
    t.add('r', entry('b', '2026-12-09T06:30:05.000Z')); //queued behind c in Apex
    expect(t.get('r').map((e) => e.id)).toEqual(['a', 'b', 'c']);
  });

  it('replaces an entry with the same id and keeps rooms apart', () => {
    const t = new TranscriptService();
    t.add('r', entry('a', '2026-12-09T06:30:00.000Z', 'old'));
    t.add('r', entry('a', '2026-12-09T06:30:00.000Z', 'new'));
    t.add('other', entry('x', '2026-12-09T06:30:00.000Z'));
    expect(t.get('r').map((e) => e.text)).toEqual(['new']);
    expect(t.get('other')).toHaveLength(1);
  });

  it('forgets a room on clear', () => {
    const t = new TranscriptService();
    t.add('r', entry('a', '2026-12-09T06:30:00.000Z'));
    t.clear('r');
    expect(t.get('r')).toEqual([]);
  });
});
