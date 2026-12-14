import type { DataConnection } from "peerjs";
import { TRANSPORT } from "./tank-settings";

interface Snapshot {
  type: "state";
  epoch: string;
  sequence: number;
  payload: string;
}

// Experimental high-water mark for the offline candidate, in RTC bytes.
// PeerJS's own bufferSize counts messages, so check it separately.
const HIGH_WATER_BYTES = 16 * 1024;

function congested(link: DataConnection) {
  return (
    link.dataChannel?.bufferedAmount >= HIGH_WATER_BYTES ||
    ("bufferSize" in link && Number(link.bufferSize) > 0)
  );
}

/** Only ordinary, complete snapshots that haven't reached PeerJS can be replaced. */
export class StateQueue {
  private readonly pending = new Map<DataConnection, Snapshot>();
  private retry?: ReturnType<typeof setTimeout>;

  offer(link: DataConnection, snapshot: Snapshot) {
    if (!congested(link)) {
      this.drop(link);
      link.send(snapshot);
      return;
    }
    this.pending.set(link, snapshot);
    // A client must catch up even if no new frame arrives after the stall.
    if (!this.retry) {
      this.retry = setTimeout(() => {
        this.retry = undefined;
        for (const [recipient, latest] of this.pending) {
          if (!recipient.open) this.drop(recipient);
          else this.offer(recipient, latest);
        }
      }, TRANSPORT.snapshot);
    }
  }

  drop(link: DataConnection) {
    this.pending.delete(link);
    if (!this.pending.size) this.clear();
  }

  clear() {
    this.pending.clear();
    clearTimeout(this.retry);
    this.retry = undefined;
  }
}
