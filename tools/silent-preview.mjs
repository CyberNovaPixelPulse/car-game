// Only injected into local preview pages, before any game code.
export function silent() {
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (target, ...args) {
    if (target instanceof AudioDestinationNode) return target;
    return connect.call(this, target, ...args);
  };
  HTMLMediaElement.prototype.play = async function () {
    this.muted = true;
  };
}
