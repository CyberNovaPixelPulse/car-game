import type { VolumePreferences } from "./tank-volume";

const levels = [
  { key: "master", name: "主音量" },
  { key: "combat", name: "武器與爆炸" },
  { key: "vehicle", name: "引擎與履帶" },
  { key: "voice", name: "車組語音" },
] as const;

export function volumeControlsMarkup() {
  return `<button type="button" class="secondary" id="station-volume" popovertarget="station-volume-levels" aria-label="調整遊戲音量">音量</button>
    <section id="station-volume-levels" class="station-levels" popover aria-labelledby="volume-heading">
      <header><h2 id="volume-heading">遊戲音量</h2>
        <button type="button" popovertarget="station-volume-levels" popovertargetaction="hide" aria-label="關閉音量設定">關閉</button>
      </header>
      ${levels
        .map(
          ({ key, name }) => `<div class="motion-level">
        <label for="volume-${key}">${name}</label>
        <output for="volume-${key}" aria-hidden="true"></output>
        <input id="volume-${key}" type="range" min="0" max="100" step="5">
      </div>`,
        )
        .join("")}
      <button type="button" class="secondary" id="volume-reset">恢復預設</button>
    </section>`;
}

export function mountVolumeControls(
  element: HTMLElement,
  initial: VolumePreferences,
  onChange: (value: VolumePreferences) => void,
) {
  let preferences = initial;
  const reset = element.querySelector<HTMLButtonElement>("#volume-reset");
  const sliders = levels.map(({ key }) => ({
    key,
    input: element.querySelector<HTMLInputElement>(`#volume-${key}`),
    output: element.querySelector<HTMLOutputElement>(
      `output[for="volume-${key}"]`,
    ),
  }));
  function show() {
    for (const { key, input, output } of sliders) {
      const percent = Math.round(preferences[key] * 100);
      if (input) {
        input.value = String(percent);
        input.setAttribute("aria-valuetext", `${percent}%`);
      }
      if (output) output.value = `${percent}%`;
    }
  }
  function change(update: Partial<VolumePreferences>) {
    preferences = { ...preferences, ...update };
    onChange(preferences);
    show();
  }
  if (reset)
    reset.onclick = () =>
      change({ master: 1, combat: 1, vehicle: 1, voice: 1 });
  for (const { key, input } of sliders)
    if (input)
      input.oninput = () => change({ [key]: input.valueAsNumber / 100 });
  show();
}
