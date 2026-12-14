import { RECONNECT_GRACE_MS, TRANSPORT } from "./tank-settings";
import { isCrewRole, type CrewRole } from "./crew";
import { canStartBattle, updateLobbyCrew } from "./room-rules";
import Peer, { type DataConnection, type PeerOptions } from "peerjs";
import { StateQueue } from "./state-queue";
import { validViewAspect } from "./tank-battle-view";

export interface Member {
  slot: number;
  name: string;
  connected: boolean;
  role: CrewRole | null;
  ready: boolean;
}
export interface Room {
  code: string;
  members: Member[];
  phase: "lobby" | "battle" | "results";
  game: "tank";
  epoch: string;
  reconnectDeadline?: number;
  notice?: string;
}
interface HostMember extends Member {
  token: string;
  link?: DataConnection;
  sequence: number;
  seen: number;
}
interface Credentials {
  code: string;
  name: string;
  token: string;
  epoch: string;
}

/**
 * Held-key bits a station may send; every station's bits fit below this (the
 * driver's bow-gun arrows, BOW_AIM, are the highest at 2048).
 */
export const MAX_HELD_KEYS = 4095;
const record = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null;
const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function roomCode() {
  return Array.from(
    crypto.getRandomValues(new Uint8Array(6)),
    (n) => alphabet[n % alphabet.length],
  ).join("");
}
function options(): PeerOptions {
  const host =
    import.meta.env.VITE_PEER_HOST ||
    (import.meta.env.DEV ? location.hostname : "");
  if (!host) return {};
  const local = ["localhost", "127.0.0.1"].includes(host);
  return {
    host,
    port: Number(import.meta.env.VITE_PEER_PORT || 4274),
    path: import.meta.env.VITE_PEER_PATH || "/peer",
    secure: import.meta.env.VITE_PEER_SECURE === "true",
    ...(local ? { config: { iceServers: [] } } : {}),
  };
}
function validRoom(value: unknown): value is Room {
  if (
    !record(value) ||
    typeof value.code !== "string" ||
    !/^[A-Z2-9]{6}$/.test(value.code) ||
    !["lobby", "battle", "results"].includes(String(value.phase)) ||
    value.game !== "tank" ||
    typeof value.epoch !== "string" ||
    (value.reconnectDeadline !== undefined &&
      (typeof value.reconnectDeadline !== "number" ||
        !Number.isFinite(value.reconnectDeadline))) ||
    (value.notice !== undefined &&
      (typeof value.notice !== "string" || value.notice.length > 200)) ||
    !Array.isArray(value.members) ||
    value.members.length > 3
  )
    return false;
  const slots = new Set<number>();
  return value.members.every((member) => {
    if (
      !record(member) ||
      !Number.isInteger(member.slot) ||
      Number(member.slot) < 0 ||
      Number(member.slot) >= 3 ||
      typeof member.name !== "string" ||
      member.name.length > 16 ||
      typeof member.connected !== "boolean" ||
      typeof member.ready !== "boolean" ||
      (member.role !== null && !isCrewRole(member.role)) ||
      slots.has(Number(member.slot))
    )
      return false;
    slots.add(Number(member.slot));
    return true;
  });
}
export class Session {
  readonly game = "tank";
  private readonly stateQueue?: StateQueue;

  constructor(options?: { coalesceStates?: boolean }) {
    if (options?.coalesceStates) this.stateQueue = new StateQueue();
  }

  private get storageKey() {
    return "tank-crew-seat-v1";
  }
  private get peerPrefix() {
    return "tank-crew-v1";
  }
  private get playing() {
    return this.room?.phase === "battle";
  }
  slot = 0;
  room?: Room;
  private peer?: Peer;
  private uplink?: DataConnection;
  private members = new Map<number, HostMember>();
  private sequence = 0;
  private stateSequence = 0;
  private receivedSequence = -1;
  private generation = 0;
  private heartbeat?: ReturnType<typeof setInterval>;
  private retry?: ReturnType<typeof setTimeout>;
  private seen = 0;
  private latestState = "";
  private credentials?: Credentials;
  onRoom: (room: Room) => void = () => {};
  onError: (message: string) => void = () => {};
  onStart: (participants: number[], seed: number) => void = () => {};
  onState: (data: string) => void = () => {};
  onInput: (slot: number, keys: number, aspect?: number) => void = () => {};
  onAction: (slot: number, action: number) => void = () => {};
  onEnded: (message: string) => void = () => {};
  onRetryAvailable: () => void = () => {};
  get isHost() {
    return this.slot === 0;
  }

