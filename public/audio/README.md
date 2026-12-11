# 裝填手語音（選用錄音）

遊戲預設用瀏覽器語音合成念出「高爆彈，裝填完畢！」等通知。想換成真人錄音：

1. 把錄音放進這個資料夾（mp3／ogg／wav，建議 1 秒左右、開頭不留空白）。
2. 在 `manifest.json` 的 `callouts` 填入檔名，例如 `"loader-ready-he": "ready-he.mp3"`。
   - `loader-ready-he`、`loader-ready-ap`、`loader-ready-smoke`：依彈種播放（建議錄美式英語，例如喊「H E, UP!」）。
   - `loader-ready`：沒有對應彈種錄音時使用的通用版本。
3. 留空字串就維持語音合成。

錄音會自動經過車內通話器濾波（窄頻、輕微破音）並在前面加上按鍵聲，錄的時候用一般喊話音量即可。請只放自己錄製或授權允許的音檔。

## 主炮錄音

`cannon-sfxengine.mp3` 是在 SFX Engine 生成的坦克開砲聲（使用者帳號的第三個生成項目，提示詞：「Create a highly impactful sound effect of a tank firing its main gun, from the perspective of someone sitting on the tank itself.」）。依 SFX Engine 的說明，生成的音效附帶商用授權。

處理：取前 1.94 秒、最後 0.28 秒淡出、降低 1 dB 留峰值空間，轉成 192 kbps MP3。遊戲中以它為主，下面疊一層低通 240 Hz 的合成砲口壓力波補低頻衝擊，再加上原本的閂體後座、復進和車內零件震動聲。敵方開砲也會用同一段錄音，依距離延遲、變悶並把音高壓低。

想換回純合成砲聲：把 `manifest.json` 的 `samples.cannon` 改成空字串。

## 引擎與 M2 機槍錄音

來源是使用者在 2026-12-11 提供的兩段錄音（約 45 秒的坦克引擎聲、M2 機槍聲）。請團隊確認錄音來源與授權；不能用就把 `manifest.json` 裡對應的 `samples` 改成空字串，遊戲會自動退回合成音。

剪輯由 `tools/audio/make_recorded_sfx.py` 完成（`python3 tools/audio/make_recorded_sfx.py 引擎.mp3 機槍.mp3`），轉單聲道 44.1 kHz 並統一響度：

| 檔案 | 取自原錄音 | 用途 |
| --- | --- | --- |
| `engine-start.mp3` | 引擎 3–14 秒 | 開局冷車發動；1.5 秒處引擎點著，合成引擎在最後約 2 秒淡入接手怠速 |
| `engine-drive.mp3` | 引擎 15–27 秒 | 停車 1.5 秒以上再起步時播放；從檔內 1.7 秒（油門剛打開前）開始，含換檔 |
| `engine-run.wav` | 引擎 24.4–27 秒 | 巡航循環（交叉淡化接縫，用 WAV 避免 MP3 補白造成循環喀聲）；音高跟著轉速 0.8–1.25 倍 |
| `mg-charge.mp3` | 機槍 0.38–1.90 秒 | 裝填手切到機槍時的兩次拉機柄上膛 |
| `mg-shot-1/2/3.mp3` | 機槍三個點放的最後一發 | 每發子彈隨機挑一段，帶自然尾音 |

引擎錄音只在車輛移動時接手；怠速仍以合成引擎為底，錄音層的音量集中在 `web/tank-vehicle-audio.ts` 的 `ENGINE_TAKE`，聽起來太大或太小調那裡即可。
