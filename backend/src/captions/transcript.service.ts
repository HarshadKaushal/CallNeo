import { Injectable } from '@nestjs/common';

//one finished utterance in a room's transcript
export type TranscriptEntry = {
  id: string; //streamId:segmentId, unique per utterance
  socketId: string;
  userId: string;
  userName: string;
  text: string;
  startedAt: string; //ISO time the speech began
};

const MAX_ENTRIES_PER_ROOM = 5_000;

//keeps each room's transcript in memory while the call runs, so people who join late
//(or refresh) get the history. It is cleared when the last person leaves the room
@Injectable()
export class TranscriptService {
  private readonly rooms = new Map<string, TranscriptEntry[]>();

  add(roomId: string, entry: TranscriptEntry): TranscriptEntry {
    const entries = this.rooms.get(roomId) ?? [];
    const existing = entries.findIndex((e) => e.id === entry.id);
    if (existing >= 0) {
      entries[existing] = entry;
    } else {
      //finals can arrive out of order across speakers (one Apex queue), so insert by start time
      let i = entries.length;
      while (i > 0 && entries[i - 1].startedAt > entry.startedAt) {
        i--;
      }
      entries.splice(i, 0, entry);
      if (entries.length > MAX_ENTRIES_PER_ROOM) {
        entries.shift();
      }
    }
    this.rooms.set(roomId, entries);
    return entry;
  }

  get(roomId: string): TranscriptEntry[] {
    return this.rooms.get(roomId) ?? [];
  }

  clear(roomId: string) {
    this.rooms.delete(roomId);
  }
}