  private save() {
    if (this.credentials)
      sessionStorage.setItem(this.storageKey, JSON.stringify(this.credentials));
  }
  private async open(id?: string): Promise<Peer> {
    const peer = id ? new Peer(id, options()) : new Peer(options());
    this.peer = peer;
    const generation = this.generation;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        peer.destroy();
        reject(new Error("連線逾時，請確認網路後再試。"));
      }, TRANSPORT.open);
      peer.once("open", () => {
        clearTimeout(timer);
        resolve();
      });
      peer.once("error", (error) => {
        clearTimeout(timer);
        reject(
          new Error(
            error.type === "unavailable-id"
              ? "代碼衝突，請重新建立房間。"
              : "無法連線，請確認網路後再試。",
          ),
        );
      });
    });
    if (generation !== this.generation) {
      peer.destroy();
      throw new Error("已取消連線。");
    }
    peer.on("disconnected", () => {
      if (generation === this.generation && !peer.destroyed) peer.reconnect();
    });
    return peer;
  }
  async create(name: string) {
    this.leave();
    this.slot = 0;
    for (let attempt = 0; attempt < 3; attempt++) {
      const code = roomCode();
      let peer: Peer;
      try {
        peer = await this.open(`${this.peerPrefix}-${code}`);
      } catch (error) {
        if (attempt < 2 && (error as Error).message.includes("代碼衝突")) {
          this.leave();
          continue;
        }
        throw error;
      }
      this.room = {
        code,
        members: [],
        phase: "lobby",
        epoch: "",
        game: this.game,
      };
      this.members.set(0, {
        slot: 0,
        name: name.trim().slice(0, 16),
        connected: true,
        role: null,
        ready: false,
        token: crypto.randomUUID(),
        sequence: -1,
        seen: Date.now(),
      });
      const generation = this.generation;
      peer.on("connection", (link) => {
        if (generation === this.generation) this.accept(link);
        else link.close();
      });
      peer.on("error", () => this.onError("房間連線發生錯誤，請確認網路。"));
      this.publishRoom();
      this.watch();
      return;
    }
  }
  async join(code: string, name: string) {
    await this.connect(code, name);
  }
  async resumeSaved() {
    let saved: unknown;
    try {
      saved = JSON.parse(sessionStorage.getItem(this.storageKey) || "null");
    } catch {
      sessionStorage.removeItem(this.storageKey);
    }
    if (
      !record(saved) ||
      typeof saved.code !== "string" ||
      typeof saved.name !== "string" ||
      typeof saved.token !== "string" ||
      typeof saved.epoch !== "string"
    )
      return;
    this.onError("正在重新連回原本的比賽…");
    const attemptCredentials = saved as unknown as Credentials;
    try {
      await this.connect(saved.code, saved.name, attemptCredentials);
    } catch (error) {
      // A newer join/resume owns its own credentials and must not be torn down here.
      if (this.credentials !== attemptCredentials) return;
      if (this.credentials) {
        this.leave(false);
        this.onRetryAvailable();
      }
      this.onError((error as Error).message);
    }
  }
  private async connect(code: string, name: string, resume?: Credentials) {
    this.leave(!resume);
    this.slot = -1;
    this.credentials = resume;
    const peer = await this.open();
    const generation = this.generation;
    const link = peer.connect(`${this.peerPrefix}-${code}`, {
      reliable: true,
      serialization: "json",
    });
    this.uplink = link;
    await new Promise<void>((resolve, reject) => {
      let welcomed = false,
        rejected = false;
      const fail = (message: string, ended = false) => {
        if (generation !== this.generation) return;
        rejected = true;
        clearTimeout(timer);
        if (ended) {
          this.leave();
          this.onEnded(message);
        }
        reject(new Error(message));
      };
      const timer = setTimeout(
        () => fail("連線逾時，請稍後重新加入。"),
        TRANSPORT.open,
      );
      peer.on("error", (error) => {
        if (error.type === "peer-unavailable")
          fail(
            resume
              ? "房主已離線，本場戰鬥已結束。"
              : "找不到這個房間，請確認代碼。",
            !!resume,
          );
        else if (!welcomed) fail("無法連線，請確認網路後再試。");
        else this.onError("網路連線不穩，正在確認房間…");
      });
      link.on("open", () =>
        link.send(
          resume
            ? { type: "resume", token: resume.token, epoch: resume.epoch }
            : { type: "join", name },
        ),
      );
      link.on("data", (data) => {
        if (generation !== this.generation || !record(data)) return;
        this.seen = Date.now();
        if (
          data.type === "welcome" &&
          Number.isInteger(data.slot) &&
          Number(data.slot) > 0 &&
          Number(data.slot) < 3 &&
          typeof data.token === "string" &&
          validRoom(data.room)
        ) {
          clearTimeout(timer);
          welcomed = true;
          this.slot = Number(data.slot);
          this.room = data.room;
          this.credentials = {
            code,
            name,
            token: data.token,
            epoch: this.room.epoch,
          };
          this.save();
          this.onRoom(this.room);
          this.sequence = 0;
          this.receivedSequence = -1;
          if (data.resumed === true && typeof data.payload === "string") {
            this.onStart(this.participants(), 1);
            this.onState(data.payload);
          }
          this.watch();
          resolve();
        } else if (data.type === "room" && validRoom(data.room) && welcomed) {
          this.room = data.room;
          this.onRoom(this.room);
        } else if (data.type === "notice" && typeof data.message === "string")
          this.onError(data.message);
        else if (data.type === "error" && typeof data.message === "string")
          fail(data.message, !!resume);
        else if (data.type === "ended") {
          this.leave();
          this.onEnded("房主已離線，本場戰鬥已結束。");
        } else if (data.type === "ping") link.send({ type: "pong" });
        else if (
          data.type === "start" &&
          welcomed &&
          typeof data.epoch === "string" &&
          Array.isArray(data.participants) &&
          data.participants.length === 3 &&
          data.participants.every((slot, index) => slot === index) &&
          Number.isSafeInteger(data.seed) &&
          Number(data.seed) >= 0 &&
          Number(data.seed) <= 0xffffffff &&
          this.room
        ) {
          this.room.epoch = data.epoch;
          this.room.phase = "battle";
          this.sequence = 0;
          this.receivedSequence = -1;
          if (this.credentials) {
            this.credentials.epoch = data.epoch;
            this.save();
          }
          this.onStart(data.participants as number[], Number(data.seed));
        } else if (
          data.type === "state" &&
          welcomed &&
          data.epoch === this.room?.epoch &&
          Number.isSafeInteger(data.sequence) &&
          Number(data.sequence) > this.receivedSequence &&
          typeof data.payload === "string" &&
          data.payload.length < 16000
        ) {
          this.receivedSequence = Number(data.sequence);
          this.onState(data.payload);
        }
      });
      link.on("close", () => {
        clearTimeout(timer);
        if (generation !== this.generation || rejected) return;
        if (!welcomed) {
          reject(new Error("連線中斷，請重新加入。"));
          return;
        }
        this.onError("連線中斷，正在重新連回戰鬥…");
        this.retry = setTimeout(() => {
          void this.resumeSaved();
        }, TRANSPORT.retry);
      });
      link.on("error", () => {
        if (generation === this.generation) link.close();
      });
    }).catch((error) => {
      if (generation === this.generation) this.leave(!resume);
      throw error;
    });
  }
  private accept(link: DataConnection) {
    const generation = this.generation;
    let assigned = -1;
    const timer = setTimeout(() => {
      if (assigned < 0) link.close();
    }, TRANSPORT.handshake);
    link.on("data", (data) => {
      if (generation !== this.generation || !record(data)) return;
      if (assigned >= 0) {
        const member = this.members.get(assigned);
        if (!member || member.link !== link) return;
        member.seen = Date.now();
        if (
          data.type === "input" &&
          this.playing &&
          data.epoch === this.room?.epoch &&
          Number.isSafeInteger(data.sequence) &&
          Number(data.sequence) > member.sequence &&
          Number.isInteger(data.keys) &&
          Number(data.keys) >= 0 &&
          Number(data.keys) <= MAX_HELD_KEYS &&
          (data.aspect === undefined || validViewAspect(data.aspect))
        ) {
          member.sequence = Number(data.sequence);
          this.onInput(
            assigned,
            Number(data.keys),
            data.aspect as number | undefined,
          );
        } else if (
          data.type === "action" &&
          this.playing &&
          data.epoch === this.room?.epoch &&
          Number.isSafeInteger(data.sequence) &&
          Number(data.sequence) > member.sequence &&
          Number.isInteger(data.action) &&
          Number(data.action) >= 0 &&
          Number(data.action) <= 63
        ) {
          member.sequence = Number(data.sequence);
          this.onAction(assigned, Number(data.action));
        } else if (
          data.type === "return-to-lobby" &&
          data.epoch === this.room?.epoch
        ) {
          this.returnToLobby();
        } else if (data.type === "crew") {
          this.updateCrew(assigned, data.role, data.ready);
        }
        return;
      }
      const deny = (message: string) => {
        clearTimeout(timer);
        link.send({ type: "error", message });
        setTimeout(() => link.close(), 200);
      };
      if (data.type === "resume") {
        this.expireBattlePause();
        const member = [...this.members.values()].find(
          (m) => m.slot !== 0 && m.token === data.token,
        );
        if (
          !member ||
          !this.playing ||
          data.epoch !== this.room?.epoch ||
          !this.latestState
        ) {
          deny("原本的戰鬥已結束或已更換，請重新加入。");
          return;
        }
        const old = member.link;
        assigned = member.slot;
        member.link = link;
        member.connected = true;
        member.sequence = -1;
        member.seen = Date.now();
        if (
          this.room &&
          [...this.members.values()].every((crew) => crew.connected)
        )
          this.room.reconnectDeadline = undefined;
        if (old) this.stateQueue?.drop(old);
        old?.close();
        clearTimeout(timer);
        this.publishRoom();
        link.send({
          type: "welcome",
          slot: assigned,
          token: member.token,
          room: this.room,
          resumed: true,
          payload: this.latestState,
        });
        return;
      }
      if (data.type !== "join") return;
      if (this.room?.phase !== "lobby") {
        deny("戰鬥已開始，請等下一場再加入。");
        return;
      }
      const name =
        typeof data.name === "string" ? data.name.trim().slice(0, 16) : "";
      if (!name) {
        deny("請輸入乘員名稱。");
        return;
      }
      const slot = [1, 2].find((i) => !this.members.has(i));
      if (slot === undefined) {
        deny("房間已滿，最多三名乘員。");
        return;
      }
      clearTimeout(timer);
      assigned = slot;
      const member: HostMember = {
        slot,
        name,
        connected: true,
        role: null,
        ready: false,
        token: crypto.randomUUID(),
        link,
        sequence: -1,
        seen: Date.now(),
      };
      this.members.set(slot, member);
      this.publishRoom();
      link.send({
        type: "welcome",
        slot,
        token: member.token,
        room: this.room,
      });
    });
    link.on("close", () => {
      clearTimeout(timer);
      if (generation !== this.generation || assigned < 0) return;
      const member = this.members.get(assigned);
      if (!member || member.link !== link) return;
      this.stateQueue?.drop(link);
      if (this.room?.phase === "lobby") this.members.delete(assigned);
      else {
        member.connected = false;
        member.link = undefined;
        if (
          this.room?.phase === "battle" &&
          this.room.reconnectDeadline === undefined
        )
          this.room.reconnectDeadline = Date.now() + RECONNECT_GRACE_MS;
        this.onInput(assigned, 0);
      }
      this.publishRoom();
    });
    link.on("error", () => link.close());
  }
  private publishRoom() {
    if (!this.room) return;
    this.room.members = [...this.members.values()]
      .map(({ slot, name, connected, role, ready }) => ({
        slot,
        name,
        connected,
        role,
        ready,
      }))
      .sort((a, b) => a.slot - b.slot);
    this.onRoom(this.room);
    this.broadcast({ type: "room", room: this.room });
  }
  private broadcast(data: object) {
    for (const member of this.members.values())
      if (member.link?.open) member.link.send(data);
  }
  private participants() {
    return this.room?.members.map((member) => member.slot) || [];
  }
  private watch() {
    clearInterval(this.heartbeat);
    this.seen = Date.now();
    this.heartbeat = setInterval(() => {
      if (this.isHost) {
        this.expireBattlePause();
        for (const member of this.members.values())
          if (
            member.slot &&
            member.connected &&
            Date.now() - member.seen > TRANSPORT.stale
          )
            member.link?.close();
        this.broadcast({ type: "ping" });
      } else if (this.uplink?.open && Date.now() - this.seen > TRANSPORT.stale)
        this.uplink.close();
    }, TRANSPORT.heartbeat);
  }
  /** One real-time deadline per uninterrupted missing-crew pause, never per retry. */
  private expireBattlePause() {
    if (
      this.room?.phase !== "battle" ||
      this.room.reconnectDeadline === undefined ||
      Date.now() < this.room.reconnectDeadline
    )
      return;
    this.room.phase = "lobby";
    this.room.reconnectDeadline = undefined;
    this.room.notice = `等待重連已超過 ${RECONNECT_GRACE_MS / 1000} 秒，本局已結束。請三位乘員重新選擇職位並準備。`;
    this.stateQueue?.clear();
    this.latestState = "";
    for (const [slot, member] of this.members) {
      if (!member.connected) this.members.delete(slot);
      else {
        member.role = null;
        member.ready = false;
      }
    }
    this.publishRoom();
  }
  chooseRole(role: CrewRole) {
    if (this.isHost) this.updateCrew(this.slot, role, undefined);
    else if (this.room?.phase === "lobby")
      this.uplink?.send({ type: "crew", role });
  }
  setReady(ready: boolean) {
    if (this.isHost) this.updateCrew(this.slot, undefined, ready);
    else if (this.room?.phase === "lobby")
      this.uplink?.send({ type: "crew", ready });
  }
  private updateCrew(slot: number, role: unknown, ready: unknown) {
    if (this.room?.phase !== "lobby") return;
    const member = this.members.get(slot);
    if (!member?.connected) return;
    const notice = updateLobbyCrew(member, this.members.values(), role, ready);
    if (notice) {
      if (slot === 0) this.onError(notice);
      else member.link?.send({ type: "notice", message: notice });
      return;
    }
    this.publishRoom();
  }
  start() {
    if (
      !this.room ||
      !canStartBattle(this.isHost, this.room.phase, [...this.members.values()])
    )
      return;
    for (const [slot, member] of this.members)
      if (!member.connected) this.members.delete(slot);
    this.room.phase = "battle";
    this.room.epoch = crypto.randomUUID();
    this.room.reconnectDeadline = undefined;
    this.room.notice = undefined;
    this.sequence = 0;
    this.stateSequence = 0;
    this.stateQueue?.clear();
    this.latestState = "";
    for (const member of this.members.values()) member.sequence = -1;
    this.publishRoom();
    const participants = this.participants(),
      seed = crypto.getRandomValues(new Uint32Array(1))[0];
    this.broadcast({
      type: "start",
      epoch: this.room.epoch,
      participants,
      seed,
    });
    this.onStart(participants, seed);
  }
  input(keys: number, aspect?: number) {
    if (this.uplink?.open && this.room && this.playing)
      this.uplink.send({
        type: "input",
        epoch: this.room.epoch,
        sequence: this.sequence++,
        keys,
        aspect,
      });
  }
  action(action: number) {
    if (this.uplink?.open && this.room && this.playing)
      this.uplink.send({
        type: "action",
        epoch: this.room.epoch,
        sequence: this.sequence++,
        action,
      });
  }
  state(payload: string) {
    this.sendState(payload, false);
  }
  private sendState(payload: string, final: boolean) {
    if (this.isHost && this.room && this.playing) {
      this.latestState = payload;
      const snapshot = {
        type: "state" as const,
        epoch: this.room.epoch,
        sequence: this.stateSequence++,
        payload,
      };
      if (!this.stateQueue || snapshot.sequence === 0 || final) {
        this.stateQueue?.clear();
        this.broadcast(snapshot);
        return;
      }
      for (const { link } of this.members.values())
        if (link?.open) this.stateQueue.offer(link, snapshot);
    }
  }
  finish(payload: string) {
    if (this.isHost && this.room && this.playing) {
      this.sendState(payload, true);
      this.room.phase = "results";
      this.publishRoom();
    }
  }
  /** A result returns the whole crew to the same room, with fresh role choices. */
  returnToLobby() {
    if (this.room?.phase !== "results") return;
    if (!this.isHost) {
      this.uplink?.send({ type: "return-to-lobby", epoch: this.room.epoch });
      return;
    }
    this.room.phase = "lobby";
    this.room.reconnectDeadline = undefined;
    this.room.notice = undefined;
    this.stateQueue?.clear();
    this.latestState = "";
    for (const [slot, member] of this.members) {
      if (!member.connected) {
        this.members.delete(slot);
        continue;
      }
      member.role = null;
      member.ready = false;
    }
    this.publishRoom();
  }
  leave(clearCredentials = true) {
    this.stateQueue?.clear();
    if (this.isHost && this.room) this.broadcast({ type: "ended" });
    this.generation++;
    clearInterval(this.heartbeat);
    clearTimeout(this.retry);
    this.peer?.destroy();
    this.peer = undefined;
    this.uplink = undefined;
    this.members.clear();
    this.room = undefined;
    if (clearCredentials) {
      sessionStorage.removeItem(this.storageKey);
      this.credentials = undefined;
    }
  }
}
